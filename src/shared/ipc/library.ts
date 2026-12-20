import { invoke } from "@tauri-apps/api/core";
import type { DefaultLibrary, LibraryInfo, RecentEntry } from "./types";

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

// 获取默认文档库配置
export function library_default_get(): Promise<DefaultLibrary | null> {
  return invoke<DefaultLibrary | null>("library_default_get");
}

// 设置默认文档库
export function library_default_set(root: string): Promise<DefaultLibrary> {
  return invoke<DefaultLibrary>("library_default_set", { root });
}

// 清除默认文档库配置
export function library_default_clear(): Promise<void> {
  return invoke<void>("library_default_clear");
}

// 自动打开默认文档库（无默认配置时返回 null）
export function library_default_open(): Promise<LibraryInfo | null> {
  return invoke<LibraryInfo | null>("library_default_open");
}
