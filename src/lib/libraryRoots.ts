/**
 * libraryRoots.ts — Ringkas path lagu jadi daftar folder sumber pustaka.
 *
 * Lagu dikelompokkan per drive + folder tingkat pertama, lalu tiap kelompok
 * dipersempit ke folder induk bersama terdalam. Contoh:
 *   H:/IEM/Japan/a.flac, H:/IEM/Korea/b.flac  →  H:/IEM (2 lagu)
 */

export interface LibraryRoot {
  /** Folder induk bersama, memakai "/" sebagai pemisah. */
  path: string;
  count: number;
}

function dirSegments(filePath: string): string[] {
  const parts = filePath.replace(/\\/g, "/").split("/").filter(Boolean);
  parts.pop(); // nama file
  return parts;
}

function joinSegments(segs: string[], absoluteUnix: boolean): string {
  const joined = segs.join("/");
  return absoluteUnix ? `/${joined}` : joined;
}

export function libraryRoots(paths: string[]): LibraryRoot[] {
  const groups = new Map<string, { common: string[]; count: number; unix: boolean }>();

  for (const p of paths) {
    if (!p) continue;
    const segs = dirSegments(p);
    if (segs.length === 0) continue;
    const unix = p.replace(/\\/g, "/").startsWith("/");
    // Kunci grup: drive/akar + folder pertama (huruf drive tidak peka besar-kecil)
    const key = `${unix ? "/" : ""}${segs[0].toLowerCase()}/${(segs[1] ?? "").toLowerCase()}`;
    const g = groups.get(key);
    if (!g) {
      groups.set(key, { common: segs, count: 1, unix });
      continue;
    }
    g.count++;
    let i = 0;
    while (i < g.common.length && i < segs.length && g.common[i].toLowerCase() === segs[i].toLowerCase()) i++;
    g.common = g.common.slice(0, i);
  }

  return [...groups.values()]
    .map(g => ({ path: joinSegments(g.common, g.unix), count: g.count }))
    .sort((a, b) => b.count - a.count);
}

/** Akar drive/volume dari sebuah path, mis. "H:/" atau "/media/usb". */
export function driveRoot(filePath: string): string {
  const norm = filePath.replace(/\\/g, "/");
  const win = norm.match(/^([A-Za-z]:)\//);
  if (win) return `${win[1].toUpperCase()}/`;
  // /media/<user>/<drive> dan /run/media/<user>/<drive> → 2 level; /mnt/<x>, /Volumes/<x> → 1 level
  const twoLevel = norm.match(/^\/(?:run\/)?media\/[^/]+\/[^/]+(?=\/)/);
  if (twoLevel) return twoLevel[0];
  const oneLevel = norm.match(/^\/(?:mnt|Volumes)\/[^/]+(?=\/)/);
  if (oneLevel) return oneLevel[0];
  return "/";
}
