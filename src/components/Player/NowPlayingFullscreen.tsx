/**
 * NowPlayingFullscreen.tsx — v2 "Ruang dengar"
 *
 *  ┌──┬──────────────────────────────────────────────────────────┐
 *  │o │                                             [Tutup Esc] │
 *  │b │   ┌────────────┐   Judul besar                           │
 *  │i │   │   cover    │   Artis — album                          │
 *  │  │   │            │   lirik tersinkron (kolom lebar)         │
 *  │  │   └────────────┘                                          │
 *  │  │  0:42 ▁▃▅▇▅▃▁ waveform ▁▃▅▇▅  4:09                        │
 *  │  │  berikutnya…        ⤮ ⏮ ▶ ⏭ ↻          🔊 ───────        │
 *  └──┴──────────────────────────────────────────────────────────┘
 *
 * Pita obi vertikal di kiri memakai warna cover, sama seperti panel kanan.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { scrollIntoContainer } from "../../lib/scrollIntoContainer";
import { usePlayerStore, useSettingsStore, type RepeatMode, type ShuffleMode } from "../../store";
import { getDb, getSongCoverArt } from "../../lib/db";
import { extractDominantColor, toObiColor } from "../../lib/dynamicTheme";
import { getLyricLines } from "../../lib/lyricCache";
import { ensureLyricsLoaded } from "../../lib/lyricLoader";
import { getActiveLine, isSyncedLines, type LyricLine } from "../../lib/lrcParser";
import { audioEngine } from "../../lib/audioEngine";
import { useLang } from "../../lib/i18n";
import { effectiveBitrateKbps } from "../../lib/audioQuality";
import WaveformSeekbar from "../Waveform/WaveformSeekbar";
import CoverArt from "../CoverArt";

interface Props {
  open: boolean;
  onClose: () => void;
  onPlayPause: () => void;
  onNext: () => void;
  onPrev: () => void;
  progress: number;
  isPlaying: boolean;
}

const fmt = (s: number) => {
  if (!s || !isFinite(s)) return "0:00";
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
};

const svg = (children: React.ReactNode, size = 20) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);
const IconPrev = () => svg(<><polygon points="19 20 9 12 19 4 19 20" fill="currentColor" /><line x1="5" y1="19" x2="5" y2="5" /></>, 24);
const IconNext = () => svg(<><polygon points="5 4 15 12 5 20 5 4" fill="currentColor" /><line x1="19" y1="5" x2="19" y2="19" /></>, 24);
const IconPlay = () => svg(<polygon points="7 4 20 12 7 20 7 4" fill="currentColor" stroke="none" />, 28);
const IconPause = () => svg(<><rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none" /><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none" /></>, 28);
const IconShuffle = () => svg(<><polyline points="16 3 21 3 21 8" /><line x1="4" y1="20" x2="21" y2="3" /><polyline points="21 16 21 21 16 21" /><line x1="15" y1="15" x2="21" y2="21" /><line x1="4" y1="4" x2="9" y2="9" /></>, 18);
const IconRepeat = () => svg(<><polyline points="17 1 21 5 17 9" /><path d="M3 11V9a4 4 0 0 1 4-4h14" /><polyline points="7 23 3 19 7 15" /><path d="M21 13v2a4 4 0 0 1-4 4H3" /></>, 18);
const IconClose = () => svg(<path d="M6 6l12 12M18 6L6 18" />, 16);
const IconVol = ({ v }: { v: number }) => svg(
  <>
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" />
    {v === 0
      ? <><line x1="23" y1="9" x2="17" y2="15" /><line x1="17" y1="9" x2="23" y2="15" /></>
      : v < 50 ? <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      : <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />}
  </>, 18);

// ─── Lirik ───────────────────────────────────────────────────────────────────
function FullscreenLyrics({ songPath, currentTime, offsetMs }: {
  songPath: string; currentTime: number; offsetMs: number;
}) {
  const { t } = useLang();
  const { lyricsOfflineCache } = useSettingsStore() as { lyricsOfflineCache?: boolean };
  const [lines, setLines] = useState<LyricLine[]>([]);
  const activeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!songPath) { setLines([]); return; }
    let cancelled = false;
    setLines(getLyricLines(songPath));
    void ensureLyricsLoaded(songPath, lyricsOfflineCache !== false).then(() => {
      if (!cancelled) setLines(getLyricLines(songPath));
    });
    const poll = setInterval(() => {
      const next = getLyricLines(songPath);
      setLines(prev => (prev.length !== next.length ? next : prev));
    }, 1500);
    return () => { cancelled = true; clearInterval(poll); };
  }, [songPath, lyricsOfflineCache]);

  const synced = isSyncedLines(lines);
  const activeIdx = getActiveLine(lines, currentTime + offsetMs / 1000);

  // Saat pertama tampil langsung lompat ke baris aktif; setelahnya bergulir halus.
  const firstScroll = useRef(true);
  useEffect(() => {
    if (!activeRef.current) return;
    scrollIntoContainer(activeRef.current, "center", firstScroll.current ? "auto" : "smooth");
    firstScroll.current = false;
  }, [activeIdx, lines.length]);

  if (!lines.length) {
    return <p className="npfs-lyrics-empty">{t.nowPlayingNoLyrics}</p>;
  }

  return (
    <div className={`npfs-lyrics${synced ? "" : " is-plain"}`}>
      {lines.map((line, i) => (
        <div
          key={`${line.time}-${i}`}
          ref={i === activeIdx ? activeRef : undefined}
          className={`npfs-line ${i === activeIdx ? "is-active" : activeIdx >= 0 && i < activeIdx ? "is-past" : ""}`}
          onClick={synced ? () => audioEngine.seek(line.time) : undefined}
          title={synced ? fmt(line.time) : undefined}
        >
          {line.text || "♪"}
        </div>
      ))}
    </div>
  );
}

// ─── Main ────────────────────────────────────────────────────────────────────
export default function NowPlayingFullscreen({
  open, onClose, onPlayPause, onNext, onPrev, progress, isPlaying,
}: Props) {
  const {
    currentSong, currentTime, duration, getUpNext,
    volume, setVolume, shuffleMode, repeatMode, cycleShuffleMode, cycleRepeatMode,
  } = usePlayerStore();
  const { lyricsOffsetMs } = useSettingsStore() as { lyricsOffsetMs?: number };
  const { t, lang } = useLang();
  const L = (id: string, en: string) => (lang === "id" ? id : en);

  const [coverSrc, setCoverSrc] = useState<string | null>(null);
  const [obi, setObi] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const lastVolume = useRef(volume || 80);

  const upNext = getUpNext ? getUpNext(1)[0]?.song ?? null : null;
  const dur = duration || audioEngine.duration || 0;
  const ct = currentTime ?? audioEngine.currentTime ?? 0;

  useEffect(() => {
    if (!open) { setMounted(false); return; }
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, [open]);

  // Cover: selalu reset dulu supaya lagu tanpa cover tidak memakai cover lagu sebelumnya.
  useEffect(() => {
    if (!open || !currentSong) return;
    let cancelled = false;
    setCoverSrc(currentSong.cover_art ?? null);
    if (!currentSong.cover_art && currentSong.has_cover) {
      getDb().then(db => getSongCoverArt(db, currentSong.id))
        .then(url => { if (!cancelled) setCoverSrc(url); })
        .catch(() => {});
    }
    return () => { cancelled = true; };
  }, [open, currentSong?.id, currentSong?.cover_art, currentSong?.has_cover]);

  useEffect(() => {
    let cancelled = false;
    setObi(null);
    if (coverSrc) extractDominantColor(coverSrc).then(c => { if (!cancelled && c) setObi(toObiColor(c)); });
    return () => { cancelled = true; };
  }, [coverSrc]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
      if (e.key === " ") { e.preventDefault(); onPlayPause(); }
      if (e.key === "ArrowRight" && !e.ctrlKey) { e.preventDefault(); onNext(); }
      if (e.key === "ArrowLeft" && !e.ctrlKey) { e.preventDefault(); onPrev(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose, onPlayPause, onNext, onPrev]);

  const handleVolume = useCallback((v: number) => {
    if (v > 0) lastVolume.current = v;
    setVolume(v);
    audioEngine.setVolume(v);
  }, [setVolume]);

  if (!open || !currentSong) return null;

  const mode: ShuffleMode = shuffleMode ?? "off";
  const repeat: RepeatMode = repeatMode ?? "repeat_all";
  const repeatVis = repeat === "repeat_one" ? "one" : (repeat === "repeat_all" || repeat === "repeat_category") ? "all" : "off";
  const bitrate = effectiveBitrateKbps(currentSong);
  const bitrateText = bitrate ? (bitrate >= 1000 ? `${(bitrate / 1000).toFixed(2).replace(".", ",")} Mbps` : `${bitrate} kbps`) : "";
  const meta = [currentSong.format?.toUpperCase(), bitrateText].filter(Boolean).join(" · ");
  const bits = (currentSong as any).bits_per_sample as number | undefined;
  const rate = (currentSong as any).sample_rate as number | undefined;
  const resolution = [bits ? `${bits}-bit` : "", rate ? `${+(rate / 1000).toFixed(1)} kHz` : ""].filter(Boolean).join(" / ");
  const quality = [currentSong.format?.toUpperCase(), resolution || bitrateText].filter(Boolean).join(" · ");

  return (
    <div
      className={`npfs ${mounted ? "is-in" : ""}`}
      role="dialog"
      aria-modal
      aria-label={t.nowPlayingTitle}
      style={{ "--obi": obi ?? "var(--accent)" } as React.CSSProperties}
    >
      {/* Latar: cover blur, digelapkan */}
      <div className="npfs-bg" aria-hidden>
        {coverSrc && <img src={coverSrc} alt="" />}
      </div>

      {/* Obi */}
      <aside className="npfs-obi">
        <div className="npfs-obi-title">{currentSong.title}</div>
        {meta && <div className="npfs-obi-meta">{meta}</div>}
      </aside>

      <button className="npfs-close" onClick={onClose} title={L("Tutup (Esc)", "Close (Esc)")}>
        <IconClose /> {t.closeFullscreen}
      </button>

      <main className="npfs-stage">
        <div className="npfs-cover">
          {coverSrc
            ? <img src={coverSrc} alt="" />
            : <CoverArt id={currentSong.id} coverArt={null} hasCover={false} size={480} style={{ width: "100%", height: "100%", borderRadius: 0 }} />}
        </div>

        <section className="npfs-text">
          <h1 className="npfs-title">{currentSong.title}</h1>
          <p className="npfs-artist">{currentSong.artist}</p>
          {(currentSong.album || quality) && (
            <p className="npfs-album">
              {currentSong.album}
              {currentSong.album && quality && <span className="npfs-sep" aria-hidden>·</span>}
              {quality && <span className="npfs-quality">{quality}</span>}
            </p>
          )}
          {currentSong.path && (
            <FullscreenLyrics songPath={currentSong.path} currentTime={ct} offsetMs={lyricsOffsetMs ?? 0} />
          )}
        </section>
      </main>

      <footer className="npfs-controls">
        <div className="npfs-seek">
          <span>{fmt(ct)}</span>
          <div className="npfs-wave">
            <WaveformSeekbar filePath={currentSong.path} progress={progress} onSeek={p => audioEngine.seekPercent(p)} height={40} barCount={220} variant="bars" />
          </div>
          <span>{fmt(dur)}</span>
        </div>

        <div className="npfs-row">
          <div className="npfs-next">
            {upNext && (
              <button className="npfs-next-card" onClick={onNext} title={L("Putar berikutnya", "Play next")}>
                <CoverArt id={upNext.id} coverArt={upNext.cover_art} hasCover={upNext.has_cover} size={40} />
                <span className="npfs-next-text">
                  <span className="npfs-next-label">{L("Berikutnya", "Up next")}</span>
                  <span className="npfs-next-title">{upNext.title}</span>
                  <span className="npfs-next-artist">{upNext.artist}</span>
                </span>
              </button>
            )}
          </div>

          <div className="npfs-transport">
            <button className={`npfs-btn ${mode !== "off" ? "is-on" : ""}`} onClick={cycleShuffleMode} aria-pressed={mode !== "off"} title={L("Acak", "Shuffle")}><IconShuffle /></button>
            <button className="npfs-btn is-lg" onClick={onPrev} title={t.nowPlayingPrev}><IconPrev /></button>
            <button className="npfs-play" onClick={onPlayPause} aria-label={isPlaying ? L("Jeda", "Pause") : L("Putar", "Play")}>
              {isPlaying ? <IconPause /> : <IconPlay />}
            </button>
            <button className="npfs-btn is-lg" onClick={onNext} title={t.nowPlayingNext}><IconNext /></button>
            <button className={`npfs-btn ${repeatVis !== "off" ? "is-on" : ""}`} onClick={cycleRepeatMode} title={L("Ulang", "Repeat")}>
              <IconRepeat />
              {repeatVis === "one" && <span className="npfs-badge">1</span>}
            </button>
          </div>

          <div className="npfs-volume">
            <button className="npfs-btn" onClick={() => handleVolume(volume === 0 ? lastVolume.current : 0)} title={volume === 0 ? L("Bunyikan", "Unmute") : L("Bisukan", "Mute")}>
              <IconVol v={volume} />
            </button>
            <input type="range" min={0} max={100} value={volume} onChange={e => handleVolume(+e.target.value)} aria-label="Volume"
              style={{ "--vol": `${volume}%` } as React.CSSProperties} />
          </div>
        </div>
      </footer>
    </div>
  );
}
