/**
 * PlayActions — tombol "Putar" dan "Acak" untuk satu konteks (album, artis,
 * folder, playlist, favorit). Keduanya memutar seluruh konteks:
 *   Putar → ikuti status acak sekarang (mati: dari lagu pertama).
 *   Acak  → nyalakan acak lalu mulai dari lagu acak.
 */
import type { Song } from "../lib/db";
import { enableShuffle } from "../store";
import { useLang } from "../lib/i18n";

interface Props {
  songs: Song[];
  contextName: string;
  onPlay: (songs: Song[], startIndex: number, contextName: string) => void;
  playLabel?: string;
}

export default function PlayActions({ songs, contextName, onPlay, playLabel }: Props) {
  const { lang } = useLang();
  const L = (id: string, en: string) => (lang === "id" ? id : en);
  const disabled = songs.length === 0;
  return (
    <>
      <button className="btn is-primary" disabled={disabled} onClick={() => onPlay(songs, -1, contextName)}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden><polygon points="6 4 20 12 6 20 6 4" /></svg>
        {playLabel ?? L("Putar", "Play")}
      </button>
      <button
        className="btn"
        disabled={disabled}
        onClick={() => { enableShuffle(); onPlay(songs, -1, contextName); }}
        title={L("Putar acak di dalam daftar ini", "Shuffle within this list")}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
          <polyline points="16 3 21 3 21 8" /><line x1="4" y1="20" x2="21" y2="3" /><polyline points="21 16 21 21 16 21" /><line x1="15" y1="15" x2="21" y2="21" /><line x1="4" y1="4" x2="9" y2="9" />
        </svg>
        {L("Acak", "Shuffle")}
      </button>
    </>
  );
}
