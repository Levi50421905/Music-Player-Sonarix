//! Server WebSocket untuk HP. Tidak tahu apa-apa soal Tauri, supaya bisa dites sendiri.

use super::auth::{self, FailGuard, PairingCode};
use super::protocol::{self, ClientMsg, Command, ParseError, VERSION};
use super::store::{Device, RemoteConfig};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, watch};
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::{http::StatusCode, Message};
use tokio_tungstenite::WebSocketStream;

const MAX_CONNECTIONS: usize = 8;
const MAX_MESSAGE: usize = 4096;
const LOGIN_TIME: Duration = Duration::from_secs(10);
/// Tanpa kiriman berkala, HP yang hilang dari jaringan saat lagu dijeda tetap terlihat tersambung.
const PING_EVERY: Duration = Duration::from_secs(20);

/// Saat sinyal hilang sebentar, ketukan menumpuk di HP lalu sampai sekaligus. Yang selambat ini dibuang.
const TOO_LATE_MS: i64 = 2000;

type Socket = WebSocketStream<TcpStream>;

/// Keterlambatan pesan. Jam HP dan PC tidak sama, jadi yang dibandingkan adalah selisihnya
/// dengan pesan yang paling cepat sampai di sambungan ini.
struct Delay {
    start: Instant,
    fastest: Option<i64>,
}

impl Delay {
    /// HP versi lama tidak mengirim jamnya, jadi perintahnya selalu diterima.
    fn too_late(&mut self, sent_at: Option<i64>) -> bool {
        let Some(at) = sent_at else { return false };
        let gap = (self.start.elapsed().as_millis() as i64).saturating_sub(at);
        let fastest = self.fastest.map_or(gap, |f| f.min(gap));
        self.fastest = Some(fastest);
        gap.saturating_sub(fastest) > TOO_LATE_MS
    }
}

/// Urutan ini juga urutan kirim saat HP baru masuk, kecuali `library`: isinya besar, jadi hanya dikirim kalau diminta.
pub const KINDS: [&str; 5] = ["state", "settings", "cover", "wave", "library"];

/// Pesan terakhir tiap jenis. HP yang lambat langsung menerima yang terbaru, tidak menumpuk antrean.
pub struct Latest {
    channels: [watch::Sender<String>; 5],
}

pub enum Event {
    Command(Command),
    /// HP baru dipasangkan: daftar HP perlu disimpan.
    Paired,
    /// HP tersambung atau terputus.
    Connections,
}

pub struct Setup {
    pub config: Arc<Mutex<RemoteConfig>>,
    pub latest: Arc<Latest>,
    pub sink: Arc<dyn Fn(Event) + Send + Sync>,
    /// Port pertama yang dicoba, lalu sembilan port berikutnya.
    pub port: u16,
    pub allow_loopback: bool,
}

#[derive(Clone, Copy, PartialEq)]
enum Kick {
    No,
    Removed,
    Replaced,
}

/// Jawaban yang belum terkirim ke satu HP. Selebihnya dibuang; HP meminta lagi yang tidak sampai.
const REPLIES: usize = 4;

/// Satu HP yang sedang tersambung.
struct Phone {
    device: String,
    kick: watch::Sender<Kick>,
    replies: mpsc::Sender<String>,
}

struct Shared {
    setup: Setup,
    code: Mutex<Option<PairingCode>>,
    guard: Mutex<FailGuard>,
    clients: Mutex<HashMap<u64, Phone>>,
    next_id: AtomicU64,
    open: AtomicUsize,
}

pub struct ServerHandle {
    pub port: u16,
    shared: Arc<Shared>,
    stop: watch::Sender<bool>,
    accepting: tokio::task::JoinHandle<()>,
}

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Latest {
    pub fn new() -> Self {
        Self { channels: std::array::from_fn(|_| watch::channel(String::new()).0) }
    }

    pub fn publish(&self, kind: &str, data: Value) -> Result<(), String> {
        let i = KINDS.iter().position(|k| *k == kind).ok_or("Jenis pesan tidak dikenal")?;
        self.channels[i].send_replace(message(kind, data)?);
        Ok(())
    }
}

fn message(kind: &str, data: Value) -> Result<String, String> {
    let Value::Object(mut message) = data else { return Err("Data harus berupa objek".into()) };
    message.insert("v".into(), VERSION.into());
    message.insert("t".into(), kind.into());
    Ok(Value::Object(message).to_string())
}

fn is_home(ip: IpAddr, allow_loopback: bool) -> bool {
    match ip {
        IpAddr::V4(v) => v.is_private() || v.is_link_local() || (allow_loopback && v.is_loopback()),
        IpAddr::V6(_) => false,
    }
}

