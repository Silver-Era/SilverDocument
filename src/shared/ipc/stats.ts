import { invoke } from "@tauri-apps/api/core";
import type { BookStats, DocumentStats, LibraryStats, ShelfStats } from "./types";

// 获取单文档字数统计
export function stats_document(id: string): Promise<DocumentStats> {
  return invoke<DocumentStats>("stats_document", { id });
}

// 获取书籍字数统计（含目录与文档明细）
export function stats_book(book_id: string): Promise<BookStats> {
  return invoke<BookStats>("stats_book", { book_id });
}

// 获取文档库整体字数统计
export function stats_library(): Promise<LibraryStats> {
  return invoke<LibraryStats>("stats_library");
}

// 获取指定书架字数统计
export function stats_shelf(shelf_id: string): Promise<ShelfStats> {
  return invoke<ShelfStats>("stats_shelf", { shelf_id });
}
