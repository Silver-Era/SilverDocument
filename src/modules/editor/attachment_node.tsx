import { useEffect, useRef, useState } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { build_asset_url } from "../../shared/utils/asset";
import { format_size } from "../../shared/utils/format";
import "./attachment_node.css";

// 附件节点属性
interface AttachmentAttrs {
  hash: string;
  name: string;
  mime: string;
  size: number;
  ext: string;
  scale: number;
}

// 附件缩放下限、上限与步进
const MIN_SCALE = 0.4;
const MAX_SCALE = 2.4;
const SCALE_STEP = 0.15;
// 附件基础宽度上限
const MAX_IMAGE_WIDTH = 520;
const MAX_VIDEO_WIDTH = 480;
const MAX_SCALED_WIDTH = 760;

// 收敛附件缩放比例
function clamp_scale(value: number): number {
  if (!Number.isFinite(value))
    return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(value * 100) / 100));
}

// 根据附件类型与原始尺寸计算基础占用宽度
function compute_base_width(media_kind: string, natural_width: number): number {
  if (media_kind === "image") {
    if (natural_width > 0)
      return Math.min(MAX_IMAGE_WIDTH, Math.max(48, natural_width));
    return 220;
  }
  if (media_kind === "video") {
    if (natural_width > 0)
      return Math.min(MAX_VIDEO_WIDTH, Math.max(160, natural_width));
    return 320;
  }
  if (media_kind === "audio")
    return 300;
  return 240;
}

// 附件节点视图：行内流式排列，按实际尺寸动态占位并支持应用内缩放
function AttachmentView({ node, deleteNode, updateAttributes, selected }: NodeViewProps) {
  const attrs = node.attrs as AttachmentAttrs;
  const mime = attrs.mime || "application/octet-stream";
  const display_name = attrs.name || "未命名附件";
  const ext_label = (attrs.ext || "").toUpperCase();
  const asset_url = build_asset_url(attrs.hash);
  const scale = clamp_scale(Number(attrs.scale) || 1);
  // 记录图片/视频原始宽度，用于动态计算附件占用空间
  const [natural_width, set_natural_width] = useState(0);
  const image_ref = useRef<HTMLImageElement | null>(null);
  const video_ref = useRef<HTMLVideoElement | null>(null);

  // 判断附件类别
  const is_audio = mime.startsWith("audio/");
  const is_video = mime.startsWith("video/");
  const is_image = mime.startsWith("image/");
  const media_kind = is_image ? "image" : is_video ? "video" : is_audio ? "audio" : "file";
  const base_width = compute_base_width(media_kind, natural_width);
  const display_width = Math.max(72, Math.min(base_width * scale, MAX_SCALED_WIDTH));

  // 读取已缓存媒体的原始尺寸（避免加载动画造成的宽度跳变）
  useEffect(() => {
    const image = image_ref.current;
    if (is_image && image && image.complete && image.naturalWidth > 0)
      set_natural_width(image.naturalWidth);
    const video = video_ref.current;
    if (is_video && video && video.videoWidth > 0)
      set_natural_width(video.videoWidth);
  }, [is_image, is_video, asset_url]);

  // 调整缩放并持久化到节点属性
  function adjust_scale(delta: number) {
    updateAttributes({ scale: clamp_scale(scale + delta) });
  }

  // 重置缩放比例
  function reset_scale() {
    updateAttributes({ scale: 1 });
  }

  return (
    <NodeViewWrapper
      as="span"
      className={`attachment-node${selected ? " attachment-node-selected" : ""}`}
      contentEditable={false}
      data-attachment="true"
      data-scale={scale}
      style={{ width: `${display_width}px` }}
    >
      <span className="attachment-card">
        <span className="attachment-header">
          <span className="attachment-badge">{ext_label || "FILE"}</span>
          {!is_image && (
            <span className="attachment-name" title={display_name}>{display_name}</span>
          )}
          <span className="attachment-scale-controls">
            <button
              type="button"
              className="attachment-tool"
              title="缩小附件"
              disabled={scale <= MIN_SCALE + 1e-6}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => adjust_scale(-SCALE_STEP)}
            >
              −
            </button>
            <span className="attachment-scale-value" title="当前缩放比例">
              {Math.round(scale * 100)}%
            </span>
            <button
              type="button"
              className="attachment-tool"
              title="放大附件"
              disabled={scale >= MAX_SCALE - 1e-6}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => adjust_scale(SCALE_STEP)}
            >
              ＋
            </button>
            {Math.abs(scale - 1) > 0.01 && (
              <button
                type="button"
                className="attachment-tool"
                title="恢复原始尺寸"
                onMouseDown={(event) => event.preventDefault()}
                onClick={reset_scale}
              >
                1:1
              </button>
            )}
          </span>
          <button
            type="button"
            className="attachment-delete"
            title="移除附件引用"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => deleteNode()}
          >
            移除
          </button>
        </span>
        {is_audio && asset_url && (
          <audio className="attachment-audio" controls src={asset_url} preload="metadata" />
        )}
        {is_video && asset_url && (
          <video
            ref={video_ref}
            className="attachment-video"
            controls
            src={asset_url}
            preload="metadata"
            onLoadedMetadata={(event) =>
              set_natural_width(event.currentTarget.videoWidth)
            }
          />
        )}
        {is_image && asset_url && (
          <img
            ref={image_ref}
            className="attachment-image"
            src={asset_url}
            alt={display_name}
            draggable={false}
            onLoad={(event) => set_natural_width(event.currentTarget.naturalWidth)}
          />
        )}
        {!asset_url && <span className="attachment-missing">附件地址不可用</span>}
        {is_image && (
          <span className="attachment-caption" title={`${display_name} · ${format_size(attrs.size)} · ${mime}`}>
            <span className="attachment-caption-name">{display_name}</span>
            <span className="attachment-caption-meta">{format_size(attrs.size)}</span>
          </span>
        )}
        {!is_image && !is_video && !is_audio && (
          <span className="attachment-meta">
            {format_size(attrs.size)} · {mime}
          </span>
        )}
      </span>
    </NodeViewWrapper>
  );
}

// TipTap 自定义附件节点（行内原子节点，可缩放并随文本流式排列）
export const Attachment = Node.create({
  name: "attachment",
  inline: true,
  group: "inline",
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
      scale: { default: 1 },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-attachment]" }, { tag: "div[data-attachment]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, { "data-attachment": "true" }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(AttachmentView);
  },
});
