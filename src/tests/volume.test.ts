// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { percentToGain, fadeFactor } from "../lib/volume";
import { AudioEngine } from "../lib/audioEngine";

describe("percentToGain", () => {
  it("mengubah persen menjadi 0 sampai 1", () => {
    expect(percentToGain(0)).toBe(0);
    expect(percentToGain(65)).toBeCloseTo(0.65);
    expect(percentToGain(100)).toBe(1);
  });
  it("1 persen tetap 1 persen", () => {
    expect(percentToGain(1)).toBeCloseTo(0.01);
  });
  it("menahan nilai di luar batas", () => {
    expect(percentToGain(150)).toBe(1);
    expect(percentToGain(-5)).toBe(0);
    expect(percentToGain(NaN)).toBe(0);
  });
});

describe("fadeFactor", () => {
  it("penuh sebelum masa peredupan, lalu turun sampai nol", () => {
    expect(fadeFactor(45, 30)).toBe(1);
    expect(fadeFactor(15, 30)).toBeCloseTo(0.5);
    expect(fadeFactor(0, 30)).toBe(0);
  });
});

describe("AudioEngine volume", () => {
  const engineWithElement = () => {
    const engine = new AudioEngine();
    const el = document.createElement("audio");
    (engine as any).elA = el;
    return { engine, el };
  };
  it("volume 1 berbunyi 1 persen, bukan penuh", () => {
    const { engine, el } = engineWithElement();
    engine.setVolume(1);
    expect(el.volume).toBeCloseTo(0.01);
  });
  it("peredupan dikalikan dengan volume dan bertahan saat volume diubah", () => {
    const { engine, el } = engineWithElement();
    engine.setVolume(80);
    engine.setFade(0.5);
    expect(el.volume).toBeCloseTo(0.4);
    engine.setVolume(20);
    expect(el.volume).toBeCloseTo(0.1);
    engine.setFade(1);
    expect(el.volume).toBeCloseTo(0.2);
  });
});
