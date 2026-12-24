// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, cleanup, screen } from "@testing-library/react";
import NowPlayingFullscreen from "../components/Player/NowPlayingFullscreen";
import { useKeyboardShortcuts } from "../components/Player/useKeyboardShortcuts";
import { audioEngine } from "../lib/audioEngine";
import { usePlayerStore } from "../store";

vi.mock("../components/Waveform/WaveformSeekbar", () => ({ default: () => null }));

const calls: string[] = [];
const say = (name: string) => () => { calls.push(name); };

/** Susunan yang sama dengan App: pintasan selalu terpasang, layar penuh di atasnya. */
function Player({ fullscreen }: { fullscreen: boolean }) {
  useKeyboardShortcuts({
    onPlayPause: say("putar/jeda"), onNext: say("berikutnya"), onPrev: say("sebelumnya"), onToggleShuffle: say("acak"), onCycleRepeat: say("ulang"),
    onToggleMini: say("mini"), onToggleLyrics: say("lirik"), onOpenSettings: say("setelan"), onFocusSearch: say("cari"),
  });
  return (
    <>
      <input aria-label="Cari" />
      <NowPlayingFullscreen
        open={fullscreen} onClose={say("tutup")} onPlayPause={say("putar/jeda")} onNext={say("berikutnya")} onPrev={say("sebelumnya")}
        progress={0} isPlaying
      />
    </>
  );
}

describe("pintasan keyboard", () => {
  beforeEach(() => {
    calls.length = 0;
    vi.spyOn(audioEngine, "seek").mockImplementation(s => { calls.push(`ke ${s}`); });
    vi.spyOn(audioEngine, "currentTime", "get").mockReturnValue(60);
    usePlayerStore.setState({ currentSong: { id: 1, path: "", title: "One-Half", artist: "GFRIEND", album: "Rainbow" } as any, volume: 80 });
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  const press = (code: string, more: KeyboardEventInit = {}, at: Element = document.body) =>
    fireEvent.keyDown(at, { code, key: code === "Space" ? " " : code, bubbles: true, cancelable: true, ...more });

  for (const fullscreen of [false, true]) {
    const place = fullscreen ? "di layar penuh" : "di halaman biasa";

    it(`spasi memutar atau menjeda sekali saja ${place}`, () => {
      render(<Player fullscreen={fullscreen} />);
      press("Space");
      expect(calls).toEqual(["putar/jeda"]);
    });

    it(`panah melompat 5 detik, dengan Shift mengganti satu lagu ${place}`, () => {
      render(<Player fullscreen={fullscreen} />);
      press("ArrowRight"); press("ArrowLeft"); press("ArrowRight", { shiftKey: true }); press("ArrowLeft", { shiftKey: true });
      expect(calls).toEqual(["ke 65", "ke 55", "berikutnya", "sebelumnya"]);
    });
  }

  it("spasi yang ditahan tidak memutar dan menjeda berulang-ulang", () => {
    render(<Player fullscreen />);
    press("Space"); press("Space", { repeat: true }); press("Space", { repeat: true });
    expect(calls).toEqual(["putar/jeda"]);
  });

  it("sesudah volume digeser, spasi tetap berlaku dan panah tetap milik geserannya", () => {
    render(<Player fullscreen />);
    const volume = screen.getByLabelText("Volume");
    press("Space", {}, volume);
    expect(press("ArrowRight", {}, volume)).toBe(true);
    expect(calls).toEqual(["putar/jeda"]);
  });

  it("spasi di kolom ketik tetap menulis spasi", () => {
    render(<Player fullscreen={false} />);
    expect(press("Space", {}, screen.getByLabelText("Cari"))).toBe(true);
    expect(calls).toEqual([]);
  });

  it("Esc menutup layar penuh", () => {
    render(<Player fullscreen />);
    press("Escape");
    expect(calls).toEqual(["tutup"]);
  });
});
