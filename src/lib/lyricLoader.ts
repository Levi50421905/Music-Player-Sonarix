/**
 * lyricLoader.ts — Load LRC for mini player / cache (independent of LyricsPanel mount)
 */

import { readTextFile } from "@tauri-apps/plugin-fs";
import { invoke } from "@tauri-apps/api/core";
import { parseLrc, getLrcPath, type LyricLine, type ParsedLrc } from "./lrcParser";
import { setLyricCache } from "./lyricCache";

const LS_LYRICS_CACHE = "sonarix-lyrics-offline-cache";

interface CachedLyrics {
  path: string;
  lines: LyricLine[];
  savedAt: number;
}

function loadOfflineCache(): Record<string, CachedLyrics> {
  try {
    return JSON.parse(localStorage.getItem(LS_LYRICS_CACHE) ?? "{}");
  } catch {
    return {};
  }
}

function saveOfflineCache(path: string, lines: LyricLine[]): void {
  try {
    const all = loadOfflineCache();
    all[path] = { path, lines, savedAt: Date.now() };
    const keys = Object.keys(all);
    if (keys.length > 200) {
      keys.sort((a, b) => (all[a].savedAt ?? 0) - (all[b].savedAt ?? 0));
      for (let i = 0; i < keys.length - 200; i++) delete all[keys[i]];
    }
    localStorage.setItem(LS_LYRICS_CACHE, JSON.stringify(all));
  } catch { /* quota */ }
}

/**
 * Ubah teks lirik (LRC bertimestamp atau teks biasa) jadi ParsedLrc.
 * Teks tanpa timestamp diberi jarak 5 detik per baris, sama seperti lirik online biasa.
 */
export function parseLyricsText(content: string): ParsedLrc | null {
  if (!content?.trim()) return null;
  const parsed = parseLrc(content);
  if (parsed.lines.length > 0) return parsed;
  const lines = content
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 2000)
    .map((text, i) => ({ time: i * 5, text }));
  return lines.length ? { metadata: {}, lines } : null;
}

/** Lirik yang tertanam di tag file lagu (dibaca di Rust lewat lofty). */
export async function readEmbeddedLyrics(songPath: string): Promise<ParsedLrc | null> {
  try {
    const text = await invoke<string | null>("read_embedded_lyrics", { path: songPath });
    return text ? parseLyricsText(text) : null;
  } catch {
    return null;
  }
}

/** Lirik dari file .lrc bernama sama di folder lagu. */
export async function readSidecarLyrics(songPath: string): Promise<ParsedLrc | null> {
  try {
    const parsed = parseLrc(await readTextFile(getLrcPath(songPath)));
    return parsed.lines.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

/** Lirik dari file lagu sendiri: tag bawaan dulu, lalu .lrc di sebelahnya. */
export async function readLocalLyrics(songPath: string): Promise<ParsedLrc | null> {
  return (await readEmbeddedLyrics(songPath)) ?? (await readSidecarLyrics(songPath));
}

/**
 * Load lyrics for a song path into lyricCache. Returns true if lines found.
 * Urutan: lirik di file lagu → .lrc → cache lirik online.
 */
export async function ensureLyricsLoaded(
  songPath: string,
  offlineCacheEnabled = true,
): Promise<boolean> {
  if (!songPath) return false;

  const local = await readLocalLyrics(songPath);
  if (local) {
    setLyricCache(songPath, local.lines);
    return true;
  }

  if (offlineCacheEnabled) {
    const cached = loadOfflineCache()[songPath];
    if (cached?.lines?.length) {
      setLyricCache(songPath, cached.lines);
      return true;
    }
  }

  return false;
}

export function cacheLyricsOffline(songPath: string, lines: LyricLine[]): void {
  saveOfflineCache(songPath, lines);
}