async fn bind(first: u16) -> std::io::Result<TcpListener> {
    let mut result = TcpListener::bind(("0.0.0.0", first)).await;
    for port in first.saturating_add(1)..=first.saturating_add(9) {
        if result.is_ok() {
            break;
        }
        result = TcpListener::bind(("0.0.0.0", port)).await;
    }
    result
}

pub async fn start(setup: Setup) -> std::io::Result<ServerHandle> {
    let listener = bind(setup.port).await?;
    let port = listener.local_addr()?.port();
    let shared = Arc::new(Shared {
        setup,
        code: Mutex::new(None),
        guard: Mutex::new(FailGuard::default()),
        clients: Mutex::new(HashMap::new()),
        next_id: AtomicU64::new(0),
        open: AtomicUsize::new(0),
    });
    let (stop, stopped) = watch::channel(false);
    let accepting = tokio::spawn(accept_loop(shared.clone(), listener, stopped));
    Ok(ServerHandle { port, shared, stop, accepting })
}

impl ServerHandle {
    /// Kode pasangan baru. Kode sebelumnya tidak berlaku lagi.
    pub fn new_code(&self) -> String {
        let code = PairingCode::new(Instant::now());
        let text = code.code().to_string();
        *lock(&self.shared.code) = Some(code);
        text
    }

    pub fn connected(&self) -> Vec<String> {
        lock(&self.shared.clients).values().map(|p| p.device.clone()).collect()
    }

    /// Jawaban untuk satu sambungan saja. Yang sudah putus diabaikan.
    pub fn reply(&self, to: u64, kind: &str, data: Value) -> Result<(), String> {
        let text = message(kind, data)?;
        if let Some(phone) = lock(&self.shared.clients).get(&to) {
            let _ = phone.replies.try_send(text);
        }
        Ok(())
    }

    /// Memutus HP yang baru dihapus dari daftar.
    pub fn kick(&self, device: &str) {
        self.shared.kick(device, Kick::Removed);
    }

    pub async fn stop(self) {
        self.stop.send_replace(true);
        let _ = self.accepting.await;
    }
}

async fn accept_loop(shared: Arc<Shared>, listener: TcpListener, mut stopped: watch::Receiver<bool>) {
    loop {
        let accepted = tokio::select! {
            _ = stopped.changed() => return,
            a = listener.accept() => a,
        };
        let Ok((stream, addr)) = accepted else {
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        };
        // Sebagian sambungan berlebih masih dijawab "busy", sisanya langsung ditutup.
        if !is_home(addr.ip(), shared.setup.allow_loopback)
            || shared.open.load(Ordering::Relaxed) >= MAX_CONNECTIONS * 2
        {
            continue;
        }
        let place = Place::take(&shared);
        let mut stopped = stopped.clone();
        tokio::spawn(async move {
            tokio::select! {
                _ = stopped.wait_for(|s| *s) => {}
                _ = serve(&place, stream, addr.ip()) => {}
            }
        });
    }
}
/// Daftar lagu yang datang sepotong-sepotong. Tiap sambungan punya sendiri, supaya potongan dari dua HP tidak tercampur.
#[derive(Default)]
struct Parts {
    /// Nomor playlistnya, atau 0 untuk daftar yang akan diputar.
    id: i64,
    total: usize,
    songs: Vec<i64>,
}

impl Parts {
    /// Perintah yang siap dijalankan. `None`: masih menunggu potongan berikutnya, atau ada yang hilang di tengah.
    fn join(&mut self, command: Command) -> Option<Command> {
        Some(match command {
            Command::Songs { id, total, at, was, songs } => Command::Songs { id, total, at: 0, was, songs: self.whole(id, total, at, songs)? },
            Command::Queue { name, total, at, start, shuffle, songs } => {
                Command::Queue { name, total, at: 0, start, shuffle, songs: self.whole(0, total, at, songs)? }
            }
            other => other,
        })
    }

    fn whole(&mut self, id: i64, total: usize, at: usize, songs: Vec<i64>) -> Option<Vec<i64>> {
        let before = std::mem::take(self);
        let mut all = if at == 0 { Vec::new() } else { before.songs };
        if at > 0 && (before.id != id || before.total != total || all.len() != at) {
            return None;
        }
        all.extend(songs);
        if all.len() < total {
            *self = Self { id, total, songs: all };
            return None;
        }
        Some(all)
    }
}

/// Satu tempat dari jatah sambungan, dikembalikan sendiri saat sambungan selesai.
struct Place {
    shared: Arc<Shared>,
    full: bool,
}

impl Place {
    fn take(shared: &Arc<Shared>) -> Self {
        let before = shared.open.fetch_add(1, Ordering::Relaxed);
        Self { shared: shared.clone(), full: before >= MAX_CONNECTIONS }
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        self.shared.open.fetch_sub(1, Ordering::Relaxed);
    }
}

