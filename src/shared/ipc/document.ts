import { invoke } from "@tauri-apps/api/core";
import type { DocumentRecord, DocumentSummary, ProseMirrorDoc } from "./types";

// 在指定书籍或目录下创建文档
export function document_create(
  book_id: string,
  directory_id: string | null,
  title: string,
): Promise<DocumentRecord> {
  return invoke<DocumentRecord>("document_create", { book_id, directory_id, title });
}

// 获取指定书籍下的文档摘要列表
export function document_list(book_id: string): Promise<DocumentSummary[]> {
  return invoke<DocumentSummary[]>("document_list", { book_id });
}

// 按 ID 加载文档
export function document_load(id: string): Promise<DocumentRecord> {
  return invoke<DocumentRecord>("document_load", { id });
}

// 保存文档标题、正文与位图混排布局
export function document_save(
  id: string,
  title: string | null,
  content: ProseMirrorDoc,
  bitmap_layout?: unknown,
): Promise<DocumentRecord> {
  return invoke<DocumentRecord>("document_save", { id, title, content, bitmap_layout });
}

// 移动文档到指定书籍/目录并按索引位置排序
export function document_move(
  id: string,
  book_id: string,
  directory_id: string | null,
  index: number,
): Promise<DocumentRecord> {
  return invoke<DocumentRecord>("document_move", { id, book_id, directory_id, index });
}

// 删除文档
export function document_delete(id: string): Promise<void> {
  return invoke<void>("document_delete", { id });
}
