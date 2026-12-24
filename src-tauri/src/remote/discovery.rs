//! Cara HP menemukan PC: alamat di kode QR, dan pengumuman mDNS kalau alamatnya berubah.

use mdns_sd::{ServiceDaemon, ServiceInfo};
use std::net::{IpAddr, Ipv4Addr, UdpSocket};

const SERVICE: &str = "_sonarix._tcp.local.";

/// Alamat yang masuk akal dicoba HP, yang dipakai untuk internet lebih dulu.
fn choose(main: Option<Ipv4Addr>, all: &[Ipv4Addr]) -> Vec<String> {
    let mut chosen: Vec<Ipv4Addr> = Vec::new();
    for ip in main.iter().chain(all) {
        if ip.is_private() && !chosen.contains(ip) {
            chosen.push(*ip);
        }
    }
    chosen.iter().take(4).map(|ip| ip.to_string()).collect()
}

pub fn addresses() -> Vec<String> {
    let all: Vec<Ipv4Addr> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .iter()
        .filter_map(|i| match i.ip() {
            IpAddr::V4(ip) => Some(ip),
            IpAddr::V6(_) => None,
        })
        .collect();
    choose(main_address(), &all)
}

/// `connect` UDP hanya memilih rute, tidak mengirim apa pun.
fn main_address() -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:9").ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(ip) => Some(ip),
        IpAddr::V6(_) => None,
    }
}

pub fn pairing_url(pc_id: &str, name: &str, addresses: &[String], port: u16, code: &str) -> String {
    let name: String = name
        .bytes()
        .map(|b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect();
    format!("sonarix://pair?v=1&id={pc_id}&n={name}&h={}&p={port}&c={code}", addresses.join(","))
}

/// Pengumuman di jaringan rumah, berhenti sendiri saat dibuang.
pub struct Announcement(ServiceDaemon);

impl Announcement {
    pub fn new(pc_id: &str, name: &str, port: u16) -> mdns_sd::Result<Self> {
        let info = ServiceInfo::new(
            SERVICE,
            name,
            &format!("sonarix-{pc_id}.local."),
            "",
            port,
            &[("id", pc_id), ("v", "1")][..],
        )?
        .enable_addr_auto();
        let daemon = ServiceDaemon::new()?;
        daemon.register(info)?;
        Ok(Self(daemon))
    }
}

impl Drop for Announcement {
    fn drop(&mut self) {
        let _ = self.0.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(s: &str) -> Ipv4Addr {
        s.parse().unwrap()
    }

    #[test]
    fn alamat_utama_lebih_dulu() {
        let all = ["127.0.0.1", "172.20.0.1", "192.168.0.112", "8.8.8.8", "10.0.0.2"].map(ip);
        assert_eq!(choose(Some(ip("192.168.0.112")), &all), ["192.168.0.112", "172.20.0.1", "10.0.0.2"]);
        assert_eq!(choose(None, &all).len(), 3);
        assert_eq!(choose(Some(ip("8.8.8.8")), &all).len(), 3, "alamat publik tidak ikut");
    }

    #[test]
    fn paling_banyak_empat_alamat() {
        let all: Vec<_> = (1..9).map(|n| Ipv4Addr::new(192, 168, n, 1)).collect();
        assert_eq!(choose(None, &all).len(), 4);
    }

    #[test]
    fn isi_kode_qr() {
        let hosts = ["192.168.0.112".to_string(), "10.0.0.2".to_string()];
        assert_eq!(
            pairing_url("0123456789abcdef", "PC Kamar & é", &hosts, 47820, "00ff"),
            "sonarix://pair?v=1&id=0123456789abcdef&n=PC%20Kamar%20%26%20%C3%A9&h=192.168.0.112,10.0.0.2&p=47820&c=00ff"
        );
    }
}
