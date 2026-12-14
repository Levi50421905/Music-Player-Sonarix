/**
 * SmartPlaylistView.tsx — v3 (Mood Engine + Context Mix)
 */

import { useState, useMemo, useCallback, useEffect } from "react";
import { useLibraryStore, usePlayerStore } from "../../store";
import type { Song } from "../../lib/db";
import CoverArt from "../CoverArt";
import {
  detectMoodContext,
  buildSmartMix,
  generateMoodPlaylist,
  buildMixFromMoods,
  MOOD_CATEGORIES,
  moodName,
  moodDesc,
  type MoodCategory,
  type MoodContext,
} from "../../lib/moodEngine";
import { useSettingsStore } from "../../store";
import { getEqPresetForHour } from "../../lib/moodEqPresets";
import { audioEngine } from "../../lib/audioEngine";
import { generateSmartQueue } from "../../lib/smartShuffle";
import { useLang } from "../../lib/i18n";
import { EmptyState, PageIcons } from "../ui/Page";
import CoverMosaic from "../ui/CoverMosaic";

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60) | 0).padStart(2, "0")}`;

interface Props {
  onPlay: (songs: Song[], startIndex?: number, contextName?: string) => void;
}

export default function SmartPlaylistView({ onPlay }: Props) {
  const { t, lang } = useLang();
  const { songs } = useLibraryStore();
  const { history } = usePlayerStore();
  const currentId = usePlayerStore(st => st.currentSong?.id);
  const L = (id: string, en: string) => (lang === "id" ? id : en);
  const ctx = useMemo(() => detectMoodContext(undefined, lang), [lang]);
  const [selected, setSelected] = useState<MoodCategory | "mix" | null>("mix");
  const [preview, setPreview] = useState<Song[]>([]);
  const [mixMoodIds, setMixMoodIds] = useState<string[]>([]);

  const smartMix = useMemo(
    () => buildSmartMix(songs, history, ctx, lang),
    [songs, history, ctx, lang],
  );

  const generate = useCallback((mood: MoodCategory) => {
    const list = generateMoodPlaylist(mood, songs, ctx);
    setSelected(mood);
    setPreview(list);
  }, [songs, ctx]);

  useEffect(() => {
    if (selected === "mix") setPreview(smartMix.songs);
  }, [selected, smartMix.songs]);

  useEffect(() => {
    const applyMoodEq = () => {
      const { eqPresetPerMood, setEqGains, setEqPreset } = useSettingsStore.getState() as any;
      if (!eqPresetPerMood) return;
      const preset = getEqPresetForHour(new Date().getHours());
      setEqGains(preset.gains);
      setEqPreset(preset.name);
      audioEngine.setEqPreset(preset.gains);
    };
    applyMoodEq();
    const iv = setInterval(applyMoodEq, 60_000);
    const onVis = () => { if (!document.hidden) applyMoodEq(); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  useEffect(() => {
    const { autoPlaylistEnabled } = useSettingsStore.getState() as any;
    if (!autoPlaylistEnabled || songs.length === 0) return;
    const hour = new Date().getHours();
    const isNight = hour >= 21 || hour < 6;
    if (!isNight) return;
    const auto = songs.filter(s =>
      (s.stars ?? 0) >= 4 && (s.format === "FLAC" || s.format === "ALAC"),
    );
    if (auto.length >= 5 && preview.length === 0 && selected === "mix") {
      setPreview(auto.slice(0, 30));
    }
  }, [songs, preview.length, selected]);

  const moodStats = useMemo(() =>
    MOOD_CATEGORIES.map(mood => ({
      mood,
      count: songs.filter(s => mood.score(s, ctx) >= mood.minScore).length,
    })),
    [songs, ctx],
  );

  const totalMin = Math.round(preview.reduce((a, s) => a + (s.duration || 0), 0) / 60);
  const totalText = lang === "id"
    ? (totalMin >= 60 ? `${Math.floor(totalMin / 60)} jam ${totalMin % 60} menit` : `${totalMin} menit`)
    : `${totalMin} min`;
  const showBpm = selected !== "mix" && !!selected?.byTempo;

  const activeMeta = selected === "mix"
    ? { name: smartMix.name, desc: smartMix.description, color: smartMix.color, reason: smartMix.reason }
    : selected
      ? { name: moodName(selected, lang), desc: moodDesc(selected, lang), color: selected.color, reason: "" }
      : null;

  const activeName = activeMeta?.name ?? "Cerdas";

  const handleSmartShuffle = useCallback(() => {
    const pool = preview.length > 0 ? preview : smartMix.songs;
    const shuffled = generateSmartQueue(pool, history);
    if (shuffled.length > 0) onPlay(shuffled, 0, activeName);
  }, [preview, smartMix.songs, history, onPlay, activeName]);

  const toggleMixMood = (id: string) => {
    setMixMoodIds(prev => {
      const next = prev.includes(id)
        ? prev.filter(x => x !== id)
        : prev.length < 3 ? [...prev, id] : prev;
      if (next.length > 0) {
        setPreview(buildMixFromMoods(next, songs, ctx));
        setSelected("mix");
      }
      return next;
    });
  };

  return (
    <div className="split">
      <aside className="split-side">
        <p className="count-note" style={{ whiteSpace: "normal", lineHeight: 1.5 }}>
          {L("Suasana sekarang", "Right now")}: <strong style={{ color: ctx.color }}>{ctx.label}</strong>
          {" · "}{String(ctx.hour).padStart(2, "0")}:00{ctx.isWeekend ? ` · ${t.weekend}` : ""}
        </p>

        <button className={`side-item${selected === "mix" && mixMoodIds.length === 0 ? " is-on" : ""}`}
          onClick={() => { setSelected("mix"); setMixMoodIds([]); setPreview(smartMix.songs); }}>
          <span className="side-item-mark" style={{ background: smartMix.color }} />
          <span className="side-item-text">
            <span className="side-item-sub" style={{ color: smartMix.color, fontWeight: 600 }}>{L("Disarankan untuk sekarang", "Suggested for now")}</span>
            <span className="side-item-title">{smartMix.name}</span>
            <span className="side-item-sub">{smartMix.songs.length} {L("lagu", "songs")}</span>
          </span>
        </button>

        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span className="section-label" style={{ padding: "4px 2px 6px" }}>{L("Mood", "Moods")}</span>
          {moodStats.map(({ mood, count }) => (
            <MoodCard
              key={mood.id} mood={mood} count={count} L={L}
              isActive={selected !== "mix" && selected?.id === mood.id}
              onClick={() => { setMixMoodIds([]); generate(mood); }}
            />
          ))}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="section-label" style={{ padding: "4px 2px 0" }}>{L("Campur 2–3 mood", "Blend 2–3 moods")}</span>
          <div className="chip-group">
            {MOOD_CATEGORIES.slice(0, 6).map(mood => {
              const on = mixMoodIds.includes(mood.id);
              return (
                <button key={mood.id} className={`chip${on ? " is-on" : ""}`} aria-pressed={on}
                  disabled={!on && mixMoodIds.length >= 3}
                  onClick={() => toggleMixMood(mood.id)}>
                  <span className="chip-dot" style={{ background: mood.color }} />
                  {moodName(mood, lang)}
                </button>
              );
            })}
          </div>
        </div>
      </aside>

      <section className="split-main">
        {!activeMeta ? (
          <EmptyState icon={PageIcons.music(36)} title={L("Pilih mood di kiri", "Pick a mood on the left")} />
        ) : (
          <>
            <div className="detail-hero">
              <div className="smart-art" style={{ "--mood": activeMeta.color } as React.CSSProperties}>
                <CoverMosaic songs={preview} fallback={PageIcons.music(40)} />
              </div>
              <div className="detail-text">
                <span className="detail-kicker smart-kicker" style={{ "--mood": activeMeta.color } as React.CSSProperties}>{mixMoodIds.length > 1 ? L("Campuran mood", "Mood blend") : selected === "mix" ? L("Disarankan untuk sekarang", "Suggested for now") : "Mood"}</span>
                <h2 className="detail-title">{mixMoodIds.length > 1 ? MOOD_CATEGORIES.filter(m => mixMoodIds.includes(m.id)).map(m => moodName(m, lang)).join(" + ") : activeMeta.name}</h2>
                <span className="detail-meta">{activeMeta.desc}</span>
                <span className="detail-path">{[`${preview.length} ${L("lagu", "songs")}`, preview.length ? totalText : "", activeMeta.reason].filter(Boolean).join(" · ")}</span>
                <div className="detail-actions">
                  <button className="btn is-primary" disabled={preview.length === 0} onClick={() => preview.length > 0 && onPlay(preview, 0, activeName)}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden><polygon points="6 4 20 12 6 20 6 4" /></svg>
                    {L("Putar", "Play")}
                  </button>
                  <button className="btn" disabled={preview.length === 0} onClick={handleSmartShuffle}
                    title={L("Acak dengan menghindari lagu yang baru saja diputar", "Shuffle while avoiding recently played songs")}>
                    {L("Acak cerdas", "Smart shuffle")}
                  </button>
                </div>
              </div>
            </div>

            {preview.length === 0 ? (
              <EmptyState title={L("Belum ada lagu yang cocok", "No matching songs yet")}>
                {L("Beri rating pada lebih banyak lagu atau pindai ulang pustaka supaya mood ini terisi.", "Rate more songs or rescan your library to fill this mood.")}
              </EmptyState>
            ) : (
              <div className="track-list">
                {preview.map((song, i) => (
                  <div key={song.id} className={`track-row${song.id === currentId ? " is-current" : ""}`} onClick={() => onPlay(preview, i, activeName)}>
                    <span className="track-num">{i + 1}</span>
                    <CoverArt id={song.id} coverArt={song.cover_art} hasCover={song.has_cover} size={38} />
                    <div className="track-text">
                      <span className="track-title">{song.title}</span>
                      <span className="track-sub">{song.artist}</span>
                    </div>
                    {showBpm && <span className="track-meta smart-bpm">{song.bpm ? `${Math.round(song.bpm)} BPM` : "—"}</span>}
                    <span className="track-meta">{fmt(Math.floor(song.duration))}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function MoodCard({ mood, count, isActive, onClick, L }: {
  mood: MoodCategory; count: number; isActive: boolean; onClick: () => void;
  L: (id: string, en: string) => string;
}) {
  return (
    <button className={`side-item${isActive ? " is-on" : ""}`} onClick={onClick}>
      <span className="side-item-mark" style={{ background: count > 0 ? mood.color : "var(--border-medium)" }} />
      <span className="side-item-text">
        <span className="side-item-title">{moodName(mood)}</span>
        <span className="side-item-sub">{count > 0 ? `${count} ${L("lagu", "songs")}` : L("Belum ada lagu", "No songs yet")}</span>
      </span>
    </button>
  );
}
