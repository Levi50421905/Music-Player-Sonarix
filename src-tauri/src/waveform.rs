//! Bentuk gelombang lagu. Berkas dibaca sedikit demi sedikit, tidak pernah dimuat utuh ke RAM.

use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::probe::Hint;
use tokio::sync::Semaphore;

const POINTS: usize = 1024;
/// Jumlah sampel per potongan. Panjang lagu tidak selalu ditulis di berkasnya,
/// jadi potongan kecil ini baru dibagi menjadi titik setelah lagu habis dibaca.
const CHUNK: usize = 2048;
/// Dibaca juga oleh jendela: hasil yang dibatalkan tidak boleh diingat sebagai "tidak ada waveform".
const CANCELLED: &str = "dibatalkan";

/// Satu lagu sekali waktu, supaya ganti lagu berkali-kali tidak membebani PC.
static ONE_AT_A_TIME: Semaphore = Semaphore::const_new(1);
/// Nomor permintaan terakhir. Hitungan untuk permintaan yang lebih lama dihentikan,
/// supaya lagu panjang yang sudah dilewati tidak menahan lagu yang sekarang.
static LAST: AtomicU64 = AtomicU64::new(0);

/// Kerasnya suara (RMS) di 1024 titik sepanjang lagu.
#[tauri::command]
pub async fn waveform_peaks(path: String) -> Result<Vec<f32>, String> {
    let mine = LAST.fetch_add(1, Ordering::Relaxed) + 1;
    let _turn = ONE_AT_A_TIME.acquire().await.map_err(|e| e.to_string())?;
    let replaced = move || LAST.load(Ordering::Relaxed) != mine;
    tauri::async_runtime::spawn_blocking(move || peaks(&path, POINTS, replaced)).await.map_err(|e| e.to_string())?
}

fn peaks(path: &str, count: usize, stop: impl Fn() -> bool) -> Result<Vec<f32>, String> {
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hint = Hint::new();
    if let Some(ext) = Path::new(path).extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let source = MediaSourceStream::new(Box::new(file), Default::default());
    let mut format = symphonia::default::get_probe()
        .format(&hint, source, &Default::default(), &Default::default())
        .map_err(|e| e.to_string())?
        .format;
    let track = format.tracks().iter().find(|t| t.codec_params.codec != CODEC_TYPE_NULL).ok_or("tidak ada suara")?;
    let id = track.id;
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| e.to_string())?;

    let mut chunks: Vec<f32> = Vec::new();
    let (mut sum, mut n) = (0f32, 0usize);
    let mut samples: Option<SampleBuffer<f32>> = None;
    while let Ok(packet) = format.next_packet() {
        if stop() {
            return Err(CANCELLED.into());
        }
        if packet.track_id() != id {
            continue;
        }
        let decoded = match decoder.decode(&packet) {
            Ok(d) => d,
            Err(Error::DecodeError(_)) => continue,
            Err(_) => break,
        };
        let spec = *decoded.spec();
        let needed = decoded.frames() * spec.channels.count();
        if samples.as_ref().map_or(true, |b| b.capacity() < needed) {
            samples = Some(SampleBuffer::new(decoded.capacity() as u64, spec));
        }
        let buffer = samples.as_mut().unwrap();
        buffer.copy_interleaved_ref(decoded);
        for s in buffer.samples().iter().step_by(spec.channels.count()) {
            sum += s * s;
            n += 1;
            if n == CHUNK {
                chunks.push(sum / n as f32);
                (sum, n) = (0.0, 0);
            }
        }
    }
    if n > 0 && chunks.is_empty() {
        chunks.push(sum / n as f32);
    }
    if chunks.is_empty() {
        return Err("tidak ada suara".into());
    }
    let len = chunks.len();
    Ok((0..count)
        .map(|i| {
            let from = i * len / count;
            let part = &chunks[from..((i + 1) * len / count).max(from + 1)];
            (part.iter().sum::<f32>() / part.len() as f32).sqrt()
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav(name: &str, samples: impl Iterator<Item = i16>) -> String {
        let path = std::env::temp_dir().join(format!("sonarix-{}-{name}.wav", std::process::id()));
        let spec = hound::WavSpec { channels: 2, sample_rate: 44_100, bits_per_sample: 16, sample_format: hound::SampleFormat::Int };
        let mut w = hound::WavWriter::create(&path, spec).unwrap();
        for s in samples {
            w.write_sample(s).unwrap();
            w.write_sample(0i16).unwrap();
        }
        w.finalize().unwrap();
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn mengikuti_keras_pelannya_lagu() {
        let path = wav("keras", (0..400_000).map(|i| if i < 200_000 { 1_638 } else { 16_384 }));
        let p = peaks(&path, 100, || false).unwrap();
        std::fs::remove_file(&path).unwrap();
        assert_eq!(p.len(), 100);
        assert!((p[10] - 0.05).abs() < 0.01, "{}", p[10]);
        assert!((p[90] - 0.5).abs() < 0.01, "{}", p[90]);
    }

    #[test]
    fn lagu_sangat_pendek_tetap_penuh() {
        let path = wav("pendek", (0..3_000).map(|_| 16_384));
        let p = peaks(&path, 1024, || false).unwrap();
        std::fs::remove_file(&path).unwrap();
        assert_eq!(p.len(), 1024);
        assert!(p.iter().all(|v| *v > 0.4));
    }

    #[test]
    fn berkas_yang_bukan_lagu_ditolak() {
        let path = std::env::temp_dir().join(format!("sonarix-{}-bukan.mp3", std::process::id()));
        std::fs::write(&path, b"bukan lagu").unwrap();
        assert!(peaks(&path.to_string_lossy(), 10, || false).is_err());
        std::fs::remove_file(&path).unwrap();
        assert!(peaks("Z:/tidak/ada.flac", 10, || false).is_err());
    }

    #[test]
    fn berhenti_saat_lagunya_sudah_diganti() {
        let path = wav("diganti", (0..400_000).map(|_| 16_384));
        let asked = std::cell::Cell::new(0);
        let result = peaks(&path, 100, || {
            asked.set(asked.get() + 1);
            asked.get() > 3
        });
        std::fs::remove_file(&path).unwrap();
        assert_eq!(result, Err(CANCELLED.to_string()));
        assert_eq!(asked.get(), 4);
    }
}
