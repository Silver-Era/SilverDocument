import { describe, expect, it } from "vitest";
import type { AssetMeta } from "../../shared/ipc/types";
import {
  asset_to_gallery_image,
  carousel_aspect_ratio,
  carousel_drag_offset,
  carousel_swipe_target,
  fit_image_size,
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

  it("computes carousel aspect ratio from natural image size", () => {
    expect(carousel_aspect_ratio(1600, 900)).toBe("1.7778");
    expect(carousel_aspect_ratio(900, 1600)).toBe("0.5625");
    expect(carousel_aspect_ratio(0, 900)).toBe("");
    expect(carousel_aspect_ratio(1200, Number.NaN)).toBe("");
    expect(carousel_aspect_ratio(-10, 10)).toBe("");
  });

  it("fits image size into viewport bounds while keeping aspect ratio", () => {
    // 竖图 300×600 适配 600×464：受高度约束 → 232×464
    expect(fit_image_size(300, 600, 600, 464)).toEqual({ width: 232, height: 464 });
    // 横图 800×300 适配 600×464：受宽度约束 → 600×225
    expect(fit_image_size(800, 300, 600, 464)).toEqual({ width: 600, height: 225 });
    // 方图 400×400 适配 600×464：受高度约束 → 464×464
    expect(fit_image_size(400, 400, 600, 464)).toEqual({ width: 464, height: 464 });
    // 非法尺寸返回 null
    expect(fit_image_size(0, 600, 600, 464)).toBeNull();
    expect(fit_image_size(300, -1, 600, 464)).toBeNull();
    expect(fit_image_size(300, 600, 0, 464)).toBeNull();
    expect(fit_image_size(300, 600, 600, Number.NaN)).toBeNull();
  });

  it("computes carousel drag offset with edge resistance", () => {
    expect(carousel_drag_offset(-80, 1, 3)).toBe(-80);
    expect(carousel_drag_offset(80, 0, 3)).toBeCloseTo(28);
    expect(carousel_drag_offset(-80, 2, 3)).toBeCloseTo(-28);
  });

  it("computes carousel swipe target with threshold and bounds", () => {
    expect(carousel_swipe_target(-60, 36, 1, 3)).toBe(2);
    expect(carousel_swipe_target(60, 36, 1, 3)).toBe(0);
    expect(carousel_swipe_target(-20, 36, 1, 3)).toBe(1);
    expect(carousel_swipe_target(-60, 36, 2, 3)).toBe(2);
    expect(carousel_swipe_target(60, 36, 0, 3)).toBe(0);
    expect(carousel_swipe_target(-60, 36, 0, 0)).toBe(0);
  });
});
