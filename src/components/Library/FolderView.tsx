/**
 * FolderView.tsx — v3 (Multi-select + Context Menu)
 *
 * PERUBAHAN vs v2:
 *   [NEW] Klik kanan di lagu → context menu
 *   [NEW] Multi-select di detail folder + bulk action bar
 *   [NEW] Confirm delete 2x
 */

import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLibraryStore, usePlayerStore } from "../../store";
import { getDb, deleteSongs, getPlaylists, addToPlaylist } from "../../lib/db";
import type { Song } from "../../lib/db";
import CoverArt from "../CoverArt";
import SongContextMenu, { ConfirmDeleteModal, BulkActionBar } from "../SongContextMenu";
import TagEditorModal from "./TagEditorModal";
import { toastInfo, toastSuccess } from "../Notification/ToastSystem";
import PlayActions from "../PlayActions";
import { SearchField, EmptyState, BackLink, PageIcons } from "../ui/Page";
import CoverMosaic from "../ui/CoverMosaic";

interface Props {
  onPlay: (songs: Song[], startIndex?: number, folderName?: string) => void;
  resetKey?: number;
}

function getFolderPath(song: Song): string {
  const parts = song.path.replace(/\\/g, "/").split("/");
  parts.pop();
  return parts.join("/");
}

function getFolderName(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? path;
}

function getParentPath(path: string): string {
  const parts = path.split("/"); parts.pop();
  return parts.join("/");
}

/** Urutan lagu di folder mengikuti nama file, seperti di file manager. */
const byFileName = (a: Song, b: Song) =>
  a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" });

type FolderSort = "name" | "songs" | "added";


