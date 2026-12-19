import { invoke } from "@tauri-apps/api/core";
import type { Bookmark } from "./types";

// 创建书签参数
export interface BookmarkCreateInput {
  book_id: string;
  name: string;
  tags: string[];
  color?: string | null;
  kind?: string | null;
  description?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  deadline_at?: string | null;
}

// 更新书签参数（未提供的字段保持原值）
export interface BookmarkUpdateInput {
  name?: string | null;
  tags?: string[] | null;
  color?: string | null;
  kind?: string | null;
  description?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  deadline_at?: string | null;
}

// 获取指定书籍内全部书签定义
export function bookmark_list(book_id: string): Promise<Bookmark[]> {
  return invoke<Bookmark[]>("bookmark_list", { book_id });
}

// 在指定书籍内创建书签定义
export function bookmark_create(input: BookmarkCreateInput): Promise<Bookmark> {
  return invoke<Bookmark>("bookmark_create", {
    book_id: input.book_id,
    name: input.name,
    tags: input.tags,
    color: input.color ?? null,
    kind: input.kind ?? null,
    description: input.description ?? null,
    start_at: input.start_at ?? null,
    end_at: input.end_at ?? null,
    deadline_at: input.deadline_at ?? null,
  });
}

// 更新书签定义
export function bookmark_update(id: string, input: BookmarkUpdateInput): Promise<Bookmark> {
  // 时间字段：undefined 表示不更新，null 转为空串表示显式清空
  const map_time = (value: string | null | undefined) =>
    value === undefined ? null : (value ?? "");
  return invoke<Bookmark>("bookmark_update", {
    id,
    name: input.name ?? null,
    tags: input.tags ?? null,
    color: input.color ?? null,
    kind: input.kind ?? null,
    description: input.description ?? null,
    start_at: map_time(input.start_at),
    end_at: map_time(input.end_at),
    deadline_at: map_time(input.deadline_at),
  });
}

// 删除书签定义
export function bookmark_delete(id: string): Promise<void> {
  return invoke<void>("bookmark_delete", { id });
}

// 设置挂载到书签的文档列表
export function bookmark_set_documents(id: string, document_ids: string[]): Promise<Bookmark> {
  return invoke<Bookmark>("bookmark_set_documents", { id, document_ids });
}
