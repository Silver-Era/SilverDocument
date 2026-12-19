import { invoke } from "@tauri-apps/api/core";
import type { ShortcutWord } from "./types";

// 获取全部快捷词
export function shortcut_word_list(): Promise<ShortcutWord[]> {
  return invoke<ShortcutWord[]>("shortcut_word_list");
}

// 创建快捷词
export function shortcut_word_create(
  trigger: string,
  content: string,
  description?: string | null,
): Promise<ShortcutWord> {
  return invoke<ShortcutWord>("shortcut_word_create", {
    trigger,
    content,
    description: description ?? null,
  });
}

// 更新快捷词
export function shortcut_word_update(
  id: string,
  input: { trigger?: string | null; content?: string | null; description?: string | null },
): Promise<ShortcutWord> {
  return invoke<ShortcutWord>("shortcut_word_update", {
    id,
    trigger: input.trigger ?? null,
    content: input.content ?? null,
    description: input.description ?? null,
  });
}

// 删除快捷词
export function shortcut_word_delete(id: string): Promise<void> {
  return invoke<void>("shortcut_word_delete", { id });
}
