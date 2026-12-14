/**
 * PlayerBarV2.tsx — v9 "Dock"
 *
 * Satu baris setinggi 84px di bawah layar:
 *   [cover + judul]   [transport + seekbar waveform]   [lirik, antrian, lainnya, volume]
 *
 * Fitur yang dulu tersebar di baris kecil (kecepatan, A–B loop, gaya waveform,
 * bookmark, sleep timer) tetap ada; yang jarang dipakai masuk ke menu "Lainnya".
 */

import { useCallback, useRef, useState } from "react";
import { usePlayerStore, useSettingsStore } from "../../store";
import { audioEngine }    from "../../lib/audioEngine";
import type { PreloadState } from "../../lib/audioEngine";
import CoverArt           from "../CoverArt";
import WaveformSeekbar    from "../Waveform/WaveformSeekbar";
import type { ShuffleMode, RepeatMode } from "../../store";
import { SleepTimerBanner, type SleepTimerState } from "./SleepTimer";
import AudioQualityBadge from "./AudioQualityBadge";
import { getBookmarksForSong } from "../../lib/bookmarks";
import BookmarkPopover from "./BookmarkPopover";
import { useLang } from "../../lib/i18n";

interface Props {
  onPlayPause:    () => void;
  onNext:         () => void;
  onPrev:         () => void;
  onRating:       (songId: number, stars: number) => void;
  preloadState?:  PreloadState;
  playbackSpeed?: number;
  onSpeedChange?: (s: number) => void;
  sleepTimer?:    SleepTimerState;
  onClearSleepTimer?: () => void;
  abLoop?: { a: number | null; b: number | null };
  onSetAbA?: () => void;
  onSetAbB?: () => void;
  onClearAb?: () => void;
  onOpenFullscreen?: () => void;
  /** Panel kanan: antrian */
  queueOpen?: boolean;
  onToggleQueue?: () => void;
  /** Tombol sleep timer (dirender oleh App karena state-nya di sana) */
  sleepSlot?: React.ReactNode;
}

type SeekMode = "bars" | "mirror" | "line" | "progress";
const SEEK_MODES: SeekMode[] = ["bars", "mirror", "line", "progress"];
const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

const fmt = (s: number) => {
  if (!s || !isFinite(s)) return "0:00";
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
};

// ─── Ikon ─────────────────────────────────────────────────────────────────────
const svg = (children: React.ReactNode, size = 18) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);
const IconPrev   = () => svg(<><polygon points="19 20 9 12 19 4 19 20" fill="currentColor" /><line x1="5" y1="19" x2="5" y2="5" /></>);
const IconNext   = () => svg(<><polygon points="5 4 15 12 5 20 5 4" fill="currentColor" /><line x1="19" y1="5" x2="19" y2="19" /></>);
const IconPlay   = () => svg(<polygon points="7 4 20 12 7 20 7 4" fill="currentColor" stroke="none" />, 20);
const IconPause  = () => svg(<><rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none" /><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none" /></>, 20);
const IconShuffle = () => svg(<><polyline points="16 3 21 3 21 8" /><line x1="4" y1="20" x2="21" y2="3" /><polyline points="21 16 21 21 16 21" /><line x1="15" y1="15" x2="21" y2="21" /><line x1="4" y1="4" x2="9" y2="9" /></>, 16);
const IconRepeat = () => svg(<><polyline points="17 1 21 5 17 9" /><path d="M3 11V9a4 4 0 0 1 4-4h14" /><polyline points="7 23 3 19 7 15" /><path d="M21 13v2a4 4 0 0 1-4 4H3" /></>, 16);
const IconLyrics = () => svg(<><path d="M4 6h10M4 11h10M4 16h6" /><circle cx="18" cy="16" r="2.5" /><path d="M20.5 16V5l-3 1" /></>, 17);
const IconQueue  = () => svg(<><path d="M3 6h13M3 12h13M3 18h8" /><polygon points="17 15 22 18 17 21 17 15" fill="currentColor" /></>, 17);
const IconMore   = () => svg(<><circle cx="5" cy="12" r="1.3" fill="currentColor" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /><circle cx="19" cy="12" r="1.3" fill="currentColor" /></>, 17);
const IconExpand = () => svg(<><path d="M8 3H5a2 2 0 0 0-2 2v3" /><path d="M21 8V5a2 2 0 0 0-2-2h-3" /><path d="M3 16v3a2 2 0 0 0 2 2h3" /><path d="M16 21h3a2 2 0 0 0 2-2v-3" /></>, 16);
const IconBookmark = () => svg(<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />, 16);
const IconVol = ({ v }: { v: number }) => svg(
  <>
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" />
    {v === 0
      ? <><line x1="23" y1="9" x2="17" y2="15" /><line x1="17" y1="9" x2="23" y2="15" /></>
      : v < 50 ? <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      : <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />}
  </>, 17);

