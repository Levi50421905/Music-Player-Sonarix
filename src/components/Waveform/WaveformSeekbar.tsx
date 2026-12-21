/**
 * WaveformSeekbar.tsx — v2 (Design Refresh)
 *
 * PERUBAHAN vs v1:
 *   [DESIGN] Height naik ke 56px (dari 48px) — hit area lebih baik
 *   [DESIGN] Hover feedback lebih jelas — tint bar di sekitar kursor
 *   [DESIGN] Time tooltip lebih besar (13px) dan lebih visible
 *   [DESIGN] Playhead line lebih tebal dan jelas (3px)
 *   [DESIGN] Loading spinner lebih halus
 *   [DESIGN] Bar yang dimainkan gradient lebih vivid
 */

import { useEffect, useRef, useCallback, useState } from "react";
import { audioEngine, getWaveformSourceUrl } from "../../lib/audioEngine";

export type WaveformVariant = "bars" | "mirror" | "line";

interface Props {
  filePath: string | null;
  progress: number;
  onSeek: (pct: number) => void;
  height?: number;
  barCount?: number;
  variant?: WaveformVariant;
}

const waveformCache = new Map<string, Float32Array>();

// ─── Peaks bersama ────────────────────────────────────────────────────────────
// Satu decode per file, dipakai dock dan layar penuh sekaligus (dengan jumlah
// bar berbeda). Fetch dibatalkan bila tidak ada lagi yang menunggu.
const PEAK_RES = 1024;
const peaksCache = new Map<string, Float32Array | null>();
const peaksInflight = new Map<string, { promise: Promise<Float32Array | null>; ctrl: AbortController; users: number }>();
const WAVEFORM_DELAY_MS = 900;

async function computePeaks(filePath: string, signal: AbortSignal): Promise<Float32Array | null> {
  const url = await getWaveformSourceUrl(filePath);
  if (!url || signal.aborted) return null;
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) return null;
    const buffer = await response.arrayBuffer();
    if (signal.aborted) return null;
    const offlineCtx = new OfflineAudioContext(1, 1, 22050);
    const audioBuffer = await offlineCtx.decodeAudioData(buffer);
    const data = audioBuffer.getChannelData(0);
    const seg = Math.max(1, Math.floor(data.length / PEAK_RES));
    const peaks = new Float32Array(PEAK_RES);
    for (let i = 0; i < PEAK_RES; i++) {
      let sum = 0;
      const start = i * seg;
      const end = Math.min(data.length, start + seg);
      for (let j = start; j < end; j += 4) sum += data[j] * data[j];
      peaks[i] = Math.sqrt(sum / Math.max(1, (end - start) / 4));
    }
    return peaks;
  } catch {
    return null;
  }
}

function acquirePeaks(filePath: string): { promise: Promise<Float32Array | null>; release: () => void } {
  let entry = peaksInflight.get(filePath);
  if (!entry) {
    const ctrl = new AbortController();
    const promise = computePeaks(filePath, ctrl.signal).then(p => {
      if (!ctrl.signal.aborted) peaksCache.set(filePath, p);
      return p;
    }).finally(() => { if (peaksInflight.get(filePath)?.ctrl === ctrl) peaksInflight.delete(filePath); });
    entry = { promise, ctrl, users: 0 };
    peaksInflight.set(filePath, entry);
  }
  entry.users++;
  const e = entry;
  let released = false;
  return {
    promise: e.promise,
    release: () => {
      if (released) return;
      released = true;
      e.users--;
      if (e.users <= 0) { e.ctrl.abort(); peaksInflight.delete(filePath); }
    },
  };
}

function peaksToBars(peaks: Float32Array, barCount: number): Float32Array {
  const bars = new Float32Array(barCount);
  for (let i = 0; i < barCount; i++) {
    const a = Math.floor((i / barCount) * peaks.length);
    const b = Math.max(a + 1, Math.floor(((i + 1) / barCount) * peaks.length));
    let sum = 0;
    for (let j = a; j < b; j++) sum += peaks[j] * peaks[j];
    bars[i] = Math.sqrt(sum / (b - a));
  }
  const max = Math.max(...bars, 0.001);
  for (let i = 0; i < bars.length; i++) bars[i] /= max;
  return bars;
}

/** Tinggi batang 0–100 untuk remote HP, atau null kalau lagunya tidak bisa dibaca. */
export async function getWaveBars(filePath: string, count: number, signal?: AbortSignal): Promise<number[] | null> {
  if (!peaksCache.has(filePath)) {
    await new Promise(resolve => setTimeout(resolve, WAVEFORM_DELAY_MS));
    if (signal?.aborted) return null;
  }
  let peaks = peaksCache.get(filePath);
  if (peaks === undefined) {
    const h = acquirePeaks(filePath);
    signal?.addEventListener("abort", h.release, { once: true });
    peaks = await h.promise;
    h.release();
  }
  return peaks && Array.from(peaksToBars(peaks, count), v => Math.round(v * 100));
}

