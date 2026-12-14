/**
 * LibraryView.tsx — v10 (Select Mode + Checkbox Fix)
 *
 * PERUBAHAN vs v9:
 *   [FIX] Checkbox tidak langsung muncul di semua baris — hanya muncul saat:
 *         1. selectionMode aktif (toggle via tombol "Select" di toolbar)
 *         2. Row di-hover saat selectionMode aktif
 *   [NEW] Tombol "Select" di toolbar untuk masuk/keluar selection mode
 *   [FIX] Klik baris saat TIDAK di selection mode = play lagu
 *   [FIX] Klik baris saat di selection mode = toggle select
 *   [FIX] Auto exit selection mode saat semua deselect
 *   [FIX] Kolom checkbox di header hanya tampil saat selectionMode aktif
 */

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { scrollIntoContainer } from "../../lib/scrollIntoContainer";
import { invoke } from "@tauri-apps/api/core";
import { useLibraryStore, usePlayerStore } from "../../store";
import { getDb, deleteSongs, getPlaylists, addToPlaylist, toggleLoved } from "../../lib/db";
import type { Song } from "../../lib/db";
import CoverArt from "../CoverArt";
import StarRating from "../StarRating";
import { toastInfo, toastSuccess } from "../Notification/ToastSystem";
import SongContextMenu, { ConfirmDeleteModal, BulkActionBar } from "../SongContextMenu";
import TagEditorModal from "./TagEditorModal";
import { useSettingsStore } from "../../store";
import { useLang } from "../../lib/i18n";
import { getQualityFromSong } from "../../lib/audioQuality";
import { debounce, getVirtualListRange, throttle } from "../../utils/performance";
import { isNewTrack } from "../../lib/newTrack";
import { SearchField, EmptyState, PageIcons } from "../ui/Page";

const ROW_HEIGHT = 48;

interface Props {
  onPlay:      (song: Song, contextList?: Song[]) => void;
  onRating:    (songId: number, stars: number) => void;
  searchRef?:  React.RefObject<HTMLInputElement>;
  onPlayNext?: (song: Song) => void;
}

type SortKey = "title"|"artist"|"album"|"stars"|"play_count"|"date_added"|"bitrate"|"bpm"|"file_size"|"loved";
type GroupBy  = "none"|"artist"|"album"|"folder";

const fmt = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function getFolderName(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 2] ?? "Unknown";
}

function clampMenuPos(x: number, y: number, w = 220, h = 380) {
  return { x: Math.min(x, window.innerWidth - w - 8), y: Math.min(y, window.innerHeight - h - 8) };
}

// ── Persist library view preferences ke localStorage ─────────────────────────
const LS_KEY = "sonarix-library-prefs";

interface LibraryPrefs {
  sortKey:      string;
  sortDir:      "asc" | "desc";
  filterFormat: string;
  filterDuplicate: "all" | "only" | "hide";
  groupBy:      string;
  visibleCols:  Record<string, boolean>;
}

function loadLibraryPrefs(): Partial<LibraryPrefs> {
  try {
    const raw = localStorage.getItem(LS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}

function saveLibraryPrefs(prefs: Partial<LibraryPrefs>) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(prefs)); } catch { /* quota */ }
}

const DEFAULT_COLS: Record<string, boolean> = {
  cover: true, title: true, artist: true, album: true,
  rating: true, plays: true, format: true,
  bpm: false, size: false, loved: true, duration: true,
};

