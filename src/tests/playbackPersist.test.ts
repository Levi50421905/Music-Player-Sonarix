// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";

const engine = vi.hoisted(() => ({
  duration: 200, currentTime: 0,
  prepare: vi.fn(async (_path: string) => true), seek: vi.fn(), resume: vi.fn(),
}));
vi.mock("../lib/audioEngine", () => ({ audioEngine: engine }));

const KEY = "sonarix-playback-position";
const lagu = (id: number) => ({ id, path: `C:/${id}.flac`, title: `Lagu ${id}`, duration: 200 }) as any;

/** Modul dimuat ulang di setiap tes, seperti aplikasi yang baru dibuka. */
async function openApp() {
  vi.resetModules();
  const { usePlayerStore } = await import("../store");
  const persist = await import("../hooks/usePlaybackPersist");
  usePlayerStore.setState({ currentSong: lagu(1) });
  /** Posisi yang dilanjutkan, dan apakah lagunya sudah digeser saat dikabarkan. */
  const resumed: { time: number; duration: number; seeks: number }[] = [];
  const onResume = (time: number, duration: number) => { resumed.push({ time, duration, seeks: engine.seek.mock.calls.length }); };
  const restore = () => persist.restorePlaybackSession(() => {}, () => {}, () => {}, onResume);
  const mountHook = () => renderHook(() => persist.usePlaybackPersist());
  const play = async (id: number) => {
    usePlayerStore.setState({ currentSong: lagu(id) });
    persist.applyPendingSeek(lagu(id), onResume);
    await vi.advanceTimersByTimeAsync(7000);
  };
  return { restore, mountHook, play, resumed, save: persist.savePlaybackPosition, setSong: (id: number) => usePlayerStore.setState({ currentSong: lagu(id) }) };
}

describe("posisi lagu terakhir", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    engine.duration = 200;
    engine.prepare.mockReset().mockResolvedValue(true);
    engine.seek.mockReset();
    localStorage.setItem(KEY, JSON.stringify({ songId: 1, songPath: "C:/1.flac", time: 90, savedAt: Date.now() }));
  });
  afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

  it("dipulihkan saat aplikasi dibuka, lalu lagu yang sama mulai dari awal", async () => {
    const app = await openApp();
    await app.restore();
    app.mountHook();
    expect(engine.seek.mock.calls).toEqual([[90]]);
    await app.play(2);
    await app.play(1);
    expect(engine.seek).toHaveBeenCalledTimes(1);
  });

  it("dipakai saat tombol putar ditekan kalau pemulihan tadi gagal", async () => {
    engine.prepare.mockResolvedValue(false);
    const app = await openApp();
    app.mountHook();
    await app.restore();
    await app.play(1);
    expect(engine.seek.mock.calls).toEqual([[90]]);
  });

  it("hangus begitu lagu lain diputar", async () => {
    engine.prepare.mockResolvedValue(false);
    const app = await openApp();
    app.mountHook();
    await app.restore();
    await app.play(2);
    await app.play(1);
    expect(engine.seek).not.toHaveBeenCalled();
  });

  it("tidak menggeser lagu lain yang dipilih saat pemulihan belum selesai", async () => {
    let ready!: (ok: boolean) => void;
    engine.prepare.mockImplementation(() => new Promise(r => { ready = r; }));
    const app = await openApp();
    app.mountHook();
    const restoring = app.restore();
    app.setSong(2);
    ready(true);
    await restoring;
    expect(engine.seek).not.toHaveBeenCalled();
  });

  // Lompatan ke posisi lama bukan mendengarkan, jadi hitungan putar harus tahu sebelum lagunya digeser.
  it("dikabarkan sebelum digeser saat aplikasi dibuka", async () => {
    const app = await openApp();
    await app.restore();
    expect(app.resumed).toEqual([{ time: 90, duration: 200, seeks: 0 }]);
  });

  it("dikabarkan juga kalau baru dilanjutkan lewat tombol putar", async () => {
    engine.prepare.mockResolvedValue(false);
    const app = await openApp();
    await app.restore();
    expect(app.resumed).toEqual([]);
    await app.play(1);
    expect(app.resumed).toEqual([{ time: 90, duration: 200, seeks: 0 }]);
  });

  it("disimpan tanpa dibulatkan, supaya tidak mundur ke sebelum titik hitungannya", async () => {
    const app = await openApp();
    app.save(lagu(1), 100.7);
    await app.restore();
    expect(app.resumed[0].time).toBe(100.7);
  });
});
