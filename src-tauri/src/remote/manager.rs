//! Menyalakan, mematikan, dan mengingat pengaturan remote.

use super::discovery::{self, Announcement};
use super::protocol::Command;
use super::server::{self, lock, Event, Latest, ServerHandle, Setup};
use super::store::{self, RemoteConfig};
use qrcode::{render::svg, QrCode};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

pub struct Options {
    pub port: u16,
    pub allow_loopback: bool,
    pub announce: bool,
}

pub enum Note {
    Command(Command),
    Changed,
}

type Sink = Arc<dyn Fn(Note) + Send + Sync>;

struct Running {
    server: ServerHandle,
    announcement: Option<Announcement>,
}

pub struct Remote {
    path: PathBuf,
    options: Options,
    sink: Sink,
    config: Arc<Mutex<RemoteConfig>>,
    latest: Arc<Latest>,
    running: Mutex<Option<Running>>,
    error: Mutex<Option<String>>,
    /// Nyala dan mati diproses satu per satu.
    switching: tokio::sync::Mutex<()>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteStatus {
    pub enabled: bool,
    pub running: bool,
    pub port: u16,
    pub name: String,
    pub addresses: Vec<String>,
    pub devices: Vec<DeviceStatus>,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct DeviceStatus {
    pub id: String,
    pub name: String,
    pub connected: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairCode {
    pub svg: String,
    pub expires_in: u64,
}

impl Remote {
    pub fn new(path: PathBuf, options: Options, sink: Sink) -> Self {
        Self {
            config: Arc::new(Mutex::new(store::load(&path))),
            path,
            options,
            sink,
            latest: Arc::new(Latest::new()),
            running: Mutex::new(None),
            error: Mutex::new(None),
            switching: tokio::sync::Mutex::new(()),
        }
    }

    pub fn status(&self) -> RemoteStatus {
        let (port, connected) = match &*lock(&self.running) {
            Some(r) => (r.server.port, r.server.connected()),
            None => (0, vec![]),
        };
        let config = lock(&self.config);
        RemoteStatus {
            enabled: config.enabled,
            running: port != 0,
            port,
            name: config.name.clone(),
            addresses: discovery::addresses(),
            devices: config
                .devices
                .iter()
                .map(|d| DeviceStatus { id: d.id.clone(), name: d.name.clone(), connected: connected.contains(&d.id) })
                .collect(),
            error: lock(&self.error).clone(),
        }
    }

    pub async fn start_if_enabled(&self) {
        let _turn = self.switching.lock().await;
        if lock(&self.config).enabled {
            self.start().await;
        }
    }

    pub async fn set_enabled(&self, enabled: bool) -> Result<RemoteStatus, String> {
        let _turn = self.switching.lock().await;
        self.change(|c| c.enabled = enabled)?;
        if enabled {
            self.start().await;
        } else {
            let running = lock(&self.running).take();
            if let Some(r) = running {
                r.server.stop().await;
            }
            *lock(&self.error) = None;
        }
        (self.sink)(Note::Changed);
        Ok(self.status())
    }

    pub fn set_name(&self, name: &str) -> Result<RemoteStatus, String> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 40 || name.chars().any(char::is_control) {
            return Err("Nama harus 1 sampai 40 karakter".into());
        }
        self.change(|c| c.name = name.into())?;
        if let Some(r) = &mut *lock(&self.running) {
            r.announcement = None;
            r.announcement = self.announce(r.server.port);
        }
        (self.sink)(Note::Changed);
        Ok(self.status())
    }

    pub fn new_code(&self) -> Result<PairCode, String> {
        let (port, code) = match &*lock(&self.running) {
            Some(r) => (r.server.port, r.server.new_code()),
            None => return Err("Remote HP belum menyala".into()),
        };
        let url = {
            let c = lock(&self.config);
            discovery::pairing_url(&c.pc_id, &c.name, &discovery::addresses(), port, &code)
        };
        let qr = QrCode::new(url).map_err(|e| e.to_string())?;
        let svg = qr.render::<svg::Color>().min_dimensions(240, 240).build();
        Ok(PairCode { svg, expires_in: super::auth::CODE_TTL.as_secs() })
    }

    pub fn remove_device(&self, id: &str) -> Result<RemoteStatus, String> {
        self.change(|c| c.devices.retain(|d| d.id != id))?;
        if let Some(r) = &*lock(&self.running) {
            r.server.kick(id);
        }
        (self.sink)(Note::Changed);
        Ok(self.status())
    }

    pub fn publish(&self, kind: &str, data: serde_json::Value) -> Result<(), String> {
        self.latest.publish(kind, data)
    }

    /// Jawaban untuk HP di sambungan `to` saja.
    pub fn reply(&self, to: u64, kind: &str, data: serde_json::Value) -> Result<(), String> {
        match &*lock(&self.running) {
            Some(r) => r.server.reply(to, kind, data),
            None => Ok(()),
        }
    }

    fn change(&self, edit: impl FnOnce(&mut RemoteConfig)) -> Result<(), String> {
        let mut config = lock(&self.config);
        let mut next = config.clone();
        edit(&mut next);
        store::save(&self.path, &next).map_err(|e| format!("Pengaturan remote gagal disimpan: {e}"))?;
        *config = next;
        Ok(())
    }

    fn on_event(&self) -> Arc<dyn Fn(Event) + Send + Sync> {
        let (sink, config, path) = (self.sink.clone(), self.config.clone(), self.path.clone());
        Arc::new(move |event| {
            sink(match event {
                Event::Command(c) => Note::Command(c),
                Event::Paired => {
                    if let Err(e) = store::save(&path, &lock(&config)) {
                        eprintln!("[remote] HP baru gagal disimpan: {e}");
                    }
                    Note::Changed
                }
                Event::Connections => Note::Changed,
            })
        })
    }

    fn announce(&self, port: u16) -> Option<Announcement> {
        if !self.options.announce {
            return None;
        }
        let config = lock(&self.config);
        Announcement::new(&config.pc_id, &config.name, port)
            .map_err(|e| eprintln!("[remote] mDNS tidak menyala: {e}"))
            .ok()
    }

    async fn start(&self) {
        if lock(&self.running).is_some() {
            return;
        }
        let setup = Setup {
            config: self.config.clone(),
            latest: self.latest.clone(),
            sink: self.on_event(),
            port: self.options.port,
            allow_loopback: self.options.allow_loopback,
        };
        let error = match server::start(setup).await {
            Ok(server) => {
                let announcement = self.announce(server.port);
                *lock(&self.running) = Some(Running { server, announcement });
                None
            }
            Err(e) => Some(start_error(&e)),
        };
        *lock(&self.error) = error;
    }
}

/// "ports-busy" diterjemahkan halaman pengaturan. Windows memberi PermissionDenied untuk port yang dipesan sistem.
fn start_error(e: &std::io::Error) -> String {
    use std::io::ErrorKind::{AddrInUse, PermissionDenied};
    match e.kind() {
        AddrInUse | PermissionDenied => "ports-busy".into(),
        _ => format!("Remote tidak bisa dinyalakan: {e}"),
    }
}

#[cfg(test)]
mod tests {
    use super::super::store::Device;
    use super::*;

    #[test]
    fn semua_port_terpakai_punya_kode_sendiri() {
        use std::io::{Error, ErrorKind};
        assert_eq!(start_error(&Error::from(ErrorKind::AddrInUse)), "ports-busy");
        assert_eq!(start_error(&Error::from(ErrorKind::PermissionDenied)), "ports-busy");
        assert!(start_error(&Error::other("lain")).contains("lain"));
    }

    struct Dir(PathBuf);
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn dir() -> Dir {
        let d = std::env::temp_dir().join(format!("sonarix-manager-{}", super::super::auth::random_hex(8)));
        std::fs::create_dir_all(&d).unwrap();
        Dir(d)
    }

    fn remote(d: &Dir) -> (Remote, Arc<Mutex<u32>>) {
        let changes = Arc::new(Mutex::new(0));
        let seen = changes.clone();
        let sink = move |n: Note| {
            if matches!(n, Note::Changed) {
                *seen.lock().unwrap() += 1;
            }
        };
        let options = Options { port: 0, allow_loopback: true, announce: false };
        (Remote::new(d.0.join("remote.json"), options, Arc::new(sink)), changes)
    }

    #[tokio::test]
    async fn mati_sampai_dinyalakan() {
        let d = dir();
        let (r, _) = remote(&d);
        r.start_if_enabled().await;
        let s = r.status();
        assert!(!s.enabled && !s.running && s.port == 0 && s.error.is_none());
        assert!(r.new_code().is_err());
    }

    #[tokio::test]
    async fn nyala_diingat_dan_bisa_dimatikan() {
        let d = dir();
        let (r, changes) = remote(&d);
        let s = r.set_enabled(true).await.unwrap();
        assert!(s.enabled && s.running && s.port > 0);
        assert!(*changes.lock().unwrap() > 0);
        assert_eq!(r.set_enabled(true).await.unwrap().port, s.port, "dinyalakan dua kali tidak pindah port");
        let code = r.new_code().unwrap();
        assert!(code.svg.contains("<svg") && code.expires_in == 300);

        let (again, _) = remote(&d);
        again.start_if_enabled().await;
        assert!(again.status().running);
        assert_eq!(again.status().name, s.name);

        let off = r.set_enabled(false).await.unwrap();
        assert!(!off.enabled && !off.running);
        assert!(!store::load(&d.0.join("remote.json")).enabled);
    }

    #[tokio::test]
    async fn nama_diperiksa() {
        let d = dir();
        let (r, _) = remote(&d);
        assert_eq!(r.set_name("  PC Kamar ").unwrap().name, "PC Kamar");
        assert_eq!(r.set_name(&"é".repeat(40)).unwrap().name.chars().count(), 40);
        assert!(r.set_name("   ").is_err());
        assert!(r.set_name(&"a".repeat(41)).is_err());
        assert!(r.set_name("a\nb").is_err());
        assert_eq!(remote(&d).0.status().name.chars().count(), 40);
    }

    #[tokio::test]
    async fn hp_baru_disimpan_lalu_bisa_dihapus() {
        let d = dir();
        let (r, _) = remote(&d);
        r.set_enabled(true).await.unwrap();
        lock(&r.config).devices.push(Device { id: "hp1".into(), name: "A56".into(), key: "rahasia".into(), added_at: 1 });
        r.on_event()(Event::Paired);
        let s = remote(&d).0.status();
        assert_eq!((s.devices[0].id.as_str(), s.devices[0].name.as_str(), s.devices[0].connected), ("hp1", "A56", false));
        assert!(!serde_json::to_string(&s).unwrap().contains("rahasia"), "kunci tidak keluar ke jendela");
        assert!(r.remove_device("hp1").unwrap().devices.is_empty());
        assert!(remote(&d).0.status().devices.is_empty());
    }
}
