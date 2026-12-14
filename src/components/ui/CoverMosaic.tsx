/**
 * CoverMosaic — sampul untuk kepala halaman detail berisi banyak lagu
 * (folder, playlist). Mengambil satu lagu bersampul per album:
 *   ≥4 album  → mozaik 2×2
 *   1–3 album → satu sampul besar
 *   tidak ada → ikon cadangan
 */
import { useMemo, type ReactNode } from "react";
import type { Song } from "../../lib/db";
import CoverArt from "../CoverArt";

export function pickCovers(songs: Song[], max = 4): Song[] {
  const seen = new Set<string>();
  const out: Song[] = [];
  for (const s of songs) {
    if (!(s.has_cover || s.cover_art)) continue;
    const key = `${s.album ?? ""}__${s.artist ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length === max) break;
  }
  return out;
}

export default function CoverMosaic({ songs, size = 168, fallback }: { songs: Song[]; size?: number; fallback: ReactNode }) {
  const covers = useMemo(() => pickCovers(songs), [songs]);
  if (covers.length === 0) {
    return <div className="detail-art is-icon" style={{ width: size, height: size }}>{fallback}</div>;
  }
  if (covers.length < 4) {
    const c = covers[0];
    return (
      <div className="detail-art">
        <CoverArt id={c.id} coverArt={c.cover_art} hasCover={c.has_cover} size={size} style={{ borderRadius: 0 }} />
      </div>
    );
  }
  const half = size / 2;
  return (
    <div className="detail-art detail-mosaic" style={{ gridTemplateColumns: `repeat(2, ${half}px)`, gridTemplateRows: `repeat(2, ${half}px)` }} aria-hidden>
      {covers.map(c => (
        <CoverArt key={c.id} id={c.id} coverArt={c.cover_art} hasCover={c.has_cover} size={half} style={{ borderRadius: 0 }} />
      ))}
    </div>
  );
}
