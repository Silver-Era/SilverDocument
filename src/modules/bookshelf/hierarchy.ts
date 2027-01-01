import type { DirectoryRecord, DocumentSummary } from "../../shared/ipc/types";
import { build_book_tree, type BookTreeItem } from "./tree";

// 裁剪后的目录节点（仅包含目标文档及其必要祖先目录）
export interface HierarchyDirectoryNode {
  kind: "directory";
  id: string;
  name: string;
  children: HierarchyNode[];
}

// 裁剪后的文档节点
export interface HierarchyDocumentNode {
  kind: "document";
  id: string;
  document: DocumentSummary;
}

// 裁剪后的目录/文档层级树节点
export type HierarchyNode = HierarchyDirectoryNode | HierarchyDocumentNode;

// 裁剪结果：嵌套树与找不到对应文档的目标 ID 列表
export interface PrunedDocumentTreeResult {
  nodes: HierarchyNode[];
  missing_document_ids: string[];
}

// 按原始目录结构构建仅含目标文档与必要祖先目录的嵌套树（保留目录/文档原始排序）
export function build_pruned_document_tree(
  directories: DirectoryRecord[],
  documents: DocumentSummary[],
  target_document_ids: Iterable<string>,
): PrunedDocumentTreeResult {
  const targets = new Set(target_document_ids);
  const found = new Set<string>();
  const full_tree = build_book_tree(directories, documents);

  function prune(nodes: BookTreeItem[]): HierarchyNode[] {
    const result: HierarchyNode[] = [];
    for (const node of nodes) {
      if (node.kind === "document") {
        if (!targets.has(node.id))
          continue;
        found.add(node.id);
        result.push({ kind: "document", id: node.id, document: node.document });
        continue;
      }
      const children = prune(node.children);
      // 不包含任何目标文档的目录直接裁剪
      if (children.length === 0)
        continue;
      result.push({
        kind: "directory",
        id: node.id,
        name: node.directory.name,
        children,
      });
    }
    return result;
  }

  const nodes = prune(full_tree);
  const missing_document_ids = [...targets].filter((id) => !found.has(id));
  return { nodes, missing_document_ids };
}
