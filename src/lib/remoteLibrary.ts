/** Isi pustaka untuk HP, dan perubahan bintang serta playlist dari HP. Bentuk pesannya di docs/rencana-samakan.md, repo Sonarix-Android. */
import type Database from "@tauri-apps/plugin-sql";
import { createPlaylist, deletePlaylist, getDbPath, getSetting, renamePlaylist, setPlaylistSongs, setRatings, setSetting } from "./db";

/** Nomor, nama file, ukuran, judul, artis, lamanya dalam milidetik, album, dan 1 kalau punya cover. */
type RemoteSong = [number, string, number, string, string, number, string, 0 | 1];
export interface RemoteList { id: number; name: string; songs: number[] }
export interface RemoteLibrary { rev: string; songs: RemoteSong[]; stars: [number, number][]; lists: RemoteList[] }

export type LibraryChange =
  | { t: "stars"; value: [number, number][] }
  | { t: "list"; value: { id: number; name: string } }
  | { t: "drop"; value: number }
  | { t: "songs"; value: { id: number; was: number | null; songs: number[] } };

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
  const rows = await db.select<{ id: number; path: string; file_size: number | null; title: string | null; artist: string | null; duration: number | null; album: string | null; covered: number; stars: number | null }[]>(
    `SELECT s.id, s.path, s.file_size, s.title, s.artist, s.duration, s.album, COALESCE(s.cover_art, '') <> '' AS covered, r.stars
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
      r.album ?? "", r.covered ? 1 : 0,
    ]),
    stars: rows.filter(r => r.stars).map((r): [number, number] => [r.id, r.stars!]),
    lists,
  };
  return { rev: hash(JSON.stringify(content)), ...content };
}

async function playlistSongs(db: Database, id: number): Promise<number[]> {
  const rows = await db.select<{ song_id: number }[]>("SELECT song_id FROM playlist_songs WHERE playlist_id = $1 ORDER BY position, song_id", [id]);
  return rows.map(r => r.song_id);
}

/** Salinan database sebelum HP mengubah apa pun untuk pertama kali. Gagal berarti perubahannya tidak boleh dijalankan. */
async function backupOnce(db: Database): Promise<void> {
  if (await getSetting(db, BACKUP_KEY)) return;
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const copy = (await getDbPath()).replace(/^sqlite:/, "").replace(/\.db$/, `-sebelum-disamakan-${stamp}.db`);
  await db.execute("VACUUM INTO $1", [copy]);
  await setSetting(db, BACKUP_KEY, copy);
}

/** Sidik isi satu playlist. HP menghitungnya dengan cara yang sama. */
export const markOf = (songs: number[]): number => songs.reduce((h, id) => (Math.imul(h, 31) + id) | 0, 1);

/** Menjalankan perubahan dari HP. false kalau tidak ada yang diubah. */
export async function runChange(db: Database, change: LibraryChange): Promise<boolean> {
  if (change.t === "songs") {
    // HP mengirim isi lengkapnya. Kalau playlistnya sudah berubah sejak HP melihatnya, perubahan itu akan hilang,
    // jadi HP dibiarkan melihat isi yang baru dan mengirim lagi.
    const { id, was, songs } = change.value;
    if (was != null && was !== markOf(await playlistSongs(db, id))) return false;
    await backupOnce(db);
    await setPlaylistSongs(db, id, songs);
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
