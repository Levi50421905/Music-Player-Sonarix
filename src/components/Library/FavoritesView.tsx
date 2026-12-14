/**
 * FavoritesView.tsx — Loved / favorite tracks tab
 */

import { useState, useEffect, useCallback } from "react";
import { getDb, getLovedSongs, toggleLoved } from "../../lib/db";
import type { Song } from "../../lib/db";
import { useLibraryStore, usePlayerStore } from "../../store";
import CoverArt from "../CoverArt";
import TagEditorModal from "./TagEditorModal";
import { useLang } from "../../lib/i18n";
import PlayActions from "../PlayActions";
import { SearchField, EmptyState, PageIcons } from "../ui/Page";
import CoverMosaic from "../ui/CoverMosaic";

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

interface Props {
  onPlay: (songs: Song[], index?: number, contextName?: string) => void;
  onRating?: (songId: number, stars: number) => void;
}

export default function FavoritesView({ onPlay }: Props) {
  const { t, lang } = useLang();
  const { setSongs } = useLibraryStore() as any;
  const { currentSong } = usePlayerStore();
  const [loved, setLoved] = useState<Song[]>([]);
  const [editSong, setEditSong] = useState<Song | null>(null);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    const db = await getDb();
    setLoved(await getLovedSongs(db));
  }, []);

  useEffect(() => { load(); }, [load]);

  const filtered = loved.filter(s => {
    const q = search.toLowerCase();
    if (!q) return true;
    return (s.title ?? "").toLowerCase().includes(q) ||
      (s.artist ?? "").toLowerCase().includes(q);
  });

  const handleUnlove = async (song: Song) => {
    const db = await getDb();
    await toggleLoved(db, song.id);
    setSongs((prev: Song[]) => prev.map(s => s.id === song.id ? { ...s, loved: 0 } : s));
    setLoved(prev => prev.filter(s => s.id !== song.id));
  };

  const L = (id: string, en: string) => (lang === "id" ? id : en);
  const totalMin = Math.round(loved.reduce((a, x) => a + (x.duration || 0), 0) / 60);
  const artistCount = new Set(loved.map(s => s.artist).filter(Boolean)).size;
  // Kotak saring baru berguna kalau daftarnya cukup panjang.
  const showSearch = loved.length > 8;

  if (loved.length === 0) {
    return (
      <EmptyState icon={PageIcons.heart(36)} title={t.noFavorites}>
        {t.noFavoritesHint}
      </EmptyState>
    );
  }

  return (
    <div className="page">
      {editSong && (
        <TagEditorModal
          song={editSong}
          onClose={() => setEditSong(null)}
          onSaved={updated => {
            setLoved(prev => prev.map(s => s.id === updated.id ? updated : s));
            setEditSong(null);
          }}
        />
      )}

      <div className="detail-hero">
        <CoverMosaic songs={loved} fallback={PageIcons.heart(44)} />
        <div className="detail-text">
          <span className="detail-kicker">{L("Koleksi", "Collection")}</span>
          <h2 className="detail-title">{L("Lagu yang kamu sukai", "Songs you love")}</h2>
          <span className="detail-meta">
            {loved.length} {L("lagu", "songs")}
            {artistCount > 1 ? ` · ${artistCount} ${L("artis", "artists")}` : ""}
            {` · ${totalMin} ${L("menit", "min")}`}
          </span>
          <div className="detail-actions">
            <PlayActions songs={filtered} contextName={t.navFavorites} onPlay={onPlay} />
          </div>
        </div>
      </div>

      {showSearch && (
        <div className="toolbar">
          <SearchField value={search} onChange={setSearch} placeholder={L("Saring favorit…", "Filter favorites…")} />
          {search && <span className="count-note"><strong>{filtered.length}</strong> {L("dari", "of")} {loved.length}</span>}
        </div>
      )}

      {filtered.length === 0 ? (
        <EmptyState icon={PageIcons.search(30)} title={L("Tidak ada yang cocok", "No matches")}>
          {L(`Tidak ada favorit yang cocok dengan "${search}".`, `No favorites match "${search}".`)}
        </EmptyState>
      ) : (
        <div className="track-list">
          {filtered.map((song, i) => (
            <div
              key={song.id}
              className={`track-row${currentSong?.id === song.id ? " is-current" : ""}`}
              onClick={() => onPlay(filtered, i, t.navFavorites)}
            >
              <span className="track-num">{i + 1}</span>
              <CoverArt id={song.id} coverArt={song.cover_art} hasCover={song.has_cover} size={40} />
              <div className="track-text">
                <span className="track-title">{song.title}</span>
                <span className="track-sub">{[song.artist, song.album].filter(Boolean).join(" — ")}</span>
              </div>
              <div className="track-actions">
                <button className="track-icon-btn" onClick={e => { e.stopPropagation(); setEditSong(song); }} title={L("Ubah info lagu", "Edit song info")} aria-label={L("Ubah info lagu", "Edit song info")}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
                </button>
              </div>
              <button className="track-icon-btn is-on" onClick={e => { e.stopPropagation(); handleUnlove(song); }} title={L("Hapus dari favorit", "Remove from favorites")} aria-label={L("Hapus dari favorit", "Remove from favorites")}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z" /></svg>
              </button>
              <span className="track-meta">{fmt(song.duration)}</span>
            </div>
          ))}
        </div>
      )}

      {loved.length < 6 && !search && (
        <p className="home-empty-note" style={{ marginTop: 18 }}>
          {L("Tekan ♡ pada lagu di Pustaka atau di panel kanan untuk menambahkannya ke sini.",
             "Press ♡ on any song in the Library or the right panel to add it here.")}
        </p>
      )}
    </div>
  );
}
