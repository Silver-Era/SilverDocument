import { describe, expect, it } from "vitest";
import {
  DEFAULT_FILE_CHAIN_AUTO_REBUILD,
  FILE_CHAIN_AUTO_REBUILD_STORAGE_KEY,
  load_file_chain_auto_rebuild,
  normalize_file_chain_auto_rebuild,
  save_file_chain_auto_rebuild,
  type FileChainPreferencesStorage,
} from "./file_chain_preferences";

// 内存存储桩
function memory_storage(
  initial: Record<string, string> = {},
): FileChainPreferencesStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key: string) => (key in data ? data[key] : null),
    setItem: (key: string, value: string) => { data[key] = value; },
  };
}

describe("file_chain_preferences", () => {
  it("默认关闭自动重建", () => {
    expect(DEFAULT_FILE_CHAIN_AUTO_REBUILD).toBe(false);
    expect(load_file_chain_auto_rebuild(memory_storage())).toBe(false);
  });

  it("保存后可读取，并可再次关闭", () => {
    const storage = memory_storage();
    expect(save_file_chain_auto_rebuild(true, storage)).toBe(true);
    expect(storage.data[FILE_CHAIN_AUTO_REBUILD_STORAGE_KEY]).toBe("true");
    expect(load_file_chain_auto_rebuild(storage)).toBe(true);
    expect(save_file_chain_auto_rebuild(false, storage)).toBe(false);
    expect(storage.data[FILE_CHAIN_AUTO_REBUILD_STORAGE_KEY]).toBe("false");
    expect(load_file_chain_auto_rebuild(storage)).toBe(false);
  });

  it("非法存储值回落为关闭", () => {
    expect(load_file_chain_auto_rebuild(
      memory_storage({ [FILE_CHAIN_AUTO_REBUILD_STORAGE_KEY]: "invalid" }),
    )).toBe(false);
    expect(load_file_chain_auto_rebuild(
      memory_storage({ [FILE_CHAIN_AUTO_REBUILD_STORAGE_KEY]: "1" }),
    )).toBe(false);
    expect(normalize_file_chain_auto_rebuild(null)).toBe(false);
    expect(normalize_file_chain_auto_rebuild(undefined)).toBe(false);
    expect(normalize_file_chain_auto_rebuild({})).toBe(false);
    expect(normalize_file_chain_auto_rebuild("true")).toBe(true);
    expect(normalize_file_chain_auto_rebuild(false)).toBe(false);
  });

  it("存储异常时容错不抛出", () => {
    const broken: FileChainPreferencesStorage = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
    };
    expect(load_file_chain_auto_rebuild(broken)).toBe(false);
    expect(save_file_chain_auto_rebuild(true, broken)).toBe(true);
    expect(save_file_chain_auto_rebuild(false, broken)).toBe(false);
  });
});
