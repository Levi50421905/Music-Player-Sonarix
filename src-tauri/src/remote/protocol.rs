//! Pesan dari HP. Semua nilai diperiksa di sini, sebelum sampai ke pemutar.

use serde::{Serialize, Serializer};
use serde_json::Value;

pub const VERSION: u64 = 1;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "t", content = "value", rename_all = "lowercase")]
pub enum Command {
    Play,
    Pause,
    Next,
    Prev,
    Volume(u8),
    Seek(f64),
    Shuffle(bool),
    Repeat(String),
    Set(Setting),
    /// HP meminta isi pustaka. Isinya `rev` terakhir yang dimiliki HP, atau kosong.
    Library(String),
    /// Nomor lagu dan bintangnya. 0 melepas bintang.
    Stars(Vec<(i64, u8)>),
    /// `id` 0 membuat playlist baru.
    List { id: i64, name: String },
    Drop(i64),
    /// Sepotong isi playlist, mulai dari urutan `at` dari `total` lagu. `was`: sidik isi yang dilihat HP sebelum mengubahnya.
    Songs { id: i64, total: usize, at: usize, was: Option<i64>, songs: Vec<i64> },
    /// Sepotong daftar yang dipilih di HP untuk diputar. `start`: urutan lagu yang ditekan; tanpa itu, sama dengan tombol Putar.
    Queue { name: String, total: usize, at: usize, start: Option<usize>, shuffle: bool, songs: Vec<i64> },
    /// Memasukkan satu lagu ke antrean: tepat sesudah lagu ini, atau di belakang.
    Add { id: i64, next: bool },
    /// Cover kecil untuk HP di sambungan `to`, yang diisi server.
    Thumbs { to: u64, px: u16, songs: Vec<i64> },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "key", content = "value", rename_all = "camelCase")]
pub enum Setting {
    Sleep(Sleep),
    Eq(String),
    Crossfade(u8),
    QueueEnd(String),
    ReplayGain(bool),
    SkipSilence(bool),
}

#[derive(Debug, Clone, PartialEq)]
pub enum Sleep {
    Off,
    Song,
    Minutes(u8),
}

