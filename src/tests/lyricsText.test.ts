import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@tauri-apps/plugin-fs", () => ({ readTextFile: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { readTextFile } from "@tauri-apps/plugin-fs";
import { invoke } from "@tauri-apps/api/core";
import { parseLyricsText, readLocalLyrics } from "../lib/lyricLoader";
import { getActiveLine, UNSYNCED_TIME } from "../lib/lrcParser";

describe("parseLyricsText", () => {
  it("membaca lirik LRC yang tertanam di tag file", () => {
    const parsed = parseLyricsText("[00:13.310]嫌われているような\r\n[00:26.120]見上げた部屋の灯り");
    expect(parsed?.lines.map((l) => l.time)).toEqual([13.31, 26.12]);
    expect(parsed?.lines[0].text).toBe("嫌われているような");
  });

  it("teks tanpa timestamp ditandai tidak sinkron", () => {
    const parsed = parseLyricsText("baris satu\n\nbaris dua");
    expect(parsed?.lines).toEqual([
      { time: UNSYNCED_TIME, text: "baris satu" },
      { time: UNSYNCED_TIME, text: "baris dua" },
    ]);
  });

  it("teks kosong dianggap tidak ada lirik", () => {
    expect(parseLyricsText("   ")).toBeNull();
  });
});

describe("getActiveLine untuk lirik teks biasa", () => {
  it("tidak pernah menyorot baris", () => {
    const lines = [{ time: UNSYNCED_TIME, text: "a" }, { time: UNSYNCED_TIME, text: "b" }];
    expect(getActiveLine(lines, 0)).toBe(-1);
    expect(getActiveLine(lines, 120)).toBe(-1);
  });
});

describe("readLocalLyrics", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    vi.mocked(readTextFile).mockReset();
  });

  it("lirik .lrc sinkron menang atas tag file yang cuma teks biasa", async () => {
    vi.mocked(invoke).mockResolvedValue("同じ方向に並んだ団地の窓に\nいくつ しあわせが存在するか数えて");
    vi.mocked(readTextFile).mockResolvedValue("[00:16.86]同じ方向に並んだ団地の窓に\n[00:23.61]いくつ しあわせが存在するか数えて");
    const parsed = await readLocalLyrics("H:/x/Nogizaka46 - Arigachina Renai.flac");
    expect(parsed?.lines.map((l) => l.time)).toEqual([16.86, 23.61]);
  });

  it("tag file bertimestamp dipakai tanpa melihat .lrc", async () => {
    vi.mocked(invoke).mockResolvedValue("[00:13.31]嫌われているような");
    const parsed = await readLocalLyrics("H:/x/Namidairo - YUI.flac");
    expect(parsed?.lines[0].time).toBe(13.31);
    expect(readTextFile).not.toHaveBeenCalled();
  });

  it("tag file teks biasa tetap dipakai kalau tidak ada .lrc", async () => {
    vi.mocked(invoke).mockResolvedValue("baris satu\nbaris dua");
    vi.mocked(readTextFile).mockRejectedValue(new Error("not found"));
    const parsed = await readLocalLyrics("H:/x/lagu.flac");
    expect(parsed?.lines.map((l) => l.time)).toEqual([UNSYNCED_TIME, UNSYNCED_TIME]);
  });
});
