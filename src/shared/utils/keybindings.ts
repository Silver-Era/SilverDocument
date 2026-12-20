import type { Keybinding } from "../ipc/types";

// 可自定义快捷键的编辑器动作元数据
export interface KeybindingActionMeta {
  action: string;
  label: string;
  group: string;
  description: string;
  default_keys: string;
}

// 全部动作元数据（顺序与设置页展示顺序一致）
export const KEYBINDING_ACTION_META: KeybindingActionMeta[] = [
  { action: "bold", label: "加粗", group: "文本格式", description: "切换加粗", default_keys: "Mod-b" },
  { action: "italic", label: "斜体", group: "文本格式", description: "切换斜体", default_keys: "Mod-i" },
  { action: "underline", label: "下划线", group: "文本格式", description: "切换下划线", default_keys: "Mod-u" },
  { action: "strike", label: "删除线", group: "文本格式", description: "切换删除线", default_keys: "Mod-Shift-s" },
  { action: "highlight", label: "高亮", group: "文本格式", description: "切换文本高亮", default_keys: "Mod-Shift-h" },
  { action: "inlineCode", label: "行内代码", group: "文本格式", description: "切换行内代码", default_keys: "Mod-e" },
  { action: "clearFormat", label: "清除格式", group: "文本格式", description: "清除选中内容的格式与块样式", default_keys: "Mod-Shift-x" },
  { action: "heading1", label: "一级标题", group: "段落结构", description: "切换一级标题", default_keys: "Mod-Alt-1" },
  { action: "heading2", label: "二级标题", group: "段落结构", description: "切换二级标题", default_keys: "Mod-Alt-2" },
  { action: "heading3", label: "三级标题", group: "段落结构", description: "切换三级标题", default_keys: "Mod-Alt-3" },
  { action: "bulletList", label: "无序列表", group: "段落结构", description: "切换无序列表", default_keys: "Mod-Shift-8" },
  { action: "orderedList", label: "有序列表", group: "段落结构", description: "切换有序列表", default_keys: "Mod-Shift-7" },
  { action: "blockquote", label: "引用", group: "段落结构", description: "切换引用块", default_keys: "Mod-Shift-b" },
  { action: "codeBlock", label: "代码块", group: "段落结构", description: "切换代码块", default_keys: "Mod-Alt-c" },
  { action: "horizontalRule", label: "分隔线", group: "段落结构", description: "插入分隔线", default_keys: "Mod-Alt-h" },
  { action: "link", label: "链接", group: "插入与工具", description: "插入或编辑链接", default_keys: "Mod-k" },
  { action: "encryptText", label: "加密文本", group: "插入与工具", description: "加密选中的文本", default_keys: "Mod-Alt-e" },
  { action: "shortcutWords", label: "快捷词", group: "插入与工具", description: "打开或关闭快捷词列表", default_keys: "Mod-Alt-k" },
  { action: "insertGallery", label: "插入图集", group: "插入与工具", description: "选择多张本地图片插入图集", default_keys: "Mod-Shift-g" },
  { action: "insertAttachment", label: "插入附件", group: "插入与工具", description: "选择本地文件作为附件插入", default_keys: "Mod-Shift-a" },
  { action: "undo", label: "撤销", group: "历史", description: "撤销上一步操作", default_keys: "Mod-z" },
  { action: "redo", label: "重做", group: "历史", description: "重做已撤销的操作", default_keys: "Mod-Shift-z" },
];

// 默认快捷键表（后端不可用时前端兜底）
export const DEFAULT_KEYBINDINGS: Keybinding[] = KEYBINDING_ACTION_META.map((item) => ({
  action: item.action,
  keys: item.default_keys,
}));

// 内置受管动作的默认键位集合（小写形式）
export const MANAGED_DEFAULT_KEYS: Set<string> = new Set(
  DEFAULT_KEYBINDINGS.map((item) => item.keys.toLowerCase()),
);

// 动作名称映射
export const KEYBINDING_ACTION_MAP: Map<string, KeybindingActionMeta> = new Map(
  KEYBINDING_ACTION_META.map((item) => [item.action, item]),
);

