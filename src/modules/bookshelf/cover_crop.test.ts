import { describe, expect, it } from "vitest";
import {
  COVER_ASPECT_RATIOS,
  COVER_OUTPUT_SIZES,
  create_initial_crop,
  crop_percent_style,
  move_crop,
  resize_crop,
} from "./cover_crop";

describe("cover_crop geometry", () => {
  it("uses fixed cover aspect ratios and matching output sizes", () => {
    expect(COVER_ASPECT_RATIOS.front).toBeCloseTo(3 / 4);
    expect(COVER_ASPECT_RATIOS.back).toBeCloseTo(3 / 4);
    expect(COVER_ASPECT_RATIOS.spine).toBeCloseTo(1 / 5);
    expect(COVER_OUTPUT_SIZES.front.width / COVER_OUTPUT_SIZES.front.height).toBeCloseTo(3 / 4);
    expect(COVER_OUTPUT_SIZES.back.width / COVER_OUTPUT_SIZES.back.height).toBeCloseTo(3 / 4);
    expect(COVER_OUTPUT_SIZES.spine.width / COVER_OUTPUT_SIZES.spine.height).toBeCloseTo(1 / 5);
  });

  it("creates the largest centered crop and selects the whole image when ratio matches", () => {
    const wide = create_initial_crop({ width: 1600, height: 900 }, 3 / 4);
    expect(wide.height).toBe(900);
    expect(wide.width).toBeCloseTo(675);
    expect(wide.x).toBeCloseTo((1600 - 675) / 2);
    expect(wide.y).toBe(0);

    const tall_spine = create_initial_crop({ width: 1600, height: 900 }, 1 / 5);
    expect(tall_spine.height).toBe(900);
    expect(tall_spine.width).toBeCloseTo(180);
    expect(tall_spine.x).toBeCloseTo((1600 - 180) / 2);

    const exact = create_initial_crop({ width: 600, height: 800 }, 3 / 4);
    expect(exact).toEqual({ x: 0, y: 0, width: 600, height: 800 });
  });

  it("moves crop within image bounds", () => {
    const image = { width: 1000, height: 1000 };
    const crop = { x: 100, y: 100, width: 300, height: 400 };
    const moved = move_crop(image, crop, 2000, -2000);
    expect(moved.x).toBe(700);
    expect(moved.y).toBe(0);
    const back = move_crop(image, crop, -2000, 2000);
    expect(back.x).toBe(0);
    expect(back.y).toBe(600);
  });

  it("resizes from any corner while preserving ratio and staying inside image", () => {
    const image = { width: 1600, height: 1200 };
    const aspect = 3 / 4;
    const start = create_initial_crop(image, aspect);
    // 右下角向右下放大：受图片高度限制
    const se_bigger = resize_crop(image, start, "se", 200, 100, aspect);
    expect(se_bigger.width / se_bigger.height).toBeCloseTo(aspect);
    expect(se_bigger.x).toBeCloseTo(start.x);
    expect(se_bigger.y).toBeCloseTo(start.y);
    expect(se_bigger.x + se_bigger.width).toBeLessThanOrEqual(image.width + 1e-6);
    expect(se_bigger.y + se_bigger.height).toBeLessThanOrEqual(image.height + 1e-6);
    // 左上角向左上放大
    const nw_bigger = resize_crop(image, start, "nw", -100, -80, aspect);
    expect(nw_bigger.width / nw_bigger.height).toBeCloseTo(aspect);
    expect(nw_bigger.x + nw_bigger.width).toBeCloseTo(start.x + start.width);
    expect(nw_bigger.y + nw_bigger.height).toBeCloseTo(start.y + start.height);
    expect(nw_bigger.x).toBeGreaterThanOrEqual(-1e-6);
    expect(nw_bigger.y).toBeGreaterThanOrEqual(-1e-6);
    // 缩小不超过最小尺寸
    const tiny = resize_crop(image, start, "se", -5000, -5000, aspect);
    expect(tiny.width).toBeGreaterThan(0);
    expect(tiny.width / tiny.height).toBeCloseTo(aspect);
  });

  it("converts crop to percentage style", () => {
    const style = crop_percent_style(
      { width: 1000, height: 500 },
      { x: 250, y: 100, width: 500, height: 250 },
    );
    expect(style).toEqual({ left: "25%", top: "20%", width: "50%", height: "50%" });
  });
});
