import { invoke } from "@tauri-apps/api/core";
import type { AssetGcReport, AssetMeta, AssetTrashEntry } from "./types";

// 批量导入本地附件（拷贝入库并按内容哈希去重）
export function asset_import(paths: string[]): Promise<AssetMeta[]> {
  return invoke<AssetMeta[]>("asset_import", { paths });
}

// 读取本地图片为 data URL（供书封裁剪预览）
export function asset_local_data_url(path: string): Promise<string> {
  return invoke<string>("asset_local_data_url", { path });
}

// 从 base64 图片数据导入附件（裁剪后的书封等）
export function asset_import_data(
  data_base64: string,
  original_name: string,
  mime = "image/png",
  ext = "png",
): Promise<AssetMeta> {
  return invoke<AssetMeta>("asset_import_data", {
    data_base64,
    original_name,
    mime,
    ext,
  });
}

// 获取附件元数据
export function asset_info(hash: string): Promise<AssetMeta> {
  return invoke<AssetMeta>("asset_info", { hash });
}

// 获取附件二进制文件本地路径
export function asset_path(hash: string): Promise<string> {
  return invoke<string>("asset_path", { hash });
}

// 全局重命名附件（所有引用同步更新）
export function asset_rename(hash: string, new_name: string): Promise<AssetMeta> {
  return invoke<AssetMeta>("asset_rename", { hash, new_name });
}

// 执行附件垃圾回收（未引用附件移入隔离区）
export function asset_gc_run(): Promise<AssetGcReport> {
  return invoke<AssetGcReport>("asset_gc_run");
}

// 列出隔离区附件
export function asset_trash_list(): Promise<AssetTrashEntry[]> {
  return invoke<AssetTrashEntry[]>("asset_trash_list");
}

// 从隔离区恢复附件
export function asset_trash_restore(batch_id: string, hash: string): Promise<AssetMeta> {
  return invoke<AssetMeta>("asset_trash_restore", { batch_id, hash });
}

// 清空隔离区（永久删除）
export function asset_trash_clear(): Promise<number> {
  return invoke<number>("asset_trash_clear");
}
