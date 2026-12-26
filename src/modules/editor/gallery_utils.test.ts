import { describe, expect, it } from "vitest";
import type { AssetMeta } from "../../shared/ipc/types";
import {
  asset_to_gallery_image,
  is_image_asset,
  normalize_gallery_collapsed,
  normalize_gallery_images,
  normalize_gallery_layout,
} from "./gallery_utils";

// 构造附件元数据测试数据
function asset(hash: string, mime: string, ext: string, name = "demo.png"): AssetMeta {
  return {
    schema_version: 1,
    hash,
    size: 123,
    mime,
    original_name: name,
    ext,
    created_at: "",
  };
}

describe("gallery_utils", () => {
  it("recognizes image assets by mime or extension", () => {
    expect(is_image_asset(asset("h1", "image/png", "png"))).toBe(true);
    expect(is_image_asset(asset("h2", "application/octet-stream", "JPG"))).toBe(true);
    expect(is_image_asset(asset("h3", "audio/mpeg", "mp3"))).toBe(false);
    expect(is_image_asset(asset("h4", "application/pdf", "pdf"))).toBe(false);
  });

  it("maps asset metadata to gallery image attributes", () => {
    const image = asset_to_gallery_image(asset("h1", "image/webp", "webp", "封面.webp"));
    expect(image).toEqual({
      hash: "h1",
      name: "封面.webp",
      mime: "image/webp",
      size: 123,
      ext: "webp",
    });
  });

  it("normalizes layout and filters malformed image entries", () => {
    expect(normalize_gallery_layout("list")).toBe("list");
    expect(normalize_gallery_layout("carousel")).toBe("carousel");
    expect(normalize_gallery_layout("unknown")).toBe("grid");
    expect(normalize_gallery_layout(undefined)).toBe("grid");
    expect(
      normalize_gallery_images([
        { hash: "h1", name: "a.png", mime: "image/png", size: 1, ext: "png" },
        { name: "缺少哈希" },
        null,
        { hash: "", name: "空哈希" },
      ]),
    ).toEqual([{ hash: "h1", name: "a.png", mime: "image/png", size: 1, ext: "png" }]);
    expect(normalize_gallery_images("bad")).toEqual([]);
  });

  it("normalizes collapsed state to boolean", () => {
    expect(normalize_gallery_collapsed(true)).toBe(true);
    expect(normalize_gallery_collapsed(false)).toBe(false);
    expect(normalize_gallery_collapsed("true")).toBe(false);
    expect(normalize_gallery_collapsed(undefined)).toBe(false);
  });
});
