import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { build_asset_url } from "../../shared/utils/asset";
import VideoPlayer from "../../shared/components/VideoPlayer";
import {
  BITMAP_ROW_HEIGHT,
  bitmap_block_row_count,
  clamp_text_block_position,
  create_bitmap_id,
  layout_bitmap_text_blocks,
  normalize_bitmap_text_blocks,
  remove_special_attachment,
  update_special_attachment,
  type BitmapAttachmentPlacement,
  type BitmapTextBlock,
} from "./bitmap_layout";
import {
  get_editor_bitmap_layout,
  set_editor_bitmap_layout,
  use_bitmap_layout,
} from "./bitmap_layout_store";
import {
  apply_asset_global_rename,
  format_rename_error,
  prompt_attachment_rename,
  rename_bitmap_attachment_reference,
} from "./attachment_rename";
import "./bitmap_node.css";

// 文本测量画布缓存
let measure_context: CanvasRenderingContext2D | null = null;
// 字符宽度列数缓存
const char_columns_cache = new Map<string, number>();

// 计算单字符占用的位图列数（使用与渲染一致的字体测量像素）
function measure_text_columns(text: string, cell_width: number): number {
  if (!measure_context && typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    measure_context = canvas.getContext("2d");
  }
  const cache_key = `${cell_width}:${text}`;
  const cached = char_columns_cache.get(cache_key);
  if (cached !== undefined)
    return cached;
  let width_px = 0;
  if (measure_context) {
    measure_context.font = '15px "Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
    width_px = measure_context.measureText(text).width;
  } else {
    width_px = text.length * 15;
  }
  const columns = Math.max(1, Math.ceil(width_px / Math.max(1, cell_width)));
  char_columns_cache.set(cache_key, columns);
  return columns;
}

// 拖拽附件占位的会话状态
interface PlacementDragSession {
  pointer_id: number;
  uid: string;
  mode: "move" | "resize";
  start_client_x: number;
  start_client_y: number;
  start_row: number;
  start_col: number;
  start_rows: number;
  start_cols: number;
  latest: BitmapAttachmentPlacement | null;
}

// 文字起始行拖拽会话状态
interface TextMarkerDragSession {
  pointer_id: number;
  block_id: string;
  latest_row: number;
  latest_col: number;
}

// 排好版的起始行标记位置
interface TextMarkerPreview {
  block_id: string;
  row: number;
  col: number;
}

