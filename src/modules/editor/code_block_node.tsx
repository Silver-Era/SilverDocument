import { useMemo } from "react";
import CodeBlock from "@tiptap/extension-code-block";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import {
  detect_language,
  highlight_spans,
  language_display_name,
  list_supported_languages,
  normalize_language_id,
} from "../../shared/utils/code_highlight";
import "./code_block_node.css";

// 代码块语法高亮插件键
const CODE_BLOCK_HIGHLIGHT_KEY = new PluginKey("codeBlockSyntaxHighlight");

// 依据文档中的代码块生成语法高亮装饰
function build_code_block_decorations(state: EditorState): DecorationSet {
  const decorations: Decoration[] = [];
  state.doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock")
      return;
    const code = node.textContent;
    if (!code)
      return;
    const language_attr = typeof node.attrs.language === "string" ? node.attrs.language : null;
    const spans = highlight_spans(code, language_attr);
    if (spans.length === 0)
      return;
    const content_from = pos + 1;
    for (const span of spans) {
      const from = content_from + Math.max(0, span.from);
      const to = content_from + Math.min(code.length, span.to);
      if (to > from)
        decorations.push(Decoration.inline(from, to, { class: span.classes }));
    }
  });
  return DecorationSet.create(state.doc, decorations);
}

// 代码块节点视图：头部拖拽手柄、折叠开关、语言选择/自动检测与行数信息
function CodeBlockView({ node, updateAttributes, deleteNode }: NodeViewProps) {
  const collapsed = Boolean(node.attrs.collapsed);
  const language_attr = typeof node.attrs.language === "string" ? node.attrs.language : "";
  const text = node.textContent ?? "";
  const line_count = text.length === 0 ? 0 : text.split("\n").length;
  // 当前显式语言（规范 ID）与自动检测语言（用于「自动检测」选项提示）
  const selected_language = normalize_language_id(language_attr);
  const auto_language = detect_language(text);
  const auto_label = auto_language ? language_display_name(auto_language) : "";
  const language_options = useMemo(() => list_supported_languages(), []);
  const unknown_language = selected_language.length > 0 &&
    !language_options.some((item) => item.id === selected_language);

  return (
    <NodeViewWrapper
      className={`code-block-node${collapsed ? " code-block-node-collapsed" : ""}`}
      data-collapsed={collapsed ? "true" : "false"}
    >
      <div className="code-block-header" contentEditable={false}>
        <span className="code-block-drag-handle" data-drag-handle="true" title="按住拖拽移动代码块">
          ⋮⋮
        </span>
        <button
          type="button"
          className="code-block-toggle"
          title={collapsed ? "展开代码块" : "折叠代码块"}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => updateAttributes({ collapsed: !collapsed })}
        >
          {collapsed ? "展开" : "折叠"}
        </button>
        <select
          className="code-block-language"
          title="选择代码语言；默认自动检测并高亮"
          value={selected_language}
          onMouseDown={(event) => event.stopPropagation()}
          onChange={(event) =>
            updateAttributes({ language: event.target.value || null })
          }
        >
          <option value="">
            {auto_label ? `自动检测（${auto_label}）` : "自动检测"}
          </option>
          {unknown_language && (
            <option value={selected_language}>{language_attr.toUpperCase()}</option>
          )}
          {language_options.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
        <span className="code-block-meta">
          {collapsed ? `已折叠 · ${line_count} 行` : `${line_count} 行`}
        </span>
        <button
          type="button"
          className="code-block-delete"
          title="删除代码块"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => deleteNode()}
        >
          删除
        </button>
      </div>
      <div className="code-block-body" style={{ display: collapsed ? "none" : undefined }}>
        <pre className="code-block-pre">
          <NodeViewContent<"code"> as="code" className="code-block-content" />
        </pre>
      </div>
    </NodeViewWrapper>
  );
}

// 可折叠、可拖拽移动、支持语言检测与语法高亮的代码块节点
export const CollapsibleCodeBlock = CodeBlock.extend({
  name: "codeBlock",
  draggable: true,

  addAttributes() {
    return {
      ...(this.parent?.() ?? {}),
      collapsed: {
        default: false,
        parseHTML: (element) => element.getAttribute("data-collapsed") === "true",
        renderHTML: (attributes) =>
          attributes.collapsed ? { "data-collapsed": "true" } : {},
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView);
  },

  addProseMirrorPlugins() {
    const parent_plugins = this.parent?.() ?? [];
    return [
      ...parent_plugins,
      new Plugin({
        key: CODE_BLOCK_HIGHLIGHT_KEY,
        props: {
          decorations(state) {
            return build_code_block_decorations(state);
          },
        },
      }),
    ];
  },
});