/// HP yang sudah lolos. Keluar dari daftar sendiri saat sambungan selesai.
struct Client {
    id: u64,
    shared: Arc<Shared>,
}

impl Drop for Client {
    fn drop(&mut self) {
        lock(&self.shared.clients).remove(&self.id);
        (self.shared.setup.sink)(Event::Connections);
    }
}

impl Shared {
    fn kick(&self, device: &str, why: Kick) {
        for phone in lock(&self.clients).values().filter(|p| p.device == device) {
            phone.kick.send_replace(why);
        }
    }

    fn enter(self: &Arc<Self>, device: &str) -> (Client, watch::Receiver<Kick>, mpsc::Receiver<String>) {
        self.kick(device, Kick::Replaced);
        let (kick, kicked) = watch::channel(Kick::No);
        let (replies, answers) = mpsc::channel(REPLIES);
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        {
            let mut clients = lock(&self.clients);
            clients.retain(|_, p| p.device != device);
            clients.insert(id, Phone { device: device.to_string(), kick, replies });
        }
        (self.setup.sink)(Event::Connections);
        (Client { id, shared: self.clone() }, kicked, answers)
    }

    fn pair(&self, nonce: &str, device: &str, name: &str, mac: &str) -> bool {
        let key = lock(&self.code).as_mut().and_then(|c| c.take_if_valid(Instant::now(), nonce, device, mac));
        let Some(key) = key else { return false };
        let added_at = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        {
            let mut config = lock(&self.setup.config);
            config.devices.retain(|d| d.id != device);
            config.devices.push(Device { id: device.into(), name: name.into(), key, added_at });
        }
        (self.setup.sink)(Event::Paired);
        true
    }

    fn knows(&self, nonce: &str, device: &str, mac: &str) -> bool {
        let key = lock(&self.setup.config).devices.iter().find(|d| d.id == device).map(|d| d.key.clone());
        key.is_some_and(|k| auth::verify(&k, "auth", nonce, device, mac))
    }
}

async fn send(ws: &mut Socket, v: Value) -> bool {
    ws.send(Message::Text(v.to_string().into())).await.is_ok()
}

/// Menunggu HP ikut menutup. Kalau soketnya langsung dibuang saat HP masih mengirim,
/// Windows membatalkan sambungan dan alasan penolakannya tidak pernah terbaca.
async fn deny(ws: &mut Socket, reason: &str) {
    let _ = tokio::time::timeout(Duration::from_secs(2), async {
        send(ws, json!({"v": VERSION, "t": "denied", "reason": reason})).await;
        let _ = ws.close(None).await;
        while let Some(Ok(_)) = ws.next().await {}
    })
    .await;
}

async fn serve(place: &Place, stream: TcpStream, ip: IpAddr) {
    let shared = &place.shared;
    let _ = stream.set_nodelay(true);
    let Ok(Some((mut ws, device, mut delay))) = tokio::time::timeout(LOGIN_TIME, login(place, stream, ip)).await else {
        return;
    };
    // Terdaftar sebelum "ok" dikirim, supaya HP yang dihapus tepat saat masuk tetap terputus.
    let (client, mut kicked, mut answers) = shared.enter(&device);
    if !lock(&shared.setup.config).devices.iter().any(|d| d.id == device) {
        return deny(&mut ws, "removed").await;
    }
    let mut feeds = shared.setup.latest.channels.each_ref().map(|c| c.subscribe());
    if !send(&mut ws, json!({"v": VERSION, "t": "ok"})).await {
        return;
    }
    for feed in &mut feeds[..4] {
        let text = feed.borrow_and_update().clone();
        if !text.is_empty() && ws.send(Message::Text(text.into())).await.is_err() {
            return;
        }
    }
    let [state, settings, cover, wave, library] = &mut feeds;
    let mut parts = Parts::default();
    let mut ping = tokio::time::interval(PING_EVERY);
    loop {
        // Urutannya tetap: HP membuang cover dan waveform dari lagu yang belum dikenalnya.
        let out = tokio::select! {
            biased;
            _ = kicked.changed() => {
                let why = *kicked.borrow();
                match why {
                    Kick::Removed => deny(&mut ws, "removed").await,
                    _ => { let _ = ws.close(None).await; }
                }
                return;
            }
            incoming = ws.next() => {
                match incoming {
                    Some(Ok(Message::Text(t))) => {
                        let late = delay.too_late(protocol::sent_at(&t));
                        if let Ok(ClientMsg::Cmd(c)) = protocol::parse(&t) {
                            if late && !c.safe_late() {
                                // HP sudah menampilkan hasil perintahnya, jadi perlu dikembalikan ke keadaan sebenarnya.
                                state.mark_changed();
                                settings.mark_changed();
                            } else if let Some(mut c) = parts.join(c) {
                                if let Command::Thumbs { to, .. } = &mut c {
                                    *to = client.id;
                                }
                                (shared.setup.sink)(Event::Command(c));
                            }
                        }
                    }
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => return,
                    Some(Ok(_)) => {}
                }
                continue;
            }
            _ = ping.tick() => Message::Ping(Vec::new().into()),
            Ok(()) = state.changed() => Message::Text(state.borrow_and_update().clone().into()),
            Ok(()) = settings.changed() => Message::Text(settings.borrow_and_update().clone().into()),
            Ok(()) = cover.changed() => Message::Text(cover.borrow_and_update().clone().into()),
            Ok(()) = wave.changed() => Message::Text(wave.borrow_and_update().clone().into()),
            Ok(()) = library.changed() => Message::Text(library.borrow_and_update().clone().into()),
            Some(answer) = answers.recv() => Message::Text(answer.into()),
        };
        if ws.send(out).await.is_err() {
            return;
        }
    }
}

