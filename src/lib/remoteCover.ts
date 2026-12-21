/** Cover untuk HP: diperkecil dan dijadikan JPEG supaya ringan dikirim lewat WiFi. */
import { getDb, getSongCoverArt, type Song } from "./db";
import { extractDominantColor } from "./dynamicTheme";
import { obiHex } from "./remoteState";

const MAX_SIDE = 800;

export interface RemoteCover {
  jpg: string | null;
  obi: string | null;
}

function toJpeg(url: string): Promise<string | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.85).split(",")[1] || null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export async function remoteCover(song: Song): Promise<RemoteCover> {
  try {
    const url = song.cover_art || (await getSongCoverArt(await getDb(), song.id));
    if (!url) return { jpg: null, obi: null };
    const [jpg, color] = await Promise.all([toJpeg(url), extractDominantColor(url)]);
    return { jpg, obi: color && obiHex(color) };
  } catch {
    return { jpg: null, obi: null };
  }
}
