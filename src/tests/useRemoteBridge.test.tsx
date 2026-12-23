// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const tauri = vi.hoisted(() => ({
  running: true,
  sent: [] as { kind: string; data: any }[],
  handlers: new Map<string, (e: { payload: any }) => void>(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => p,
  invoke: vi.fn(async (cmd: string, args: any) => {
    if (cmd === "remote_status") return { running: tauri.running };
    if (cmd === "remote_publish" || cmd === "remote_reply") tauri.sent.push(args);
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, fn: any) => {
    tauri.handlers.set(name, fn);
    return () => { tauri.handlers.delete(name); };
  }),
}));
const media = vi.hoisted(() => ({ cover: vi.fn(), bars: vi.fn(), thumbs: vi.fn() }));
vi.mock("../lib/remoteCover", () => ({ remoteCover: media.cover, remoteThumbs: media.thumbs }));
vi.mock("../components/Waveform/WaveformSeekbar", () => ({ getWaveBars: media.bars }));

import { useRemoteBridge } from "../hooks/useRemoteBridge";
import { audioEngine } from "../lib/audioEngine";
import { EQ_PRESETS } from "../lib/eqPresets";
import { useLibraryStore, usePlayerStore, useSettingsStore } from "../store";

const idle = { endsAt: null, remaining: 0, fading: false, pauseAfterSong: false };
const lagu = (id: number) => ({ id, path: `C:/${id}.flac`, title: `Lagu ${id}`, format: "FLAC", duration: 200, cover_art: null }) as any;

function handlers() {
  return {
    playPause: vi.fn(() => { const p = usePlayerStore.getState(); p.setIsPlaying(!p.isPlaying); }),
    next: vi.fn(), prev: vi.fn(), playList: vi.fn(), startSleep: vi.fn(), clearSleep: vi.fn(), pauseAfterSong: vi.fn(),
    sleepTimer: idle, playbackSpeed: 1,
  };
}
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
const send = (payload: any) => act(async () => { tauri.handlers.get("remote:command")!({ payload }); });
const set = (key: string, value: any) => send({ t: "set", value: { key, value } });
const sent = (kind: string) => tauri.sent.filter(m => m.kind === kind).map(m => m.data);

async function mount(h = handlers()) {
  const view = renderHook(p => useRemoteBridge(p), { initialProps: h });
  await settle();
  return { h, view };
}

