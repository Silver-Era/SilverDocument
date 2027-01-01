// 文件链自动重建偏好（打开某本书的文件链页签时自动按目录树顺序重建文档链项）

// 默认关闭自动重建
export const DEFAULT_FILE_CHAIN_AUTO_REBUILD = false;
// 本地存储键
export const FILE_CHAIN_AUTO_REBUILD_STORAGE_KEY = "silverdocument:file-chain-auto-rebuild";
// 偏好变更事件
export const FILE_CHAIN_AUTO_REBUILD_EVENT = "silverdocument:file-chain-auto-rebuild-changed";

// 存储接口（便于测试注入）
export type FileChainPreferencesStorage = Pick<Storage, "getItem" | "setItem">;

// 将任意值规范为合法的自动重建开关（无法识别时回落默认关闭）
export function normalize_file_chain_auto_rebuild(value: unknown): boolean {
  if (typeof value === "boolean")
    return value;
  if (value === "true")
    return true;
  if (value === "false")
    return false;
  return DEFAULT_FILE_CHAIN_AUTO_REBUILD;
}

// 读取是否开启文件链自动重建（缺失或非法时回落关闭）
export function load_file_chain_auto_rebuild(storage?: FileChainPreferencesStorage): boolean {
  try {
    const target = storage ?? window.localStorage;
    return normalize_file_chain_auto_rebuild(target.getItem(FILE_CHAIN_AUTO_REBUILD_STORAGE_KEY));
  } catch {
    return DEFAULT_FILE_CHAIN_AUTO_REBUILD;
  }
}

// 保存文件链自动重建偏好并广播事件
export function save_file_chain_auto_rebuild(
  enabled: boolean,
  storage?: FileChainPreferencesStorage,
): boolean {
  const normalized = normalize_file_chain_auto_rebuild(enabled);
  try {
    const target = storage ?? window.localStorage;
    target.setItem(FILE_CHAIN_AUTO_REBUILD_STORAGE_KEY, normalized ? "true" : "false");
  } catch {
    // 忽略存储失败
  }
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function")
      window.dispatchEvent(new CustomEvent(FILE_CHAIN_AUTO_REBUILD_EVENT, { detail: normalized }));
  } catch {
    // 忽略事件广播失败
  }
  return normalized;
}