const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export default function FolderView({ onPlay, resetKey = 0 }: Props) {
  const { songs } = useLibraryStore();
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch]     = useState("");

  useEffect(() => { setSelected(null); }, [resetKey]);

  const folders = useMemo(() => {
    const map = new Map<string, Song[]>();
    for (const song of songs) {
      const folder = getFolderPath(song);
      if (!map.has(folder)) map.set(folder, []);
      map.get(folder)!.push(song);
    }
    return Array.from(map.entries())
      .map(([path, songs]) => ({
        path, name: getFolderName(path), parent: getParentPath(path),
        songs: [...songs].sort(byFileName),
        albums: new Set(songs.map(s => s.album || "")).size,
        added: songs.reduce((m, s) => ((s.date_added ?? "") > m ? s.date_added ?? "" : m), ""),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [songs]);

  const [sort, setSortState] = useState<FolderSort>(() => (localStorage.getItem("sonarix.folderSort") as FolderSort) || "name");
  const setSort = (v: FolderSort) => { setSortState(v); try { localStorage.setItem("sonarix.folderSort", v); } catch {} };

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    const list = q ? folders.filter(f => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)) : [...folders];
    if (sort === "songs") list.sort((a, b) => b.songs.length - a.songs.length || a.name.localeCompare(b.name));
    else if (sort === "added") list.sort((a, b) => b.added.localeCompare(a.added));
    return list;
  }, [folders, search, sort]);

  // Urut nama tanpa pencarian → kelompokkan per folder induk (mis. "Japan", "K-POP").
  const groups = useMemo(() => {
    if (sort !== "name" || search) return [{ key: "", label: "", items: filtered }];
    const map = new Map<string, typeof filtered>();
    for (const f of filtered) {
      if (!map.has(f.parent)) map.set(f.parent, []);
      map.get(f.parent)!.push(f);
    }
    if (map.size < 2) return [{ key: "", label: "", items: filtered }];
    return Array.from(map.entries())
      .map(([key, items]) => ({ key, label: getFolderName(key) || key, items }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [filtered, sort, search]);

  const selectedFolder = selected ? folders.find(f => f.path === selected) : null;

  // ── Folder detail ─────────────────────────────────────────────────────────────
  if (selectedFolder) {
    return (
      <FolderDetail
        folder={selectedFolder}
        onBack={() => setSelected(null)}
        onPlay={onPlay}
      />
    );
  }

  // ── Folder list ───────────────────────────────────────────────────────────────
  return (
    <div className="page">
      <div className="toolbar">
        <SearchField value={search} onChange={setSearch} placeholder={`Cari ${folders.length} folder…`} />
        <div className="segmented" role="group" aria-label="Urutkan">
          {([["name", "Nama"], ["songs", "Paling banyak lagu"], ["added", "Terbaru"]] as [FolderSort, string][]).map(([id, label]) => (
            <button key={id} aria-pressed={sort === id} onClick={() => setSort(id)}>{label}</button>
          ))}
        </div>
        <span className="count-note"><strong>{filtered.length}</strong> folder · {songs.length.toLocaleString()} lagu</span>
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon={PageIcons.search(30)} title="Tidak ada yang cocok">Tidak ada folder yang cocok dengan "{search}".</EmptyState>
      ) : (
        <div className="folder-groups">
          {groups.map(group => (
            <section key={group.key} className="folder-group">
              {group.label && (
                <h3 className="folder-group-head" title={group.key}>
                  {group.label}<span>{group.items.length} folder</span>
                </h3>
              )}
              <div className="row-list">
                {group.items.map(folder => {
                  const withCover = folder.songs.find(x => x.has_cover || x.cover_art);
                  return (
                    <button key={folder.path} className="list-row" onClick={() => setSelected(folder.path)} title={folder.path}>
                      <span className="list-row-icon">
                        {withCover
                          ? <CoverArt id={withCover.id} coverArt={withCover.cover_art} hasCover={withCover.has_cover} size={38} style={{ borderRadius: 0 }} />
                          : PageIcons.folder(18)}
                      </span>
                      <span className="list-row-text">
                        <span className="list-row-title">{folder.name}</span>
                        <span className="list-row-sub">
                          {group.label ? (folder.albums > 1 ? `${folder.albums} album` : folder.songs[0]?.artist || "") : folder.parent}
                        </span>
                      </span>
                      <span className="list-row-count">{folder.songs.length} lagu</span>
                      <span className="list-row-chevron">{PageIcons.chevron(16)}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Folder Detail ─────────────────────────────────────────────────────────────
function FolderDetail({ folder, onBack, onPlay }: {
  folder: { path: string; name: string; songs: Song[]; albums: number };
  onBack: () => void;
  onPlay: (songs: Song[], startIndex?: number, folderName?: string) => void;
}) {
  const [selectMode, setSelectMode]   = useState(false);
  const [selected, setSelected]       = useState<Set<number>>(new Set());
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; songs: Song[] } | null>(null);
  const [confirmDel, setConfirmDel]   = useState<Song[] | null>(null);
  const [editSong, setEditSong]       = useState<Song | null>(null);
  const [playlists, setPlaylists]     = useState<any[]>([]);
  const lastSelIdx = useRef(-1);

  useEffect(() => {
    getDb().then(db => getPlaylists(db)).then(setPlaylists).catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);

  const selectedSongs = useMemo(() => folder.songs.filter(s => selected.has(s.id)), [folder.songs, selected]);

  const toggleSelect = useCallback((id: number, idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (e.shiftKey && lastSelIdx.current >= 0) {
      const start = Math.min(lastSelIdx.current, idx);
      const end   = Math.max(lastSelIdx.current, idx);
      const ids = folder.songs.slice(start, end + 1).map(s => s.id);
      setSelected(prev => { const n = new Set(prev); ids.forEach(id => n.add(id)); return n; });
    } else {
      setSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
      lastSelIdx.current = idx;
    }
  }, [folder.songs]);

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

  const handleAddToPlaylist = useCallback(async (pid: number, ss: Song[]) => {
    const db = await getDb();
    for (const s of ss) await addToPlaylist(db, pid, s.id);
    toastSuccess(`${ss.length} lagu ditambahkan ke playlist`);
  }, []);

  const handleDeleteSongs = useCallback(async (ss: Song[]) => {
    const { setSongs } = useLibraryStore.getState() as any;
    const db = await getDb();
    await deleteSongs(db, ss.map(s => s.id));
    setSongs((prev: Song[]) => Array.isArray(prev) ? prev.filter(s => !ss.find(d => d.id === s.id)) : prev);
    setSelected(new Set());
    setConfirmDel(null);
    toastSuccess(`${ss.length} lagu dihapus dari library`);
  }, []);

  const handleCtxMenu = useCallback(async (e: React.MouseEvent, ss: Song[]) => {
    e.preventDefault();
    try { const db = await getDb(); setPlaylists(await getPlaylists(db)); } catch {}
    const x = Math.min(e.clientX, window.innerWidth - 240);
    const y = Math.min(e.clientY, window.innerHeight - 380);
    setContextMenu({ x, y, songs: ss });
  }, []);

  const currentId = usePlayerStore(st => st.currentSong?.id);
  const totalMin = Math.round(folder.songs.reduce((a, x) => a + (x.duration || 0), 0) / 60);
  const totalText = totalMin >= 60 ? `${Math.floor(totalMin / 60)} jam ${totalMin % 60} menit` : `${totalMin} menit`;
  const albumCount = folder.albums;

  return (
    <div className="page">
      {contextMenu && (
        <SongContextMenu
          x={contextMenu.x} y={contextMenu.y}
          songs={contextMenu.songs}
          playlists={playlists}
          onClose={() => setContextMenu(null)}
          onPlayNow={ss => onPlay(folder.songs, folder.songs.findIndex(s => s.id === ss[0].id), folder.name)}
          onPlayNext={handlePlayNext}
          onAddToQueue={handleAddToQueue}
          onAddToPlaylist={handleAddToPlaylist}
          onEditMetadata={song => setEditSong(song)}
          onShowInFolder={song => invoke("open_file_manager", { path: song.path })}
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

      <BackLink onClick={onBack}>Semua folder</BackLink>

      <div className="detail-hero">
        <CoverMosaic songs={folder.songs} fallback={PageIcons.folder(44)} />
        <div className="detail-text">
          <span className="detail-kicker">Folder</span>
          <h2 className="detail-title">{folder.name}</h2>
          <span className="detail-meta">{folder.songs.length} lagu{albumCount > 1 ? ` · ${albumCount} album` : ""} · {totalText}</span>
          <button className="detail-path is-link" title="Buka di file manager"
            onClick={() => folder.songs[0] && invoke("open_file_manager", { path: folder.songs[0].path }).catch(() => {})}>
            {folder.path}
          </button>
          <div className="detail-actions">
            <PlayActions songs={folder.songs} contextName={folder.name} onPlay={onPlay} />
            <button className={`btn${selectMode ? " is-primary" : ""}`}
              onClick={() => {
                if (selectMode) { setSelectMode(false); setSelected(new Set()); }
                else setSelectMode(true);
              }}
            >{selectMode ? "Selesai memilih" : "Pilih"}</button>
          </div>
        </div>
      </div>

      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div>
          <BulkActionBar
            count={selected.size}
            playlists={playlists}
            onPlayNow={() => { const ss = selectedSongs; if (ss[0]) onPlay(folder.songs, folder.songs.findIndex(s => s.id === ss[0].id), folder.name); }}
            onPlayNext={() => handlePlayNext(selectedSongs)}
            onAddToQueue={() => handleAddToQueue(selectedSongs)}
            onAddToPlaylist={pid => handleAddToPlaylist(pid, selectedSongs)}
            onDelete={() => setConfirmDel(selectedSongs)}
            onClear={() => { setSelected(new Set()); setSelectMode(false); }}
          />
        </div>
      )}

      <div className="track-list">
      {folder.songs.map((song, i) => {
        const isSelected = selected.has(song.id);
        const selecting = selectMode || selected.size > 0;
        return (
          <div
            key={song.id}
            className={`track-row${isSelected ? " is-selected" : ""}${song.id === currentId ? " is-current" : ""}`}
            onClick={e => {
              if (selecting) { toggleSelect(song.id, i, e); return; }
              onPlay(folder.songs, i, folder.name);
            }}
            onContextMenu={e => {
              const ctxSongs = isSelected && selected.size > 1 ? selectedSongs : [song];
              handleCtxMenu(e, ctxSongs);
            }}
          >
            {selecting && (
              <input type="checkbox" checked={isSelected}
                onChange={e => toggleSelect(song.id, i, e as any)}
                onClick={e => e.stopPropagation()}
                style={{ accentColor: "var(--accent)", cursor: "pointer", flexShrink: 0 }} />
            )}
            <span className="track-num">{i + 1}</span>
            <CoverArt id={song.id} coverArt={song.cover_art} hasCover={song.has_cover} size={38} />
            <div className="track-text">
              <span className="track-title">{song.title}</span>
              <span className="track-sub">{song.artist}</span>
            </div>
            <span className="track-meta">{fmt(song.duration)}</span>
          </div>
        );
      })}
      </div>
    </div>
  );
}