impl Serialize for Sleep {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            Sleep::Off => s.serialize_str("off"),
            Sleep::Song => s.serialize_str("song"),
            Sleep::Minutes(m) => s.serialize_u8(*m),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum ClientMsg {
    Pair { device: String, name: String, mac: String },
    Auth { device: String, mac: String },
    Cmd(Command),
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum ParseError {
    Version,
    Invalid,
}

pub fn parse(text: &str) -> Result<ClientMsg, ParseError> {
    use ParseError::Invalid;
    let msg: Value = serde_json::from_str(text).map_err(|_| Invalid)?;
    let kind = msg["t"].as_str().ok_or(Invalid)?;
    if msg["v"].as_u64() != Some(VERSION) {
        return Err(ParseError::Version);
    }
    let value = &msg["value"];
    let command = match kind {
        "pair" => {
            return Ok(ClientMsg::Pair {
                device: device_id(&msg)?,
                name: device_name(&msg["name"]),
                mac: text_of(&msg["mac"], 64)?,
            })
        }
        "auth" => return Ok(ClientMsg::Auth { device: device_id(&msg)?, mac: text_of(&msg["mac"], 64)? }),
        "play" => Command::Play,
        "pause" => Command::Pause,
        "next" => Command::Next,
        "prev" => Command::Prev,
        "volume" => Command::Volume(up_to(value, 100)?),
        "seek" => Command::Seek(value.as_f64().filter(|s| s.is_finite() && *s >= 0.0).ok_or(Invalid)?),
        "shuffle" => Command::Shuffle(value.as_bool().ok_or(Invalid)?),
        "repeat" => match value.as_str() {
            Some(mode @ ("off" | "all" | "one")) => Command::Repeat(mode.into()),
            _ => return Err(Invalid),
        },
        "library" => Command::Library(value.as_str().filter(|s| s.len() <= 64).map(String::from).ok_or(Invalid)?),
        "stars" => Command::Stars(stars(value)?),
        "list" => Command::List {
            id: msg["id"].as_i64().filter(|id| *id >= 0).ok_or(Invalid)?,
            name: text_of(&Value::from(msg["name"].as_str().ok_or(Invalid)?.trim()), 200)?,
        },
        "drop" => Command::Drop(row_id(&msg["id"])?),
        "songs" => {
            let (total, at, songs) = piece(&msg)?;
            Command::Songs { id: row_id(&msg["id"])?, total, at, was: msg["was"].as_i64(), songs }
        }
        "queue" => queue(&msg)?,
        "add" => Command::Add { id: row_id(&msg["id"])?, next: msg["next"].as_bool().ok_or(Invalid)? },
        "thumbs" => Command::Thumbs {
            to: 0,
            px: msg["px"].as_u64().ok_or(Invalid)?.clamp(48, 400) as u16,
            songs: rows(value, 24).filter(|s| !s.is_empty()).ok_or(Invalid)?,
        },
        "set" => Command::Set(setting(msg["key"].as_str().ok_or(Invalid)?, value)?),
        _ => return Err(Invalid),
    };
    Ok(ClientMsg::Cmd(command))
}

impl Command {
    /// Aman dijalankan walau tertahan lama di jaringan: hasilnya sama kalau dijalankan ulang.
    pub fn safe_late(&self) -> bool {
        matches!(self, Self::Library(_) | Self::Stars(_) | Self::List { .. } | Self::Drop(_) | Self::Songs { .. } | Self::Thumbs { .. })
    }
}

/// Jam HP, dalam milidetik, saat pesan ini dikirim.
pub fn sent_at(text: &str) -> Option<i64> {
    serde_json::from_str::<Value>(text).ok()?["at"].as_i64()
}

fn setting(key: &str, value: &Value) -> Result<Setting, ParseError> {
    use ParseError::Invalid;
    Ok(match key {
        "sleep" => Setting::Sleep(match (value.as_str(), value.as_u64()) {
            (Some("off"), _) => Sleep::Off,
            (Some("song"), _) => Sleep::Song,
            (_, Some(m @ (15 | 30 | 45 | 60))) => Sleep::Minutes(m as u8),
            _ => return Err(Invalid),
        }),
        "eq" => Setting::Eq(text_of(value, 64)?),
        "crossfade" => Setting::Crossfade(up_to(value, 10)?),
        "queueEnd" => match value.as_str() {
            Some(mode @ ("stop" | "loop" | "radio")) => Setting::QueueEnd(mode.into()),
            _ => return Err(Invalid),
        },
        "replayGain" => Setting::ReplayGain(value.as_bool().ok_or(Invalid)?),
        "skipSilence" => Setting::SkipSilence(value.as_bool().ok_or(Invalid)?),
        _ => return Err(Invalid),
    })
}

/// Nomor baris di database.
fn row_id(value: &Value) -> Result<i64, ParseError> {
    value.as_i64().filter(|id| *id > 0).ok_or(ParseError::Invalid)
}

fn stars(value: &Value) -> Result<Vec<(i64, u8)>, ParseError> {
    let pairs = value.as_array().filter(|a| (1..=200).contains(&a.len())).ok_or(ParseError::Invalid)?;
    pairs
        .iter()
        .map(|p| match p.as_array().map(Vec::as_slice) {
            Some([id, stars]) => Ok((row_id(id)?, up_to(stars, 5)?)),
            _ => Err(ParseError::Invalid),
        })
        .collect()
}

fn rows(value: &Value, max: usize) -> Option<Vec<i64>> {
    value.as_array().filter(|a| a.len() <= max)?.iter().map(|id| row_id(id).ok()).collect()
}

/// Sepotong daftar lagu: jumlah seluruhnya, urutan pertama potongan ini, dan nomor lagunya.
fn piece(msg: &Value) -> Result<(usize, usize, Vec<i64>), ParseError> {
    use ParseError::Invalid;
    let size = |v: &Value| v.as_u64().filter(|n| *n <= 100_000).map(|n| n as usize).ok_or(Invalid);
    let (total, at) = (size(&msg["total"])?, size(&msg["from"])?);
    let songs = rows(&msg["value"], 400).ok_or(Invalid)?;
    if at + songs.len() > total || (songs.is_empty() && total > 0) {
        return Err(Invalid);
    }
    Ok((total, at, songs))
}

fn queue(msg: &Value) -> Result<Command, ParseError> {
    use ParseError::Invalid;
    let (total, at, songs) = piece(msg)?;
    let start = match &msg["start"] {
        Value::Null => None,
        n => Some(n.as_u64().filter(|n| *n < total as u64).ok_or(Invalid)? as usize),
    };
    if total == 0 {
        return Err(Invalid);
    }
    // Namanya hanya untuk ditampilkan, jadi yang aneh dirapikan, bukan ditolak.
    let name = msg["name"].as_str().unwrap_or("").chars().filter(|c| !c.is_control()).take(100).collect();
    Ok(Command::Queue { name, total, at, start, shuffle: msg["shuffle"] == true, songs })
}

fn up_to(value: &Value, max: u8) -> Result<u8, ParseError> {
    value.as_u64().filter(|n| *n <= max as u64).map(|n| n as u8).ok_or(ParseError::Invalid)
}

fn text_of(value: &Value, max: usize) -> Result<String, ParseError> {
    value.as_str().filter(|s| !s.is_empty() && s.len() <= max).map(String::from).ok_or(ParseError::Invalid)
}

/// `|` memisahkan bagian yang di-HMAC, jadi tidak boleh ada di dalam id.
fn device_id(msg: &Value) -> Result<String, ParseError> {
    text_of(&msg["device"], 64).and_then(|id| if id.contains('|') { Err(ParseError::Invalid) } else { Ok(id) })
}

fn device_name(value: &Value) -> String {
    let name: String = value.as_str().unwrap_or("").chars().filter(|c| !c.is_control()).take(40).collect();
    match name.trim() {
        "" => "HP".into(),
        n => n.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cmd(json: &str) -> Result<Command, ParseError> {
        match parse(json)? {
            ClientMsg::Cmd(c) => Ok(c),
            other => panic!("bukan perintah: {other:?}"),
        }
    }

    #[test]
    fn terima_perintah() {
        assert_eq!(cmd(r#"{"v":1,"t":"play"}"#), Ok(Command::Play));
        assert_eq!(cmd(r#"{"v":1,"t":"pause"}"#), Ok(Command::Pause));
        assert_eq!(cmd(r#"{"v":1,"t":"next"}"#), Ok(Command::Next));
        assert_eq!(cmd(r#"{"v":1,"t":"prev"}"#), Ok(Command::Prev));
        assert_eq!(cmd(r#"{"v":1,"t":"volume","value":0}"#), Ok(Command::Volume(0)));
        assert_eq!(cmd(r#"{"v":1,"t":"volume","value":100}"#), Ok(Command::Volume(100)));
        assert_eq!(cmd(r#"{"v":1,"t":"seek","value":12.5}"#), Ok(Command::Seek(12.5)));
        assert_eq!(cmd(r#"{"v":1,"t":"shuffle","value":true}"#), Ok(Command::Shuffle(true)));
        for mode in ["off", "all", "one"] {
            assert_eq!(cmd(&format!(r#"{{"v":1,"t":"repeat","value":"{mode}"}}"#)), Ok(Command::Repeat(mode.into())));
        }
    }

    #[test]
    fn terima_pengaturan() {
        let set = |k: &str, v: &str| cmd(&format!(r#"{{"v":1,"t":"set","key":"{k}","value":{v}}}"#));
        assert_eq!(set("sleep", r#""off""#), Ok(Command::Set(Setting::Sleep(Sleep::Off))));
        assert_eq!(set("sleep", r#""song""#), Ok(Command::Set(Setting::Sleep(Sleep::Song))));
        assert_eq!(set("sleep", "45"), Ok(Command::Set(Setting::Sleep(Sleep::Minutes(45)))));
        assert_eq!(set("eq", r#""Bass Boost""#), Ok(Command::Set(Setting::Eq("Bass Boost".into()))));
        assert_eq!(set("crossfade", "10"), Ok(Command::Set(Setting::Crossfade(10))));
        assert_eq!(set("queueEnd", r#""radio""#), Ok(Command::Set(Setting::QueueEnd("radio".into()))));
        assert_eq!(set("replayGain", "true"), Ok(Command::Set(Setting::ReplayGain(true))));
        assert_eq!(set("skipSilence", "false"), Ok(Command::Set(Setting::SkipSilence(false))));
    }

    #[test]
    fn terima_jabat_tangan() {
        assert_eq!(
            parse(r#"{"v":1,"t":"pair","device":"hp-uji","name":" Galaxy A56 ","mac":"ab"}"#),
            Ok(ClientMsg::Pair { device: "hp-uji".into(), name: "Galaxy A56".into(), mac: "ab".into() })
        );
        assert_eq!(
            parse(r#"{"v":1,"t":"auth","device":"hp-uji","mac":"ab"}"#),
            Ok(ClientMsg::Auth { device: "hp-uji".into(), mac: "ab".into() })
        );
    }

    #[test]
    fn tolak_nilai_salah() {
        for bad in [
            "",
            "bukan json",
            "[]",
            r#"{"v":1}"#,
            r#"{"v":1,"t":"hapus"}"#,
            r#"{"v":1,"t":"volume"}"#,
            r#"{"v":1,"t":"volume","value":101}"#,
            r#"{"v":1,"t":"volume","value":-1}"#,
            r#"{"v":1,"t":"volume","value":"30"}"#,
            r#"{"v":1,"t":"seek","value":-1}"#,
            r#"{"v":1,"t":"shuffle"}"#,
            r#"{"v":1,"t":"shuffle","value":"on"}"#,
            r#"{"v":1,"t":"repeat","value":"repeat_all"}"#,
            r#"{"v":1,"t":"set","key":"crossfade","value":11}"#,
            r#"{"v":1,"t":"set","key":"sleep","value":20}"#,
            r#"{"v":1,"t":"set","key":"theme","value":"dark"}"#,
            r#"{"v":1,"t":"set","key":"queueEnd","value":"ulang"}"#,
            r#"{"v":1,"t":"auth","device":"","mac":"ab"}"#,
            r#"{"v":1,"t":"auth","device":"a|b","mac":"ab"}"#,
        ] {
            assert_eq!(parse(bad), Err(ParseError::Invalid), "{bad}");
        }
        assert_eq!(parse(r#"{"v":2,"t":"play"}"#), Err(ParseError::Version));
    }

    #[test]
    fn terima_perintah_pustaka() {
        assert_eq!(cmd(r#"{"v":1,"t":"library","value":""}"#), Ok(Command::Library("".into())));
        assert_eq!(cmd(r#"{"v":1,"t":"library","value":"9f3a"}"#), Ok(Command::Library("9f3a".into())));
        assert_eq!(cmd(r#"{"v":1,"t":"stars","value":[[7,5],[8,0]]}"#), Ok(Command::Stars(vec![(7, 5), (8, 0)])));
        assert_eq!(cmd(r#"{"v":1,"t":"list","id":0,"name":" Malam "}"#), Ok(Command::List { id: 0, name: "Malam".into() }));
        assert_eq!(cmd(r#"{"v":1,"t":"drop","id":3}"#), Ok(Command::Drop(3)));
        assert_eq!(
            cmd(r#"{"v":1,"t":"songs","id":3,"total":5,"from":3,"was":-7,"value":[9,4],"at":1797858425000}"#),
            Ok(Command::Songs { id: 3, total: 5, at: 3, was: Some(-7), songs: vec![9, 4] })
        );
        assert_eq!(
            cmd(r#"{"v":1,"t":"songs","id":3,"total":0,"from":0,"value":[]}"#),
            Ok(Command::Songs { id: 3, total: 0, at: 0, was: None, songs: vec![] }),
            "playlist yang dikosongkan"
        );
    }

    #[test]
    fn tolak_perintah_pustaka_yang_salah() {
        let long = "a".repeat(201);
        for bad in [
            r#"{"v":1,"t":"library"}"#.to_string(),
            format!(r#"{{"v":1,"t":"library","value":"{long}"}}"#),
            r#"{"v":1,"t":"stars","value":[]}"#.into(),
            r#"{"v":1,"t":"stars","value":[[7,6]]}"#.into(),
            r#"{"v":1,"t":"stars","value":[[7,-1]]}"#.into(),
            r#"{"v":1,"t":"stars","value":[[0,3]]}"#.into(),
            r#"{"v":1,"t":"stars","value":[[7]]}"#.into(),
            r#"{"v":1,"t":"stars","value":[[7,3],"x"]}"#.into(),
            format!(r#"{{"v":1,"t":"stars","value":[{}[1,1]]}}"#, "[1,1],".repeat(200)),
            r#"{"v":1,"t":"list","id":-1,"name":"x"}"#.into(),
            r#"{"v":1,"t":"list","id":0,"name":"  "}"#.into(),
            format!(r#"{{"v":1,"t":"list","id":0,"name":"{long}"}}"#),
            r#"{"v":1,"t":"list","name":"x"}"#.into(),
            r#"{"v":1,"t":"drop","id":0}"#.into(),
            r#"{"v":1,"t":"songs","id":0,"total":1,"from":0,"value":[1]}"#.into(),
            r#"{"v":1,"t":"songs","id":3,"total":2,"from":1,"value":[1,2]}"#.into(),
            r#"{"v":1,"t":"songs","id":3,"total":2,"from":0,"value":[]}"#.into(),
            r#"{"v":1,"t":"songs","id":3,"total":100001,"from":0,"value":[1]}"#.into(),
            format!(r#"{{"v":1,"t":"songs","id":3,"total":500,"from":0,"value":[{}1]}}"#, "1,".repeat(400)),
        ] {
            assert_eq!(parse(&bad), Err(ParseError::Invalid), "{bad}");
        }
    }

    #[test]
    fn hanya_perintah_pustaka_yang_boleh_terlambat() {
        let thumbs = Command::Thumbs { to: 0, px: 144, songs: vec![1] };
        for c in [Command::Library("".into()), Command::Stars(vec![(1, 1)]), Command::Drop(1), thumbs] {
            assert!(c.safe_late(), "{c:?}");
        }
        let queue = Command::Queue { name: "".into(), total: 1, at: 0, start: None, shuffle: false, songs: vec![1] };
        for c in [Command::Next, queue, Command::Add { id: 1, next: true }] {
            assert!(!c.safe_late(), "{c:?}");
        }
    }

    #[test]
    fn terima_lagu_yang_dipilih_di_hp() {
        assert_eq!(
            cmd(r#"{"v":1,"t":"queue","name":"Fever Season","total":3,"from":0,"start":2,"value":[7,9,4]}"#),
            Ok(Command::Queue { name: "Fever Season".into(), total: 3, at: 0, start: Some(2), shuffle: false, songs: vec![7, 9, 4] })
        );
        assert_eq!(
            cmd(r#"{"v":1,"t":"queue","total":5,"from":3,"start":null,"shuffle":true,"value":[7,9]}"#),
            Ok(Command::Queue { name: "".into(), total: 5, at: 3, start: None, shuffle: true, songs: vec![7, 9] }),
            "tanpa nama, tombol Acak"
        );
        let long = "長".repeat(300);
        let Ok(Command::Queue { name, .. }) = cmd(&format!(r#"{{"v":1,"t":"queue","name":"{long}\n","total":1,"from":0,"value":[7]}}"#)) else { panic!() };
        assert_eq!(name.chars().count(), 100, "nama yang panjang dipotong, lagunya tetap diputar");
        assert_eq!(cmd(r#"{"v":1,"t":"add","id":7,"next":true}"#), Ok(Command::Add { id: 7, next: true }));
        assert_eq!(cmd(r#"{"v":1,"t":"thumbs","px":144,"value":[7,9]}"#), Ok(Command::Thumbs { to: 0, px: 144, songs: vec![7, 9] }));
        for (asked, given) in [(1, 48), (5000, 400)] {
            let Ok(Command::Thumbs { px, .. }) = cmd(&format!(r#"{{"v":1,"t":"thumbs","px":{asked},"value":[7]}}"#)) else { panic!() };
            assert_eq!(px, given);
        }
    }

    #[test]
    fn tolak_pilihan_lagu_yang_salah() {
        for bad in [
            r#"{"v":1,"t":"queue","total":0,"from":0,"value":[]}"#.to_string(),
            r#"{"v":1,"t":"queue","total":2,"from":1,"value":[1,2]}"#.into(),
            r#"{"v":1,"t":"queue","total":2,"from":0,"start":2,"value":[1,2]}"#.into(),
            r#"{"v":1,"t":"queue","total":2,"from":0,"start":"1","value":[1,2]}"#.into(),
            r#"{"v":1,"t":"queue","total":2,"from":0,"value":[1,0]}"#.into(),
            r#"{"v":1,"t":"add","id":0,"next":true}"#.into(),
            r#"{"v":1,"t":"add","id":7}"#.into(),
            r#"{"v":1,"t":"thumbs","value":[7]}"#.into(),
            r#"{"v":1,"t":"thumbs","px":144,"value":[]}"#.into(),
            format!(r#"{{"v":1,"t":"thumbs","px":144,"value":[{}1]}}"#, "1,".repeat(24)),
        ] {
            assert_eq!(parse(&bad), Err(ParseError::Invalid), "{bad}");
        }
    }

    #[test]
    fn bentuk_event_untuk_jendela() {
        let json = |c: Command| serde_json::to_string(&c).unwrap();
        assert_eq!(json(Command::Library("9f".into())), r#"{"t":"library","value":"9f"}"#);
        assert_eq!(json(Command::Stars(vec![(7, 5)])), r#"{"t":"stars","value":[[7,5]]}"#);
        assert_eq!(json(Command::List { id: 0, name: "Malam".into() }), r#"{"t":"list","value":{"id":0,"name":"Malam"}}"#);
        assert_eq!(
            json(Command::Songs { id: 3, total: 1, at: 0, was: Some(5), songs: vec![9] }),
            r#"{"t":"songs","value":{"id":3,"total":1,"at":0,"was":5,"songs":[9]}}"#
        );
        assert_eq!(
            json(Command::Queue { name: "Malam".into(), total: 2, at: 0, start: Some(1), shuffle: false, songs: vec![9, 4] }),
            r#"{"t":"queue","value":{"name":"Malam","total":2,"at":0,"start":1,"shuffle":false,"songs":[9,4]}}"#
        );
        assert_eq!(json(Command::Add { id: 9, next: false }), r#"{"t":"add","value":{"id":9,"next":false}}"#);
        assert_eq!(json(Command::Thumbs { to: 4, px: 144, songs: vec![9] }), r#"{"t":"thumbs","value":{"to":4,"px":144,"songs":[9]}}"#);

        assert_eq!(json(Command::Play), r#"{"t":"play"}"#);
        assert_eq!(json(Command::Volume(30)), r#"{"t":"volume","value":30}"#);
        assert_eq!(json(Command::Shuffle(false)), r#"{"t":"shuffle","value":false}"#);
        assert_eq!(json(Command::Repeat("one".into())), r#"{"t":"repeat","value":"one"}"#);
        assert_eq!(
            json(Command::Set(Setting::Sleep(Sleep::Minutes(15)))),
            r#"{"t":"set","value":{"key":"sleep","value":15}}"#
        );
        assert_eq!(
            json(Command::Set(Setting::QueueEnd("loop".into()))),
            r#"{"t":"set","value":{"key":"queueEnd","value":"loop"}}"#
        );
    }
}
