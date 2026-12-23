/** Pesan untuk Sonarix di HP. Bentuknya mengikuti docs/rencana-remote.md di repo Sonarix-Android. */
import type { Song } from "./db";
import type { RepeatMode, ShuffleMode } from "../store";
import type { SleepTimerState } from "../components/Player/SleepTimer";
import { effectiveBitrateKbps, getQualityFromSong } from "./audioQuality";
import { toObiColor } from "./dynamicTheme";
import { EQ_PRESETS } from "./eqPresets";

export interface PlayerSnapshot {
  song: Song | null;
  position: number;
  duration: number;
  rate: number;
  playing: boolean;
  volume: number;
  obi: string | null;
  shuffle: ShuffleMode;
  repeat: RepeatMode;
}

export interface SettingsSnapshot {
  eqPreset: string;
  crossfadeSec?: number;
  queueEndBehavior?: "stop" | "loop" | "radio";
  replayGainEnabled?: boolean;
  skipSilence?: boolean;
}

export function qualityText(song: Song): string {
  const format = (song.format ?? "").toUpperCase();
  if (getQualityFromSong(song)?.tier !== "lossless") {
    const kbps = effectiveBitrateKbps(song);
    return kbps ? `${format} ${kbps} kbps` : format;
  }
  const bits = song.bits_per_sample ? `${song.bits_per_sample}-bit` : "";
  const khz = song.sample_rate ? `${String(Math.round(song.sample_rate / 100) / 10).replace(".", ",")} kHz` : "";
  return [format, bits, khz].filter(Boolean).join(" ");
}

const seconds = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);

export function buildState(p: PlayerSnapshot) {
  return {
    song: p.song && {
      id: p.song.id,
      title: p.song.title ?? "",
      artist: p.song.artist ?? "",
      album: p.song.album ?? "",
      quality: qualityText(p.song),
    },
    pos: seconds(p.position),
    dur: seconds(p.duration) || seconds(p.song?.duration ?? 0),
    rate: p.rate,
    playing: p.playing,
    volume: Math.round(p.volume),
    obi: p.obi,
    shuffle: p.shuffle !== "off",
    repeat: p.repeat === "repeat_one" ? "one" : p.repeat === "repeat_all" || p.repeat === "repeat_category" ? "all" : "off",
  };
}

export function buildSettings(s: SettingsSnapshot, sleep: SleepTimerState) {
  const mode = sleep.pauseAfterSong ? "song" : sleep.endsAt ? "timer" : "off";
  return {
    sleep: { mode, remaining: mode === "timer" ? sleep.remaining : 0 },
    eq: s.eqPreset,
    eqPresets: Object.keys(EQ_PRESETS),
    crossfade: s.crossfadeSec ?? 0,
    queueEnd: s.queueEndBehavior ?? "stop",
    replayGain: s.replayGainEnabled !== false,
    skipSilence: !!s.skipSilence,
    /** PC ini bisa menyamakan bintang dan playlist dengan HP. */
    sync: true,
    /** Lagu di PC ini bisa dipilih dari HP. */
    pick: true,
  };
}

/** Warna pita obi yang sama dengan di desktop, dalam hex. */
export function obiHex(coverColor: string): string {
  const [h, s, l] = toObiColor(coverColor).match(/[\d.]+/g)!.map(Number);
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    const v = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}
