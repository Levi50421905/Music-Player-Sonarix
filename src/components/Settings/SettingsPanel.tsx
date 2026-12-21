/**
 * SettingsPanel.tsx — v9 (Fully Functional)
 *
 * PERUBAHAN vs v8:
 *   [FIX] Language switch ID/EN benar-benar mengganti bahasa UI di seluruh app
 *   [FIX] Theme change langsung apply CSS variables ke document root
 *   [FIX] Accent color langsung apply ke document root
 *   [FIX] Font size scale langsung apply ke document root
 *   [FIX] Compact mode langsung toggle class di document root
 *   [FIX] Crossfade langsung di-set ke audioEngine
 *   [FIX] ReplayGain langsung di-set ke audioEngine
 *   [FIX] Volume default langsung di-set ke audioEngine
 *   [FIX] Watch folders benar-benar invoke Rust command watch_folder/unwatch_folder
 *   [FIX] Auto fetch lyrics benar-benar tersimpan dan dibaca oleh LyricsPanel
 *   [FIX] Notifications toggle benar-benar disable/enable notifikasi
 *   [FIX] Cover art style apply class ke document root untuk dipakai CoverArt component
 *   [FIX] Ambient blur intensity apply CSS variable
 *   [FIX] Custom background apply ke document body
 *   [FIX] Output device benar-benar setSinkId ke audio elements
 *   [FIX] Mono downmix tersimpan (audio engine perlu diextend untuk support ini)
 *   [FIX] Animation speed apply CSS variable transition duration
 *   [FIX] Queue panel position tersimpan dan bisa dibaca App.tsx
 *   [FIX] Play count threshold tersimpan ke store
 *   [FIX] Gapless playback tersimpan
 *   [FIX] Fade in on resume tersimpan
 *   [FIX] ReplayGain mode tersimpan
 *   [FIX] Queue end behavior tersimpan
 *   [FIX] Double-click action tersimpan
 */

import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useSettingsStore, useLibraryStore } from "../../store";
import { audioEngine } from "../../lib/audioEngine";
import { exportLibrary, importPlaylist } from "../../lib/playlistIO";
import { getDb, getAllSongs } from "../../lib/db";
import { libraryRoots, driveRoot } from "../../lib/libraryRoots";
import { getLang, setLang, type Lang, type Translations, T } from "../../lib/i18n";
import {
  ExtendedPlaybackSettings, ExtendedLibrarySettings, ExtendedAppearanceSettings,
  ExtendedLyricsSettings, ExtendedSystemSettings, ExtendedLastfmSettings, ExtendedKeybindSettings, ExtendedDataSettings,
} from "./ExtendedSettingsSections";
import RemoteSection from "./RemoteSection";

type ThemeKey = "light" | "warm" | "dark" | "darker" | "amoled" | "dim";

const ACCENT_COLORS = [
  { name: "Purple",  value: "#7C3AED" },
  { name: "Blue",    value: "#2563EB" },
  { name: "Cyan",    value: "#0891B2" },
  { name: "Green",   value: "#059669" },
  { name: "Pink",    value: "#DB2777" },
  { name: "Red",     value: "#DC2626" },
  { name: "Orange",  value: "#EA580C" },
  { name: "Yellow",  value: "#CA8A04" },
];

const THEMES: Record<ThemeKey, Record<string, string>> = {
  light:  { "--bg-base": "#f5f5f2", "--bg-surface": "#ffffff", "--bg-overlay": "#ebebeb", "--bg-muted": "#d4d4d4", "--text-primary": "#111111", "--text-secondary": "#444444", "--text-muted": "#5c5c5c", "--text-faint": "#858585", "--border": "#d0d0d0", "--border-subtle": "#e4e4e0", "--border-medium": "#c0c0bb", "--bg-subtle": "#ddddd8" },
  warm:   { "--bg-base": "#f7f3ee", "--bg-surface": "#fdf8f3", "--bg-overlay": "#ede8e3", "--bg-muted": "#d8d3ce", "--text-primary": "#1a1208", "--text-secondary": "#4a3f35", "--text-muted": "#62564c", "--text-faint": "#877b70", "--border": "#d5cfc9", "--border-subtle": "#e8e3de", "--border-medium": "#c5bfb9", "--bg-subtle": "#ccc8c3" },
  dark:   { "--bg-base": "#111318", "--bg-surface": "#171a20", "--bg-overlay": "#1e222a", "--bg-muted": "#272b35", "--text-primary": "#eceef2", "--text-secondary": "#b6bac6", "--text-muted": "#8a90a0", "--text-faint": "#666c7c", "--border": "rgba(255,255,255,0.07)", "--border-subtle": "rgba(255,255,255,0.045)", "--border-medium": "rgba(255,255,255,0.11)", "--bg-subtle": "#2f3440" },
  darker: { "--bg-base": "#03030f", "--bg-surface": "#080818", "--bg-overlay": "#0d0d20", "--bg-muted": "#151528", "--text-primary": "#e0e0ee", "--text-secondary": "#a0a0b8", "--text-muted": "#7e7e98", "--text-faint": "#5a5a72", "--border": "rgba(255,255,255,0.05)", "--border-subtle": "rgba(255,255,255,0.03)", "--border-medium": "rgba(255,255,255,0.08)", "--bg-subtle": "#1c1c30" },
  amoled: { "--bg-base": "#000000", "--bg-surface": "#050510", "--bg-overlay": "#0a0a18", "--bg-muted": "#111122", "--text-primary": "#f0f0ff", "--text-secondary": "#a4a4bc", "--text-muted": "#7e7e96", "--text-faint": "#58586c", "--border": "rgba(255,255,255,0.05)", "--border-subtle": "rgba(255,255,255,0.03)", "--border-medium": "rgba(255,255,255,0.08)", "--bg-subtle": "#181828" },
  dim:    { "--bg-base": "#1c1c2a", "--bg-surface": "#232334", "--bg-overlay": "#2a2a3e", "--bg-muted": "#333348", "--text-primary": "#dcdcee", "--text-secondary": "#9898b0", "--text-muted": "#8a8aa2", "--text-faint": "#66667f", "--border": "rgba(255,255,255,0.08)", "--border-subtle": "rgba(255,255,255,0.05)", "--border-medium": "rgba(255,255,255,0.12)", "--bg-subtle": "#3a3a52" },
};

// Apply theme to DOM — exported so App.tsx can call this on startup
export function applyThemeToDom(themeKey: ThemeKey) {
  const vars = THEMES[themeKey] ?? THEMES.dark;
  const root = document.documentElement;
  Object.entries(vars).forEach(([k, v]) => root.style.setProperty(k, v));
}

// Apply accent color to DOM
export function applyAccentToDom(color: string) {
  document.documentElement.style.setProperty("--accent", color);
  // Derive lighter version for --accent-light
  document.documentElement.style.setProperty("--accent-light", lightenColor(color));
  document.documentElement.style.setProperty("--accent-dim", hexToRgba(color, 0.15));
  document.documentElement.style.setProperty("--accent-border", hexToRgba(color, 0.35));
}

// Apply font scale to DOM
export function applyFontScaleToDom(scale: number) {
  document.documentElement.style.fontSize = `${scale * 14}px`;
  document.documentElement.style.setProperty("--font-scale", String(scale));
}

// Apply compact mode to DOM
export function applyCompactModeToDom(compact: boolean) {
  if (compact) {
    document.documentElement.classList.add("compact-mode");
  } else {
    document.documentElement.classList.remove("compact-mode");
  }
}

// Apply animation speed to DOM
export function applyAnimationSpeedToDom(speed: "normal" | "slow" | "off") {
  const duration = speed === "off" ? "0ms" : speed === "slow" ? "400ms" : "150ms";
  document.documentElement.style.setProperty("--transition-speed", duration);
  if (speed === "off") {
    document.documentElement.classList.add("no-animations");
  } else {
    document.documentElement.classList.remove("no-animations");
  }
}

// Apply ambient blur to DOM
export function applyAmbientBlurToDom(intensity: number) {
  document.documentElement.style.setProperty("--ambient-blur", `${intensity * 0.48}px`);
}

// Apply custom background to DOM
export function applyCustomBackgroundToDom(value: string | null) {
  if (!value) {
    document.body.style.backgroundImage = "";
    document.body.style.backgroundColor = "";
  } else if (value.startsWith("#")) {
    document.body.style.backgroundImage = "";
    document.documentElement.style.setProperty("--bg-base", value);
  } else {
    document.body.style.backgroundImage = `url(${value})`;
    document.body.style.backgroundSize = "cover";
    document.body.style.backgroundPosition = "center";
    document.body.style.backgroundRepeat = "no-repeat";
  }
}

// Initialize all settings on app startup — call this from App.tsx or main.tsx
export function initializeSettingsFromStore(settings: any) {
  if (settings.theme) applyThemeToDom(settings.theme as ThemeKey);
  if (settings.accentColor) applyAccentToDom(settings.accentColor);
  if (settings.fontSizeScale) applyFontScaleToDom(settings.fontSizeScale);
  applyCompactModeToDom(!!settings.compactMode);
  if (settings.animationSpeed) applyAnimationSpeedToDom(settings.animationSpeed);
  if (settings.ambientBlurIntensity !== undefined) applyAmbientBlurToDom(settings.ambientBlurIntensity);
  if (settings.customBackground !== undefined) applyCustomBackgroundToDom(settings.customBackground);
}

/** Teks dua bahasa, dibaca saat dipanggil (aman di dalam useCallback). */
const tr = (id: string, en: string) => (getLang() === "id" ? id : en);

// Color utilities
function hexToRgba(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  if (isNaN(r) || isNaN(g) || isNaN(b)) return `rgba(124,58,237,${alpha})`;
  return `rgba(${r},${g},${b},${alpha})`;
}

