// 编辑器显示偏好：屏幕可展示行数上限、自动滚屏触发行与正文行高

// 默认屏幕可展示行数上限
export const DEFAULT_EDITOR_VISIBLE_LINES = 12;
// 允许设置的最小/最大屏幕可展示行数上限
export const MIN_EDITOR_VISIBLE_LINES = 3;
export const MAX_EDITOR_VISIBLE_LINES = 60;
// 默认自动滚屏触发行
export const DEFAULT_EDITOR_AUTO_SCROLL_LINE = 8;
// 自动滚屏触发行允许范围
export const MIN_EDITOR_AUTO_SCROLL_LINE = 1;
export const MAX_EDITOR_AUTO_SCROLL_LINE = 60;
// 编辑区单行像素高度（与 CSS 变量 --editor-line-px 保持一致）
export const EDITOR_LINE_HEIGHT_PX = 27;
// 本地存储键
export const EDITOR_VISIBLE_LINES_STORAGE_KEY = "silverdocument:editor-visible-lines";
export const EDITOR_AUTO_SCROLL_LINE_STORAGE_KEY = "silverdocument:editor-auto-scroll-line";
// 偏好变更广播事件
export const EDITOR_VISIBLE_LINES_EVENT = "silverdocument:editor-visible-lines-changed";
export const EDITOR_AUTO_SCROLL_LINE_EVENT = "silverdocument:editor-auto-scroll-line-changed";

// 存储接口（便于测试注入）
export type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;

// 根据光标相对内容顶部偏移计算编辑区行号（从 1 开始，四舍五入避免行边界抖动）
export function compute_editor_line_number(
  top_offset: number,
  line_height: number = EDITOR_LINE_HEIGHT_PX,
): number {
  if (!Number.isFinite(top_offset) || !Number.isFinite(line_height) || line_height <= 0)
    return 1;
  return Math.max(1, Math.round(top_offset / line_height) + 1);
}

// 将任意输入收敛到合法屏幕展示行数范围
export function clamp_editor_visible_lines(value: number): number {
  if (!Number.isFinite(value))
    return DEFAULT_EDITOR_VISIBLE_LINES;
  return Math.min(
    MAX_EDITOR_VISIBLE_LINES,
    Math.max(MIN_EDITOR_VISIBLE_LINES, Math.round(value)),
  );
}

// 将自动滚屏触发行收敛到合法范围并限制不超过屏幕展示行数上限
export function clamp_editor_auto_scroll_line(
  value: number,
  visible_lines: number = DEFAULT_EDITOR_VISIBLE_LINES,
): number {
  // 屏幕展示行数上限本身先收敛到合法范围
  const upper = Math.max(
    MIN_EDITOR_AUTO_SCROLL_LINE,
    Math.min(MAX_EDITOR_AUTO_SCROLL_LINE, Math.round(visible_lines)),
  );
  // 非法输入回落默认触发行并与上限取较小值
  if (!Number.isFinite(value))
    return Math.min(DEFAULT_EDITOR_AUTO_SCROLL_LINE, upper);
  return Math.min(upper, Math.max(MIN_EDITOR_AUTO_SCROLL_LINE, Math.round(value)));
}

// 读取屏幕可展示行数上限（缺失或非法时回落默认值）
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

// 保存屏幕可展示行数上限并广播给已挂载的编辑器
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

// 读取自动滚屏触发行（缺失或非法时回落默认值）
export function load_editor_auto_scroll_line(
  storage?: PreferenceStorage,
  visible_lines: number = DEFAULT_EDITOR_VISIBLE_LINES,
): number {
  try {
    const target = storage ?? window.localStorage;
    const raw = target.getItem(EDITOR_AUTO_SCROLL_LINE_STORAGE_KEY);
    if (raw !== null && raw.trim() !== "") {
      const numeric = Number(raw);
      if (Number.isFinite(numeric))
        return clamp_editor_auto_scroll_line(numeric, visible_lines);
    }
  } catch {
    // 本地存储不可用时使用默认值
  }
  return clamp_editor_auto_scroll_line(DEFAULT_EDITOR_AUTO_SCROLL_LINE, visible_lines);
}

// 保存自动滚屏触发行并广播给已挂载的编辑器
export function save_editor_auto_scroll_line(
  value: number,
  storage?: PreferenceStorage,
  visible_lines: number = DEFAULT_EDITOR_VISIBLE_LINES,
): number {
  const clamped = clamp_editor_auto_scroll_line(value, visible_lines);
  try {
    const target = storage ?? window.localStorage;
    target.setItem(EDITOR_AUTO_SCROLL_LINE_STORAGE_KEY, String(clamped));
  } catch {
    // 忽略存储失败
  }
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function")
      window.dispatchEvent(new CustomEvent(EDITOR_AUTO_SCROLL_LINE_EVENT, { detail: clamped }));
  } catch {
    // 忽略事件广播失败
  }
  return clamped;
}
