/** Kabar bahwa bintang, playlist, atau daftar lagu di database berubah. `remote`: diubah dari HP. */
export type ChangeFrom = "here" | "remote";
const listeners = new Set<(from: ChangeFrom) => void>();

export function onLibraryChange(fn: (from: ChangeFrom) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function libraryChanged(from: ChangeFrom = "here") { listeners.forEach(fn => fn(from)); }
