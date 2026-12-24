// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { useSettingsStore } from "../store";
import { countsAsPlayed } from "../lib/playCount";

describe("titik lagu dihitung diputar", () => {
  beforeEach(() => { useSettingsStore.setState({ playCountThreshold: 50 } as any); });

  it("mulai dari bagian yang dipilih di pengaturan", () => {
    expect(countsAsPlayed(99, 200)).toBe(false);
    expect(countsAsPlayed(100, 200)).toBe(true);
    useSettingsStore.setState({ playCountThreshold: 80 } as any);
    expect(countsAsPlayed(150, 200)).toBe(false);
    expect(countsAsPlayed(160, 200)).toBe(true);
  });

  it("belum bisa ditentukan kalau panjang lagunya belum diketahui", () => {
    expect(countsAsPlayed(100, 0)).toBe(false);
    expect(countsAsPlayed(100, NaN)).toBe(false);
  });
});
