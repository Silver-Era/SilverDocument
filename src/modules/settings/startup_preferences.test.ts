import { describe, expect, it } from "vitest";
import {
  DEFAULT_STARTUP_INTERFACE,
  STARTUP_INTERFACE_STORAGE_KEY,
  load_startup_interface,
  normalize_startup_interface,
  save_startup_interface,
  type StartupStorage,
} from "./startup_preferences";

// 内存存储桩
function memory_storage(initial: Record<string, string> = {}): StartupStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key: string) => (key in data ? data[key] : null),
    setItem: (key: string, value: string) => { data[key] = value; },
  };
}

describe("startup_preferences", () => {
  it("normalizes supported startup interfaces", () => {
    expect(normalize_startup_interface("study")).toBe("study");
    expect(normalize_startup_interface("classic")).toBe("classic");
    expect(normalize_startup_interface("unknown")).toBe(DEFAULT_STARTUP_INTERFACE);
    expect(normalize_startup_interface(null)).toBe(DEFAULT_STARTUP_INTERFACE);
  });

  it("loads defaults and persisted startup interface", () => {
    expect(load_startup_interface(memory_storage())).toBe("classic");
    expect(load_startup_interface(memory_storage({ [STARTUP_INTERFACE_STORAGE_KEY]: "study" }))).toBe("study");
    expect(load_startup_interface(memory_storage({ [STARTUP_INTERFACE_STORAGE_KEY]: "bad" }))).toBe("classic");
  });

  it("saves preference and tolerates storage errors", () => {
    const storage = memory_storage();
    expect(save_startup_interface("study", storage)).toBe("study");
    expect(storage.data[STARTUP_INTERFACE_STORAGE_KEY]).toBe("study");
    expect(load_startup_interface(storage)).toBe("study");
    const broken: StartupStorage = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
    };
    expect(load_startup_interface(broken)).toBe("classic");
    expect(save_startup_interface("classic", broken)).toBe("classic");
  });
});