/// Sambungan, id HP, dan acuan jamnya kalau lolos. `None` berarti sudah ditolak.
async fn login(place: &Place, stream: TcpStream, ip: IpAddr) -> Option<(Socket, String, Delay)> {
    let shared = &place.shared;
    // Hanya browser yang mengirim Origin. Halaman web tidak boleh mencoba menyambung.
    #[allow(clippy::result_large_err)]
    let no_browser = |req: &Request, res: Response| -> Result<Response, ErrorResponse> {
        if !req.headers().contains_key("origin") {
            return Ok(res);
        }
        let mut no = ErrorResponse::new(None);
        *no.status_mut() = StatusCode::FORBIDDEN;
        Err(no)
    };
    let limits = WebSocketConfig::default().max_message_size(Some(MAX_MESSAGE)).max_frame_size(Some(MAX_MESSAGE));
    let mut ws = tokio_tungstenite::accept_hdr_async_with_config(stream, no_browser, Some(limits)).await.ok()?;
    if place.full {
        deny(&mut ws, "busy").await;
        return None;
    }
    let nonce = auth::random_hex(32);
    let hello = {
        let c = lock(&shared.setup.config);
        json!({"v": VERSION, "t": "hello", "id": c.pc_id, "name": c.name, "nonce": nonce})
    };
    if !send(&mut ws, hello).await {
        return None;
    }
    loop {
        let text = match ws.next().await? {
            Ok(Message::Text(t)) => t,
            Ok(Message::Close(_)) | Err(_) => return None,
            Ok(_) => continue,
        };
        let (device, ok, reason) = match protocol::parse(&text) {
            Err(ParseError::Version) => {
                deny(&mut ws, "version").await;
                return None;
            }
            Err(ParseError::Invalid) | Ok(ClientMsg::Cmd(_)) => continue,
            Ok(_) if lock(&shared.guard).blocked(ip, Instant::now()) => {
                deny(&mut ws, "busy").await;
                return None;
            }
            Ok(ClientMsg::Pair { device, name, mac }) => {
                let ok = shared.pair(&nonce, &device, &name, &mac);
                (device, ok, "code")
            }
            Ok(ClientMsg::Auth { device, mac }) => {
                let ok = shared.knows(&nonce, &device, &mac);
                (device, ok, "key")
            }
        };
        if ok {
            lock(&shared.guard).clear(ip);
            let mut delay = Delay { start: Instant::now(), fastest: None };
            delay.too_late(protocol::sent_at(&text));
            return Some((ws, device, delay));
        }
        lock(&shared.guard).fail(ip, Instant::now());
        deny(&mut ws, reason).await;
        return None;
    }
}

