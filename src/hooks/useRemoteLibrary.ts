/** Bintang dan playlist yang sama dengan HP: mengirim isi pustaka kalau diminta, dan menjalankan perubahan dari HP. */
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getAllSongs, getDb, getPlaylists } from "../lib/db";
import { libraryChanged, onLibraryChange } from "../lib/libraryChanges";
import { readLibrary, runChange, type LibraryChange } from "../lib/remoteLibrary";
import { useLibraryStore, usePlayerStore } from "../store";

/** Beberapa perubahan beruntun di PC cukup dikabarkan sekali. */
const QUIET_MS = 500;

type Message = { t: "library"; value: string } | LibraryChange | { t: "other" };
const KINDS = ["library", "stars", "list", "drop", "songs"];

/** Menampilkan yang baru diubah HP di daftar lagu, pemutar, dan daftar playlist. */
async function show() {
  const db = await getDb();
  const [songs, playlists] = await Promise.all([getAllSongs(db), getPlaylists(db)]);
  const stars = new Map(songs.map(s => [s.id, s.stars]));
  useLibraryStore.getState().setSongs(prev => prev.map(s => (s.stars ?? 0) === (stars.get(s.id) ?? 0) ? s : { ...s, stars: stars.get(s.id) }));
  const { currentSong, setCurrentSong } = usePlayerStore.getState();
  if (currentSong && (currentSong.stars ?? 0) !== (stars.get(currentSong.id) ?? 0)) setCurrentSong({ ...currentSong, stars: stars.get(currentSong.id) });
  useLibraryStore.getState().setPlaylists(playlists);
}

export function useRemoteLibrary() {
  useEffect(() => {
    let stopped = false;
    let stop: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** Sidik isi yang terakhir disebut ke HP. null: belum ada HP yang meminta. */
    let told: string | null = null;
    let work = Promise.resolve();

    const publish = (data: object) => invoke("remote_publish", { kind: "library", data });
    /** `re` membuat HP tahu bahwa semua yang dikirimnya sebelum permintaan itu sudah termasuk. */
    const answer = async (re: string) => {
      const { rev, ...content } = await readLibrary(await getDb());
      told = rev;
      await publish(rev === re ? { re, rev } : { re, rev, ...content });
    };
    /** Kabar singkat. Isinya diminta HP kalau perlu. */
    const announce = async () => {
      const { rev } = await readLibrary(await getDb());
      if (rev === told) return;
      told = rev;
      await publish({ rev });
    };
    /** Satu per satu, menurut urutan datangnya. Yang gagal tidak menghentikan yang berikutnya. */
    const next = (job: () => Promise<void>) => { work = work.then(() => (stopped ? undefined : job())).catch(e => console.warn("[remote] pustaka:", e)); };

    const handle = (m: Message) => {
      if (!KINDS.includes(m.t)) return;
      next(async () => {
        if (m.t === "library") await answer(m.value);
        else if (await runChange(await getDb(), m as LibraryChange)) { await show(); libraryChanged("remote"); }
      });
    };
    // Juga untuk perubahan dari HP: HP lain perlu tahu, dan pengirimnya bisa putus sebelum bertanya lagi.
    const forget = onLibraryChange(() => {
      if (told === null) return;
      clearTimeout(timer);
      timer = setTimeout(() => next(announce), QUIET_MS);
    });
    listen<Message>("remote:command", e => handle(e.payload)).then(s => { if (stopped) s(); else stop = s; }).catch(() => {});
    return () => { stopped = true; clearTimeout(timer); forget(); stop?.(); };
  }, []);
}
