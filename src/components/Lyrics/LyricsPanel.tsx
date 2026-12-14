/**
 * LyricsPanel.tsx — v4 (Design Fix)
 *
 * PERUBAHAN vs v3:
 *   [FIX] Semua hardcode hex di placeholder styles → CSS variable
 *   [FIX] #4b5563, #6b7280, #3f3f5a, var(--accent-light), #f1f5f9 → CSS variable
 */

import { useEffect, useState, useRef } from "react";
import { scrollIntoContainer } from "../../lib/scrollIntoContainer";
import { audioEngine } from "../../lib/audioEngine";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { parseLrc, getActiveLine, getLrcPath, type ParsedLrc } from "../../lib/lrcParser";
import { setLyricCache, clearLyricCache } from "../../lib/lyricCache";
import { cacheLyricsOffline } from "../../lib/lyricLoader";
import { useSettingsStore } from "../../store";

interface Props {
  songPath: string;
  currentTime: number;
  songTitle?: string;
  songArtist?: string;
}

// ─── Security helpers ─────────────────────────────────────────────────────────

function stripHtml(text: string): string {
  return text
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .trim();
}

function sanitizeLine(text: string): string {
  if (typeof text !== "string") return "";
  const stripped = stripHtml(text);
  return stripped.slice(0, 500);
}

function sanitizeParsedLrc(parsed: ParsedLrc): ParsedLrc {
  return {
    metadata: {
      title:  parsed.metadata?.title  ? stripHtml(parsed.metadata.title).slice(0, 200)  : undefined,
      artist: parsed.metadata?.artist ? stripHtml(parsed.metadata.artist).slice(0, 200) : undefined,
      album:  parsed.metadata?.album  ? stripHtml(parsed.metadata.album).slice(0, 200)  : undefined,
      by:     parsed.metadata?.by     ? stripHtml(parsed.metadata.by).slice(0, 200)     : undefined,
    },
    lines: parsed.lines
      .slice(0, 2000)
      .map(line => ({
        ...line,
        text: sanitizeLine(line.text),
      }))
      .filter(line => line.text.length > 0),
  };
}

function enforceHttps(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") {
      console.warn(`[LyricsPanel] Rejected non-HTTPS URL: ${url}`);
      return null;
    }
    return url;
  } catch {
    console.warn(`[LyricsPanel] Invalid URL: ${url}`);
    return null;
  }
}

const MAX_LYRICS_RESPONSE_LENGTH = 50_000;

// ─── Online fetch cache ───────────────────────────────────────────────────────
const onlineLyricsCache = new Map<string, ParsedLrc | "not_found">();

