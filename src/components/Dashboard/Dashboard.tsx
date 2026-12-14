/**
 * Dashboard.tsx — v6 (Context Menu on Song Rows)
 *
 * PERUBAHAN vs v5:
 *   [NEW] Klik kanan di lagu (Recently Played, Most Played, Top Rated) → context menu
 */

import { useMemo, useState, useCallback, useEffect } from "react";
import React from "react";
import { useLibraryStore, usePlayerStore } from "../../store";
import { getDb, getPlaylists, addToPlaylist } from "../../lib/db";
import type { Song } from "../../lib/db";
import CoverArt from "../CoverArt";
import { useLang, getGreeting } from "../../lib/i18n";
import LibraryBreakdown, { buildLibraryBreakdown, type BreakdownEntry } from "./LibraryBreakdown";
import SongContextMenu, { ConfirmDeleteModal } from "../SongContextMenu";
import TagEditorModal from "../Library/TagEditorModal";
import { deleteSongs } from "../../lib/db";
import { detectMoodContext, getListeningStreak, buildSessionContinuation, getResumeQueueInfo, buildListeningInsights } from "../../lib/moodEngine";
import { toastInfo, toastSuccess } from "../Notification/ToastSystem";

interface Props {
  onPlay:        (songs: Song[], index?: number, contextName?: string) => void;
  onRating:      (songId: number, stars: number) => void;
  onScanFolder?: () => void;
  /** Lanjutkan antrian yang ada (konteks tetap utuh), bukan memutar satu lagu. */
  onResume?: () => void;
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function SectionHeader({ title, count, onSeeAll, seeAllLabel }: {
  title: string;
  count?: number;
  onSeeAll?: () => void;
  seeAllLabel?: string;
}) {
  return (
    <div className="home-section-head">
      <h3>{title}</h3>
      {count !== undefined && <span className="home-section-count">{count}</span>}
      {onSeeAll && (
        <button className="home-link" onClick={onSeeAll}>{seeAllLabel ?? "See all"}</button>
      )}
    </div>
  );
}

export default function Dashboard({ onPlay, onRating, onScanFolder, onResume }: Props) {
  const { songs, setSongs } = useLibraryStore() as any;
  const { t, lang } = useLang();
  const { currentSong, history } = usePlayerStore();

  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; song: Song; list: Song[] } | null>(null);
  const [confirmDel, setConfirmDel]   = useState<Song[] | null>(null);
  const [editSong, setEditSong]       = useState<Song | null>(null);
  const [playlists, setPlaylists]     = useState<any[]>([]);
  const [expandedList, setExpandedList] = useState<"mostPlayed" | "topRated" | "allArtists" | "allAlbums" | null>(null);

  useEffect(() => {
    getDb().then(db => getPlaylists(db)).then(setPlaylists).catch(() => {});
  }, []);

  const stats = useMemo(() => {
    const totalDuration = songs.reduce((a: number, s: Song) => a + (s.duration || 0), 0);
    const lossless = songs.filter((s: Song) => ["FLAC", "WAV", "ALAC", "APE"].includes((s.format || "").toUpperCase())).length;
    const rated = songs.filter((s: Song) => s.stars && s.stars > 0);
    const avgRating = rated.length > 0
      ? (rated.reduce((a: number, s: Song) => a + (s.stars || 0), 0) / rated.length).toFixed(1)
      : "—";
    return {
      tracks: songs.length,
      hours: Math.round(totalDuration / 3600),
      losslessPct: songs.length > 0 ? Math.round((lossless / songs.length) * 100) : 0,
      avgRating,
      totalPlays: history.length,
    };
  }, [songs, history]);

  const recentlyPlayed = useMemo(() => {
    const seen = new Set<number>();
    const result: Song[] = [];
    for (const record of history) {
      if (!seen.has(record.song_id)) {
        seen.add(record.song_id);
        const song = songs.find((s: Song) => s.id === record.song_id);
        if (song) result.push(song);
      }
      if (result.length >= 15) break;
    }
    return result;
  }, [history, songs]);

  const topByPlays = useMemo(() =>
    [...songs].sort((a: Song, b: Song) => (b.play_count || 0) - (a.play_count || 0)),
    [songs]
  );

  const topByRating = useMemo(() =>
    songs
      .filter((s: Song) => s.stars && s.stars > 0)
      .sort((a: Song, b: Song) => {
        const starDiff = (b.stars || 0) - (a.stars || 0);
        if (starDiff !== 0) return starDiff;
        return (b.play_count || 0) - (a.play_count || 0);
      }),
    [songs]
  );

