import { describe, it, expect, vi } from "vitest";

vi.mock("@tauri-apps/plugin-fs", () => ({ readTextFile: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { parseLyricsText } from "../lib/lyricLoader";

describe("parseLyricsText", () => {
  it("membaca lirik LRC yang tertanam di tag file", () => {
    const parsed = parseLyricsText("[00:13.310]嫌われているような\r\n[00:26.120]見上げた部屋の灯り");
    expect(parsed?.lines.map((l) => l.time)).toEqual([13.31, 26.12]);
    expect(parsed?.lines[0].text).toBe("嫌われているような");
  });

  it("teks tanpa timestamp jadi baris berjarak 5 detik", () => {
    const parsed = parseLyricsText("baris satu\n\nbaris dua");
    expect(parsed?.lines).toEqual([
      { time: 0, text: "baris satu" },
      { time: 5, text: "baris dua" },
    ]);
  });

  it("teks kosong dianggap tidak ada lirik", () => {
    expect(parseLyricsText("   ")).toBeNull();
  });
});
