import type { ShortcutWord } from "../ipc/types";

// 在光标前文本中查找匹配的快捷词触发词（优先最长触发词）
export function find_shortcut_match(
  text_before_cursor: string,
  words: ShortcutWord[],
): ShortcutWord | null {
  if (!text_before_cursor)
    return null;
  let matched: ShortcutWord | null = null;
  for (const word of words) {
    if (!word.trigger)
      continue;
    // 触发词需位于文本末尾
    if (!text_before_cursor.endsWith(word.trigger))
      continue;
    if (!matched || word.trigger.length > matched.trigger.length)
      matched = word;
  }
  return matched;
}

// 将多行快捷词内容拆分为行数组（保留空行，去除末尾换行）
export function split_shortcut_lines(content: string): string[] {
  const normalized = content.replace(/\r\n?/g, "\n");
  const without_trailing = normalized.endsWith("\n") ? normalized.slice(0, -1) : normalized;
  return without_trailing.split("\n");
}

// 计算替换后光标应偏移的字符数（换行按硬换行计 1 个位置）
export function shortcut_inserted_length(lines: string[]): number {
  return lines.reduce((sum, line, index) => sum + line.length + (index > 0 ? 1 : 0), 0);
}
