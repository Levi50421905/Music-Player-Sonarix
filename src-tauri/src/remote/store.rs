//! Pengaturan remote dan daftar HP yang sudah dikenal.

use super::auth::random_hex;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteConfig {
    pub enabled: bool,
    pub pc_id: String,
    pub name: String,
    pub devices: Vec<Device>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub key: String,
    pub added_at: u64,
}

impl RemoteConfig {
    fn fresh() -> Self {
        let name = std::env::var("COMPUTERNAME").ok().filter(|n| !n.trim().is_empty());
        Self { enabled: false, pc_id: random_hex(8), name: name.unwrap_or_else(|| "PC".into()), devices: vec![] }
    }

    fn is_valid(&self) -> bool {
        self.pc_id.len() == 16 && self.pc_id.bytes().all(|b| b.is_ascii_hexdigit()) && !self.name.trim().is_empty()
    }
}

/// File yang hilang atau rusak menghasilkan pengaturan baru, dengan remote mati.
pub fn load(path: &Path) -> RemoteConfig {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<RemoteConfig>(&text).ok())
        .filter(RemoteConfig::is_valid)
        .unwrap_or_else(RemoteConfig::fresh)
}

/// Ditulis ke file sementara dulu, supaya listrik padam tidak merusak file lama.
pub fn save(path: &Path, c: &RemoteConfig) -> std::io::Result<()> {
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(c)?)?;
    std::fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    struct Dir(PathBuf);
    impl Dir {
        fn new() -> Self {
            let d = std::env::temp_dir().join(format!("sonarix-remote-{}", random_hex(8)));
            std::fs::create_dir_all(&d).unwrap();
            Dir(d)
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn is_fresh(c: &RemoteConfig) {
        assert!(!c.enabled);
        assert!(c.devices.is_empty());
        assert!(!c.name.is_empty());
        assert!(c.pc_id.len() == 16 && c.pc_id.bytes().all(|b| b.is_ascii_hexdigit()));
    }

    #[test]
    fn simpan_dan_baca() {
        let d = Dir::new();
        let path = d.0.join("remote.json");
        is_fresh(&load(&path));

        let mut c = load(&path);
        c.enabled = true;
        c.name = "PC Kamar".into();
        c.devices.push(Device { id: "hp".into(), name: "A56".into(), key: "ab".into(), added_at: 5 });
        save(&path, &c).unwrap();
        assert_eq!(load(&path), c);

        c.devices.clear();
        save(&path, &c).unwrap();
        assert_eq!(load(&path), c, "menimpa file lama");
        assert_eq!(std::fs::read_dir(&d.0).unwrap().count(), 1, "file sementara tidak tertinggal");
    }

    #[test]
    fn file_rusak_menjadi_baru() {
        let d = Dir::new();
        let path = d.0.join("remote.json");
        std::fs::write(&path, "{\"enabled\":tr").unwrap();
        is_fresh(&load(&path));
        std::fs::write(&path, r#"{"enabled":true,"pc_id":"x","name":"PC","devices":[]}"#).unwrap();
        is_fresh(&load(&path));
    }
}
