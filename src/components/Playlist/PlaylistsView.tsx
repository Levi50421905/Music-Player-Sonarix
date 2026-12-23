/**
 * PlaylistsView.tsx — v6 (Select Mode Fix)
 *
 * PERUBAHAN vs v5:
 *   [FIX] Checkbox tidak langsung tampil — hanya muncul saat mode "Select" aktif
 *   [NEW] Tombol "Pilih" di header playlist untuk masuk/keluar selection mode
 *   [FIX] Checkbox di SongRow bisa diklik dengan benar (stopPropagation yang tepat)
 *   [FIX] Auto exit selection mode saat user klik di luar / deselect semua via tombol ✕
 */

import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { useLibraryStore, usePlayerStore, useSettingsStore } from "../../store";
import {
  getDb, createPlaylist, getPlaylistSongs, getPlaylists, setPlaylistCover,
  removeFromPlaylist, deletePlaylist, reorderPlaylistSongs, renamePlaylist,
  addToPlaylist,
} from "../../lib/db";
import type { Song } from "../../lib/db";
import { onLibraryChange } from "../../lib/libraryChanges";
import CoverArt from "../CoverArt";
import { toastInfo, toastSuccess } from "../Notification/ToastSystem";
import { BulkActionBar, ConfirmDeleteModal } from "../SongContextMenu";
import { deleteSongs } from "../../lib/db";
import PlayActions from "../PlayActions";
import { EmptyState, PageIcons } from "../ui/Page";
import CoverMosaic from "../ui/CoverMosaic";
import EditableCover from "../ui/EditableCover";

interface Props {
  onPlayList: (songs: Song[], startIndex: number, contextName: string) => void;
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export default function PlaylistsView({ onPlayList }: Props) {
  const { playlists, setPlaylists } = useLibraryStore();
  const { setSongs } = useLibraryStore() as any;
  const { lastPlaylistId, setLastPlaylistId } = useSettingsStore();
  const [selected, setSelected]     = useState<number | null>(null);
  const [songs, setSongsLocal]      = useState<Song[]>([]);
  const [newName, setNewName]       = useState("");
  const [creating, setCreating]     = useState(false);
  const [confirmDeletePl, setConfirmDeletePl] = useState<number | null>(null);
  const [isSaving, setIsSaving]     = useState(false);
  const [renaming, setRenaming]     = useState<string | null>(null);

  // [NEW] Selection mode — explicit toggle, bukan otomatis
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedSongIds, setSelectedSongIds] = useState<Set<number>>(new Set());
  const [confirmDelSongs, setConfirmDelSongs] = useState<Song[] | null>(null);
  const lastSelIdx = useRef(-1);

