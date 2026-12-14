/**
 * EqualizerView.tsx — v2 (Design Fix)
 *
 * PERUBAHAN vs v1:
 *   [FIX] Semua hardcode hex (#0d0d1f, #1a1a2e, #2a2a3e, #3f3f5a, var(--accent-light), #7C3AED, dll) → CSS variable
 *   [FIX] EQCurve SVG hardcode hex → CSS variable
 *   [FIX] Font size dB value: 10px → 11px
 *   [FIX] Frequency label: 9px → 11px
 */

import { useState, useCallback } from "react";
import { audioEngine, EQ_FREQUENCIES } from "../../lib/audioEngine";
import { useSettingsStore } from "../../store";

const EQ_PRESETS: Record<string, number[]> = {
  "Flat":         [ 0,  0,  0,  0,  0,  0,  0,  0,  0,  0],
  "Bass Boost":   [ 7,  6,  4,  2,  0,  0,  0,  0,  0,  0],
  "Treble Boost": [ 0,  0,  0,  0,  0,  1,  2,  4,  6,  7],
  "Vocal":        [-2, -2,  0,  2,  4,  4,  3,  2,  1,  0],
  "Rock":         [ 5,  4,  2,  0, -1, -1,  0,  2,  4,  5],
  "Electronic":   [ 5,  4,  1,  0, -2, -1,  1,  3,  4,  5],
  "Jazz":         [ 3,  2,  1,  2,  0, -1, -1,  0,  2,  3],
  "Classical":    [ 4,  3,  2,  1,  0,  0, -1, -1,  2,  3],
  "Pop":          [-1,  0,  2,  3,  3,  2,  0, -1, -1, -1],
  "Hip-Hop":      [ 5,  4,  2,  3,  0, -1,  0,  1,  2,  3],
};

const BAND_LABELS = ["32", "64", "125", "250", "500", "1K", "2K", "4K", "8K", "16K"];
/** Label yang dibaca manusia: "125 Hz", "2 kHz". */
const bandText = (l: string) => l.endsWith("K") ? [l.slice(0, -1), "kHz"] : [l, "Hz"];
/** Gambaran singkat tiap wilayah frekuensi, ditampilkan di bawah slider. */
const REGIONS: [string, number][] = [["Bass", 3], ["Mid", 4], ["Treble", 3]];
const fmtDb = (g: number) => (g > 0 ? `+${g}` : g < 0 ? `−${-g}` : "0").replace(".", ",");

/** Nama tampilan preset. Kunci tetap bahasa Inggris supaya pengaturan lama tetap terbaca. */
const PRESET_LABEL: Record<string, string> = {
  "Flat": "Datar", "Bass Boost": "Bass kuat", "Treble Boost": "Treble kuat", "Vocal": "Vokal",
  "Electronic": "Elektronik", "Classical": "Klasik",
};

