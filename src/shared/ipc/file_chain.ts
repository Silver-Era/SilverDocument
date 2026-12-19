import { invoke } from "@tauri-apps/api/core";
import type { AssetMeta, DocumentSummary, FileChain } from "./types";

// 获取书籍内可加入文件链的超文本文档（纯文本文件不返回）
export function file_chain_candidates(book_id: string): Promise<DocumentSummary[]> {
  return invoke<DocumentSummary[]>("file_chain_candidates", { book_id });
}

// 获取指定书籍的文件链
export function file_chain_get(book_id: string): Promise<FileChain> {
  return invoke<FileChain>("file_chain_get", { book_id });
}

// 追加书内文档链项
export function file_chain_add_document(
  book_id: string,
  document_id: string,
  anchor: string | null = null,
): Promise<FileChain> {
  return invoke<FileChain>("file_chain_add_document", { book_id, document_id, anchor });
}

// 追加附件链项
export function file_chain_add_attachment(
  book_id: string,
  asset_hash: string,
  title: string | null = null,
): Promise<FileChain> {
  return invoke<FileChain>("file_chain_add_attachment", { book_id, asset_hash, title });
}

// 自动扫描书籍内超文本文档并建立文件链（mode: append 追加缺失 / rebuild 重建文档链）
export function file_chain_scan(book_id: string, mode: "append" | "rebuild" = "append"): Promise<FileChain> {
  return invoke<FileChain>("file_chain_scan", { book_id, mode });
}

// 移除文件链链项
export function file_chain_remove_item(book_id: string, item_id: string): Promise<FileChain> {
  return invoke<FileChain>("file_chain_remove_item", { book_id, item_id });
}

// 调整文件链链项顺序
export function file_chain_move_item(
  book_id: string,
  item_id: string,
  index: number,
): Promise<FileChain> {
  return invoke<FileChain>("file_chain_move_item", { book_id, item_id, index });
}

// 获取书籍内文档引用的附件列表
export function book_asset_list(book_id: string): Promise<AssetMeta[]> {
  return invoke<AssetMeta[]>("book_asset_list", { book_id });
}
