import { invoke } from "@tauri-apps/api/core";
import type { Bookshelf } from "./types";

// 获取全部书架
export function shelf_list(): Promise<Bookshelf[]> {
  return invoke<Bookshelf[]>("shelf_list");
}

// 创建书架（追加到末尾）
export function shelf_create(name: string): Promise<Bookshelf> {
  return invoke<Bookshelf>("shelf_create", { name });
}

// 更新书架名称
export function shelf_update(id: string, name: string): Promise<Bookshelf> {
  return invoke<Bookshelf>("shelf_update", { id, name });
}

// 调整书架顺序
export function shelf_move(id: string, index: number): Promise<Bookshelf[]> {
  return invoke<Bookshelf[]>("shelf_move", { id, index });
}

// 删除书架（其中书籍回到未上架组）
export function shelf_delete(id: string): Promise<void> {
  return invoke<void>("shelf_delete", { id });
}
