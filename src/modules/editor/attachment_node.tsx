import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { convertFileSrc } from "@tauri-apps/api/core";
import "./attachment_node.css";

// 附件节点属性
interface AttachmentAttrs {
  hash: string;
  name: string;
  mime: string;
  size: number;
  ext: string;
}

// 格式化文件大小
function format_size(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0)
    return "未知大小";
  if (bytes < 1024)
    return `${bytes} B`;
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// 生成附件自定义协议地址
function build_asset_url(hash: string): string {
  // 浏览器预览环境无 Tauri 内部 API 时返回空串
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window))
    return "";
  return convertFileSrc(hash, "silverasset");
}

// 附件节点视图：根据 MIME 渲染音频、视频、图片或文件卡片
function AttachmentView({ node, deleteNode }: NodeViewProps) {
  const attrs = node.attrs as AttachmentAttrs;
  const mime = attrs.mime || "application/octet-stream";
  const display_name = attrs.name || "未命名附件";
  const ext_label = (attrs.ext || "").toUpperCase();
  const asset_url = build_asset_url(attrs.hash);

  // 判断附件类别
  const is_audio = mime.startsWith("audio/");
  const is_video = mime.startsWith("video/");
  const is_image = mime.startsWith("image/");

  return (
    <NodeViewWrapper className="attachment-node" data-attachment="true" contentEditable={false}>
      <div className="attachment-header">
        <span className="attachment-badge">{ext_label || "FILE"}</span>
        <span className="attachment-name" title={display_name}>{display_name}</span>
        <span className="attachment-meta">{format_size(attrs.size)} · {mime}</span>
        <button
          type="button"
          className="attachment-delete"
          title="移除附件引用"
          onClick={() => deleteNode()}
        >
          移除
        </button>
      </div>
      {is_audio && asset_url && (
        <audio className="attachment-audio" controls src={asset_url} preload="metadata" />
      )}
      {is_video && asset_url && (
        <video className="attachment-video" controls src={asset_url} preload="metadata" />
      )}
      {is_image && asset_url && (
        <img className="attachment-image" src={asset_url} alt={display_name} />
      )}
      <div className="attachment-footer">
        <span className="attachment-hash" title={attrs.hash}>
          SHA/BLAKE3：{attrs.hash.slice(0, 16)}…
        </span>
      </div>
    </NodeViewWrapper>
  );
}

// TipTap 自定义附件节点
export const Attachment = Node.create({
  name: "attachment",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      hash: { default: "" },
      name: { default: "未命名附件" },
      mime: { default: "application/octet-stream" },
      size: { default: 0 },
      ext: { default: "" },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-attachment]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-attachment": "true" })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(AttachmentView);
  },
});