// ─── Seekbar polos ────────────────────────────────────────────────────────────
function ProgressLine({ progress, duration }: { progress: number; duration: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ pct: number; label: string } | null>(null);
  const pctAt = (e: React.MouseEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  };
  return (
    <div
      ref={ref}
      onClick={e => audioEngine.seekPercent(pctAt(e) * 100)}
      onMouseMove={e => { const p = pctAt(e); setHover({ pct: p * 100, label: fmt(p * duration) }); }}
      onMouseLeave={() => setHover(null)}
      style={{ height: "100%", cursor: "pointer", position: "relative", display: "flex", alignItems: "center" }}
    >
      <div style={{ position: "absolute", left: 0, right: 0, height: 4, borderRadius: 2, background: "var(--bg-subtle)" }}>
        <div style={{ position: "absolute", inset: 0, width: `${progress}%`, borderRadius: 2, background: "var(--accent-light)", transition: "width 0.3s linear" }} />
      </div>
      {hover && (
        <div style={{
          position: "absolute", bottom: "calc(100% + 4px)", left: `${hover.pct}%`, transform: "translateX(-50%)",
          background: "var(--bg-overlay)", border: "1px solid var(--border-medium)", borderRadius: 5,
          padding: "2px 7px", fontSize: 12, pointerEvents: "none", whiteSpace: "nowrap",
        }}>{hover.label}</div>
      )}
    </div>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────
export default function PlayerBarV2({
  onPlayPause, onNext, onPrev, preloadState,
  playbackSpeed = 1, onSpeedChange,
  sleepTimer, onClearSleepTimer,
  abLoop, onSetAbA, onSetAbB, onClearAb,
  onOpenFullscreen, queueOpen, onToggleQueue, sleepSlot,
}: Props) {
  const {
    currentSong, isPlaying, progress, currentTime, duration,
    volume, shuffleMode, repeatMode,
    setVolume, cycleShuffleMode, cycleRepeatMode,
  } = usePlayerStore();
  const { waveformDefaultStyle, playerBarCompact, showLyrics, toggleLyrics } = useSettingsStore() as any;
  const { lang } = useLang();
  const L = (id: string, en: string) => (lang === "id" ? id : en);

  const [seekMode, setSeekMode] = useState<SeekMode>(waveformDefaultStyle ?? "bars");
  const [menu, setMenu] = useState<null | "more" | "bookmarks">(null);
  const lastVolume = useRef(volume || 80);

  const ct  = currentTime || audioEngine.currentTime;
  const dur = duration    || audioEngine.duration;

  const handleVolumeChange = useCallback((v: number) => {
    if (v > 0) lastVolume.current = v;
    setVolume(v);
    audioEngine.setVolume(v);
  }, [setVolume]);

  const mode: ShuffleMode = shuffleMode ?? "off";
  const shuffleOn = mode !== "off";
  const repeat: RepeatMode = repeatMode ?? "repeat_all";
  const repeatVis = repeat === "repeat_one" ? "one" : (repeat === "repeat_all" || repeat === "repeat_category") ? "all" : "off";
  const shuffleLabel: Record<ShuffleMode, string> = {
    off: L("Acak: mati", "Shuffle: off"),
    all: L("Acak: semua", "Shuffle: all"),
    songs: L("Acak: lagu", "Shuffle: songs"),
    songs_and_categories: L("Acak: semua", "Shuffle: all"),
  };
  const repeatLabel = {
    off: L("Ulang: mati", "Repeat: off"),
    all: L("Ulang: semua", "Repeat: all"),
    one: L("Ulang: satu lagu", "Repeat: one"),
  }[repeatVis];
  const seekLabel: Record<SeekMode, string> = {
    bars: L("Batang", "Bars"), mirror: L("Cermin", "Mirror"), line: L("Garis", "Line"), progress: L("Bar polos", "Plain bar"),
  };
  const bookmarkCount = currentSong ? getBookmarksForSong(currentSong.id).length : 0;
  const abActive = abLoop?.a != null || abLoop?.b != null;
  const moreActive = playbackSpeed !== 1 || abActive;
  const useWave = !playerBarCompact && seekMode !== "progress" && !!currentSong;

  return (
    <footer className="dock">
      {/* ── Kiri: lagu ── */}
      <div className="dock-track">
        {currentSong ? (
          <>
            <button className="dock-cover" onClick={onOpenFullscreen} title={L("Layar penuh (Shift+P)", "Fullscreen (Shift+P)")}>
              <CoverArt id={currentSong.id} coverArt={currentSong.cover_art} hasCover={currentSong.has_cover} size={52} style={{ borderRadius: 6 }} />
            </button>
            <div className="dock-meta">
              <button className="dock-title" onClick={onOpenFullscreen} title={currentSong.title}>{currentSong.title}</button>
              <div className="dock-sub">
                <span>{currentSong.artist}</span>
                <AudioQualityBadge song={currentSong} compact />
                {preloadState && (
                  <span
                    title={preloadState === "loading" ? L("Menyiapkan lagu berikutnya…", "Buffering next track…") : L("Lagu berikutnya siap", "Next track ready")}
                    style={{ width: 6, height: 6, borderRadius: "50%", flexShrink: 0, background: preloadState === "loading" ? "var(--warning)" : "var(--success)" }}
                  />
                )}
              </div>
            </div>
          </>
        ) : (
          <span style={{ color: "var(--text-faint)", fontSize: 13 }}>{L("Belum ada lagu", "No track")}</span>
        )}
      </div>

      {/* ── Tengah: transport + seek ── */}
      <div className="dock-center">
        <div className="dock-transport">
          <button className={`dock-btn ${shuffleOn ? "is-on" : ""}`} onClick={cycleShuffleMode} title={shuffleLabel[mode]} aria-label={shuffleLabel[mode]} aria-pressed={shuffleOn}>
            <IconShuffle />
          </button>
          <button className="dock-btn" onClick={onPrev} title={L("Sebelumnya", "Previous")} aria-label={L("Sebelumnya", "Previous")}><IconPrev /></button>
          <button className="dock-play" onClick={onPlayPause} disabled={!currentSong} title={L("Putar/Jeda (Spasi)", "Play/Pause (Space)")} aria-label={isPlaying ? L("Jeda", "Pause") : L("Putar", "Play")}>
            {isPlaying ? <IconPause /> : <IconPlay />}
          </button>
          <button className="dock-btn" onClick={onNext} title={L("Berikutnya", "Next")} aria-label={L("Berikutnya", "Next")}><IconNext /></button>
          <button className={`dock-btn ${repeatVis !== "off" ? "is-on" : ""}`} onClick={cycleRepeatMode} title={repeatLabel} aria-label={repeatLabel}>
            <IconRepeat />
            {repeatVis === "one" && <span className="dock-badge">1</span>}
          </button>
        </div>
        <div className="dock-seek">
          <span className="dock-time">{fmt(ct)}</span>
          <div className="dock-wave">
            {useWave ? (
              <WaveformSeekbar filePath={currentSong!.path} progress={progress} onSeek={p => audioEngine.seekPercent(p)} height={28} barCount={160} variant={seekMode as any} />
            ) : (
              <ProgressLine progress={progress} duration={dur} />
            )}
            {abActive && dur > 0 && (
              <div style={{
                position: "absolute", top: 0, bottom: 0, pointerEvents: "none",
                left: `${((abLoop?.a ?? 0) / dur) * 100}%`,
                width: `${(((abLoop?.b ?? dur) - (abLoop?.a ?? 0)) / dur) * 100}%`,
                background: "color-mix(in srgb, var(--accent) 16%, transparent)",
                borderLeft: "1px solid var(--accent-light)",
                borderRight: abLoop?.b != null ? "1px solid var(--accent-light)" : "none",
              }} />
            )}
          </div>
          <span className="dock-time is-end">{fmt(dur)}</span>
        </div>
      </div>

      {/* ── Kanan: alat ── */}
      <div className="dock-right">
        {sleepTimer && onClearSleepTimer && (
          <span className="dock-hide-sm"><SleepTimerBanner timer={sleepTimer} onClear={onClearSleepTimer} /></span>
        )}

        <button className={`dock-btn ${showLyrics ? "is-on" : ""}`} onClick={toggleLyrics} title={L("Lirik", "Lyrics")} aria-label={L("Lirik", "Lyrics")} aria-pressed={!!showLyrics}>
          <IconLyrics />
        </button>
        {onToggleQueue && (
          <button className={`dock-btn ${queueOpen ? "is-on" : ""}`} onClick={onToggleQueue} title={L("Antrian", "Queue")} aria-label={L("Antrian", "Queue")} aria-pressed={!!queueOpen}>
            <IconQueue />
          </button>
        )}

        {currentSong && (
          <div style={{ position: "relative" }} className="dock-hide-sm">
            <button
              className={`dock-btn ${menu === "bookmarks" ? "is-on" : ""}`}
              onClick={() => setMenu(m => (m === "bookmarks" ? null : "bookmarks"))}
              title={L("Bookmark posisi", "Position bookmarks")}
              aria-label={L("Bookmark posisi", "Position bookmarks")}
            >
              <IconBookmark />
              {bookmarkCount > 0 && <span className="dock-badge">{bookmarkCount}</span>}
            </button>
            {menu === "bookmarks" && (
              <>
                <div style={{ position: "fixed", inset: 0, zIndex: 99 }} onClick={() => setMenu(null)} />
                <div style={{ position: "absolute", right: -40, bottom: 4, width: 280, zIndex: 100 }}>
                  <BookmarkPopover songId={currentSong.id} currentTime={ct} onClose={() => setMenu(null)} />
                </div>
              </>
            )}
          </div>
        )}

        {sleepSlot}

        <div style={{ position: "relative" }}>
          <button
            className={`dock-btn ${menu === "more" || moreActive ? "is-on" : ""}`}
            onClick={() => setMenu(m => (m === "more" ? null : "more"))}
            title={L("Lainnya: kecepatan, ulang A–B, tampilan seekbar", "More: speed, A–B loop, seekbar style")}
            aria-label={L("Lainnya", "More")}
            aria-expanded={menu === "more"}
          >
            <IconMore />
          </button>
          {menu === "more" && (
            <>
              <div style={{ position: "fixed", inset: 0, zIndex: 299 }} onClick={() => setMenu(null)} />
              <div className="dock-popover" style={{ width: 244 }}>
                {onSpeedChange && (
                  <>
                    <div className="dock-popover-title">{L("Kecepatan putar", "Playback speed")}</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 4, padding: "0 6px 8px" }}>
                      {SPEED_PRESETS.map(s => (
                        <button key={s} className={`dock-chip ${playbackSpeed === s ? "is-on" : ""}`} style={{ height: 26, padding: "0 8px" }} onClick={() => onSpeedChange(s)}>
                          {s}×
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {onSetAbA && onSetAbB && (
                  <>
                    <div className="dock-popover-title">{L("Ulang bagian (A–B)", "Loop a section (A–B)")}</div>
                    <div style={{ display: "flex", gap: 4, padding: "0 6px 8px" }}>
                      <button className={`dock-chip ${abLoop?.a != null ? "is-on" : ""}`} onClick={onSetAbA}>A{abLoop?.a != null ? ` ${fmt(abLoop.a)}` : ""}</button>
                      <button className={`dock-chip ${abLoop?.b != null ? "is-on" : ""}`} onClick={onSetAbB}>B{abLoop?.b != null ? ` ${fmt(abLoop.b)}` : ""}</button>
                      {abActive && onClearAb && (
                        <button className="dock-chip" onClick={onClearAb}>{L("Hapus", "Clear")}</button>
                      )}
                    </div>
                  </>
                )}
                {!playerBarCompact && (
                  <>
                    <div className="dock-popover-title">{L("Tampilan seekbar", "Seekbar style")}</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 4, padding: "0 6px 6px" }}>
                      {SEEK_MODES.map(m => (
                        <button key={m} className={`dock-chip ${seekMode === m ? "is-on" : ""}`} onClick={() => setSeekMode(m)}>{seekLabel[m]}</button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>

        <button
          className="dock-btn"
          onClick={() => handleVolumeChange(volume === 0 ? lastVolume.current : 0)}
          title={volume === 0 ? L("Bunyikan", "Unmute") : L("Bisukan", "Mute")}
          aria-label={volume === 0 ? L("Bunyikan", "Unmute") : L("Bisukan", "Mute")}
          style={volume === 0 ? { color: "var(--danger)" } : undefined}
        >
          <IconVol v={volume} />
        </button>
        <div className="dock-volume" title={`Volume ${volume}%`}>
          <input
            type="range" min={0} max={100} value={volume}
            onChange={e => handleVolumeChange(+e.target.value)}
            aria-label="Volume"
          />
        </div>
        {onOpenFullscreen && currentSong && (
          <button className="dock-btn dock-hide-sm" onClick={onOpenFullscreen} title={L("Layar penuh (Shift+P)", "Fullscreen (Shift+P)")} aria-label={L("Layar penuh", "Fullscreen")}>
            <IconExpand />
          </button>
        )}
      </div>
    </footer>
  );
}
