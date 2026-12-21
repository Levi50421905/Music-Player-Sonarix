// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, fireEvent, cleanup } from "@testing-library/react";

const tauri = vi.hoisted(() => ({
  status: {} as any,
  invoke: vi.fn(),
  onStatus: null as null | ((e: { payload: any }) => void),
}));
vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => p, invoke: tauri.invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_: string, fn: any) => { tauri.onStatus = fn; return () => { tauri.onStatus = null; }; }),
  emit: vi.fn(),
}));

import RemoteSection from "../components/Settings/RemoteSection";
import { useSettingsStore } from "../store";

const off = { enabled: false, running: false, port: 0, name: "PC KAMAR", addresses: [], devices: [], error: null };
const on = {
  ...off, enabled: true, running: true, port: 47820, addresses: ["192.168.1.5"],
  devices: [{ id: "a56", name: "Galaxy A56", connected: true }, { id: "r7", name: "Realme 7", connected: false }],
};
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const click = async (name: string) => { fireEvent.click(screen.getByRole("button", { name })); await flush(); };
const push = (status: any) => act(async () => { tauri.onStatus!({ payload: status }); });
async function show(status: any) {
  tauri.status = status;
  render(<RemoteSection lang="id" />);
  await flush();
}

describe("halaman Remote HP", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useSettingsStore.setState({ closeToTray: true } as any);
    tauri.invoke.mockReset().mockImplementation(async (cmd: string, args: any) => {
      if (cmd === "remote_new_code") return { svg: "<svg xmlns='http://www.w3.org/2000/svg'/>", expiresIn: 300 };
      if (cmd === "remote_set_enabled") tauri.status = args.enabled ? on : off;
      return tauri.status;
    });
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("saat mati hanya menampilkan saklar", async () => {
    await show(off);
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("button", { name: "Tambah HP" })).toBeNull();
    expect(screen.queryByText("Galaxy A56")).toBeNull();
  });

  it("saklar menyalakan remote dan menjelaskan izin jaringan", async () => {
    await show(off);
    fireEvent.click(screen.getByRole("switch"));
    await flush();
    expect(tauri.invoke).toHaveBeenCalledWith("remote_set_enabled", { enabled: true });
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(/izinkan juga jaringan publik/)).toBeTruthy();
  });

  it("menampilkan QR dengan hitung mundur sampai kedaluwarsa", async () => {
    await show(on);
    await click("Tambah HP");
    expect(screen.getByAltText("Kode QR untuk menghubungkan HP").getAttribute("src")).toContain("data:image/svg+xml");
    expect(screen.getByText(/5:00/)).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    expect(screen.getByText(/3:59/)).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(239_000); });
    expect(screen.queryByAltText("Kode QR untuk menghubungkan HP")).toBeNull();
    expect(screen.getByText("Kode sudah kedaluwarsa")).toBeTruthy();
  });

  it("menutup QR begitu HP baru terhubung", async () => {
    await show(on);
    await click("Tambah HP");
    await push({ ...on, devices: [on.devices[0], { ...on.devices[1], connected: true }] });
    expect(screen.queryByAltText("Kode QR untuk menghubungkan HP")).toBeTruthy();
    await push({ ...on, devices: [...on.devices, { id: "baru", name: "HP Tamu", connected: true }] });
    expect(screen.queryByAltText("Kode QR untuk menghubungkan HP")).toBeNull();
    expect(screen.getByText("HP Tamu terhubung")).toBeTruthy();
  });

  it("menghapus HP yang dipilih", async () => {
    await show(on);
    await click("Hapus Realme 7");
    expect(tauri.invoke).toHaveBeenCalledWith("remote_remove_device", { id: "r7" });
  });

  it("menyimpan nama PC, tapi tidak yang kosong", async () => {
    await show(on);
    const input = screen.getByLabelText("Nama PC") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "  Meja belajar " } });
    fireEvent.blur(input);
    await flush();
    expect(tauri.invoke).toHaveBeenCalledWith("remote_set_name", { name: "Meja belajar" });
    tauri.invoke.mockClear();
    fireEvent.change(input, { target: { value: "  " } });
    fireEvent.blur(input);
    await flush();
    expect(tauri.invoke).not.toHaveBeenCalled();
    expect(input.value).toBe("PC KAMAR");
  });

  it("memperingatkan soal system tray hanya kalau perlu", async () => {
    await show(on);
    expect(screen.queryByText(/Menutup jendela juga mematikan remote/)).toBeNull();
    act(() => { useSettingsStore.setState({ closeToTray: false } as any); });
    expect(screen.getByText(/Menutup jendela juga mematikan remote/)).toBeTruthy();
  });

  it("menjelaskan kalau semua port terpakai", async () => {
    await show({ ...off, enabled: true, error: "ports-busy" });
    expect(screen.getByRole("alert").textContent).toBe("Remote tidak bisa menyala karena port 47820–47829 sedang dipakai.");
    expect(screen.queryByRole("button", { name: "Tambah HP" })).toBeNull();
  });
});
