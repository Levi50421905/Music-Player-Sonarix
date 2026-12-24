/** Menghubungkan HP ke pemutar: perintah masuk dijalankan, keadaan pemutar dikirim balik. */
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { audioEngine } from "../lib/audioEngine";
import { EQ_PRESETS } from "../lib/eqPresets";
import { remoteCover, remoteThumbs } from "../lib/remoteCover";
import { buildSettings, buildState } from "../lib/remoteState";
import { getWaveBars } from "../components/Waveform/WaveformSeekbar";
import type { SleepTimerState } from "../components/Player/SleepTimer";
import type { Song } from "../lib/db";
import { enableShuffle, useLibraryStore, usePlayerStore, useSettingsStore } from "../store";

const WAVE_BARS = 52;
const RESEND_MS = 5000;
/** Server mengulang pengaturan terakhir ke HP yang baru masuk, jadi sisa sleep timer di dalamnya tidak boleh basi. */
const TIMER_RESEND_MS = 30_000;
/** Lompatan posisi yang lebih besar dari ini berarti lagu digeser, bukan berjalan biasa. */
const JUMP_SEC = 1.5;
const REPEAT = { off: "all_stop", all: "repeat_all", one: "repeat_one" } as const;

interface Handlers {
  playPause(): void | Promise<void>;
  next(): void;
  prev(): void;
  playList(songs: Song[], index: number, name: string): void;
  startSleep(minutes: number): void;
  clearSleep(): void;
  pauseAfterSong(): void;
  sleepTimer: SleepTimerState;
  playbackSpeed: number;
}

type Setting =
  | { key: "sleep"; value: "off" | "song" | number }
  | { key: "eq"; value: string }
  | { key: "crossfade"; value: number }
  | { key: "queueEnd"; value: "stop" | "loop" | "radio" }
  | { key: "replayGain" | "skipSilence"; value: boolean };

type Command =
  | { t: "play" | "pause" | "next" | "prev" }
  | { t: "volume" | "seek"; value: number }
  | { t: "shuffle"; value: boolean }
  | { t: "repeat"; value: keyof typeof REPEAT }
  | { t: "set"; value: Setting }
  | { t: "queue"; value: Chosen }
  | { t: "add"; value: { id: number; next: boolean } }
  | { t: "thumbs"; value: { to: number; px: number; songs: number[] } };

/** Daftar yang dipilih di HP. [start]: urutan lagu yang ditekan; null untuk tombol Putar dan Acak. */
interface Chosen { name: string; start: number | null; shuffle: boolean; songs: number[] }

function applySetting(s: Setting, h: Handlers) {
  const store = useSettingsStore.getState();
  switch (s.key) {
    case "sleep":
      if (s.value === "off") h.clearSleep();
      else if (s.value === "song") h.pauseAfterSong();
      else h.startSleep(s.value);
      break;
    case "eq": {
      if (!Object.keys(EQ_PRESETS).includes(s.value)) break;
      const gains = EQ_PRESETS[s.value];
      store.setEqGains(gains);
      store.setEqPreset(s.value);
      audioEngine.setEqPreset(gains);
      break;
    }
    case "crossfade": store.setCrossfadeSec(s.value); break;
    case "queueEnd": store.setQueueEndBehavior(s.value); break;
    case "replayGain": store.setReplayGainEnabled(s.value); break;
    case "skipSilence": store.setSkipSilence(s.value); break;
  }
}

const librarySongs = () => new Map(useLibraryStore.getState().songs.map(s => [s.id, s]));

/** Lagu yang sudah tidak ada di PC dilewati. Kalau yang ditekan itu sendiri yang hilang, tidak ada yang diputar. */
function playChosen({ name, start, shuffle, songs }: Chosen, h: Handlers) {
  const byId = librarySongs();
  const known = (ids: number[]) => ids.flatMap(id => byId.get(id) ?? []);
  const list = known(songs);
  if (list.length === 0 || (start !== null && !byId.has(songs[start]))) return;
  if (shuffle) enableShuffle();
  h.playList(list, start === null ? -1 : known(songs.slice(0, start)).length, name);
}

function addChosen(id: number, next: boolean) {
  const song = librarySongs().get(id);
  const p = usePlayerStore.getState();
  if (song) (next ? p.playNextTrack : p.addToManualQueue)(song);
}

async function sendThumbs({ to, px, songs }: { to: number; px: number; songs: number[] }) {
  const covers = await remoteThumbs(songs, px);
  await invoke("remote_reply", { to, kind: "thumbs", data: { px, covers } });
}

