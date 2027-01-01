import { describe, expect, it } from "vitest";
import { merge_text_style_attrs, read_style_property } from "./text_style";

describe("text_style", () => {
  it("读取内联样式中的字号与颜色原始值", () => {
    expect(read_style_property("font-size: 20px; color: #d93025;", "font-size")).toBe("20px");
    expect(read_style_property("font-size:20px;color:#1a73e8", "color")).toBe("#1a73e8");
    expect(read_style_property("", "font-size")).toBeNull();
  });

  it("合并文字样式补丁时保留未修改属性并支持清除", () => {
    expect(
      merge_text_style_attrs({ fontSize: "18px", color: "#d93025" }, { fontSize: "24px" }),
    ).toEqual({ fontSize: "24px", color: "#d93025" });
    expect(
      merge_text_style_attrs({ fontSize: "18px", color: "#d93025" }, { color: "#1a73e8" }),
    ).toEqual({ fontSize: "18px", color: "#1a73e8" });
    expect(
      merge_text_style_attrs({ fontSize: "18px", color: "#d93025" }, { fontSize: null }),
    ).toEqual({ fontSize: null, color: "#d93025" });
    expect(merge_text_style_attrs({}, { color: null })).toEqual({ fontSize: null, color: null });
  });
});
