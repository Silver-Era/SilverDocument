import { Mark, mergeAttributes, type Editor } from "@tiptap/core";

// 文字样式补丁（未传字段保持当前值，传 null 表示清除）
export interface TextStylePatch {
  fontSize?: string | null;
  color?: string | null;
}

// 规范化后的文字样式属性
export interface TextStyleAttrs {
  fontSize: string | null;
  color: string | null;
}

// 读取内联样式字符串中的指定 CSS 属性原始值
export function read_style_property(style: string, property: string): string | null {
  const pattern = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "i");
  const matched = style.match(pattern);
  return matched ? matched[1].trim() : null;
}

// 合并当前文字样式属性与补丁，保留未修改的属性
export function merge_text_style_attrs(
  current: Record<string, unknown>,
  patch: TextStylePatch,
): TextStyleAttrs {
  const current_font_size = typeof current.fontSize === "string" && current.fontSize
    ? current.fontSize
    : null;
  const current_color = typeof current.color === "string" && current.color
    ? current.color
    : null;
  return {
    fontSize: patch.fontSize !== undefined ? patch.fontSize : current_font_size,
    color: patch.color !== undefined ? patch.color : current_color,
  };
}

// 文字样式标记：同一标记承载字号与文字颜色，避免两类属性互相覆盖
export const TextStyle = Mark.create({
  name: "textStyle",
  inclusive: true,
  addAttributes() {
    return {
      fontSize: {
        default: null,
        parseHTML: (element) => read_style_property(element.getAttribute("style") || "", "font-size"),
        renderHTML: (attributes) => {
          if (!attributes.fontSize)
            return {};
          return { style: `font-size: ${attributes.fontSize}` };
        },
      },
      color: {
        default: null,
        parseHTML: (element) => read_style_property(element.getAttribute("style") || "", "color"),
        renderHTML: (attributes) => {
          if (!attributes.color)
            return {};
          return { style: `color: ${attributes.color}` };
        },
      },
    };
  },
  parseHTML() {
    return [
      {
        tag: "span[style]",
        getAttrs: (element) => {
          const style = (element as HTMLElement).getAttribute("style") || "";
          if (!/(?:^|;)\s*(font-size|color)\s*:/i.test(style))
            return false;
          return {};
        },
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes), 0];
  },
});

// 应用字号或文字颜色补丁：选区逐文本节点合并属性，折叠光标写入后续输入样式
export function apply_text_style(editor: Editor, patch: TextStylePatch): void {
  const { state, view } = editor;
  const mark_type = state.schema.marks.textStyle;
  if (!mark_type)
    return;
  const tr = state.tr;
  const { selection } = state;
  if (selection.empty) {
    const cursor = (selection as unknown as { $cursor?: unknown }).$cursor;
    if (!cursor)
      return;
    const current_marks = state.storedMarks ?? selection.$from.marks();
    const existing = mark_type.isInSet(current_marks);
    const next = merge_text_style_attrs(existing?.attrs ?? {}, patch);
    if (!next.fontSize && !next.color) {
      if (existing)
        tr.removeStoredMark(mark_type);
    } else {
      tr.addStoredMark(mark_type.create(next));
    }
    view.dispatch(tr);
    view.focus();
    return;
  }
  state.doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    if (!node.isText)
      return;
    const from = Math.max(pos, selection.from);
    const to = Math.min(pos + node.nodeSize, selection.to);
    if (from >= to)
      return;
    const existing = mark_type.isInSet(node.marks);
    const next = merge_text_style_attrs(existing?.attrs ?? {}, patch);
    tr.removeMark(from, to, mark_type);
    if (next.fontSize || next.color)
      tr.addMark(from, to, mark_type.create(next));
  });
  view.dispatch(tr);
  view.focus();
}
