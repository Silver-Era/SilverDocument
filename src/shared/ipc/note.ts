import { invoke } from "@tauri-apps/api/core";
import type { NoteRecord, NoteSummary, NoteTransferResult, ProseMirrorDoc } from "./types";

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

// 将小记转入指定书籍成为一篇文档（keep_note 为 false 时删除原小记）
export function note_transfer_to_book(
  id: string,
  book_id: string,
  directory_id: string | null,
  keep_note: boolean,
): Promise<NoteTransferResult> {
  return invoke<NoteTransferResult>("note_transfer_to_book", {
    id,
    book_id,
    directory_id,
    keep_note,
  });
}
