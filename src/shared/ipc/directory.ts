import { invoke } from "@tauri-apps/api/core";
import type { DirectoryRecord } from "./types";

// 获取指定书籍内全部目录（平铺）
export function directory_list(book_id: string): Promise<DirectoryRecord[]> {
  return invoke<DirectoryRecord[]>("directory_list", { book_id });
}

// 创建目录
export function directory_create(
  book_id: string,
  parent_id: string | null,
  name: string,
  description?: string,
): Promise<DirectoryRecord> {
  return invoke<DirectoryRecord>("directory_create", {
    book_id,
    parent_id,
    name,
    description,
  });
}

// 更新目录名称或介绍
export function directory_update(
  id: string,
  name?: string,
  description?: string,
): Promise<DirectoryRecord> {
  return invoke<DirectoryRecord>("directory_update", { id, name, description });
}

// 移动目录或调整顺序（插入到目标父目录下的索引位置）
export function directory_move(
  id: string,
  parent_id: string | null,
  index: number,
): Promise<void> {
  return invoke<void>("directory_move", { id, parent_id, index });
}

// 递归删除目录及其子目录和文档
export function directory_delete(id: string): Promise<void> {
  return invoke<void>("directory_delete", { id });
}
