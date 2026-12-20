// 编辑器显示偏好：编辑模式下同时显示的正文行数

// 默认同时显示行数
export const DEFAULT_EDITOR_VISIBLE_LINES = 12;
// 允许设置的最小/最大行数
export const MIN_EDITOR_VISIBLE_LINES = 3;
export const MAX_EDITOR_VISIBLE_LINES = 60;
// 本地存储键
export const EDITOR_VISIBLE_LINES_STORAGE_KEY = "silverdocument:editor-visible-lines";
// 偏好变更广播事件
export const EDITOR_VISIBLE_LINES_EVENT = "silverdocument:editor-visible-lines-changed";

// 存储接口（便于测试注入）
export type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;

// 将任意输入收敛到合法行数范围
export function clamp_editor_visible_lines(value: number): number {
  if (!Number.isFinite(value))
    return DEFAULT_EDITOR_VISIBLE_LINES;
  return Math.min(
    MAX_EDITOR_VISIBLE_LINES,
    Math.max(MIN_EDITOR_VISIBLE_LINES, Math.round(value)),
  );
}

// 读取编辑模式下同时显示行数（缺失或非法时回落默认值）
export function load_editor_visible_lines(storage?: PreferenceStorage): number {
  try {
    const target = storage ?? window.localStorage;
    const raw = target.getItem(EDITOR_VISIBLE_LINES_STORAGE_KEY);
    if (raw !== null && raw.trim() !== "") {
      const numeric = Number(raw);
      if (Number.isFinite(numeric))
        return clamp_editor_visible_lines(numeric);
    }
  } catch {
    // 本地存储不可用时使用默认值
  }
  return DEFAULT_EDITOR_VISIBLE_LINES;
}

// 保存同时显示行数并广播给已挂载的编辑器
export function save_editor_visible_lines(value: number, storage?: PreferenceStorage): number {
  const clamped = clamp_editor_visible_lines(value);
  try {
    const target = storage ?? window.localStorage;
    target.setItem(EDITOR_VISIBLE_LINES_STORAGE_KEY, String(clamped));
  } catch {
    // 忽略存储失败
  }
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function")
      window.dispatchEvent(new CustomEvent(EDITOR_VISIBLE_LINES_EVENT, { detail: clamped }));
  } catch {
    // 忽略事件广播失败
  }
  return clamped;
}
