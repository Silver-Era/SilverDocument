import { describe, expect, it } from "vitest";
import {
  DEFAULT_EDITOR_VISIBLE_LINES,
  EDITOR_VISIBLE_LINES_STORAGE_KEY,
  MAX_EDITOR_VISIBLE_LINES,
  MIN_EDITOR_VISIBLE_LINES,
  clamp_editor_visible_lines,
  load_editor_visible_lines,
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
});
