//! Kode QR sekali pakai, kunci tiap HP, dan pembatas percobaan.
//! Kode dan kunci tidak pernah dikirim lewat jaringan, hanya HMAC-nya.

use hmac::{Hmac, KeyInit, Mac};
use rand::RngExt;
use sha2::Sha256;
use std::collections::HashMap;
use std::net::IpAddr;
use std::time::{Duration, Instant};

pub const CODE_TTL: Duration = Duration::from_secs(300);
const MAX_FAILS: u32 = 5;
const BLOCK: Duration = Duration::from_secs(60);

fn unhex(text: &str) -> Option<Vec<u8>> {
    let digits: Vec<u8> = text.chars().map(|c| c.to_digit(16).map(|d| d as u8)).collect::<Option<_>>()?;
    digits.len().is_multiple_of(2).then(|| digits.chunks(2).map(|p| p[0] << 4 | p[1]).collect())
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn hmac(key_hex: &str, label: &str, nonce: &str, device: &str) -> Option<Hmac<Sha256>> {
    let mut h = Hmac::<Sha256>::new_from_slice(&unhex(key_hex)?).ok()?;
    h.update(format!("{label}|{nonce}|{device}").as_bytes());
    Some(h)
}

pub fn mac(key_hex: &str, label: &str, nonce: &str, device: &str) -> Option<String> {
    Some(hex(&hmac(key_hex, label, nonce, device)?.finalize().into_bytes()))
}

/// Membandingkan dalam waktu tetap.
pub fn verify(key_hex: &str, label: &str, nonce: &str, device: &str, mac: &str) -> bool {
    match (hmac(key_hex, label, nonce, device), unhex(mac)) {
        (Some(h), Some(given)) => h.verify_slice(&given).is_ok(),
        _ => false,
    }
}

pub fn random_hex(bytes: usize) -> String {
    let mut rng = rand::rng();
    (0..bytes).map(|_| format!("{:02x}", rng.random::<u8>())).collect()
}

pub struct PairingCode {
    code: String,
    expires: Instant,
    used: bool,
}

impl PairingCode {
    pub fn new(now: Instant) -> Self {
        Self { code: random_hex(16), expires: now + CODE_TTL, used: false }
    }

    pub fn code(&self) -> &str {
        &self.code
    }

    /// Kunci untuk HP ini, kalau kodenya masih berlaku. Sesudah itu kode tidak bisa dipakai lagi.
    pub fn take_if_valid(&mut self, now: Instant, nonce: &str, device: &str, mac: &str) -> Option<String> {
        if self.used || now >= self.expires || !verify(&self.code, "pair", nonce, device, mac) {
            return None;
        }
        self.used = true;
        self::mac(&self.code, "key", nonce, device)
    }
}

#[derive(Default)]
pub struct FailGuard {
    fails: HashMap<IpAddr, (u32, Instant)>,
}

impl FailGuard {
    pub fn blocked(&self, ip: IpAddr, now: Instant) -> bool {
        self.fails.get(&ip).is_some_and(|(n, last)| *n >= MAX_FAILS && now.duration_since(*last) < BLOCK)
    }

    pub fn fail(&mut self, ip: IpAddr, now: Instant) {
        self.fails.retain(|_, (_, last)| now.duration_since(*last) < BLOCK);
        let entry = self.fails.entry(ip).or_insert((0, now));
        *entry = (entry.0 + 1, now);
    }

    pub fn clear(&mut self, ip: IpAddr) {
        self.fails.remove(&ip);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CODE: &str = "00112233445566778899aabbccddeeff";
    const DEV: &str = "hp-uji";

    fn nonce() -> String {
        "a1".repeat(32)
    }

    #[test]
    fn contoh_kunci() {
        let n = nonce();
        let key = "471062e607734db35d44dc42dcc038fbb2afdca61d89785b115490213b073472";
        assert_eq!(
            mac(CODE, "pair", &n, DEV).unwrap(),
            "583553a67df800c9dd6fa505dc7f815f870efc37ae9b654c5129d15fe663038c"
        );
        assert_eq!(mac(CODE, "key", &n, DEV).unwrap(), key);
        assert_eq!(
            mac(key, "auth", &n, DEV).unwrap(),
            "53051490a66b9cf1eb322f77445a69127c820f65c1df82b4fa523b7cd033c303"
        );
    }

    #[test]
    fn verifikasi_menolak_yang_berbeda() {
        let n = nonce();
        let good = mac(CODE, "pair", &n, DEV).unwrap();
        assert!(verify(CODE, "pair", &n, DEV, &good));
        assert!(!verify(CODE, "auth", &n, DEV, &good));
        assert!(!verify(CODE, "pair", &n, "hp-lain", &good));
        assert!(!verify(CODE, "pair", &n, DEV, &good[..32]));
        assert!(!verify(CODE, "pair", &n, DEV, ""));
        assert!(!verify("bukan hex", "pair", &n, DEV, &good));
        assert_eq!(mac("é1", "pair", &n, DEV), None);
    }

    #[test]
    fn acak_dan_berupa_hex() {
        let (a, b) = (random_hex(16), random_hex(16));
        assert_eq!(a.len(), 32);
        assert!(a.bytes().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    #[test]
    fn kode_sekali_pakai() {
        let now = Instant::now();
        let mut p = PairingCode::new(now);
        let n = nonce();
        let good = mac(p.code(), "pair", &n, DEV).unwrap();
        let key = mac(p.code(), "key", &n, DEV);
        assert_eq!(p.take_if_valid(now, &n, DEV, &"0".repeat(64)), None);
        assert_eq!(p.take_if_valid(now, &n, DEV, &good), key);
        assert!(key.is_some());
        assert_eq!(p.take_if_valid(now, &n, DEV, &good), None);
    }

    #[test]
    fn kode_kedaluwarsa() {
        let now = Instant::now();
        let n = nonce();
        for (secs, ok) in [(299, true), (301, false)] {
            let mut p = PairingCode::new(now);
            let good = mac(p.code(), "pair", &n, DEV).unwrap();
            let at = now + Duration::from_secs(secs);
            assert_eq!(p.take_if_valid(at, &n, DEV, &good).is_some(), ok, "{secs} detik");
        }
    }

    #[test]
    fn blokir_setelah_lima() {
        let now = Instant::now();
        let (a, b): (IpAddr, IpAddr) = ("192.168.0.5".parse().unwrap(), "192.168.0.6".parse().unwrap());
        let mut g = FailGuard::default();
        for _ in 0..4 {
            g.fail(a, now);
        }
        assert!(!g.blocked(a, now));
        g.fail(a, now);
        assert!(g.blocked(a, now));
        assert!(!g.blocked(b, now));
        let later = now + Duration::from_secs(61);
        assert!(!g.blocked(a, later));
        g.fail(a, later);
        assert!(!g.blocked(a, later), "hitungan mulai lagi dari awal");
        for _ in 0..4 {
            g.fail(a, later);
        }
        assert!(g.blocked(a, later));
        g.clear(a);
        assert!(!g.blocked(a, later));
    }
}
