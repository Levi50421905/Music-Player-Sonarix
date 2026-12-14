/**
 * TrackInfoModal.tsx — v2 (Design Fix)
 *
 * PERUBAHAN vs v1:
 *   [FIX] Semua hardcode hex (#0d0d1f, #1a1a2e, #2a2a3e, #9ca3af, #6b7280, #4b5563, #e2e8f0, #F59E0B) → CSS variable
 */

import React from "react";
import CoverArt from "../CoverArt";
import type { Song } from "../../lib/db";
import { effectiveBitrateKbps } from "../../lib/audioQuality";

interface Props {
  song: Song;
  onClose: () => void;
}

export default function TrackInfoModal({ song, onClose }: Props) {
  const fields: { label: string; value: string | number | null | undefined; mono?: boolean }[] = [
    { label: "Title",      value: song.title },
    { label: "Artist",     value: song.artist },
    { label: "Album",      value: song.album },
    { label: "Genre",      value: song.genre },
    { label: "Year",       value: song.year },
    { label: "Duration",   value: formatDuration(song.duration), mono: true },
    { label: "Format",     value: song.format, mono: true },
    { label: "Bitrate",    value: effectiveBitrateKbps(song) ? `${effectiveBitrateKbps(song)} kbps` : "—", mono: true },
    { label: "BPM",        value: song.bpm ? Math.round(song.bpm) : "—", mono: true },
    { label: "Play Count", value: song.play_count ?? 0, mono: true },
    { label: "Rating",     value: song.stars ? "★".repeat(song.stars) + "☆".repeat(5 - song.stars) : "Not rated" },
    { label: "Added",      value: song.date_added ? new Date(song.date_added).toLocaleDateString() : "—" },
  ];

  return (
    <div className="modal-backdrop" style={{ zIndex: 300 }} onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={song.title} style={{ width: "min(500px, 100%)" }} onClick={e => e.stopPropagation()}>
        <div className="modal-head" style={{ alignItems: "flex-start", gap: 16 }}>
          <CoverArt id={song.id} coverArt={song.cover_art} hasCover={song.has_cover} size={76} style={{ borderRadius: 6 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="modal-title" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{song.title}</div>
            <div style={{ fontSize: 14, color: "var(--text-secondary)", marginTop: 3 }}>{song.artist}</div>
            <div className="modal-sub">{song.album}</div>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </div>
        <div className="modal-body">
          <dl className="np-facts" style={{ fontSize: 13.5, rowGap: 9 }}>
            {fields.map(({ label, value }) => (
              <React.Fragment key={label}>
                <dt>{label}</dt>
                <dd style={{ color: label === "Rating" ? "var(--warning)" : undefined }}>{value ?? "—"}</dd>
              </React.Fragment>
            ))}
          </dl>
          <div className="np-section-title">File</div>
          <p className="np-path">{song.path}</p>
        </div>
      </div>
    </div>
  );
}

function formatDuration(sec: number): string {
  if (!sec || !isFinite(sec)) return "—";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}
