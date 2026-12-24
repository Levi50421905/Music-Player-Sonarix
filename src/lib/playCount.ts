import { useSettingsStore } from "../store";

/** Sudah lewat bagian lagu yang dihitung sebagai satu kali diputar (Pengaturan, bawaannya 50%). */
export function countsAsPlayed(time: number, duration: number): boolean {
  const { playCountThreshold } = useSettingsStore.getState() as { playCountThreshold?: number };
  return duration > 0 && time / duration >= (playCountThreshold ?? 50) / 100;
}