/** Baca warna CSS (hex atau rgb) jadi "r,g,b" agar bisa dipakai di canvas. */
function cssVarRgb(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const hex = v.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
  }
  const rgb = v.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  return rgb ? `${rgb[1]},${rgb[2]},${rgb[3]}` : fallback;
}

function generateFallbackWaveform(barCount: number): Float32Array {
  const fake = new Float32Array(barCount);
  for (let i = 0; i < barCount; i++) {
    fake[i] = 0.15
      + Math.abs(Math.sin(i * 0.18) * 0.35)
      + Math.abs(Math.sin(i * 0.07) * 0.25)
      + Math.abs(Math.sin(i * 0.41) * 0.15)
      + Math.random() * 0.08;
    fake[i] = Math.min(1, fake[i]);
  }
  return fake;
}

export default function WaveformSeekbar({
  filePath,
  progress,
  onSeek,
  height = 56,
  barCount = 150,
  variant = "bars",
}: Props) {
  const canvasRef    = useRef<HTMLCanvasElement>(null);
  const [waveform, setWaveform]     = useState<Float32Array | null>(null);
  const [loading, setLoading]       = useState(false);
  const [hoverPct, setHoverPct]     = useState<number | null>(null);
  const [hoverTime, setHoverTime]   = useState<string | null>(null);
  const isDragging   = useRef(false);

  // Decode waveform — ditunda sebentar supaya tidak berebut dengan pemuatan
  // lagu saat next/prev, dan dibatalkan kalau lagu sudah berganti lagi.
  useEffect(() => {
    if (!filePath) return;
    const key = `${filePath}|${barCount}`;
    if (waveformCache.has(key)) {
      setWaveform(waveformCache.get(key)!);
      setLoading(false);
      return;
    }
    const finish = (peaks: Float32Array | null) => {
      const bars = peaks ? peaksToBars(peaks, barCount) : generateFallbackWaveform(barCount);
      waveformCache.set(key, bars);
      setWaveform(bars);
      setLoading(false);
    };
    if (peaksCache.has(filePath)) { finish(peaksCache.get(filePath)!); return; }

    setLoading(true);
    let cancelled = false;
    let release: (() => void) | null = null;
    const timer = setTimeout(() => {
      const h = acquirePeaks(filePath);
      release = h.release;
      h.promise.then(p => { if (!cancelled) finish(p); });
    }, WAVEFORM_DELAY_MS);

    return () => { cancelled = true; clearTimeout(timer); release?.(); };
  }, [filePath, barCount]);

  // Draw canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !waveform) return;

    const dpr = window.devicePixelRatio || 1;
    const W   = canvas.offsetWidth;
    const H   = height;

    canvas.width  = W * dpr;
    canvas.height = H * dpr;

    const ctx = canvas.getContext("2d")!;
    const AL  = cssVarRgb("--accent-light", "167,139,250");
    const AC  = cssVarRgb("--accent", "124,58,237");
    const TM  = cssVarRgb("--text-faint", "102,108,124");
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);

    const playedX    = (progress / 100) * W;
    const hoverX     = hoverPct !== null ? (hoverPct / 100) * W : null;
    const totalBars  = waveform.length;
    const barW       = Math.max(1.5, (W / totalBars) - 1.2);
    const gap        = W / totalBars - barW;
    const minBarH    = 2;
    const HOVER_ZONE = barW * 6;

    const drawBar = (x: number, barH: number, y: number, isPlayed: boolean, isHead: boolean, isHovered: boolean) => {
      if (isPlayed) {
        const grad = ctx.createLinearGradient(0, y, 0, y + barH);
        grad.addColorStop(0, `rgb(${AL})`);
        grad.addColorStop(1, `rgb(${AC})`);
        ctx.fillStyle = grad;
        ctx.globalAlpha = 0.92;
      } else if (isHead) {
        ctx.fillStyle = `rgb(${AL})`;
        ctx.globalAlpha = 1;
      } else if (isHovered) {
        const dist = hoverX !== null ? Math.abs(x + barW / 2 - hoverX) : HOVER_ZONE;
        const alpha = 0.35 * (1 - dist / HOVER_ZONE);
        ctx.fillStyle = `rgba(${AL},${0.18 + alpha})`;
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = `rgba(${TM},0.42)`;
        ctx.globalAlpha = 1;
      }
      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, Math.min(barW / 2, 2));
      ctx.fill();
    };

    if (variant === "line") {
      const midY = H / 2;
      const buildPath = (limitX: number) => {
        ctx.beginPath();
        for (let i = 0; i < totalBars; i++) {
          const x = i * (barW + gap) + barW / 2;
          if (x > limitX) break;
          const y = midY - waveform[i] * (H / 2 - 6);
          i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        for (let i = totalBars - 1; i >= 0; i--) {
          const x = i * (barW + gap) + barW / 2;
          if (x > limitX) continue;
          ctx.lineTo(x, midY + waveform[i] * (H / 2 - 6));
        }
        ctx.closePath();
      };
      buildPath(W);
      ctx.fillStyle = `rgba(${TM},0.28)`;
      ctx.fill();
      buildPath(playedX);
      ctx.fillStyle = `rgba(${AL},0.5)`;
      ctx.fill();
    } else {
      for (let i = 0; i < totalBars; i++) {
        const x = i * (barW + gap);
        const amp = waveform[i];
        const cx = x + barW / 2;
        const isPlayed = x + barW < playedX;
        const isHead = Math.abs(cx - playedX) < barW * 2.5;
        const isHovered = hoverX !== null && Math.abs(cx - hoverX) < HOVER_ZONE;

        if (variant === "mirror") {
          const halfH = Math.max(minBarH, amp * (H / 2 - 4));
          drawBar(x, halfH, H / 2 - halfH, isPlayed, isHead, isHovered);
          drawBar(x, halfH, H / 2, isPlayed, isHead, isHovered);
        } else {
          const barH = Math.max(minBarH, amp * (H - 8));
          drawBar(x, barH, (H - barH) / 2, isPlayed, isHead, isHovered);
        }
      }
    }

    ctx.globalAlpha = 1;

    // Playhead line
    if (progress > 0) {
      const lineX = Math.max(1.5, playedX - 1.5);
      // Glow
      ctx.shadowColor  = `rgba(${AL},0.7)`;
      ctx.shadowBlur   = 8;
      ctx.fillStyle    = "rgba(255,255,255,0.95)";
      ctx.beginPath();
      ctx.roundRect(lineX, 0, H < 40 ? 2 : 3, H, 1);
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    // Hover position ghost line
    if (hoverX !== null && !isDragging.current) {
      ctx.fillStyle = `rgba(${AL},0.3)`;
      ctx.beginPath();
      ctx.roundRect(hoverX - 1, 0, 2, H, 1);
      ctx.fill();
    }

    ctx.restore();
  }, [waveform, progress, barCount, height, hoverPct, variant]);

  // Resize observer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => {
      canvas.style.height = `${height}px`;
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [height, waveform]);

  // Seek interaction
  const getPct = (e: React.MouseEvent | MouseEvent): number => {
    const canvas = canvasRef.current!;
    const rect   = canvas.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * 100;
  };

  const getTimeStr = (pct: number): string => {
    const dur = audioEngine.duration;
    if (!dur) return "";
    const secs = (pct / 100) * dur;
    return `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, "0")}`;
  };

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    isDragging.current = true;
    onSeek(getPct(e));
    const onMove = (ev: MouseEvent) => {
      if (isDragging.current) {
        const pct = Math.max(0, Math.min(100, (ev.clientX - canvasRef.current!.getBoundingClientRect().left) / canvasRef.current!.getBoundingClientRect().width * 100));
        setHoverPct(pct);
        onSeek(pct);
      }
    };
    const onUp = () => {
      isDragging.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, [onSeek]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    const pct = getPct(e);
    setHoverPct(pct);
    setHoverTime(getTimeStr(pct));
  }, []);

  const handleMouseLeave = useCallback(() => {
    setHoverPct(null);
    setHoverTime(null);
  }, []);

  return (
    <div style={{ position: "relative", width: "100%", cursor: "pointer" }}>
      {/* Time tooltip */}
      {hoverTime && hoverPct !== null && (
        <div style={{
          position: "absolute",
          bottom: "calc(100% + 6px)",
          left: `${Math.max(18, Math.min(hoverPct, 93))}%`,
          transform: "translateX(-50%)",
          background: "var(--bg-overlay, #111128)",
          border: "1px solid var(--border-medium, rgba(255,255,255,0.1))",
          borderRadius: 5,
          padding: "3px 8px",
          fontSize: 12,
          fontWeight: 600,
          color: "var(--text-primary, #eaeaf5)",
          fontFamily: "var(--font-data)",
          pointerEvents: "none",
          zIndex: 10,
          whiteSpace: "nowrap",
          boxShadow: "0 4px 12px rgba(0,0,0,0.4)",
        }}>
          {hoverTime}
        </div>
      )}

      <canvas
        ref={canvasRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        style={{
          width: "100%",
          height,
          display: "block",
          opacity: loading ? 0.25 : 1,
          transition: "opacity 0.3s",
        }}
      />

      {loading && (
        <div style={{
          position: "absolute", inset: 0,
          display: "flex", alignItems: "center", justifyContent: "center",
          pointerEvents: "none",
        }}>
          <div style={{
            width: 16, height: 16, borderRadius: "50%",
            border: "2px solid var(--accent, #7C3AED)",
            borderTopColor: "transparent",
            animation: "spin 0.8s linear infinite",
          }} />
          <style>{`@keyframes spin { to { transform: rotate(360deg) } }`}</style>
        </div>
      )}
    </div>
  );
}