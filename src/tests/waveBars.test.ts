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
  it("hitungan yang dihentikan diminta lagi selama lagunya masih dibutuhkan", async () => {
    invoke.mockRejectedValueOnce("dibatalkan").mockResolvedValue([0.2, 0.4]);
    expect(await getWaveBars("C:/c.flac", 2)).toEqual([50, 100]);
  });
  it("hitungan yang dihentikan tidak diingat sebagai lagu tanpa waveform", async () => {
    const skipped = new AbortController();
    invoke.mockImplementationOnce(async () => { skipped.abort(); throw "dibatalkan"; });
    expect(await getWaveBars("C:/d.flac", 2, skipped.signal)).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);
    invoke.mockResolvedValue([0.2, 0.4]);
    expect(await getWaveBars("C:/d.flac", 2)).toEqual([50, 100]);
  });
});
