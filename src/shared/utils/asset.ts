import { convertFileSrc } from "@tauri-apps/api/core";

// 生成附件自定义协议地址（浏览器预览环境无 Tauri 内部 API 时返回空串）
export function build_asset_url(hash: string): string {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window))
    return "";
  return convertFileSrc(hash, "silverasset");
}
