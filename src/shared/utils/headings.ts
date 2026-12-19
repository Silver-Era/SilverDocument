import type { ProseMirrorDoc } from "../ipc/types";

// 文档标题锚点
export interface DocumentHeading {
  level: number;
  text: string;
  // 在文档块序列中的顺序索引
  index: number;
}

// 递归提取节点内纯文本
function collect_text(node: unknown): string {
  if (!node || typeof node !== "object")
    return "";
  const record = node as Record<string, unknown>;
  if (typeof record.text === "string")
    return record.text;
  const children = record.content;
  if (Array.isArray(children))
    return children.map((child) => collect_text(child)).join("");
  return "";
}

// 提取文档内全部标题，用于文件链标题锚点选择
export function extract_headings(content: ProseMirrorDoc): DocumentHeading[] {
  const blocks = Array.isArray(content.content) ? content.content : [];
  const headings: DocumentHeading[] = [];
  blocks.forEach((block, index) => {
    if (!block || typeof block !== "object")
      return;
    const record = block as Record<string, unknown>;
    if (record.type !== "heading")
      return;
    const text = collect_text(block).trim();
    if (!text)
      return;
    const attrs = record.attrs as Record<string, unknown> | undefined;
    const level = typeof attrs?.level === "number" ? attrs.level : 1;
    headings.push({ level, text, index });
  });
  return headings;
}