#[cfg(test)]
mod tests {
    use super::super::{auth, protocol, store};
    use super::*;
    use futures_util::{SinkExt, StreamExt};
    use serde_json::{json, Value};
    use std::time::Duration;
    use tokio::net::TcpStream;
    use tokio::sync::mpsc;
    use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message};
    use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};

    type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

    struct Pc {
        server: ServerHandle,
        config: Arc<Mutex<RemoteConfig>>,
        latest: Arc<Latest>,
        events: mpsc::UnboundedReceiver<Event>,
    }

    async fn pc_on(port: u16) -> Pc {
        let config = Arc::new(Mutex::new(store::load(std::path::Path::new("tidak-ada.json"))));
        let latest = Arc::new(Latest::new());
        let (tx, events) = mpsc::unbounded_channel();
        let server = start(Setup {
            config: config.clone(),
            latest: latest.clone(),
            sink: Arc::new(move |e| {
                let _ = tx.send(e);
            }),
            port,
            allow_loopback: true,
        })
        .await
        .unwrap();
        Pc { server, config, latest, events }
    }

    async fn pc() -> Pc {
        pc_on(0).await
    }

    async fn soon<F: std::future::Future>(f: F) -> F::Output {
        tokio::time::timeout(Duration::from_secs(3), f).await.expect("terlalu lama")
    }

    async fn read(ws: &mut Ws) -> Option<Value> {
        soon(async {
            loop {
                match ws.next().await {
                    Some(Ok(Message::Text(t))) => return Some(serde_json::from_str(&t).unwrap()),
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => return None,
                    Some(Ok(_)) => {}
                }
            }
        })
        .await
    }

    async fn write(ws: &mut Ws, v: Value) {
        ws.send(Message::Text(v.to_string().into())).await.unwrap();
    }

    /// Membuka sambungan dan membaca `hello`.
    async fn open(pc: &Pc) -> (Ws, String) {
        let (mut ws, _) = soon(connect_async(format!("ws://127.0.0.1:{}", pc.server.port))).await.unwrap();
        let hello = read(&mut ws).await.unwrap();
        assert_eq!(hello["t"], "hello");
        assert_eq!(hello["id"], pc.config.lock().unwrap().pc_id.as_str());
        let nonce = hello["nonce"].as_str().unwrap().to_string();
        assert_eq!(nonce.len(), 64);
        (ws, nonce)
    }

    async fn pair(pc: &Pc, device: &str) -> (Ws, String) {
        let code = pc.server.new_code();
        let (mut ws, nonce) = open(pc).await;
        let mac = auth::mac(&code, "pair", &nonce, device).unwrap();
        write(&mut ws, json!({"v":1,"t":"pair","device":device,"name":"A56","mac":mac})).await;
        assert_eq!(read(&mut ws).await.unwrap(), json!({"v":1,"t":"ok"}));
        (ws, auth::mac(&code, "key", &nonce, device).unwrap())
    }

    async fn login(pc: &Pc, device: &str, key: &str) -> (Ws, Value) {
        let (mut ws, nonce) = open(pc).await;
        let mac = auth::mac(key, "auth", &nonce, device).unwrap();
        write(&mut ws, json!({"v":1,"t":"auth","device":device,"mac":mac})).await;
        let answer = read(&mut ws).await.unwrap();
        (ws, answer)
    }

    async fn next_command(pc: &mut Pc) -> Command {
        soon(async {
            loop {
                if let Event::Command(c) = pc.events.recv().await.unwrap() {
                    return c;
                }
            }
        })
        .await
    }

    #[tokio::test]
    async fn pair_lalu_auth() {
        let pc = pc().await;
        let (ws, key) = pair(&pc, "hp1").await;
        let saved = pc.config.lock().unwrap().devices.clone();
        assert_eq!((saved.len(), saved[0].id.as_str(), saved[0].name.as_str()), (1, "hp1", "A56"));
        assert_eq!(saved[0].key, key);
        assert_eq!(pc.server.connected(), ["hp1"]);
        drop(ws);
        let (_ws, answer) = login(&pc, "hp1", &key).await;
        assert_eq!(answer, json!({"v":1,"t":"ok"}));
    }

    #[tokio::test]
    async fn lagu_selalu_dikirim_sebelum_cover_dan_waveformnya() {
        let pc = pc().await;
        let (mut ws, _key) = pair(&pc, "hp1").await;
        for id in 0..60 {
            pc.latest.publish("wave", json!({"id": id})).unwrap();
            pc.latest.publish("cover", json!({"id": id})).unwrap();
            pc.latest.publish("state", json!({"id": id})).unwrap();
            let mut order = Vec::new();
            for _ in 0..3 {
                order.push(read(&mut ws).await.unwrap()["t"].as_str().unwrap().to_string());
            }
            assert_eq!(order, ["state", "cover", "wave"], "lagu {id}");
        }
    }

    #[tokio::test]
    async fn perintah_yang_tertahan_di_jaringan_dibuang() {
        let mut pc = pc().await;
        pc.latest.publish("state", json!({"volume": 30})).unwrap();
        let code = pc.server.new_code();
        let (mut ws, nonce) = open(&pc).await;
        let mac = auth::mac(&code, "pair", &nonce, "hp1").unwrap();
        write(&mut ws, json!({"v":1,"t":"pair","device":"hp1","name":"A56","mac":mac,"at":100_000})).await;
        assert_eq!(read(&mut ws).await.unwrap()["t"], "ok");
        assert_eq!(read(&mut ws).await.unwrap()["volume"], 30);
        // Ditekan 8 detik sebelum sampai.
        write(&mut ws, json!({"v":1,"t":"next","at":92_000})).await;
        // HP menampilkan hasil perintahnya lebih dulu, jadi keadaan sebenarnya dikirim lagi.
        assert_eq!(read(&mut ws).await.unwrap()["volume"], 30);
        write(&mut ws, json!({"v":1,"t":"pause","at":100_050})).await;
        assert_eq!(next_command(&mut pc).await, Command::Pause);
    }

    #[tokio::test]
    async fn perubahan_pustaka_tidak_dibuang_walau_terlambat() {
        let mut pc = pc().await;
        let code = pc.server.new_code();
        let (mut ws, nonce) = open(&pc).await;
        let mac = auth::mac(&code, "pair", &nonce, "hp1").unwrap();
        write(&mut ws, json!({"v":1,"t":"pair","device":"hp1","name":"A56","mac":mac,"at":100_000})).await;
        assert_eq!(read(&mut ws).await.unwrap()["t"], "ok");
        write(&mut ws, json!({"v":1,"t":"stars","value":[[7,5]],"at":92_000})).await;
        assert_eq!(next_command(&mut pc).await, Command::Stars(vec![(7, 5)]));
        write(&mut ws, json!({"v":1,"t":"songs","id":3,"total":3,"from":0,"value":[7],"at":100_050})).await;
        write(&mut ws, json!({"v":1,"t":"songs","id":3,"total":3,"from":1,"value":[9,4],"at":100_050})).await;
        assert_eq!(next_command(&mut pc).await, whole(3, &[7, 9, 4]), "jam HP bukan urutan lagu");
    }

    fn whole(id: i64, songs: &[i64]) -> Command {
        Command::Songs { id, total: songs.len(), at: 0, was: None, songs: songs.to_vec() }
    }

    fn part(from: usize, songs: &[i64]) -> Value {
        json!({"v":1,"t":"songs","id":3,"total":4,"from":from,"value":songs})
    }

    #[tokio::test]
    async fn isi_playlist_dari_dua_hp_tidak_tercampur() {
        let mut pc = pc().await;
        let (mut a, _) = pair(&pc, "hp1").await;
        let (mut b, _) = pair(&pc, "hp2").await;
        for (first, second) in [(part(0, &[1, 2]), part(0, &[5, 6])), (part(2, &[3, 4]), part(2, &[7, 8]))] {
            write(&mut a, first).await;
            write(&mut b, second).await;
        }
        let mut got = [next_command(&mut pc).await, next_command(&mut pc).await];
        got.sort_by_key(|c| format!("{c:?}"));
        assert_eq!(got, [whole(3, &[1, 2, 3, 4]), whole(3, &[5, 6, 7, 8])]);
    }

    #[tokio::test]
    async fn isi_playlist_yang_tidak_lengkap_tidak_diteruskan() {
        let mut pc = pc().await;
        let (mut ws, key) = pair(&pc, "hp1").await;
        write(&mut ws, part(0, &[1, 2])).await;
        write(&mut ws, part(3, &[4])).await;
        write(&mut ws, part(2, &[3, 4])).await;
        write(&mut ws, part(0, &[1, 2])).await;
        write(&mut ws, json!({"v":1,"t":"next"})).await;
        assert_eq!(next_command(&mut pc).await, Command::Next, "ada yang hilang di tengah");
        drop(ws);
        let (mut ws, _) = login(&pc, "hp1", &key).await;
        write(&mut ws, part(2, &[3, 4])).await;
        write(&mut ws, part(0, &[8, 7])).await;
        write(&mut ws, part(2, &[6, 5])).await;
        assert_eq!(next_command(&mut pc).await, whole(3, &[8, 7, 6, 5]), "potongan dari sambungan lama tidak disambung");
    }

    fn chosen(from: usize, start: usize, songs: &[i64]) -> Value {
        json!({"v":1,"t":"queue","name":"Malam","total":4,"from":from,"start":start,"value":songs})
    }

    #[tokio::test]
    async fn lagu_yang_dipilih_di_hp_disatukan_dulu() {
        let mut pc = pc().await;
        let (mut a, _) = pair(&pc, "hp1").await;
        let (mut b, _) = pair(&pc, "hp2").await;
        write(&mut a, chosen(0, 3, &[1, 2])).await;
        // Isi playlist dengan jumlah yang sama tidak boleh tersambung ke daftar yang sedang ditunggu.
        write(&mut b, chosen(0, 0, &[5, 6])).await;
        write(&mut a, chosen(2, 3, &[3, 4])).await;
        let want = |start, songs: &[i64]| Command::Queue { name: "Malam".into(), total: 4, at: 0, start: Some(start), shuffle: false, songs: songs.to_vec() };
        assert_eq!(next_command(&mut pc).await, want(3, &[1, 2, 3, 4]));
        write(&mut b, part(2, &[7, 8])).await;
        write(&mut b, chosen(2, 0, &[7, 8])).await;
        write(&mut b, json!({"v":1,"t":"next"})).await;
        assert_eq!(next_command(&mut pc).await, Command::Next, "terpotong pesan lain, jadi tidak lengkap");
    }

    #[tokio::test]
    async fn cover_kecil_hanya_sampai_ke_hp_yang_memintanya() {
        let mut pc = pc().await;
        let (mut a, _) = pair(&pc, "hp1").await;
        let (mut b, key) = pair(&pc, "hp2").await;
        write(&mut b, json!({"v":1,"t":"thumbs","px":144,"value":[7]})).await;
        let Command::Thumbs { to, px: 144, songs } = next_command(&mut pc).await else { panic!() };
        assert_eq!(songs, [7]);
        pc.server.reply(to, "thumbs", json!({"px":144,"covers":[[7,"QUJD"]]})).unwrap();
        assert_eq!(read(&mut b).await.unwrap(), json!({"v":1,"t":"thumbs","px":144,"covers":[[7,"QUJD"]]}));
        pc.latest.publish("state", json!({"volume":10})).unwrap();
        assert_eq!(read(&mut a).await.unwrap()["t"], "state", "HP lain tidak menerimanya");

        drop(b);
        let (mut b, _) = login(&pc, "hp2", &key).await;
        assert_eq!(read(&mut b).await.unwrap()["t"], "state");
        pc.server.reply(to, "thumbs", json!({"px":144,"covers":[]})).unwrap();
        pc.server.reply(to, "thumbs", json!([])).unwrap_err();
        pc.latest.publish("state", json!({"volume":11})).unwrap();
        assert_eq!(read(&mut b).await.unwrap()["volume"], 11, "jawaban untuk sambungan yang sudah putus dibuang");
    }

    #[tokio::test]
    async fn pustaka_hanya_dikirim_kalau_baru_diterbitkan() {
        let pc = pc().await;
        pc.latest.publish("library", json!({"rev":"lama"})).unwrap();
        pc.latest.publish("state", json!({"volume":10})).unwrap();
        let (mut ws, _) = pair(&pc, "hp1").await;
        assert_eq!(read(&mut ws).await.unwrap()["t"], "state");
        pc.latest.publish("library", json!({"rev":"baru"})).unwrap();
        assert_eq!(read(&mut ws).await.unwrap(), json!({"v":1,"t":"library","rev":"baru"}));
    }

    #[tokio::test]
    async fn pasang_ulang_mengganti_kunci_lama() {
        let pc = pc().await;
        let (_a, old) = pair(&pc, "hp1").await;
        let (_b, _new) = pair(&pc, "hp1").await;
        assert_eq!(pc.config.lock().unwrap().devices.len(), 1);
        assert_eq!(login(&pc, "hp1", &old).await.1["reason"], "key");
    }

    #[tokio::test]
    async fn kunci_salah_ditolak() {
        let pc = pc().await;
        let (_ws, _key) = pair(&pc, "hp1").await;
        let (mut ws, answer) = login(&pc, "hp1", &"0".repeat(64)).await;
        assert_eq!(answer, json!({"v":1,"t":"denied","reason":"key"}));
        assert_eq!(read(&mut ws).await, None);
        assert_eq!(login(&pc, "hp-asing", &"0".repeat(64)).await.1["reason"], "key");
    }

    #[tokio::test]
    async fn kode_salah_lalu_diblokir() {
        let pc = pc().await;
        pc.server.new_code();
        for n in 1..=6 {
            let (mut ws, _) = open(&pc).await;
            write(&mut ws, json!({"v":1,"t":"pair","device":"hp1","name":"x","mac":"00"})).await;
            let want = if n <= 5 { "code" } else { "busy" };
            assert_eq!(read(&mut ws).await.unwrap()["reason"], want, "percobaan {n}");
        }
        assert!(pc.config.lock().unwrap().devices.is_empty());
    }

    #[tokio::test]
    async fn versi_lain_ditolak() {
        let pc = pc().await;
        let (mut ws, _) = open(&pc).await;
        write(&mut ws, json!({"v":2,"t":"auth","device":"hp1","mac":"00"})).await;
        assert_eq!(read(&mut ws).await.unwrap()["reason"], "version");
    }

    #[tokio::test]
    async fn perintah_sebelum_lolos_diabaikan() {
        let mut pc = pc().await;
        let (_ok, key) = pair(&pc, "hp1").await;
        let (mut ws, nonce) = open(&pc).await;
        write(&mut ws, json!({"v":1,"t":"next"})).await;
        let mac = auth::mac(&key, "auth", &nonce, "hp1").unwrap();
        write(&mut ws, json!({"v":1,"t":"auth","device":"hp1","mac":mac})).await;
        assert_eq!(read(&mut ws).await.unwrap()["t"], "ok");
        write(&mut ws, json!({"v":1,"t":"play"})).await;
        assert_eq!(next_command(&mut pc).await, Command::Play);
    }

    #[tokio::test]
    async fn perintah_diteruskan() {
        let mut pc = pc().await;
        let (mut ws, _) = pair(&pc, "hp1").await;
        write(&mut ws, json!({"v":1,"t":"volume","value":300})).await;
        write(&mut ws, json!({"v":1,"t":"volume","value":30})).await;
        assert_eq!(next_command(&mut pc).await, protocol::Command::Volume(30));
    }

    #[tokio::test]
    async fn state_terakhir_dikirim_saat_masuk() {
        let pc = pc().await;
        pc.latest.publish("state", json!({"volume":10})).unwrap();
        pc.latest.publish("state", json!({"volume":65})).unwrap();
        pc.latest.publish("cover", json!({"id":12,"jpg":null})).unwrap();
        let (mut ws, _) = pair(&pc, "hp1").await;
        assert_eq!(read(&mut ws).await.unwrap(), json!({"v":1,"t":"state","volume":65}));
        assert_eq!(read(&mut ws).await.unwrap(), json!({"v":1,"t":"cover","id":12,"jpg":null}));
        pc.latest.publish("state", json!({"volume":70})).unwrap();
        assert_eq!(read(&mut ws).await.unwrap()["volume"], 70);
        assert!(pc.latest.publish("lain", json!({})).is_err());
        assert!(pc.latest.publish("state", json!(5)).is_err());
    }

    #[tokio::test]
    async fn hp_dihapus_langsung_putus() {
        let pc = pc().await;
        let (mut ws, key) = pair(&pc, "hp1").await;
        let (mut other, _) = pair(&pc, "hp2").await;
        pc.config.lock().unwrap().devices.retain(|d| d.id != "hp1");
        pc.server.kick("hp1");
        assert_eq!(read(&mut ws).await.unwrap(), json!({"v":1,"t":"denied","reason":"removed"}));
        assert_eq!(read(&mut ws).await, None);
        assert_eq!(login(&pc, "hp1", &key).await.1["reason"], "key");
        pc.latest.publish("state", json!({"volume":1})).unwrap();
        assert_eq!(read(&mut other).await.unwrap()["volume"], 1);
    }

    #[tokio::test]
    async fn sambungan_baru_menggantikan_yang_lama() {
        let pc = pc().await;
        let (mut old, key) = pair(&pc, "hp1").await;
        let (_new, answer) = login(&pc, "hp1", &key).await;
        assert_eq!(answer["t"], "ok");
        assert_eq!(read(&mut old).await, None);
        assert_eq!(pc.server.connected(), ["hp1"]);
    }

    #[tokio::test]
    async fn paling_banyak_delapan() {
        let pc = pc().await;
        let mut held = vec![];
        for _ in 0..8 {
            held.push(open(&pc).await);
        }
        let (mut ws, _) = soon(connect_async(format!("ws://127.0.0.1:{}", pc.server.port))).await.unwrap();
        assert_eq!(read(&mut ws).await.unwrap()["reason"], "busy");
    }

    #[tokio::test]
    async fn matikan_menutup_port() {
        let pc = pc().await;
        let (mut ws, _) = pair(&pc, "hp1").await;
        let port = pc.server.port;
        soon(pc.server.stop()).await;
        assert_eq!(read(&mut ws).await, None);
        let again = tokio::time::timeout(Duration::from_secs(3), TcpStream::connect(("127.0.0.1", port))).await;
        assert!(!matches!(again, Ok(Ok(_))));
    }

    #[tokio::test]
    async fn port_terpakai_pindah() {
        let taken = std::net::TcpListener::bind("0.0.0.0:0").unwrap();
        let port = taken.local_addr().unwrap().port();
        let pc = pc_on(port).await;
        assert!(pc.server.port > port && pc.server.port <= port + 9);
    }

    #[tokio::test]
    async fn origin_ditolak() {
        let pc = pc().await;
        let mut req = format!("ws://127.0.0.1:{}", pc.server.port).into_client_request().unwrap();
        req.headers_mut().insert("origin", "https://contoh.com".parse().unwrap());
        assert!(soon(connect_async(req)).await.is_err());
    }

    #[tokio::test]
    async fn pesan_besar_memutus() {
        let pc = pc().await;
        let (mut ws, _) = open(&pc).await;
        let _ = ws.send(Message::Text("x".repeat(5000).into())).await;
        assert_eq!(read(&mut ws).await, None);
    }
}
