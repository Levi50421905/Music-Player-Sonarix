/**
 * CoverArt.tsx — Lazy-load cover art from DB/disk
 */

import React, { useState, useEffect } from "react";
import { getDb, getSongCoverArt } from "../lib/db";

import { useSettingsStore } from "../store";

const HUES = [262, 200, 160, 28, 340, 220, 180, 300];

const coverCache = new Map<number, string | null>();

/**
 * Batasi pengambilan sampul yang berjalan bersamaan. Grid album/artis bisa
 * memasang ratusan CoverArt sekaligus; tanpa batas, ratusan query + gambar
 * base64 menumpuk di IPC dan membebani aplikasi.
 */
const MAX_COVER_FETCH = 6;
let coverInFlight = 0;
const coverWaiting: (() => void)[] = [];
function withCoverSlot<T>(job: () => Promise<T>, isCancelled: () => boolean): Promise<T | undefined> {
  return new Promise(resolve => {
    const run = async () => {
      if (isCancelled()) { resolve(undefined); next(); return; }
      coverInFlight++;
      try { resolve(await job()); }
      catch { resolve(undefined); }
      finally { coverInFlight--; next(); }
    };
    const next = () => {
      while (coverInFlight < MAX_COVER_FETCH && coverWaiting.length) coverWaiting.shift()!();
    };
    if (coverInFlight < MAX_COVER_FETCH) run();
    else coverWaiting.push(() => { void run(); });
  });
}

interface Props {
  id: number;
  coverArt?: string | null;
  hasCover?: boolean;
  size?: number;
  style?: React.CSSProperties;
}

export default function CoverArt({ id, coverArt, hasCover, size = 48, style }: Props) {
  const coverArtStyle = useSettingsStore(s => s.coverArtStyle);
  const [src, setSrc] = useState<string | null>(coverArt ?? coverCache.get(id) ?? null);
  const radius = coverArtStyle === "circle"
    ? "50%"
    : coverArtStyle === "square"
      ? 0
      : Math.round(size * 0.14);

  useEffect(() => {
    if (coverArt) {
      setSrc(coverArt);
      coverCache.set(id, coverArt);
      return;
    }
    if (coverCache.has(id)) {
      setSrc(coverCache.get(id) ?? null);
      return;
    }
    // Lagu berganti: buang gambar lagu sebelumnya dulu supaya lagu tanpa
    // cover tidak "meminjam" cover lagu lain.
    setSrc(null);
    if (!hasCover) return;

    let cancelled = false;
    void withCoverSlot(async () => {
      if (coverCache.has(id)) return coverCache.get(id) ?? null;
      const db = await getDb();
      const url = await getSongCoverArt(db, id);
      coverCache.set(id, url);
      return url;
    }, () => cancelled).then(url => {
      if (!cancelled && url !== undefined) setSrc(url);
    });

    return () => { cancelled = true; };
  }, [id, coverArt, hasCover]);

  if (src) {
    return (
      <img
        src={src}
        width={size} height={size}
        loading="lazy"
        style={{ borderRadius: radius, objectFit: "cover", flexShrink: 0, display: "block", ...style }}
        alt=""
      />
    );
  }

  // Placeholder untuk lagu tanpa cover: warna tenang per lagu + piringan
  // sederhana, supaya jelas "tidak ada cover" tanpa terlihat seperti gambar acak.
  const hue = HUES[id % HUES.length];
  const s = size;
  return (
    <svg width={s} height={s} viewBox="0 0 100 100" aria-hidden
      style={{ borderRadius: radius, flexShrink: 0, display: "block", background: `hsl(${hue} 22% 20%)`, ...style }}>
      <circle cx="50" cy="50" r="30" fill="none" stroke={`hsl(${hue} 30% 42%)`} strokeWidth="1.5" />
      <circle cx="50" cy="50" r="20" fill="none" stroke={`hsl(${hue} 30% 34%)`} strokeWidth="1" />
      <circle cx="50" cy="50" r="6" fill={`hsl(${hue} 40% 58%)`} />
    </svg>
  );
}

export function invalidateCoverCache(songId?: number): void {
  if (songId !== undefined) coverCache.delete(songId);
  else coverCache.clear();
}
