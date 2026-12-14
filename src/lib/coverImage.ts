/**
 * coverImage.ts — siapkan gambar pilihan pengguna untuk dijadikan sampul.
 * Gambar dibaca, dipotong persegi di tengah, diperkecil ke 600 px, lalu
 * disimpan sebagai data URL JPEG supaya tidak bergantung pada file aslinya.
 */
import { open } from "@tauri-apps/plugin-dialog";
import { readFile } from "@tauri-apps/plugin-fs";

const COVER_SIZE = 600;
const MIME: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", bmp: "image/bmp",
};

/** Buka dialog pilih gambar. Mengembalikan data URL, atau null kalau dibatalkan. */
export async function pickCoverImage(title = "Pilih gambar sampul"): Promise<string | null> {
  const picked = await open({
    title,
    multiple: false,
    directory: false,
    filters: [{ name: "Gambar", extensions: Object.keys(MIME) }],
  });
  if (!picked || Array.isArray(picked)) return null;
  return imageFileToCover(picked);
}

export async function imageFileToCover(path: string): Promise<string> {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const bytes = await readFile(path);
  const blob = new Blob([bytes], { type: MIME[ext] ?? "image/*" });
  const bitmap = await createImageBitmap(blob);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const sx = (bitmap.width - side) / 2;
    const sy = (bitmap.height - side) / 2;
    const out = Math.min(COVER_SIZE, side);
    const canvas = document.createElement("canvas");
    canvas.width = out;
    canvas.height = out;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas tidak tersedia");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, out, out);
    return canvas.toDataURL("image/jpeg", 0.86);
  } finally {
    bitmap.close();
  }
}
