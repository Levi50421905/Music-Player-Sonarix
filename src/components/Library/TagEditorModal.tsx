/**
 * TagEditorModal.tsx — Edit song metadata in library (+ optional write to file)
 */

import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getDb, updateSongMetadata } from "../../lib/db";
import type { Song } from "../../lib/db";
import { useLibraryStore, usePlayerStore } from "../../store";
import { useLang } from "../../lib/i18n";

interface Props {
  song: Song;
  onClose: () => void;
  onSaved: (song: Song) => void;
}

export default function TagEditorModal({ song, onClose, onSaved }: Props) {
  const { setSongs } = useLibraryStore() as any;
  const { t } = useLang();
  const [title, setTitle] = useState(song.title ?? "");
  const [artist, setArtist] = useState(song.artist ?? "");
  const [album, setAlbum] = useState(song.album ?? "");
  const [genre, setGenre] = useState(song.genre ?? "");
  const [year, setYear] = useState(song.year ? String(song.year) : "");
  const [writeToFile, setWriteToFile] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setStatusNote(null);
    try {
      const db = await getDb();
      const yearNum = year ? parseInt(year, 10) : null;
      const meta = {
        title: title.trim() || song.title,
        artist: artist.trim() || song.artist,
        album: album.trim() || song.album,
        genre: genre.trim() || song.genre,
        year: yearNum && !isNaN(yearNum) ? yearNum : null,
      };
      await updateSongMetadata(db, song.id, meta);

      if (writeToFile) {
        try {
          await invoke("write_audio_metadata", {
            path: song.path,
            title: meta.title,
            artist: meta.artist,
            album: meta.album,
            genre: meta.genre,
            year: meta.year,
          });
          setStatusNote(t.tagEditSavedToFile);
        } catch (err) {
          setStatusNote(String(err));
        }
      } else {
        setStatusNote(t.tagEditLibraryOnly);
      }

      const updated: Song = { ...song, ...meta };
      setSongs((prev: Song[]) => prev.map(s => s.id === song.id ? updated : s));
      const { currentSong, setCurrentSong } = usePlayerStore.getState();
      if (currentSong?.id === song.id) setCurrentSong(updated);
      onSaved(updated);
    } finally {
      setSaving(false);
    }
  };

  const field = (label: string, value: string, set: (v: string) => void) => (
    <label style={{ display: "block", marginBottom: 14 }}>
      <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-secondary)", display: "block", marginBottom: 6 }}>{label}</span>
      <input className="input" style={{ width: "100%" }} value={value} onChange={e => set(e.target.value)} />
    </label>
  );

  return (
    <div className="modal-backdrop" style={{ zIndex: 2100 }} onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={t.tagEditTitle} style={{ width: "min(460px, 92vw)" }} onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="modal-title">{t.tagEditTitle}</div>
            <div className="modal-sub" style={{ wordBreak: "break-all" }}>{song.path}</div>
          </div>
          <button className="modal-close" onClick={onClose} aria-label={t.tagEditCancel}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </div>
        <div className="modal-body">
          {field(t.tagEditFieldTitle, title, setTitle)}
          {field(t.tagEditFieldArtist, artist, setArtist)}
          {field(t.tagEditFieldAlbum, album, setAlbum)}
          <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 12 }}>
            {field(t.tagEditFieldGenre, genre, setGenre)}
            {field(t.tagEditFieldYear, year, setYear)}
          </div>
          <div className="set-row is-inline" style={{ paddingBottom: 0 }}>
            <span className="set-label">{t.tagEditWriteToFile}</span>
            <button role="switch" aria-checked={writeToFile} aria-label={t.tagEditWriteToFile} className="switch" onClick={() => setWriteToFile(!writeToFile)} />
          </div>
          {statusNote && <p style={{ fontSize: 12.5, color: "var(--text-muted)", marginTop: 10 }}>{statusNote}</p>}
        </div>
        <div className="modal-foot">
          <button className="btn is-ghost" onClick={onClose}>{t.tagEditCancel}</button>
          <button className="btn is-primary" onClick={save} disabled={saving}>{saving ? t.tagEditSaving : t.tagEditSave}</button>
        </div>
      </div>
    </div>
  );
}
