import { describe, expect, it } from "vitest";
import { format_size, format_time } from "./format";

describe("format_time", () => {
  it("裁剪 ISO 时间为年月日时分", () => {
    expect(format_time("2026-12-19T13:45:22.123Z")).toBe("2026-12-19 13:45");
  });
});

describe("format_size", () => {
  it("字节级大小显示 B", () => {
    expect(format_size(0)).toBe("0 B");
    expect(format_size(1023)).toBe("1023 B");
  });

  it("跨越单位边界后按 KB / MB / GB 显示", () => {
    expect(format_size(1024)).toBe("1.0 KB");
    expect(format_size(1024 * 1024)).toBe("1.0 MB");
    expect(format_size(1024 * 1024 * 1024)).toBe("1.00 GB");
  });

  it("非法或负数大小返回未知大小", () => {
    expect(format_size(-1)).toBe("未知大小");
    expect(format_size(Number.NaN)).toBe("未知大小");
  });
});
