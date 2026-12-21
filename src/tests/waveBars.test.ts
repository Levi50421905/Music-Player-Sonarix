// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => p, invoke }));

import { getWaveBars } from "../components/Waveform/WaveformSeekbar";

describe("getWaveBars", () => {
  beforeEach(() => { invoke.mockReset(); });

  it("memakai hasil dari Rust, batang tertinggi menjadi 100", async () => {
    invoke.mockResolvedValue(Array.from({ length: 1024 }, (_, i) => (i < 512 ? 0.1 : 0.4)));
    expect(await getWaveBars("C:/a.flac", 4)).toEqual([25, 25, 100, 100]);
    expect(invoke).toHaveBeenCalledWith("waveform_peaks", { path: "C:/a.flac" });
  });
  it("null kalau lagunya tidak bisa dibaca", async () => {
    invoke.mockRejectedValue("rusak");
    expect(await getWaveBars("C:/b.opus", 4)).toBeNull();
  });
});
