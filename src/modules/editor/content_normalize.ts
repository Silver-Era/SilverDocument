import type { ProseMirrorDoc } from "../../shared/ipc/types";

// 宽松的 JSON 节点结构
type JsonRecord = Record<string, unknown>;

// 判断是否为历史块级附件节点
function is_attachment_node(value: unknown): value is JsonRecord {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return false;
  return (value as JsonRecord).type === "attachment";
}

// 递归规范化节点：把历史块级附件包裹进段落，使其符合行内附件结构
function normalize_node(node: JsonRecord): JsonRecord {
  const content = node.content;
  if (!Array.isArray(content))
    return node;
  // 段落与标题的内容本身就是行内上下文，无需包裹附件
  if (node.type === "paragraph" || node.type === "heading")
    return { ...node, content };
  const rebuilt: unknown[] = [];
  let pending_attachments: JsonRecord[] = [];
  // 连续块级附件合并进同一个段落
  const flush_attachments = () => {
    if (pending_attachments.length === 0)
      return;
    rebuilt.push({ type: "paragraph", content: pending_attachments });
    pending_attachments = [];
  };
  for (const child of content) {
    if (is_attachment_node(child)) {
      pending_attachments.push(child);
      continue;
    }
    flush_attachments();
    if (child && typeof child === "object" && !Array.isArray(child))
      rebuilt.push(normalize_node(child as JsonRecord));
    else
      rebuilt.push(child);
  }
  flush_attachments();
  return { ...node, content: rebuilt };
}

// 规范化编辑器文档内容（兼容历史块级附件）
export function normalize_editor_content(content: ProseMirrorDoc): ProseMirrorDoc {
  if (!content || typeof content !== "object" || content.type !== "doc")
    return content;
  return normalize_node(content as unknown as JsonRecord) as unknown as ProseMirrorDoc;
}
