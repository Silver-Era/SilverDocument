import { describe, expect, it } from "vitest";
import { is_pure_text_asset, is_pure_text_path } from "./file_chain";

describe("file_chain pure text filtering", () => {
  it("treats text mime or text/code extensions as pure text", () => {
    expect(is_pure_text_asset({ mime: "text/plain", ext: "txt", original_name: "a.txt" })).toBe(true);
    expect(is_pure_text_asset({ mime: "application/octet-stream", ext: "md", original_name: "a.md" })).toBe(true);
    expect(is_pure_text_asset({ mime: "application/octet-stream", ext: "cpp", original_name: "a.cpp" })).toBe(true);
    expect(is_pure_text_asset({ mime: "text/html", ext: "html", original_name: "a.html" })).toBe(true);
  });

  it("allows media, image, audio, video, pdf and archive attachments", () => {
    expect(is_pure_text_asset({ mime: "image/png", ext: "png", original_name: "a.png" })).toBe(false);
    expect(is_pure_text_asset({ mime: "audio/mpeg", ext: "mp3", original_name: "a.mp3" })).toBe(false);
    expect(is_pure_text_asset({ mime: "video/mp4", ext: "mp4", original_name: "a.mp4" })).toBe(false);
    expect(is_pure_text_asset({ mime: "application/pdf", ext: "pdf", original_name: "a.pdf" })).toBe(false);
    expect(is_pure_text_asset({ mime: "application/zip", ext: "zip", original_name: "a.zip" })).toBe(false);
  });

  it("detects pure text paths before asset import", () => {
    expect(is_pure_text_path("D:\\归档\\2025-10-31-数字比较程序.txt")).toBe(true);
    expect(is_pure_text_path("D:/notes/README.md")).toBe(true);
    expect(is_pure_text_path("D:\\media\\demo.mp4")).toBe(false);
    expect(is_pure_text_path("D:\\files\\noext")).toBe(false);
  });
});