// 特殊附件位图混排块视图
function BitmapMixedBlockView({ editor, node, updateAttributes, selected, deleteNode }: NodeViewProps) {
  const layout = use_bitmap_layout(editor);
  const block_id = typeof node.attrs.block_id === "string" ? node.attrs.block_id : "";
  const text_blocks = useMemo(
    () => normalize_bitmap_text_blocks(node.attrs.text_blocks),
    [node.attrs.text_blocks],
  );
  const cell_width = layout.cell_width;
  const row_height = layout.row_height || BITMAP_ROW_HEIGHT;
  const columns = layout.columns;
  const expected_width = columns * cell_width;
  // 外层宽度测量与响应式缩放
  const wrapper_ref = useRef<HTMLDivElement | null>(null);
  const [stage_width, set_stage_width] = useState(expected_width);
  const [active_block_id, set_active_block_id] = useState<string | null>(null);
  const textarea_ref = useRef<HTMLTextAreaElement | null>(null);
  // 拖拽预览与错误提示
  const [preview_placement, set_preview_placement] = useState<BitmapAttachmentPlacement | null>(null);
  const [preview_marker, set_preview_marker] = useState<TextMarkerPreview | null>(null);
  const [error_text, set_error_text] = useState<string | null>(null);
  const drag_session_ref = useRef<PlacementDragSession | null>(null);
  const marker_session_ref = useRef<TextMarkerDragSession | null>(null);

  // 当前位图块包含的附件占位
  const placements = useMemo(() => {
    const list: BitmapAttachmentPlacement[] = [];
    for (const bitmap_node of layout.nodes) {
      if (block_id && bitmap_node.block_id && bitmap_node.block_id !== block_id)
        continue;
      for (const placement of bitmap_node.attachments) {
        if (preview_placement && preview_placement.uid === placement.uid)
          list.push(preview_placement);
        else
          list.push(placement);
      }
    }
    return list;
  }, [layout, block_id, preview_placement]);

  // 监听外层宽度变化计算缩放比例
  useEffect(() => {
    const wrapper = wrapper_ref.current;
    if (!wrapper)
      return;
    const update_width = () => {
      const width = wrapper.clientWidth;
      if (width > 0)
        set_stage_width(width);
    };
    update_width();
    if (typeof ResizeObserver === "undefined")
      return;
    const observer = new ResizeObserver(update_width);
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [expected_width]);

  const scale = Math.max(0.2, Math.min(2, stage_width / Math.max(1, expected_width)));

  // 文字测量回调
  const measure_cols = useCallback(
    (text: string) => estimate_measure(text, cell_width),
    [cell_width],
  );

  // 按占位位图计算文字逐行排版
  const text_layout = useMemo(
    () => layout_bitmap_text_blocks(layout, block_id, text_blocks, columns, measure_cols),
    [layout, block_id, text_blocks, columns, measure_cols],
  );
  const bitmap_rows = bitmap_block_row_count(layout, block_id);
  const content_rows = Math.max(bitmap_rows, text_layout.used_rows, 2) + 1;
  const canvas_height = content_rows * row_height;
  const stage_height = canvas_height * scale;

  // 当前激活的文字块
  const active_block = text_blocks.find((block) => block.id === active_block_id) ?? null;

  // 激活文字块后聚焦输入框
  useEffect(() => {
    if (!active_block_id)
      return;
    const textarea = textarea_ref.current;
    if (!textarea)
      return;
    textarea.focus();
    const length = textarea.value.length;
    textarea.setSelectionRange(length, length);
  }, [active_block_id]);

  // 更新文字块列表到节点属性
  const commit_text_blocks = useCallback(
    (next_blocks: BitmapTextBlock[]) => {
      updateAttributes({ text_blocks: next_blocks });
    },
    [updateAttributes],
  );

  // 更新位图布局并触发保存
  const commit_layout = useCallback(
    (next_layout: ReturnType<typeof get_editor_bitmap_layout>) => {
      set_editor_bitmap_layout(editor, next_layout, true);
    },
    [editor],
  );

  // 将像素位置与尺寸吸附为位图行列占位
  function snap_placement(
    base: BitmapAttachmentPlacement,
    x_px: number,
    y_px: number,
    width_px: number,
    height_px: number,
  ): BitmapAttachmentPlacement {
    const cols = Math.max(1, Math.min(columns, Math.ceil(width_px / cell_width)));
    const rows = Math.max(1, Math.ceil(height_px / row_height));
    const max_col = Math.max(0, columns - cols);
    const col = Math.max(0, Math.min(max_col, Math.floor(x_px / cell_width)));
    const row = Math.max(0, Math.floor(y_px / row_height));
    return {
      ...base,
      row,
      col,
      rows,
      cols,
      width_px: cols * cell_width,
      height_px: rows * row_height,
      special: true,
    };
  }

  // 获取逻辑坐标相对舞台的像素值
  function logical_pointer(event: { clientX: number; clientY: number }): { x: number; y: number } {
    const wrapper = wrapper_ref.current;
    if (!wrapper)
      return { x: 0, y: 0 };
    const rect = wrapper.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / scale,
      y: (event.clientY - rect.top) / scale,
    };
  }

  // 点击空白区域：以光标位置创建文字填充起始行（自由缩进）
  function handle_stage_pointer_down(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0)
      return;
    if (event.target !== event.currentTarget && !(event.target as HTMLElement).dataset.bitmapCanvas)
      return;
    const point = logical_pointer(event);
    const row = Math.max(0, Math.floor(point.y / row_height));
    const col = Math.max(0, Math.min(columns - 1, Math.floor(point.x / cell_width)));
    const block: BitmapTextBlock = clamp_text_block_position(
      { id: create_bitmap_id("text"), start_row: row, start_col: col, text: "" },
      columns,
    );
    commit_text_blocks([...text_blocks, block]);
    set_active_block_id(block.id);
  }

  // 开始拖拽附件（移动或缩放）
  function start_placement_drag(
    event: ReactPointerEvent<HTMLElement>,
    placement: BitmapAttachmentPlacement,
    mode: "move" | "resize",
  ) {
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // 指针捕获失败时依赖冒泡事件
    }
    drag_session_ref.current = {
      pointer_id: event.pointerId,
      uid: placement.uid,
      mode,
      start_client_x: event.clientX,
      start_client_y: event.clientY,
      start_row: placement.row,
      start_col: placement.col,
      start_rows: placement.rows,
      start_cols: placement.cols,
      latest: null,
    };
    set_preview_placement(placement);
  }

  // 拖拽附件中
  function move_placement_drag(event: ReactPointerEvent<HTMLElement>) {
    const session = drag_session_ref.current;
    if (!session || session.pointer_id !== event.pointerId)
      return;
    event.preventDefault();
    event.stopPropagation();
    const base = placements.find((item) => item.uid === session.uid);
    if (!base)
      return;
    const dx = (event.clientX - session.start_client_x) / scale;
    const dy = (event.clientY - session.start_client_y) / scale;
    let next: BitmapAttachmentPlacement;
    if (session.mode === "move") {
      next = snap_placement(
        base,
        (session.start_col * cell_width) + dx,
        (session.start_row * row_height) + dy,
        base.cols * cell_width,
        base.rows * row_height,
      );
    } else {
      next = snap_placement(
        base,
        session.start_col * cell_width,
        session.start_row * row_height,
        Math.max(cell_width * 4, session.start_cols * cell_width + dx),
        Math.max(row_height, session.start_rows * row_height + dy),
      );
    }
    session.latest = next;
    set_preview_placement(next);
  }

  // 结束拖拽附件并提交合并
  function finish_placement_drag(event: ReactPointerEvent<HTMLElement>) {
    const session = drag_session_ref.current;
    if (!session || session.pointer_id !== event.pointerId)
      return;
    drag_session_ref.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // 忽略已释放的捕获
    }
    const latest = session.latest;
    set_preview_placement(null);
    if (!latest)
      return;
    const current_layout = get_editor_bitmap_layout(editor);
    commit_layout(update_special_attachment(current_layout, session.uid, latest));
  }

  // 移除特殊附件位图占位
  function handle_remove_placement(placement: BitmapAttachmentPlacement) {
    const current_layout = get_editor_bitmap_layout(editor);
    commit_layout(remove_special_attachment(current_layout, placement.uid));
  }

  // 重命名特殊附件（支持仅当前引用或全部引用）
  async function handle_rename_placement(placement: BitmapAttachmentPlacement) {
    set_error_text(null);
    const choice = prompt_attachment_rename(placement.name);
    if (!choice)
      return;
    try {
      if (choice.apply_all)
        await apply_asset_global_rename(editor, placement.hash, choice.name);
      else
        rename_bitmap_attachment_reference(editor, placement.uid, choice.name);
    } catch (err) {
      set_error_text(format_rename_error(err));
    }
  }

  // 开始拖拽文字起始行标记
  function start_marker_drag(
    event: ReactPointerEvent<HTMLElement>,
    block: BitmapTextBlock,
  ) {
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // 指针捕获失败时依赖冒泡事件
    }
    marker_session_ref.current = {
      pointer_id: event.pointerId,
      block_id: block.id,
      latest_row: block.start_row,
      latest_col: block.start_col,
    };
    set_preview_marker({ block_id: block.id, row: block.start_row, col: block.start_col });
    set_active_block_id(block.id);
  }

  // 拖拽文字起始行中
  function move_marker_drag(event: ReactPointerEvent<HTMLElement>) {
    const session = marker_session_ref.current;
    if (!session || session.pointer_id !== event.pointerId)
      return;
    event.preventDefault();
    event.stopPropagation();
    const point = logical_pointer(event);
    const row = Math.max(0, Math.floor(point.y / row_height));
    const col = Math.max(0, Math.min(columns - 1, Math.floor(point.x / cell_width)));
    session.latest_row = row;
    session.latest_col = col;
    set_preview_marker({ block_id: session.block_id, row, col });
  }

  // 结束拖拽文字起始行并写入节点属性
  function finish_marker_drag(event: ReactPointerEvent<HTMLElement>) {
    const session = marker_session_ref.current;
    if (!session || session.pointer_id !== event.pointerId)
      return;
    marker_session_ref.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // 忽略已释放的捕获
    }
    const { block_id: target_id, latest_row, latest_col } = session;
    set_preview_marker(null);
    const next_blocks = text_blocks.map((block) =>
      block.id === target_id
        ? clamp_text_block_position({ ...block, start_row: latest_row, start_col: latest_col }, columns)
        : block,
    );
    commit_text_blocks(next_blocks);
  }

  // 修改激活文字块内容
  function handle_text_change(value: string) {
    if (!active_block_id)
      return;
    const next_blocks = text_blocks.map((block) =>
      block.id === active_block_id ? { ...block, text: value } : block,
    );
    commit_text_blocks(next_blocks);
  }

  // 删除激活文字块
  function handle_delete_text_block() {
    if (!active_block_id)
      return;
    commit_text_blocks(text_blocks.filter((block) => block.id !== active_block_id));
    set_active_block_id(null);
  }

  // 删除空位图块
  function handle_delete_empty_block() {
    if (placements.length === 0 && text_blocks.length === 0)
      deleteNode();
  }

  return (
    <NodeViewWrapper
      as="div"
      className={`bitmap-mixed-block${selected ? " bitmap-mixed-block-selected" : ""}`}
      contentEditable={false}
      data-bitmap-mixed-block="true"
      data-block-id={block_id}
    >
      <div className="bitmap-stage-wrapper" ref={wrapper_ref} style={{ height: `${stage_height}px` }}>
        <div
          className="bitmap-stage"
          data-bitmap-stage="true"
          style={{ width: `${expected_width * scale}px`, height: `${stage_height}px` }}
          onPointerDown={handle_stage_pointer_down}
        >
          <div
            className="bitmap-canvas"
            data-bitmap-canvas="true"
            style={{
              width: `${expected_width}px`,
              height: `${canvas_height}px`,
              transform: `scale(${scale})`,
            }}
          >
            {text_layout.blocks.map((laid) => {
              const source = text_blocks.find((block) => block.id === laid.id);
              return laid.lines.map((line, line_index) => (
                <div
                  key={`${laid.id}-${line_index}`}
                  className={`bitmap-text-line${laid.id === active_block_id ? " bitmap-text-line-active" : ""}`}
                  data-bitmap-text-block={laid.id}
                  style={{
                    left: `${line.col * cell_width}px`,
                    top: `${line.row * row_height}px`,
                    height: `${row_height}px`,
                    lineHeight: `${row_height}px`,
                    fontSize: "15px",
                  }}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    set_active_block_id(laid.id);
                  }}
                  title={source ? `文字起始行：第 ${source.start_row + 1} 行 · 缩进 ${source.start_col} 格` : undefined}
                >
                  {line.text}
                </div>
              ));
            })}
            {placements.map((placement) => {
              const url = build_asset_url(placement.hash);
              return (
                <div
                  key={placement.uid}
                  className="bitmap-attachment-card"
                  data-bitmap-attachment="true"
                  data-attachment-uid={placement.uid}
                  data-special-attachment="true"
                  style={{
                    left: `${placement.col * cell_width}px`,
                    top: `${placement.row * row_height}px`,
                    width: `${placement.cols * cell_width}px`,
                    height: `${placement.rows * row_height}px`,
                  }}
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <div
                    className="bitmap-attachment-head"
                    data-bitmap-drag-handle="true"
                    title="按住拖拽附件（占用位图任意位置）"
                    onPointerDown={(event) => start_placement_drag(event, placement, "move")}
                    onPointerMove={move_placement_drag}
                    onPointerUp={finish_placement_drag}
                    onPointerCancel={finish_placement_drag}
                  >
                    <span className="bitmap-attachment-grip">⋮⋮</span>
                    <span className="bitmap-attachment-name" title={placement.name}>
                      {placement.name}
                    </span>
                    <button
                      type="button"
                      className="bitmap-attachment-tool"
                      title="重命名附件"
                      onPointerDown={(event) => event.stopPropagation()}
                      onMouseDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handle_rename_placement(placement);
                      }}
                    >
                      改
                    </button>
                    <button
                      type="button"
                      className="bitmap-attachment-tool"
                      title="移除附件"
                      onPointerDown={(event) => event.stopPropagation()}
                      onMouseDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        handle_remove_placement(placement);
                      }}
                    >
                      ×
                    </button>
                  </div>
                  <div className="bitmap-attachment-body">
                    {placement.kind === "image" && (
                      <img src={url} alt={placement.name} draggable={false} />
                    )}
                    {placement.kind === "video" && (
                      <VideoPlayer className="bitmap-attachment-video" src={url} />
                    )}
                  </div>
                  <span
                    className="bitmap-attachment-resize"
                    title="按住拖拽调整附件占用尺寸"
                    data-bitmap-resize-handle="true"
                    onPointerDown={(event) => start_placement_drag(event, placement, "resize")}
                    onPointerMove={move_placement_drag}
                    onPointerUp={finish_placement_drag}
                    onPointerCancel={finish_placement_drag}
                  />
                </div>
              );
            })}
            {text_blocks.map((block) => {
              const marker_position = preview_marker && preview_marker.block_id === block.id
                ? preview_marker
                : { block_id: block.id, row: block.start_row, col: block.start_col };
              return (
                <span
                  key={`marker-${block.id}`}
                  className={`bitmap-text-marker${block.id === active_block_id ? " bitmap-text-marker-active" : ""}`}
                  data-bitmap-text-marker={block.id}
                  title={`文字起始行：第 ${marker_position.row + 1} 行 · 缩进 ${marker_position.col} 格（拖拽可调整）`}
                  style={{
                    left: `${marker_position.col * cell_width}px`,
                    top: `${marker_position.row * row_height}px`,
                    height: `${row_height}px`,
                    width: `${Math.max(20, cell_width * 3)}px`,
                  }}
                  onPointerDown={(event) => start_marker_drag(event, block)}
                  onPointerMove={move_marker_drag}
                  onPointerUp={finish_marker_drag}
                  onPointerCancel={finish_marker_drag}
                  onClick={(event) => {
                    event.stopPropagation();
                    set_active_block_id(block.id);
                  }}
                >
                  ▸
                </span>
              );
            })}
          </div>
        </div>
      </div>
      {error_text && <p className="bitmap-error">{error_text}</p>}
      {active_block && (
        <div className="bitmap-text-editor" data-bitmap-text-editor="true">
          <div className="bitmap-text-editor-head">
            <span>
              文字起始行：第 {active_block.start_row + 1} 行 · 缩进 {active_block.start_col} 格
            </span>
            <button
              type="button"
              className="bitmap-text-editor-button"
              title="删除该文字起始行及填充文字"
              onClick={handle_delete_text_block}
            >
              删除文字块
            </button>
          </div>
          <textarea
            ref={textarea_ref}
            className="bitmap-text-editor-input"
            value={active_block.text}
            rows={2}
            placeholder="输入文字：从当前起始行开始填充，自动避让附件占用位图"
            onChange={(event) => handle_text_change(event.target.value)}
          />
        </div>
      )}
      <div className="bitmap-hint">
        点击空白处新增文字起始行（可自由缩进）；拖动附件自由调整占位（重叠位图自动合并）；点击文字块编辑文字
        {placements.length === 0 && text_blocks.length === 0 && (
          <button
            type="button"
            className="bitmap-hint-button"
            onClick={handle_delete_empty_block}
          >
            删除空位图区域
          </button>
        )}
      </div>
    </NodeViewWrapper>
  );
}

// 避免循环依赖的文本测量包装
function estimate_measure(text: string, cell_width: number): number {
  return measure_text_columns(text, cell_width);
}

// 特殊附件位图混排块（块级原子节点，仅保存 block_id 与文字块）
export const BitmapMixedBlock = Node.create({
  name: "bitmapMixedBlock",
  group: "block",
  atom: true,
  draggable: false,
  selectable: true,

  addAttributes() {
    return {
      block_id: {
        default: () => create_bitmap_id("block"),
        parseHTML: (element) => element.getAttribute("data-block-id") || create_bitmap_id("block"),
        renderHTML: (attributes) => ({
          "data-block-id": attributes.block_id,
        }),
      },
      text_blocks: {
        default: [],
        parseHTML: (element) => {
          const raw = element.getAttribute("data-text-blocks");
          if (!raw)
            return [];
          try {
            return normalize_bitmap_text_blocks(JSON.parse(raw));
          } catch {
            return [];
          }
        },
        renderHTML: (attributes) => ({
          "data-text-blocks": JSON.stringify(attributes.text_blocks ?? []),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-bitmap-mixed-block]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-bitmap-mixed-block": "true",
        class: "bitmap-mixed-block",
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(BitmapMixedBlockView);
  },
});
