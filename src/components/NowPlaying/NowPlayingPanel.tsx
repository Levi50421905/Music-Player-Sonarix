/**
 * NowPlayingPanel.tsx — panel kanan "Sedang diputar"
 *
 * Menggabungkan tiga hal yang dulu terpisah: detail lagu (Sidebar lama),
 * lirik (LyricsPanel) dan antrian (QueueSidePanel). Pita "obi" vertikal di
 * tepi kiri panel diwarnai dari cover lagu yang sedang diputar.
 */

import { useEffect, useMemo, useState } from "react";
import { usePlayerStore, useSettingsStore, useLibraryStore } from "../../store";
import BarVisualizer, { CircleVisualizer, WaveVisualizer } from "../Visualizer/BarVisualizer";
import LyricsPanel from "../Lyrics/LyricsPanel";
import QueueView from "../Playlist/QueueView";
import CoverArt from "../CoverArt";
import StarRating from "../StarRating";
import AudioQualityBadge from "../Player/AudioQualityBadge";
import { useLang } from "../../lib/i18n";
import { effectiveBitrateKbps } from "../../lib/audioQuality";
import { extractDominantColor, toObiColor } from "../../lib/dynamicTheme";
import { getDb, getSongCoverArt, type Song } from "../../lib/db";
import { invoke } from "@tauri-apps/api/core";

const VIS_ICONS: Record<"bar" | "wave" | "circle", JSX.Element> = {
  bar: <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><rect x="2" y="7" width="2.2" height="7" rx="1"/><rect x="6.9" y="3" width="2.2" height="11" rx="1"/><rect x="11.8" y="5.5" width="2.2" height="8.5" rx="1"/></svg>,
  wave: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M1 8c1.5-4 3-4 4.5 0s3 4 4.5 0 3-4 4.5 0"/></svg>,
  circle: <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="1.6" fill="currentColor"/></svg>,
};

export type PanelTab = "detail" | "queue";

