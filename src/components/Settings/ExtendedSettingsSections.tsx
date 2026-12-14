/**
 * ExtendedSettingsSections.tsx — v1.2 additional settings UI
 */

import { useState, useMemo } from "react";
import { useSettingsStore, useLibraryStore, usePlayerStore } from "../../store";
import { findDuplicates } from "../../lib/duplicateDetection";
import { backupLibraryDb, restoreLibraryDb, exportListeningHistory, exportListeningHistoryCsv } from "../../lib/backupRestore";
import { toastSuccess, toastError, toastInfo } from "../Notification/ToastSystem";

function Toggle({ checked, onChange, label, desc }: { checked: boolean; onChange: (v: boolean) => void; label: string; desc?: string }) {
  return (
    <div className="set-row is-inline">
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="set-label">{label}</div>
        {desc && <div className="set-desc">{desc}</div>}
      </div>
      <button role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)} />
    </div>
  );
}

function SelectRow({ label, desc, value, options, onChange }: {
  label: string; desc?: string; value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <div className="set-row is-inline">
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="set-label">{label}</div>
        {desc && <div className="set-desc">{desc}</div>}
      </div>
      <select className="select" value={value} onChange={e => onChange(e.target.value)} aria-label={label}>
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

function NumberRow({ label, desc, value, min, max, step, onChange, suffix, format }: {
  label: string; desc?: string; value: number; min: number; max: number; step?: number;
  onChange: (v: number) => void; suffix?: string; format?: (v: number) => string;
}) {
  return (
    <div className="set-row is-inline">
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="set-label">{label}</div>
        {desc && <div className="set-desc">{desc}</div>}
      </div>
      <div className="set-slider" style={{ width: 280 }}>
        <input type="range" min={min} max={max} step={step ?? 1} value={value} aria-label={label}
          onChange={e => onChange(Number(e.target.value))} />
        <span className="set-value">{format ? format(value) : `${value}${suffix ?? ""}`}</span>
      </div>
    </div>
  );
}

const T = (lang: "id" | "en", id: string, en: string) => (lang === "id" ? id : en);

export function ExtendedPlaybackSettings({ lang }: { lang: "id" | "en" }) {
  const s = useSettingsStore() as any;
  return (
    <div>
      <SelectRow label={T(lang, "Sumber radio", "Radio source")}
        desc={T(lang, "Dari mana lagu diambil saat radio diputar", "Where radio picks its songs from")}
        value={s.radioSource ?? "smart_mood"} onChange={s.setRadioSource}
        options={[
          { value: "smart_mood", label: T(lang, "Sesuai suasana", "Smart mood") },
          { value: "smart", label: T(lang, "Acak cerdas", "Smart shuffle") },
          { value: "library", label: T(lang, "Seluruh pustaka", "Full library") },
          { value: "same_genre", label: lang === "id" ? "Genre sama" : "Same genre" },
          { value: "same_artist", label: lang === "id" ? "Artis sama" : "Same artist" },
        ]}
      />
      <Toggle checked={!!s.radioSmartEnabled} onChange={s.setRadioSmartEnabled}
        label={T(lang, "Radio cerdas", "Smart radio")}
        desc={T(lang, "Pilih lagu berikutnya dari suasana dan riwayat dengar, bukan acak murni", "Pick next songs from mood and listening history")} />
      <SelectRow label={T(lang, "Saat aplikasi dibuka", "On startup")}
        desc={T(lang, "Lagu terakhir selalu dimuat di posisi terakhir", "The last song is always restored at its last position")}
        value={s.resumeBehavior ?? "paused"} onChange={s.setResumeBehavior}
        options={[
          { value: "paused", label: T(lang, "Tunggu sampai diputar", "Stay paused") },
          { value: "auto_play", label: T(lang, "Langsung lanjut memutar", "Resume playing") },
        ]}
      />
      <NumberRow label={T(lang, "Kecepatan putar", "Playback speed")} value={s.defaultPlaybackSpeed ?? 1} min={0.5} max={2} step={0.1}
        onChange={s.setDefaultPlaybackSpeed} format={v => `${v.toFixed(1).replace(".", lang === "id" ? "," : ".")}×`} />
      <NumberRow label={T(lang, "Batas scrobble", "Scrobble threshold")}
        desc={T(lang, "Lagu dikirim ke Last.fm setelah diputar selama ini", "Send to Last.fm after this many seconds")}
        value={s.scrobbleThresholdSec ?? 30} min={10} max={120} step={5}
        onChange={s.setScrobbleThresholdSec} format={v => `${v} ${T(lang, "detik", "s")}`} />
      <NumberRow label={T(lang, "Lagu yang disiapkan", "Preloaded songs")}
        desc={T(lang, "Berapa lagu berikutnya dimuat lebih dulu supaya pergantian lagu cepat", "How many upcoming songs are loaded ahead")}
        value={s.preloadDepth ?? 3} min={0} max={10}
        onChange={s.setPreloadDepth} />
      <Toggle checked={!!s.skipSilence} onChange={s.setSkipSilence} label={T(lang, "Lewati bagian sunyi", "Skip silence")}
        desc={T(lang, "Lompati hening di awal dan akhir lagu (masih uji coba)", "Skip silent intros and outros (experimental)")} />
      <Toggle checked={!!s.eqPresetPerMood} onChange={s.setEqPresetPerMood}
        label={T(lang, "Equalizer ikut suasana", "EQ follows mood")}
        desc={T(lang, "Ganti preset equalizer sesuai jam saat halaman Cerdas dibuka", "Switch EQ preset by time of day when Smart is open")} />
    </div>
  );
}

export function ExtendedLibrarySettings({ lang }: { lang: "id" | "en" }) {
  const s = useSettingsStore() as any;
  const { songs } = useLibraryStore();
  const [dupes, setDupes] = useState<ReturnType<typeof findDuplicates> | null>(null);

  const scanDupes = () => {
    const d = findDuplicates(songs);
    setDupes(d);
    toastInfo(d.length ? `${d.length} kelompok lagu ganda ditemukan` : "Tidak ada lagu ganda");
  };

  return (
    <div>
      <SelectRow label={T(lang, "Lagu ganda", "Duplicates")}
        desc={T(lang, "Apa yang dilakukan saat pemindaian menemukan lagu yang sama", "What to do when a scan finds the same song twice")}
        value={s.duplicateHandling ?? "mark"} onChange={s.setDuplicateHandling}
        options={[
          { value: "mark", label: T(lang, "Tandai saja", "Mark only") },
          { value: "skip", label: T(lang, "Lewati saat memindai", "Skip on scan") },
          { value: "allow", label: T(lang, "Simpan semuanya", "Keep all") },
        ]}
      />
      <Toggle checked={!!s.scanFollowSymlinks} onChange={s.setScanFollowSymlinks}
        label={T(lang, "Ikuti pintasan folder", "Follow symlinks")}
        desc={T(lang, "Pindai juga folder yang ditautkan lewat symlink", "Also scan folders linked by symlinks")} />
      <Toggle checked={!!s.autoUnblockFiles} onChange={s.setAutoUnblockFiles}
        label={T(lang, "Buka blokir file unduhan", "Auto-unblock downloaded files")}
        desc={T(lang, "Hapus tanda \"diunduh dari internet\" Windows supaya file bisa diputar", "Remove Windows' downloaded-file mark so files can play")} />
      <div className="set-row is-inline">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="set-label">{T(lang, "Cari lagu ganda", "Find duplicates")}</div>
          <div className="set-desc">{T(lang, "Periksa pustaka untuk lagu dengan judul dan artis yang sama", "Look for songs with the same title and artist")}</div>
        </div>
        <button className="btn is-sm" onClick={scanDupes}>{T(lang, "Periksa sekarang", "Check now")}</button>
      </div>
      {dupes && dupes.length > 0 && (
        <div className="set-dupes">
          {dupes.slice(0, 8).map(g => (
            <div key={g.key}><strong>{g.songs.length}×</strong> {g.songs[0]?.title} · {g.songs[0]?.artist}</div>
          ))}
          {dupes.length > 8 && <div>{T(lang, `dan ${dupes.length - 8} lainnya`, `and ${dupes.length - 8} more`)}</div>}
        </div>
      )}
    </div>
  );
}

export function ExtendedAppearanceSettings({ lang }: { lang: "id" | "en" }) {
  const s = useSettingsStore() as any;
  const tabOptions: [string, string, string][] = [
    ["folders", "Folder", "Folders"], ["playlists", "Playlist", "Playlists"],
    ["smart", "Cerdas", "Smart"], ["equalizer", "Equalizer", "Equalizer"],
  ];
  const hidden: string[] = s.hiddenTabs ?? [];
  return (
    <div>
      <SelectRow label={T(lang, "Gaya bilah posisi lagu", "Seek bar style")}
        desc={T(lang, "Tampilan gelombang suara di bilah pemutar", "How the waveform looks in the player bar")}
        value={s.waveformDefaultStyle ?? "bars"} onChange={s.setWaveformDefaultStyle}
        options={[
          { value: "bars", label: T(lang, "Batang", "Bars") }, { value: "mirror", label: T(lang, "Cermin", "Mirror") },
          { value: "line", label: T(lang, "Garis", "Line") }, { value: "progress", label: T(lang, "Bilah polos", "Plain bar") },
        ]}
      />
      <Toggle checked={!!s.playerBarCompact} onChange={s.setPlayerBarCompact}
        label={T(lang, "Bilah pemutar ringkas", "Compact player bar")}
        desc={T(lang, "Bilah pemutar di bawah dibuat lebih pendek", "A shorter player bar at the bottom")} />
      <Toggle checked={!!s.dynamicThemeFromCover} onChange={s.setDynamicThemeFromCover}
        label={T(lang, "Warna ikut sampul", "Colors from cover art")}
        desc={T(lang, "Warna aksen berubah mengikuti sampul lagu yang diputar", "Accent color follows the playing song's artwork")} />
      <div className="set-row">
        <div className="set-label">{T(lang, "Menu yang ditampilkan", "Visible menu items")}</div>
        <div className="set-desc">{T(lang, "Matikan menu yang tidak kamu pakai supaya sidebar lebih ringkas", "Turn off menu items you don't use")}</div>
        <div className="set-checks">
          {tabOptions.map(([tab, id, en]) => (
            <label key={tab} className="set-check">
              <input type="checkbox" checked={!hidden.includes(tab)} onChange={() => s.toggleHiddenTab(tab)} />
              {T(lang, id, en)}
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ExtendedLyricsSettings({ lang }: { lang: "id" | "en" }) {
  const s = useSettingsStore() as any;
  return (
    <div>
      <NumberRow label={T(lang, "Ukuran teks lirik", "Lyrics text size")} value={s.lyricsFontSize ?? 14} min={10} max={24} onChange={s.setLyricsFontSize} suffix=" px" />
      <NumberRow label={T(lang, "Geser waktu lirik", "Lyrics offset")}
        desc={T(lang, "Majukan atau mundurkan lirik kalau tidak pas dengan lagunya", "Shift lyrics earlier or later if they drift")}
        value={s.lyricsOffsetMs ?? 0} min={-3000} max={3000} step={100} onChange={s.setLyricsOffsetMs}
        format={v => v === 0 ? "0" : `${v > 0 ? "+" : "−"}${(Math.abs(v) / 1000).toFixed(1).replace(".", lang === "id" ? "," : ".")} ${T(lang, "dtk", "s")}`} />
      <Toggle checked={!!s.lyricsOfflineCache} onChange={s.setLyricsOfflineCache}
        label={T(lang, "Simpan lirik online", "Keep online lyrics")}
        desc={T(lang, "Lirik yang diambil dari internet disimpan supaya tetap ada saat offline", "Save fetched lyrics for offline use")} />
    </div>
  );
}

export function ExtendedSystemSettings({ lang }: { lang: "id" | "en" }) {
  const s = useSettingsStore() as any;
  return (
    <div>
      <Toggle checked={!!s.globalMediaKeys} onChange={s.setGlobalMediaKeys}
        label={T(lang, "Tombol media keyboard", "Media keys")}
        desc={T(lang, "Tombol putar/jeda di keyboard tetap bekerja saat aplikasi di belakang", "Play/pause keys work while the app is in the background")} />
      <Toggle checked={!!s.closeToTray} onChange={s.setCloseToTray} label={T(lang, "Tutup ke system tray", "Close to tray")}
        desc={T(lang, "Tombol tutup menyembunyikan aplikasi ke tray, musik tetap jalan", "Closing hides the app to the tray; music keeps playing")} />
      <Toggle checked={!!s.startWithWindows} onChange={s.setStartWithWindows} label={T(lang, "Buka saat Windows menyala", "Start with Windows")} />
      <Toggle checked={!!s.maximizeOnStartup} onChange={s.setMaximizeOnStartup}
        label={T(lang, "Buka dalam ukuran penuh", "Maximize on startup")}
        desc={T(lang, "Jendela langsung dimaksimalkan saat aplikasi dibuka", "Open the window maximized")} />
      <Toggle checked={s.notificationShowCover !== false} onChange={s.setNotificationShowCover} label={T(lang, "Sampul di notifikasi", "Cover in notifications")} />
    </div>
  );
}

export function ExtendedLastfmSettings({ lang }: { lang: "id" | "en" }) {
  const s = useSettingsStore() as any;
  return (
    <div>
      <Toggle checked={!!s.lastfmEnabled} onChange={s.setLastfmEnabled} label={T(lang, "Kirim riwayat ke Last.fm", "Last.fm scrobbling")}
        desc={T(lang, "Butuh API key, secret, dan session key dari akun Last.fm", "Needs an API key, secret and session key")} />
      <label className="set-field">
        <span>API Key</span>
        <input value={s.lastfmApiKey ?? ""} onChange={e => s.setLastfmApiKey(e.target.value)} className="input" />
      </label>
      <label className="set-field">
        <span>API Secret</span>
        <input value={s.lastfmApiSecret ?? ""} onChange={e => s.setLastfmApiSecret(e.target.value)} type="password" className="input" />
      </label>
      <label className="set-field">
        <span>Session Key</span>
        <input value={s.lastfmSessionKey ?? ""} onChange={e => s.setLastfmSessionKey(e.target.value)} type="password" className="input" />
      </label>
      <p className="set-note">
        {T(lang, "Ketiganya bisa didapat dari halaman akun API Last.fm.", "All three come from your Last.fm API account page.")}
      </p>
    </div>
  );
}

export function ExtendedKeybindSettings({ lang }: { lang: "id" | "en" }) {
  const s = useSettingsStore() as any;
  const fields: { key: "fullscreen" | "commandPalette" | "toggleQueue"; label: string; placeholder: string }[] = [
    { key: "fullscreen", label: T(lang, "Layar penuh sedang diputar", "Fullscreen now playing"), placeholder: "Shift+KeyP" },
    { key: "commandPalette", label: T(lang, "Fokus ke pencarian", "Focus search"), placeholder: "Ctrl+KeyK" },
    { key: "toggleQueue", label: T(lang, "Buka/tutup antrian", "Toggle queue"), placeholder: "Ctrl+KeyQ" },
  ];
  return (
    <div>
      <p className="set-note">
        {T(lang, "Tulis seperti Ctrl+KeyK atau Shift+KeyP. Kosongkan untuk memakai bawaan.", "Write like Ctrl+KeyK or Shift+KeyP. Leave empty for the default.")}
      </p>
      {fields.map(f => (
        <div key={f.key} className="set-row is-inline">
          <div className="set-label">{f.label}</div>
          <input className="input set-key"
            value={s.customKeybinds?.[f.key] ?? ""}
            onChange={e => s.setCustomKeybind(f.key, e.target.value.trim())}
            placeholder={f.placeholder}
            aria-label={f.label}
          />
        </div>
      ))}
    </div>
  );
}

export function ExtendedDataSettings({ lang }: { lang: "id" | "en" }) {
  const { songs } = useLibraryStore();
  const { history } = usePlayerStore();

  return (
    <div>
      <div className="set-row is-inline">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="set-label">{T(lang, "Cadangan pustaka", "Library backup")}</div>
          <div className="set-desc">{T(lang, "Simpan atau pulihkan seluruh database pustaka, rating, dan playlist", "Save or restore the whole library database")}</div>
        </div>
        <div className="set-buttons">
          <button className="btn is-sm" onClick={async () => {
            const ok = await backupLibraryDb();
            ok ? toastSuccess("Cadangan pustaka disimpan") : toastError("Cadangan gagal disimpan");
          }}>{T(lang, "Simpan cadangan", "Back up")}</button>
          <button className="btn is-sm" onClick={async () => {
            const ok = await restoreLibraryDb();
            ok ? toastSuccess("Pustaka dipulihkan — buka ulang aplikasi") : toastError("Pustaka gagal dipulihkan");
          }}>{T(lang, "Pulihkan", "Restore")}</button>
        </div>
      </div>
      <div className="set-row is-inline">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="set-label">{T(lang, "Ekspor riwayat dengar", "Export listening history")}</div>
          <div className="set-desc">{T(lang, `${history.length.toLocaleString("id-ID")} catatan pemutaran`, `${history.length} plays`)}</div>
        </div>
        <div className="set-buttons">
          <button className="btn is-sm" onClick={async () => {
            const ok = await exportListeningHistory(history, songs);
            ok ? toastSuccess("Riwayat diekspor (JSON)") : toastInfo("Ekspor dibatalkan");
          }}>JSON</button>
          <button className="btn is-sm" onClick={async () => {
            const ok = await exportListeningHistoryCsv(history, songs);
            ok ? toastSuccess("Riwayat diekspor (CSV)") : toastInfo("Ekspor dibatalkan");
          }}>CSV</button>
        </div>
      </div>
    </div>
  );
}
