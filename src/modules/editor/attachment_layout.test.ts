import { describe, expect, it } from "vitest";
import {
  compute_image_placement,
  normalize_image_layout,
  normalize_image_offset,
} from "./attachment_layout";

describe("attachment_layout", () => {
  it("normalizes image layout with left fallback", () => {
    expect(normalize_image_layout("left")).toBe("left");
    expect(normalize_image_layout("right")).toBe("right");
    expect(normalize_image_layout("center")).toBe("center");
    expect(normalize_image_layout("inline")).toBe("inline");
    expect(normalize_image_layout("unknown")).toBe("left");
    expect(normalize_image_layout(undefined)).toBe("left");
  });

  it("normalizes image offsets as finite numbers rounded to one decimal", () => {
    expect(normalize_image_offset(12.34)).toBe(12.3);
    expect(normalize_image_offset("-8.26")).toBe(-8.3);
    expect(normalize_image_offset(0)).toBe(0);
    expect(normalize_image_offset(Number.NaN)).toBe(0);
    expect(normalize_image_offset(Number.POSITIVE_INFINITY)).toBe(0);
    expect(normalize_image_offset(null)).toBe(0);
    expect(normalize_image_offset(undefined)).toBe(0);
  });

  it("computes left float placement with free coordinates", () => {
    expect(compute_image_placement("left", 20, 5)).toMatchObject({
      float: "left",
      display: "block",
      marginLeft: 20,
      marginRight: 10,
      marginTop: 7,
    });
  });

  it("computes right float placement moving right for positive offset", () => {
    expect(compute_image_placement("right", 20, -4)).toMatchObject({
      float: "right",
      display: "block",
      marginLeft: 10,
      marginRight: -10,
      marginTop: -2,
    });
  });

  it("computes center and inline placement", () => {
    expect(compute_image_placement("center", 15, 3)).toMatchObject({
      float: "none",
      display: "block",
      marginLeft: "auto",
      marginRight: "auto",
      position: "relative",
      left: 15,
      marginTop: 5,
    });
    expect(compute_image_placement("inline", -6, 2)).toMatchObject({
      float: "none",
      display: "inline-block",
      marginLeft: -6,
      marginRight: 6,
      marginTop: 4,
      verticalAlign: "middle",
    });
  });
});
