/**
 * SongContextMenu.tsx — Shared context menu for songs
 * Used in LibraryView, AlbumView, ArtistView, FolderView, Dashboard
 */

import React, { useEffect, useRef } from "react";
import type { Song } from "../lib/db";
import { useLang } from "../lib/i18n";

export interface Playlist {
  id: number;
  name: string;
  count: number;
  created_at: string;
}

interface Props {
  x: number;
  y: number;
  songs: Song[];           // selected songs (1 or many)
  playlists: Playlist[];
  onClose: () => void;
  onPlayNow: (songs: Song[]) => void;
  onPlayNext: (songs: Song[]) => void;
  onAddToQueue: (songs: Song[]) => void;
  onAddToPlaylist: (playlistId: number, songs: Song[]) => void;
  onToggleLoved?: (song: Song) => void;   // only shown for single song
  onEditMetadata?: (song: Song) => void;  // only shown for single song
  onShowInFolder?: (song: Song) => void;  // only shown for single song
  onDelete: (songs: Song[]) => void;
}

function clamp(x: number, y: number, w = 230, h = 380) {
  return {
    x: Math.min(x, window.innerWidth  - w - 8),
    y: Math.min(y, window.innerHeight - h - 8),
  };
}

export default function SongContextMenu({
  x, y, songs, playlists,
  onClose, onPlayNow, onPlayNext, onAddToQueue,
  onAddToPlaylist, onToggleLoved, onEditMetadata, onShowInFolder, onDelete,
}: Props) {
  const { t } = useLang();
  const ref = useRef<HTMLDivElement>(null);
  const [showPlaylistSub, setShowPlaylistSub] = React.useState(false);
  const pos = clamp(x, y);
  const single = songs.length === 1 ? songs[0] : null;

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const keyHandler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("mousedown", handler);
    document.addEventListener("keydown", keyHandler);
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("keydown", keyHandler);
    };
  }, [onClose]);

  return (
    <div ref={ref} className="menu" role="menu" style={{ position: "fixed", left: pos.x, top: pos.y, zIndex: 9000, minWidth: 232 }}>
      <div className="menu-head">
        {single ? (
          <>
            <div className="menu-head-title">{single.title}</div>
            <div className="menu-head-sub">{single.artist}</div>
          </>
        ) : (
          <div className="menu-head-title">{t.tracksSelected(songs.length)}</div>
        )}
      </div>

      <Item icon={<PlayIcon />}  label={t.playNow}    onClick={() => { onPlayNow(songs);   onClose(); }} />
      <Item icon={<NextIcon />}  label={t.playNext}  onClick={() => { onPlayNext(songs);  onClose(); }} />
      <Item icon={<QueueIcon />} label={t.addToQueue} onClick={() => { onAddToQueue(songs); onClose(); }} />

      <div style={{ position: "relative" }}>
        <Item
          icon={<PlaylistIcon />}
          label={t.addToPlaylistMenu}
          trailing={<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><polyline points="9 18 15 12 9 6" /></svg>}
          onClick={e => { e.stopPropagation(); setShowPlaylistSub(v => !v); }}
        />
        {showPlaylistSub && (
          <div className="menu" style={{
            position: "absolute", top: -6, zIndex: 1, minWidth: 190, maxHeight: 280, overflowY: "auto",
            ...(pos.x + 232 + 200 > window.innerWidth ? { right: "calc(100% + 6px)" } : { left: "calc(100% + 6px)" }),
          }}>
            {playlists.length === 0 ? (
              <p className="menu-empty">Belum ada playlist</p>
            ) : (
              playlists.map(pl => (
                <Item key={pl.id} label={pl.name} onClick={() => { onAddToPlaylist(pl.id, songs); onClose(); }} />
              ))
            )}
          </div>
        )}
      </div>

      {single && (onShowInFolder || onEditMetadata || onToggleLoved) && (
        <>
          <div className="menu-sep" />
          {onShowInFolder && (
            <Item icon={<FolderIcon />} label={t.showInFolder} onClick={() => { onShowInFolder(single); onClose(); }} />
          )}
          {onEditMetadata && (
            <Item icon={<EditIcon />} label={t.editMetadata} onClick={() => { onEditMetadata(single); onClose(); }} />
          )}
          {onToggleLoved && (
            <Item
              icon={<HeartIcon filled={!!single.loved} />}
              label={single.loved ? t.removeFavorite : t.addFavorite}
              onClick={() => { onToggleLoved(single); onClose(); }}
            />
          )}
        </>
      )}

      <div className="menu-sep" />
      <Item
        icon={<TrashIcon />}
        label={`${t.deleteFromLibrary}${songs.length > 1 ? ` (${songs.length})` : ""}`}
        danger
        onClick={() => { onDelete(songs); onClose(); }}
      />
    </div>
  );
}

