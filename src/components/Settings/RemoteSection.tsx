/** Pengaturan "Remote HP": menyalakan remote, menghubungkan HP lewat QR, dan melihat HP yang terhubung. */
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useSettingsStore } from "../../store";
import type { Lang } from "../../lib/i18n";
import { SectionTitle, SettingCard, SettingRow, ToggleRow } from "./SettingsPanel";

interface Device { id: string; name: string; connected: boolean }
interface Status {
  enabled: boolean; running: boolean; port: number; name: string;
  addresses: string[]; devices: Device[]; error: string | null;
}
interface Code { svg: string; until: number; known: string[] }

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

export default function RemoteSection({ lang }: { lang: Lang }) {
  const tr = (id: string, en: string) => (lang === "id" ? id : en);
  const closeToTray = useSettingsStore(s => s.closeToTray);
  const [status, setStatus] = useState<Status | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<Code | null>(null);
  const [left, setLeft] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [name, setName] = useState("");
  const editing = useRef(false);

  const call = useCallback(async (command: string, args?: Record<string, unknown>) => {
    setFailure(null);
    try { setStatus(await invoke<Status>(command, args)); }
    catch (e) { setFailure(String(e)); }
  }, []);

  useEffect(() => {
    let stopped = false;
    let unlisten: (() => void) | null = null;
    listen<Status>("remote:status", e => setStatus(e.payload))
      .then(stop => { if (stopped) stop(); else unlisten = stop; })
      .catch(() => {});
    void call("remote_status");
    return () => { stopped = true; unlisten?.(); };
  }, [call]);

  useEffect(() => { if (status && !editing.current) setName(status.name); }, [status]);

  // QR ditutup saat HP baru masuk atau remote berhenti.
  useEffect(() => {
    if (!code || !status) return;
    const added = status.devices.find(d => !code.known.includes(d.id));
    if (added) { setCode(null); setNote(tr(`${added.name} terhubung`, `${added.name} connected`)); }
    else if (!status.running) setCode(null);
  }, [status, code]);

  useEffect(() => {
    if (!code) return;
    const tick = () => {
      const sec = Math.max(0, Math.ceil((code.until - Date.now()) / 1000));
      setLeft(sec);
      if (sec === 0) { setCode(null); setNote(tr("Kode sudah kedaluwarsa", "The code has expired")); }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [code]);

  if (!status) return failure ? <p className="remote-alert" role="alert">{failure}</p> : null;

  const toggle = async (enabled: boolean) => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    await call("remote_set_enabled", { enabled });
    setBusy(false);
  };
  const addPhone = async () => {
    setNote(null);
    setFailure(null);
    try {
      const c = await invoke<{ svg: string; expiresIn: number }>("remote_new_code");
      setLeft(c.expiresIn);
      setCode({ svg: c.svg, until: Date.now() + c.expiresIn * 1000, known: status.devices.map(d => d.id) });
    } catch (e) { setFailure(String(e)); }
  };
  const saveName = () => {
    editing.current = false;
    const next = name.trim();
    if (next && next !== status.name) void call("remote_set_name", { name: next });
    else setName(status.name);
  };

  const problem = failure ?? (status.error === "ports-busy"
    ? tr("Remote tidak bisa menyala karena port 47820–47829 sedang dipakai.", "The remote can't start because ports 47820–47829 are in use.")
    : status.error);

  return (
    <div>
      <SettingCard>
        <ToggleRow
          label={tr("Remote HP", "Phone remote")}
          desc={tr(
            "Atur lagu di PC ini dari Sonarix di HP. HP dan PC harus memakai WiFi atau jaringan yang sama.",
            "Control music on this PC from Sonarix on your phone. Both must be on the same network.",
          )}
          checked={status.enabled}
          onChange={toggle}
        />
        {status.running && (
          <SettingRow label={tr("Nama PC", "PC name")} desc={tr("Nama yang muncul di HP", "The name shown on your phone")}>
            <input
              className="input" value={name} maxLength={40} aria-label={tr("Nama PC", "PC name")}
              onFocus={() => { editing.current = true; }}
              onChange={e => setName(e.target.value)}
              onBlur={saveName}
              onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}
            />
          </SettingRow>
        )}
      </SettingCard>

      {problem && <p className="remote-alert" role="alert">{problem}</p>}
      {status.running && (
        <p className="remote-note">
          {tr(
            "Kalau Windows bertanya soal jaringan, izinkan juga jaringan publik. Tanpa itu HP tidak bisa menemukan PC.",
            "If Windows asks about network access, allow public networks too. Otherwise your phone can't find this PC.",
          )}
        </p>
      )}
      {status.enabled && !closeToTray && (
        <p className="remote-note">
          {tr(
            "Menutup jendela juga mematikan remote. Nyalakan Tutup ke system tray supaya remote tetap jalan.",
            "Closing the window also stops the remote. Turn on Close to tray to keep it running.",
          )}
        </p>
      )}

      {status.running && (
        <>
          <SectionTitle>{tr("HP yang terhubung", "Connected phones")}</SectionTitle>
          <SettingCard>
            {status.devices.map(d => (
              <div key={d.id} className="set-row is-inline">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="set-label">{d.name}</div>
                  <div className="set-desc">{d.connected ? tr("Tersambung", "Connected") : tr("Tidak tersambung", "Not connected")}</div>
                </div>
                <button
                  className="btn is-sm is-danger" aria-label={tr(`Hapus ${d.name}`, `Remove ${d.name}`)}
                  onClick={() => void call("remote_remove_device", { id: d.id })}
                >
                  {tr("Hapus", "Remove")}
                </button>
              </div>
            ))}
            {code ? (
              <div className="set-row remote-pair">
                <img
                  className="remote-qr" src={`data:image/svg+xml;utf8,${encodeURIComponent(code.svg)}`}
                  alt={tr("Kode QR untuk menghubungkan HP", "QR code to connect a phone")}
                />
                <div className="set-row-text">
                  <div className="set-label">{tr("Pindai dari Sonarix di HP", "Scan from Sonarix on your phone")}</div>
                  <div className="set-desc">
                    {tr("Buka Sonarix di HP, lalu pilih Pindai kode QR.", "Open Sonarix on your phone, then choose Scan QR code.")}
                  </div>
                  <div className="set-desc">{tr(`Berlaku ${clock(left)} lagi`, `Valid for ${clock(left)}`)}</div>
                </div>
              </div>
            ) : (
              <div className="set-row is-inline">
                <div className="set-desc" role="status" style={{ flex: 1 }}>
                  {note ?? (status.devices.length === 0
                    ? tr("Belum ada HP. Tambahkan dengan memindai kode QR.", "No phones yet. Add one by scanning a QR code.")
                    : "")}
                </div>
                <button className="btn is-sm is-primary" onClick={() => void addPhone()}>{tr("Tambah HP", "Add phone")}</button>
              </div>
            )}
          </SettingCard>
        </>
      )}
    </div>
  );
}
