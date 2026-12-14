/**
 * queueEngine.ts — logika antrian, acak dan ulang (murni, tanpa React/Zustand).
 *
 * Model (mengikuti pola Spotify untuk antrian manual dan Poweramp/foobar2000
 * untuk acak per kategori):
 *
 *   ┌ Sedang diputar
 *   ├ Antrian Anda (manual) — selalu diputar lebih dulu, urutan sesuai
 *   │                          ditambahkan, TIDAK ikut diacak, diputar sekali.
 *   └ Berikutnya dari <konteks> — folder / album / artis / playlist / pustaka
 *                                  tempat lagu diklik. Acak & ulang hanya
 *                                  berlaku di dalam konteks ini.
 *
 * Acak = urutan acak tetap (Fisher–Yates) atas seluruh konteks: tiap lagu
 * diputar tepat sekali sebelum ada yang terulang. Saat konteks diulang,
 * urutan diacak lagi tanpa membuat lagu terakhir langsung terulang.
 *
 * Sebelumnya = riwayat yang benar-benar didengar (bukan tetangga di daftar),
 * jadi tetap masuk akal saat acak aktif. Lagu yang ditinggalkan dikembalikan
 * ke depan antrian supaya "Berikutnya" membawa kembali ke lagu itu.
 */

import type { Song } from "./db";

export type RepeatMode =
  | "single_stop" | "category_stop" | "all_stop"
  | "repeat_one"  | "repeat_category" | "repeat_all";

/** Alasan pindah lagu: diminta pengguna (tombol/pintasan) atau lagu selesai. */
export type AdvanceReason = "user" | "auto";

export interface BackEntry {
  song: Song;
  fromManual: boolean;
  contextIndex: number;
}

export interface QueueState {
  playContext: Song[];
  contextIndex: number;
  shuffle: boolean;
  /** Indeks playContext yang belum diputar, dalam urutan acak. */
  pool: number[];
  manual: Song[];
  repeat: RepeatMode;
  current: Song | null;
  currentFromManual: boolean;
  back: BackEntry[];
}

export interface Step {
  state: QueueState;
  song: Song | null;
  fromManual: boolean;
}

const MAX_BACK = 200;

export function loops(repeat: RepeatMode): boolean {
  return repeat === "repeat_all" || repeat === "repeat_category" || repeat === "repeat_one";
}

/** Permutasi acak 0..count-1 tanpa `exclude`; `avoidFirst` tidak boleh di posisi pertama. */
export function shuffledIndices(
  count: number,
  exclude?: number,
  avoidFirst?: number,
  rand: () => number = Math.random,
): number[] {
  const arr: number[] = [];
  for (let i = 0; i < count; i++) if (i !== exclude) arr.push(i);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  if (avoidFirst !== undefined && arr.length > 1 && arr[0] === avoidFirst) {
    const j = 1 + Math.floor(rand() * (arr.length - 1));
    [arr[0], arr[j]] = [arr[j], arr[0]];
  }
  return arr;
}

/** Mulai konteks baru. `startIndex` < 0 berarti mulai dari lagu acak (khusus mode acak). */
export function startContext(
  s: QueueState,
  songs: Song[],
  startIndex: number,
  rand: () => number = Math.random,
): QueueState {
  const list = Array.isArray(songs) ? songs : [];
  if (list.length === 0) {
    return { ...s, playContext: [], contextIndex: 0, pool: [], current: null, currentFromManual: false, back: [] };
  }
  let idx = startIndex;
  if (idx < 0) idx = s.shuffle ? Math.floor(rand() * list.length) : 0;
  idx = Math.max(0, Math.min(idx, list.length - 1));
  return {
    ...s,
    playContext: list,
    contextIndex: idx,
    pool: s.shuffle ? shuffledIndices(list.length, idx, undefined, rand) : [],
    current: list[idx],
    currentFromManual: false,
    back: [],
  };
}

export function setShuffle(s: QueueState, on: boolean, rand: () => number = Math.random): QueueState {
  if (on === s.shuffle) return s;
  return {
    ...s,
    shuffle: on,
    // Saat dinyalakan: acak sisa konteks (lagu yang sedang diputar tidak ikut).
    // Saat dimatikan: lanjut berurutan dari posisi lagu sekarang di konteks.
    pool: on && s.playContext.length > 0 ? shuffledIndices(s.playContext.length, s.contextIndex, undefined, rand) : [],
  };
}

