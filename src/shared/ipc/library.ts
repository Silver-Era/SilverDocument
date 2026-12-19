import { invoke } from "@tauri-apps/api/core";
import type { LibraryInfo, RecentEntry } from "./types";

// 创建文档库并设为当前会话
export function library_create(root: string, name: string): Promise<LibraryInfo> {
  return invoke<LibraryInfo>("library_create", { root, name });
}

// 打开已有文档库
export function library_open(root: string): Promise<LibraryInfo> {
  return invoke<LibraryInfo>("library_open", { root });
}

// 获取当前文档库信息
export function library_current(): Promise<LibraryInfo | null> {
  return invoke<LibraryInfo | null>("library_current");
}

// 关闭当前文档库
export function library_close(): Promise<void> {
  return invoke<void>("library_close");
}

// 获取最近打开的文档库列表
export function library_recent(): Promise<RecentEntry[]> {
  return invoke<RecentEntry[]>("library_recent");
}

// 移除最近打开的文档库记录（单条或批量）
export function library_recent_remove(roots: string[]): Promise<RecentEntry[]> {
  return invoke<RecentEntry[]>("library_recent_remove", { roots });
}