  const playedTopList = useMemo(
    () => topByPlays.filter(s => (s.play_count ?? 0) > 0),
    [topByPlays],
  );

  const listeningStreak = useMemo(() => getListeningStreak(history), [history]);
  const sessionContinue = useMemo(
    () => buildSessionContinuation(history, songs),
    [history, songs],
  );
  const resumeInfo = useMemo(() => getResumeQueueInfo(), [currentSong, history]);
  const insights = useMemo(() => buildListeningInsights(history, songs), [history, songs]);

  const libraryBreakdown = useMemo(() => buildLibraryBreakdown(songs), [songs]);

  const songsByArtist = useMemo(() => {
    const map = new Map<string, Song[]>();
    for (const s of songs) {
      const key = s.artist?.trim() || "Unknown";
      const list = map.get(key) ?? [];
      list.push(s);
      map.set(key, list);
    }
    return map;
  }, [songs]);

  const songsByAlbumKey = useMemo(() => {
    const map = new Map<string, Song[]>();
    for (const s of songs) {
      const album = s.album?.trim();
      if (!album) continue;
      const lower = album.toLowerCase();
      if (lower === "unknown" || lower === "unknown album") continue;
      const key = `${s.artist?.trim() || "Unknown"}\x00${album}`;
      const list = map.get(key) ?? [];
      list.push(s);
      map.set(key, list);
    }
    return map;
  }, [songs]);

  const handleCtxMenu = useCallback(async (e: React.MouseEvent, song: Song, list: Song[]) => {
    e.preventDefault();
    try { const db = await getDb(); setPlaylists(await getPlaylists(db)); } catch {}
    const x = Math.min(e.clientX, window.innerWidth - 240);
    const y = Math.min(e.clientY, window.innerHeight - 380);
    setContextMenu({ x, y, song, list });
  }, []);

  const handleAddToQueue = useCallback((ss: Song[]) => {
    const store = usePlayerStore.getState() as any;
    ss.forEach(s => store.addToManualQueue(s));
    toastInfo(t.toastAddedQueue(ss.length));
  }, [t]);

  const handlePlayNext = useCallback((ss: Song[]) => {
    const store = usePlayerStore.getState() as any;
    [...ss].reverse().forEach(s => store.playNextTrack(s));
    toastInfo(t.toastPlayNext(ss.length));
  }, [t]);

  const handleAddToPlaylist = useCallback(async (pid: number, ss: Song[]) => {
    const db = await getDb();
    for (const s of ss) await addToPlaylist(db, pid, s.id);
    toastSuccess(t.toastAddedPlaylist(ss.length));
  }, [t]);

  const handleDeleteSongs = useCallback(async (ss: Song[]) => {
    const db = await getDb();
    await deleteSongs(db, ss.map(s => s.id));
    setSongs((prev: Song[]) => Array.isArray(prev) ? prev.filter(s => !ss.find(d => d.id === s.id)) : prev);
    setConfirmDel(null);
    setContextMenu(null);
    toastSuccess(t.toastDeleted(ss.length));
  }, [setSongs, t]);

