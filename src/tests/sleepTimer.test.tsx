// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useSleepTimer } from "../components/Player/SleepTimer";
import { audioEngine } from "../lib/audioEngine";
import { usePlayerStore } from "../store";

const engine = audioEngine as any;
const setVolume = (v: number) => { usePlayerStore.getState().setVolume(v); audioEngine.setVolume(v); };

describe("sleep timer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    engine.elA = document.createElement("audio");
    engine.elA.pause = vi.fn();
    setVolume(80);
  });
  afterEach(() => { vi.useRealTimers(); });

  it("meredup dari volume sekarang, bukan dari volume saat timer dimulai", () => {
    const { result, unmount } = renderHook(() => useSleepTimer());
    act(() => result.current.start(5));
    act(() => setVolume(20));
    act(() => { vi.advanceTimersByTime(285_000); });
    expect(engine.elA.volume).toBeCloseTo(0.1);
    unmount();
  });

  it("saat selesai, volume pilihan pengguna tidak berubah", () => {
    const { result, unmount } = renderHook(() => useSleepTimer());
    act(() => result.current.start(5));
    act(() => setVolume(20));
    act(() => { vi.advanceTimersByTime(301_000); });
    expect(usePlayerStore.getState().volume).toBe(20);
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(engine.elA.volume).toBeCloseTo(0.2);
    unmount();
  });

  it("dibatalkan saat meredup, volume kembali penuh sesuai pilihan sekarang", () => {
    const { result, unmount } = renderHook(() => useSleepTimer());
    act(() => result.current.start(5));
    act(() => setVolume(20));
    act(() => { vi.advanceTimersByTime(285_000); });
    act(() => result.current.clear());
    expect(usePlayerStore.getState().volume).toBe(20);
    expect(engine.elA.volume).toBeCloseTo(0.2);
    unmount();
  });
});