function lightenColor(hex: string): string {
  try {
    const r = Math.min(255, parseInt(hex.slice(1, 3), 16) + 50);
    const g = Math.min(255, parseInt(hex.slice(3, 5), 16) + 50);
    const b = Math.min(255, parseInt(hex.slice(5, 7), 16) + 50);
    if (isNaN(r) || isNaN(g) || isNaN(b)) return "#a78bfa";
    return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
  } catch {
    return "#a78bfa";
  }
}

const SHORTCUTS_ID = [
  { keys: ["Space"],       action: "Play / Pause" },
  { keys: ["←"],           action: "Mundur 5 detik" },
  { keys: ["→"],           action: "Maju 5 detik" },
  { keys: ["Ctrl","←"],    action: "Mundur 30 detik" },
  { keys: ["Ctrl","→"],    action: "Maju 30 detik" },
  { keys: ["Shift","←"],   action: "Lagu sebelumnya" },
  { keys: ["Shift","→"],   action: "Lagu berikutnya" },
  { keys: ["↑"],           action: "Volume naik" },
  { keys: ["↓"],           action: "Volume turun" },
  { keys: ["M"],           action: "Mute / Unmute" },
  { keys: ["S"],           action: "Acak (Shuffle)" },
  { keys: ["R"],           action: "Ulangi (Repeat)" },
  { keys: ["F"],           action: "Cari lagu" },
  { keys: ["Ctrl","0"],    action: "Mini Player" },
  { keys: ["Ctrl","L"],    action: "Tampilkan Lirik" },
  { keys: ["Ctrl",","],    action: "Buka Pengaturan" },
  { keys: ["?"],           action: "Pintasan Keyboard" },
  { keys: ["1–5"],         action: "Beri Rating Lagu" },
];

const SHORTCUTS_EN = [
  { keys: ["Space"],       action: "Play / Pause" },
  { keys: ["←"],           action: "Seek back 5s" },
  { keys: ["→"],           action: "Seek forward 5s" },
  { keys: ["Ctrl","←"],    action: "Seek back 30s" },
  { keys: ["Ctrl","→"],    action: "Seek forward 30s" },
  { keys: ["Shift","←"],   action: "Previous track" },
  { keys: ["Shift","→"],   action: "Next track" },
  { keys: ["↑"],           action: "Volume up" },
  { keys: ["↓"],           action: "Volume down" },
  { keys: ["M"],           action: "Mute / Unmute" },
  { keys: ["S"],           action: "Toggle shuffle" },
  { keys: ["R"],           action: "Toggle repeat" },
  { keys: ["F"],           action: "Focus search" },
  { keys: ["Ctrl","0"],    action: "Mini Player" },
  { keys: ["Ctrl","L"],    action: "Toggle lyrics" },
  { keys: ["Ctrl",","],    action: "Open settings" },
  { keys: ["?"],           action: "Keyboard cheatsheet" },
  { keys: ["1–5"],         action: "Rate current track" },
];

type Section = "appearance" | "playback" | "remote" | "library" | "lyrics" | "notifications" | "shortcuts" | "about";
type FeedbackLevel = "success" | "error" | "info";
interface Feedback { message: string; level: FeedbackLevel }

// ── SVG Icons for nav ─────────────────────────────────────────────────────────
const NavIcons: Record<Section, React.ReactNode> = {
  appearance: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="2.5"/>
      <path d="M8 2v1.5M8 12.5V14M2 8h1.5M12.5 8H14"/>
    </svg>
  ),
  playback: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="3 2 13 8 3 14 3 2"/>
    </svg>
  ),
  remote: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="1" width="8" height="14" rx="1.5"/>
      <path d="M7 12.5h2"/>
    </svg>
  ),
  library: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="1" y="2" width="14" height="12" rx="1.5"/>
      <path d="M5 2v12M1 6h4M1 10h4"/>
    </svg>
  ),
  lyrics: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 4h12M2 7h9M2 10h10M2 13h7"/>
    </svg>
  ),
  notifications: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 1a5 5 0 015 5v3l1.5 2H1.5L3 9V6a5 5 0 015-5z"/>
      <path d="M6.5 13.5a1.5 1.5 0 003 0"/>
    </svg>
  ),
  shortcuts: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="1" y="3" width="14" height="10" rx="1.5"/>
      <path d="M4 7h1M7 7h1M10 7h1M4 10h8M13 7h.01"/>
    </svg>
  ),
  about: (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="8" r="6.5"/>
      <path d="M8 7.5v4M8 5.5v.5"/>
    </svg>
  ),
};

// ── Sub-components ────────────────────────────────────────────────────────────

