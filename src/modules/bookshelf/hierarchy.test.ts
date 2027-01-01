import { describe, expect, it } from "vitest";
import type { DirectoryRecord, DocumentSummary } from "../../shared/ipc/types";
import { build_pruned_document_tree } from "./hierarchy";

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

describe("build_pruned_document_tree", () => {
  it("根级文档保留在根层级并裁剪无关目录", () => {
    const result = build_pruned_document_tree(
      [directory("dir-a", null, 0)],
      [document("doc-root", null, 1), document("doc-a", "dir-a", 0)],
      ["doc-root"],
    );
    expect(result.nodes.map((node) => node.id)).toEqual(["doc-root"]);
    expect(result.nodes[0].kind).toBe("document");
    expect(result.missing_document_ids).toEqual([]);
  });

  it("多级目录仅保留目标文档的祖先目录并裁剪空目录", () => {
    const result = build_pruned_document_tree(
      [
        directory("dir-a", null, 0),
        directory("dir-b", "dir-a", 0),
        directory("dir-c", "dir-b", 0),
        directory("dir-empty", null, 1),
      ],
      [
        document("doc-target", "dir-c", 0),
        document("doc-other", "dir-b", 1),
        document("doc-empty", "dir-empty", 0),
      ],
      ["doc-target"],
    );
    expect(result.nodes.length).toBe(1);
    const dir_a = result.nodes[0];
    expect(dir_a.kind).toBe("directory");
    if (dir_a.kind === "directory") {
      expect(dir_a.id).toBe("dir-a");
      expect(dir_a.name).toBe("dir-a");
      expect(dir_a.children.map((node) => node.id)).toEqual(["dir-b"]);
      const dir_b = dir_a.children[0];
      expect(dir_b.kind).toBe("directory");
      if (dir_b.kind === "directory") {
        expect(dir_b.children.map((node) => node.id)).toEqual(["dir-c"]);
        const dir_c = dir_b.children[0];
        expect(dir_c.kind).toBe("directory");
        if (dir_c.kind === "directory") {
          expect(dir_c.children.map((node) => node.id)).toEqual(["doc-target"]);
        }
      }
    }
    expect(result.missing_document_ids).toEqual([]);
  });

  it("按原始 sort_order 保留目录与文档的相对顺序", () => {
    const result = build_pruned_document_tree(
      [directory("dir-late", null, 2), directory("dir-early", null, 1)],
      [
        document("doc-root-2", null, 3),
        document("doc-root-1", null, 0),
        document("doc-late", "dir-late", 0),
        document("doc-early", "dir-early", 0),
      ],
      ["doc-root-1", "doc-root-2", "doc-late", "doc-early"],
    );
    expect(result.nodes.map((node) => node.id)).toEqual([
      "doc-root-1",
      "dir-early",
      "dir-late",
      "doc-root-2",
    ]);
  });

  it("返回找不到对应文档的失效 ID 列表", () => {
    const result = build_pruned_document_tree(
      [directory("dir-a", null, 0)],
      [document("doc-1", "dir-a", 0)],
      ["doc-1", "doc-missing", "doc-missing"],
    );
    expect(result.nodes.map((node) => node.id)).toEqual(["dir-a"]);
    expect(result.missing_document_ids).toEqual(["doc-missing"]);
  });
});