function pushBack(s: QueueState): BackEntry[] {
  if (!s.current) return s.back;
  const entry: BackEntry = { song: s.current, fromManual: s.currentFromManual, contextIndex: s.contextIndex };
  return [entry, ...s.back].slice(0, MAX_BACK);
}

/** Lagu berikutnya. Mengembalikan song=null kalau konteks habis dan tidak diulang. */
export function next(s: QueueState, reason: AdvanceReason, rand: () => number = Math.random): Step {
  // Ulang satu: hanya saat lagu selesai sendiri. Tombol "berikutnya" tetap maju.
  if (reason === "auto" && s.repeat === "repeat_one" && s.current) {
    return { state: s, song: s.current, fromManual: s.currentFromManual };
  }

  const back = pushBack(s);

  if (s.manual.length > 0) {
    const [song, ...rest] = s.manual;
    return {
      state: { ...s, manual: rest, current: song, currentFromManual: true, back },
      song, fromManual: true,
    };
  }

  const n = s.playContext.length;
  if (n === 0) return { state: s, song: null, fromManual: false };

  if (s.shuffle) {
    let pool = s.pool.filter(i => i >= 0 && i < n);
    if (pool.length === 0) {
      if (!loops(s.repeat)) return { state: s, song: null, fromManual: false };
      // Putaran baru: acak ulang seluruh konteks, hindari lagu terakhir langsung terulang.
      pool = shuffledIndices(n, undefined, s.contextIndex, rand);
    }
    const [idx, ...rest] = pool;
    const song = s.playContext[idx];
    return {
      state: { ...s, pool: rest, contextIndex: idx, current: song, currentFromManual: false, back },
      song, fromManual: false,
    };
  }

  // Berurutan. Kalau lagu sekarang dari antrian manual, contextIndex masih
  // menunjuk lagu konteks terakhir, jadi +1 tetap benar.
  let idx = s.contextIndex + 1;
  if (idx >= n) {
    if (!loops(s.repeat)) return { state: s, song: null, fromManual: false };
    idx = 0;
  }
  const song = s.playContext[idx];
  return {
    state: { ...s, contextIndex: idx, current: song, currentFromManual: false, back },
    song, fromManual: false,
  };
}

/** Lagu sebelumnya menurut riwayat yang didengar. song=null → ulang dari awal saja. */
export function prev(s: QueueState): Step {
  const [entry, ...rest] = s.back;
  if (!entry) {
    // Tidak ada riwayat (mis. baru buka aplikasi): mundur satu di konteks berurutan.
    if (!s.shuffle && !s.currentFromManual && s.contextIndex > 0) {
      const idx = s.contextIndex - 1;
      const song = s.playContext[idx];
      return { state: { ...s, contextIndex: idx, current: song, currentFromManual: false }, song, fromManual: false };
    }
    return { state: s, song: null, fromManual: false };
  }

  // Kembalikan lagu yang ditinggalkan ke depan antriannya.
  let manual = s.manual;
  let pool = s.pool;
  if (s.current) {
    if (s.currentFromManual) manual = [s.current, ...manual];
    else if (s.shuffle) pool = [s.contextIndex, ...pool.filter(i => i !== s.contextIndex)];
  }
  // Lagu tujuan tidak boleh tersisa di pool (supaya tidak terputar dua kali).
  if (s.shuffle && !entry.fromManual) pool = pool.filter(i => i !== entry.contextIndex);

  return {
    state: {
      ...s,
      manual, pool, back: rest,
      contextIndex: entry.contextIndex,
      current: entry.song,
      currentFromManual: entry.fromManual,
    },
    song: entry.song, fromManual: entry.fromManual,
  };
}

/** Daftar "berikutnya" untuk ditampilkan: antrian manual lalu konteks. */
export function upcoming(s: QueueState, max = 50): { song: Song; fromManual: boolean }[] {
  const out: { song: Song; fromManual: boolean }[] = [];
  for (const song of s.manual) {
    if (out.length >= max) return out;
    out.push({ song, fromManual: true });
  }
  if (s.shuffle) {
    for (const i of s.pool) {
      if (out.length >= max) break;
      const song = s.playContext[i];
      if (song) out.push({ song, fromManual: false });
    }
  } else {
    for (let i = s.contextIndex + 1; i < s.playContext.length && out.length < max; i++) {
      out.push({ song: s.playContext[i], fromManual: false });
    }
  }
  return out;
}
