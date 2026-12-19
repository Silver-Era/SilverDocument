import type { DirectoryRecord, DocumentSummary } from "../../shared/ipc/types";

// 目录树节点
export interface DirectoryNode {
  kind: "directory";
  id: string;
  directory: DirectoryRecord;
  children: BookTreeItem[];
}

// 文档树节点
export interface DocumentNode {
  kind: "document";
  id: string;
  document: DocumentSummary;
}

// 书籍内部目录与文档统一树节点
export type BookTreeItem = DirectoryNode | DocumentNode;

// 构建书籍内部目录与文档混合树（按 sort_order 排序）
export function build_book_tree(
  directories: DirectoryRecord[],
  documents: DocumentSummary[],
): BookTreeItem[] {
  const known_ids = new Set(directories.map((item) => item.id));
  const visited = new Set<string>();

  function build_children(parent_id: string | null): BookTreeItem[] {
    const entries: { sort_order: number; id: string; item: BookTreeItem }[] = [];
    for (const directory of directories) {
      const is_orphan = directory.parent_id !== null && !known_ids.has(directory.parent_id);
      const matches = directory.parent_id === parent_id || (parent_id === null && is_orphan);
      if (!matches || visited.has(directory.id))
        continue;
      visited.add(directory.id);
      entries.push({
        sort_order: directory.sort_order,
        id: directory.id,
        item: {
          kind: "directory",
          id: directory.id,
          directory,
          children: build_children(directory.id),
        },
      });
    }
    for (const document of documents) {
      if ((document.directory_id ?? null) === parent_id) {
        entries.push({
          sort_order: document.sort_order,
          id: document.id,
          item: { kind: "document", id: document.id, document },
        });
      }
    }
    entries.sort(
      (left, right) =>
        left.sort_order - right.sort_order || left.id.localeCompare(right.id),
    );
    return entries.map((entry) => entry.item);
  }

  return build_children(null);
}

// 查找目录节点
export function find_directory_node(
  items: BookTreeItem[],
  id: string,
): DirectoryNode | null {
  for (const item of items) {
    if (item.kind === "directory") {
      if (item.id === id)
        return item;
      const found = find_directory_node(item.children, id);
      if (found)
        return found;
    }
  }
  return null;
}

// 获取指定容器（null 表示书籍根级）下的子项
export function get_container_children(
  items: BookTreeItem[],
  parent_id: string | null,
): BookTreeItem[] {
  if (parent_id === null)
    return items;
  return find_directory_node(items, parent_id)?.children ?? [];
}

// 查找目标节点的祖先目录 ID 列表（从根到直接父级，不包含目录自身）
export function find_ancestor_directory_ids(
  items: BookTreeItem[],
  kind: "directory" | "document",
  id: string,
): string[] {
  function walk(nodes: BookTreeItem[], ancestors: string[]): string[] | null {
    for (const node of nodes) {
      if (node.kind === kind && node.id === id)
        return ancestors;
      if (node.kind === "directory") {
        const found = walk(node.children, [...ancestors, node.id]);
        if (found)
          return found;
      }
    }
    return null;
  }
  return walk(items, []) ?? [];
}

// 查找节点所在的父容器 ID（根级返回 null，找不到返回 undefined）
export function find_parent_of(
  items: BookTreeItem[],
  kind: "directory" | "document",
  id: string,
  parent_id: string | null = null,
): string | null | undefined {
  for (const item of items) {
    if (item.kind === kind && item.id === id)
      return parent_id;
    if (item.kind === "directory") {
      const found = find_parent_of(item.children, kind, id, item.id);
      if (found !== undefined)
        return found;
    }
  }
  return undefined;
}
