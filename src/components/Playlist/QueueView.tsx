/**
 * QueueView.tsx — v14 (Queue Jump Fix)
 *
 * PERUBAHAN vs v13:
 *   [FIX] Klik lagu di queue → langsung play lagu itu, queue di-reset dari posisi itu
 *         (bukan hanya highlight/jump scroll)
 *   [REMOVE] Hapus checkbox/select dari queue — tidak relevan di queue view
 */

import { useState, useRef, useCallback, useEffect } from "react";
import { scrollIntoContainer } from "../../lib/scrollIntoContainer";
import React from "react";
import { usePlayerStore, useLibraryStore } from "../../store";
import type { QueueItem } from "../../store";
import type { Song } from "../../lib/db";
import { getDb, createPlaylist, addToPlaylist, getPlaylists } from "../../lib/db";
import CoverArt from "../CoverArt";
import { toastSuccess, toastInfo, toastError } from "../Notification/ToastSystem";

const fmt = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

interface Props {
  onPlay: (song: Song) => void;
  onPlayFromQueue?: (songs: Song[], startIndex: number, contextName: string) => void;
}

export default function QueueView({ onPlay, onPlayFromQueue }: Props) {
  const {
    currentSong, shuffleMode,
    unifiedQueue, reorderUnified, removeFromUnified,
    clearManualQueue, playContext, contextIndex, contextName,
    undoQueueAction, shuffleQueueOnly, isQueueShuffled,
    _queueHistory, addToManualQueue,
    setPlayContext,
  } = usePlayerStore() as any;

  const { setPlaylists } = useLibraryStore();

  const safeQueue: QueueItem[] = Array.isArray(unifiedQueue) ? unifiedQueue : [];
  const safeContext: Song[]    = Array.isArray(playContext) ? playContext : [];
  const safeCtxIdx: number     = typeof contextIndex === "number" ? contextIndex : 0;

  const [searchQuery, setSearchQuery]       = useState("");
  const [highlightedUid, setHighlightedUid] = useState<string | null>(null);
  const rowRefsMap = useRef<Map<string, HTMLDivElement>>(new Map());

  const searchResults = searchQuery.trim()
    ? safeQueue.filter((item: QueueItem) => {
        const q = searchQuery.toLowerCase();
        return (
          item.song.title?.toLowerCase().includes(q) ||
          item.song.artist?.toLowerCase().includes(q) ||
          item.song.album?.toLowerCase().includes(q)
        );
      })
    : [];

  // [FIX] Klik lagu di queue → langsung play dari posisi itu
  // Jika lagu ada di playContext (bukan manual queue), set context baru dari sana
  // Jika manual queue, langsung play dan hapus dari queue
  const handleQueueItemPlay = useCallback((item: QueueItem, queueIndex: number) => {
    if (item.fromManual) {
      // Manual queue: langsung play, hapus dari queue
      onPlay(item.song);
      removeFromUnified?.(item.uid);
    } else {
      // Context song: cari posisi di playContext lalu set context dari sana
      const songIndexInContext = safeContext.findIndex(s => s.id === item.song.id);
      if (songIndexInContext >= 0) {
        // Set context mulai dari lagu yang diklik → queue otomatis di-reset dari posisi itu
        if (onPlayFromQueue) {
          onPlayFromQueue(safeContext, songIndexInContext, contextName || "Antrian");
        } else {
          // Fallback: langsung play via setPlayContext + onPlay
          setPlayContext(safeContext, songIndexInContext, contextName || "Antrian");
          onPlay(item.song);
        }
      } else {
        // Tidak ditemukan di context, play langsung
        onPlay(item.song);
      }
    }
  }, [safeContext, contextName, onPlay, removeFromUnified, onPlayFromQueue, setPlayContext]);

  const handleJumpToSong = useCallback((uid: string) => {
    setHighlightedUid(uid);
    setSearchQuery("");
    setTimeout(() => {
      const el = rowRefsMap.current.get(uid);
      if (el) {
        scrollIntoContainer(el as HTMLElement);
        setTimeout(() => setHighlightedUid(null), 2000);
      }
    }, 50);
  }, []);

  const manualSongIds = new Set(
    safeQueue.filter((x: QueueItem) => x.fromManual).map((x: QueueItem) => x.song.id)
  );
  const contextSongsAfterCurrent = safeContext.slice(safeCtxIdx + 1);
  const addableFromContext = contextSongsAfterCurrent.filter(s => !manualSongIds.has(s.id));
  const canAddContextToQueue = !!contextName && addableFromContext.length > 0;

  const handleAddContextToQueue = useCallback(() => {
    addableFromContext.forEach((song: Song) => addToManualQueue(song));
    toastSuccess(`${addableFromContext.length} lagu dari "${contextName}" ditambahkan ke antrian`);
  }, [addableFromContext, addToManualQueue, contextName]);

  const [showSaveDialog, setShowSaveDialog] = useState(false);
  const [saveName, setSaveName]             = useState("");
  const [isSaving, setIsSaving]             = useState(false);
  const saveInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (showSaveDialog) {
      const defaultName = contextName
        ? `${contextName} — ${new Date().toLocaleDateString("id-ID", { day: "numeric", month: "short" })}`
        : `Antrian ${new Date().toLocaleDateString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
      setSaveName(defaultName);
      setTimeout(() => saveInputRef.current?.select(), 50);
    }
  }, [showSaveDialog, contextName]);

  const handleSaveAsPlaylist = useCallback(async () => {
    if (!saveName.trim() || safeQueue.length === 0) return;
    setIsSaving(true);
    try {
      const db = await getDb();
      const playlistId = await createPlaylist(db, saveName.trim());
      for (const item of safeQueue) await addToPlaylist(db, playlistId, item.song.id);
      const updated = await getPlaylists(db);
      setPlaylists(updated);
      toastSuccess(`Playlist "${saveName.trim()}" disimpan (${safeQueue.length} lagu)`);
      setShowSaveDialog(false);
      setSaveName("");
    } catch { toastError("Playlist gagal disimpan. Coba lagi."); } finally { setIsSaving(false); }
  }, [saveName, safeQueue, setPlaylists]);

  // Drag & drop
  const [dragIdx, setDragIdx]         = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [ghostPos, setGhostPos]       = useState<{ x: number; y: number } | null>(null);
  const dragItemRef = useRef<number | null>(null);
  const rowRefs     = useRef<(HTMLDivElement | null)[]>([]);

  const totalMin    = Math.round(safeQueue.reduce((a: number, x: QueueItem) => a + (x.song.duration || 0), 0) / 60);
  const manualCount = safeQueue.filter((x: QueueItem) => x.fromManual).length;
  const undoCount   = Array.isArray(_queueHistory) ? _queueHistory.length : 0;
  const lastUndoDesc = undoCount > 0 ? (_queueHistory[0]?.description ?? "tindakan terakhir") : "";

  const handleDragHandlePointerDown = useCallback((e: React.PointerEvent, idx: number) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragItemRef.current = idx;
    setDragIdx(idx);
    setGhostPos({ x: e.clientX, y: e.clientY });
    e.preventDefault();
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

  const handlePointerUp = useCallback(() => {
    const fromIdx = dragItemRef.current;
    if (fromIdx !== null && dragOverIdx !== null && fromIdx !== dragOverIdx) {
      reorderUnified?.(fromIdx, dragOverIdx);
    }
    dragItemRef.current = null;
    setDragIdx(null); setDragOverIdx(null); setGhostPos(null);
  }, [dragOverIdx, reorderUnified]);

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

  const ghostItem = dragIdx !== null ? safeQueue[dragIdx] : null;

  return (
    <div className="q-view">

      {/* Ghost drag preview */}
      {ghostPos && ghostItem && (
        <div style={{
          position: "fixed", left: ghostPos.x - 16, top: ghostPos.y - 18,
          pointerEvents: "none", zIndex: 9999,
          background: "var(--bg-overlay)",
          border: `1px solid ${ghostItem.fromManual ? "rgba(236,72,153,0.5)" : "color-mix(in srgb, var(--accent) 50%, transparent)"}`,
          borderRadius: "var(--radius-md, 8px)", padding: "5px 12px",
          fontSize: 12, color: ghostItem.fromManual ? "#f9a8d4" : "var(--accent-light)",
          boxShadow: "0 8px 32px rgba(0,0,0,0.7)",
          maxWidth: 240, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
          opacity: 0.95,
        }}>
          ⠿ {ghostItem.song.title}
        </div>
      )}

      {/* ── Kepala: ringkasan + tombol ikon ── */}
      <div className="q-head">
        <div className="q-summary">
          <span>
            {safeQueue.length > 0
              ? <><strong>{safeQueue.length}</strong> lagu berikutnya{totalMin > 0 && ` · ±${totalMin} menit`}</>
              : "Belum ada lagu berikutnya"}
          </span>
          {shuffleMode !== "off" && <span className="q-chip">Acak</span>}
        </div>
        <div className="q-tools">
          <button className="q-tool" disabled={undoCount === 0}
            title={undoCount > 0 ? `Urungkan: ${lastUndoDesc}` : "Tidak ada yang bisa diurungkan"}
            aria-label="Urungkan perubahan antrian"
            onClick={() => { const ok = undoQueueAction?.(); if (ok) toastInfo(`Diurungkan: ${lastUndoDesc}`); }}>
            <UndoIcon />
          </button>
          {manualCount > 1 && (
            <button className={`q-tool${isQueueShuffled ? " is-on" : ""}`}
              title={isQueueShuffled ? "Sudah diacak — urungkan untuk mengembalikan urutan" : "Acak lagu yang kamu tambahkan"}
              aria-label="Acak lagu yang kamu tambahkan"
              onClick={() => { shuffleQueueOnly?.(); toastInfo("Lagu yang kamu tambahkan diacak"); }}>
              <ShuffleIcon />
            </button>
          )}
          <button className="q-tool" disabled={safeQueue.length === 0}
            title="Simpan antrian sebagai playlist" aria-label="Simpan antrian sebagai playlist"
            onClick={() => setShowSaveDialog(true)}>
            <SaveIcon />
          </button>
          {manualCount > 0 && (
            <button className="q-tool is-danger" title="Kosongkan lagu yang kamu tambahkan" aria-label="Kosongkan lagu yang kamu tambahkan"
              onClick={() => clearManualQueue?.()}>
              <ClearIcon />
            </button>
          )}
        </div>
      </div>

      {/* Asal lagu yang sedang diputar */}
      {contextName && (
        <div className="q-context">
          <span className="q-context-text">
            Diputar dari <strong>{contextName}</strong> · {safeContext.length} lagu
          </span>
          {canAddContextToQueue && (
            <button className="q-link" onClick={handleAddContextToQueue}
              title={`Tambahkan ${addableFromContext.length} lagu tersisa ke antrian manual`}>
              +{addableFromContext.length} ke antrian
            </button>
          )}
        </div>
      )}

      {/* Saring — hanya untuk antrian panjang */}
      {safeQueue.length > 8 && (
        <div className="q-search">
          <SearchIcon />
          <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
            placeholder={`Saring ${safeQueue.length} lagu…`} aria-label="Saring antrian" />
          {searchQuery && <button onClick={() => setSearchQuery("")} aria-label="Hapus">✕</button>}
          {searchQuery.trim() && (
            <div className="q-search-results">
              {searchResults.length > 0 ? searchResults.map((item: QueueItem) => {
                const idx = safeQueue.findIndex((x: QueueItem) => x.uid === item.uid);
                return (
                  <button key={item.uid} className="q-search-row" onClick={() => handleJumpToSong(item.uid)}>
                    <span className="q-num">{idx + 1}</span>
                    <CoverArt id={item.song.id} coverArt={item.song.cover_art} hasCover={item.song.has_cover} size={28} />
                    <span className="q-text">
                      <span className="q-title">{item.song.title}</span>
                      <span className="q-sub">{item.song.artist}</span>
                    </span>
                  </button>
                );
              }) : <p className="q-search-empty">Tidak ada lagu yang cocok.</p>}
            </div>
          )}
        </div>
      )}

      {/* ── Save Playlist Dialog ── */}
      {showSaveDialog && (
        <div className="modal-backdrop" style={{ zIndex: 300 }} onClick={() => !isSaving && setShowSaveDialog(false)}>
          <div className="modal" role="dialog" aria-modal="true" style={{ width: "min(420px, 100%)" }} onClick={e => e.stopPropagation()}>
            <div className="modal-head">
              <div style={{ flex: 1 }}>
                <div className="modal-title">Simpan antrian sebagai playlist</div>
                <div className="modal-sub">{safeQueue.length} lagu disimpan sesuai urutan sekarang.</div>
              </div>
            </div>
            <div className="modal-body">
              <input
                ref={saveInputRef} value={saveName} className="input" style={{ width: "100%" }}
                onChange={e => setSaveName(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") handleSaveAsPlaylist(); if (e.key === "Escape") setShowSaveDialog(false); }}
                placeholder="Nama playlist"
                aria-label="Nama playlist"
              />
            </div>
            <div className="modal-foot">
              <button className="btn is-ghost" onClick={() => setShowSaveDialog(false)} disabled={isSaving}>Batal</button>
              <button className="btn is-primary" onClick={handleSaveAsPlaylist} disabled={isSaving || !saveName.trim()}>
                {isSaving ? "Menyimpan…" : "Simpan playlist"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Daftar ── */}
      <div className="q-list">
        {currentSong && (
          <>
            <div className="q-label">Sedang diputar</div>
            <QueueRow song={currentSong} index={0} isActive isNowPlaying
              onPlay={onPlay} onRemove={null} isDragging={false} isDragOver={false} isHighlighted={false}
              onDragHandlePointerDown={null} />
          </>
        )}

        {safeQueue.length > 0 ? (
          <div title="Klik untuk memutar · seret pegangan untuk mengubah urutan">
            {safeQueue.map((item: QueueItem, i: number) => {
              const prev = safeQueue[i - 1];
              const label = i === 0 || prev.fromManual !== item.fromManual
                ? (item.fromManual ? "Kamu tambahkan" : contextName ? `Berikutnya dari ${contextName}` : "Berikutnya")
                : null;
              return (
                <React.Fragment key={item.uid}>
                  {label && <div className="q-label">{label}</div>}
                  <div
                    ref={el => {
                      rowRefs.current[i] = el;
                      if (el) rowRefsMap.current.set(item.uid, el);
                      else rowRefsMap.current.delete(item.uid);
                    }}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    className={`q-slot${dragIdx === i ? " is-dragging" : ""}${dragOverIdx === i && dragIdx !== i ? " is-drop" : ""}`}
                    style={{ touchAction: dragItemRef.current !== null ? "none" : "auto" }}
                  >
                    <QueueRow
                      song={item.song} index={i + 1}
                      isManual={item.fromManual}
                      isDragging={dragIdx === i}
                      isDragOver={dragOverIdx === i && dragIdx !== i}
                      isHighlighted={highlightedUid === item.uid}
                      onPlay={() => handleQueueItemPlay(item, i)}
                      onRemove={() => removeFromUnified?.(item.uid)}
                      onDragHandlePointerDown={(e) => handleDragHandlePointerDown(e, i)}
                    />
                  </div>
                </React.Fragment>
              );
            })}
            <div
              ref={el => { rowRefs.current[safeQueue.length] = el; }}
              className={`q-slot-end${dragOverIdx === safeQueue.length ? " is-drop" : ""}`}
            />
          </div>
        ) : (
          <div className="q-empty">
            <strong>Antrian kosong</strong>
            <span>Klik kanan lagu mana pun lalu pilih <em>Tambah ke antrian</em> atau <em>Putar berikutnya</em>.</span>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Sub-components ─────────────────────────────────────────────────────────────

function QueueRow({ song, index, isActive, isNowPlaying, isManual, isDragging, isHighlighted, onPlay, onRemove, onDragHandlePointerDown }: {
  song: Song; index: number;
  isActive?: boolean; isNowPlaying?: boolean; isManual?: boolean;
  isDragging?: boolean; isDragOver?: boolean; isHighlighted?: boolean;
  onPlay: (s: Song) => void;
  onRemove: (() => void) | null;
  onDragHandlePointerDown: ((e: React.PointerEvent) => void) | null;
}) {
  const cls = ["q-row", isActive && "is-active", isNowPlaying && "is-now", isManual && "is-manual",
    isDragging && "is-dragging", isHighlighted && "is-highlighted"].filter(Boolean).join(" ");
  return (
    <div className={cls} onClick={() => !isNowPlaying && onPlay(song)}>
      {!isNowPlaying && onDragHandlePointerDown ? (
        <span className="q-handle" title="Seret untuk mengubah urutan"
          onPointerDown={e => { e.stopPropagation(); onDragHandlePointerDown(e); }}
          onClick={e => e.stopPropagation()}>
          <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor"><circle cx="3" cy="3" r="1.2"/><circle cx="7" cy="3" r="1.2"/><circle cx="3" cy="7" r="1.2"/><circle cx="7" cy="7" r="1.2"/><circle cx="3" cy="11" r="1.2"/><circle cx="7" cy="11" r="1.2"/></svg>
        </span>
      ) : <span className="q-handle is-blank" />}
      <span className="q-num">{isActive ? <span className="q-eq" aria-label="Sedang diputar"><i /><i /><i /></span> : index}</span>
      <CoverArt id={song.id} coverArt={song.cover_art} hasCover={song.has_cover} size={34} />
      <span className="q-text">
        <span className="q-title">{song.title}</span>
        <span className="q-sub">{song.artist}</span>
      </span>
      <span className="q-dur">{fmt(song.duration)}</span>
      {onRemove && !isNowPlaying && (
        <button className="q-remove" onClick={e => { e.stopPropagation(); onRemove(); }}
          title="Hapus dari antrian" aria-label="Hapus dari antrian">
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
        </button>
      )}
    </div>
  );
}

function ClearIcon() {
  return <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M2 4h12M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4"/></svg>;
}

// Tiny SVG icons
function UndoIcon() {
  return <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7L1 5l2-2"/><path d="M1 5h9a5 5 0 010 10H6"/></svg>;
}
function ShuffleIcon() {
  return <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 3 15 7 11 7"/><line x1="1" y1="13" x2="15" y2="3"/><polyline points="15 13 15 9 11 9"/><line x1="1" y1="3" x2="6" y2="8"/><line x1="9" y1="11" x2="15" y2="13"/></svg>;
}
function SaveIcon() {
  return <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M13 2H3a1 1 0 00-1 1v10a1 1 0 001 1h10a1 1 0 001-1V5l-3-3z"/><polyline points="13 5 10 5 10 2"/><path d="M4 14V9h8v5"/><path d="M6 9V7h4v2"/></svg>;
}
function SearchIcon() {
  return <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="7" cy="7" r="5"/><line x1="10.5" y1="10.5" x2="14" y2="14"/></svg>;
}