import { invoke } from "@tauri-apps/api/core";
import type { Keybinding } from "./types";

// 获取全部编辑器快捷键配置
export function keybinding_list(): Promise<Keybinding[]> {
  return invoke<Keybinding[]>("keybinding_list");
}

// 更新编辑器快捷键配置
export function keybinding_update(entries: Keybinding[]): Promise<Keybinding[]> {
  return invoke<Keybinding[]>("keybinding_update", { entries });
}

// 恢复默认编辑器快捷键配置
export function keybinding_reset(): Promise<Keybinding[]> {
  return invoke<Keybinding[]>("keybinding_reset");
}
