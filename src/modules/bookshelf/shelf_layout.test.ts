import { describe, expect, it } from "vitest";
import { load_shelf_layout, save_shelf_layout, type LayoutStorage, type ShelfLayout } from "./shelf_layout";

// 内存存储桩
function memory_storage(initial: Record<string, string> = {}): LayoutStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key: string) => (key in data ? data[key] : null),
    setItem: (key: string, value: string) => { data[key] = value; },
  };
}

describe("shelf_layout", () => {
  it("defaults to grid and accepts three valid layouts", () => {
    const storage = memory_storage();
    expect(load_shelf_layout(storage)).toBe("grid");
    expect(load_shelf_layout(memory_storage({ "silverdocument:shelf-layout": "list" }))).toBe("list");
    expect(load_shelf_layout(memory_storage({ "silverdocument:shelf-layout": "column" }))).toBe("column");
    expect(load_shelf_layout(memory_storage({ "silverdocument:shelf-layout": "invalid" }))).toBe("grid");
  });

  it("persists selected layout and tolerates storage errors", () => {
    const storage = memory_storage();
    const layout: ShelfLayout = "column";
    save_shelf_layout(layout, storage);
    expect(storage.data["silverdocument:shelf-layout"]).toBe("column");
    expect(load_shelf_layout(storage)).toBe("column");
    const broken: LayoutStorage = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
    };
    expect(load_shelf_layout(broken)).toBe("grid");
    expect(() => save_shelf_layout("list", broken)).not.toThrow();
  });
});
