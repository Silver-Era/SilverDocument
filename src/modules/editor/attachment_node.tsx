import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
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

// 附件拖拽缩放会话状态
interface ResizeSession {
  pointer_id: number;
  start_x: number;
  start_scale: number;
  base_width: number;
  latest_scale: number;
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

// 附件节点视图：行内流式排列、拖拽移动、拉拽缩放与实时占用尺寸显示
function AttachmentView({ node, deleteNode, updateAttributes, selected }: NodeViewProps) {
  const attrs = node.attrs as AttachmentAttrs;
  const mime = attrs.mime || "application/octet-stream";
  const display_name = attrs.name || "未命名附件";
  const ext_label = (attrs.ext || "").toUpperCase();
  const asset_url = build_asset_url(attrs.hash);
  // 记录图片/视频原始宽度，用于动态计算附件占用空间
  const [natural_width, set_natural_width] = useState(0);
  const image_ref = useRef<HTMLImageElement | null>(null);
  const video_ref = useRef<HTMLVideoElement | null>(null);
  const card_ref = useRef<HTMLSpanElement | null>(null);
  // 拉拽缩放过程中的临时比例（松手后才写入节点属性）
  const [preview_scale, set_preview_scale] = useState<number | null>(null);
  const [resizing, set_resizing] = useState(false);
  // 缩放时实时显示占用尺寸（宽 × 高）
  const [occupied_size, set_occupied_size] = useState<{ width: number; height: number } | null>(null);
  const [show_size_badge, set_show_size_badge] = useState(false);
  const resize_session_ref = useRef<ResizeSession | null>(null);
  const hide_badge_timer_ref = useRef<number | null>(null);

  // 判断附件类别
  const is_audio = mime.startsWith("audio/");
  const is_video = mime.startsWith("video/");
  const is_image = mime.startsWith("image/");
  const media_kind = is_image ? "image" : is_video ? "video" : is_audio ? "audio" : "file";
  const base_width = compute_base_width(media_kind, natural_width);
  // 最大缩放受缩放上限与最大显示宽度共同约束
  const max_scale = Math.min(MAX_SCALE, MAX_SCALED_WIDTH / Math.max(1, base_width));
  const committed_scale = Math.min(max_scale, clamp_scale(Number(attrs.scale) || 1));
  const effective_scale = preview_scale ?? committed_scale;
  const display_width = Math.max(72, Math.min(base_width * effective_scale, MAX_SCALED_WIDTH));
  const display_percent = Math.round(effective_scale * 100);
  const size_text = occupied_size
    ? `${occupied_size.width} × ${occupied_size.height} px`
    : `${Math.round(display_width)} px`;

  // 读取已缓存媒体的原始尺寸（避免加载动画造成的宽度跳变）
  useEffect(() => {
    const image = image_ref.current;
    if (is_image && image && image.complete && image.naturalWidth > 0)
      set_natural_width(image.naturalWidth);
    const video = video_ref.current;
    if (is_video && video && video.videoWidth > 0)
      set_natural_width(video.videoWidth);
  }, [is_image, is_video, asset_url]);

  // 测量附件实际占用尺寸
  const measure_occupied = useCallback(() => {
    const card = card_ref.current;
    if (!card)
      return;
    const rect = card.getBoundingClientRect();
    const width = Math.max(0, Math.round(rect.width));
    const height = Math.max(0, Math.round(rect.height));
    set_occupied_size((previous) =>
      previous && previous.width === width && previous.height === height
        ? previous
        : { width, height },
    );
  }, []);

  // 监听附件尺寸变化（拖拽、按钮缩放、图片加载等）
  useEffect(() => {
    measure_occupied();
    const card = card_ref.current;
    if (!card || typeof ResizeObserver === "undefined")
      return;
    const observer = new ResizeObserver(() => measure_occupied());
    observer.observe(card);
    return () => observer.disconnect();
  }, [measure_occupied]);

  // 缩放导致显示宽度变化时同步重新测量
  useEffect(() => {
    measure_occupied();
  }, [display_width, natural_width, measure_occupied]);

  // 卸载时清理尺寸徽标计时器
  useEffect(() => {
    return () => {
      if (hide_badge_timer_ref.current !== null)
        window.clearTimeout(hide_badge_timer_ref.current);
    };
  }, []);

  // 短暂显示实时占用尺寸徽标
  function flash_size_badge() {
    set_show_size_badge(true);
    if (hide_badge_timer_ref.current !== null)
      window.clearTimeout(hide_badge_timer_ref.current);
    hide_badge_timer_ref.current = window.setTimeout(() => {
      set_show_size_badge(false);
      hide_badge_timer_ref.current = null;
    }, 1000);
  }

  // 调整缩放并持久化到节点属性
  function adjust_scale(delta: number) {
    const next = Math.min(max_scale, Math.max(MIN_SCALE, Math.round((committed_scale + delta) * 100) / 100));
    updateAttributes({ scale: next });
    flash_size_badge();
  }

  // 重置缩放比例
  function reset_scale() {
    updateAttributes({ scale: 1 });
    flash_size_badge();
  }

  // 开始拉拽缩放
  function handle_resize_pointer_down(event: ReactPointerEvent<HTMLSpanElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (resize_session_ref.current)
      return;
    const handle = event.currentTarget;
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // 指针捕获不可用时依赖元素上的冒泡事件
    }
    resize_session_ref.current = {
      pointer_id: event.pointerId,
      start_x: event.clientX,
      start_scale: committed_scale,
      base_width,
      latest_scale: committed_scale,
    };
    set_preview_scale(committed_scale);
    set_resizing(true);
    set_show_size_badge(true);
    if (hide_badge_timer_ref.current !== null) {
      window.clearTimeout(hide_badge_timer_ref.current);
      hide_badge_timer_ref.current = null;
    }
  }

