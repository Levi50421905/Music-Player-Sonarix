// @vitest-environment jsdom
/** Database di sini sungguhan (SQLite bawaan Node), jadi perintah SQL-nya ikut diuji. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const env = vi.hoisted(() => ({
  db: null as any,
  sent: [] as any[],
  handler: null as null | ((e: { payload: any }) => void),
  failBackup: false,
  copies: [] as string[],
}));
vi.mock("@tauri-apps/api/path", () => ({ appLocalDataDir: async () => "C:/uji", resourceDir: async () => "C:/uji" }));
vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => p,
  invoke: vi.fn(async (cmd: string, args: any) => { if (cmd === "remote_publish") env.sent.push(args.data); }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_: string, fn: any) => { env.handler = fn; return () => { env.handler = null; }; }),
}));
vi.mock("@tauri-apps/plugin-sql", () => ({
  default: {
    load: async () => {
      const bind = (params?: unknown[]) => Object.fromEntries((params ?? []).map((v, i) => [`$${i + 1}`, v ?? null]));
      return {
        select: async (sql: string, params?: unknown[]) => env.db.prepare(sql).all(bind(params)),
        execute: async (sql: string, params?: unknown[]) => {
          if (sql.startsWith("VACUUM INTO")) {
            if (env.failBackup) throw new Error("disk penuh");
            env.copies.push(params![0] as string);
            return { lastInsertId: 0, rowsAffected: 0 };
          }
          if (!params) { env.db.exec(sql); return { lastInsertId: 0, rowsAffected: 0 }; }
          const r = env.db.prepare(sql).run(bind(params));
          return { lastInsertId: Number(r.lastInsertRowid), rowsAffected: r.changes };
        },
        close: async () => {},
      };
    },
  },
}));

import { useRemoteLibrary } from "../hooks/useRemoteLibrary";
import { addToPlaylist, closeDb, createPlaylist, getDb, getSetting, removeFromPlaylist, reorderPlaylistSongs, setRating } from "../lib/db";
import { markOf, readLibrary } from "../lib/remoteLibrary";
import { useLibraryStore, usePlayerStore } from "../store";

// Vite belum mengenal modul ini, jadi diminta langsung ke Node.
const { DatabaseSync } = (process as any).getBuiltinModule("node:sqlite");
const send = (payload: any) => act(async () => { env.handler!({ payload }); await vi.advanceTimersByTimeAsync(1); });
const wait = (ms = 600) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const last = () => env.sent[env.sent.length - 1];
const songs = async (list: number) => (await readLibrary(await getDb())).lists.find(l => l.id === list)?.songs;

describe("bintang dan playlist dari HP", () => {
  let view: { unmount(): void };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    env.db = new DatabaseSync(":memory:");
    env.db.exec("PRAGMA foreign_keys = ON");
    env.sent.length = 0; env.copies.length = 0; env.failBackup = false;
    const db = await getDb();
    for (let i = 1; i <= 5; i++) {
      await db.execute("INSERT INTO songs (path, title, artist, duration, file_size) VALUES ($1,$2,$3,$4,$5)",
        [i % 2 ? `C:\\Musik\\${i}.flac` : `D:/Musik/${i}.flac`, `Lagu ${i}`, "Aimer", 200.4996, 100 + i]);
    }
    useLibraryStore.setState({ songs: [1, 2, 3, 4, 5].map(id => ({ id, title: `Lagu ${id}` })) as any, playlists: [] });
    usePlayerStore.setState({ currentSong: { id: 1, title: "Lagu 1" } as any });
    view = renderHook(() => useRemoteLibrary());
    await wait(1);
  });
  afterEach(async () => { view.unmount(); await closeDb(); env.db.close(); vi.useRealTimers(); });

  it("isi pustaka dikirim kalau diminta", async () => {
    const db = await getDb();
    await setRating(db, 2, 4);
    const id = await createPlaylist(db, "Malam");
    await addToPlaylist(db, id, 3); await addToPlaylist(db, id, 1);
    await db.execute("UPDATE songs SET album = $1, cover_art = $2 WHERE id = 2", ["Fever Season", "file:C:/uji/2.jpg"]);
    await db.execute("UPDATE songs SET cover_art = $1 WHERE id = 1", [""]);
    await wait();
    expect(env.sent, "belum ada yang meminta").toEqual([]);
    await send({ t: "library", value: "" });
    expect(last().songs.slice(0, 2)).toEqual([[1, "1.flac", 101, "Lagu 1", "Aimer", 200500, "", 0], [2, "2.flac", 102, "Lagu 2", "Aimer", 200500, "Fever Season", 1]]);
    expect(last().stars).toEqual([[2, 4]]);
    expect(last().lists).toEqual([{ id, name: "Malam", songs: [3, 1] }]);
    expect(last().re).toBe("");
    const { rev } = last();
    await send({ t: "library", value: rev });
    expect(last(), "isinya tidak dikirim lagi kalau HP sudah punya").toEqual({ re: rev, rev });
  });

  it("sidik isi berubah kalau bintang, isi, urutan, atau nama playlist berubah", async () => {
    const db = await getDb();
    const id = await createPlaylist(db, "Malam");
    const revs = [(await readLibrary(db)).rev];
    expect((await readLibrary(db)).rev).toBe(revs[0]);
    const step = async (job: Promise<unknown>) => { await job; revs.push((await readLibrary(db)).rev); };
    await step(setRating(db, 1, 3));
    await step(addToPlaylist(db, id, 1));
    await step(addToPlaylist(db, id, 2));
    await step(reorderPlaylistSongs(db, id, [2, 1]));
    await step(removeFromPlaylist(db, id, 1));
    expect(new Set(revs).size).toBe(6);
  });

  it("bintang tersimpan dan langsung terlihat", async () => {
    await setRating(await getDb(), 3, 5);
    await send({ t: "library", value: "" });
    await send({ t: "stars", value: [[1, 4], [3, 0], [99, 5]] });
    expect(useLibraryStore.getState().songs.map(s => s.stars ?? 0)).toEqual([4, 0, 0, 0, 0]);
    expect(usePlayerStore.getState().currentSong?.stars).toBe(4);
    await send({ t: "library", value: "a1" });
    expect(last().stars).toEqual([[1, 4]]);
  });

  it("playlist dibuat, diisi, diganti nama, dan dihapus", async () => {
    await send({ t: "list", value: { id: 0, name: "Pagi" } });
    const id = useLibraryStore.getState().playlists[0].id;
    await send({ t: "songs", value: { id, songs: [5, 1, 99] } });
    expect(await songs(id), "lagu yang tidak ada dilewati").toEqual([5, 1]);
    await send({ t: "songs", value: { id, songs: [1, 2, 5] } });
    expect(await songs(id)).toEqual([1, 2, 5]);
    await send({ t: "songs", value: { id, songs: [] } });
    expect(await songs(id)).toEqual([]);
    await send({ t: "list", value: { id, name: "Subuh" } });
    expect(useLibraryStore.getState().playlists.map(p => p.name)).toEqual(["Subuh"]);
    await send({ t: "drop", value: id });
    expect(useLibraryStore.getState().playlists).toEqual([]);
  });

  it("isi playlist yang dihitung HP dari keadaan lama tidak dipakai", async () => {
    const db = await getDb();
    const id = await createPlaylist(db, "Malam");
    await addToPlaylist(db, id, 1);
    // Sidik dari [1], sama dengan yang dihitung HP. Lagu 5 lalu ditambahkan di PC atau dari HP lain.
    const was = 32;
    await addToPlaylist(db, id, 5);
    await send({ t: "songs", value: { id, was, songs: [1, 2] } });
    expect(await songs(id), "lagu 5 tidak hilang").toEqual([1, 5]);
    expect(env.copies, "tidak ada yang berubah").toEqual([]);
    expect(markOf([1])).toBe(was);
    await send({ t: "songs", value: { id, was: markOf([1, 5]), songs: [1, 5, 2] } });
    expect(await songs(id)).toEqual([1, 5, 2]);
    await send({ t: "songs", value: { id, was: null, songs: [2] } });
    expect(await songs(id), "HP versi lama tidak mengirim sidik").toEqual([2]);
  });

  it("sidik playlist sama dengan hitungan HP", () => {
    expect([markOf([]), markOf([1, 5]), markOf([2147483647, 791, 3, 88, 12345678])]).toEqual([1, 997, -2083862048]);
  });

  it("database disalin sekali sebelum perubahan pertama", async () => {
    await send({ t: "library", value: "" });
    expect(env.copies, "membaca saja tidak perlu salinan").toEqual([]);
    await send({ t: "stars", value: [[1, 4]] });
    await send({ t: "stars", value: [[2, 4]] });
    expect(env.copies).toHaveLength(1);
    expect(env.copies[0]).toMatch(/^C:\/uji\/sonarix-sebelum-disamakan-\d{14}\.db$/);
    expect(await getSetting(await getDb(), "remote_sync_backup")).toBe(env.copies[0]);
  });

  it("tidak ada yang diubah kalau salinannya gagal", async () => {
    env.failBackup = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await send({ t: "library", value: "" });
    await send({ t: "stars", value: [[1, 4]] });
    await send({ t: "list", value: { id: 0, name: "Pagi" } });
    const { rev } = env.sent[0];
    await send({ t: "library", value: rev });
    expect(last(), "HP melihat isinya masih sama").toEqual({ re: rev, rev });
    expect(useLibraryStore.getState().playlists).toEqual([]);
  });

  it("permintaan sesudah perubahan dijawab dengan semua perubahannya", async () => {
    await send({ t: "library", value: "" });
    act(() => {
      for (let i = 1; i <= 5; i++) env.handler!({ payload: { t: "stars", value: [[i, 3]] } });
      env.handler!({ payload: { t: "library", value: "a1" } });
    });
    await wait();
    expect(env.sent).toHaveLength(2);
    expect(last().re).toBe("a1");
    expect(last().stars).toHaveLength(5);
  });

  it("perubahan di PC hanya dikabarkan, sekali untuk yang beruntun", async () => {
    await send({ t: "library", value: "" });
    const db = await getDb();
    await setRating(db, 1, 5);
    await setRating(db, 2, 5);
    await wait();
    expect(env.sent).toHaveLength(2);
    expect(Object.keys(last()), "isinya diminta HP sendiri").toEqual(["rev"]);
    expect(last().rev).not.toBe(env.sent[0].rev);
    await removeFromPlaylist(db, 99, 1);
    await wait();
    expect(env.sent, "tidak ada yang berubah").toHaveLength(2);
  });

  it("perubahan dari satu HP dikabarkan ke HP lain", async () => {
    await send({ t: "library", value: "" });
    await send({ t: "stars", value: [[1, 4]] });
    await wait();
    expect(env.sent, "HP pengirimnya putus sebelum memastikan").toHaveLength(2);
    expect(Object.keys(last())).toEqual(["rev"]);
    await send({ t: "stars", value: [[2, 4]] });
    await send({ t: "library", value: "a1" });
    await wait();
    expect(env.sent, "jawaban untuk pengirimnya sudah sampai ke semua HP").toHaveLength(3);
  });

  it("perintah pemutar diabaikan", async () => {
    await send({ t: "next" });
    await wait();
    expect(env.sent).toEqual([]);
  });
});
