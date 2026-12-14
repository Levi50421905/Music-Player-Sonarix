import { describe, it, expect } from "vitest";
import { libraryRoots, driveRoot } from "../lib/libraryRoots";

describe("libraryRoots", () => {
  it("menyatukan subfolder ke folder induk bersama", () => {
    const roots = libraryRoots([
      "H:/IEM/Japan/Kobasolo/a.flac",
      "H:/IEM/Korea/IVE/b.flac",
      "H:\\IEM\\Japan\\STU48\\c.flac",
    ]);
    expect(roots).toEqual([{ path: "H:/IEM", count: 3 }]);
  });

  it("memisahkan folder tingkat pertama yang berbeda dan mengurutkan per jumlah", () => {
    const roots = libraryRoots([
      "D:/Music/x/1.mp3",
      "D:/Music/y/2.mp3",
      "D:/Downloads/3.mp3",
      "/home/me/Music/4.flac",
    ]);
    expect(roots[0]).toEqual({ path: "D:/Music", count: 2 });
    expect(roots).toContainEqual({ path: "D:/Downloads", count: 1 });
    expect(roots).toContainEqual({ path: "/home/me/Music", count: 1 });
  });

  it("satu lagu menghasilkan foldernya sendiri", () => {
    expect(libraryRoots(["E:/a/b/c/song.flac"])).toEqual([{ path: "E:/a/b/c", count: 1 }]);
  });
});

describe("driveRoot", () => {
  it("mengenali drive Windows dan mount Linux/macOS", () => {
    expect(driveRoot("h:\\IEM\\a.flac")).toBe("H:/");
    expect(driveRoot("/media/me/USB/Music/a.flac")).toBe("/media/me/USB");
    expect(driveRoot("/Volumes/Ext/a.flac")).toBe("/Volumes/Ext");
    expect(driveRoot("/home/me/a.flac")).toBe("/");
  });
});