describe("useRemoteBridge", () => {
  beforeEach(() => {
    tauri.running = true;
    tauri.sent.length = 0;
    media.cover.mockReset().mockResolvedValue({ jpg: null, obi: null });
    media.bars.mockReset().mockResolvedValue(null);
    usePlayerStore.setState({ currentSong: lagu(1), isPlaying: false, volume: 80, shuffleMode: "off", repeatMode: "all_stop" });
    useSettingsStore.setState({ eqPreset: "Flat", eqGains: EQ_PRESETS.Flat } as any);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("play dan pause mengikuti keadaan, bukan membalik", async () => {
    const { h, view } = await mount();
    await send({ t: "pause" });
    expect(h.playPause).toHaveBeenCalledTimes(0);
    await send({ t: "play" });
    await send({ t: "play" });
    expect(h.playPause).toHaveBeenCalledTimes(1);
    await send({ t: "pause" });
    expect(h.playPause).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it("meneruskan next, prev, volume, dan seek", async () => {
    const seek = vi.spyOn(audioEngine, "seek").mockImplementation(() => {});
    const { h, view } = await mount();
    await send({ t: "next" });
    await send({ t: "prev" });
    await send({ t: "volume", value: 1 });
    await send({ t: "seek", value: 30 });
    await send({ t: "seek", value: 9999 });
    expect(h.next).toHaveBeenCalledTimes(1);
    expect(h.prev).toHaveBeenCalledTimes(1);
    expect(usePlayerStore.getState().volume).toBe(1);
    expect(seek.mock.calls).toEqual([[30], [200]]);
    view.unmount();
  });

  it("acak dan ulangi mengikuti nilai dari HP dan langsung dikabarkan balik", async () => {
    const setShuffle = vi.spyOn(usePlayerStore.getState(), "setShuffleMode");
    const { view } = await mount();
    await send({ t: "shuffle", value: true });
    expect(usePlayerStore.getState().shuffleMode).toBe("all");
    expect(sent("state").at(-1)).toMatchObject({ shuffle: true, repeat: "off" });
    await send({ t: "shuffle", value: true });
    expect(setShuffle).toHaveBeenCalledTimes(1);
    for (const [value, mode] of [["all", "repeat_all"], ["one", "repeat_one"], ["off", "all_stop"]]) {
      await send({ t: "repeat", value });
      expect(usePlayerStore.getState().repeatMode).toBe(mode);
      expect(sent("state").at(-1).repeat).toBe(value);
    }
    await send({ t: "shuffle", value: false });
    expect(usePlayerStore.getState().shuffleMode).toBe("off");
    view.unmount();
  });

  describe("lagu yang dipilih di HP", () => {
    const queue = (songs: number[], more: object = {}) => send({ t: "queue", value: { name: "Malam", total: songs.length, at: 0, start: null, shuffle: false, songs, ...more } });
    const played = (h: ReturnType<typeof handlers>) => h.playList.mock.calls.map(([list, index, name]: any[]) => [list.map((s: any) => s.id), index, name]);
    beforeEach(() => { useLibraryStore.setState({ songs: [1, 2, 3, 4].map(lagu) } as any); });

    it("diputar menurut urutan di HP, mulai dari yang ditekan", async () => {
      const { h, view } = await mount();
      await queue([4, 2, 3], { start: 2 });
      await queue([4, 2]);
      expect(played(h)).toEqual([[[4, 2, 3], 2, "Malam"], [[4, 2], -1, "Malam"]]);
      expect(usePlayerStore.getState().shuffleMode).toBe("off");
      await queue([4, 2], { shuffle: true });
      expect(usePlayerStore.getState().shuffleMode).toBe("all");
      expect(played(h).at(-1)).toEqual([[4, 2], -1, "Malam"]);
      view.unmount();
    });

    it("yang sudah tidak ada di PC dilewati, dan tidak digantikan lagu lain", async () => {
      const { h, view } = await mount();
      await queue([99, 4, 98, 2], { start: 3 });
      expect(played(h)).toEqual([[[4, 2], 1, "Malam"]]);
      await queue([99, 4], { start: 0 });
      await queue([98, 99]);
      expect(h.playList).toHaveBeenCalledTimes(1);
      view.unmount();
    });

    it("masuk antrean tepat sesudah lagu ini atau di belakang", async () => {
      usePlayerStore.setState({ manualQueue: [lagu(1)] });
      const { view } = await mount();
      await send({ t: "add", value: { id: 2, next: true } });
      await send({ t: "add", value: { id: 3, next: false } });
      await send({ t: "add", value: { id: 99, next: false } });
      expect(usePlayerStore.getState().manualQueue.map(s => s.id)).toEqual([2, 1, 3]);
      view.unmount();
    });

    it("cover kecilnya dijawab ke HP yang meminta", async () => {
      media.thumbs.mockResolvedValue([[7, "QUJD"], [8, null]]);
      const { view } = await mount();
      await send({ t: "thumbs", value: { to: 4, px: 144, songs: [7, 8] } });
      await settle();
      expect(media.thumbs).toHaveBeenCalledWith([7, 8], 144);
      expect(tauri.sent.filter(m => m.kind === "thumbs")).toEqual([{ to: 4, kind: "thumbs", data: { px: 144, covers: [[7, "QUJD"], [8, null]] } }]);
      view.unmount();
    });
  });

  it("mengubah equalizer hanya untuk preset yang ada", async () => {
    const engine = vi.spyOn(audioEngine, "setEqPreset").mockImplementation(() => {});
    const { view } = await mount();
    await set("eq", "Rock");
    expect(useSettingsStore.getState()).toMatchObject({ eqPreset: "Rock", eqGains: EQ_PRESETS.Rock });
    expect(engine).toHaveBeenLastCalledWith(EQ_PRESETS.Rock);
    await set("eq", "Tidak Ada");
    await set("eq", "constructor");
    expect(useSettingsStore.getState().eqPreset).toBe("Rock");
    view.unmount();
  });

  it("mengubah pengaturan lain", async () => {
    const { h, view } = await mount();
    await set("crossfade", 4);
    await set("queueEnd", "loop");
    await set("replayGain", false);
    await set("skipSilence", true);
    expect(useSettingsStore.getState()).toMatchObject({ crossfadeSec: 4, queueEndBehavior: "loop", replayGainEnabled: false, skipSilence: true });
    await set("sleep", 30);
    await set("sleep", "song");
    await set("sleep", "off");
    expect(h.startSleep).toHaveBeenCalledWith(30);
    expect(h.pauseAfterSong).toHaveBeenCalledTimes(1);
    expect(h.clearSleep).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it("mengirim keadaan baru saat lagu atau volume berubah, bukan tiap progress", async () => {
    const { view } = await mount();
    expect(sent("state").at(-1)).toMatchObject({ song: { id: 1 }, playing: false, volume: 80 });
    expect(sent("settings").at(-1)).toMatchObject({ eq: "Flat", sleep: { mode: "off" } });
    const before = sent("state").length;
    act(() => { usePlayerStore.setState({ progress: 1, currentTime: 0.2 }); });
    expect(sent("state").length).toBe(before);
    act(() => { usePlayerStore.setState({ volume: 40 }); });
    expect(sent("state").at(-1).volume).toBe(40);
    act(() => { usePlayerStore.setState({ currentTime: 90 }); });
    expect(sent("state").length).toBe(before + 2);
    view.unmount();
  });

  it("mengabarkan sisa sleep timer secara berkala, supaya HP yang baru masuk tidak keliru", async () => {
    vi.useFakeTimers();
    try {
      const h = { ...handlers(), sleepTimer: { ...idle, endsAt: Date.now() + 1_800_000, remaining: 1800 } };
      const view = renderHook(p => useRemoteBridge(p), { initialProps: h as any });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      expect(sent("settings").at(-1).sleep).toEqual({ mode: "timer", remaining: 1800 });
      const before = sent("settings").length;
      view.rerender({ ...h, sleepTimer: { ...h.sleepTimer, remaining: 1740 } } as any);
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(sent("settings").length).toBeGreaterThan(before);
      expect(sent("settings").at(-1).sleep.remaining).toBe(1740);
      view.unmount();
    } finally { vi.useRealTimers(); }
  });

  it("membuang cover dan waveform dari lagu yang sudah berganti", async () => {
    let finishOld!: (v: any) => void;
    media.cover.mockImplementationOnce(() => new Promise(r => { finishOld = r; }))
      .mockResolvedValue({ jpg: "BARU", obi: "#112233" });
    media.bars.mockResolvedValue([1, 2]);
    const { view } = await mount();
    act(() => { usePlayerStore.setState({ currentSong: lagu(2) }); });
    await settle();
    await act(async () => { finishOld({ jpg: "LAMA", obi: "#ffffff" }); });
    await settle();
    expect(sent("cover")).toEqual([{ id: 2, jpg: "BARU" }]);
    expect(sent("wave").at(-1)).toEqual({ id: 2, bars: [1, 2] });
    expect(sent("state").at(-1)).toMatchObject({ song: { id: 2 }, obi: "#112233" });
    view.unmount();
  });

  it("tidak bekerja sama sekali saat remote mati, lalu mulai saat dinyalakan", async () => {
    tauri.running = false;
    const { view } = await mount();
    act(() => { usePlayerStore.setState({ volume: 10 }); });
    expect(tauri.sent).toEqual([]);
    expect(media.cover).not.toHaveBeenCalled();
    await act(async () => { tauri.handlers.get("remote:status")!({ payload: { running: true } }); });
    await settle();
    expect(sent("state").at(-1).volume).toBe(10);
    view.unmount();
  });
});