export default function EqualizerView() {
  const { eqGains, eqPreset, setEqGains, setEqPreset } = useSettingsStore();
  const [gains, setGains] = useState<number[]>(eqGains);

  const applyPreset = useCallback((name: string) => {
    const preset = EQ_PRESETS[name];
    if (!preset) return;
    setGains(preset);
    setEqGains(preset);
    setEqPreset(name);
    audioEngine.setEqPreset(preset);
  }, [setEqGains, setEqPreset]);

  const handleBandChange = useCallback((index: number, value: number) => {
    const next = [...gains];
    next[index] = value;
    setGains(next);
    setEqGains(next);
    setEqPreset("Custom");
    audioEngine.setEqBand(index, value);
  }, [gains, setEqGains, setEqPreset]);

  const resetAll = () => applyPreset("Flat");

  const isFlat = gains.every(g => g === 0);
  const presetName = eqPreset === "Custom" ? "Kustom" : PRESET_LABEL[eqPreset] ?? eqPreset;

  return (
    <div className="page eq-page">
      <div className="toolbar">
        <div className="chip-group" role="group" aria-label="Preset equalizer">
          {Object.keys(EQ_PRESETS).map(name => (
            <button key={name} className={`chip${eqPreset === name ? " is-on" : ""}`} aria-pressed={eqPreset === name} onClick={() => applyPreset(name)}>
              {PRESET_LABEL[name] ?? name}
            </button>
          ))}
          {eqPreset === "Custom" && <span className="chip is-on" style={{ cursor: "default" }}>Kustom</span>}
        </div>
        <span className="toolbar-spacer" />
        <button className="btn is-sm" onClick={resetAll} disabled={isFlat}>Kembalikan datar</button>
      </div>

      <div className="eq-panel">
        <div className="eq-head">
          <span className="eq-head-title">{presetName}</span>
          <span className="eq-head-sub">{isFlat ? "Tanpa penyesuaian — suara apa adanya" : "Seret slider untuk menyesuaikan; klik ganda untuk kembali ke 0"}</span>
        </div>
        <EQCurve gains={gains} />
        <div className="eq-bands" style={{ gridTemplateColumns: `repeat(${BAND_LABELS.length}, 1fr)` }}>
          {BAND_LABELS.map((label, i) => (
            <div key={label} className="eq-band">
              <span className={`eq-band-value${gains[i] !== 0 ? " is-set" : ""}`}>{fmtDb(gains[i])}</span>
              <input
                type="range" min={-12} max={12} step={0.5}
                value={gains[i]}
                onChange={e => handleBandChange(i, parseFloat(e.target.value))}
                onDoubleClick={() => handleBandChange(i, 0)}
                aria-label={`${bandText(label).join(" ")}`}
                title={`${bandText(label).join(" ")}: ${fmtDb(gains[i])} dB`}
                className="eq-slider"
              />
              <span className="eq-band-label">{bandText(label)[0]}<small>{bandText(label)[1]}</small></span>
            </div>
          ))}
        </div>
        <div className="eq-regions" style={{ gridTemplateColumns: REGIONS.map(([, n]) => `${n}fr`).join(" ") }}>
          {REGIONS.map(([name]) => <span key={name}>{name}</span>)}
        </div>
      </div>
    </div>
  );
}

// ── Kurva EQ: titik sejajar dengan kolom slider di bawahnya ────────────────────
function EQCurve({ gains }: { gains: number[] }) {
  const W = 1000, H = 150;
  const midY = H / 2;
  const n = gains.length;
  const points = gains.map((g, i) => ({
    x: (i + 0.5) * (W / n),
    y: midY - (g / 12) * (midY - 12),
  }));
  let d = `M 0 ${points[0].y} L ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const cpX = (prev.x + curr.x) / 2;
    d += ` C ${cpX} ${prev.y}, ${cpX} ${curr.y}, ${curr.x} ${curr.y}`;
  }
  d += ` L ${W} ${points[n - 1].y}`;

  return (
    <div className="eq-curve">
      {[12, 0, -12].map(db => (
        <span key={db} className="eq-grid-label" style={{ top: `${((midY - (db / 12) * (midY - 12)) / H) * 100}%` }}>
          {db > 0 ? `+${db} dB` : db === 0 ? "0" : `−${-db} dB`}
        </span>
      ))}
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
        <defs>
          <linearGradient id="eq-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent-light)" stopOpacity={0.28} />
            <stop offset="100%" stopColor="var(--accent-light)" stopOpacity={0} />
          </linearGradient>
        </defs>
        {[12, 6, 0, -6, -12].map(db => {
          const y = midY - (db / 12) * (midY - 12);
          return <line key={db} x1={0} y1={y} x2={W} y2={y} stroke={db === 0 ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.05)"} strokeWidth={1} vectorEffect="non-scaling-stroke" />;
        })}
        <path d={`${d} L ${W} ${midY} L 0 ${midY} Z`} fill="var(--accent-light)" fillOpacity={0.14} />
        <path d={d} fill="none" stroke="var(--accent-light)" strokeWidth={2.5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      {points.map((p, i) => (
        <span key={i} className={`eq-dot${gains[i] !== 0 ? " is-set" : ""}`} style={{ left: `${(p.x / W) * 100}%`, top: `${(p.y / H) * 100}%` }} />
      ))}
    </div>
  );
}
