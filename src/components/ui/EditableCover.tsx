/**
 * EditableCover — sampul di kepala halaman detail yang bisa diganti.
 * Saat kursor di atasnya muncul "Pilih gambar" dan, bila ada sampul
 * pilihan, "Pakai sampul lagu" untuk kembali ke sampul otomatis.
 */
import { useState, type ReactNode } from "react";
import { pickCoverImage } from "../../lib/coverImage";
import { toastError, toastInfo, toastSuccess } from "../Notification/ToastSystem";

interface Props {
  /** Sampul pilihan pengguna, kalau ada. */
  custom: string | null;
  /** Sampul otomatis (dari lagu) saat tidak ada sampul pilihan. */
  children: ReactNode;
  onSave: (dataUrl: string | null) => Promise<void>;
  size?: number;
  round?: boolean;
  label: string;
}

export default function EditableCover({ custom, children, onSave, size = 168, round, label }: Props) {
  const [busy, setBusy] = useState(false);

  const choose = async () => {
    setBusy(true);
    try {
      const dataUrl = await pickCoverImage(`Pilih gambar sampul ${label}`);
      if (!dataUrl) return;
      await onSave(dataUrl);
      toastSuccess(`Sampul ${label} diganti`);
    } catch (e) {
      console.error("[EditableCover] gagal memasang sampul", e);
      toastError("Gambar tidak bisa dibuka. Coba file JPG, PNG atau WebP lain.");
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setBusy(true);
    try {
      await onSave(null);
      toastInfo("Sampul kembali memakai sampul lagu");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`cover-edit${round ? " is-round" : ""}`}>
      {custom
        ? <div className={`detail-art${round ? " is-round" : ""}`}><img src={custom} alt="" width={size} height={size} style={{ display: "block", objectFit: "cover" }} /></div>
        : children}
      <div className="cover-edit-overlay">
        <button className="btn is-sm" onClick={choose} disabled={busy}>
          {busy ? "Memproses…" : custom ? "Ganti gambar" : "Pilih gambar"}
        </button>
        {custom && <button className="btn is-sm is-ghost" onClick={reset} disabled={busy}>Pakai sampul lagu</button>}
      </div>
    </div>
  );
}
