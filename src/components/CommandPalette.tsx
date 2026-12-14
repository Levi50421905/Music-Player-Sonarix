/**
 * CommandPalette.tsx — pencarian global di bar atas (Ctrl+K memfokuskan).
 * Hasil muncul sebagai panel tepat di bawah kotak cari, bukan pop-up.
 *
 * Tanpa kata kunci: lagu yang baru diputar + semua halaman.
 * Dengan kata kunci: hasil dikelompokkan (Halaman, Lagu, Album, Artis) dan
 * diurutkan menurut seberapa cocok — awal judul > awal kata > di tengah.
 */

import { useState, useEffect, useMemo, useRef, useCallback, type ReactNode } from "react";
import type { Song } from "../lib/db";
import CoverArt from "./CoverArt";
import { useLang } from "../lib/i18n";
import { usePlayerStore } from "../store";
import { useCustomCover, albumCoverKey } from "../lib/customCovers";

export type PaletteAction =
  | { type: "song"; song: Song; list: Song[] }
  | { type: "nav"; tab: string; label: string };

/** Kirim event ini (mis. dari Ctrl+K) untuk memfokuskan kotak cari. */
export const FOCUS_SEARCH_EVENT = "sonarix:focus-search";

interface Props {
  songs: Song[];
  onPlay: (song: Song, list: Song[]) => void;
  onNavigate: (tab: string) => void;
  /** Putar sekumpulan lagu (album/artis) dengan nama konteks. */
  onPlayList?: (list: Song[], index: number, contextName: string) => void;
  onOpenSettings?: () => void;
}

interface Group { name: string; songs: Song[]; artist?: string }

type Item =
  | { kind: "nav"; key: string; tab: string; label: string; icon: ReactNode }
  | { kind: "song"; key: string; song: Song }
  | { kind: "album"; key: string; group: Group }
  | { kind: "artist"; key: string; group: Group };

interface Section { title: string; items: Item[] }