// 命名按键的展示形式
const KEY_DISPLAY_NAMES: Record<string, string> = {
  enter: "Enter",
  tab: "Tab",
  space: "Space",
  backspace: "Backspace",
  delete: "Delete",
  escape: "Esc",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  insert: "Insert",
  comma: ",",
  period: ".",
  slash: "/",
  minus: "-",
  equal: "=",
  bracketleft: "[",
  bracketright: "]",
  backquote: "`",
  quote: "'",
  semicolon: ";",
  backslash: "\\",
};

// 将规范键位格式化为便于阅读的组合键文本
export function format_keybinding(keys: string): string {
  const trimmed = keys.trim();
  if (!trimmed)
    return "未设置";
  const parts = trimmed.split("-");
  return parts
    .map((part) => {
      if (part === "Mod")
        return "Ctrl";
      if (part === "Meta")
        return "Win";
      if (part === "Alt")
        return "Alt";
      if (part === "Shift")
        return "Shift";
      const lower = part.toLowerCase();
      if (KEY_DISPLAY_NAMES[lower])
        return KEY_DISPLAY_NAMES[lower];
      if (/^f([1-9]|1[0-2])$/.test(lower))
        return lower.toUpperCase();
      if (part.length === 1)
        return part.toUpperCase();
      return part;
    })
    .join("+");
}

// 将键盘事件转换为规范键位串（与后端 normalize_keys 输出一致）
export function event_to_keybinding(
  event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
): string | null {
  const key = event.key;
  // 忽略单独按下的修饰键
  if (["Control", "Meta", "Alt", "Shift", "OS", "AltGraph"].includes(key))
    return null;
  if (/^(Control|Meta|Alt|Shift)/.test(event.code))
    return null;
  const main_key = resolve_main_key(event.key, event.code);
  if (!main_key)
    return null;
  const parts: string[] = [];
  if (event.ctrlKey)
    parts.push("Mod");
  if (event.metaKey)
    parts.push("Meta");
  if (event.altKey)
    parts.push("Alt");
  if (event.shiftKey)
    parts.push("Shift");
  parts.push(main_key);
  return parts.join("-");
}

// 解析事件主键名称（优先物理键码以兼容 Shift 组合产生的符号）
function resolve_main_key(key: string, code: string): string | null {
  const letter_match = /^Key([A-Z])$/.exec(code);
  if (letter_match)
    return letter_match[1].toLowerCase();
  const digit_match = /^Digit([0-9])$/.exec(code);
  if (digit_match)
    return digit_match[1];
  const f_match = /^(F([1-9]|1[0-2]))$/.exec(code);
  if (f_match)
    return f_match[1].toLowerCase();
  const lower = key.toLowerCase();
  if (lower === " " || lower === "spacebar")
    return "space";
  const named_map: Record<string, string> = {
    enter: "enter",
    tab: "tab",
    backspace: "backspace",
    delete: "delete",
    escape: "escape",
    arrowup: "arrowup",
    arrowdown: "arrowdown",
    arrowleft: "arrowleft",
    arrowright: "arrowright",
    home: "home",
    end: "end",
    pageup: "pageup",
    pagedown: "pagedown",
    insert: "insert",
    ",": "comma",
    ".": "period",
    "/": "slash",
    "-": "minus",
    "=": "equal",
    "[": "bracketleft",
    "]": "bracketright",
    "`": "backquote",
    "'": "quote",
    ";": "semicolon",
    "\\": "backslash",
  };
  if (named_map[lower])
    return named_map[lower];
  if (/^f([1-9]|1[0-2])$/.test(lower))
    return lower;
  if (key.length === 1 && /^[\x21-\x7e]$/.test(key))
    return lower;
  return null;
}

// 由快捷键列表构造「小写键位 → 动作」映射
export function build_keybinding_map(bindings: Keybinding[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const item of bindings) {
    if (item.action && item.keys)
      map.set(item.keys.toLowerCase(), item.action);
  }
  return map;
}
