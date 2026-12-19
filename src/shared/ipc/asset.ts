import { invoke } from "@tauri-apps/api/core";
import type { AssetMeta } from "./types";

// 批量导入本地附件（拷贝入库并按内容哈希去重）
export function asset_import(paths: string[]): Promise<AssetMeta[]> {
  return invoke<AssetMeta[]>("asset_import", { paths });
}

// 获取附件元数据
export function asset_info(hash: string): Promise<AssetMeta> {
  return invoke<AssetMeta>("asset_info", { hash });
}

// 获取附件二进制文件本地路径
export function asset_path(hash: string): Promise<string> {
  return invoke<string>("asset_path", { hash });
}
