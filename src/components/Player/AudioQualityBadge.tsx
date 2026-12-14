/**
 * AudioQualityBadge.tsx — Format / bitrate / bit-depth badge for player bar
 */

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Song } from "../../lib/db";
import { getQualityFromSong, type QualityInfo } from "../../lib/audioQuality";

interface Props {
  song: Song | null;
  compact?: boolean;
}

export default function AudioQualityBadge({ song, compact = false }: Props) {
  const [extra, setExtra] = useState<{ sampleRate?: number; bitsPerSample?: number }>({});

  useEffect(() => {
    if (!song?.path) { setExtra({}); return; }
    const fmt = (song.format ?? "").toUpperCase();
    const hasMeta = (song as any).sample_rate || (song as any).bits_per_sample;
    if (hasMeta) { setExtra({}); return; }

    if (!(window as any).__TAURI_INTERNALS__) return;
    if (!["FLAC", "ALAC", "M4A", "MP4", "WAV", "APE"].includes(fmt)) return;

    let cancelled = false;
    invoke<{ sampleRate?: number; bitsPerSample?: number }>("get_track_meta", { path: song.path })
      .then(meta => {
        if (cancelled) return;
        setExtra({
          sampleRate: meta?.sampleRate,
          bitsPerSample: meta?.bitsPerSample,
        });
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [song?.id, song?.path, song?.format]);

  if (!song) return null;

  const enriched = extra.sampleRate || extra.bitsPerSample
    ? { ...song, sample_rate: extra.sampleRate ?? (song as any).sample_rate, bits_per_sample: extra.bitsPerSample ?? (song as any).bits_per_sample }
    : song;

  const info: QualityInfo | null = getQualityFromSong(enriched);
  if (!info) return null;

  // Teks tenang, bukan lencana: hanya lossless resolusi tinggi yang diberi warna aksen.
  const bits = (enriched as any).bits_per_sample as number | undefined;
  const rate = (enriched as any).sample_rate as number | undefined;
  const hiRes = info.tier === "lossless" && ((bits ?? 0) > 16 || (rate ?? 0) > 48000);
  return (
    <span
      title={info.label}
      style={{
        display: "inline-flex",
        alignItems: "center",
        flexShrink: 0,
        whiteSpace: "nowrap",
        fontSize: compact ? 11 : 12,
        fontWeight: 600,
        fontVariantNumeric: "tabular-nums",
        color: hiRes ? "var(--accent-light)" : "var(--text-muted)",
      }}
    >
      {compact ? info.shortLabel : info.label.replace(/^[^A-Za-z0-9]+/, "")}
    </span>
  );
}
