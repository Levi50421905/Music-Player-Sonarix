/**
 * usePlaybackPersist.ts — Save & restore playback position + session on restart.
 */

import { useEffect, useRef } from "react";
import { audioEngine } from "../lib/audioEngine";
import { usePlayerStore, useSettingsStore } from "../store";
import type { Song } from "../lib/db";

const LS_KEY       = "sonarix-playback-position";
const SAVE_EVERY   = 5_000;
const MIN_TIME     = 3;
const MAX_AGE_DAYS = 7;

interface SavedPosition {
  songId:   number;
  songPath: string;
  time:     number;
  savedAt:  number;
}

/** Dipanggil tepat sebelum lagu dilanjutkan dari posisi lama, yang bukan berarti baru didengarkan. */
type OnResume = (time: number, duration: number) => void;

/** Posisi dari sesi sebelumnya. Hanya untuk pemutaran pertama sejak aplikasi dibuka. */
let pendingSeek: SavedPosition | null = null;

const isCurrent = (saved: SavedPosition) => {
  const song = usePlayerStore.getState().currentSong;
  return !!song && (song.id === saved.songId || song.path === saved.songPath);
};

export function savePlaybackPosition(song: Song, time: number): void {
  if (!song || time < MIN_TIME) return;
  try {
    const data: SavedPosition = {
      songId:   song.id,
      songPath: song.path,
      time,
      savedAt:  Date.now(),
    };
    localStorage.setItem(LS_KEY, JSON.stringify(data));
  } catch { /* quota */ }
}

function loadPlaybackPosition(): SavedPosition | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as SavedPosition;
    const maxAge = MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
    if (Date.now() - data.savedAt > maxAge) {
      localStorage.removeItem(LS_KEY);
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

export function clearSavedPlayback(): void {
  try { localStorage.removeItem(LS_KEY); } catch {}
  pendingSeek = null;
}

function saveNowFromEngine(): void {
  const { currentSong } = usePlayerStore.getState();
  const t = audioEngine.currentTime;
  if (currentSong && t >= MIN_TIME) savePlaybackPosition(currentSong, t);
}

/** Berhenti menunggu kalau lagunya sudah diganti. */
function seekWhenReady(saved: SavedPosition, onResume?: OnResume, maxAttempts = 20): Promise<void> {
  return new Promise((resolve) => {
    const trySeek = () => {
      if (!isCurrent(saved)) { resolve(); return true; }
      if (audioEngine.duration > 0) {
        onResume?.(saved.time, audioEngine.duration);
        audioEngine.seek(Math.min(saved.time, audioEngine.duration - 1));
        resolve();
        return true;
      }
      return false;
    };

    if (trySeek()) return;

    let attempts = 0;
    const id = setInterval(() => {
      attempts++;
      if (trySeek() || attempts >= maxAttempts) {
        clearInterval(id);
        if (attempts >= maxAttempts) resolve();
      }
    }, 300);
  });
}

/** Dipanggil setiap lagu mulai diputar. Lagu apa pun yang diputar menghanguskan posisi tersimpan. */
export function applyPendingSeek(song: Song, onResume?: OnResume): void {
  const saved = pendingSeek;
  pendingSeek = null;
  if (saved && (saved.songId === song.id || saved.songPath === song.path)) {
    setTimeout(() => { seekWhenReady(saved, onResume); }, 400);
  }
}

/** Load last song paused at saved position (called once after library + hydration). */
export async function restorePlaybackSession(
  setCurrentTime: (t: number) => void,
  setDuration: (d: number) => void,
  setProgress: (p: number) => void,
  onResume?: OnResume,
): Promise<void> {
  const { currentSong, setIsPlaying } = usePlayerStore.getState();
  if (!currentSong?.path) return;

  const saved = loadPlaybackPosition();
  if (saved && !isCurrent(saved)) clearSavedPlayback();
  else pendingSeek = saved;

  try {
    const ok = await audioEngine.prepare(currentSong.path);
    if (!ok || usePlayerStore.getState().currentSong?.id !== currentSong.id) return;

    const { resumeBehavior } = useSettingsStore.getState() as { resumeBehavior?: "auto_play" | "paused" };
    setIsPlaying(resumeBehavior === "auto_play");

    if (pendingSeek) {
      const target = pendingSeek;
      pendingSeek = null;
      await seekWhenReady(target, onResume);
      const t = audioEngine.currentTime;
      const d = audioEngine.duration;
      setCurrentTime(t);
      if (d > 0) {
        setDuration(d);
        setProgress((t / d) * 100);
      }
      if (resumeBehavior === "auto_play") {
        audioEngine.resume();
      }
    } else {
      const d = audioEngine.duration;
      if (d > 0) {
        setDuration(d);
        setCurrentTime(0);
        setProgress(0);
      }
    }
  } catch (err) {
    console.warn("[PlaybackPersist] Session restore failed:", err);
  }
}

export function usePlaybackPersist() {
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    timerRef.current = setInterval(saveNowFromEngine, SAVE_EVERY);
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, []);

  useEffect(() => {
    const onUnload = () => {
      saveNowFromEngine();
      usePlayerStore.getState()._rebuildUnified();
    };
    const onHide = () => {
      if (document.hidden) {
        saveNowFromEngine();
        usePlayerStore.getState()._rebuildUnified();
      }
    };

    window.addEventListener("pagehide", onUnload);
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("visibilitychange", onHide);

    let unlistenClose: (() => void) | undefined;
    (async () => {
      if (!(window as any).__TAURI_INTERNALS__) return;
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        // listen biasa, bukan onCloseRequested: yang itu memanggil destroy() sesudahnya,
        // padahal menutup atau menyembunyikan ke tray diurus Rust
        unlistenClose = await getCurrentWindow().listen("tauri://close-requested", () => {
          saveNowFromEngine();
          usePlayerStore.getState()._rebuildUnified();
        });
      } catch { /* non-tauri */ }
    })();

    return () => {
      window.removeEventListener("pagehide", onUnload);
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("visibilitychange", onHide);
      unlistenClose?.();
    };
  }, []);

}
