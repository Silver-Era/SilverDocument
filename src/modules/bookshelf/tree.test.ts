import { describe, expect, it } from "vitest";
import type { DirectoryRecord, DocumentSummary } from "../../shared/ipc/types";
import { build_book_tree, find_parent_of, get_container_children } from "./tree";

// 构造目录测试数据
function directory(
  id: string,
  parent_id: string | null,
  sort_order: number,
): DirectoryRecord {
  return {
    schema_version: 1,
    id,
    book_id: "book",
    parent_id,
    name: id,
    description: "",
    sort_order,
    created_at: "",
    updated_at: "",
  };
}

// 构造文档摘要测试数据
function document(
  id: string,
  directory_id: string | null,
  sort_order: number,
): DocumentSummary {
  return {
    id,
    book_id: "book",
    directory_id,
    title: id,
    sort_order,
    created_at: "",
    updated_at: "",
  };
}

describe("build_book_tree", () => {
  it("按排序值混合排列目录与文档并支持嵌套", () => {
    const tree = build_book_tree(
      [directory("dir-a", null, 1), directory("dir-b", "dir-a", 0)],
      [document("doc-1", null, 0), document("doc-2", "dir-a", 1)],
    );
    expect(tree.map((item) => item.id)).toEqual(["doc-1", "dir-a"]);
    const dir_a = tree[1];
    expect(dir_a.kind).toBe("directory");
    if (dir_a.kind === "directory") {
      expect(dir_a.children.map((item) => item.id)).toEqual(["dir-b", "doc-2"]);
    }
  });

  it("父目录缺失的孤儿目录回落为根级", () => {
    const tree = build_book_tree([directory("orphan", "missing", 0)], []);
    expect(tree.map((item) => item.id)).toEqual(["orphan"]);
  });
});

describe("tree navigation helpers", () => {
  it("可获取容器子项与节点父容器", () => {
    const tree = build_book_tree(
      [directory("dir-a", null, 0)],
      [document("doc-1", null, 1), document("doc-2", "dir-a", 0)],
    );
    expect(get_container_children(tree, null).map((item) => item.id)).toEqual([
      "dir-a",
      "doc-1",
    ]);
    expect(get_container_children(tree, "dir-a").map((item) => item.id)).toEqual([
      "doc-2",
    ]);
    expect(find_parent_of(tree, "document", "doc-2")).toBe("dir-a");
    expect(find_parent_of(tree, "directory", "dir-a")).toBeNull();
    expect(find_parent_of(tree, "document", "missing")).toBeUndefined();
  });
});