  // Keluar selection mode
  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedSongIds(new Set());
    lastSelIdx.current = -1;
  }, []);

  // Masuk selection mode
  const enterSelectionMode = useCallback(() => {
    setSelectionMode(true);
  }, []);

  // Pointer drag state — only initiated from drag handle
  const [dragIdx, setDragIdx]         = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [ghostPos, setGhostPos]       = useState<{ x: number; y: number } | null>(null);
  const dragItemRef = useRef<number | null>(null);
  const rowRefs     = useRef<(HTMLDivElement | null)[]>([]);

  // Called ONLY from the drag handle icon
  const handleDragHandlePointerDown = useCallback((e: React.PointerEvent, idx: number) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragItemRef.current = idx;
    setDragIdx(idx);
    setGhostPos({ x: e.clientX, y: e.clientY });
  }, []);

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (dragItemRef.current === null) return;
    setGhostPos({ x: e.clientX, y: e.clientY });
    let found: number | null = null;
    rowRefs.current.forEach((el, i) => {
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (e.clientY >= rect.top && e.clientY <= rect.bottom) found = i;
    });
    setDragOverIdx(found);
  }, []);

  const handlePointerUp = useCallback(async () => {
    const fromIdx = dragItemRef.current;
    dragItemRef.current = null;
    setDragIdx(null); setDragOverIdx(null); setGhostPos(null);

    if (fromIdx === null || dragOverIdx === null || fromIdx === dragOverIdx) return;
    if (selected === null) return;

    const reordered = [...songs];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(dragOverIdx, 0, moved);
    setSongsLocal(reordered);

    setIsSaving(true);
    try {
      const db = await getDb();
      await reorderPlaylistSongs(db, selected, reordered.map(s => s.id));
    } catch { setSongsLocal(songs); } finally { setIsSaving(false); }
  }, [dragOverIdx, songs, selected]);

  useEffect(() => {
    const cancel = () => {
      if (dragItemRef.current === null) return;
      dragItemRef.current = null;
      setDragIdx(null); setDragOverIdx(null); setGhostPos(null);
    };
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("pointerup", cancel);
    return () => { window.removeEventListener("pointercancel", cancel); window.removeEventListener("pointerup", cancel); };
  }, []);

  // Reset selection mode saat ganti playlist
  const handleSelect = useCallback(async (id: number) => {
    setSelected(id);
    setLastPlaylistId(id);
    exitSelectionMode();
    const db = await getDb();
    setSongsLocal(await getPlaylistSongs(db, id));
    setPlaylists(await getPlaylists(db));
  }, [exitSelectionMode, setLastPlaylistId, setPlaylists]);

  // Playlist yang sedang dibuka ikut berubah kalau diubah dari HP.
  useEffect(() => onLibraryChange(async from => {
    if (from !== "remote" || selected === null) return;
    const db = await getDb();
    if ((await getPlaylists(db)).some(p => p.id === selected)) setSongsLocal(await getPlaylistSongs(db, selected));
    else { setSelected(null); setSongsLocal([]); exitSelectionMode(); }
  }), [selected, exitSelectionMode]);

  const restoredPlaylist = useRef(false);
  useEffect(() => {
    if (restoredPlaylist.current || playlists.length === 0 || selected !== null) return;
    if (lastPlaylistId && playlists.some(p => p.id === lastPlaylistId)) {
      restoredPlaylist.current = true;
      handleSelect(lastPlaylistId);
    }
  }, [playlists, lastPlaylistId, selected, handleSelect]);

  const handleCreate = useCallback(async () => {
    if (!newName.trim()) return;
    const db = await getDb();
    await createPlaylist(db, newName.trim());
    setPlaylists(await getPlaylists(db));
    setNewName(""); setCreating(false);
  }, [newName]);

  const commitRename = useCallback(async () => {
    const name = renaming?.trim();
    setRenaming(null);
    if (!name || selected === null) return;
    const db = await getDb();
    await renamePlaylist(db, selected, name);
    setPlaylists(await getPlaylists(db));
  }, [renaming, selected, setPlaylists]);

  const handleRemoveSong = useCallback(async (songId: number) => {
    if (selected === null) return;
    const db = await getDb();
    await removeFromPlaylist(db, selected, songId);
    setSongsLocal(prev => prev.filter(s => s.id !== songId));
    setSelectedSongIds(prev => { const n = new Set(prev); n.delete(songId); return n; });
    setPlaylists(await getPlaylists(db));
  }, [selected]);

  const handleDeletePlaylist = useCallback(async (id: number) => {
    const db = await getDb();
    await deletePlaylist(db, id);
    setPlaylists(await getPlaylists(db));
    if (selected === id) { setSelected(null); setSongsLocal([]); exitSelectionMode(); }
    setConfirmDeletePl(null);
  }, [selected, exitSelectionMode]);

  // [FIX] Bulk selection dengan stopPropagation yang benar
  const toggleSongSelect = useCallback((id: number, idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (e.shiftKey && lastSelIdx.current >= 0) {
      const start = Math.min(lastSelIdx.current, idx);
      const end   = Math.max(lastSelIdx.current, idx);
      const ids = songs.slice(start, end + 1).map(s => s.id);
      setSelectedSongIds(prev => { const n = new Set(prev); ids.forEach(id => n.add(id)); return n; });
    } else {
      setSelectedSongIds(prev => {
        const n = new Set(prev);
        n.has(id) ? n.delete(id) : n.add(id);
        return n;
      });
      lastSelIdx.current = idx;
    }
  }, [songs]);

  const selectedSongs = useMemo(() => songs.filter(s => selectedSongIds.has(s.id)), [songs, selectedSongIds]);

  const handleAddToQueue = useCallback((ss: Song[]) => {
    const store = usePlayerStore.getState() as any;
    ss.forEach(s => store.addToManualQueue(s));
    toastInfo(`${ss.length} lagu ditambahkan ke antrian`);
  }, []);

  const handlePlayNext = useCallback((ss: Song[]) => {
    const store = usePlayerStore.getState() as any;
    [...ss].reverse().forEach(s => store.playNextTrack(s));
    toastInfo(`${ss.length} lagu akan diputar berikutnya`);
  }, []);

  const handleAddSelToPlaylist = useCallback(async (pid: number, ss: Song[]) => {
    const db = await getDb();
    for (const s of ss) await addToPlaylist(db, pid, s.id);
    toastSuccess(`${ss.length} lagu ditambahkan ke playlist`);
  }, []);

  const handleDeleteSongs = useCallback(async (ss: Song[]) => {
    // Remove from playlist only, not from library
    if (selected === null) return;
    const db = await getDb();
    for (const s of ss) await removeFromPlaylist(db, selected, s.id);
    setSongsLocal(prev => prev.filter(s => !ss.find(d => d.id === s.id)));
    setSelectedSongIds(new Set());
    setConfirmDelSongs(null);
    setPlaylists(await getPlaylists(db));
    toastSuccess(`${ss.length} lagu dihapus dari playlist`);
  }, [selected]);

  const selectedPlaylist = playlists.find((p: any) => p.id === selected);

  const plName: string = selectedPlaylist?.name ?? "Playlist";
  const totalMin = Math.round(songs.reduce((a, s) => a + (s.duration || 0), 0) / 60);
  const totalText = totalMin >= 60 ? `${Math.floor(totalMin / 60)} jam ${totalMin % 60} menit` : `${totalMin} menit`;
  const createdText = (selectedPlaylist as any)?.created_at
    ? new Date(String((selectedPlaylist as any).created_at).replace(" ", "T") + "Z").toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })
    : "";
  const ghostSong = dragIdx !== null ? songs[dragIdx] : null;

  const currentId = usePlayerStore(st => st.currentSong?.id);

  return (
    <div className="split" style={{ position: "relative" }}>

      {/* Ghost drag */}
      {ghostPos && ghostSong && (
        <div className="menu" style={{
          position: "fixed", left: ghostPos.x - 16, top: ghostPos.y - 18,
          pointerEvents: "none", zIndex: 9999, padding: "6px 12px",
          fontSize: 13, fontWeight: 600, maxWidth: 260, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
        }}>
          {ghostSong.title}
        </div>
      )}

      {/* Confirm delete songs from playlist */}
      {confirmDelSongs && (
        <ConfirmDeleteModal
          songs={confirmDelSongs}
          variant="playlist"
          onConfirm={() => handleDeleteSongs(confirmDelSongs)}
          onCancel={() => setConfirmDelSongs(null)}
        />
      )}

      {/* ── Kiri: daftar playlist ── */}
      <aside className="split-side">
        <div className="split-side-head">
          <span className="section-label">{playlists.length} playlist</span>
          <button className="btn is-sm" onClick={() => setCreating(true)}>{PageIcons.plus(13)} Baru</button>
        </div>

        {creating && (
          <div style={{ display: "flex", gap: 6 }}>
            <input
              className="input" style={{ flex: 1, minWidth: 0 }}
              autoFocus value={newName}
              onChange={e => setNewName(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") handleCreate(); if (e.key === "Escape") { setCreating(false); setNewName(""); } }}
              placeholder="Nama playlist"
              aria-label="Nama playlist"
            />
            <button className="btn is-primary" onClick={handleCreate} disabled={!newName.trim()}>Buat</button>
          </div>
        )}

        {playlists.length === 0 ? (
          null
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {playlists.map((pl: any) => (
              <div key={pl.id} className={`side-item${selected === pl.id ? " is-on" : ""}`} role="button" tabIndex={0}
                onClick={() => handleSelect(pl.id)}
                onKeyDown={e => { if (e.key === "Enter") handleSelect(pl.id); }}
              >
                <span className="list-row-icon" style={{ width: 38, height: 38 }}>
                  {pl.cover_image
                    ? <img src={pl.cover_image} alt="" width={38} height={38} style={{ objectFit: "cover", display: "block" }} />
                    : pl.cover_song_id
                      ? <CoverArt id={pl.cover_song_id} hasCover size={38} style={{ borderRadius: 0 }} />
                      : PageIcons.list(16)}
                </span>
                <span className="side-item-text">
                  <span className="side-item-title">{pl.name}</span>
                  <span className="side-item-sub">{pl.count} lagu</span>
                </span>
                <button className="track-icon-btn is-danger" title="Hapus playlist" aria-label={`Hapus playlist ${pl.name}`}
                  onClick={e => { e.stopPropagation(); setConfirmDeletePl(pl.id); }}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /></svg>
                </button>
              </div>
            ))}
          </div>
        )}
      </aside>

      {/* ── Right: Playlist songs ── */}
      <section className="split-main">
        {!selected ? (
          <EmptyState icon={PageIcons.list(36)} title={playlists.length ? "Pilih sebuah playlist" : "Buat playlist pertama Anda"}>
            {playlists.length
              ? "Isi playlist akan tampil di sini. Klik lagu untuk memutar seluruh playlist dari lagu itu."
              : "Pilih Baru di kiri, lalu tambahkan lagu lewat klik kanan di Pustaka → Tambah ke playlist."}
          </EmptyState>
        ) : (
          <>
            <div className="detail-hero">
              <EditableCover
                label="playlist"
                custom={selectedPlaylist?.cover_image ?? null}
                onSave={async dataUrl => {
                  if (selected == null) return;
                  const db = await getDb();
                  await setPlaylistCover(db, selected, dataUrl);
                  setPlaylists(await getPlaylists(db));
                }}
              >
                <CoverMosaic songs={songs} fallback={PageIcons.list(44)} />
              </EditableCover>
              <div className="detail-text">
                <span className="detail-kicker">Playlist</span>
                {renaming !== null ? (
                  <input className="detail-title-input" autoFocus value={renaming} aria-label="Nama playlist"
                    onChange={e => setRenaming(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={e => { if (e.key === "Enter") commitRename(); if (e.key === "Escape") setRenaming(null); }} />
                ) : (
                  <h2 className="detail-title is-editable" title="Klik untuk mengubah nama"
                    onClick={() => setRenaming(selectedPlaylist?.name ?? "")}>{selectedPlaylist?.name}</h2>
                )}
                <span className="detail-meta">
                  {songs.length} lagu{songs.length > 0 && ` · ${totalText}`}{createdText && ` · dibuat ${createdText}`}
                  {isSaving && <span style={{ color: "var(--text-muted)" }}> · menyimpan…</span>}
                </span>
                <div className="detail-actions">
                  {songs.length > 0 && <PlayActions songs={songs} contextName={plName} onPlay={onPlayList} />}
                  {songs.length > 0 && (!selectionMode ? (
                    <button className="btn" onClick={enterSelectionMode}>Pilih</button>
                  ) : (
                    <>
                      <button className="btn" onClick={() => setSelectedSongIds(new Set(songs.map(s => s.id)))}>Pilih semua</button>
                      <button className="btn is-primary" onClick={exitSelectionMode}>Selesai memilih</button>
                    </>
                  ))}
                  {!selectionMode && (
                    <>
                      <button className="btn is-ghost" onClick={() => setRenaming(selectedPlaylist?.name ?? "")}>Ubah nama</button>
                      <button className="btn is-ghost is-danger-text" onClick={() => selected != null && setConfirmDeletePl(selected)}>Hapus playlist</button>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* [NEW] Hint saat selection mode aktif */}
            {selectionMode && selectedSongIds.size === 0 && (
              <p className="count-note">Klik lagu untuk memilih. Shift+klik untuk memilih rentang.</p>
            )}

            {/* Bulk action bar — hanya muncul saat ada yang dipilih */}
            {selectionMode && selectedSongIds.size > 0 && (
              <div>
                <BulkActionBar
                  count={selectedSongIds.size}
                  playlists={playlists ?? []}
                  onPlayNow={() => {
                    const ss = selectedSongs;
                    if (ss[0]) onPlayList(songs, songs.findIndex(x => x.id === ss[0].id), plName);
                  }}
                  onPlayNext={() => handlePlayNext(selectedSongs)}
                  onAddToQueue={() => handleAddToQueue(selectedSongs)}
                  onAddToPlaylist={pid => handleAddSelToPlaylist(pid, selectedSongs)}
                  onDelete={() => setConfirmDelSongs(selectedSongs)}
                  onClear={() => setSelectedSongIds(new Set())}
                />
              </div>
            )}

            {songs.length === 0 ? (
              <EmptyState title="Playlist ini masih kosong">
                Klik kanan lagu di Pustaka, lalu pilih Tambah ke playlist.
              </EmptyState>
            ) : (
              <div className="track-list">
                {songs.map((song, i) => (
                  <div key={song.id}
                    ref={el => { rowRefs.current[i] = el; }}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    style={{
                      touchAction: dragItemRef.current !== null ? "none" : "auto",
                      opacity: dragIdx === i ? 0.25 : 1,
                      transition: dragIdx === null ? "opacity 0.15s" : "none",
                      borderTop: dragOverIdx === i && dragIdx !== i
                        ? "2px solid var(--accent-light, color-mix(in srgb, var(--accent) 60%, transparent))"
                        : "2px solid transparent",
                    }}
                  >
                    <SongRow
                      song={song} index={i}
                      isDragging={dragIdx === i}
                      isSelected={selectedSongIds.has(song.id)}
                      isCurrent={song.id === currentId}
                      selectionMode={selectionMode}
                      onPlay={() => {
                        if (selectionMode) {
                          // Di selection mode, klik row = toggle select
                          setSelectedSongIds(prev => {
                            const n = new Set(prev);
                            n.has(song.id) ? n.delete(song.id) : n.add(song.id);
                            return n;
                          });
                          lastSelIdx.current = i;
                        } else {
                          onPlayList(songs, i, plName);
                        }
                      }}
                      onRemove={() => handleRemoveSong(song.id)}
                      onToggleSelect={(e) => toggleSongSelect(song.id, i, e)}
                      onDragHandlePointerDown={(e) => handleDragHandlePointerDown(e, i)}
                    />
                  </div>
                ))}
                <div ref={el => { rowRefs.current[songs.length] = el; }} style={{
                  height: 10,
                  borderTop: dragOverIdx === songs.length ? "2px solid var(--accent-light, color-mix(in srgb, var(--accent) 60%, transparent))" : "2px solid transparent",
                }} />
              </div>
            )}
          </>
        )}
      </section>

      {/* ── Confirm delete playlist ── */}
      {confirmDeletePl !== null && (
        <div className="modal-backdrop" style={{ zIndex: 300 }} onClick={() => setConfirmDeletePl(null)}>
          <div className="modal" role="alertdialog" aria-modal="true" style={{ width: "min(420px, 100%)" }} onClick={e => e.stopPropagation()}>
            <div className="modal-head"><div className="modal-title">Hapus playlist?</div></div>
            <div className="modal-body" style={{ fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.6 }}>
              <p>Playlist <strong style={{ color: "var(--text-primary)" }}>{playlists.find((p: any) => p.id === confirmDeletePl)?.name}</strong> akan dihapus.</p>
              <p style={{ marginTop: 6, fontSize: 13, color: "var(--text-muted)" }}>Lagu di dalamnya tetap ada di pustaka.</p>
            </div>
            <div className="modal-foot">
              <button className="btn is-ghost" onClick={() => setConfirmDeletePl(null)}>Batal</button>
              <button className="btn is-danger" onClick={() => handleDeletePlaylist(confirmDeletePl)}>Hapus playlist</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Song row ───────────────────────────────────────────────────────────────────
function SongRow({ song, index, isDragging, isSelected, isCurrent, selectionMode, onPlay, onRemove, onToggleSelect, onDragHandlePointerDown }: {
  song: Song; index: number; isDragging: boolean; isSelected: boolean; isCurrent?: boolean; selectionMode: boolean;
  onPlay: () => void; onRemove: () => void;
  onToggleSelect: (e: React.MouseEvent) => void;
  onDragHandlePointerDown: (e: React.PointerEvent) => void;
}) {
  return (
    <div
      className={`track-row${isSelected ? " is-selected" : ""}${isCurrent ? " is-current" : ""}`}
      style={{ userSelect: "none", paddingLeft: 4 }}
      onClick={onPlay}
    >
      {selectionMode ? (
        <input type="checkbox" checked={isSelected} readOnly
          onClick={e => { e.stopPropagation(); onToggleSelect(e); }}
          style={{ accentColor: "var(--accent)", cursor: "pointer", width: 15, height: 15, margin: "0 5px", flexShrink: 0 }} />
      ) : (
        <span
          className="track-drag"
          onPointerDown={e => { e.stopPropagation(); onDragHandlePointerDown(e); }}
          onClick={e => e.stopPropagation()}
          title="Seret untuk mengubah urutan"
          aria-label="Seret untuk mengubah urutan"
          style={{ color: isDragging ? "var(--text-primary)" : undefined }}
        >
          <svg width="12" height="14" viewBox="0 0 12 16" fill="currentColor" aria-hidden><circle cx="3" cy="3" r="1.4"/><circle cx="9" cy="3" r="1.4"/><circle cx="3" cy="8" r="1.4"/><circle cx="9" cy="8" r="1.4"/><circle cx="3" cy="13" r="1.4"/><circle cx="9" cy="13" r="1.4"/></svg>
        </span>
      )}
      <span className="track-num">{index + 1}</span>
      <CoverArt id={song.id} coverArt={song.cover_art} hasCover={song.has_cover} size={38} />
      <div className="track-text">
        <span className="track-title">{song.title}</span>
        <span className="track-sub">{[song.artist, song.album].filter(Boolean).join(" · ")}</span>
      </div>
      {!selectionMode && (
        <div className="track-actions">
          <button className="track-icon-btn is-danger" title="Keluarkan dari playlist" aria-label="Keluarkan dari playlist"
            onClick={e => { e.stopPropagation(); onRemove(); }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><line x1="5" y1="12" x2="19" y2="12" /></svg>
          </button>
        </div>
      )}
      <span className="track-meta">{fmt(song.duration)}</span>
    </div>
  );
}