export default function LibraryView({ onPlay, onRating, searchRef, onPlayNext }: Props) {
  const { songs, setSongs, isLoading, playlists, setPlaylists, newBadgeTick } = useLibraryStore() as any;
  const currentSongId = usePlayerStore(s => s.currentSong?.id ?? null);
  const isPlaying = usePlayerStore(s => s.isPlaying);
  const { t } = useLang();

  const [search, setSearch]             = useState("");
  const [searchInput, setSearchInput]   = useState("");

  const debouncedSetSearch = useCallback(
    debounce((v: unknown) => setSearch(v as string), 200),
    []
  );

  const [scrollTop, setScrollTop]       = useState(0);
  const [containerH, setContainerH]     = useState(600);

  // State yang dipersist ke localStorage agar tidak reset saat app dibuka lagi
  const [_prefs] = useState(() => loadLibraryPrefs());
  const [sortKey, setSortKeyRaw]        = useState<SortKey>((_prefs.sortKey as SortKey) ?? "title");
  const [sortDir, setSortDirRaw]        = useState<"asc"|"desc">(_prefs.sortDir ?? "asc");
  const [filterFormat, setFilterFormatRaw] = useState(_prefs.filterFormat ?? "all");
  const [filterDuplicate, setFilterDuplicateRaw] = useState<"all" | "only" | "hide">(
    (_prefs.filterDuplicate as "all" | "only" | "hide") ?? "all",
  );
  const [groupBy, setGroupByRaw]        = useState<GroupBy>((_prefs.groupBy as GroupBy) ?? "none");
  const [visibleCols, setVisibleColsRaw] = useState<Record<string, boolean>>(
    _prefs.visibleCols ? { ...DEFAULT_COLS, ..._prefs.visibleCols } : DEFAULT_COLS
  );

  // Wrapper setter yang juga simpan ke localStorage
  const setSortKey = (k: SortKey) => { setSortKeyRaw(k); saveLibraryPrefs({ sortKey: k, sortDir, filterFormat, filterDuplicate, groupBy, visibleCols }); };
  const setSortDir = (d: "asc"|"desc") => { setSortDirRaw(d); saveLibraryPrefs({ sortKey, sortDir: d, filterFormat, filterDuplicate, groupBy, visibleCols }); };
  const setFilterFormat = (f: string) => { setFilterFormatRaw(f); saveLibraryPrefs({ sortKey, sortDir, filterFormat: f, filterDuplicate, groupBy, visibleCols }); };
  const setFilterDuplicate = (f: "all" | "only" | "hide") => { setFilterDuplicateRaw(f); saveLibraryPrefs({ sortKey, sortDir, filterFormat, filterDuplicate: f, groupBy, visibleCols }); };
  const setGroupBy = (g: GroupBy) => { setGroupByRaw(g); saveLibraryPrefs({ sortKey, sortDir, filterFormat, filterDuplicate, groupBy: g, visibleCols }); };
  const setVisibleCols = (cols: Record<string, boolean> | ((prev: Record<string, boolean>) => Record<string, boolean>)) => {
    setVisibleColsRaw(prev => {
      const next = typeof cols === "function" ? cols(prev) : cols;
      saveLibraryPrefs({ sortKey, sortDir, filterFormat, filterDuplicate, groupBy, visibleCols: next });
      return next;
    });
  };

  const [selected, setSelected]           = useState<Set<number>>(new Set());
  const [selectionMode, setSelectionMode]   = useState(false);
  const [hoveredRowId, setHoveredRowId]   = useState<number | null>(null);
  const [contextMenu, setContextMenu]     = useState<{ x: number; y: number; songs: Song[] } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Song[] | null>(null);
  const [editSong, setEditSong] = useState<Song | null>(null);
  const [showViewMenu, setShowViewMenu]   = useState(false);
  const [showFormatDrop, setShowFormatDrop] = useState(false);
  const [focusedRowIdx, setFocusedRowIdx]   = useState(-1);

  const activeRowRef  = useRef<HTMLTableRowElement>(null);
  const focusedRowRef = useRef<HTMLTableRowElement>(null);
  const tableRef      = useRef<HTMLDivElement>(null);
  const lastClickRef  = useRef<{ id: number; time: number }>({ id: -1, time: 0 });
  const singleClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSelectedIdxRef = useRef<number>(-1);
  // [FIX BUG 3] Refs for dropdown close-on-outside-click
  const viewMenuRef   = useRef<HTMLDivElement>(null);
  const formatDropRef = useRef<HTMLDivElement>(null);

  const { doubleClickAction } = useSettingsStore() as any;

  // [FIX BUG 3] Close view menu / format dropdown when clicking outside
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (showViewMenu   && viewMenuRef.current   && !viewMenuRef.current.contains(e.target as Node))   setShowViewMenu(false);
      if (showFormatDrop && formatDropRef.current && !formatDropRef.current.contains(e.target as Node)) setShowFormatDrop(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showViewMenu, showFormatDrop]);

  const safeSongs: Song[] = Array.isArray(songs) ? songs : [];

  const formats = useMemo(() => {
    const set = new Set(safeSongs.map(s => s.format?.toUpperCase()).filter(Boolean));
    return ["all", ...Array.from(set as Set<string>).sort()];
  }, [safeSongs]);

  const duplicateCount = useMemo(
    () => safeSongs.filter(s => s.is_duplicate).length,
    [safeSongs],
  );

  const filtered = useMemo(() => {
    let result = safeSongs.filter(s => {
      const q = search.toLowerCase();
      const matchSearch = !q ||
        s.title?.toLowerCase().includes(q) ||
        s.artist?.toLowerCase().includes(q) ||
        s.album?.toLowerCase().includes(q);
      const matchFormat = filterFormat === "all" || s.format?.toUpperCase() === filterFormat;
      const isDup = !!s.is_duplicate;
      const matchDup =
        filterDuplicate === "all" ||
        (filterDuplicate === "only" && isDup) ||
        (filterDuplicate === "hide" && !isDup);
      return matchSearch && matchFormat && matchDup;
    });
    return [...result].sort((a, b) => {
      let va: any = a[sortKey as keyof Song] ?? "";
      let vb: any = b[sortKey as keyof Song] ?? "";
      if (typeof va === "string") va = va.toLowerCase();
      if (typeof vb === "string") vb = vb.toLowerCase();
      if (va < vb) return sortDir === "asc" ? -1 : 1;
      if (va > vb) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
  }, [safeSongs, search, sortKey, sortDir, filterFormat, filterDuplicate, newBadgeTick]);

  const grouped = useMemo(() => {
    if (groupBy === "none") return null;
    const map = new Map<string, Song[]>();
    for (const song of filtered) {
      const key = groupBy === "folder" ? getFolderName(song.path)
        : groupBy === "artist" ? (song.artist || "Unknown")
        : (song.album || "Unknown");
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(song);
    }
    return map;
  }, [filtered, groupBy]);

  const flatList = useMemo(() => {
    if (grouped) { const r: Song[] = []; for (const s of grouped.values()) r.push(...s); return r; }
    return filtered;
  }, [grouped, filtered]);

  const virtualRange = useMemo(() => {
    if (groupBy !== "none") return null;
    return getVirtualListRange({
      itemCount: filtered.length,
      itemHeight: ROW_HEIGHT,
      containerHeight: containerH,
      scrollTop,
      overscan: 5,
    });
  }, [groupBy, filtered.length, containerH, scrollTop]);

  useEffect(() => {
    const el = tableRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setContainerH(el.clientHeight));
    ro.observe(el);
    setContainerH(el.clientHeight);
    const onScroll = throttle(() => setScrollTop(el.scrollTop), 32);
    el.addEventListener("scroll", onScroll);
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
    };
  }, []);

  const selectedSongs = useMemo(() =>
    flatList.filter(s => selected.has(s.id)),
    [flatList, selected]
  );

  // Auto exit selection mode when nothing selected
  useEffect(() => {
    if (selected.size === 0 && selectionMode) {
      // Don't auto exit — user needs to click Exit to leave selection mode
    }
  }, [selected.size]);

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelected(new Set());
    lastSelectedIdxRef.current = -1;
  }, []);

  const enterSelectionMode = useCallback(() => {
    setSelectionMode(true);
  }, []);

  useEffect(() => {
    if (currentSongId == null || !activeRowRef.current || !tableRef.current) return;
    const t = setTimeout(() => scrollIntoContainer(activeRowRef.current), 100);
    return () => clearTimeout(t);
  }, [currentSongId]);

  useEffect(() => {
    if (contextMenu) return;
    const handle = (e: KeyboardEvent) => {
      const tag = (document.activeElement as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowDown") { e.preventDefault(); setFocusedRowIdx(p => Math.min(p + 1, flatList.length - 1)); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setFocusedRowIdx(p => Math.max(p - 1, 0)); }
      else if (e.key === "Enter" && focusedRowIdx >= 0) { e.preventDefault(); const s = flatList[focusedRowIdx]; if (s) onPlay(s, flatList); }
      else if (e.key === "Escape") {
        setFocusedRowIdx(-1);
        if (selectionMode) exitSelectionMode();
      }
      else if (e.key === "a" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        if (!selectionMode) enterSelectionMode();
        setSelected(new Set(flatList.map(s => s.id)));
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [contextMenu, flatList, focusedRowIdx, onPlay, selectionMode]);

  useEffect(() => { if (focusedRowIdx >= 0) scrollIntoContainer(focusedRowRef.current, "nearest"); }, [focusedRowIdx]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      const newDir = sortDir === "asc" ? "desc" : "asc";
      setSortDirRaw(newDir);
      saveLibraryPrefs({ sortKey, sortDir: newDir, filterFormat, filterDuplicate, groupBy, visibleCols });
    } else {
      setSortKeyRaw(key);
      setSortDirRaw("asc");
      saveLibraryPrefs({ sortKey: key, sortDir: "asc", filterFormat, filterDuplicate, groupBy, visibleCols });
    }
  };

  const toggleSelect = useCallback((id: number, idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (e.shiftKey && lastSelectedIdxRef.current >= 0) {
      const start = Math.min(lastSelectedIdxRef.current, idx);
      const end   = Math.max(lastSelectedIdxRef.current, idx);
      const rangeIds = flatList.slice(start, end + 1).map(s => s.id);
      setSelected(prev => {
        const next = new Set(prev);
        rangeIds.forEach(rid => next.add(rid));
        return next;
      });
    } else {
      setSelected(prev => {
        const next = new Set(prev);
        next.has(id) ? next.delete(id) : next.add(id);
        return next;
      });
      lastSelectedIdxRef.current = idx;
    }
  }, [flatList]);

  const handleDelete = useCallback(async (songsToDelete: Song[]) => {
    const ids = songsToDelete.map(s => s.id);
    const db = await getDb();
    await deleteSongs(db, ids);
    setSongs((prev: Song[]) => Array.isArray(prev) ? prev.filter(s => !ids.includes(s.id)) : []);
    setSelected(new Set());
    setConfirmDelete(null);
    setContextMenu(null);
    if (selectionMode && ids.length === flatList.length) exitSelectionMode();
    toastSuccess(`${ids.length} lagu dihapus dari library`, {
      label: "Undo",
      onClick: async () => {
        const { upsertSong, getAllSongs } = await import("../../lib/db");
        for (const s of songsToDelete) try { await upsertSong(db, s); } catch {}
        const restored = await getAllSongs(db);
        setSongs(Array.isArray(restored) ? restored : []);
        toastSuccess(`${ids.length} lagu dikembalikan`);
      },
    });
  }, [setSongs, selectionMode, flatList.length, exitSelectionMode]);

  const handleAddToPlaylist = useCallback(async (playlistId: number, songsToAdd: Song[]) => {
    const db = await getDb();
    for (const s of songsToAdd) await addToPlaylist(db, playlistId, s.id);
    setContextMenu(null);
    toastSuccess(`${songsToAdd.length} lagu ditambahkan ke playlist`);
  }, []);

  const handleContextMenu = useCallback(async (e: React.MouseEvent, targetSongs: Song[]) => {
    e.preventDefault();
    try { const db = await getDb(); setPlaylists?.(await getPlaylists(db)); } catch {}
    const { x, y } = clampMenuPos(e.clientX, e.clientY);
    setContextMenu({ x, y, songs: targetSongs });
  }, []);

  const handleAddToQueue = useCallback((songsToAdd: Song[]) => {
    const store = usePlayerStore.getState() as any;
    songsToAdd.forEach(s => store.addToManualQueue(s));
    toastInfo(`${songsToAdd.length} lagu ditambahkan ke antrian`);
  }, []);

  const handlePlayNext = useCallback((songsToAdd: Song[]) => {
    const store = usePlayerStore.getState() as any;
    [...songsToAdd].reverse().forEach(s => store.playNextTrack(s));
    toastInfo(`${songsToAdd.length} lagu akan diputar berikutnya`);
  }, []);

  const handleToggleLoved = useCallback(async (song: Song) => {
    const db = await getDb();
    const newVal = await toggleLoved(db, song.id);
    setSongs((prev: Song[]) => Array.isArray(prev) ? prev.map(s => s.id === song.id ? { ...s, loved: newVal } : s) : prev);
    const { currentSong: cs, setCurrentSong: scs } = usePlayerStore.getState();
    if (cs && cs.id === song.id) scs({ ...cs, loved: newVal });
  }, [setSongs]);

const handleRowClick = useCallback((song: Song, list: Song[], rowIdx: number, e: React.MouseEvent) => {
  // Ignore checkbox click
  if ((e.target as HTMLElement).closest("input[type=checkbox]")) return;

  if (selectionMode) {
    toggleSelect(song.id, rowIdx, e);
    return;
  }

  setFocusedRowIdx(rowIdx);

  const now = Date.now();
  const last = lastClickRef.current;
  const isDoubleClick = last.id === song.id && now - last.time < 400;

  if (isDoubleClick) {
    if (singleClickTimerRef.current) {
      clearTimeout(singleClickTimerRef.current);
      singleClickTimerRef.current = null;
    }
    lastClickRef.current = { id: -1, time: 0 };

    if (doubleClickAction === "queue") {
      handleAddToQueue([song]);
    } else if (doubleClickAction === "play") {
      onPlay(song, list);
    } else if (doubleClickAction === "play_next") {
      handlePlayNext([song]);
    }
  } else {
    lastClickRef.current = { id: song.id, time: now };

    if (singleClickTimerRef.current) {
      clearTimeout(singleClickTimerRef.current);
    }
    // Tunggu cukup lama agar double-click tidak memicu play di klik pertama
    singleClickTimerRef.current = setTimeout(() => {
      singleClickTimerRef.current = null;
      onPlay(song, list);
    }, 450);
  }
}, [
  onPlay,
  handleAddToQueue,
  handlePlayNext,
  selectionMode,
  toggleSelect,
  doubleClickAction,
]);

  const sortIcon = (key: SortKey) => sortKey !== key ? "" : sortDir === "asc" ? " ↑" : " ↓";

  const thStyle = (key: SortKey): React.CSSProperties => ({
    textAlign: "left", padding: "8px 10px", fontSize: 12.5,
    color: sortKey === key ? "var(--text-primary)" : "var(--text-muted)",
    fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap", userSelect: "none",
    background: "var(--bg-base)",
    borderBottom: "1px solid var(--border)",
    position: "sticky" as const, top: 0, zIndex: 5,
  });

  if (isLoading) return (
    <div className="library-loading" role="status"><span className="library-loading-bar" /><span>Memuat pustaka…</span></div>
  );

  if (safeSongs.length === 0) return (
    <EmptyState icon={PageIcons.music(36)} title="Pustaka masih kosong">
      Pilih <strong>Pindai folder</strong> di menu kiri untuk menambahkan folder musik Anda.
    </EmptyState>
  );

  let absoluteIdx = 0;

  const renderRow = (song: Song, rowIdx: number, contextList: Song[]) => {
    const isActive = currentSongId != null && song.id === currentSongId;
    const isSelected = selected.has(song.id);
    const isFocused  = focusedRowIdx === rowIdx;
    const isNew      = isNewTrack(song.date_added, song.play_count, song.id);
    const isHovered  = hoveredRowId === song.id;
    // Show checkbox when: selection mode is active AND (row is hovered OR already selected)
    const showCheckbox = selectionMode && (isHovered || isSelected);

    return (
      <tr
        key={song.id}
        ref={isActive ? activeRowRef : isFocused ? focusedRowRef : undefined}
        onClick={e => handleRowClick(song, contextList, rowIdx, e)}
        onContextMenu={e => {
          const ctxSongs = isSelected && selected.size > 1 ? selectedSongs : [song];
          handleContextMenu(e, ctxSongs);
        }}
        onMouseEnter={() => setHoveredRowId(song.id)}
        onMouseLeave={() => setHoveredRowId(null)}
        style={{
          height: ROW_HEIGHT,
          background: isSelected
            ? "color-mix(in srgb, var(--accent) 18%, transparent)"
            : isFocused ? "color-mix(in srgb, var(--accent) 12%, transparent)"
            : isActive ? "color-mix(in srgb, var(--accent) 10%, transparent)"
            : isHovered ? "rgba(255,255,255,0.04)" : "transparent",
          cursor: selectionMode ? "default" : "pointer",
          borderBottom: "1px solid var(--border-subtle)",
          borderLeft: isActive ? "2px solid var(--accent)" : "2px solid transparent",
          outline: isFocused ? "1px solid color-mix(in srgb, var(--accent) 35%, transparent)" : "none",
          outlineOffset: "-1px",
          transition: "background 0.1s",
        }}
      >
        {/* Checkbox column — always renders for layout, but content depends on mode */}
        <td style={{ padding: "0 10px", textAlign: "center", width: 40 }}>
          {isActive && isPlaying && !isSelected ? (
            // Playing bars when active + playing and not in select mode
            !selectionMode ? <PlayingBars /> : (
              showCheckbox ? (
                <input
                  type="checkbox"
                  checked={isSelected}
                  onChange={e => toggleSelect(song.id, rowIdx, e as any)}
                  onClick={e => e.stopPropagation()}
                  style={{ accentColor: "var(--accent)", cursor: "pointer" }}
                />
              ) : <PlayingBars />
            )
          ) : showCheckbox ? (
            <input
              type="checkbox"
              checked={isSelected}
              onChange={e => toggleSelect(song.id, rowIdx, e as any)}
              onClick={e => e.stopPropagation()}
              style={{ accentColor: "var(--accent)", cursor: "pointer" }}
            />
          ) : isSelected ? (
            // Always show checkbox if selected (even not hovered) in selection mode
            <input
              type="checkbox"
              checked={true}
              onChange={e => toggleSelect(song.id, rowIdx, e as any)}
              onClick={e => e.stopPropagation()}
              style={{ accentColor: "var(--accent)", cursor: "pointer" }}
            />
          ) : (
            // Not in selection mode OR not hovered: show row number
            <span style={{ fontSize: 12, color: "var(--text-faint)" }}>
              {rowIdx + 1}
            </span>
          )}
        </td>

        {/* Cover */}
        <td style={{ padding: "6px 6px 6px 0", width: 44 }}>
          <div style={{ position: "relative" }}>
            <CoverArt id={song.id} coverArt={song.cover_art} hasCover={song.has_cover} size={34} />
            {isNew && (
              <div style={{
                position: "absolute", top: -3, right: -3,
                fontSize: 10, fontWeight: 800,
                background: "var(--success)", color: "white",
                padding: "1px 4px", borderRadius: 3,
                fontFamily: "var(--font-data)",
                lineHeight: 1.3,
              }}>Baru</div>
            )}
          </div>
        </td>

        {/* Title */}
        <td style={{ padding: "0 12px 0 0" }}>
          <div style={{
            fontWeight: 500, fontSize: 13,
            color: isActive ? "var(--accent-light)" : "var(--text-primary)",
            whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 340,
            display: "flex", alignItems: "center", gap: 6,
          }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{song.title}</span>
            {!!song.is_duplicate && (
              <span title={t.duplicateBadge} style={{
                flexShrink: 0, fontSize: 9, fontWeight: 700, letterSpacing: "0.04em",
                padding: "1px 5px", borderRadius: 4,
                background: "rgba(245,158,11,0.15)", color: "#f59e0b",
                border: "1px solid rgba(245,158,11,0.35)",
              }}>
                {t.duplicateBadge}
              </span>
            )}
          </div>
          {groupBy === "folder" && (
            <div style={{ fontSize: 10, color: "var(--text-faint)" }}>{getFolderName(song.path)}</div>
          )}
        </td>

        {/* Artist */}
        <td style={{ padding: "0 12px 0 0" }}>
          <span style={{ fontSize: 13, color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
            {song.artist}
          </span>
        </td>

        {/* Album */}
        <td style={{ padding: "0 12px 0 0" }}>
          <span style={{ fontSize: 13, color: "var(--text-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 180, display: "block" }}>
            {song.album}
          </span>
        </td>

        {visibleCols.rating && (
          <td style={{ padding: "0 12px 0 0" }} onClick={e => e.stopPropagation()}>
            <StarRating stars={song.stars ?? 0} onChange={s => onRating(song.id, s)} size={11} />
          </td>
        )}
        {visibleCols.plays && (
          <td style={{ padding: "0 12px 0 0", textAlign: "center" }}>
            <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>{song.play_count ?? 0}</span>
          </td>
        )}
        {visibleCols.format && (
          <td style={{ padding: "0 12px 0 0" }}>
            <FormatBadge song={song} />
          </td>
        )}
        {visibleCols.bpm && (
          <td style={{ padding: "0 10px 0 0", textAlign: "center" }}>
            <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
              {song.bpm ? Math.round(song.bpm) : "—"}
            </span>
          </td>
        )}
        {visibleCols.size && (
          <td style={{ padding: "0 10px 0 0", textAlign: "right" }}>
            <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
              {song.file_size ? fmtSize(song.file_size) : "—"}
            </span>
          </td>
        )}
        {visibleCols.loved && (
          <td style={{ padding: "0 8px 0 0", textAlign: "center" }} onClick={e => e.stopPropagation()}>
            <button
              onClick={() => handleToggleLoved(song)}
              title={song.loved ? "Hapus dari favorit" : "Tambah ke favorit"}
              style={{
                background: "none", border: "none", cursor: "pointer",
                fontSize: 14, lineHeight: 1, padding: 2,
                color: song.loved ? "#EC4899" : "var(--border-medium)",
                transition: "color 0.15s, transform 0.1s",
              }}
              onMouseEnter={e => { e.currentTarget.style.color = "#EC4899"; e.currentTarget.style.transform = "scale(1.2)"; }}
              onMouseLeave={e => { e.currentTarget.style.color = song.loved ? "#EC4899" : "var(--border-medium)"; e.currentTarget.style.transform = "scale(1)"; }}
            >
              {song.loved ? "❤" : "♡"}
            </button>
          </td>
        )}
        {visibleCols.duration && (
          <td style={{ padding: "0 10px 0 0", textAlign: "right" }}>
            <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>{fmt(song.duration)}</span>
          </td>
        )}
      </tr>
    );
  };

  absoluteIdx = 0;
  // +1 for checkbox col when selectionMode active (replaces number col which is always there)
  const colCount = 5 + Object.values(visibleCols).filter(Boolean).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>

      {/* Context menu */}
      {contextMenu && (
        <SongContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          songs={contextMenu.songs}
          playlists={playlists ?? []}
          onClose={() => setContextMenu(null)}
          onPlayNow={ss => { const first = ss[0]; if (first) onPlay(first, ss.length > 1 ? ss : flatList); }}
          onPlayNext={handlePlayNext}
          onAddToQueue={handleAddToQueue}
          onAddToPlaylist={(pid, ss) => handleAddToPlaylist(pid, ss)}
          onToggleLoved={song => handleToggleLoved(song)}
          onEditMetadata={song => setEditSong(song)}
          onShowInFolder={song => invoke("open_file_manager", { path: song.path })}
          onDelete={ss => setConfirmDelete(ss)}
        />
      )}

      {editSong && (
        <TagEditorModal
          song={editSong}
          onClose={() => setEditSong(null)}
          onSaved={updated => {
            setSongs((prev: Song[]) => Array.isArray(prev) ? prev.map(s => s.id === updated.id ? updated : s) : prev);
            setEditSong(null);
          }}
        />
      )}

      {/* Confirm delete modal */}
      {confirmDelete && (
        <ConfirmDeleteModal
          songs={confirmDelete}
          onConfirm={() => handleDelete(confirmDelete)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}

      {/* ── Toolbar ── */}
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <SearchField
          inputRef={searchRef}
          value={searchInput}
          onChange={v => { setSearchInput(v); debouncedSetSearch(v); }}
          onClear={() => { setSearchInput(""); setSearch(""); }}
          placeholder={`Saring ${safeSongs.length.toLocaleString()} lagu…`}
        />

        {/* Format filter */}
        {formats.length <= 6 ? (
          <div className="chip-group" role="group" aria-label="Format">
            {formats.map((f: string) => (
              <button key={f} className={`chip${filterFormat === f ? " is-on" : ""}`} aria-pressed={filterFormat === f} onClick={() => setFilterFormat(f)}>
                {f === "all" ? "Semua" : f}
              </button>
            ))}
          </div>
        ) : (
          <div ref={formatDropRef} style={{ position: "relative" }}>
            <button className={`chip${filterFormat !== "all" ? " is-on" : ""}`} onClick={() => setShowFormatDrop(v => !v)}>
              {filterFormat === "all" ? "Format" : filterFormat}
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><polyline points="6 9 12 15 18 9" /></svg>
            </button>
            {showFormatDrop && (
              <div className="menu" style={{ position: "absolute", top: "calc(100% + 6px)", left: 0, zIndex: 99, minWidth: 150 }}>
                {formats.map((f: string) => (
                  <button key={f} className="menu-item" onClick={() => { setFilterFormat(f); setShowFormatDrop(false); }} style={filterFormat === f ? { color: "var(--accent-light)" } : undefined}>
                    {f === "all" ? "Semua format" : f}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Duplicate filter */}
        {duplicateCount > 0 && (
          <div className="chip-group" role="group" aria-label={t.filterDuplicatesAll}>
            {([
              ["all", t.filterDuplicatesAll],
              ["only", t.filterDuplicatesOnly],
              ["hide", t.filterHideDuplicates],
            ] as const).map(([val, label]) => (
              <button key={val} className={`chip is-warn${filterDuplicate === val ? " is-on" : ""}`} aria-pressed={filterDuplicate === val} onClick={() => setFilterDuplicate(val)}>
                {label}{val === "only" ? ` (${duplicateCount})` : ""}
              </button>
            ))}
          </div>
        )}

        {/* View menu */}
        <div ref={viewMenuRef} style={{ position: "relative" }}>
          <button className={`chip${showViewMenu ? " is-on" : ""}`} onClick={() => setShowViewMenu(v => !v)} aria-expanded={showViewMenu}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="1" y="1" width="6" height="6" rx="1"/><rect x="9" y="1" width="6" height="6" rx="1"/><rect x="1" y="9" width="6" height="6" rx="1"/><rect x="9" y="9" width="6" height="6" rx="1"/></svg>
            Tampilan
          </button>
          {showViewMenu && (
            <div className="menu" style={{ position: "absolute", top: "calc(100% + 6px)", right: 0, zIndex: 99, minWidth: 210 }}>
              <div className="menu-label">Kelompokkan</div>
              {([["none","Tidak ada"],["artist","Artis"],["album","Album"],["folder","Folder"]] as [GroupBy,string][]).map(([val, label]) => (
                <button key={val} className="menu-item" onClick={() => setGroupBy(val)} style={{ justifyContent: "space-between", ...(groupBy === val ? { color: "var(--accent-light)" } : {}) }}>
                  {label}
                  {groupBy === val && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>}
                </button>
              ))}
              <div className="menu-sep" />
              <div className="menu-label">Kolom</div>
              {([["rating","Rating"],["plays","Diputar"],["format","Format"],["bpm","BPM"],["size","Ukuran file"],["loved","Favorit"],["duration","Durasi"]] as [string,string][]).map(([col, label]) => (
                <label key={col} className="menu-item" style={{ cursor: "pointer", color: visibleCols[col] ? "var(--text-primary)" : "var(--text-muted)" }}>
                  <input type="checkbox" checked={!!visibleCols[col]}
                    onChange={() => setVisibleCols(p => ({ ...p, [col]: !p[col] }))}
                    style={{ accentColor: "var(--accent)", cursor: "pointer" }}
                  />
                  {label}
                </label>
              ))}
            </div>
          )}
        </div>

        <span className="toolbar-spacer" />
        <span className="count-note"><strong>{filtered.length.toLocaleString()}</strong> lagu</span>

        {/* [NEW] Select mode toggle button */}
        {!selectionMode ? (
          <button className="btn is-sm" onClick={enterSelectionMode} title="Masuk mode pilih (Ctrl+A untuk pilih semua)">
            Pilih
          </button>
        ) : (
          <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
            {/* Select all */}
            <button className="btn is-sm" onClick={() => setSelected(new Set(flatList.map(s => s.id)))}>Pilih semua</button>
            <button className="btn is-sm is-primary" onClick={exitSelectionMode}>Selesai</button>
          </div>
        )}
      </div>

      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div style={{ marginBottom: 8, flexShrink: 0 }}>
          <BulkActionBar
            count={selected.size}
            playlists={playlists ?? []}
            onPlayNow={() => {
              const ss = selectedSongs;
              if (ss[0]) onPlay(ss[0], ss);
            }}
            onPlayNext={() => handlePlayNext(selectedSongs)}
            onAddToQueue={() => handleAddToQueue(selectedSongs)}
            onAddToPlaylist={pid => handleAddToPlaylist(pid, selectedSongs)}
            onDelete={() => setConfirmDelete(selectedSongs)}
            onClear={() => { setSelected(new Set()); }}
          />
        </div>
      )}

      {/* ── Table ── */}
      <div ref={tableRef} style={{ flex: 1, overflow: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              {/* Header for number/checkbox column */}
              <th style={{ ...thStyle("__none" as any), width: 40, cursor: selectionMode ? "pointer" : "default" }}
                onClick={() => {
                  if (!selectionMode) return;
                  if (selected.size === flatList.length) setSelected(new Set());
                  else setSelected(new Set(flatList.map(s => s.id)));
                }}
              >
                {selectionMode ? (
                  <input
                    type="checkbox"
                    checked={selected.size === flatList.length && flatList.length > 0}
                    onChange={() => {
                      if (selected.size === flatList.length) setSelected(new Set());
                      else setSelected(new Set(flatList.map(s => s.id)));
                    }}
                    style={{ accentColor: "var(--accent)", cursor: "pointer" }}
                  />
                ) : (
                  <span style={{ fontSize: 12.5, color: "var(--text-muted)", fontWeight: 600 }}>#</span>
                )}
              </th>
              <th style={{ ...thStyle("title" as any), width: 44, cursor: "default" }}></th>
              <th style={thStyle("title")} onClick={() => handleSort("title")}>Judul{sortIcon("title")}</th>
              <th style={thStyle("artist")} onClick={() => handleSort("artist")}>Artis{sortIcon("artist")}</th>
              <th style={thStyle("album")} onClick={() => handleSort("album")}>Album{sortIcon("album")}</th>
              {visibleCols.rating   && <th style={thStyle("stars" as any)} onClick={() => handleSort("stars" as any)}>Rating{sortIcon("stars" as any)}</th>}
              {visibleCols.plays    && <th style={thStyle("play_count")} onClick={() => handleSort("play_count")}>Diputar{sortIcon("play_count")}</th>}
              {visibleCols.format   && <th style={{ ...thStyle("bitrate" as any), width: 96 }}>Format</th>}
              {visibleCols.bpm      && <th style={{ ...thStyle("bpm"), width: 60 }} onClick={() => handleSort("bpm")}>BPM{sortIcon("bpm")}</th>}
              {visibleCols.size     && <th style={{ ...thStyle("file_size"), width: 70 }} onClick={() => handleSort("file_size")}>Ukuran{sortIcon("file_size")}</th>}
              {visibleCols.loved    && <th style={{ ...thStyle("loved" as any), width: 36, textAlign: "center" as const }}>❤</th>}
              {visibleCols.duration && <th style={{ ...thStyle("__none" as any), width: 52, textAlign: "right" as const, cursor: "default" }}>Durasi</th>}
            </tr>
          </thead>
          <tbody>
            {grouped
              ? Array.from(grouped.entries()).map(([gName, gSongs]) => (
                <React.Fragment key={`group-${gName}`}>
                  <tr>
                    <td colSpan={colCount} style={{
                      padding: "20px 10px 8px",
                      fontSize: 14, fontWeight: 700,
                      color: "var(--text-primary)",
                      borderBottom: "1px solid var(--border)",
                    }}>
                      <span>{gName}</span>
                      <span style={{ color: "var(--text-muted)", fontWeight: 400, fontSize: 12.5, marginLeft: 8 }}>
                        {gSongs.length} lagu
                      </span>
                    </td>
                  </tr>
                  {gSongs.map((song, i) => {
                    const rowIdx = absoluteIdx++;
                    return renderRow(song, rowIdx, flatList);
                  })}
                </React.Fragment>
              ))
              : (() => {
                const list = virtualRange
                  ? filtered.slice(virtualRange.startIndex, virtualRange.endIndex + 1)
                  : filtered;
                const baseIdx = virtualRange?.startIndex ?? 0;
                return (
                  <>
                    {virtualRange && virtualRange.offsetY > 0 && (
                      <tr aria-hidden style={{ height: virtualRange.offsetY }}><td colSpan={colCount} /></tr>
                    )}
                    {list.map((song: Song, i: number) => renderRow(song, baseIdx + i, filtered))}
                    {virtualRange && virtualRange.totalHeight - virtualRange.offsetY - list.length * ROW_HEIGHT > 0 && (
                      <tr aria-hidden style={{ height: virtualRange.totalHeight - virtualRange.offsetY - list.length * ROW_HEIGHT }}>
                        <td colSpan={colCount} />
                      </tr>
                    )}
                  </>
                );
              })()}
          </tbody>
        </table>
      </div>

      {/* Selection mode hint */}
      {selectionMode && selected.size === 0 && (
        <div style={{
          position: "absolute", bottom: 16, left: "50%", transform: "translateX(-50%)",
          background: "var(--bg-overlay)", border: "1px solid var(--border-medium)",
          borderRadius: "var(--radius-lg)", padding: "8px 16px",
          fontSize: 12, color: "var(--text-muted)",
          pointerEvents: "none", zIndex: 10,
          boxShadow: "var(--shadow-md)",
        }}>
          Klik lagu untuk memilih · Shift+klik untuk range · Ctrl+A untuk semua
        </div>
      )}
    </div>
  );
}

// ── Helpers ────────────────────────────────────────────────────────────────────

/** Format sebagai teks tenang: "FLAC 24/96". Hi-res diberi warna aksen. */
function FormatBadge({ song }: { song: Song }) {
  const q = getQualityFromSong(song);
  const codec = (song.format ?? "").toUpperCase() || "—";
  const bits = song.bits_per_sample;
  const khz = song.sample_rate ? song.sample_rate / 1000 : null;
  const detail = bits && khz ? `${bits}/${Number.isInteger(khz) ? khz : khz.toFixed(1)}` : null;
  const hiRes = q?.tier === "lossless" && ((bits ?? 0) > 16 || (song.sample_rate ?? 0) > 48000);
  return (
    <span className="lib-format" title={q?.shortLabel ?? codec}>
      <span className={hiRes ? "is-hires" : undefined}>{codec}</span>
      {detail && <span className="lib-format-detail">{detail}</span>}
    </span>
  );
}

const PlayingBars = React.memo(function PlayingBars() {
  return (
    <div className="playing-bars" aria-hidden="true">
      <span /><span /><span />
    </div>
  );
});

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 ** 3)).toFixed(2)} GB`;
}