// ─── LRCLib API ───────────────────────────────────────────────────────────────
async function fetchFromLrcLib(title: string, artist: string): Promise<ParsedLrc | null> {
  try {
    const params = new URLSearchParams({
      track_name:  title.trim().slice(0, 200),
      artist_name: artist.trim().slice(0, 200),
    });

    const rawUrl = `https://lrclib.net/api/get?${params.toString()}`;
    const url = enforceHttps(rawUrl);
    if (!url) return null;

    const res = await fetch(url, {
      headers: { "Lrclib-Client": "Sonarix/1.0.0" },
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) return null;

    const text = await res.text();
    if (text.length > MAX_LYRICS_RESPONSE_LENGTH) {
      console.warn("[LyricsPanel] LRCLib response too large, rejected");
      return null;
    }

    let data: Record<string, unknown>;
    try {
      data = JSON.parse(text);
    } catch {
      console.warn("[LyricsPanel] LRCLib response is not valid JSON");
      return null;
    }

    if (typeof data.syncedLyrics === "string") {
      const parsed = parseLrc(data.syncedLyrics);
      return sanitizeParsedLrc(parsed);
    }

    if (typeof data.plainLyrics === "string") {
      const lines = data.plainLyrics
        .split("\n")
        .slice(0, 2000)
        .map((text: string, i: number) => ({
          time: i * 5,
          text: sanitizeLine(text),
        }))
        .filter((l: { time: number; text: string }) => l.text.length > 0);
      return sanitizeParsedLrc({
        metadata: { title, artist },
        lines,
      });
    }

    return null;
  } catch {
    return null;
  }
}

// ─── Lyrics.ovh API ──────────────────────────────────────────────────────────
async function fetchFromLyricsOvh(title: string, artist: string): Promise<ParsedLrc | null> {
  try {
    const rawUrl = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist.trim().slice(0, 200))}/${encodeURIComponent(title.trim().slice(0, 200))}`;
    const url = enforceHttps(rawUrl);
    if (!url) return null;

    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;

    const text = await res.text();
    if (text.length > MAX_LYRICS_RESPONSE_LENGTH) {
      console.warn("[LyricsPanel] Lyrics.ovh response too large, rejected");
      return null;
    }

    let data: Record<string, unknown>;
    try {
      data = JSON.parse(text);
    } catch {
      console.warn("[LyricsPanel] Lyrics.ovh response is not valid JSON");
      return null;
    }

    if (typeof data.lyrics !== "string") return null;

    const lines = data.lyrics
      .split("\n")
      .slice(0, 2000)
      .map((text: string, i: number) => ({
        time: i * 5,
        text: sanitizeLine(text),
      }))
      .filter((l: { time: number; text: string }) => l.text.length > 0);

    return sanitizeParsedLrc({
      metadata: { title, artist },
      lines,
    });
  } catch {
    return null;
  }
}

// ─── Main Component ───────────────────────────────────────────────────────────
export default function LyricsPanel({ songPath, currentTime, songTitle, songArtist }: Props) {
  const [lyrics, setLyrics]         = useState<ParsedLrc | null>(null);
  const [loading, setLoading]       = useState(false);
  const [source, setSource]         = useState<"local" | "lrclib" | "lyrics_ovh" | "not_found">("local");
  const activeRef  = useRef<HTMLDivElement>(null);
  const prevSongRef = useRef<string>("");

  const { autoFetchLyrics, lyricsSource, lyricsOfflineCache } = useSettingsStore() as any;

  useEffect(() => {
    if (!songPath || songPath === prevSongRef.current) return;
    prevSongRef.current = songPath;

    setLyrics(null);
    setSource("local");
    setLoading(true);

    const lrcPath    = getLrcPath(songPath);
    const cacheKey   = `${songTitle ?? ""}|${songArtist ?? ""}`;

    (async () => {
      try {
        const content = await readTextFile(lrcPath);
        const parsed  = parseLrc(content);
        if (parsed.lines.length > 0) {
          const sanitized = sanitizeParsedLrc(parsed);
          setLyrics(sanitized);
          setSource("local");
          if (lyricsOfflineCache) cacheLyricsOffline(songPath, sanitized.lines);
          setLoading(false);
          return;
        }
      } catch {
        // File tidak ada → lanjut ke online fetch
      }

      if (!autoFetchLyrics || !songTitle || !songArtist) {
        setSource("not_found");
        setLoading(false);
        return;
      }

      if (onlineLyricsCache.has(cacheKey)) {
        const cached = onlineLyricsCache.get(cacheKey)!;
        if (cached === "not_found") {
          setSource("not_found");
        } else {
          setLyrics(cached);
          setSource("lrclib");
        }
        setLoading(false);
        return;
      }

      let fetched: ParsedLrc | null = null;
      let fetchedFrom: "lrclib" | "lyrics_ovh" = "lrclib";

      if ((lyricsSource ?? "lrclib") === "lrclib") {
        fetched = await fetchFromLrcLib(songTitle, songArtist);
        fetchedFrom = "lrclib";
        if (!fetched) {
          fetched = await fetchFromLyricsOvh(songTitle, songArtist);
          fetchedFrom = "lyrics_ovh";
        }
      } else {
        fetched = await fetchFromLyricsOvh(songTitle, songArtist);
        fetchedFrom = "lyrics_ovh";
        if (!fetched) {
          fetched = await fetchFromLrcLib(songTitle, songArtist);
          fetchedFrom = "lrclib";
        }
      }

      if (fetched && fetched.lines.length > 0) {
        onlineLyricsCache.set(cacheKey, fetched);
        setLyrics(fetched);
        setSource(fetchedFrom);
        if (lyricsOfflineCache) cacheLyricsOffline(songPath, fetched.lines);
      } else {
        onlineLyricsCache.set(cacheKey, "not_found");
        setSource("not_found");
      }

      setLoading(false);
    })();
  }, [songPath, songTitle, songArtist, autoFetchLyrics, lyricsSource, lyricsOfflineCache]);

  const activeLine = lyrics ? getActiveLine(lyrics.lines, currentTime) : -1;

  const firstScroll = useRef(true);
  useEffect(() => { firstScroll.current = true; }, [songPath]);
  useEffect(() => {
    if (activeLine < 0 || !activeRef.current) return;
    scrollIntoContainer(activeRef.current, "center", firstScroll.current ? "auto" : "smooth");
    firstScroll.current = false;
  }, [activeLine]);

  useEffect(() => {
    if (!songPath) return;
    if (lyrics?.lines?.length) setLyricCache(songPath, lyrics.lines);
    else clearLyricCache(songPath);
  }, [songPath, lyrics]);

  // ── Render states ─────────────────────────────────────────────────────────

  if (loading) return (
    <div style={containerStyle}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 24, gap: 8 }}>
        <div style={{
          width: 16, height: 16, borderRadius: "50%",
          border: "2px solid var(--accent)",
          borderTopColor: "transparent",
          animation: "spin 0.8s linear infinite",
        }} />
        <style>{`@keyframes spin { to { transform: rotate(360deg) } }`}</style>
        <p style={placeholderStyle}>Mencari lirik…</p>
      </div>
    </div>
  );

  if (source === "not_found" || !lyrics || lyrics.lines.length === 0) return (
    <div style={containerStyle}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 20, gap: 4 }}>
        <p style={{ ...placeholderStyle, fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>Lirik belum ada</p>
        <p style={{ ...placeholderStyle, fontSize: 12.5, color: "var(--text-muted)", marginTop: 0, lineHeight: 1.55, maxWidth: 240 }}>
          Taruh file .lrc bernama sama dengan lagunya di folder yang sama.
        </p>
        {!autoFetchLyrics && (
          <p style={{ ...placeholderStyle, fontSize: 12.5, color: "var(--text-muted)", marginTop: 4, lineHeight: 1.55, maxWidth: 240 }}>
            Atau nyalakan pencarian lirik online di Pengaturan.
          </p>
        )}
      </div>
    </div>
  );

  const isSynced = lyrics.lines.some(l => l.time > 0 && l.time !== Math.floor(l.time / 5) * 5);

  return (
    <div className="lyr-scroll">
      {/* Source badge */}
      {source !== "local" && (
        <div style={{
          textAlign: "center", marginBottom: 8,
          fontSize: 11, color: "var(--text-faint)",
        }}>
          Dari {source === "lrclib" ? "LRCLib" : "Lyrics.ovh"}
          {!isSynced && " (teks)"}
        </div>
      )}

      {/* Baris lirik — klik untuk lompat ke bagian itu */}
      <div className="lyr-lines">
        {lyrics.lines.map((line, i) => {
          const cls = i === activeLine ? "is-active" : i < activeLine ? "is-past" : "";
          return (
            <div
              key={i}
              ref={i === activeLine ? activeRef : undefined}
              className={`lyr-line ${cls}`}
              onClick={isSynced ? () => audioEngine.seek(line.time) : undefined}
              style={isSynced ? undefined : { cursor: "default" }}
            >
              {line.text || "♪"}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const containerStyle: React.CSSProperties = {
  height: "100%",
  overflowY: "auto",
  overflowX: "hidden",
  padding: "8px 0",
  scrollbarWidth: "thin",
  scrollbarColor: "color-mix(in srgb, var(--accent) 30%, transparent) transparent",
};

const placeholderStyle: React.CSSProperties = {
  textAlign: "center",
  fontSize: 12,
  color: "var(--text-muted)",
  marginTop: 20,
  padding: "0 20px",
};