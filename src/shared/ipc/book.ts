import { invoke } from "@tauri-apps/api/core";
import type { Book } from "./types";

// 书封位置：正面 / 背面 / 侧面（书脊）
export type BookCoverSide = "front" | "back" | "spine";

// 获取全部书籍（含已上架与未上架）
export function book_list(): Promise<Book[]> {
  return invoke<Book[]>("book_list");
}

// 创建书籍（未指定书架时默认不上架）
export function book_create(name: string, shelf_id: string | null = null): Promise<Book> {
  return invoke<Book>("book_create", { name, shelf_id });
}

// 上架或下架书籍（shelf_id 为空表示下架到未上架组）
export function book_shelve(id: string, shelf_id: string | null): Promise<Book> {
  return invoke<Book>("book_shelve", { id, shelf_id });
}

// 更新书籍名称或介绍（description 字段作为多行书籍介绍）
export function book_update(
  id: string,
  name?: string,
  description?: string,
): Promise<Book> {
  return invoke<Book>("book_update", { id, name, description });
}

// 设置或清除指定位置的自定义书封（hash 为空表示恢复默认占位书封）
export function book_cover_set(
  id: string,
  side: BookCoverSide,
  hash: string | null,
): Promise<Book> {
  return invoke<Book>("book_cover_set", { id, side, hash });
}

// 调整书籍顺序：在所属分组内插入到目标索引位置
export function book_move(id: string, index: number): Promise<Book[]> {
  return invoke<Book[]>("book_move", { id, index });
}

// 删除书籍及其内部全部目录与文档
export function book_delete(id: string): Promise<void> {
  return invoke<void>("book_delete", { id });
}
