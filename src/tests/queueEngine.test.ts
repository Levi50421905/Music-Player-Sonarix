import { describe, it, expect } from "vitest";
import * as Q from "../lib/queueEngine";
import type { QueueState } from "../lib/queueEngine";
import type { Song } from "../lib/db";

const song = (id: number): Song => ({ id, path: `/m/${id}.flac`, title: `T${id}` } as Song);
const list = (n: number) => Array.from({ length: n }, (_, i) => song(i + 1));

/** RNG deterministik supaya tes stabil. */
function seeded(seed = 7) {
  let x = seed;
  return () => { x = (x * 1103515245 + 12345) % 2 ** 31; return x / 2 ** 31; };
}

function base(over: Partial<QueueState> = {}): QueueState {
  return {
    playContext: [], contextIndex: 0, shuffle: false, pool: [], manual: [],
    repeat: "all_stop", current: null, currentFromManual: false, back: [], ...over,
  };
}

function play(s: QueueState, ctx: Song[], idx: number, rand = seeded()) {
  return Q.startContext(s, ctx, idx, rand);
}

describe("queueEngine — berurutan", () => {
  it("memutar seluruh konteks dari lagu yang diklik, lalu berhenti", () => {
    let s = play(base(), list(4), 1);
    expect(s.current?.id).toBe(2);
    const got: number[] = [];
    for (;;) {
      const st = Q.next(s, "auto");
      if (!st.song) break;
      got.push(st.song.id);
      s = st.state;
    }
    expect(got).toEqual([3, 4]);
  });

  it("ulang semua kembali ke lagu pertama konteks", () => {
    let s = play(base({ repeat: "repeat_all" }), list(3), 2);
    const st = Q.next(s, "auto");
    expect(st.song?.id).toBe(1);
  });

  it("ulang satu: lagu selesai → lagu yang sama; tombol berikutnya → maju", () => {
    const s = play(base({ repeat: "repeat_one" }), list(3), 0);
    expect(Q.next(s, "auto").song?.id).toBe(1);
    expect(Q.next(s, "user").song?.id).toBe(2);
  });

  it("ulang satu di lagu terakhir: tombol berikutnya memutar ulang konteks", () => {
    const s = play(base({ repeat: "repeat_one" }), list(2), 1);
    expect(Q.next(s, "user").song?.id).toBe(1);
  });
});

describe("queueEngine — antrian manual", () => {
  it("diputar lebih dulu, urut sesuai ditambahkan, sekali saja, lalu lanjut konteks", () => {
    let s = play(base({ repeat: "repeat_all" }), list(3), 0);
    s = { ...s, manual: [song(90), song(91)] };
    const got: number[] = [];
    for (let i = 0; i < 4; i++) {
      const st = Q.next(s, "auto");
      got.push(st.song!.id);
      s = st.state;
    }
    expect(got).toEqual([90, 91, 2, 3]);
  });

  it("tidak ikut diacak walau acak menyala", () => {
    let s = play(base({ shuffle: true }), list(10), 0);
    s = { ...s, manual: [song(90), song(91), song(92)] };
    const got: number[] = [];
    for (let i = 0; i < 3; i++) { const st = Q.next(s, "auto", seeded(3)); got.push(st.song!.id); s = st.state; }
    expect(got).toEqual([90, 91, 92]);
  });
});

describe("queueEngine — acak di dalam konteks", () => {
  it("tiap lagu konteks diputar tepat sekali, tidak keluar dari konteks", () => {
    const ctx = list(12);
    let s = play(base({ shuffle: true }), ctx, 4);
    const seen = [s.current!.id];
    for (;;) {
      const st = Q.next(s, "auto", seeded(11));
      if (!st.song) break;
      seen.push(st.song.id);
      s = st.state;
    }
    expect(seen.length).toBe(12);
    expect(new Set(seen).size).toBe(12);
    expect(seen[0]).toBe(5);
    expect(seen.every(id => id >= 1 && id <= 12)).toBe(true);
  });

  it("mulai dari indeks -1 dengan acak → lagu awal acak, tidak terulang di pool", () => {
    const s = Q.startContext(base({ shuffle: true }), list(8), -1, seeded(5));
    expect(s.current).not.toBeNull();
    expect(s.pool).not.toContain(s.contextIndex);
    expect(s.pool.length).toBe(7);
  });

  it("putaran baru (ulang semua) diacak lagi tanpa langsung mengulang lagu terakhir", () => {
    for (let seed = 1; seed < 40; seed++) {
      let s = play(base({ shuffle: true, repeat: "repeat_all" }), list(5), 0, seeded(seed));
      for (let i = 0; i < 4; i++) s = Q.next(s, "auto", seeded(seed)).state;
      const last = s.current!.id;
      const st = Q.next(s, "auto", seeded(seed + 100));
      expect(st.song!.id).not.toBe(last);
    }
  });

  it("mematikan acak melanjutkan berurutan dari posisi lagu sekarang", () => {
    let s = play(base({ shuffle: true }), list(6), 0, seeded(2));
    s = Q.next(s, "auto", seeded(2)).state;
    const at = s.contextIndex;
    s = Q.setShuffle(s, false);
    const st = Q.next(s, "auto");
    expect(st.song?.id).toBe(at + 2 <= 6 ? at + 2 : undefined);
  });
});

describe("queueEngine — sebelumnya", () => {
  it("kembali ke lagu yang benar-benar didengar sebelumnya saat acak", () => {
    let s = play(base({ shuffle: true }), list(10), 0, seeded(9));
    const heard = [s.current!.id];
    for (let i = 0; i < 3; i++) { s = Q.next(s, "auto").state; heard.push(s.current!.id); }
    const p = Q.prev(s);
    expect(p.song?.id).toBe(heard[2]);
    // Berikutnya setelah "sebelumnya" membawa kembali ke lagu yang ditinggalkan.
    const n = Q.next(p.state, "user");
    expect(n.song?.id).toBe(heard[3]);
  });

  it("lagu manual yang ditinggalkan kembali ke depan antrian manual", () => {
    let s = play(base(), list(5), 0);
    s = { ...s, manual: [song(90)] };
    s = Q.next(s, "auto").state; // 90 (manual)
    const p = Q.prev(s);
    expect(p.song?.id).toBe(1);
    expect(p.state.manual.map(x => x.id)).toEqual([90]);
    expect(Q.next(p.state, "user").song?.id).toBe(90);
  });

  it("tanpa riwayat: mundur satu di konteks berurutan, atau null di awal", () => {
    const s = play(base(), list(5), 3);
    expect(Q.prev(s).song?.id).toBe(3);
    expect(Q.prev(play(base(), list(5), 0)).song).toBeNull();
  });
});

describe("queueEngine — tampilan berikutnya", () => {
  it("antrian manual dulu lalu sisa konteks sesuai urutan acak", () => {
    let s = play(base({ shuffle: true }), list(6), 0, seeded(4));
    s = { ...s, manual: [song(90)] };
    const up = Q.upcoming(s);
    expect(up[0]).toEqual({ song: song(90), fromManual: true });
    expect(up.slice(1).map(u => u.song.id)).toEqual(s.pool.map(i => i + 1));
  });
});
