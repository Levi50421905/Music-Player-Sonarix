/** Isi pustaka untuk HP, dan perubahan bintang serta playlist dari HP. Bentuk pesannya di docs/rencana-samakan.md, repo Sonarix-Android. */
import type Database from "@tauri-apps/plugin-sql";
import { createPlaylist, deletePlaylist, getDbPath, getSetting, renamePlaylist, setPlaylistSongs, setRatings, setSetting } from "./db";

/** Nomor, nama file, ukuran, judul, artis, dan lamanya dalam milidetik. */
type RemoteSong = [number, string, number, string, string, number];
export interface RemoteList { id: number; name: string; songs: number[] }
export interface RemoteLibrary { rev: string; songs: RemoteSong[]; stars: [number, number][]; lists: RemoteList[] }

export type LibraryChange =
  | { t: "stars"; value: [number, number][] }
  | { t: "list"; value: { id: number; name: string } }
  | { t: "drop"; value: number }
  | { t: "songs"; value: { id: number; total: number; at: number; songs: number[] } };

const BACKUP_KEY = "remote_sync_backup";

/** Sidik isi: sama kalau isinya sama. */
function hash(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(16).padStart(8, "0") + (a >>> 0).toString(16).padStart(8, "0");
}

export async function readLibrary(db: Database): Promise<RemoteLibrary> {
  const rows = await db.select<{ id: number; path: string; file_size: number | null; title: string | null; artist: string | null; duration: number | null; stars: number | null }[]>(
    `SELECT s.id, s.path, s.file_size, s.title, s.artist, s.duration, r.stars
     FROM songs s LEFT JOIN ratings r ON r.song_id = s.id ORDER BY s.id`,
  );
  const lists = (await db.select<{ id: number; name: string }[]>("SELECT id, name FROM playlists ORDER BY id"))
    .map(l => ({ id: l.id, name: l.name, songs: [] as number[] }));
  const byId = new Map(lists.map(l => [l.id, l]));
  const members = await db.select<{ playlist_id: number; song_id: number }[]>(
    "SELECT playlist_id, song_id FROM playlist_songs ORDER BY playlist_id, position, song_id",
  );
  for (const m of members) byId.get(m.playlist_id)?.songs.push(m.song_id);
  const content = {
    songs: rows.map((r): RemoteSong => [
      r.id, r.path.split(/[\\/]/).pop() ?? "", r.file_size ?? 0, r.title ?? "", r.artist ?? "", Math.round((r.duration ?? 0) * 1000),
    ]),
    stars: rows.filter(r => r.stars).map((r): [number, number] => [r.id, r.stars!]),
    lists,
  };
  return { rev: hash(JSON.stringify(content)), ...content };
}

/** Salinan database sebelum HP mengubah apa pun untuk pertama kali. Gagal berarti perubahannya tidak boleh dijalankan. */
async function backupOnce(db: Database): Promise<void> {
  if (await getSetting(db, BACKUP_KEY)) return;
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const copy = (await getDbPath()).replace(/^sqlite:/, "").replace(/\.db$/, `-sebelum-disamakan-${stamp}.db`);
  await db.execute("VACUUM INTO $1", [copy]);
  await setSetting(db, BACKUP_KEY, copy);
}

/** Menjalankan perubahan dari HP. Isi playlist datang sepotong-sepotong dan baru dipakai setelah lengkap. */
export class LibraryChanges {
  private pending: { id: number; total: number; songs: number[] } | null = null;

  /** HP tersambung lagi: potongan yang belum lengkap tidak akan dilanjutkan. */
  reset() { this.pending = null; }

  /** false kalau belum ada yang berubah, karena masih menunggu potongan berikutnya. */
  async run(db: Database, change: LibraryChange): Promise<boolean> {
    if (change.t === "songs") {
      const { id, total, at, songs } = change.value;
      if (at === 0) this.pending = { id, total, songs: [] };
      const p = this.pending;
      if (!p || p.id !== id || p.total !== total || p.songs.length !== at) { this.pending = null; return false; }
      p.songs.push(...songs);
      if (p.songs.length < total) return false;
      this.pending = null;
      await backupOnce(db);
      await setPlaylistSongs(db, id, p.songs);
      return true;
    }
    await backupOnce(db);
    switch (change.t) {
      case "stars": await setRatings(db, change.value); break;
      case "list":
        if (change.value.id === 0) await createPlaylist(db, change.value.name);
        else await renamePlaylist(db, change.value.id, change.value.name);
        break;
      case "drop": await deletePlaylist(db, change.value); break;
    }
    return true;
  }
}