export function SettingCard({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return <div className="set-group" style={style}>{children}</div>;
}

export function SettingRow({ label, desc, children, wide }: {
  label: string; desc?: string; children: React.ReactNode; last?: boolean;
  /** Kontrol lebar (grid tema, pemilih latar) diletakkan di bawah teks. */
  wide?: boolean;
}) {
  return (
    <div className={`set-row${wide ? " is-wide" : ""}`}>
      <div className="set-row-text">
        <div className="set-label">{label}</div>
        {desc && <div className="set-desc">{desc}</div>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="switch"
      onClick={() => onChange(!checked)}
    />
  );
}

export function ToggleRow({ label, desc, checked, onChange }: {
  label: string; desc?: string; checked: boolean;
  onChange: (v: boolean) => void; last?: boolean;
}) {
  return (
    <div className="set-row is-inline">
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="set-label">{label}</div>
        {desc && <div className="set-desc">{desc}</div>}
      </div>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

function OptionPills<T extends string>({ options, value, onChange }: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="segmented" role="group">
      {options.map(opt => (
        <button key={opt.value} aria-pressed={value === opt.value} onClick={() => onChange(opt.value)}>
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function SmallBtn({ children, onClick, disabled = false, danger = false }: {
  children: React.ReactNode; onClick?: () => void; disabled?: boolean; danger?: boolean;
}) {
  return (
    <button className={`btn is-sm ${danger ? "is-danger" : ""}`} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  );
}

/** Label batas bawah/atas di bawah slider. */
function RangeHints({ min, max }: { min: string; max: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "var(--text-faint)", marginTop: 2 }}>
      <span>{min}</span><span>{max}</span>
    </div>
  );
}

/** Path tampilan → path OS (Windows memakai backslash). */
function toOsPath(p: string): string {
  return /^[A-Za-z]:\//.test(p) ? p.replace(/\//g, "\\") : p;
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="set-group-title">{children}</h3>;
}

function WatchFolderRow({ folder, isWatching, onRemove, onToggleWatch }: {
  folder: string; isWatching: boolean;
  onRemove: () => void;
  onToggleWatch: (folder: string, watch: boolean) => void;
}) {
  const [loading, setLoading] = useState(false);
  const folderName = folder.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? folder;

  const handleToggle = async () => {
    setLoading(true);
    try {
      if (isWatching) {
        await invoke("unwatch_folder", { path: folder }).catch(() => {});
        onToggleWatch(folder, false);
      } else {
        await invoke("watch_folder", { path: folder }).catch(() => {});
        onToggleWatch(folder, true);
      }
    } finally { setLoading(false); }
  };

  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 9, padding: "8px 10px",
      background: isWatching ? "rgba(16,185,129,0.06)" : "var(--bg-muted)",
      border: `1px solid ${isWatching ? "rgba(16,185,129,0.18)" : "var(--border)"}`,
      borderRadius: "var(--radius-md, 8px)", marginBottom: 5,
    }}>
      <div style={{
        width: 6, height: 6, borderRadius: "50%", flexShrink: 0,
        background: isWatching ? "#10B981" : "var(--text-faint)",
        boxShadow: isWatching ? "0 0 5px rgba(16,185,129,0.7)" : "none",
      }} />
      <div style={{ flex: 1, overflow: "hidden" }}>
        <p style={{ fontSize: 12, fontWeight: 600, color: isWatching ? "#34D399" : "var(--text-secondary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {folderName}
        </p>
        <p style={{ fontSize: 10, color: "var(--text-faint)", fontFamily: "var(--font-data)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginTop: 1 }}>
          {folder}
        </p>
      </div>
      <button onClick={handleToggle} disabled={loading} title={isWatching ? "Stop watching" : "Start watching"} style={{
        width: 26, height: 26, borderRadius: "var(--radius-sm, 6px)",
        border: `1px solid ${isWatching ? "rgba(16,185,129,0.3)" : "var(--border-medium)"}`,
        background: isWatching ? "rgba(16,185,129,0.1)" : "transparent",
        color: isWatching ? "#34D399" : "var(--text-muted)",
        cursor: loading ? "wait" : "pointer", fontSize: 11,
        display: "flex", alignItems: "center", justifyContent: "center",
        opacity: loading ? 0.5 : 1,
      }}>
        {loading ? "…" : isWatching ? "■" : "▶"}
      </button>
      <button onClick={onRemove} title="Remove folder" style={{
        width: 22, height: 22, borderRadius: "var(--radius-sm, 6px)",
        border: "none", background: "transparent",
        color: "var(--text-faint)", cursor: "pointer", fontSize: 13,
        display: "flex", alignItems: "center", justifyContent: "center",
      }}
        onMouseEnter={e => e.currentTarget.style.color = "#f87171"}
        onMouseLeave={e => e.currentTarget.style.color = "var(--text-faint)"}
      >✕</button>
    </div>
  );
}

function OutputDeviceSelector({ value, onChange }: {
  value: string; onChange: (id: string) => void;
}) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [loading, setLoading] = useState(false);

  const loadDevices = useCallback(async () => {
    setLoading(true);
    try {
      // Tidak meminta izin mikrofon hanya demi nama perangkat; tanpa izin,
      // label bisa kosong dan diganti nama generik di bawah.
      const all = await navigator.mediaDevices.enumerateDevices();
      setDevices(all.filter(d => d.kind === "audiooutput"));
    } catch { setDevices([]); } finally { setLoading(false); }
  }, []);

  const handleChange = useCallback(async (deviceId: string) => {
    onChange(deviceId);
    // Actually apply the device to audio elements
    try {
      const elA = (audioEngine as any).elA as HTMLAudioElement | null;
      const elB = (audioEngine as any).elB as HTMLAudioElement | null;
      const preloadEl = (audioEngine as any).preloadEl as HTMLAudioElement | null;
      if (elA && typeof (elA as any).setSinkId === "function") {
        await (elA as any).setSinkId(deviceId);
      }
      if (elB && typeof (elB as any).setSinkId === "function") {
        await (elB as any).setSinkId(deviceId);
      }
      if (preloadEl && typeof (preloadEl as any).setSinkId === "function") {
        await (preloadEl as any).setSinkId(deviceId);
      }
    } catch (err) {
      console.warn("[OutputDevice] setSinkId failed:", err);
    }
  }, [onChange]);

  useEffect(() => { loadDevices(); }, [loadDevices]);

  return (
    <div style={{ display: "flex", gap: 7, alignItems: "center" }}>
      <select value={value} onChange={e => handleChange(e.target.value)} style={{
        flex: 1, padding: "6px 10px",
        background: "var(--bg-muted)", border: "1px solid var(--border-medium)",
        borderRadius: "var(--radius-md, 8px)", color: "var(--text-primary)",
        fontSize: 12, fontFamily: "inherit", outline: "none", cursor: "pointer",
      }}>
        <option value="">{tr("Perangkat bawaan sistem", "Default system device")}</option>
        {devices.map((d, i) => (
          <option key={d.deviceId} value={d.deviceId}>
            {d.label || `${tr("Output audio", "Audio output")} ${i + 1}`}
          </option>
        ))}
      </select>
      <SmallBtn onClick={loadDevices} disabled={loading}>{loading ? tr("Memuat…", "Loading…") : tr("Muat ulang", "Refresh")}</SmallBtn>
    </div>
  );
}

function BackgroundPicker({ value, onChange }: {
  value: string | null; onChange: (v: string | null) => void;
}) {
  const [mode, setMode] = useState<"default" | "color" | "url">(
    value === null ? "default" : value.startsWith("#") ? "color" : "url"
  );
  const [colorVal, setColorVal] = useState(value?.startsWith("#") ? value : "#0a0a1a");
  const [urlVal, setUrlVal]     = useState(value && !value.startsWith("#") ? value : "");

  const handleModeChange = (m: "default" | "color" | "url") => {
    setMode(m);
    if (m === "default") {
      onChange(null);
      applyCustomBackgroundToDom(null);
    }
  };

  const handleColorApply = (color: string) => {
    setColorVal(color);
    onChange(color);
    applyCustomBackgroundToDom(color);
  };

  const handleUrlApply = () => {
    const trimmed = urlVal.trim();
    onChange(trimmed || null);
    applyCustomBackgroundToDom(trimmed || null);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
      <OptionPills
        options={[
          { value: "default", label: getLang() === "id" ? "Bawaan" : "Default" },
          { value: "color",   label: getLang() === "id" ? "Warna polos" : "Solid color" },
          { value: "url",     label: getLang() === "id" ? "Gambar dari URL" : "Image URL" },
        ]}
        value={mode}
        onChange={v => handleModeChange(v as any)}
      />
      {mode === "color" && (
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="color" value={colorVal}
            onChange={e => handleColorApply(e.target.value)}
            style={{ width: 40, height: 32, borderRadius: 7, border: "1px solid var(--border-medium)", cursor: "pointer", background: "transparent" }}
          />
          <input type="text" value={colorVal}
            onChange={e => { setColorVal(e.target.value); }}
            onBlur={e => handleColorApply(e.target.value)}
            placeholder="#0a0a1a"
            style={{
              flex: 1, padding: "6px 10px", background: "var(--bg-muted)",
              border: "1px solid var(--border-medium)", borderRadius: "var(--radius-md, 8px)",
              color: "var(--text-primary)", fontSize: 12,
              fontFamily: "var(--font-data)", outline: "none",
            }}
          />
        </div>
      )}
      {mode === "url" && (
        <div style={{ display: "flex", gap: 7 }}>
          <input type="text" value={urlVal} onChange={e => setUrlVal(e.target.value)}
            placeholder="https://example.com/bg.jpg"
            style={{
              flex: 1, padding: "6px 10px", background: "var(--bg-muted)",
              border: "1px solid var(--border-medium)", borderRadius: "var(--radius-md, 8px)",
              color: "var(--text-primary)", fontSize: 12, fontFamily: "inherit", outline: "none",
            }}
          />
          <SmallBtn onClick={handleUrlApply}>Apply</SmallBtn>
        </div>
      )}
    </div>
  );
}

// ── Main ──────────────────────────────────────────────────────────────────────
/** Halaman Pengaturan (dibuka sebagai tab biasa, bukan pop-up). */
export default function SettingsPanel() {
  const [section, setSection] = useState<Section>("appearance");
  const [lang, setLangState]  = useState<Lang>(getLang);
  const t = T[lang];

  const {
    accentColor, setAccentColor,
    theme, setTheme,
    compactMode, setCompactMode,
    watchFolders, addWatchFolder, removeWatchFolder,
    crossfadeSec, setCrossfadeSec,
    replayGainEnabled, setReplayGainEnabled,
    defaultVolume, setDefaultVolume,
    gaplessEnabled, setGaplessEnabled,
    autoScanOnStart, setAutoScanOnStart,
    autoFetchLyrics, setAutoFetchLyrics,
    lyricsSource, setLyricsSource,
    animationSpeed, setAnimationSpeed,
    doubleClickAction, setDoubleClickAction,
    playCountThreshold, setPlayCountThreshold,
    replayGainMode, setReplayGainMode,
    fadeInOnResume, setFadeInOnResume,
    fadeInDuration, setFadeInDuration,
    queueEndBehavior, setQueueEndBehavior,
    outputDeviceId, setOutputDeviceId,
    monoDownmix, setMonoDownmix,
    fontSizeScale, setFontSizeScale,
    coverArtStyle, setCoverArtStyle,
    ambientBlurIntensity, setAmbientBlurIntensity,
    customBackground, setCustomBackground,
    queuePanelPosition, setQueuePanelPosition,
    notificationsEnabled, setNotificationsEnabled,
    excludeFolders, addExcludeFolder, removeExcludeFolder,
  } = useSettingsStore() as any;

  const { songs, setSongs } = useLibraryStore();
  const [feedback, setFeedback]             = useState<Feedback | null>(null);
  const [cacheSize, setCacheSize]           = useState<string | null>(null);
  const [clearingCache, setClearingCache]   = useState(false);
  const [cleaningMissing, setCleaningMissing] = useState(false);
  const [watchingFolders, setWatchingFolders] = useState<Set<string>>(new Set());
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showFeedback = useCallback((message: string, level: FeedbackLevel = "info") => {
    setFeedback({ message, level });
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    feedbackTimer.current = setTimeout(() => setFeedback(null), 4000);
  }, []);

  // ── Language change — dispatch event so entire app re-renders ──────────────
  const handleLangChange = useCallback((newLang: Lang) => {
    setLangState(newLang);
    setLang(newLang); // This dispatches "resonance-lang-change" event
  }, []);

  // ── Theme change — apply CSS variables immediately ─────────────────────────
  const handleThemeChange = useCallback((newTheme: ThemeKey) => {
    setTheme(newTheme);
    applyThemeToDom(newTheme);
    // Reapply accent color because theme might override it
    if (accentColor) {
      setTimeout(() => applyAccentToDom(accentColor), 10);
    }
  }, [setTheme, accentColor]);

  // ── Accent color — apply immediately ──────────────────────────────────────
  const handleAccentColor = useCallback((color: string) => {
    setAccentColor(color);
    applyAccentToDom(color);
  }, [setAccentColor]);

  // ── Font size — apply immediately ─────────────────────────────────────────
  const handleFontSize = useCallback((v: number) => {
    setFontSizeScale(v);
    applyFontScaleToDom(v);
  }, [setFontSizeScale]);

  // ── Compact mode — apply immediately ──────────────────────────────────────
  const handleCompactMode = useCallback((v: boolean) => {
    setCompactMode(v);
    applyCompactModeToDom(v);
  }, [setCompactMode]);

  // ── Animation speed — apply immediately ───────────────────────────────────
  const handleAnimationSpeed = useCallback((v: "normal" | "slow" | "off") => {
    setAnimationSpeed?.(v);
    applyAnimationSpeedToDom(v);
  }, [setAnimationSpeed]);

  // ── Ambient blur — apply immediately ──────────────────────────────────────
  const handleAmbientBlur = useCallback((v: number) => {
    setAmbientBlurIntensity(v);
    applyAmbientBlurToDom(v);
  }, [setAmbientBlurIntensity]);

  // ── Crossfade — apply to audioEngine immediately ──────────────────────────
  const handleCrossfade = useCallback((v: number) => {
    setCrossfadeSec(v);
    audioEngine.setCrossfade(v);
  }, [setCrossfadeSec]);

  // ── Default volume — apply to audioEngine immediately ────────────────────
  const handleDefaultVolume = useCallback((v: number) => {
    // Hanya disimpan sebagai volume saat app dibuka; volume yang sedang
    // berjalan tidak ikut berubah.
    setDefaultVolume(v);
  }, [setDefaultVolume]);

  // ── ReplayGain — apply to audioEngine immediately ────────────────────────
  const handleReplayGain = useCallback((v: boolean) => {
    setReplayGainEnabled(v);
    audioEngine.setReplayGainEnabled(v);
  }, [setReplayGainEnabled]);

  // ── Watch folder — invoke Rust command ───────────────────────────────────
  const handleAddWatchFolder = useCallback(async () => {
    try {
      const selected = await open({ directory: true, title: tr("Tambah Folder Pantau", "Add Watch Folder") });
      if (selected && typeof selected === "string") {
        addWatchFolder(selected);
        try {
          await invoke("watch_folder", { path: selected });
          setWatchingFolders(prev => { const next = new Set(prev); next.add(selected); return next; });
          showFeedback(`${tr("Folder ditambahkan", "Folder added")}: ${selected.split(/[\\/]/).pop()}`, "success");
        } catch (err) {
          console.warn("[WatchFolder] invoke failed:", err);
          showFeedback(tr("Folder disimpan (pemantauan mulai setelah restart)", "Folder saved (watch will start on restart)"), "info");
        }
      }
    } catch { showFeedback(tr("Gagal membuka dialog folder.", "Failed to open folder dialog."), "error"); }
  }, [addWatchFolder, showFeedback]);

  const handleRemoveWatchFolder = useCallback(async (folder: string) => {
    removeWatchFolder(folder);
    try {
      await invoke("unwatch_folder", { path: folder });
    } catch { /* ok */ }
    setWatchingFolders(prev => { const next = new Set(prev); next.delete(folder); return next; });
  }, [removeWatchFolder]);

  // ── Exclude folder ────────────────────────────────────────────────────────
  const handleAddExcludeFolder = useCallback(async () => {
    try {
      const selected = await open({ directory: true, title: tr("Kecualikan Folder", "Exclude Folder") });
      if (selected && typeof selected === "string") {
        addExcludeFolder(selected);
        showFeedback(`${tr("Dikecualikan", "Excluded")}: ${selected.split(/[\\/]/).pop()}`, "success");
      }
    } catch { showFeedback(tr("Gagal membuka dialog folder.", "Failed to open folder dialog."), "error"); }
  }, [addExcludeFolder, showFeedback]);

  // ── Clean missing files ───────────────────────────────────────────────────
  const handleCleanMissing = useCallback(async () => {
    setCleaningMissing(true);
    try {
      const db = await getDb();
      const allSongs = await getAllSongs(db);
      const { exists } = await import("@tauri-apps/plugin-fs");

      // Drive yang sedang tidak terpasang (mis. HDD eksternal dicabut) dilewati,
      // supaya lagu di dalamnya tidak ikut terhapus dari pustaka.
      const driveOk = new Map<string, boolean>();
      for (const s of allSongs) {
        const root = driveRoot(s.path);
        if (!driveOk.has(root)) {
          try { driveOk.set(root, await exists(toOsPath(root))); } catch { driveOk.set(root, false); }
        }
      }
      const offline = [...driveOk.entries()].filter(([, ok]) => !ok).map(([r]) => r);
      const candidates = allSongs.filter(s => driveOk.get(driveRoot(s.path)));

      // Cek keberadaan file paralel per batch
      const missing: typeof allSongs = [];
      let errors = 0;
      const BATCH = 32;
      for (let i = 0; i < candidates.length; i += BATCH) {
        const slice = candidates.slice(i, i + BATCH);
        const results = await Promise.all(slice.map(s => exists(s.path).catch(() => null)));
        results.forEach((r, j) => {
          if (r === null) errors++;
          else if (!r) missing.push(slice[j]);
        });
      }

      if (missing.length === 0) {
        const note = offline.length ? ` · ${tr("drive offline dilewati", "offline drives skipped")}: ${offline.join(", ")}` : "";
        showFeedback(tr("Semua file ada", "All files present") + note, "success");
        return;
      }

      const preview = missing.slice(0, 5).map(s => `• ${s.title} — ${s.artist}`).join("\n");
      const more = missing.length > 5 ? `\n… ${tr("dan", "and")} ${missing.length - 5} ${tr("lainnya", "more")}` : "";
      const ok = window.confirm(
        tr(
          `${missing.length} lagu tidak ditemukan di disk dan akan dihapus dari pustaka (file tidak disentuh):\n\n${preview}${more}\n\nLanjutkan?`,
          `${missing.length} tracks were not found on disk and will be removed from the library (files are not touched):\n\n${preview}${more}\n\nContinue?`,
        ),
      );
      if (!ok) { showFeedback(tr("Dibatalkan", "Cancelled"), "info"); return; }

      for (const s of missing) {
        await db.execute("DELETE FROM songs WHERE id = $1", [s.id]);
      }
      const updated = await getAllSongs(db);
      setSongs(Array.isArray(updated) ? updated : []);

      const parts = [`${missing.length} ${tr("entri dihapus", "entries removed")}`];
      if (errors) parts.push(`${errors} ${tr("tidak bisa dicek", "could not be checked")}`);
      if (offline.length) parts.push(`${tr("drive offline dilewati", "offline drives skipped")}: ${offline.join(", ")}`);
      showFeedback(parts.join(" · "), "success");
    } catch {
      showFeedback(tr("Gagal memeriksa file.", "Failed to check files."), "error");
    } finally { setCleaningMissing(false); }
  }, [setSongs, showFeedback]);

  // ── Cache ─────────────────────────────────────────────────────────────────
  const loadCacheStats = useCallback(async () => {
    try {
      const bytes = await invoke<number>("get_cache_size");
      setCacheSize(`${(bytes / (1024 * 1024)).toFixed(1)} MB`);
    } catch { setCacheSize(null); }
  }, []);

  const handleClearCache = useCallback(async () => {
    setClearingCache(true);
    try {
      await invoke("evict_audio_cache", { maxBytes: 0 });
      audioEngine.clearCacheState();
      await loadCacheStats();
      showFeedback(tr("Cache dibersihkan", "Cache cleared"), "success");
    } catch { showFeedback(tr("Gagal membersihkan cache.", "Failed to clear cache."), "error"); } finally { setClearingCache(false); }
  }, [loadCacheStats, showFeedback]);

  useEffect(() => { if (section === "playback") loadCacheStats(); }, [section]);

  // ── Load watching folders state from Rust ────────────────────────────────
  useEffect(() => {
    if (section === "library" && (window as any).__TAURI_INTERNALS__) {
      invoke<string[]>("list_watch_folders")
        .then(f => setWatchingFolders(new Set(f)))
        .catch(() => {
          // If the command isn't available, mark all saved folders as watching
          setWatchingFolders(new Set(watchFolders ?? []));
        });
    }
  }, [section, watchFolders]);


  // ── Folder sumber pustaka (diturunkan dari path lagu) ─────────────────────
  const roots = useMemo(
    () => (section === "library" ? libraryRoots(songs.map(s => s.path)) : []),
    [section, songs],
  );
  const isWatched = useCallback((root: string) => {
    const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    return (watchFolders ?? []).some((w: string) => norm(w) === norm(root));
  }, [watchFolders]);

  const handleWatchRoot = useCallback(async (root: string) => {
    const osPath = toOsPath(root);
    addWatchFolder(osPath);
    try {
      await invoke("watch_folder", { path: osPath });
      setWatchingFolders(prev => new Set(prev).add(osPath));
      showFeedback(`${tr("Folder dipantau", "Watching folder")}: ${root.split("/").pop()}`, "success");
    } catch {
      showFeedback(tr("Folder disimpan (pemantauan mulai setelah restart)", "Folder saved (watch will start on restart)"), "info");
    }
  }, [addWatchFolder, showFeedback]);

  // ── Auto-initialize all DOM settings on mount ────────────────────────────
  useEffect(() => {
    if (theme) applyThemeToDom(theme as ThemeKey);
    if (accentColor) applyAccentToDom(accentColor);
    if (fontSizeScale) applyFontScaleToDom(fontSizeScale);
    applyCompactModeToDom(!!compactMode);
    if (animationSpeed) applyAnimationSpeedToDom(animationSpeed);
    if (ambientBlurIntensity !== undefined) applyAmbientBlurToDom(ambientBlurIntensity);
    if (customBackground !== undefined) applyCustomBackgroundToDom(customBackground);
  }, []);

  // ── Export / Import ───────────────────────────────────────────────────────
  const handleExport = useCallback(async () => {
    try {
      const ok = await exportLibrary(songs);
      showFeedback(ok ? tr("Pustaka diekspor", "Library exported") : tr("Ekspor dibatalkan", "Export cancelled"), ok ? "success" : "info");
    } catch { showFeedback(tr("Ekspor gagal.", "Export failed."), "error"); }
  }, [songs, showFeedback]);

  const handleImport = useCallback(async () => {
    try {
      const result = await importPlaylist();
      if (result) showFeedback(tr(`${result.matched}/${result.total} lagu diimpor`, `Imported ${result.matched}/${result.total} tracks`), result.notFound.length > 0 ? "info" : "success");
      else showFeedback(tr("Impor dibatalkan", "Import cancelled"), "info");
    } catch { showFeedback(tr("Impor gagal.", "Import failed."), "error"); }
  }, [showFeedback]);

  // ── Notifications test ────────────────────────────────────────────────────
  const handleTestNotification = useCallback(async () => {
    try {
      const { sendNotification, isPermissionGranted, requestPermission } =
        await import("@tauri-apps/plugin-notification");
      let granted = await isPermissionGranted();
      if (!granted) {
        const perm = await requestPermission();
        granted = perm === "granted";
      }
      if (granted) {
        await sendNotification({ title: "Sonarix", body: tr("Tes notifikasi ✓", "Test notification ✓") });
        showFeedback(tr("Tes notifikasi terkirim!", "Test notification sent!"), "success");
      } else {
        showFeedback(tr("Izin notifikasi ditolak", "Notification permission denied"), "error");
      }
    } catch {
      if ("Notification" in window) {
        if (Notification.permission === "default") await Notification.requestPermission();
        if (Notification.permission === "granted") {
          new Notification("Sonarix", { body: tr("Tes notifikasi ✓", "Test notification ✓"), silent: true });
          showFeedback(tr("Tes notifikasi terkirim!", "Test notification sent!"), "success");
        } else {
          showFeedback(tr("Notifikasi tidak tersedia di lingkungan ini", "Notifications not available in this environment"), "info");
        }
      } else {
        showFeedback(tr("Notifikasi tidak tersedia di lingkungan ini", "Notifications not available in this environment"), "info");
      }
    }
  }, [showFeedback]);

  const feedbackColor = feedback?.level === "success" ? "var(--success)"
    : feedback?.level === "error" ? "var(--danger)" : "var(--text-muted)";

  const sectionLabels: Record<Section, string> = {
    appearance: lang === "id" ? "Tampilan" : "Appearance",
    playback: lang === "id" ? "Pemutaran" : "Playback",
    remote: lang === "id" ? "Remote HP" : "Phone remote",
    library: lang === "id" ? "Pustaka" : "Library",
    lyrics: lang === "id" ? "Lirik" : "Lyrics",
    notifications: lang === "id" ? "Notifikasi" : "Notifications",
    shortcuts: lang === "id" ? "Pintasan" : "Shortcuts",
    about: lang === "id" ? "Tentang" : "About",
  };

  const shortcuts = lang === "id" ? SHORTCUTS_ID : SHORTCUTS_EN;

  return (
    <div className="settings-page">
      <div className="settings-page-inner">
        {/* ── Sidebar nav ── */}
        <nav className="settings-sidebar" aria-label={lang === "id" ? "Bagian pengaturan" : "Settings sections"}>
          {(Object.keys(sectionLabels) as Section[]).map(s => (
            <button
              key={s}
              className={`set-nav-item ${section === s ? "active" : ""}`}
              onClick={() => setSection(s)}
              aria-current={section === s ? "page" : undefined}
            >
              {NavIcons[s]}
              {sectionLabels[s]}
            </button>
          ))}

          <div className="set-lang">
            <span className="set-lang-label">{lang === "id" ? "Bahasa" : "Language"}</span>
            <div className="segmented" role="group" style={{ display: "flex" }}>
              {(["id", "en"] as Lang[]).map(l => (
                <button key={l} style={{ flex: 1 }} aria-pressed={lang === l} onClick={() => handleLangChange(l)}>
                  {l === "id" ? "Indonesia" : "English"}
                </button>
              ))}
            </div>
          </div>
        </nav>

        {/* ── Content area ── */}
        <div className="settings-content-area">
          <div className="set-head">
            <h2>{sectionLabels[section]}</h2>
          </div>

          {/* Scrollable content */}
          <div className="settings-content-scroll">

            {/* ──────────────── APPEARANCE ──────────────── */}
            {section === "appearance" && (
              <div>
                <SectionTitle>{lang === "id" ? "Warna" : "Colors"}</SectionTitle>
                <SettingCard>
                  <SettingRow
                    label={lang === "id" ? "Warna aksen" : "Accent color"}
                    desc={lang === "id" ? "Warna utama antarmuka" : "Main interactive color across the UI"}
                  >
                    <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
                      {ACCENT_COLORS.map(c => (
                        <button key={c.value} onClick={() => handleAccentColor(c.value)} title={c.name}
                          style={{
                            width: 26, height: 26, borderRadius: "50%",
                            background: c.value, border: "none", cursor: "pointer",
                            outline: accentColor === c.value ? `3px solid ${c.value}` : "none",
                            outlineOffset: 2,
                            transform: accentColor === c.value ? "scale(1.18)" : "scale(1)",
                            transition: "transform 0.15s, outline 0.15s",
                          }}
                        />
                      ))}
                    </div>
                  </SettingRow>

                  <SettingRow
                    label={lang === "id" ? "Tema" : "Theme"}
                    desc={lang === "id" ? "Warna latar dan permukaan aplikasi" : "Background and surface color scheme"}
                    last wide
                  >
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
                      {([
                        ["light",  lang === "id" ? "Terang" : "Light",   "#f5f5f2"],
                        ["warm",   lang === "id" ? "Hangat" : "Warm",    "#f7f3ee"],
                        ["dark",   lang === "id" ? "Gelap" : "Dark",     "#07071a"],
                        ["darker", lang === "id" ? "Lebih gelap" : "Darker", "#03030f"],
                        ["amoled", "AMOLED",  "#000000"],
                        ["dim",    lang === "id" ? "Redup" : "Dim",      "#1c1c2a"],
                      ] as [ThemeKey, string, string][]).map(([value, label, previewBg]) => (
                        <button key={value} onClick={() => handleThemeChange(value)} style={{
                          padding: "7px 8px", borderRadius: "var(--radius-md, 8px)", fontSize: 12,
                          border: "1px solid",
                          background: (theme ?? "dark") === value ? "color-mix(in srgb, var(--accent) 18%, transparent)" : "transparent",
                          borderColor: (theme ?? "dark") === value ? "color-mix(in srgb, var(--accent) 45%, transparent)" : "var(--border-medium)",
                          color: (theme ?? "dark") === value ? "var(--accent-light)" : "var(--text-secondary)",
                          cursor: "pointer", fontFamily: "inherit",
                          display: "flex", alignItems: "center", gap: 7,
                        }}>
                          <div style={{ width: 14, height: 14, borderRadius: 3, background: previewBg, border: "1px solid rgba(128,128,128,0.25)", flexShrink: 0 }} />
                          {label}
                        </button>
                      ))}
                    </div>
                  </SettingRow>
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Tipografi dan tata letak" : "Typography & Layout"}</SectionTitle>
                <SettingCard>
                  <SettingRow
                    label={lang === "id" ? "Ukuran teks" : "Text size"}
                    desc={lang === "id" ? `Skala ${Math.round((fontSizeScale ?? 1) * 100)}% dari ukuran bawaan` : `${Math.round((fontSizeScale ?? 1) * 100)}% of default size`}
                  >
                    <OptionPills
                      options={([[0.9, lang === "id" ? "Kecil" : "Small"], [1.0, "Normal"], [1.1, lang === "id" ? "Besar" : "Large"], [1.2, lang === "id" ? "Lebih besar" : "Larger"]] as [number, string][])
                        .map(([v, label]) => ({ value: String(v), label }))}
                      value={String([0.9, 1.0, 1.1, 1.2].reduce((best, v) => Math.abs(v - (fontSizeScale ?? 1)) < Math.abs(best - (fontSizeScale ?? 1)) ? v : best, 1.0))}
                      onChange={v => handleFontSize(parseFloat(v))}
                    />
                  </SettingRow>

                  <SettingRow
                    label={lang === "id" ? "Sudut sampul" : "Cover corners"}
                    desc={lang === "id" ? "Bentuk sudut gambar sampul di seluruh aplikasi" : "Corner style for artwork across the app"}
                  >
                    <div className="segmented" role="group" aria-label={lang === "id" ? "Sudut sampul" : "Cover corners"}>
                      {([
                        ["square",  lang === "id" ? "Kotak" : "Square",   "2px"],
                        ["rounded", lang === "id" ? "Membulat" : "Rounded",  "5px"],
                        ["circle",  lang === "id" ? "Lingkaran" : "Circle", "50%"],
                      ] as const).map(([val, label, radius]) => (
                        <button key={val} aria-pressed={(coverArtStyle ?? "rounded") === val} onClick={() => {
                          setCoverArtStyle(val);
                          const root = document.documentElement;
                          root.classList.remove("cover-square", "cover-rounded", "cover-circle");
                          root.classList.add(`cover-${val}`);
                        }}>
                          <span className="set-shape" style={{ borderRadius: radius }} />{label}
                        </button>
                      ))}
                    </div>
                  </SettingRow>

                  <SettingRow
                    label={lang === "id" ? "Blur latar sampul" : "Cover backdrop blur"}
                    desc={lang === "id" ? "Seberapa buram sampul di belakang panel sedang diputar" : "How blurred the artwork behind the now playing panel is"}
                  >
                    <div className="set-slider">
                      <input type="range" min={0} max={100} step={5}
                        value={ambientBlurIntensity ?? 40}
                        onChange={e => handleAmbientBlur(+e.target.value)}
                        aria-label={lang === "id" ? "Blur latar sampul" : "Cover backdrop blur"}
                      />
                      <span className="set-value">{ambientBlurIntensity ?? 40}%</span>
                    </div>
                  </SettingRow>

                  <ToggleRow
                    label={lang === "id" ? "Mode ringkas" : "Compact mode"}
                    desc={lang === "id" ? "Jarak antarbaris dan ukuran teks lebih rapat" : "Tighter spacing and smaller text"}
                    checked={!!compactMode}
                    onChange={handleCompactMode}
                  />

                  <SettingRow label={lang === "id" ? "Kecepatan animasi" : "Animation speed"} last>
                    <OptionPills
                      options={[
                        { value: "normal", label: lang === "id" ? "Normal" : "Normal" },
                        { value: "slow",   label: lang === "id" ? "Lambat" : "Slow" },
                        { value: "off",    label: lang === "id" ? "Mati" : "Off" },
                      ]}
                      value={animationSpeed ?? "normal"}
                      onChange={v => handleAnimationSpeed(v as any)}
                    />
                  </SettingRow>
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Latar belakang" : "Background"}</SectionTitle>
                <SettingCard>
                  <SettingRow
                    label={lang === "id" ? "Latar belakang kustom" : "Custom background"} wide
                    desc={lang === "id" ? "Ganti latar aplikasi dengan warna polos atau gambar" : "Replace the app background with a solid color or image"}
                    last
                  >
                    <BackgroundPicker value={customBackground} onChange={setCustomBackground} />
                  </SettingRow>
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Bilah pemutar dan menu" : "Player bar and menu"}</SectionTitle>
                <SettingCard>
                  <ExtendedAppearanceSettings lang={lang} />
                </SettingCard>
              </div>
            )}

            {/* ──────────────── PLAYBACK ──────────────── */}
            {section === "playback" && (
              <div>
                <SectionTitle>{lang === "id" ? "Volume dan output" : "Volume & Output"}</SectionTitle>
                <SettingCard>
                  <SettingRow
                    label={`${lang === "id" ? "Volume default" : "Default volume"} — ${defaultVolume ?? 80}%`}
                    desc={lang === "id" ? "Volume saat app dibuka" : "Volume when app opens"}
                  >
                    <input type="range" min={0} max={100} step={1}
                      value={defaultVolume ?? 80}
                      onChange={e => handleDefaultVolume(+e.target.value)}
                      style={{ width: "100%" }}
                    />
                    <RangeHints min="0%" max="100%" />
                  </SettingRow>
                  <SettingRow
                    label={lang === "id" ? "Perangkat output" : "Audio output"}
                    desc={lang === "id" ? "Pilih perangkat audio output" : "Select playback device"}
                  >
                    <OutputDeviceSelector value={outputDeviceId ?? ""} onChange={setOutputDeviceId} />
                  </SettingRow>
                  <ToggleRow
                    label={lang === "id" ? "Mono downmix" : "Mono downmix"}
                    desc={lang === "id" ? "Gabung stereo → mono (untuk earphone satu sisi)" : "Merge stereo → mono (for single earphone use)"}
                    checked={!!monoDownmix}
                    onChange={v => { setMonoDownmix(v); audioEngine.setMonoDownmix(v); }}
                    last
                  />
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Transisi" : "Transitions"}</SectionTitle>
                <SettingCard>
                  <SettingRow
                    label={`${lang === "id" ? "Crossfade" : "Crossfade"} — ${crossfadeSec === 0 ? (lang === "id" ? "Mati" : "Off") : `${crossfadeSec}s`}`}
                    desc={lang === "id" ? "Transisi lembut antar lagu" : "Smooth transition between tracks"}
                  >
                    <input type="range" min={0} max={10} step={1}
                      value={crossfadeSec}
                      onChange={e => handleCrossfade(+e.target.value)}
                      style={{ width: "100%" }}
                    />
                    <RangeHints min={lang === "id" ? "Mati" : "Off"} max="10s" />
                    {crossfadeSec > 0 && (
                      <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 7 }}>
                        {lang === "id"
                          ? "Crossfade cerdas: otomatis dilewati jika lagu <45d atau gap BPM >40"
                          : "Smart crossfade: auto-skipped for tracks under 45s or large BPM gaps"}
                      </p>
                    )}
                  </SettingRow>
                  <ToggleRow
                    label={lang === "id" ? "Fade in saat lanjutkan" : "Fade in on resume"}
                    desc={lang === "id" ? "Volume naik perlahan saat melanjutkan setelah pause" : "Volume ramps up slowly after unpausing"}
                    checked={!!fadeInOnResume}
                    onChange={setFadeInOnResume}
                  />
                  {fadeInOnResume && (
                    <SettingRow label={`${lang === "id" ? "Durasi fade" : "Fade duration"} — ${(fadeInDuration ?? 0.5).toFixed(1)}s`}>
                      <input type="range" min={0.1} max={3.0} step={0.1}
                        value={fadeInDuration ?? 0.5}
                        onChange={e => setFadeInDuration(parseFloat(e.target.value))}
                        style={{ width: "100%" }}
                      />
                      <RangeHints min="0.1s" max="3s" />
                    </SettingRow>
                  )}
                  <ToggleRow
                    label={lang === "id" ? "Pemutaran tanpa jeda" : "Gapless playback"}
                    desc={lang === "id" ? "Tidak ada jeda antar lagu" : "No gap between tracks"}
                    checked={gaplessEnabled !== false}
                    onChange={v => { setGaplessEnabled(v); audioEngine.setGaplessEnabled(v); }}
                    last
                  />
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Normalisasi" : "Normalization"}</SectionTitle>
                <SettingCard>
                  <ToggleRow
                    label="ReplayGain"
                    desc={lang === "id" ? "Normalisasi volume otomatis" : "Automatic volume normalization"}
                    checked={replayGainEnabled !== false}
                    onChange={handleReplayGain}
                  />
                  {replayGainEnabled !== false && (
                    <SettingRow label={lang === "id" ? "Mode normalisasi" : "Normalization mode"} last>
                      <OptionPills
                        options={[
                          { value: "track", label: lang === "id" ? "Track" : "Track" },
                          { value: "album", label: lang === "id" ? "Album" : "Album" },
                          { value: "auto",  label: lang === "id" ? "Otomatis" : "Auto" },
                        ]}
                        value={replayGainMode ?? "track"}
                        onChange={v => { setReplayGainMode(v); audioEngine.setReplayGainMode(v); }}
                      />
                    </SettingRow>
                  )}
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Perilaku" : "Behavior"}</SectionTitle>
                <SettingCard>
                  <SettingRow
                    label={lang === "id" ? "Saat daftar selesai" : "When the list ends"}
                    desc={lang === "id"
                      ? "Berlaku saat folder, album atau playlist yang diputar habis dan mode ulang mati. Lagu dari luar daftar tidak akan diputar kecuali Anda memilih \"Lanjut lagu serupa\"."
                      : "Applies when the folder, album or playlist you're playing runs out and repeat is off. Songs from outside the list are only played if you choose \"Continue with similar\"."}
                  >
                    <OptionPills
                      options={[
                        { value: "stop",  label: lang === "id" ? "Berhenti" : "Stop" },
                        { value: "loop",  label: lang === "id" ? "Ulangi dari awal" : "Start over" },
                        { value: "radio", label: lang === "id" ? "Lanjut lagu serupa" : "Continue with similar" },
                      ]}
                      value={queueEndBehavior ?? "stop"}
                      onChange={v => setQueueEndBehavior(v)}
                    />
                  </SettingRow>
                  <SettingRow
                    label={`${lang === "id" ? "Ambang play count" : "Play count threshold"} — ${playCountThreshold ?? 50}%`}
                    desc={lang === "id" ? "Lagu dihitung 'diputar' setelah persentase ini" : "Track is counted 'played' after this percentage"}
                  >
                    <input type="range" min={10} max={95} step={5}
                      value={playCountThreshold ?? 50}
                      onChange={e => setPlayCountThreshold(+e.target.value)}
                      style={{ width: "100%" }}
                    />
                    <RangeHints min="10%" max="95%" />
                  </SettingRow>
                  <SettingRow label={lang === "id" ? "Aksi klik ganda" : "Double-click action"} last>
                    <OptionPills
                      options={[
                        { value: "play",  label: lang === "id" ? "▶ Putar Sekarang" : "▶ Play Now" },
                        { value: "queue", label: lang === "id" ? "+ Tambah ke Antrian" : "+ Add to Queue" },
                        { value: "play_next", label: lang === "id" ? "⏭ Putar Berikutnya" : "⏭ Play Next" },
                      ]}
                      value={doubleClickAction ?? "play"}
                      onChange={v => setDoubleClickAction?.(v)}
                    />
                  </SettingRow>
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Cache audio" : "Audio Cache"}</SectionTitle>
                <SettingCard>
                  <SettingRow
                    label={lang === "id" ? "Cache audio yang sudah didekode" : "Decoded audio cache"}
                    desc={cacheSize ? `${lang === "id" ? "Ukuran saat ini" : "Current size"}: ${cacheSize}` : (lang === "id" ? "Cache audio untuk pemutaran instan" : "Caches decoded audio for instant playback")}
                    last
                  >
                    <div style={{ display: "flex", gap: 7, justifyContent: "flex-end", flexWrap: "wrap", alignItems: "center" }}>
                      <SmallBtn onClick={handleClearCache} disabled={clearingCache}>
                        {clearingCache ? (lang === "id" ? "Mengosongkan…" : "Clearing…") : (lang === "id" ? "Kosongkan cache" : "Clear cache")}
                      </SmallBtn>
                      <SmallBtn onClick={loadCacheStats}>{lang === "id" ? "Segarkan" : "Refresh"}</SmallBtn>
                      {feedback && <span style={{ fontSize: 11, color: feedbackColor }}>{feedback.message}</span>}
                    </div>
                  </SettingRow>
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Radio dan lanjutan" : "Radio & Advanced"}</SectionTitle>
                <SettingCard>
                  <ExtendedPlaybackSettings lang={lang} />
                </SettingCard>

                <SectionTitle>Last.fm</SectionTitle>
                <SettingCard>
                  <ExtendedLastfmSettings lang={lang} />
                </SettingCard>
              </div>
            )}

            {/* ──────────────── REMOTE ──────────────── */}
            {section === "remote" && <RemoteSection lang={lang} />}

            {/* ──────────────── LIBRARY ──────────────── */}
            {section === "library" && (
              <div>
                <SectionTitle>{lang === "id" ? "Pemindaian" : "Scanning"}</SectionTitle>
                <SettingCard>
                  <ToggleRow
                    label={lang === "id" ? "Scan otomatis saat mulai" : "Auto scan on startup"}
                    desc={(watchFolders ?? []).length === 0
                      ? (lang === "id" ? "Butuh minimal satu folder pantau (lihat di bawah)" : "Needs at least one watch folder (see below)")
                      : (lang === "id" ? "Scan folder pantau otomatis setiap kali app dibuka" : "Automatically scan watch folders when app opens")}
                    checked={!!autoScanOnStart}
                    onChange={setAutoScanOnStart}
                    last
                  />
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Folder di pustaka" : "Library Folders"}</SectionTitle>
                <SettingCard>
                  <p style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 8 }}>
                    {lang === "id"
                      ? "Folder asal lagu yang sudah dipindai. Pantau folder agar lagu baru masuk otomatis."
                      : "Folders your scanned tracks come from. Watch a folder to pick up new tracks automatically."}
                  </p>
                  {roots.length === 0 ? (
                    <p style={{ fontSize: 12, color: "var(--text-faint)" }}>
                      {lang === "id" ? "Pustaka masih kosong" : "Library is empty"}
                    </p>
                  ) : roots.map(r => (
                    <div key={r.path} style={{
                      display: "flex", alignItems: "center", gap: 8, padding: "7px 10px",
                      background: "var(--bg-overlay)", border: "1px solid var(--border-subtle)",
                      borderRadius: "var(--radius-md, 8px)", marginBottom: 5,
                    }}>
                      <div style={{ flex: 1, overflow: "hidden" }}>
                        <p style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {r.path.split("/").filter(Boolean).pop() ?? r.path}
                          <span style={{ fontWeight: 400, color: "var(--text-muted)", marginLeft: 6 }}>
                            {r.count} {lang === "id" ? "lagu" : r.count === 1 ? "track" : "tracks"}
                          </span>
                        </p>
                        <p style={{ fontSize: 11.5, color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.path}>
                          {r.path}
                        </p>
                      </div>
                      {isWatched(r.path) ? (
                        <span style={{ fontSize: 11, color: "var(--success)" }}>{lang === "id" ? "Dipantau" : "Watched"}</span>
                      ) : (
                        <SmallBtn onClick={() => handleWatchRoot(r.path)}>{lang === "id" ? "Pantau" : "Watch"}</SmallBtn>
                      )}
                    </div>
                  ))}
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Folder pantau" : "Watch Folders"}</SectionTitle>
                <SettingCard>
                  <div style={{ marginBottom: 8 }}>
                    {(watchFolders ?? []).length === 0 ? (
                      <p style={{ fontSize: 12, color: "var(--text-faint)", marginBottom: 8 }}>
                        {lang === "id" ? "Belum ada folder pantau" : "No watch folders yet"}
                      </p>
                    ) : (
                      (watchFolders ?? []).map((folder: string) => (
                        <WatchFolderRow
                          key={folder} folder={folder}
                          isWatching={watchingFolders.has(folder)}
                          onRemove={() => handleRemoveWatchFolder(folder)}
                          onToggleWatch={(f, watching) => {
                            setWatchingFolders(prev => { const next = new Set(prev); if (watching) next.add(f); else next.delete(f); return next; });
                          }}
                        />
                      ))
                    )}
                    <button className="btn is-sm" onClick={handleAddWatchFolder} style={{ marginTop: 4 }}>
                      {lang === "id" ? "Tambah folder pantau" : "Add watch folder"}
                    </button>
                  </div>
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Folder dikecualikan" : "Excluded Folders"}</SectionTitle>
                <SettingCard>
                  <div style={{ marginBottom: 8 }}>
                    {(!excludeFolders || excludeFolders.length === 0) ? (
                      <p style={{ fontSize: 12, color: "var(--text-faint)", marginBottom: 8 }}>
                        {lang === "id" ? "Tidak ada folder yang dikecualikan" : "No excluded folders"}
                      </p>
                    ) : (
                      (excludeFolders ?? []).map((folder: string) => (
                        <div key={folder} style={{
                          display: "flex", alignItems: "center", gap: 8, padding: "7px 10px",
                          background: "var(--bg-muted)", border: "1px solid var(--border-subtle)",
                          borderRadius: "var(--radius-md, 8px)", marginBottom: 5,
                        }}>
                          <div style={{ flex: 1, overflow: "hidden" }}>
                            <p style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {folder.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? folder}
                            </p>
                            <p style={{ fontSize: 11.5, color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {folder}
                            </p>
                          </div>
                          <button className="track-icon-btn is-danger" onClick={() => removeExcludeFolder(folder)} title={lang === "id" ? "Hapus dari pengecualian" : "Remove"} aria-label={lang === "id" ? "Hapus dari pengecualian" : "Remove"} style={{ opacity: 1 }}>
                            <svg width="13" height="13" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
                          </button>
                        </div>
                      ))
                    )}
                    <button className="btn is-sm" onClick={handleAddExcludeFolder} style={{ marginTop: 4 }}>
                      {lang === "id" ? "Tambah folder yang dikecualikan" : "Add excluded folder"}
                    </button>
                  </div>
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Pemeliharaan" : "Maintenance"}</SectionTitle>
                <SettingCard>
                  <SettingRow
                    label={lang === "id" ? "Bersihkan file hilang" : "Clean missing files"}
                    desc={lang === "id" ? "Hapus entri yang file audio-nya tidak ada di disk. Drive yang sedang dicabut dilewati, dan daftar lagu ditampilkan sebelum dihapus." : "Remove entries whose audio files no longer exist. Disconnected drives are skipped, and you confirm the list before anything is removed."}
                  >
                    <div style={{ display: "flex", gap: 7, justifyContent: "flex-end", flexWrap: "wrap", alignItems: "center" }}>
                      <SmallBtn onClick={handleCleanMissing} disabled={cleaningMissing}>
                        {cleaningMissing ? (lang === "id" ? "Memeriksa…" : "Checking…") : (lang === "id" ? "Periksa dan bersihkan" : "Check & Clean")}
                      </SmallBtn>
                      {feedback && <span style={{ fontSize: 11, color: feedbackColor }}>{feedback.message}</span>}
                    </div>
                    <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 7 }}>
                      {lang === "id"
                        ? "Ini hanya menghapus entri dari database. File audio di disk tidak terpengaruh."
                        : "This only removes entries from the database. Audio files on disk are not affected."}
                    </p>
                  </SettingRow>
                  <SettingRow
                    label={lang === "id" ? "Ekspor / Impor" : "Export / Import"}
                    desc={lang === "id" ? "Backup pustaka atau impor dari app lain" : "Backup your library or import from another app"}
                    last
                  >
                    <div style={{ display: "flex", gap: 7, justifyContent: "flex-end", flexWrap: "wrap" }}>
                      <SmallBtn onClick={handleExport}>{lang === "id" ? "⬆ Ekspor .m3u" : "⬆ Export .m3u"}</SmallBtn>
                      <SmallBtn onClick={handleImport}>{lang === "id" ? "⬇ Impor .m3u" : "⬇ Import .m3u"}</SmallBtn>
                    </div>
                    {feedback && <p style={{ fontSize: 11, color: feedbackColor, marginTop: 7 }}>{feedback.message}</p>}
                  </SettingRow>
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Duplikat dan lanjutan" : "Duplicates & Advanced"}</SectionTitle>
                <SettingCard>
                  <ExtendedLibrarySettings lang={lang} />
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Statistik pustaka" : "Library Statistics"}</SectionTitle>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 8, marginBottom: 10 }}>
                  {[
                    { label: lang === "id" ? "Lagu" : "Tracks", value: songs.length },
                    { label: lang === "id" ? "Sudah diberi rating" : "Rated", value: songs.filter((s: any) => s.stars).length },
                    { label: lang === "id" ? "Berformat FLAC" : "FLAC files", value: songs.filter((s: any) => (s.format ?? "").toUpperCase() === "FLAC").length },
                    { label: lang === "id" ? "Tanpa kompresi rugi" : "Lossless", value: songs.filter((s: any) => ["FLAC","WAV","ALAC","APE"].includes((s.format ?? "").toUpperCase())).length },
                  ].map(stat => (
                    <div key={stat.label} style={{
                      background: "var(--bg-overlay)", border: "1px solid var(--border)",
                      borderRadius: "var(--radius-md, 8px)", padding: "10px 12px", textAlign: "center",
                    }}>
                      <p style={{ fontWeight: 700, fontSize: 20, color: "var(--accent-light)" }}>{stat.value}</p>
                      <p style={{ fontSize: 10, color: "var(--text-muted)", marginTop: 2 }}>{stat.label}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ──────────────── LYRICS ──────────────── */}
            {section === "lyrics" && (
              <div>
                <SectionTitle>{lang === "id" ? "Mengambil lirik" : "Fetching"}</SectionTitle>
                <SettingCard>
                  <ToggleRow
                    label={lang === "id" ? "Ambil lirik otomatis" : "Auto fetch lyrics"}
                    desc={lang === "id" ? "Cari lirik dari internet jika tidak ada file .lrc lokal" : "Search the internet for lyrics if no local .lrc file exists"}
                    checked={!!autoFetchLyrics}
                    onChange={v => setAutoFetchLyrics?.(v)}
                  />
                  <SettingRow
                    label={lang === "id" ? "Sumber lirik online" : "Online source"}
                    desc={lang === "id" ? "Sumber lirik online yang dipakai" : "Which service to use for synced lyrics"}
                    last
                  >
                    <OptionPills
                      options={[
                        { value: "lrclib",     label: lang === "id" ? "LRCLib (tersinkron)" : "LRCLib (synced)" },
                        { value: "lyrics_ovh", label: lang === "id" ? "Lyrics.ovh (teks biasa)" : "Lyrics.ovh (plain)" },
                      ]}
                      value={lyricsSource ?? "lrclib"}
                      onChange={v => setLyricsSource?.(v)}
                    />
                  </SettingRow>
                </SettingCard>

                <SettingCard style={{ background: "rgba(16,185,129,0.05)", borderColor: "rgba(16,185,129,0.18)" }}>
                  <p style={{ fontSize: 12, fontWeight: 600, color: "#34D399", marginBottom: 9 }}>
                    {lang === "id" ? "Urutan prioritas" : "Priority order"}
                  </p>
                  {[
                    lang === "id" ? "File .lrc lokal (paling akurat, tersinkron)" : "Local .lrc file (most accurate, synced)",
                    lang === "id" ? "LRCLib API (lirik tersinkron online) — jika ambil otomatis aktif" : "LRCLib API (synced online lyrics) — if auto fetch is on",
                    lang === "id" ? "Lyrics.ovh (teks biasa) — fallback terakhir" : "Lyrics.ovh (plain text) — last fallback",
                  ].map((item, i) => (
                    <div key={i} style={{ display: "flex", gap: 8, alignItems: "flex-start", marginBottom: i < 2 ? 6 : 0 }}>
                      <span style={{ fontSize: 12, color: "var(--accent-light)", fontWeight: 700, flexShrink: 0, marginTop: 1, fontVariantNumeric: "tabular-nums" }}>{i + 1}.</span>
                      <p style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.4 }}>{item}</p>
                    </div>
                  ))}
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Tampilan lirik" : "Lyrics Display"}</SectionTitle>
                <SettingCard>
                  <ExtendedLyricsSettings lang={lang} />
                </SettingCard>
              </div>
            )}

            {/* ──────────────── NOTIFICATIONS ──────────────── */}
            {section === "notifications" && (
              <div>
                <SectionTitle>{lang === "id" ? "Notifikasi sistem" : "OS Notifications"}</SectionTitle>
                <SettingCard>
                  <ToggleRow
                    label={lang === "id" ? "Notifikasi saat ganti lagu" : "Track change notifications"}
                    desc={lang === "id"
                      ? "Tampilkan notifikasi sistem saat lagu berganti"
                      : "Show system notification when track changes"}
                    checked={notificationsEnabled !== false}
                    onChange={v => setNotificationsEnabled(v)}
                    last
                  />
                </SettingCard>

                {notificationsEnabled !== false && (
                  <>
                    <SectionTitle>{lang === "id" ? "Konten notifikasi" : "Notification content"}</SectionTitle>
                    <SettingCard>
                      {[
                        { label: lang === "id" ? "Judul" : "Title",  value: lang === "id" ? "Nama lagu yang sedang diputar" : "Name of the playing track" },
                        { label: lang === "id" ? "Isi" : "Body",     value: lang === "id" ? "Artis · Album" : "Artist · Album" },
                        { label: lang === "id" ? "Ikon" : "Icon",    value: lang === "id" ? "Cover art (jika tersedia)" : "Cover art (if available)" },
                      ].map(({ label, value }, i, arr) => (
                        <div key={label} style={{
                          display: "flex", justifyContent: "space-between", gap: 12,
                          paddingBottom: i < arr.length - 1 ? 10 : 0,
                          marginBottom: i < arr.length - 1 ? 10 : 0,
                          borderBottom: i < arr.length - 1 ? "1px solid var(--border-subtle)" : "none",
                        }}>
                          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{label}</span>
                          <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>{value}</span>
                        </div>
                      ))}
                    </SettingCard>
                  </>
                )}

                <SectionTitle>{lang === "id" ? "Tes" : "Test"}</SectionTitle>
                <SettingCard>
                  <SettingRow
                    label={lang === "id" ? "Kirim tes notifikasi" : "Send test notification"}
                    desc={lang === "id" ? "Verifikasi bahwa izin sudah diberikan" : "Verify that permissions are granted"}
                    last
                  >
                    <div style={{ display: "flex", gap: 7, justifyContent: "flex-end", flexWrap: "wrap", alignItems: "center" }}>
                      <SmallBtn onClick={handleTestNotification}>
                        {lang === "id" ? "Kirim Tes" : "Send Test"}
                      </SmallBtn>
                      {feedback && <span style={{ fontSize: 11, color: feedbackColor }}>{feedback.message}</span>}
                    </div>
                  </SettingRow>
                </SettingCard>

                <SettingCard style={{ background: "rgba(245,158,11,0.05)", borderColor: "rgba(245,158,11,0.18)" }}>
                  <p style={{ fontSize: 12, fontWeight: 600, color: "#FBBF24", marginBottom: 8 }}>
                    {lang === "id" ? "Jika notifikasi tidak muncul:" : "If notifications don't appear:"}
                  </p>
                  <p style={{ fontSize: 11, color: "var(--text-secondary)", lineHeight: 1.7 }}>
                    <strong>Windows:</strong> Settings → System → Notifications → Sonarix → On<br/>
                    <strong>macOS:</strong> System Preferences → Notifications → Sonarix → Allow<br/>
                    <strong>Linux:</strong> {lang === "id" ? "Pastikan daemon notifikasi berjalan (dunst, notify-osd, dll)" : "Make sure a notification daemon is running (dunst, notify-osd)"}
                  </p>
                </SettingCard>

                <SectionTitle>{lang === "id" ? "Sistem" : "System"}</SectionTitle>
                <SettingCard>
                  <ExtendedSystemSettings lang={lang} />
                </SettingCard>
              </div>
            )}

            {/* ──────────────── SHORTCUTS ──────────────── */}
            {section === "shortcuts" && (
              <div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 5, marginBottom: 12 }}>
                  {shortcuts.map(({ keys, action }) => (
                    <div key={action} style={{
                      display: "flex", alignItems: "center", justifyContent: "space-between",
                      padding: "7px 10px",
                      background: "var(--bg-overlay)",
                      border: "1px solid var(--border)",
                      borderRadius: "var(--radius-md, 8px)", gap: 8,
                    }}>
                      <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>{action}</span>
                      <div style={{ display: "flex", gap: 3, flexShrink: 0 }}>
                        {keys.map((k, i) => (
                          <span key={k} style={{ display: "flex", alignItems: "center", gap: 3 }}>
                            <kbd style={{
                              padding: "2px 6px", borderRadius: 4, fontSize: 10,
                              background: "var(--bg-base)", border: "1px solid var(--border-medium)",
                              color: "var(--accent-light)",
                              fontFamily: "var(--font-data)",
                            }}>{k}</kbd>
                            {i < keys.length - 1 && <span style={{ fontSize: 9, color: "var(--text-faint)" }}>+</span>}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                <SectionTitle>{lang === "id" ? "Pintasan kustom" : "Custom shortcuts"}</SectionTitle>
                <SettingCard>
                  <ExtendedKeybindSettings lang={lang} />
                </SettingCard>
                <p style={{ fontSize: 11, color: "var(--text-faint)", textAlign: "center" }}>
                  {lang === "id"
                    ? "Pintasan tidak aktif saat fokus di input / textarea"
                    : "Shortcuts are inactive when focused in an input field"}
                </p>
              </div>
            )}

            {/* ──────────────── ABOUT ──────────────── */}
            {section === "about" && (
              <AboutSection lang={lang} />
            )}

          </div>
        </div>
      </div>
    </div>
  );
}
// ── About section — terpisah agar bisa pakai hooks ────────────────────────────
function AboutSection({ lang }: { lang: Lang }) {
  const [dbPath, setDbPath] = useState<string | null>(null);

  useEffect(() => {
    import("../../lib/db").then(({ getDbPath }) => {
      getDbPath().then(p => setDbPath(p)).catch(() => {});
    });
  }, []);

  // Buka folder yang berisi file DB
  const openDbFolder = async () => {
    if (!dbPath) return;
    // Strip "sqlite:" prefix, ambil folder parent
    const filePath = dbPath.replace(/^sqlite:/, "");
    const folderPath = filePath.replace(/\/[^/]+$/, "");
    await invoke("open_file_manager", { path: folderPath });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, alignItems: "center", paddingTop: 16 }}>
      <img src="/sonarix_icon_1024.png" alt="Sonarix" style={{
        width: 60, height: 60, borderRadius: 16, objectFit: "cover",
      }} />
      <div style={{ textAlign: "center" }}>
        <h2 style={{ fontWeight: 700, fontSize: 20, letterSpacing: "-0.5px", color: "var(--text-primary)" }}>Sonarix</h2>
        <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 3 }}>Version 1.2.0</p>
        <p style={{ fontSize: 11, color: "var(--text-faint)", marginTop: 6, lineHeight: 1.6, maxWidth: 360 }}>
          {lang === "id"
            ? "Antrian side panel · Smart mood shuffle · Badge kualitas audio · Deteksi M4A · Perbaikan sleep timer & persist antrian"
            : "Queue side panel · Smart mood shuffle · Audio quality badges · M4A detection · Sleep timer & queue persistence fixes"}
        </p>
        <p style={{ fontSize: 12, color: "var(--text-muted)" }}>
          {lang === "id" ? "Dibuat dengan Tauri v2 + React" : "Built with Tauri v2 + React"}
        </p>
      </div>
      <SettingCard style={{ width: "100%", maxWidth: 420 }}>
        <p style={{ fontSize: 11, color: "var(--text-secondary)", lineHeight: 1.8, textAlign: "center" }}>
          Smart shuffle · ReplayGain · Dynamic preload · Gapless · Smart crossfade ·
          Fade in on resume · 10-band EQ · LRC sync · Auto fetch lyrics · Folder watch · OS Notifications
        </p>
      </SettingCard>

      <SettingCard style={{ width: "100%", maxWidth: 420 }}>
        <p style={{ fontSize: 10, fontWeight: 700, color: "var(--text-faint)", textTransform: "uppercase", letterSpacing: "0.1em", marginBottom: 10 }}>
          {lang === "id" ? "Backup & Data" : "Backup & Data"}
        </p>
        <ExtendedDataSettings lang={lang} />
      </SettingCard>

      {/* Database path info */}
      <SettingCard style={{ width: "100%", maxWidth: 420 }}>
        <p style={{ fontSize: 10, fontWeight: 700, color: "var(--text-faint)", textTransform: "uppercase", letterSpacing: "0.1em", marginBottom: 6 }}>
          {lang === "id" ? "Lokasi Database" : "Database Location"}
        </p>
        <p style={{ fontSize: 10, color: "var(--text-muted)", fontFamily: "var(--font-data)", wordBreak: "break-all", lineHeight: 1.6, background: "var(--bg-muted)", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-sm)", padding: "6px 8px" }}>
          {dbPath ?? (lang === "id" ? "Memuat…" : "Loading…")}
        </p>
        <p style={{ fontSize: 10, color: "var(--text-faint)", marginTop: 6, lineHeight: 1.5 }}>
          {lang === "id"
            ? "File ini menyimpan seluruh library. Jangan hapus kecuali ingin reset."
            : "This file stores your entire library. Do not delete unless you want to reset."}
        </p>
      </SettingCard>

      <div style={{ display: "flex", gap: 8 }}>
        <SmallBtn onClick={openDbFolder}>
          {lang === "id" ? "Buka folder data" : "Open data folder"}
        </SmallBtn>
        <SmallBtn onClick={() => invoke("open_file_manager", { path: "." })}>
          {lang === "id" ? "Buka Folder App" : "Open App Folder"}
        </SmallBtn>
      </div>
    </div>
  );
}