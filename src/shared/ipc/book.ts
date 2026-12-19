import { invoke } from "@tauri-apps/api/core";
import type { Book } from "./types";

// 获取书架全部书籍（平级，按排序值）
export function book_list(): Promise<Book[]> {
  return invoke<Book[]>("book_list");
}

// 创建书籍（追加到末尾）
export function book_create(name: string): Promise<Book> {
  return invoke<Book>("book_create", { name });
}

// 更新书籍名称或简介
export function book_update(
  id: string,
  name?: string,
  description?: string,
): Promise<Book> {
  return invoke<Book>("book_update", { id, name, description });
}

// 调整书籍顺序：将书籍插入到目标索引位置
export function book_move(id: string, index: number): Promise<Book[]> {
  return invoke<Book[]>("book_move", { id, index });
}

// 删除书籍及其内部全部目录与文档
export function book_delete(id: string): Promise<void> {
  return invoke<void>("book_delete", { id });
}
