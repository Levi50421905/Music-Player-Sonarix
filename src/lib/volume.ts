/** Volume 0–100 menjadi gain 0–1. */
export function percentToGain(percent: number): number {
  if (!Number.isFinite(percent)) return 0;
  return Math.max(0, Math.min(100, percent)) / 100;
}

/** 1 sebelum masa peredupan, lalu turun lurus sampai 0. */
export function fadeFactor(remainingSec: number, fadeSec: number): number {
  return Math.max(0, Math.min(1, remainingSec / fadeSec));
}