// ── Confirm Delete Modal ──────────────────────────────────────────────────────

interface ConfirmDeleteProps {
  songs: Song[];
  onConfirm: () => void;
  onCancel: () => void;
  /** "library" (default) = hapus dari library permanen. "playlist" = hapus dari playlist saja. */
  variant?: "library" | "playlist";
}

export function ConfirmDeleteModal({ songs, onConfirm, onCancel, variant = "library" }: ConfirmDeleteProps) {
  const [step, setStep] = React.useState(1);

  const isPlaylist = variant === "playlist";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div className="modal-backdrop" style={{ zIndex: 9100 }} onClick={onCancel}>
      <div className="modal" role="alertdialog" aria-modal="true" style={{ width: "min(420px, 100%)" }} onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <div style={{ flex: 1 }}>
            <div className="modal-title">
              {step === 1
                ? (isPlaylist ? "Hapus dari playlist?" : "Hapus dari pustaka?")
                : "Yakin hapus permanen?"}
            </div>
          </div>
        </div>
        <div className="modal-body" style={{ fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.6 }}>
          {step === 1 ? (
            <>
              <p><strong style={{ color: "var(--text-primary)" }}>{songs.length} lagu</strong>{" "}
                {isPlaylist ? "akan dihapus dari playlist ini." : "akan dihapus dari pustaka."}</p>
              <p style={{ marginTop: 6, fontSize: 13, color: "var(--text-muted)" }}>
                {isPlaylist
                  ? "Lagu tetap ada di pustaka."
                  : "File audio di disk tidak ikut terhapus."}
              </p>
            </>
          ) : (
            <p><strong style={{ color: "#f87171" }}>{songs.length} lagu</strong> akan dihapus dari pustaka. Tindakan ini tidak bisa diurungkan.</p>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn is-ghost" onClick={onCancel}>Batal</button>
          {step === 1 ? (
            <button className="btn is-danger" onClick={() => (isPlaylist ? onConfirm() : setStep(2))}>
              {isPlaylist ? "Hapus dari playlist" : "Lanjutkan"}
            </button>
          ) : (
            <button className="btn" style={{ background: "var(--danger)", borderColor: "transparent", color: "#fff" }} onClick={onConfirm} autoFocus>
              Hapus {songs.length} lagu
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Bulk Action Bar ───────────────────────────────────────────────────────────

interface BulkActionBarProps {
  count: number;
  playlists: Playlist[];
  onPlayNow: () => void;
  onPlayNext: () => void;
  onAddToQueue: () => void;
  onAddToPlaylist: (playlistId: number) => void;
  onDelete: () => void;
  onClear: () => void;
}

export function BulkActionBar({
  count, playlists,
  onPlayNow, onPlayNext, onAddToQueue, onAddToPlaylist, onDelete, onClear,
}: BulkActionBarProps) {
  const [showPlaylists, setShowPlaylists] = React.useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showPlaylists) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setShowPlaylists(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [showPlaylists]);

  return (
    <div ref={ref} style={{
      display: "flex", alignItems: "center", gap: 6,
      padding: "6px 8px 6px 14px",
      background: "var(--bg-overlay)",
      border: "1px solid var(--border-medium)",
      borderRadius: 10,
      flexWrap: "wrap",
    }}>
      <span style={{ fontSize: 13, color: "var(--text-primary)", fontWeight: 600, marginRight: 6 }}>
        {count} dipilih
      </span>

      <BulkBtn label="Putar"        onClick={onPlayNow} />
      <BulkBtn label="Putar berikutnya" onClick={onPlayNext} />
      <BulkBtn label="Tambah ke antrian" onClick={onAddToQueue} />

      {/* Playlist dropdown */}
      <div style={{ position: "relative" }}>
        <BulkBtn label="Tambah ke playlist" onClick={() => setShowPlaylists(v => !v)} />
        {showPlaylists && (
          <div style={{
            position: "absolute", top: "calc(100% + 4px)", left: 0,
            background: "var(--bg-overlay)", border: "1px solid var(--border-medium)",
            borderRadius: "var(--radius-lg, 12px)", padding: 5, zIndex: 200,
            minWidth: 160, boxShadow: "0 8px 24px rgba(0,0,0,0.6)",
          }}>
            {playlists.length === 0 ? (
              <p style={{ fontSize: 11, color: "var(--text-faint)", padding: "6px 12px" }}>Belum ada playlist</p>
            ) : (
              playlists.map(pl => (
                <button key={pl.id} onClick={() => { onAddToPlaylist(pl.id); setShowPlaylists(false); }} style={{
                  display: "block", width: "100%", padding: "6px 12px",
                  background: "transparent", border: "none",
                  color: "var(--text-secondary)", fontSize: 12,
                  cursor: "pointer", fontFamily: "inherit", textAlign: "left",
                  borderRadius: "var(--radius-sm, 6px)",
                }}
                  onMouseEnter={e => (e.currentTarget.style.background = "color-mix(in srgb, var(--accent) 10%, transparent)")}
                  onMouseLeave={e => (e.currentTarget.style.background = "transparent")}
                >
                  {pl.name}
                </button>
              ))
            )}
          </div>
        )}
      </div>

      <BulkBtn label="Hapus" danger onClick={onDelete} />

      <button onClick={onClear} style={{
        marginLeft: "auto", background: "none", border: "none",
        cursor: "pointer", color: "var(--text-faint)", fontSize: 14, padding: "2px 4px",
      }}
        onMouseEnter={e => e.currentTarget.style.color = "var(--text-primary)"}
        onMouseLeave={e => e.currentTarget.style.color = "var(--text-faint)"}
        title="Batalkan pilihan"
      >✕</button>
    </div>
  );
}

function BulkBtn({ label, onClick, danger = false }: { label: string; onClick: () => void; danger?: boolean }) {
  return <button className={`btn is-sm ${danger ? "is-danger" : "is-ghost"}`} onClick={onClick}>{label}</button>;
}

// ── Helper: shared item component ─────────────────────────────────────────────
function Item({ icon, label, onClick, danger = false, trailing }: {
  icon?: React.ReactNode; label: string;
  onClick: (e: React.MouseEvent) => void; danger?: boolean; trailing?: React.ReactNode;
}) {
  return (
    <button role="menuitem" className={`menu-item ${danger ? "is-danger" : ""}`} onClick={onClick}>
      <span className="menu-icon">{icon}</span>
      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
      {trailing}
    </button>
  );
}

// ── Icons ─────────────────────────────────────────────────────────────────────
const PlayIcon     = () => <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><polygon points="3 2 13 8 3 14"/></svg>;
const NextIcon     = () => <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><polygon points="2 3 10 8 2 13"/><line x1="13" y1="3" x2="13" y2="13"/></svg>;
const QueueIcon    = () => <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M1 4h14M1 8h9M1 12h11"/></svg>;
const PlaylistIcon = () => <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M1 4h14M1 8h8M1 12h8"/><polygon points="11 10 15 12 11 14"/></svg>;
const FolderIcon   = () => <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M1 4a1 1 0 011-1h3l2 2h7a1 1 0 011 1v6a1 1 0 01-1 1H2a1 1 0 01-1-1V4z"/></svg>;
const EditIcon     = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/></svg>;
const HeartIcon    = ({ filled }: { filled: boolean }) => <svg width="14" height="14" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M20.8 4.6a5.5 5.5 0 00-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 00-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 000-7.8z"/></svg>;
const TrashIcon    = () => <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><polyline points="2 4 14 4"/><path d="M5 4V2h6v2M6 7v5M10 7v5"/><path d="M3 4l1 10h8l1-10"/></svg>;