import { invoke } from "@tauri-apps/api/core";
import type { AssetMeta } from "./types";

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