  // 拉拽缩放中实时计算比例与占用尺寸
  function handle_resize_pointer_move(event: ReactPointerEvent<HTMLSpanElement>) {
    const session = resize_session_ref.current;
    if (!session || session.pointer_id !== event.pointerId)
      return;
    event.preventDefault();
    const delta = event.clientX - session.start_x;
    const raw_scale = session.start_scale + delta / Math.max(1, session.base_width);
    const next = Math.min(max_scale, Math.max(MIN_SCALE, Math.round(raw_scale * 100) / 100));
    session.latest_scale = next;
    set_preview_scale(next);
  }

  // 结束拉拽缩放并一次性提交缩放结果
  function finish_resize(event: ReactPointerEvent<HTMLSpanElement>) {
    const session = resize_session_ref.current;
    if (!session || session.pointer_id !== event.pointerId)
      return;
    resize_session_ref.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // 忽略已释放的指针捕获
    }
    const final_scale = session.latest_scale;
    set_preview_scale(null);
    set_resizing(false);
    if (Math.abs(final_scale - committed_scale) > 0.001)
      updateAttributes({ scale: final_scale });
    flash_size_badge();
  }

  return (
    <NodeViewWrapper
      as="span"
      className={`attachment-node${selected ? " attachment-node-selected" : ""}${resizing ? " attachment-node-resizing" : ""}`}
      contentEditable={false}
      data-attachment="true"
      data-scale={effective_scale}
      data-resizing={resizing ? "true" : "false"}
      style={{ width: `${display_width}px` }}
    >
      <span className="attachment-card" ref={card_ref}>
        <span className="attachment-header">
          <span className="attachment-drag-handle" data-drag-handle="true" title="按住拖拽移动附件">
            ⋮⋮
          </span>
          <span className="attachment-badge">{ext_label || "FILE"}</span>
          {!is_image && (
            <span className="attachment-name" title={display_name}>{display_name}</span>
          )}
          <span className="attachment-scale-controls">
            <button
              type="button"
              className="attachment-tool"
              title="缩小附件"
              disabled={effective_scale <= MIN_SCALE + 1e-6}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => adjust_scale(-SCALE_STEP)}
            >
              −
            </button>
            <span
              className="attachment-scale-value"
              title={`当前占用尺寸：${size_text} · 缩放 ${display_percent}%`}
            >
              {display_percent}%
            </span>
            <button
              type="button"
              className="attachment-tool"
              title="放大附件"
              disabled={effective_scale >= max_scale - 1e-6}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => adjust_scale(SCALE_STEP)}
            >
              ＋
            </button>
            {Math.abs(effective_scale - 1) > 0.01 && (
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
        <span
          className="attachment-size-badge"
          role="status"
          style={{ display: show_size_badge || resizing ? "block" : "none" }}
        >
          {size_text} · {display_percent}%
        </span>
        <span
          className="attachment-resize-handle"
          role="slider"
          aria-label="拖拽缩放附件"
          aria-valuemin={Math.round(MIN_SCALE * 100)}
          aria-valuemax={Math.round(max_scale * 100)}
          aria-valuenow={display_percent}
          title="按住右下角手柄拖拽缩放附件"
          onPointerDown={handle_resize_pointer_down}
          onPointerMove={handle_resize_pointer_move}
          onPointerUp={finish_resize}
          onPointerCancel={finish_resize}
          onMouseDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        />
      </span>
    </NodeViewWrapper>
  );
}

// TipTap 自定义附件节点（行内原子节点，可拖拽移动并拉拽缩放）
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
