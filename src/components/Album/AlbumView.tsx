/**
 * AlbumView.tsx — v5 (Multi-select + Context Menu)
 *
 * PERUBAHAN vs v4:
 *   [NEW] Klik kanan di lagu → context menu (putar, antrian, playlist, hapus)
 *   [NEW] Multi-select di detail album: checkbox + shift-click + bulk action bar
 *   [NEW] Confirm delete 2x via ConfirmDeleteModal
 */

import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useLibraryStore, usePlayerStore } from "../../store";
import { getDb, deleteSongs, getPlaylists, addToPlaylist } from "../../lib/db";
import type { Song } from "../../lib/db";
import CoverArt from "../CoverArt";
import SongContextMenu, { ConfirmDeleteModal, BulkActionBar } from "../SongContextMenu";
import TagEditorModal from "../Library/TagEditorModal";
import { toastInfo, toastSuccess } from "../Notification/ToastSystem";
import PlayActions from "../PlayActions";
import { SearchField, EmptyState, BackLink, PageIcons } from "../ui/Page";
import EditableCover from "../ui/EditableCover";
import { useCustomCover, setCustomCover, albumCoverKey } from "../../lib/customCovers";

interface Props {
  onPlay: (songs: Song[], startIndex?: number, contextName?: string) => void;
  resetKey?: number;
}

const CHUNK_SIZE = 40;

const byTrack = (a: Song, b: Song) => {
  const ta = (a as any).track; const tb = (b as any).track;
  if (ta != null && tb != null) return Number(ta) - Number(tb);
  if (ta != null) return -1; if (tb != null) return 1;
  return (a.title ?? "").localeCompare(b.title ?? "");
};

/** Urutan grid disimpan supaya tetap sama saat halaman dibuka lagi. */
function useStoredSort<T extends string>(key: string, fallback: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => (localStorage.getItem(key) as T) || fallback);
  return [v, (next: T) => { setV(next); try { localStorage.setItem(key, next); } catch {} }];
}

function SortControl<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="segmented" role="group" aria-label="Urutkan">
      {options.map(([id, label]) => (
        <button key={id} aria-pressed={value === id} onClick={() => onChange(id)}>{label}</button>
      ))}
    </div>
  );
}

/** Pengganti sampul untuk album/artis yang tidak punya gambar: huruf awal di atas warna lembut. */
function Monogram({ name, round }: { name: string; round?: boolean }) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  const hue = h % 360;
  const letter = Array.from(name.replace(/^[^\p{L}\p{N}]+/u, ""))[0]?.toUpperCase() ?? "♪";
  return (
    <div className="monogram" style={{
      borderRadius: round ? "50%" : 0,
      background: `linear-gradient(145deg, hsl(${hue} 32% 30%), hsl(${(hue + 40) % 360} 28% 18%))`,
    }}>
      <span>{letter}</span>
    </div>
  );
}

const PlayGlyph = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" /></svg>
);

function TilePlay({ onPlay, label }: { onPlay: () => void; label: string }) {
  return (
    <span className="tile-play" role="button" tabIndex={-1} aria-label={label} title={label}
      onClick={e => { e.stopPropagation(); onPlay(); }}>
      <PlayGlyph />
    </span>
  );
}


function useLazyRender<T>(items: T[], chunkSize = CHUNK_SIZE) {
  const [visibleCount, setVisibleCount] = useState(chunkSize);
  const idleRef = useRef<number | null>(null);

  useEffect(() => { setVisibleCount(chunkSize); }, [items.length, chunkSize]);

  useEffect(() => {
    if (visibleCount >= items.length) return;
    const schedule = () => {
      if ("requestIdleCallback" in window) {
        idleRef.current = (window as any).requestIdleCallback(
          () => setVisibleCount(prev => Math.min(prev + chunkSize, items.length)),
          { timeout: 300 }
        );
      } else {
        idleRef.current = setTimeout(
          () => setVisibleCount(prev => Math.min(prev + chunkSize, items.length)), 16
        ) as unknown as number;
      }
    };
    schedule();
    return () => {
      if (idleRef.current !== null) {
        if ("cancelIdleCallback" in window) (window as any).cancelIdleCallback(idleRef.current);
        else clearTimeout(idleRef.current);
      }
    };
  }, [visibleCount, items.length, chunkSize]);

  return items.slice(0, visibleCount);
}