interface Props {
  collapsed: boolean;
  onToggleCollapse: () => void;
  tab: PanelTab;
  onTabChange: (tab: PanelTab) => void;
  onRating: (songId: number, stars: number) => void;
  onPlay: (song: Song) => void;
  onPlayFromQueue: (songs: Song[], startIndex: number, contextName: string) => void;
  onOpenFullscreen: () => void;
}

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatBitrate(kbps: number): string {
  if (!kbps) return "";
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(2)} Mbps`;
  return `${kbps} kbps`;
}

function obiFromHex(hex: string): { bg: string; ink: string } {
  return { bg: toObiColor(hex), ink: "#ffffff" };
}

function useObiColor(song: Song | null) {
  const [obi, setObi] = useState<{ bg: string; ink: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    setObi(null);
    if (!song) return;
    (async () => {
      let url = song.cover_art ?? null;
      if (!url && song.has_cover) {
        try { url = await getSongCoverArt(await getDb(), song.id); } catch { url = null; }
      }
      if (!url || cancelled) return;
      const hex = await extractDominantColor(url);
      if (!cancelled && hex) setObi(obiFromHex(hex));
    })();
    return () => { cancelled = true; };
  }, [song?.id, song?.cover_art, song?.has_cover]);
  return obi;
}

const Chevron = ({ dir }: { dir: "left" | "right" }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    {dir === "left" ? <polyline points="15 18 9 12 15 6" /> : <polyline points="9 18 15 12 9 6" />}
  </svg>
);

export default function NowPlayingPanel({
  collapsed, onToggleCollapse, tab, onTabChange,
  onRating, onPlay, onPlayFromQueue, onOpenFullscreen,
}: Props) {
  const { currentSong, isPlaying, currentTime, getUpNext, duration: engineDuration, unifiedQueue } =
    usePlayerStore(s => ({
      currentSong: s.currentSong,
      isPlaying: s.isPlaying,
      currentTime: s.currentTime,
      getUpNext: s.getUpNext,
      duration: s.duration,
      unifiedQueue: s.unifiedQueue,
    }));
  const librarySongs = useLibraryStore(s => s.songs);
  const { visualizerType, setVisualizerType, showLyrics, toggleLyrics } = useSettingsStore();
  const { t, lang } = useLang();
  const L = (id: string, en: string) => (lang === "id" ? id : en);
  const [coverExpanded, setCoverExpanded] = useState(false);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);

  const song = useMemo(() => {
    if (!currentSong) return null;
    const lib = librarySongs.find(s => s.id === currentSong.id);
    return lib ? { ...currentSong, ...lib } : currentSong;
  }, [currentSong, librarySongs]);

  const obi = useObiColor(song);
  const queueCount = Array.isArray(unifiedQueue) ? unifiedQueue.length : 0;
  const nextSong = getUpNext ? getUpNext(1)[0]?.song ?? null : null;
  const duration = (song?.duration ?? 0) > 0 ? song!.duration : engineDuration ?? 0;
  const bitrate = song ? effectiveBitrateKbps(song) : 0;

  // Lirik dibuka lewat pintasan (L) saat panel diciutkan → buka panelnya.
  useEffect(() => {
    if (showLyrics && collapsed) onToggleCollapse();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showLyrics]);

  const activeTab: "detail" | "lyrics" | "queue" = showLyrics ? "lyrics" : tab;
  const selectTab = (next: "detail" | "lyrics" | "queue") => {
    if (next === "lyrics") { if (!showLyrics) toggleLyrics(); return; }
    if (showLyrics) toggleLyrics();
    onTabChange(next);
  };

  const openCover = async () => {
    if (!song) return;
    let url = song.cover_art ?? null;
    if (!url && song.has_cover) {
      try { url = await getSongCoverArt(await getDb(), song.id); } catch { url = null; }
    }
    if (url) { setCoverUrl(url); setCoverExpanded(true); }
  };

  const obiStyle = obi ? ({ "--obi": obi.bg, "--obi-ink": obi.ink } as React.CSSProperties) : undefined;
  const obiMeta = song ? [song.format?.toUpperCase(), formatBitrate(bitrate)].filter(Boolean).join("  ") : "";

  return (
    <aside
      className={`np-panel ${collapsed ? "is-collapsed" : ""}`}
      style={obiStyle}
      aria-label={L("Sedang diputar", "Now playing")}
    >
      {coverExpanded && coverUrl && (
        <div
          onClick={() => setCoverExpanded(false)}
          style={{
            position: "fixed", inset: 0, zIndex: 999,
            background: "rgba(0,0,0,0.88)",
            display: "flex", alignItems: "center", justifyContent: "center",
            cursor: "zoom-out",
          }}
        >
          <img src={coverUrl} alt={song?.title ?? ""} style={{ maxWidth: "78vw", maxHeight: "78vh", borderRadius: 10, boxShadow: "0 32px 80px rgba(0,0,0,0.8)" }} />
        </div>
      )}

      {/* ── Obi ── */}
      <div className="np-obi">
        <button
          className="np-obi-toggle"
          onClick={onToggleCollapse}
          title={collapsed ? t.expandSidebar : t.collapseSidebar}
          aria-label={collapsed ? t.expandSidebar : t.collapseSidebar}
        >
          <Chevron dir={collapsed ? "left" : "right"} />
        </button>
        <div className="np-obi-text" title={song?.title}>
          {song ? song.title : "Sonarix"}
        </div>
        {obiMeta && <div className="np-obi-meta">{obiMeta}</div>}
      </div>

      {!collapsed && (
        <div className="np-body">
          {song ? (
            <>
              <div className="np-head">
                <button className="np-cover" onClick={openCover} title={L("Perbesar cover", "Enlarge cover")}>
                  <CoverArt id={song.id} coverArt={song.cover_art} hasCover={song.has_cover} size={268} style={{ borderRadius: 0 }} />
                </button>
                <button
                  onClick={onOpenFullscreen}
                  title={L("Layar penuh (Shift+P)", "Fullscreen (Shift+P)")}
                  style={{ all: "unset", cursor: "pointer", display: "block", width: "100%" }}
                >
                  <div className="np-title" title={song.title}>{song.title}</div>
                </button>
                <div className="np-artist">{song.artist || t.unknown}</div>
                {song.album && <div className="np-album">{song.album}</div>}
                <div className="np-row">
                  <StarRating stars={song.stars ?? 0} onChange={s => onRating(song.id, s)} size={14} />
                  <AudioQualityBadge song={song} />
                </div>
              </div>

              <div className="np-tabs" role="tablist">
                {([
                  ["detail", L("Detail", "Details")],
                  ["lyrics", L("Lirik", "Lyrics")],
                  ["queue",  L("Antrian", "Queue")],
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    role="tab"
                    aria-selected={activeTab === id}
                    className={`np-tab ${activeTab === id ? "active" : ""}`}
                    onClick={() => selectTab(id)}
                  >
                    {label}
                    {id === "queue" && queueCount > 0 && <span className="np-tab-count">{queueCount}</span>}
                  </button>
                ))}
              </div>

              {activeTab === "detail" && (
                <div className="np-tab-body">
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      {visualizerType === "bar" && <BarVisualizer isPlaying={isPlaying} height={34} />}
                      {visualizerType === "wave" && <WaveVisualizer isPlaying={isPlaying} />}
                      {visualizerType === "circle" && (
                        <div style={{ display: "flex", justifyContent: "center" }}><CircleVisualizer isPlaying={isPlaying} /></div>
                      )}
                    </div>
                    <div className="np-vis-switch" role="group" aria-label={L("Gaya visualisasi", "Visualizer style")}>
                      {(["bar", "wave", "circle"] as const).map(type => {
                        const label = { bar: L("Batang", "Bars"), wave: L("Gelombang", "Wave"), circle: L("Lingkaran", "Circle") }[type];
                        return (
                          <button key={type} onClick={() => setVisualizerType(type)} title={label} aria-label={label}
                            aria-pressed={visualizerType === type}>
                            {VIS_ICONS[type]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <dl className="np-facts">
                    <dt>{t.duration}</dt><dd>{formatDuration(duration)}</dd>
                    <dt>{t.format}</dt><dd>{[song.format, formatBitrate(bitrate)].filter(Boolean).join(", ")}</dd>
                    {song.sample_rate ? (<><dt>{L("Resolusi", "Resolution")}</dt><dd>{song.bits_per_sample ? `${song.bits_per_sample}-bit / ` : ""}{+(song.sample_rate / 1000).toFixed(1)} kHz</dd></>) : null}
                    <dt>{t.genre}</dt><dd>{song.genre && song.genre !== "Unknown" ? song.genre : t.unknown}</dd>
                    <dt>{t.year}</dt><dd>{song.year || "—"}</dd>
                    {song.bpm ? (<><dt>{t.bpm}</dt><dd>{Math.round(song.bpm)}</dd></>) : null}
                    <dt>{t.plays}</dt><dd>{song.play_count ?? 0}×</dd>
                    <dt>{t.added}</dt>
                    <dd>{song.date_added
                      ? new Date(song.date_added).toLocaleDateString(lang === "id" ? "id-ID" : "en-GB", { day: "numeric", month: "short", year: "numeric" })
                      : "—"}</dd>
                  </dl>

                  {nextSong && (
                    <>
                      <div className="np-section-title">{L("Berikutnya", "Up next")}</div>
                      <button className="np-next" onClick={() => selectTab("queue")} title={L("Lihat antrian", "Open queue")}>
                        <CoverArt id={nextSong.id} coverArt={nextSong.cover_art} hasCover={nextSong.has_cover} size={36} />
                        <span className="np-next-text">
                          <span className="np-next-title">{nextSong.title}</span>
                          <span className="np-next-sub">{nextSong.artist}</span>
                        </span>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="9 18 15 12 9 6" /></svg>
                      </button>
                    </>
                  )}

                  <div className="np-section-title">{L("Lokasi file", "File location")}</div>
                  <p className="np-path">{song.path}</p>
                  <button className="q-link" style={{ marginTop: 8 }} onClick={() => invoke("open_file_manager", { path: song.path }).catch(() => {})}>
                    {L("Tampilkan di folder", "Show in folder")}
                  </button>
                </div>
              )}

              {activeTab === "lyrics" && (
                <div className="np-tab-body is-flush">
                  <LyricsPanel songPath={song.path} currentTime={currentTime} songTitle={song.title} songArtist={song.artist} />
                </div>
              )}

              {activeTab === "queue" && (
                <div className="np-tab-body is-flush" style={{ overflowY: "auto" }}>
                  <QueueView onPlay={onPlay} onPlayFromQueue={onPlayFromQueue} />
                </div>
              )}
            </>
          ) : (
            <div className="np-empty">
              <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" style={{ opacity: 0.4 }}>
                <circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2.5" />
              </svg>
              <div style={{ fontWeight: 600, color: "var(--text-secondary)" }}>{L("Belum ada yang diputar", "Nothing playing yet")}</div>
              <div>{L("Pilih lagu dari pustaka untuk mulai mendengarkan.", "Pick a track from your library to start listening.")}</div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
