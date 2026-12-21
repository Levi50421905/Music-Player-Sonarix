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
        "set" => Command::Set(setting(msg["key"].as_str().ok_or(Invalid)?, value)?),
        _ => return Err(Invalid),
    };
    Ok(ClientMsg::Cmd(command))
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
    fn bentuk_event_untuk_jendela() {
        let json = |c: Command| serde_json::to_string(&c).unwrap();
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
