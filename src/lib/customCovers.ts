/**
 * customCovers.ts — sampul pilihan pengguna untuk album dan artis.
 *
 * Disimpan di tabel custom_covers. Jumlahnya kecil, jadi semuanya dimuat
 * sekali ke memori; komponen berlangganan lewat useCustomCover().
 */
import { useSyncExternalStore } from "react";
import { getDb } from "./db";

export type CoverKind = "album" | "artist";

const covers = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;
let loading: Promise<void> | null = null;

const id = (kind: CoverKind, key: string) => `${kind}\u0000${key}`;
export const albumCoverKey = (album: string, artist: string) => `${album}__${artist}`;

let tableReady: Promise<void> | null = null;
/** Pastikan tabel ada (aman dipanggil berulang; juga menutup kasus DB lama yang belum dimigrasi). */
function ensureTable(): Promise<void> {
  if (!tableReady) {
    tableReady = getDb().then(db => db.execute(
      "CREATE TABLE IF NOT EXISTS custom_covers (kind TEXT NOT NULL, key TEXT NOT NULL, image TEXT NOT NULL, PRIMARY KEY(kind, key))",
    )).then(() => undefined);
    tableReady.catch(() => { tableReady = null; });
  }
  return tableReady;
}

function emit() {
  version++;
  listeners.forEach(l => l());
}

export function loadCustomCovers(): Promise<void> {
  if (!loading) {
    loading = (async () => {
      try {
        await ensureTable();
        const db = await getDb();
        const rows = await db.select<{ kind: CoverKind; key: string; image: string }[]>(
          "SELECT kind, key, image FROM custom_covers",
        );
        covers.clear();
        for (const r of rows) covers.set(id(r.kind, r.key), r.image);
        emit();
      } catch (e) {
        console.warn("[customCovers] gagal memuat", e);
      }
    })();
  }
  return loading;
}

export async function setCustomCover(kind: CoverKind, key: string, image: string | null): Promise<void> {
  await ensureTable();
  const db = await getDb();
  if (image) {
    await db.execute(
      "INSERT INTO custom_covers (kind, key, image) VALUES ($1, $2, $3) ON CONFLICT(kind, key) DO UPDATE SET image = excluded.image",
      [kind, key, image],
    );
    covers.set(id(kind, key), image);
  } else {
    await db.execute("DELETE FROM custom_covers WHERE kind = $1 AND key = $2", [kind, key]);
    covers.delete(id(kind, key));
  }
  emit();
}

function subscribe(l: () => void) {
  listeners.add(l);
  void loadCustomCovers();
  return () => { listeners.delete(l); };
}

/** Sampul pilihan untuk album/artis ini, atau null. Ikut berubah saat diganti. */
export function useCustomCover(kind: CoverKind, key: string): string | null {
  useSyncExternalStore(subscribe, () => version);
  return covers.get(id(kind, key)) ?? null;
}
