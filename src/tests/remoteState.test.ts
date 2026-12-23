import { describe, it, expect } from "vitest";
import type { Song } from "../lib/db";
import { qualityText, buildState, buildSettings, obiHex } from "../lib/remoteState";

const song = (over: Partial<Song> = {}): Song => ({
  id: 12, path: "C:/musik/a.flac", title: "Fever", artist: "GFRIEND", album: "Fever Season",
  genre: "", year: 2019, duration: 215, bitrate: 0, format: "FLAC", cover_art: null, bpm: null,
  file_size: null, loved: 0, date_added: "", sample_rate: 48000, bits_per_sample: 24, ...over,
});

describe("qualityText", () => {
  it("menulis format, kedalaman bit, dan sample rate", () => {
    expect(qualityText(song())).toBe("FLAC 24-bit 48 kHz");
    expect(qualityText(song({ sample_rate: 44100, bits_per_sample: 16 }))).toBe("FLAC 16-bit 44,1 kHz");
    expect(qualityText(song({ sample_rate: null, bits_per_sample: null }))).toBe("FLAC");
  });
  it("memakai bitrate untuk format lossy", () => {
    expect(qualityText(song({ format: "mp3", bitrate: 320 }))).toBe("MP3 320 kbps");
    expect(qualityText(song({ format: "mp3", bitrate: 0 }))).toBe("MP3");
  });
});

describe("buildState", () => {
  const base = { position: 97.24, duration: 246, rate: 1, playing: true, volume: 64.6, obi: "#94483f", shuffle: "off", repeat: "all_stop" } as const;

  it("mengirim null kalau belum ada lagu", () => {
    expect(buildState({ ...base, song: null }).song).toBeNull();
  });
  it("mengisi teks kosong, bukan undefined", () => {
    const s = buildState({ ...base, song: song({ artist: undefined as any, album: null as any }) });
    expect(s.song).toEqual({ id: 12, title: "Fever", artist: "", album: "", quality: "FLAC 24-bit 48 kHz" });
  });
  it("membulatkan volume dan memakai durasi lagu kalau pemutar belum tahu", () => {
    const s = buildState({ ...base, song: song(), duration: NaN, position: NaN });
    expect(s).toMatchObject({ volume: 65, dur: 215, pos: 0, playing: true, rate: 1, obi: "#94483f" });
  });
});

describe("acak dan ulangi", () => {
  const state = (shuffle: any, repeat: any) => {
    const s = buildState({ song: null, position: 0, duration: 0, rate: 1, playing: false, volume: 0, obi: null, shuffle, repeat });
    return [s.shuffle, s.repeat];
  };
  it("dikirim seperti yang terlihat di tombol desktop", () => {
    expect(state("off", "all_stop")).toEqual([false, "off"]);
    expect(state("all", "repeat_all")).toEqual([true, "all"]);
    expect(state("songs", "repeat_category")).toEqual([true, "all"]);
    expect(state("off", "repeat_one")).toEqual([false, "one"]);
  });
});

describe("buildSettings", () => {
  it("HP diberi tahu bintang dan playlist bisa disamakan", () => {
    expect(buildSettings({ eqPreset: "Flat" }, { endsAt: null, remaining: 0, fading: false, pauseAfterSong: false }).sync).toBe(true);
  });

  it("HP diberi tahu lagunya bisa dipilih dari sana", () => {
    expect(buildSettings({ eqPreset: "Flat" }, { endsAt: null, remaining: 0, fading: false, pauseAfterSong: false }).pick).toBe(true);
  });

  const settings = { eqPreset: "Rock", crossfadeSec: 3, queueEndBehavior: "radio", replayGainEnabled: undefined, skipSilence: undefined } as const;

  it("menulis pengaturan yang belum pernah diubah sesuai bawaannya", () => {
    const s = buildSettings(settings, { endsAt: null, remaining: 0, fading: false, pauseAfterSong: false });
    expect(s).toMatchObject({ sleep: { mode: "off", remaining: 0 }, eq: "Rock", crossfade: 3, queueEnd: "radio", replayGain: true, skipSilence: false });
    expect(s.eqPresets.slice(0, 2)).toEqual(["Flat", "Bass Boost"]);
  });
  it("membedakan sleep timer waktu dan akhir lagu", () => {
    const sleep = (t: object) => buildSettings(settings, { endsAt: null, remaining: 0, fading: false, pauseAfterSong: false, ...t }).sleep;
    expect(sleep({ endsAt: 1, remaining: 900 })).toEqual({ mode: "timer", remaining: 900 });
    expect(sleep({ pauseAfterSong: true })).toEqual({ mode: "song", remaining: 0 });
  });
});

describe("obiHex", () => {
  it("menghasilkan warna hex yang tetap gelap", () => {
    expect(obiHex("#ff0000")).toMatch(/^#[0-9a-f]{6}$/);
    expect(obiHex("#808080")).toMatch(/^#[0-9a-f]{6}$/);
    const [r, g, b] = [1, 3, 5].map(i => parseInt(obiHex("#ffeeee").slice(i, i + 2), 16));
    expect(r).toBeGreaterThan(g);
    expect(Math.max(r, g, b)).toBeLessThan(215);
  });
});