  // ── Empty state ──────────────────────────────────────────────────────────────
  if (songs.length === 0) {
    return (
      <div style={{
        display: "flex", flexDirection: "column",
        alignItems: "center", justifyContent: "center",
        height: "100%", gap: 20, textAlign: "center", padding: "40px 20px",
      }}>
        <div style={{
          width: 80, height: 80, borderRadius: "var(--radius-xl)",
          background: "linear-gradient(135deg, var(--accent-dim), rgba(236,72,153,0.1))",
          border: "1px solid var(--accent-border)",
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 36,
          animation: "float 3s ease-in-out infinite",
        }}>♪</div>
        <div>
          <h2 style={{ fontWeight: 700, fontSize: 19, color: "var(--text-primary)", letterSpacing: "-0.4px", marginBottom: 8 }}>
            {t.libraryEmpty}
          </h2>
          <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.7, maxWidth: 340, marginBottom: 24 }}>
            {t.libraryEmptyDesc}
          </p>
          {onScanFolder && (
            <button onClick={onScanFolder} style={{
              padding: "10px 22px", borderRadius: "var(--radius-lg)",
              fontSize: 13, fontWeight: 600,
              background: "linear-gradient(135deg, var(--accent), var(--accent-pink))",
              border: "none", color: "white", cursor: "pointer",
              fontFamily: "inherit",
              boxShadow: "0 4px 18px color-mix(in srgb, var(--accent) 35%, transparent)",
            }}>
              {t.scanMusicFolder}
            </button>
          )}
        </div>
        <style>{`@keyframes float { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-8px)} }`}</style>
      </div>
    );
  }

  return (
    <div className="home">

      {/* Context menu */}
      {contextMenu && (
        <SongContextMenu
          x={contextMenu.x} y={contextMenu.y}
          songs={[contextMenu.song]}
          playlists={playlists}
          onClose={() => setContextMenu(null)}
          onPlayNow={ss => { onPlay(contextMenu.list, contextMenu.list.findIndex(s => s.id === ss[0].id)); }}
          onPlayNext={handlePlayNext}
          onAddToQueue={handleAddToQueue}
          onAddToPlaylist={handleAddToPlaylist}
          onEditMetadata={song => setEditSong(song)}
          onDelete={ss => setConfirmDel(ss)}
        />
      )}

      {editSong && (
        <TagEditorModal
          song={editSong}
          onClose={() => setEditSong(null)}
          onSaved={() => setEditSong(null)}
        />
      )}

      {confirmDel && (
        <ConfirmDeleteModal
          songs={confirmDel}
          onConfirm={() => handleDeleteSongs(confirmDel)}
          onCancel={() => setConfirmDel(null)}
        />
      )}

      {expandedList && (
        <div className="modal-backdrop" onClick={() => setExpandedList(null)}>
          <div className="modal" role="dialog" aria-modal="true" style={{ width: "min(560px, 100%)" }} onClick={e => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">
                {expandedList === "mostPlayed" ? t.mostPlayed
                  : expandedList === "topRated" ? t.topRated
                  : expandedList === "allArtists" ? t.topArtists
                  : t.topAlbums}
              </div>
              <button className="modal-close" onClick={() => setExpandedList(null)} aria-label={t.close}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
              </button>
            </div>
            <div className="modal-body" style={{ padding: "0 12px 12px" }}>
              {(expandedList === "mostPlayed" || expandedList === "topRated") && (
                (expandedList === "mostPlayed" ? playedTopList : topByRating).map((song: Song, i: number) => (
                  <TrackRow
                    key={song.id}
                    song={song}
                    rank={i + 1}
                    onPlay={() => {
                      const list = expandedList === "mostPlayed" ? playedTopList : topByRating;
                      onPlay(list, i);
                      setExpandedList(null);
                    }}
                    onContextMenu={e => handleCtxMenu(e, song, expandedList === "mostPlayed" ? playedTopList : topByRating)}
                    onRating={onRating}
                    suffix={expandedList === "mostPlayed"
                      ? <span className="home-row-num">{song.play_count}×</span>
                      : <Stars n={song.stars ?? 0} />}
                  />
                ))
              )}
              {(expandedList === "allArtists" || expandedList === "allAlbums") && (
                (expandedList === "allArtists" ? libraryBreakdown.allArtists : libraryBreakdown.allAlbums).map(
                  (entry: BreakdownEntry, i: number) => (
                    <BreakdownRow
                      key={`${entry.name}-${entry.subtitle ?? ""}-${i}`}
                      entry={entry}
                      rank={i + 1}
                      playsLabel={entry.plays > 0 ? t.breakdownPlays(entry.plays) : t.breakdownTracks(entry.tracks)}
                      onPlay={() => {
                        if (expandedList === "allArtists") {
                          const list = songsByArtist.get(entry.name);
                          if (list?.length) onPlay(list, 0, entry.name);
                        } else if (entry.subtitle) {
                          const list = songsByAlbumKey.get(`${entry.subtitle}\x00${entry.name}`);
                          if (list?.length) onPlay(list, 0, `${entry.subtitle} — ${entry.name}`);
                        }
                        setExpandedList(null);
                      }}
                    />
                  ),
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Sambutan + lanjutkan ── */}
      {(() => {
        const mood = detectMoodContext(undefined, lang);
        const greet = getGreeting(lang, new Date().getHours());
        const L = (id: string, en: string) => (lang === "id" ? id : en);
        const resumeSong = resumeInfo && currentSong ? currentSong : null;
        return (
          <section className="home-hero">
            <div className="home-hero-text">
              <h2 className="home-greet">{greet}</h2>
              <p className="home-lede">
                {L(
                  `${stats.tracks.toLocaleString()} lagu, sekitar ${stats.hours} jam musik. ${mood.description}.`,
                  `${stats.tracks.toLocaleString()} tracks, about ${stats.hours} hours of music. ${mood.description}.`,
                )}
              </p>
              <div className="home-hero-tags">
                <span className="home-tag" style={{ color: mood.color, borderColor: `${mood.color}55` }}>{mood.label}</span>
                {listeningStreak > 0 && (
                  <span className="home-tag" title={t.listeningStreak}>
                    {L(`${listeningStreak} hari berturut-turut mendengarkan`, `${listeningStreak}-day listening streak`)}
                  </span>
                )}
              </div>
            </div>

            {(resumeSong || sessionContinue) && (
              <div className="home-resume">
                {resumeSong && resumeInfo && (
                  <button className="home-resume-card" onClick={() => (onResume ? onResume() : onPlay([resumeSong], 0))} title={t.play}>
                    <CoverArt id={resumeSong.id} coverArt={resumeSong.cover_art} hasCover={resumeSong.has_cover} size={64} style={{ borderRadius: 6 }} />
                    <span className="home-resume-meta">
                      <span className="home-resume-kicker">{t.resumeQueue}</span>
                      <span className="home-resume-title">{resumeInfo.songTitle}</span>
                      <span className="home-resume-sub">
                        {resumeInfo.contextName || resumeSong.artist}
                        {resumeInfo.queueRemaining > 0 ? `, ${t.moreTracks(resumeInfo.queueRemaining)}` : ""}
                      </span>
                    </span>
                    <span className="home-play-dot" aria-hidden>
                      <svg width="16" height="16" viewBox="0 0 24 24"><polygon points="7 4 20 12 7 20" fill="currentColor" /></svg>
                    </span>
                  </button>
                )}
                {sessionContinue && (
                  <button className="home-resume-card is-quiet" onClick={() => onPlay(sessionContinue.songs, 0, t.sessionYesterday)}>
                    <span className="home-resume-meta">
                      <span className="home-resume-kicker">{t.mix}</span>
                      <span className="home-resume-title">{sessionContinue.label}</span>
                      <span className="home-resume-sub">{sessionContinue.songs.length} {t.tracksWord}, {t.similarHourYesterday}</span>
                    </span>
                    <span className="home-play-dot is-ghost" aria-hidden>
                      <svg width="16" height="16" viewBox="0 0 24 24"><polygon points="7 4 20 12 7 20" fill="currentColor" /></svg>
                    </span>
                  </button>
                )}
              </div>
            )}
          </section>
        );
      })()}

      {/* ── Baru diputar ── */}
      {recentlyPlayed.length > 0 && (
        <section>
          <SectionHeader title={t.recentlyPlayed} count={recentlyPlayed.length} />
          <div className="home-shelf">
            {recentlyPlayed.map((song, i) => (
              <button
                key={song.id}
                className={`home-shelf-item ${currentSong?.id === song.id ? "is-current" : ""}`}
                onClick={() => onPlay(recentlyPlayed, i)}
                onContextMenu={e => handleCtxMenu(e, song, recentlyPlayed)}
                title={`${song.title} — ${song.artist}`}
              >
                <CoverArt id={song.id} coverArt={song.cover_art} hasCover={song.has_cover} size={148}
                  style={{ width: "100%", height: "auto", aspectRatio: "1", borderRadius: 6 }} />
                <span className="home-shelf-title">{song.title}</span>
                <span className="home-shelf-sub">{song.artist}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* ── Daftar teratas ── */}
      <div className="home-columns">
        <section>
          <SectionHeader
            title={t.mostPlayed}
            count={playedTopList.length || undefined}
            onSeeAll={playedTopList.length > 6 ? () => setExpandedList("mostPlayed") : undefined}
            seeAllLabel={t.seeAll}
          />
          {playedTopList.length === 0 ? (
            <p className="home-empty-note">{t.playTracksToSee}</p>
          ) : (
            <div className="home-list">
              {playedTopList.slice(0, 6).map((song, i) => (
                <TrackRow
                  key={song.id} song={song} rank={i + 1}
                  onPlay={() => onPlay(playedTopList, i)}
                  onContextMenu={e => handleCtxMenu(e, song, playedTopList)}
                  onRating={onRating}
                  suffix={<span className="home-row-num">{song.play_count}×</span>}
                />
              ))}
            </div>
          )}
        </section>

        <section>
          <SectionHeader
            title={t.topRated}
            count={topByRating.length || undefined}
            onSeeAll={topByRating.length > 6 ? () => setExpandedList("topRated") : undefined}
            seeAllLabel={t.seeAll}
          />
          {topByRating.length === 0 ? (
            <p className="home-empty-note">{t.rateTracksToSee}</p>
          ) : (
            <div className="home-list">
              {topByRating.slice(0, 6).map((song: Song, i: number) => (
                <TrackRow
                  key={song.id} song={song} rank={i + 1}
                  onPlay={() => onPlay(topByRating, i)}
                  onContextMenu={e => handleCtxMenu(e, song, topByRating)}
                  onRating={onRating}
                  suffix={<Stars n={song.stars ?? 0} />}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      {/* ── Profil pustaka ── */}
      {songs.length > 0 && (
        <section>
          <SectionHeader title={t.libraryProfile} />
          {/* Angka pustaka — ringkasan, ditaruh di bawah supaya musik tampil lebih dulu */}
          <section className="home-ledger" aria-label={t.libraryProfile}>
            {[
              { value: stats.tracks.toLocaleString(), label: t.statTracks },
              { value: t.hoursShort(stats.hours), label: t.statDuration },
              { value: `${stats.losslessPct}%`, label: t.statLossless },
              { value: stats.avgRating, label: t.statAvgRating },
              { value: stats.totalPlays.toLocaleString(), label: t.statTotalPlaysLabel },
            ].map(s => (
              <div key={s.label} className="home-ledger-cell">
                <div className="home-ledger-value">{s.value}</div>
                <div className="home-ledger-label">{s.label}</div>
              </div>
            ))}
          </section>

          {insights && (
            <section className="home-insights">
              {[
                { label: t.genreThisHour, value: insights.topGenreAtHour },
                { label: t.artistThisWeek, value: insights.topArtistWeek },
                { label: t.peakHourInsight, value: insights.peakHour },
                { label: t.playsThisWeek, value: String(insights.playsThisWeek) },
              ].map(item => (
                <div key={item.label} className="home-insight">
                  <span className="home-insight-label">{item.label}</span>
                  <span className={`home-insight-value ${item.value === "—" ? "is-empty" : ""}`} title={item.value}>
                    {item.value === "—" ? (lang === "id" ? "Belum ada data" : "No data yet") : item.value}
                  </span>
                </div>
              ))}
            </section>
          )}
          <LibraryBreakdown
            lang={lang}
            songs={songs}
            t={t}
            allArtistsCount={libraryBreakdown.allArtists.length}
            allAlbumsCount={libraryBreakdown.allAlbums.length}
            onSeeAllArtists={() => setExpandedList("allArtists")}
            onSeeAllAlbums={() => setExpandedList("allAlbums")}
            onPlayArtist={(artist, list) => onPlay(list, 0, artist)}
            onPlayAlbum={(album, artist, list) => onPlay(list, 0, `${artist} — ${album}`)}
          />
        </section>
      )}
    </div>
  );
}

function Stars({ n }: { n: number }) {
  return (
    <span className="home-stars" aria-label={`${n}/5`}>
      {"★".repeat(n)}<span style={{ color: "var(--bg-subtle)" }}>{"★".repeat(5 - n)}</span>
    </span>
  );
}

function BreakdownRow({ entry, rank, playsLabel, onPlay }: {
  entry: BreakdownEntry;
  rank: number;
  playsLabel: string;
  onPlay: () => void;
  isLast?: boolean;
}) {
  return (
    <button className="home-row" onClick={onPlay}>
      <span className="home-rank">{rank}</span>
      <span className="home-row-text">
        <span className="home-row-title">{entry.name}</span>
        {entry.subtitle && <span className="home-row-sub">{entry.subtitle}</span>}
      </span>
      <span className="home-row-num">{playsLabel}</span>
    </button>
  );
}

function TrackRow({ song, rank, onPlay, onContextMenu, suffix }: {
  song: Song; rank: number;
  onPlay: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onRating: (id: number, s: number) => void;
  suffix: React.ReactNode;
  isLast?: boolean;
}) {
  return (
    <button className="home-row" onClick={onPlay} onContextMenu={onContextMenu}>
      <span className="home-rank">{rank}</span>
      <CoverArt id={song.id} coverArt={song.cover_art} hasCover={song.has_cover} size={36} style={{ borderRadius: 4 }} />
      <span className="home-row-text">
        <span className="home-row-title">{song.title}</span>
        <span className="home-row-sub">{song.artist}</span>
      </span>
      <span style={{ flexShrink: 0 }}>{suffix}</span>
    </button>
  );
}
