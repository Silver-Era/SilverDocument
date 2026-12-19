import { describe, expect, it } from "vitest";
import {
  expand_directory_ids,
  is_directory_expanded,
  load_expanded_map,
  save_expanded_map,
  set_directory_expanded,
  type ExpandedMap,
} from "./fold_memory";
import { find_ancestor_directory_ids, type BookTreeItem, type DirectoryNode } from "./tree";
import type { DirectoryRecord, DocumentSummary } from "../../shared/ipc/types";

// 创建内存存储模拟 localStorage
function create_memory_storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe("fold_memory", () => {
  it("defaults to expanding only root directories", () => {
    expect(is_directory_expanded({}, "root-dir", 0)).toBe(true);
    expect(is_directory_expanded({}, "child-dir", 1)).toBe(false);
  });

  it("remembers explicit collapse and expansion states", () => {
    let map = set_directory_expanded({}, "root-dir", false);
    expect(is_directory_expanded(map, "root-dir", 0)).toBe(false);
    map = set_directory_expanded(map, "child-dir", true);
    expect(is_directory_expanded(map, "child-dir", 1)).toBe(true);
    // 状态未变化时返回原对象
    expect(set_directory_expanded(map, "child-dir", true)).toBe(map);
  });

  it("expands ancestor directories without mutating the original map", () => {
    const original: ExpandedMap = { a: false };
    const expanded = expand_directory_ids(original, ["a", "b"]);
    expect(expanded).toEqual({ a: true, b: true });
    expect(original).toEqual({ a: false });
    expect(expand_directory_ids(expanded, ["a", "b"])).toBe(expanded);
  });

  it("persists and restores maps per book", () => {
    const storage = create_memory_storage();
    const map: ExpandedMap = { dir1: false, dir2: true };
    save_expanded_map(storage, "book-1", map);
    expect(load_expanded_map(storage, "book-1")).toEqual(map);
    expect(load_expanded_map(storage, "book-2")).toEqual({});
    storage.setItem("silverdocument:tree-expanded:bad", "not-json");
    expect(load_expanded_map(storage, "bad")).toEqual({});
  });
});

describe("find_ancestor_directory_ids", () => {
  const now = "2026-12-20T00:00:00Z";
  const directory = (id: string, parent_id: string | null): DirectoryRecord => ({
    schema_version: 1,
    id,
    book_id: "book1",
    parent_id,
    name: id,
    description: "",
    sort_order: 0,
    created_at: now,
    updated_at: now,
  });
  const document = (id: string, directory_id: string | null): DocumentSummary => ({
    id,
    book_id: "book1",
    directory_id,
    title: id,
    sort_order: 0,
    created_at: now,
    updated_at: now,
  });
  const childDir: DirectoryNode = {
    kind: "directory",
    id: "month",
    directory: directory("month", "year"),
    children: [
      { kind: "document", id: "nested-doc", document: document("nested-doc", "month") },
    ],
  };
  const tree: BookTreeItem[] = [
    {
      kind: "directory",
      id: "year",
      directory: directory("year", null),
      children: [
        childDir,
        { kind: "document", id: "year-doc", document: document("year-doc", "year") },
      ],
    },
    { kind: "document", id: "root-doc", document: document("root-doc", null) },
  ];

  it("returns ancestor directories for nested documents and directories", () => {
    expect(find_ancestor_directory_ids(tree, "document", "nested-doc")).toEqual(["year", "month"]);
    expect(find_ancestor_directory_ids(tree, "directory", "month")).toEqual(["year"]);
    expect(find_ancestor_directory_ids(tree, "document", "root-doc")).toEqual([]);
  });

  it("returns empty list for missing nodes", () => {
    expect(find_ancestor_directory_ids(tree, "document", "missing")).toEqual([]);
  });
});
