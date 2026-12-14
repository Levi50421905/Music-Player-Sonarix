/**
 * KeyboardCheatsheet.tsx — v2 (Design Refresh)
 *
 * PERUBAHAN vs v1:
 *   [DESIGN] Semua warna pakai CSS variable
 *   [DESIGN] Card group lebih clean
 *   [DESIGN] Kbd element lebih readable
 */

import { useEffect, useState } from "react";

interface ShortcutGroup {
  group: string;
  items: { keys: string[]; action: string }[];
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    group: "Playback",
    items: [
      { keys: ["Space"],       action: "Play / Pause" },
      { keys: ["→"],           action: "Seek +5s" },
      { keys: ["←"],           action: "Seek -5s" },
      { keys: ["Ctrl","→"],    action: "Seek +30s" },
      { keys: ["Ctrl","←"],    action: "Seek -30s" },
      { keys: ["Shift","→"],   action: "Next track" },
      { keys: ["Shift","←"],   action: "Previous track" },
    ],
  },
  {
    group: "Volume",
    items: [
      { keys: ["↑"],  action: "Volume +5%" },
      { keys: ["↓"],  action: "Volume -5%" },
      { keys: ["M"],  action: "Mute / Unmute" },
    ],
  },
  {
    group: "Modes",
    items: [
      { keys: ["S"],  action: "Toggle shuffle" },
      { keys: ["R"],  action: "Cycle repeat" },
    ],
  },
  {
    group: "Interface",
    items: [
      { keys: ["F"],        action: "Focus search" },
      { keys: ["Ctrl","M"], action: "Mini player" },
      { keys: ["Ctrl","L"], action: "Toggle lyrics" },
      { keys: ["Ctrl","K"], action: "Command palette / search" },
      { keys: ["Ctrl","Q"], action: "Toggle queue panel" },
      { keys: ["Ctrl",","], action: "Open settings" },
      { keys: ["?"],        action: "This cheatsheet" },
    ],
  },
  {
    group: "Rating",
    items: [
      { keys: ["1"], action: "1 star (toggle)" },
      { keys: ["2"], action: "2 stars (toggle)" },
      { keys: ["3"], action: "3 stars (toggle)" },
      { keys: ["4"], action: "4 stars (toggle)" },
      { keys: ["5"], action: "5 stars (toggle)" },
    ],
  },
  {
    group: "Media keys",
    items: [
      { keys: ["⏯"], action: "Play / Pause" },
      { keys: ["⏭"], action: "Next track" },
      { keys: ["⏮"], action: "Previous track" },
    ],
  },
];

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function KeyboardCheatsheet({ open, onClose }: Props) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (open) { setVisible(true); }
    else { const t = setTimeout(() => setVisible(false), 220); return () => clearTimeout(t); }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  if (!visible && !open) return null;

  return (
    <div className="modal-backdrop" style={{ zIndex: 500, opacity: open ? 1 : 0, transition: "opacity 0.16s ease", pointerEvents: open ? undefined : "none" }} onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" style={{ width: "min(720px, 94vw)" }} onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <div style={{ flex: 1 }}>
            <div className="modal-title">Pintasan keyboard</div>
            <div className="modal-sub">Tekan <Kbd>?</Kbd> kapan saja untuk membuka daftar ini.</div>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Tutup">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </div>
        <div className="modal-body">
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", columnGap: 32, rowGap: 22 }}>
            {SHORTCUT_GROUPS.map(group => (
              <section key={group.group}>
                <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 6 }}>{group.group}</h3>
                {group.items.map(item => (
                  <div key={item.action} style={{
                    display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10,
                    padding: "7px 0", borderBottom: "1px solid var(--border-subtle)",
                  }}>
                    <span style={{ fontSize: 13.5, color: "var(--text-secondary)" }}>{item.action}</span>
                    <span style={{ display: "flex", gap: 4, flexShrink: 0 }}>
                      {item.keys.map(k => <Kbd key={k}>{k}</Kbd>)}
                    </span>
                  </div>
                ))}
              </section>
            ))}
          </div>
          <p style={{ marginTop: 18, fontSize: 12.5, color: "var(--text-muted)" }}>
            Pintasan tidak aktif saat sedang mengetik di kolom teks.
          </p>
        </div>
      </div>
    </div>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd style={{
      display: "inline-flex", alignItems: "center", justifyContent: "center",
      padding: "1px 7px", borderRadius: 5,
      fontSize: 12, fontFamily: "inherit", fontWeight: 600,
      background: "var(--bg-base)",
      border: "1px solid var(--border-medium)",
      borderBottomWidth: 2,
      color: "var(--text-primary)",
      minWidth: 22, lineHeight: 1.5,
    }}>
      {children}
    </kbd>
  );
}