function runCommand(c: Command, h: Handlers) {
  const p = usePlayerStore.getState();
  switch (c.t) {
    case "play": if (!p.isPlaying) void h.playPause(); break;
    case "pause": if (p.isPlaying) void h.playPause(); break;
    case "next": h.next(); break;
    case "prev": h.prev(); break;
    case "volume": p.setVolume(c.value); break;
    case "seek": {
      const length = audioEngine.duration || p.currentSong?.duration || 0;
      audioEngine.seek(length > 0 ? Math.min(c.value, length) : c.value);
      break;
    }
    // Menyalakan ulang acak yang sudah nyala akan mengocok ulang antrean.
    case "shuffle": if ((p.shuffleMode !== "off") !== c.value) p.setShuffleMode(c.value ? "all" : "off"); break;
    case "repeat": p.setRepeatMode(REPEAT[c.value]); break;
    case "set": applySetting(c.value, h); break;
    case "queue": playChosen(c.value, h); break;
    case "add": addChosen(c.value.id, c.value.next); break;
    case "thumbs": sendThumbs(c.value).catch(e => console.warn("[remote] cover kecil:", e)); break;
  }
}

const publish = (kind: string, data: unknown) => { invoke("remote_publish", { kind, data }).catch(() => {}); };

export function useRemoteBridge(handlers: Handlers) {
  const ref = useRef(handlers);
  ref.current = handlers;
  const obi = useRef<{ id: number; color: string | null } | null>(null);
  const [active, setActive] = useState(false);

  const publishState = useRef(() => {
    const p = usePlayerStore.getState();
    publish("state", buildState({
      song: p.currentSong,
      position: audioEngine.currentTime,
      duration: audioEngine.duration,
      rate: ref.current.playbackSpeed,
      playing: p.isPlaying,
      volume: p.volume,
      obi: obi.current && obi.current.id === p.currentSong?.id ? obi.current.color : null,
      shuffle: p.shuffleMode,
      repeat: p.repeatMode,
    }));
  }).current;

  // Nyala atau mati, dan perintah dari HP.
  useEffect(() => {
    let stopped = false;
    const stops: (() => void)[] = [];
    const on = <T,>(name: string, fn: (payload: T) => void) =>
      listen<T>(name, e => fn(e.payload))
        .then(stop => { if (stopped) stop(); else stops.push(stop); })
        .catch(() => {});
    (async () => {
      await on<{ running: boolean }>("remote:status", s => setActive(s.running));
      await on<Command>("remote:command", c => {
        runCommand(c, ref.current);
        if (c.t === "seek") publishState();
      });
      const status = await invoke<{ running: boolean }>("remote_status").catch(() => null);
      if (!stopped && status) setActive(status.running);
    })();
    return () => { stopped = true; stops.forEach(stop => stop()); };
  }, [publishState]);

  // Keadaan pemutar. Hanya dikirim saat ada yang berubah, ditambah sekali tiap 5 detik.
  useEffect(() => {
    if (!active) return;
    publishState();
    const unsubscribe = usePlayerStore.subscribe((s, prev) => {
      if (
        s.currentSong !== prev.currentSong || s.isPlaying !== prev.isPlaying ||
        s.volume !== prev.volume || s.shuffleMode !== prev.shuffleMode || s.repeatMode !== prev.repeatMode || Math.abs(s.currentTime - prev.currentTime) > JUMP_SEC
      ) publishState();
    });
    const timer = setInterval(() => { if (usePlayerStore.getState().isPlaying) publishState(); }, RESEND_MS);
    return () => { unsubscribe(); clearInterval(timer); };
  }, [active, handlers.playbackSpeed, publishState]);

  // Pengaturan. HP menghitung mundur sendiri di antara dua kiriman.
  const { endsAt, pauseAfterSong } = handlers.sleepTimer;
  const { eqPreset, crossfadeSec, queueEndBehavior, replayGainEnabled, skipSilence } = useSettingsStore();
  useEffect(() => {
    if (!active) return;
    const send = () => publish("settings", buildSettings(
      { eqPreset, crossfadeSec, queueEndBehavior, replayGainEnabled, skipSilence },
      ref.current.sleepTimer,
    ));
    send();
    if (!endsAt) return;
    const timer = setInterval(send, TIMER_RESEND_MS);
    return () => clearInterval(timer);
  }, [active, endsAt, pauseAfterSong, eqPreset, crossfadeSec, queueEndBehavior, replayGainEnabled, skipSilence]);

  // Cover dan waveform. Hasil dari lagu yang sudah berganti dibuang.
  const songId = usePlayerStore(s => s.currentSong?.id);
  const coverRef = usePlayerStore(s => s.currentSong?.cover_art);
  useEffect(() => {
    const song = usePlayerStore.getState().currentSong;
    if (!active || !song) return;
    let stale = false;
    remoteCover(song).then(c => {
      if (stale) return;
      obi.current = { id: song.id, color: c.obi };
      publish("cover", { id: song.id, jpg: c.jpg });
      publishState();
    });
    return () => { stale = true; };
  }, [active, songId, coverRef, publishState]);

  useEffect(() => {
    const song = usePlayerStore.getState().currentSong;
    if (!active || !song) return;
    const cancel = new AbortController();
    getWaveBars(song.path, WAVE_BARS, cancel.signal).then(bars => {
      if (!cancel.signal.aborted) publish("wave", { id: song.id, bars });
    });
    return () => cancel.abort();
  }, [active, songId]);
}
