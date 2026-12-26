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
import {
  ATTACHMENT_IMAGE_LAYOUTS,
  compute_image_placement,
  normalize_image_layout,
  normalize_image_offset,
} from "./attachment_layout";
import "./attachment_node.css";

// 附件节点属性
interface AttachmentAttrs {
  hash: string;
  name: string;
  mime: string;
  size: number;
  ext: string;
  scale: number;
  layout?: string;
  offset_x?: number;
  offset_y?: number;
}

// 附件拖拽缩放会话状态
interface ResizeSession {
  pointer_id: number;
  start_x: number;
  start_scale: number;
  base_width: number;
  latest_scale: number;
}

// 图片位图坐标拖拽会话状态
interface MoveSession {
  pointer_id: number;
  start_x: number;
  start_y: number;
  start_offset_x: number;
  start_offset_y: number;
  latest_x: number;
  latest_y: number;
}

// 附件缩放进阶（1%，细粒度微调）
const SCALE_STEP = 0.01;
// 附件基础宽度上限（仅用于初始显示尺寸，不限制自定义缩放）
const MAX_IMAGE_WIDTH = 520;
const MAX_VIDEO_WIDTH = 480;

// 规范化缩放比例：仅要求为合法正数，不设置上下限
function sanitize_scale(value: number): number {
  if (!Number.isFinite(value) || value <= 0)
    return 1;
  return Math.round(value * 10000) / 10000;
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
  // 位图坐标拖拽中的临时坐标与状态
  const [preview_offset, set_preview_offset] = useState<{ x: number; y: number } | null>(null);
  const [moving, set_moving] = useState(false);
  // 缩放时实时显示占用尺寸（宽 × 高）
  const [occupied_size, set_occupied_size] = useState<{ width: number; height: number } | null>(null);
  const [show_size_badge, set_show_size_badge] = useState(false);
  // 自定义宽度输入框（px）与聚焦状态
  const [width_input, set_width_input] = useState("");
  const [width_input_focused, set_width_input_focused] = useState(false);
  const resize_session_ref = useRef<ResizeSession | null>(null);
  const move_session_ref = useRef<MoveSession | null>(null);
  const hide_badge_timer_ref = useRef<number | null>(null);

  // 判断附件类别
  const is_audio = mime.startsWith("audio/");
  const is_video = mime.startsWith("video/");
  const is_image = mime.startsWith("image/");
  const media_kind = is_image ? "image" : is_video ? "video" : is_audio ? "audio" : "file";
  const base_width = compute_base_width(media_kind, natural_width);
  // 缩放比例无上下限，仅要求为合法正数
  const committed_scale = sanitize_scale(Number(attrs.scale) || 1);
  const effective_scale = preview_scale ?? committed_scale;
  // 显示宽度按比例自由伸缩，不再限制最大宽度与最小宽度
  const display_width = Math.max(1, base_width * effective_scale);
  const display_percent = Math.round(effective_scale * 10000) / 100;
  // 图片位图布局与自由坐标（仅图片附件生效）
  const image_layout = normalize_image_layout(attrs.layout);
  const committed_offset_x = normalize_image_offset(attrs.offset_x);
  const committed_offset_y = normalize_image_offset(attrs.offset_y);
  const active_offset_x = preview_offset ? preview_offset.x : committed_offset_x;
  const active_offset_y = preview_offset ? preview_offset.y : committed_offset_y;
  const placement_style = is_image
    ? compute_image_placement(image_layout, active_offset_x, active_offset_y)
    : undefined;
  const size_text = occupied_size
    ? `${occupied_size.width} × ${occupied_size.height} px`
    : `${Math.round(display_width)} px`;
  const badge_text = moving || preview_offset
    ? `x ${Math.round(active_offset_x)} · y ${Math.round(active_offset_y)} px`
    : `${size_text} · ${display_percent}%`;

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

  // 宽度输入框未聚焦时同步显示当前宽度
  useEffect(() => {
    if (!width_input_focused)
      set_width_input(String(Math.round(display_width)));
  }, [display_width, width_input_focused]);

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

  // 调整缩放并持久化到节点属性（无上下限，步进细粒度）
  function adjust_scale(delta: number) {
    const next = sanitize_scale(committed_scale + delta);
    updateAttributes({ scale: next });
    flash_size_badge();
  }

  // 按自定义宽度（px）精确设置缩放比例
  function apply_custom_width(raw_value: string) {
    const numeric = Number(raw_value);
    // 仅接受合法正数宽度
    if (!Number.isFinite(numeric) || numeric <= 0)
      return;
    const next_scale = sanitize_scale(numeric / Math.max(1, base_width));
    updateAttributes({ scale: next_scale });
    flash_size_badge();
  }

  // 重置缩放比例
  function reset_scale() {
    updateAttributes({ scale: 1 });
    flash_size_badge();
  }

  // 切换图片位图布局
  function apply_image_layout(layout: string) {
    updateAttributes({ layout });
  }

  // 重置图片位图坐标
  function reset_image_offset() {
    updateAttributes({ offset_x: 0, offset_y: 0 });
    flash_size_badge();
  }

  // 开始拖拽图片位图坐标
  function handle_move_pointer_down(event: ReactPointerEvent<HTMLSpanElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (move_session_ref.current)
      return;
    const handle = event.currentTarget;
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // 指针捕获不可用时依赖元素上的冒泡事件
    }
    move_session_ref.current = {
      pointer_id: event.pointerId,
      start_x: event.clientX,
      start_y: event.clientY,
      start_offset_x: committed_offset_x,
      start_offset_y: committed_offset_y,
      latest_x: committed_offset_x,
      latest_y: committed_offset_y,
    };
    set_preview_offset({ x: committed_offset_x, y: committed_offset_y });
    set_moving(true);
    set_show_size_badge(true);
    if (hide_badge_timer_ref.current !== null) {
      window.clearTimeout(hide_badge_timer_ref.current);
      hide_badge_timer_ref.current = null;
    }
  }

  // 拖拽图片位图坐标中实时更新位置
  function handle_move_pointer_move(event: ReactPointerEvent<HTMLSpanElement>) {
    const session = move_session_ref.current;
    if (!session || session.pointer_id !== event.pointerId)
      return;
    event.preventDefault();
    const next_x = normalize_image_offset(session.start_offset_x + (event.clientX - session.start_x));
    const next_y = normalize_image_offset(session.start_offset_y + (event.clientY - session.start_y));
    session.latest_x = next_x;
    session.latest_y = next_y;
    set_preview_offset({ x: next_x, y: next_y });
  }

  // 结束拖拽图片位图坐标并提交
  function finish_move(event: ReactPointerEvent<HTMLSpanElement>) {
    const session = move_session_ref.current;
    if (!session || session.pointer_id !== event.pointerId)
      return;
    move_session_ref.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // 忽略已释放的指针捕获
    }
    const final_x = session.latest_x;
    const final_y = session.latest_y;
    set_preview_offset(null);
    set_moving(false);
    if (Math.abs(final_x - committed_offset_x) > 0.05 || Math.abs(final_y - committed_offset_y) > 0.05)
      updateAttributes({ offset_x: final_x, offset_y: final_y });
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

  // 拉拽缩放中实时计算比例与占用尺寸（连续细粒度，无上下限）
  function handle_resize_pointer_move(event: ReactPointerEvent<HTMLSpanElement>) {
    const session = resize_session_ref.current;
    if (!session || session.pointer_id !== event.pointerId)
      return;
    event.preventDefault();
    const delta = event.clientX - session.start_x;
    const raw_scale = session.start_scale + delta / Math.max(1, session.base_width);
    const next = sanitize_scale(raw_scale);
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
      className={`attachment-node${is_image ? " attachment-node-image" : ""}${selected ? " attachment-node-selected" : ""}${resizing ? " attachment-node-resizing" : ""}${moving ? " attachment-node-moving" : ""}`}
      contentEditable={false}
      data-attachment="true"
      data-attachment-kind={media_kind}
      data-bitmap={is_image ? "true" : "false"}
      data-scale={effective_scale}
      data-image-layout={is_image ? image_layout : undefined}
      data-offset-x={is_image ? active_offset_x : undefined}
      data-offset-y={is_image ? active_offset_y : undefined}
      data-resizing={resizing ? "true" : "false"}
      data-moving={moving ? "true" : "false"}
      style={{ width: `${display_width}px`, ...placement_style }}
    >
      <span className={`attachment-card${is_image ? " attachment-card-bitmap" : ""}`} ref={card_ref}>
        <span className="attachment-header">
          <span className="attachment-drag-handle" data-drag-handle="true" title="按住拖拽移动附件">
            ⋮⋮
          </span>
          <span className="attachment-badge">{ext_label || "FILE"}</span>
          {!is_image && (
            <span className="attachment-name" title={display_name}>{display_name}</span>
          )}
          {is_image && (
            <span className="attachment-layout-controls" role="group" aria-label="图片位图布局">
              {ATTACHMENT_IMAGE_LAYOUTS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`attachment-layout-button${image_layout === item.id ? " attachment-layout-button-active" : ""}`}
                  title={item.title}
                  aria-pressed={image_layout === item.id}
                  data-image-layout-button={item.id}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => apply_image_layout(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </span>
          )}
          {is_image && (
            <span
              className="attachment-move-handle"
              role="button"
              aria-label="拖拽定位图片"
              title="按住拖拽自由定位图片（调整位图坐标 x / y）"
              data-image-move-handle="true"
              onPointerDown={handle_move_pointer_down}
              onPointerMove={handle_move_pointer_move}
              onPointerUp={finish_move}
              onPointerCancel={finish_move}
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
            >
              ✥
            </span>
          )}
          <span className="attachment-scale-controls">
            <button
              type="button"
              className="attachment-tool"
              title="缩小附件（1%）"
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
              title="放大附件（1%）"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => adjust_scale(SCALE_STEP)}
            >
              ＋
            </button>
            {is_image && (
              <span className="attachment-width-control" title="自定义图片宽度（px），支持任意大小与小数">
                <input
                  type="number"
                  className="attachment-width-input"
                  aria-label="自定义图片宽度"
                  value={width_input}
                  min={1}
                  step="any"
                  draggable={false}
                  onMouseDown={(event) => event.stopPropagation()}
                  onFocus={() => set_width_input_focused(true)}
                  onChange={(event) => {
                    set_width_input(event.target.value);
                    apply_custom_width(event.target.value);
                  }}
                  onBlur={() => set_width_input_focused(false)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      apply_custom_width(width_input);
                      event.currentTarget.blur();
                    }
                  }}
                />
                <span>px</span>
              </span>
            )}
            {Math.abs(effective_scale - 1) > 0.0001 && (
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
            {is_image && (Math.abs(committed_offset_x) > 0.05 || Math.abs(committed_offset_y) > 0.05) && (
              <button
                type="button"
                className="attachment-tool"
                title="重置位图坐标（x=0, y=0）"
                onMouseDown={(event) => event.preventDefault()}
                onClick={reset_image_offset}
              >
                坐标归零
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
          style={{ display: show_size_badge || resizing || moving ? "block" : "none" }}
        >
          {badge_text}
        </span>
        <span
          className="attachment-resize-handle"
          role="slider"
          aria-label="拖拽缩放附件"
          aria-valuenow={display_percent}
          title="按住右下角手柄拖拽缩放附件（无上下限，细粒度）"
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
      layout: {
        default: "left",
        parseHTML: (element) => element.getAttribute("data-layout") || "left",
        renderHTML: (attributes) => ({
          "data-layout": normalize_image_layout(attributes.layout),
        }),
      },
      offset_x: {
        default: 0,
        parseHTML: (element) => normalize_image_offset(element.getAttribute("data-offset-x")),
        renderHTML: (attributes) => ({
          "data-offset-x": String(normalize_image_offset(attributes.offset_x)),
        }),
      },
      offset_y: {
        default: 0,
        parseHTML: (element) => normalize_image_offset(element.getAttribute("data-offset-y")),
        renderHTML: (attributes) => ({
          "data-offset-y": String(normalize_image_offset(attributes.offset_y)),
        }),
      },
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
