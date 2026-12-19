import { invoke } from "@tauri-apps/api/core";
import type { Book, BookTreeNode } from "./types";

// 获取书架下的书籍树
export function book_tree(): Promise<BookTreeNode[]> {
  return invoke<BookTreeNode[]>("book_tree");
}

// 创建书籍
export function book_create(parent_id: string | null, name: string): Promise<Book> {
  return invoke<Book>("book_create", { parent_id, name });
}

// 更新书籍名称或简介
export function book_update(
  id: string,
  name?: string,
  description?: string,
): Promise<Book> {
  return invoke<Book>("book_update", { id, name, description });
}

// 移动书籍并校验环路；sort_order 为空时追加到目标同级末尾
export function book_move(
  id: string,
  new_parent_id: string | null,
  sort_order: number | null = null,
): Promise<Book> {
  return invoke<Book>("book_move", { id, new_parent_id, sort_order });
}

// 递归删除书籍及其后代
export function book_delete(id: string): Promise<void> {
  return invoke<void>("book_delete", { id });
}
