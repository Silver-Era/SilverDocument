import type { ContentStats } from "../ipc/types";

// 判断字符是否为 CJK 字符（中日韩文字逐个计词）
function is_cjk_char(code: number): boolean {
  return (
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0x3040 && code <= 0x30ff) ||
    (code >= 0xac00 && code <= 0xd7af)
  );
}

// 统计一段文本的字数与字符数（与后端 stats_service::count_text 保持一致）
export function count_text(text: string): ContentStats {
  let word_count = 0;
  let char_count = 0;
  let in_word = false;
  for (const ch of text) {
    if (/\s/u.test(ch)) {
      in_word = false;
      continue;
    }
    char_count += 1;
    const code = ch.codePointAt(0) ?? 0;
    if (is_cjk_char(code)) {
      word_count += 1;
      in_word = false;
    } else if (/[\p{L}\p{N}]/u.test(ch)) {
      if (!in_word) {
        word_count += 1;
        in_word = true;
      }
    } else {
      in_word = false;
    }
  }
  return { word_count, char_count };
}

// 递归收集 ProseMirror 文本节点
function collect_text_nodes(value: unknown, out: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value)
      collect_text_nodes(item, out);
    return;
  }
  if (!value || typeof value !== "object")
    return;
  const record = value as Record<string, unknown>;
  if (record.type === "text" && typeof record.text === "string") {
    out.push(record.text);
    out.push("\n");
  }
  for (const child of Object.values(record))
    collect_text_nodes(child, out);
}

// 统计 ProseMirror 文档正文字数与字符数
export function count_content(content: unknown): ContentStats {
  const parts: string[] = [];
  collect_text_nodes(content, parts);
  return count_text(parts.join(""));
}

// 格式化整数数量（千分位）
export function format_count(value: number): string {
  if (!Number.isFinite(value))
    return "0";
  return Math.trunc(value).toLocaleString("zh-CN");
}

// 将统计结果格式化为简洁摘要
export function format_content_stats(stats: ContentStats): string {
  return `${format_count(stats.word_count)} 字 · ${format_count(stats.char_count)} 字符`;
}
