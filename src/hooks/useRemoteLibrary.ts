/** Bintang dan playlist yang sama dengan HP: mengirim isi pustaka kalau diminta, dan menjalankan perubahan dari HP. */
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getAllSongs, getDb, getPlaylists } from "../lib/db";
import { libraryChanged, onLibraryChange } from "../lib/libraryChanges";
import { LibraryChanges, readLibrary, type LibraryChange } from "../lib/remoteLibrary";
import { useLibraryStore, usePlayerStore } from "../store";

/** HP mengirim beberapa perubahan sekaligus. Isi pustaka dikirim sekali, setelah yang terakhir. */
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
    /** Isi terakhir yang dikirim. null: belum ada HP yang meminta. */
    let sent: string | null = null;
    let work = Promise.resolve();
    const changes = new LibraryChanges();

    const send = async (known: string) => {
      const library = await readLibrary(await getDb());
      sent = library.rev;
      await invoke("remote_publish", { kind: "library", data: library.rev === known ? { rev: library.rev, same: true } : library });
    };
    /** Satu per satu, menurut urutan datangnya. Yang gagal tidak menghentikan yang berikutnya. */
    const next = (job: () => Promise<void>) => { work = work.then(() => (stopped ? undefined : job())).catch(e => console.warn("[remote] pustaka:", e)); };
    const sendSoon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => next(() => send(sent ?? "")), QUIET_MS);
    };

    const handle = (m: Message) => {
      if (!KINDS.includes(m.t)) return;
      if (m.t === "library") {
        changes.reset();
        clearTimeout(timer);
        next(() => send(m.value));
        return;
      }
      next(async () => {
        let done = true;
        try {
          done = await changes.run(await getDb(), m as LibraryChange);
          if (done) { await show(); libraryChanged("remote"); }
        } finally {
          // Juga kalau gagal: HP menunggu jawaban untuk tahu apa yang benar-benar tersimpan.
          if (done) sendSoon();
        }
      });
    };
    const forget = onLibraryChange(from => { if (from === "here" && sent !== null) sendSoon(); });
    listen<Message>("remote:command", e => handle(e.payload)).then(s => { if (stopped) s(); else stop = s; }).catch(() => {});
    return () => { stopped = true; clearTimeout(timer); forget(); stop?.(); };
  }, []);
}