// ── Ikon halaman ────────────────────────────────────────────────────────────
const ic = (d: ReactNode) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{d}</svg>
);
const ICONS: Record<string, ReactNode> = {
  home:      ic(<><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/></>),
  library:   ic(<><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></>),
  favorites: ic(<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z"/>),
  albums:    ic(<><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></>),
  artists:   ic(<><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></>),
  folders:   ic(<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>),
  playlists: ic(<><path d="M4 6h12M4 12h12M4 18h8"/><path d="M18 14v6l3-2"/></>),
  smart:     ic(<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>),
  equalizer: ic(<><path d="M6 4v16M12 4v16M18 4v16"/><circle cx="6" cy="14" r="2" fill="var(--bg-surface)"/><circle cx="12" cy="8" r="2" fill="var(--bg-surface)"/><circle cx="18" cy="16" r="2" fill="var(--bg-surface)"/></>),
  settings:  ic(<><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></>),
};

// ── Pencocokan teks ─────────────────────────────────────────────────────────
const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** 3 = awal teks, 2 = awal kata, 1 = di tengah, 0 = tidak cocok. */
function score(text: string | null | undefined, q: string): number {
  if (!text) return 0;
  const t = norm(text);
  const i = t.indexOf(q);
  if (i < 0) return 0;
  if (i === 0) return 3;
  return /[\s\-_(\[/.,]/.test(t[i - 1]) ? 2 : 1;
}

/** Tebalkan bagian yang cocok. Pencocokan memakai teks yang dinormalisasi; panjangnya sama untuk teks Latin biasa. */
function Hl({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const i = norm(text).indexOf(q);
  if (i < 0 || norm(text).length !== text.length) return <>{text}</>;
  return <>{text.slice(0, i)}<mark className="cmdk-hl">{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}

const fmt = (s?: number | null) => (s ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "");

export default function CommandPalette({ songs, onPlay, onNavigate, onPlayList, onOpenSettings }: Props) {
  const { t } = useLang();
  const history = usePlayerStore(s => s.history);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Ctrl+K (lewat event global) memfokuskan kotak cari.
  useEffect(() => {
    const focus = () => { inputRef.current?.focus(); inputRef.current?.select(); };
    window.addEventListener(FOCUS_SEARCH_EVENT, focus);
    return () => window.removeEventListener(FOCUS_SEARCH_EVENT, focus);
  }, []);

  // Klik di luar menutup panel.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const onClose = useCallback(() => {
    setOpen(false);
    setQuery("");
    setSel(0);
    inputRef.current?.blur();
  }, []);

  const pages = useMemo(() => {
    const p: { tab: string; label: string }[] = [
      { tab: "home", label: t.navHome },
      { tab: "library", label: t.navLibrary },
      { tab: "favorites", label: t.navFavorites },
      { tab: "albums", label: t.navAlbums },
      { tab: "artists", label: t.navArtists },
      { tab: "folders", label: t.navFolders },
      { tab: "playlists", label: t.navPlaylists },
      { tab: "smart", label: t.navSmart },
      { tab: "equalizer", label: t.navEqualizer },
    ];
    if (onOpenSettings) p.push({ tab: "settings", label: t.navSettings });
    return p;
  }, [t, onOpenSettings]);

  // Album & artis dihitung sekali per perubahan pustaka, bukan per ketikan.
  const groups = useMemo(() => {
    const albums = new Map<string, Group>();
    const artists = new Map<string, Group>();
    for (const s of songs) {
      if (s.album) {
        const k = albumCoverKey(s.album, s.artist ?? "");
        let g = albums.get(k);
        if (!g) { g = { name: s.album, artist: s.artist ?? "", songs: [] }; albums.set(k, g); }
        g.songs.push(s);
      }
      if (s.artist) {
        let g = artists.get(s.artist);
        if (!g) { g = { name: s.artist, songs: [] }; artists.set(s.artist, g); }
        g.songs.push(s);
      }
    }
    return { albums: [...albums.values()], artists: [...artists.values()] };
  }, [songs]);

  const q = norm(query.trim());

  const sections = useMemo((): Section[] => {
    const navItem = (p: { tab: string; label: string }): Item =>
      ({ kind: "nav", key: `nav-${p.tab}`, tab: p.tab, label: p.label, icon: ICONS[p.tab] });

    if (!q) {
      const byId = new Map(songs.map(s => [s.id, s]));
      const seen = new Set<number>();
      const recent: Item[] = [];
      for (const h of history) {
        if (seen.has(h.song_id)) continue;
        seen.add(h.song_id);
        const s = byId.get(h.song_id);
        if (s) recent.push({ kind: "song", key: `song-${s.id}`, song: s });
        if (recent.length === 5) break;
      }
      const out: Section[] = [];
      if (recent.length) out.push({ title: "Baru diputar", items: recent });
      out.push({ title: "Halaman", items: pages.map(navItem) });
      return out;
    }

    const navHits = pages.filter(p => score(p.label, q) > 0).map(navItem);

    const songHits = songs
      .map(s => ({ s, sc: Math.max(score(s.title, q) * 3, score(s.artist, q) * 2, score(s.album, q)) }))
      .filter(x => x.sc > 0)
      .sort((a, b) => b.sc - a.sc || (a.s.title ?? "").localeCompare(b.s.title ?? ""))
      .slice(0, 8)
      .map(x => ({ kind: "song", key: `song-${x.s.id}`, song: x.s }) as Item);

    const pickGroups = (list: Group[], kind: "album" | "artist") => list
      .map(g => ({ g, sc: score(g.name, q) }))
      .filter(x => x.sc > 0)
      .sort((a, b) => b.sc - a.sc || b.g.songs.length - a.g.songs.length)
      .slice(0, 4)
      .map(x => ({ kind, key: `${kind}-${x.g.name}-${x.g.artist ?? ""}`, group: x.g }) as Item);

    // Kelompok yang namanya paling cocok tampil lebih dulu: mengetik nama artis
    // memunculkan artis itu di atas, bukan tenggelam di bawah daftar lagu.
    const al = pickGroups(groups.albums, "album");
    const ar = pickGroups(groups.artists, "artist");
    const best = (items: Item[]) => items.reduce((m, it) =>
      Math.max(m, it.kind === "song" ? score(it.song.title, q) : it.kind === "nav" ? 0 : score(it.group.name, q)), 0);
    const ranked = ([
      { title: "Lagu", items: songHits },
      { title: "Artis", items: ar },
      { title: "Album", items: al },
    ] as Section[]).filter(sec => sec.items.length)
      .map((sec, order) => ({ sec, b: best(sec.items), order }))
      .sort((a, b) => b.b - a.b || a.order - b.order)
      .map(x => x.sec);
    return navHits.length ? [{ title: "Halaman", items: navHits }, ...ranked] : ranked;
  }, [q, songs, history, pages, groups]);

  const flat = useMemo(() => sections.flatMap(s => s.items), [sections]);

  const run = useCallback((item: Item) => {
    if (item.kind === "nav") {
      if (item.tab === "settings") onOpenSettings?.();
      else onNavigate(item.tab);
    } else if (item.kind === "song") {
      onPlay(item.song, songs);
    } else if (onPlayList) {
      onPlayList(item.group.songs, 0, item.group.name);
    } else {
      onPlay(item.group.songs[0], item.group.songs);
    }
    onClose();
  }, [onNavigate, onOpenSettings, onPlay, onPlayList, onClose, songs]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (!open) setOpen(true);
    if (e.key === "ArrowDown") { e.preventDefault(); setSel(s => (flat.length ? (s + 1) % flat.length : 0)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setSel(s => (flat.length ? (s - 1 + flat.length) % flat.length : 0)); }
    if (e.key === "Enter" && flat[sel]) { e.preventDefault(); run(flat[sel]); }
  };

  // Baris terpilih selalu terlihat saat berpindah dengan keyboard.
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const selItem = flat[sel];
  const enterLabel = !selItem ? "pilih"
    : selItem.kind === "nav" ? "buka"
    : selItem.kind === "song" ? "putar"
    : selItem.kind === "album" ? "putar album" : "putar semua lagu";

  let idx = -1;
  return (
    <div className={`tsearch${open ? " is-open" : ""}`} ref={wrapRef}>
      <div className="topbar-search" onMouseDown={e => { if (e.target === e.currentTarget) { e.preventDefault(); inputRef.current?.focus(); } }}>
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg>
        <input
          ref={inputRef}
          value={query}
          onChange={e => { setQuery(e.target.value); setSel(0); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder="Cari lagu, album, artis…"
          aria-label="Cari"
          role="combobox"
          aria-expanded={open}
          aria-controls="cmdk-list"
          spellCheck={false}
        />
        {query
          ? <button className="cmdk-clear" onMouseDown={e => e.preventDefault()} onClick={() => { setQuery(""); setSel(0); inputRef.current?.focus(); }} aria-label="Hapus kata kunci">
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
            </button>
          : !open && <kbd>Ctrl K</kbd>}
      </div>

      {open && (
        <div className="tsearch-panel" role="dialog" aria-label="Hasil pencarian">
          <div className="cmdk-list" id="cmdk-list" role="listbox" ref={listRef}>
            {flat.length === 0 ? (
              <div className="cmdk-empty">
                <strong>Tidak ada yang cocok dengan “{query.trim()}”</strong>
                <span>Coba sebagian judul, nama artis, atau nama album.</span>
              </div>
            ) : sections.map(sec => (
              <div key={sec.title} className="cmdk-section" role="group" aria-label={sec.title}>
                <div className="cmdk-section-title">{sec.title}</div>
                {sec.items.map(item => {
                  idx++;
                  const i = idx;
                  return (
                    <Row key={item.key} item={item} q={q} active={i === sel} idx={i}
                      onHover={() => { if (i !== sel) setSel(i); }} onRun={() => run(item)} />
                  );
                })}
              </div>
            ))}
          </div>
          <div className="cmdk-foot">
            <span><kbd>↑</kbd><kbd>↓</kbd> pindah</span>
            <span><kbd>Enter</kbd> {enterLabel}</span>
            <span><kbd>Esc</kbd> tutup</span>
            {q && flat.length > 0 && <span className="cmdk-count">{flat.length} hasil</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ item, q, active, idx, onHover, onRun }: {
  item: Item; q: string; active: boolean; idx: number; onHover: () => void; onRun: () => void;
}) {
  const cls = `cmdk-row${active ? " is-active" : ""}`;
  const common = {
    className: cls, role: "option", "aria-selected": active, "data-idx": idx,
    onMouseMove: onHover, onClick: onRun,
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(), // fokus tetap di kotak cari
  } as const;

  if (item.kind === "nav") {
    return (
      <button {...common}>
        <span className="cmdk-glyph">{item.icon}</span>
        <span className="cmdk-text"><span className="cmdk-title"><Hl text={item.label} q={q} /></span></span>
      </button>
    );
  }
  if (item.kind === "song") {
    const s = item.song;
    return (
      <button {...common}>
        <CoverArt id={s.id} coverArt={s.cover_art} hasCover={s.has_cover} size={36} style={{ borderRadius: 5, flexShrink: 0 }} />
        <span className="cmdk-text">
          <span className="cmdk-title"><Hl text={s.title ?? "Tanpa judul"} q={q} /></span>
          <span className="cmdk-sub">
            <Hl text={s.artist ?? "Artis tidak diketahui"} q={q} />
            {s.album ? <> · <Hl text={s.album} q={q} /></> : null}
          </span>
        </span>
        <span className="cmdk-meta">{fmt(s.duration)}</span>
      </button>
    );
  }
  return <GroupRow {...common} item={item} q={q} />;
}

function GroupRow({ item, q, ...rest }: { item: Extract<Item, { kind: "album" | "artist" }>; q: string } & Record<string, unknown>) {
  const g = item.group;
  const isArtist = item.kind === "artist";
  const custom = useCustomCover(isArtist ? "artist" : "album", isArtist ? g.name : albumCoverKey(g.name, g.artist ?? ""));
  const rep = g.songs.find(s => s.has_cover || s.cover_art) ?? g.songs[0];
  const radius = isArtist ? "50%" : 5;
  return (
    <button {...(rest as object)}>
      {custom
        ? <img src={custom} alt="" width={36} height={36} style={{ borderRadius: radius, objectFit: "cover", flexShrink: 0 }} />
        : <CoverArt id={rep.id} coverArt={rep.cover_art} hasCover={rep.has_cover} size={36} style={{ borderRadius: radius, flexShrink: 0 }} />}
      <span className="cmdk-text">
        <span className="cmdk-title"><Hl text={g.name} q={q} /></span>
        <span className="cmdk-sub">{isArtist ? `${g.songs.length} lagu` : `${g.artist || "Artis tidak diketahui"} · ${g.songs.length} lagu`}</span>
      </span>
    </button>
  );
}
