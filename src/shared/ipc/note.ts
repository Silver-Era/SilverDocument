import { invoke } from "@tauri-apps/api/core";
import type { NoteRecord, NoteSummary, ProseMirrorDoc } from "./types";

// 获取小记摘要列表
export function note_list(): Promise<NoteSummary[]> {
  return invoke<NoteSummary[]>("note_list");
}

// 创建小记
export function note_create(title: string): Promise<NoteRecord> {
  return invoke<NoteRecord>("note_create", { title });
}

// 加载小记
export function note_load(id: string): Promise<NoteRecord> {
  return invoke<NoteRecord>("note_load", { id });
}

// 保存小记标题与正文
export function note_save(
  id: string,
  title: string | null,
  content: ProseMirrorDoc,
): Promise<NoteRecord> {
  return invoke<NoteRecord>("note_save", { id, title, content });
}

// 删除小记
export function note_delete(id: string): Promise<void> {
  return invoke<void>("note_delete", { id });
}
