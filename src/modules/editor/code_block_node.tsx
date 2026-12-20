import CodeBlock from "@tiptap/extension-code-block";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import "./code_block_node.css";

// 代码块节点视图：头部拖拽手柄、折叠开关与语言/行数信息
function CodeBlockView({ node, updateAttributes, deleteNode }: NodeViewProps) {
  const collapsed = Boolean(node.attrs.collapsed);
  const language = typeof node.attrs.language === "string" ? node.attrs.language : "";
  const text = node.textContent ?? "";
  const line_count = text.length === 0 ? 0 : text.split("\n").length;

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
        <span className="code-block-title">{language ? language.toUpperCase() : "代码"}</span>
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

// 可折叠、可拖拽移动的代码块节点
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
});
