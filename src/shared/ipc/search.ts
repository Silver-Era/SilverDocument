import { invoke } from "@tauri-apps/api/core";
import type { SearchRecord } from "./types";

// 全文检索书籍、目录、文档与小记
export function search_query(
  keyword: string,
  scope: "all" | "books" | "directories" | "documents" | "notes" | null = null,
): Promise<SearchRecord[]> {
  return invoke<SearchRecord[]>("search_query", { keyword, scope });
}
