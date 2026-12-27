import { describe, expect, it } from "vitest";
import {
  DEFAULT_EDITOR_AUTO_SCROLL_LINE,
  DEFAULT_EDITOR_VISIBLE_LINES,
  EDITOR_AUTO_SCROLL_LINE_STORAGE_KEY,
  EDITOR_VISIBLE_LINES_STORAGE_KEY,
  MAX_EDITOR_VISIBLE_LINES,
  MIN_EDITOR_VISIBLE_LINES,
  clamp_editor_auto_scroll_line,
  clamp_editor_visible_lines,
  compute_editor_line_number,
  load_editor_auto_scroll_line,
  load_editor_visible_lines,
  save_editor_auto_scroll_line,
  save_editor_visible_lines,
  type PreferenceStorage,
} from "./editor_preferences";

// 内存存储桩
function memory_storage(initial: Record<string, string> = {}): PreferenceStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key: string) => (key in data ? data[key] : null),
    setItem: (key: string, value: string) => { data[key] = value; },
  };
}

describe("editor_preferences", () => {
  it("clamps visible lines into valid range and handles invalid values", () => {
    expect(clamp_editor_visible_lines(12)).toBe(12);
    expect(clamp_editor_visible_lines(1)).toBe(MIN_EDITOR_VISIBLE_LINES);
    expect(clamp_editor_visible_lines(999)).toBe(MAX_EDITOR_VISIBLE_LINES);
    expect(clamp_editor_visible_lines(12.6)).toBe(13);
    expect(clamp_editor_visible_lines(Number.NaN)).toBe(DEFAULT_EDITOR_VISIBLE_LINES);
  });

  it("loads defaults, persisted values and rejects invalid stored values", () => {
    expect(load_editor_visible_lines(memory_storage())).toBe(DEFAULT_EDITOR_VISIBLE_LINES);
    expect(load_editor_visible_lines(memory_storage({ [EDITOR_VISIBLE_LINES_STORAGE_KEY]: "20" }))).toBe(20);
    expect(load_editor_visible_lines(memory_storage({ [EDITOR_VISIBLE_LINES_STORAGE_KEY]: "2" }))).toBe(MIN_EDITOR_VISIBLE_LINES);
    expect(load_editor_visible_lines(memory_storage({ [EDITOR_VISIBLE_LINES_STORAGE_KEY]: "abc" }))).toBe(DEFAULT_EDITOR_VISIBLE_LINES);
  });

  it("saves clamped values and tolerates storage errors", () => {
    const storage = memory_storage();
    const saved = save_editor_visible_lines(18, storage);
    expect(saved).toBe(18);
    expect(storage.data[EDITOR_VISIBLE_LINES_STORAGE_KEY]).toBe("18");
    expect(load_editor_visible_lines(storage)).toBe(18);
    const broken: PreferenceStorage = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
    };
    expect(load_editor_visible_lines(broken)).toBe(DEFAULT_EDITOR_VISIBLE_LINES);
    expect(save_editor_visible_lines(4, broken)).toBe(4);
  });

  it("clamps auto scroll line within visible lines and handles invalid values", () => {
    expect(clamp_editor_auto_scroll_line(6, 12)).toBe(6);
    expect(clamp_editor_auto_scroll_line(0, 12)).toBe(1);
    expect(clamp_editor_auto_scroll_line(99, 12)).toBe(12);
    expect(clamp_editor_auto_scroll_line(8, 5)).toBe(5);
    expect(clamp_editor_auto_scroll_line(Number.NaN, 12)).toBe(DEFAULT_EDITOR_AUTO_SCROLL_LINE);
  });

  it("loads and saves auto scroll line with visible lines constraint", () => {
    const storage = memory_storage();
    expect(load_editor_auto_scroll_line(storage, 12)).toBe(DEFAULT_EDITOR_AUTO_SCROLL_LINE);
    expect(load_editor_auto_scroll_line(memory_storage({ [EDITOR_AUTO_SCROLL_LINE_STORAGE_KEY]: "5" }), 12)).toBe(5);
    expect(load_editor_auto_scroll_line(memory_storage({ [EDITOR_AUTO_SCROLL_LINE_STORAGE_KEY]: "20" }), 6)).toBe(6);
    expect(load_editor_auto_scroll_line(memory_storage({ [EDITOR_AUTO_SCROLL_LINE_STORAGE_KEY]: "abc" }), 12)).toBe(DEFAULT_EDITOR_AUTO_SCROLL_LINE);
    const saved = save_editor_auto_scroll_line(9, storage, 12);
    expect(saved).toBe(9);
    expect(storage.data[EDITOR_AUTO_SCROLL_LINE_STORAGE_KEY]).toBe("9");
    expect(save_editor_auto_scroll_line(30, storage, 10)).toBe(10);
  });

  it("computes stable editor line numbers across fractional boundaries", () => {
    expect(compute_editor_line_number(0)).toBe(1);
    expect(compute_editor_line_number(-12)).toBe(1);
    expect(compute_editor_line_number(188.9999)).toBe(8);
    expect(compute_editor_line_number(189.0001)).toBe(8);
    expect(compute_editor_line_number(7 * 27 + 6)).toBe(8);
    expect(compute_editor_line_number(216)).toBe(9);
    expect(compute_editor_line_number(50, 27)).toBe(3);
    expect(compute_editor_line_number(Number.NaN)).toBe(1);
    expect(compute_editor_line_number(100, 0)).toBe(1);
  });
});