// ── Album View ─────────────────────────────────────────────────────────────────
export function AlbumView({ onPlay, resetKey = 0 }: Props) {
  const { songs, setSongs } = useLibraryStore() as any;
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch]     = useState("");

  useEffect(() => { setSelected(null); }, [resetKey]);

  const albums = useMemo(() => {
    const map = new Map<string, {
      name: string; artist: string; songs: Song[];
      year: number | null; representativeId: number; coverArt: string | null; hasCover: boolean; added: string;
    }>();
    for (const song of songs) {
      const key = `${song.album}__${song.artist}`;
      if (!map.has(key)) {
        map.set(key, {
          name: song.album || "Album tanpa nama",
          artist: song.artist || "Artis tanpa nama",
          songs: [], year: song.year ?? null, added: song.date_added ?? "",
          representativeId: song.id, coverArt: song.cover_art ?? null, hasCover: !!song.has_cover,
        });
      }
      const entry = map.get(key)!;
      entry.songs.push(song);
      if ((song.date_added ?? "") > entry.added) entry.added = song.date_added ?? "";
      if (!entry.year && song.year) entry.year = song.year;
      // Pakai lagu pertama yang punya sampul sebagai wajah album.
      if (!entry.hasCover && !entry.coverArt && (song.has_cover || song.cover_art)) {
        entry.representativeId = song.id; entry.coverArt = song.cover_art ?? null; entry.hasCover = !!song.has_cover;
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [songs]);

  const [sort, setSort] = useStoredSort<"name" | "artist" | "year" | "added">("sonarix.albumSort", "name");

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    const list = q ? albums.filter(a => a.name.toLowerCase().includes(q) || a.artist.toLowerCase().includes(q)) : [...albums];
    if (sort === "artist") list.sort((a, b) => a.artist.localeCompare(b.artist) || (a.year ?? 0) - (b.year ?? 0));
    else if (sort === "year") list.sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.name.localeCompare(b.name));
    else if (sort === "added") list.sort((a, b) => b.added.localeCompare(a.added));
    return list;
  }, [albums, search, sort]);

  const visible = useLazyRender(filtered);

  const handleDeleteAlbum = useCallback(async (albumSongs: Song[]) => {
    const db = await getDb();
    const ids = albumSongs.map(s => s.id);
    await deleteSongs(db, ids);
    setSongs((prev: Song[]) => Array.isArray(prev) ? prev.filter(s => !ids.includes(s.id)) : []);
    setSelected(null);
    toastSuccess(`${ids.length} lagu dihapus dari library`);
  }, [setSongs]);

  const selectedAlbum = selected ? albums.find(a => `${a.name}__${a.artist}` === selected) : null;

  if (selectedAlbum) {
    return (
      <AlbumDetail
        album={selectedAlbum}
        onBack={() => setSelected(null)}
        onPlay={onPlay}
        onDelete={handleDeleteAlbum}
        moreFromArtist={albums.filter(a => a.artist === selectedAlbum.artist && a !== selectedAlbum)}
        onOpenAlbum={a => setSelected(`${a.name}__${a.artist}`)}
      />
    );
  }

  return (
    <div className="page">

      <div className="toolbar">
        <SearchField value={search} onChange={setSearch} placeholder={`Cari ${albums.length} album…`} />
        <SortControl value={sort} onChange={setSort}
          options={[["name", "Judul"], ["artist", "Artis"], ["year", "Tahun"], ["added", "Terbaru"]]} />
        <span className="count-note">{filtered.length === albums.length ? <><strong>{albums.length}</strong> album</> : <><strong>{filtered.length}</strong> dari {albums.length} album</>}</span>
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon={PageIcons.search(30)} title="Tidak ada yang cocok">Tidak ada album atau artis yang cocok dengan "{search}".</EmptyState>
      ) : (
        <div className="tile-grid">
          {visible.map(album => (
            <AlbumCard
              key={`${album.name}__${album.artist}`}
              album={album}
              onClick={() => setSelected(`${album.name}__${album.artist}`)}
              onPlay={() => onPlay([...album.songs].sort(byTrack), 0, album.name)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function AlbumCard({ album, onClick, onPlay }: { album: any; onClick: () => void; onPlay?: () => void }) {
  const currentId = usePlayerStore(s => s.currentSong?.id);
  const isCurrent = currentId != null && album.songs.some((x: Song) => x.id === currentId);
  const custom = useCustomCover("album", albumCoverKey(album.name, album.artist));
  return (
    <button className={`tile${isCurrent ? " is-current" : ""}`} onClick={onClick} title={`${album.name} — ${album.artist}`}>
      <div className="tile-art">
        {custom
          ? <img src={custom} alt="" style={{ width: "100%", aspectRatio: "1", objectFit: "cover", display: "block" }} />
          : !album.coverArt && !album.hasCover
            ? <Monogram name={album.name} />
            : <CoverArt id={album.representativeId} coverArt={album.coverArt} hasCover={album.hasCover} size={300}
                style={{ width: "100%", height: "auto", aspectRatio: "1", display: "block", borderRadius: 0 }} />}
        {onPlay && <TilePlay onPlay={onPlay} label={`Putar ${album.name}`} />}
      </div>
      <span className="tile-title">{album.name}</span>
      <span className="tile-sub">{album.artist}{album.year ? ` · ${album.year}` : ""}</span>
    </button>
  );
}

function AlbumDetail({ album, onBack, onPlay, onDelete, moreFromArtist, onOpenAlbum }: {
  album: any; onBack: () => void;
  onPlay: Props["onPlay"];
  onDelete: (songs: Song[]) => Promise<void>;
  moreFromArtist: any[];
  onOpenAlbum: (a: any) => void;
}) {
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const totalDur = album.songs.reduce((a: number, s: Song) => a + (s.duration || 0), 0);
  const currentId = usePlayerStore(s => s.currentSong?.id);
  const customCover = useCustomCover("album", albumCoverKey(album.name, album.artist));

  const [deleteStep, setDeleteStep]   = useState<0|1|2>(0);
  const [isDeleting, setIsDeleting]   = useState(false);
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

  const sortedSongs = useMemo(() => {
    return [...album.songs].sort(byTrack);
  }, [album.songs]);
  const formats = useMemo(() => {
    const set = new Set(album.songs.map((s: Song) => {
      const bits = (s as any).bits_per_sample; const rate = (s as any).sample_rate;
      return [s.format?.toUpperCase(), bits && rate ? `${bits}/${+(rate / 1000).toFixed(1)}` : ""].filter(Boolean).join(" ");
    }).filter(Boolean));
    return Array.from(set).slice(0, 2).join(", ");
  }, [album.songs]);
  const fmtTotal = (sec: number) => {
    const m = Math.round(sec / 60);
    return m >= 60 ? `${Math.floor(m / 60)} jam ${m % 60} menit` : `${m} menit`;
  };

  const selectedSongs = useMemo(() => sortedSongs.filter(s => selected.has(s.id)), [sortedSongs, selected]);

  const toggleSelect = useCallback((id: number, idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (e.shiftKey && lastSelIdx.current >= 0) {
      const start = Math.min(lastSelIdx.current, idx);
      const end   = Math.max(lastSelIdx.current, idx);
      const ids = sortedSongs.slice(start, end + 1).map(s => s.id);
      setSelected(prev => { const n = new Set(prev); ids.forEach(id => n.add(id)); return n; });
    } else {
      setSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
      lastSelIdx.current = idx;
    }
  }, [sortedSongs]);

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

  return (
    <div className="page">
      {contextMenu && (
        <SongContextMenu
          x={contextMenu.x} y={contextMenu.y}
          songs={contextMenu.songs}
          playlists={playlists}
          onClose={() => setContextMenu(null)}
          onPlayNow={ss => { onPlay(sortedSongs, sortedSongs.findIndex(s => s.id === ss[0].id), album.name); }}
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

      <BackLink onClick={onBack}>Semua album</BackLink>

      <div className="detail-hero">
        <EditableCover
          label="album"
          custom={customCover}
          onSave={img => setCustomCover("album", albumCoverKey(album.name, album.artist), img)}
        >
          <div className="detail-art">
            {!album.coverArt && !album.hasCover ? <Monogram name={album.name} /> : <CoverArt id={album.representativeId} coverArt={album.coverArt} hasCover={album.hasCover} size={168} style={{ borderRadius: 0 }} />}
          </div>
        </EditableCover>
        <div className="detail-text">
          <span className="detail-kicker">Album{album.year ? ` · ${album.year}` : ""}</span>
          <h2 className="detail-title">{album.name}</h2>
          <span className="detail-meta">
            {album.artist} · {album.songs.length} lagu · {fmtTotal(totalDur)}
            {formats && <span className="detail-format"> · {formats}</span>}
          </span>
          <div className="detail-actions">
            <PlayActions songs={sortedSongs} contextName={album.name} onPlay={onPlay} />
            <button className={`btn${selectMode ? " is-primary" : ""}`}
              onClick={() => {
                if (selectMode) { setSelectMode(false); setSelected(new Set()); }
                else setSelectMode(true);
              }}
            >{selectMode ? "Selesai memilih" : "Pilih"}</button>
            <button className="btn is-ghost is-danger-text" onClick={() => setDeleteStep(1)}>Hapus album</button>
          </div>
        </div>
      </div>

      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div>
          <BulkActionBar
            count={selected.size}
            playlists={playlists}
            onPlayNow={() => { const ss = selectedSongs; if (ss[0]) onPlay(sortedSongs, sortedSongs.findIndex(s => s.id === ss[0].id), album.name); }}
            onPlayNext={() => handlePlayNext(selectedSongs)}
            onAddToQueue={() => handleAddToQueue(selectedSongs)}
            onAddToPlaylist={pid => handleAddToPlaylist(pid, selectedSongs)}
            onDelete={() => setConfirmDel(selectedSongs)}
            onClear={() => { setSelected(new Set()); setSelectMode(false); }}
          />
        </div>
      )}

      <div className="track-list">
      {sortedSongs.map((song: Song, i: number) => {
        const isSelected = selected.has(song.id);
        const selecting = selectMode || selected.size > 0;
        return (
          <div
            key={song.id}
            className={`track-row${isSelected ? " is-selected" : ""}${song.id === currentId ? " is-current" : ""}`}
            onClick={e => {
              if (selecting) { toggleSelect(song.id, i, e); return; }
              onPlay(sortedSongs, i, album.name);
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
            <span className="track-num">{(song as any).track ?? i + 1}</span>
            <div className="track-text">
              <span className="track-title">{song.title}</span>
              {song.artist && song.artist !== album.artist && <span className="track-sub">{song.artist}</span>}
            </div>
            {(song.stars ?? 0) > 0 && <span className="home-stars">{"★".repeat(song.stars ?? 0)}</span>}
            <span className="track-meta">{fmt(Math.floor(song.duration))}</span>
          </div>
        );
      })}
      </div>

      {moreFromArtist.length > 0 && (
        <section className="detail-more">
          <h3 className="section-label">Lainnya dari {album.artist}</h3>
          <div className="tile-grid is-compact">
            {moreFromArtist.slice(0, 12).map(a => (
              <AlbumCard key={`${a.name}__${a.artist}`} album={a} onClick={() => onOpenAlbum(a)}
                onPlay={() => onPlay([...a.songs].sort(byTrack), 0, a.name)} />
            ))}
          </div>
        </section>
      )}

      {/* Album delete confirm (whole album) */}
      {deleteStep > 0 && (
        <div className="modal-backdrop" style={{ zIndex: 300 }} onClick={() => !isDeleting && setDeleteStep(0)}>
          <div className="modal" role="alertdialog" aria-modal="true" style={{ width: "min(420px, 100%)" }} onClick={e => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">{deleteStep === 1 ? "Hapus album dari pustaka?" : "Yakin hapus permanen?"}</div>
            </div>
            <div className="modal-body" style={{ fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.6 }}>
              <p><strong style={{ color: "var(--text-primary)" }}>{album.songs.length} lagu</strong> dari <strong style={{ color: "var(--text-primary)" }}>{album.name}</strong> ({album.artist}) akan dihapus dari pustaka.</p>
              <p style={{ marginTop: 6, fontSize: 13, color: "var(--text-muted)" }}>
                {deleteStep === 1 ? "File audio di disk tidak ikut terhapus." : "Tindakan ini tidak bisa diurungkan."}
              </p>
            </div>
            <div className="modal-foot">
              <button className="btn is-ghost" onClick={() => setDeleteStep(0)} disabled={isDeleting}>Batal</button>
              {deleteStep === 1 ? (
                <button className="btn is-danger" onClick={() => setDeleteStep(2)}>Lanjutkan</button>
              ) : (
                <button className="btn" style={{ background: "var(--danger)", borderColor: "transparent", color: "#fff" }} disabled={isDeleting} autoFocus
                  onClick={async () => { setIsDeleting(true); try { await onDelete(album.songs); } finally { setIsDeleting(false); setDeleteStep(0); } }}>
                  {isDeleting ? "Menghapus…" : `Hapus ${album.songs.length} lagu`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Artist View ────────────────────────────────────────────────────────────────
export function ArtistView({ onPlay, resetKey = 0 }: Props) {
  const { songs } = useLibraryStore();
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch]     = useState("");

  useEffect(() => { setSelected(null); }, [resetKey]);

  const artists = useMemo(() => {
    const map = new Map<string, { name: string; songs: Song[]; albums: Set<string>; representativeId: number; coverArt: string | null; hasCover: boolean }>();
    for (const song of songs) {
      const name = song.artist || "Artis tanpa nama";
      if (!map.has(name)) map.set(name, { name, songs: [], albums: new Set(), representativeId: song.id, coverArt: song.cover_art ?? null, hasCover: !!song.has_cover });
      const entry = map.get(name)!;
      entry.songs.push(song);
      entry.albums.add(song.album || "");
      if (!entry.hasCover && !entry.coverArt && (song.has_cover || song.cover_art)) {
        entry.representativeId = song.id; entry.coverArt = song.cover_art ?? null; entry.hasCover = !!song.has_cover;
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [songs]);

  const [sort, setSort] = useStoredSort<"name" | "songs">("sonarix.artistSort", "name");

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    const list = q ? artists.filter(a => a.name.toLowerCase().includes(q)) : [...artists];
    if (sort === "songs") list.sort((a, b) => b.songs.length - a.songs.length || a.name.localeCompare(b.name));
    return list;
  }, [artists, search, sort]);

  const visible = useLazyRender(filtered);
  const selectedArtist = selected ? artists.find(a => a.name === selected) : null;

  if (selectedArtist) {
    return <ArtistDetail artist={selectedArtist} onBack={() => setSelected(null)} onPlay={onPlay} />;
  }

  return (
    <div className="page">

      <div className="toolbar">
        <SearchField value={search} onChange={setSearch} placeholder={`Cari ${artists.length} artis…`} />
        <SortControl value={sort} onChange={setSort} options={[["name", "Nama"], ["songs", "Paling banyak lagu"]]} />
        <span className="count-note">{filtered.length === artists.length ? <><strong>{artists.length}</strong> artis</> : <><strong>{filtered.length}</strong> dari {artists.length} artis</>}</span>
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon={PageIcons.search(30)} title="Tidak ada yang cocok">Tidak ada artis yang cocok dengan "{search}".</EmptyState>
      ) : (
        <div className="tile-grid">
          {visible.map(artist => (
            <ArtistTile key={artist.name} artist={artist} onClick={() => setSelected(artist.name)}
              onPlay={() => onPlay(artist.songs, 0, artist.name)} />
          ))}
        </div>
      )}
    </div>
  );
}

function ArtistTile({ artist, onClick, onPlay }: { artist: any; onClick: () => void; onPlay: () => void }) {
  const custom = useCustomCover("artist", artist.name);
  return (
    <button className="tile is-round" onClick={onClick}>
      <div className="tile-art" style={{ width: "86%" }}>
        {custom
          ? <img src={custom} alt="" style={{ width: "100%", aspectRatio: "1", objectFit: "cover", display: "block", borderRadius: "50%" }} />
          : !artist.coverArt && !artist.hasCover
            ? <Monogram name={artist.name} round />
            : <CoverArt id={artist.representativeId} coverArt={artist.coverArt} hasCover={artist.hasCover} size={240}
                style={{ width: "100%", height: "auto", aspectRatio: "1", display: "block", borderRadius: "50%" }} />}
        <TilePlay onPlay={onPlay} label={`Putar semua lagu ${artist.name}`} />
      </div>
      <span className="tile-title">{artist.name}</span>
      <span className="tile-sub">
        {artist.albums.size > 1 && `${artist.albums.size} album · `}{artist.songs.length} lagu
      </span>
    </button>
  );
}

function ArtistDetail({ artist, onBack, onPlay }: { artist: any; onBack: () => void; onPlay: Props["onPlay"] }) {
  const [selectMode, setSelectMode]       = useState(false);
  const [selected, setSelected]       = useState<Set<number>>(new Set());
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; songs: Song[] } | null>(null);
  const [confirmDel, setConfirmDel]   = useState<Song[] | null>(null);
  const [editSong, setEditSong]       = useState<Song | null>(null);
  const [playlists, setPlaylists]     = useState<any[]>([]);
  const lastSelIdx = useRef(-1);
  const currentId = usePlayerStore(s => s.currentSong?.id);
  const customCover = useCustomCover("artist", artist.name);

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

  const albumMap = new Map<string, Song[]>();
  for (const s of artist.songs) {
    const key = s.album || "Lagu lepas";
    if (!albumMap.has(key)) albumMap.set(key, []);
    albumMap.get(key)!.push(s);
  }

  const sortedAlbums = Array.from(albumMap.entries()).map(([name, sgs]) => {
    const songs = [...sgs].sort(byTrack);
    const cover = songs.find(s => s.cover_art || s.has_cover) ?? songs[0];
    return { name, songs, cover, year: songs.find(s => s.year)?.year ?? null };
  }).sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.name.localeCompare(b.name));
  const years = sortedAlbums.map(a => a.year).filter(Boolean) as number[];
  const span = years.length ? (Math.min(...years) === Math.max(...years) ? `${years[0]}` : `${Math.min(...years)}–${Math.max(...years)}`) : "";

  const allSongs = sortedAlbums.flatMap(a => a.songs);
  // Banyak album berisi 1–2 lagu (single, kompilasi) → satu daftar rata lebih ringkas daripada kepala per album.
  const grouped = artist.songs.length / Math.max(1, albumMap.size) >= 3;
  const selectedSongs = allSongs.filter(s => selected.has(s.id));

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

  return (
    <div className="page">
      {contextMenu && (
        <SongContextMenu
          x={contextMenu.x} y={contextMenu.y}
          songs={contextMenu.songs}
          playlists={playlists}
          onClose={() => setContextMenu(null)}
          onPlayNow={ss => { onPlay(allSongs, allSongs.findIndex(s => s.id === ss[0].id), artist.name); }}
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

      <BackLink onClick={onBack}>Semua artis</BackLink>

      <div className="detail-hero">
        <EditableCover
          label="artis"
          round
          size={152}
          custom={customCover}
          onSave={img => setCustomCover("artist", artist.name, img)}
        >
          <div className="detail-art is-round">
            <CoverArt id={artist.representativeId} coverArt={artist.coverArt} hasCover={artist.hasCover} size={152} style={{ borderRadius: "50%" }} />
          </div>
        </EditableCover>
        <div className="detail-text">
          <span className="detail-kicker">Artis</span>
          <h2 className="detail-title">{artist.name}</h2>
          <span className="detail-meta">{albumMap.size} album · {artist.songs.length} lagu{span && ` · ${span}`}</span>
          <div className="detail-actions">
            <PlayActions songs={allSongs} contextName={artist.name} onPlay={onPlay} />
            <button className={`btn${selectMode ? " is-primary" : ""}`}
              onClick={() => {
                if (selectMode) { setSelectMode(false); setSelected(new Set()); }
                else setSelectMode(true);
              }}
            >{selectMode ? "Selesai memilih" : "Pilih"}</button>
          </div>
        </div>
      </div>

      {selected.size > 0 && (
        <div>
          <BulkActionBar
            count={selected.size}
            playlists={playlists}
            onPlayNow={() => { const ss = selectedSongs; if (ss[0]) onPlay(allSongs, allSongs.findIndex(s => s.id === ss[0].id), artist.name); }}
            onPlayNext={() => handlePlayNext(selectedSongs)}
            onAddToQueue={() => handleAddToQueue(selectedSongs)}
            onAddToPlaylist={pid => handleAddToPlaylist(pid, selectedSongs)}
            onDelete={() => setConfirmDel(selectedSongs)}
            onClear={() => { setSelected(new Set()); setSelectMode(false); }}
          />
        </div>
      )}

      {sortedAlbums.map(({ name: albumName, songs: albumSongs, cover, year }, albumIdx) => {
        const albumOffset = sortedAlbums.slice(0, albumIdx).reduce((a, b) => a + b.songs.length, 0);
        return (
          <div key={albumName} className={grouped ? "track-list artist-album" : "track-list artist-flat"}>
            {grouped && <div className="artist-album-head">
              <CoverArt id={cover.id} coverArt={cover.cover_art} hasCover={cover.has_cover} size={44} />
              <div className="artist-album-text">
                <span className="artist-album-title">{albumName}</span>
                <span className="artist-album-sub">{[year, `${albumSongs.length} lagu`].filter(Boolean).join(" · ")}</span>
              </div>
              <button className="track-icon-btn" title={`Putar ${albumName}`} aria-label={`Putar ${albumName}`}
                onClick={() => onPlay(albumSongs, 0, albumName)}><PlayGlyph /></button>
            </div>}
            {albumSongs.map((song, i) => {
              const globalIdx = albumOffset + i;
              const isSelected = selected.has(song.id);
              return (
                <div
                  key={song.id}
                  onClick={e => {
                    if (selectMode || selected.size > 0) {
                      if (e.shiftKey && lastSelIdx.current >= 0) {
                        const start = Math.min(lastSelIdx.current, globalIdx);
                        const end = Math.max(lastSelIdx.current, globalIdx);
                        const ids = allSongs.slice(start, end + 1).map(s => s.id);
                        setSelected(prev => { const n = new Set(prev); ids.forEach(id => n.add(id)); return n; });
                      } else {
                        setSelected(prev => { const n = new Set(prev); n.has(song.id) ? n.delete(song.id) : n.add(song.id); return n; });
                        lastSelIdx.current = globalIdx;
                      }
                    } else {
                      onPlay(allSongs, globalIdx, artist.name);
                    }
                  }}
                  onContextMenu={e => {
                    const ctxSongs = isSelected && selected.size > 1 ? selectedSongs : [song];
                    handleCtxMenu(e, ctxSongs);
                  }}
                  className={`track-row${isSelected ? " is-selected" : ""}${song.id === currentId ? " is-current" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={e => {
                      e.stopPropagation();
                      setSelected(prev => { const n = new Set(prev); n.has(song.id) ? n.delete(song.id) : n.add(song.id); return n; });
                      lastSelIdx.current = globalIdx;
                    }}
                    onClick={e => e.stopPropagation()}
                    style={{
                      accentColor: "var(--accent)", cursor: "pointer", flexShrink: 0,
                      display: selectMode || selected.size > 0 ? "block" : "none",
                    }}
                  />
                  {grouped
                    ? <span className="track-num">{(song as any).track ?? i + 1}</span>
                    : <CoverArt id={song.id} coverArt={song.cover_art} hasCover={song.has_cover} size={36} />}
                  <div className="track-text">
                    <span className="track-title">{song.title}</span>
                    {!grouped && <span className="track-sub">{[albumName, year].filter(Boolean).join(" · ")}</span>}
                  </div>
                  <span className="track-meta">
                    {Math.floor(song.duration / 60)}:{String(Math.floor(song.duration % 60)).padStart(2, "0")}
                  </span>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}