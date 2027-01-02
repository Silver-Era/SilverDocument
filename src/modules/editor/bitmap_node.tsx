import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { build_asset_url } from "../../shared/utils/asset";
import FullscreenImage from "../../shared/components/FullscreenImage";
import VideoPlayer from "../../shared/components/VideoPlayer";
import {
  BITMAP_ATTACHMENT_INFO_HEIGHT,
  BITMAP_ROW_HEIGHT,
  bitmap_block_row_count,
  bitmap_block_special_rows,
  bitmap_card_height,
  bitmap_placement_rows,
  bitmap_row_free_segment,
  build_attachment_union_outline,
  clamp_placement_move_to_limit,
  clamp_placement_resize_to_limit,
  clamp_text_block_position,
  clear_block_special_attachments,
  create_bitmap_id,
  get_bitmap_drag_limit,
  move_bitmap_empty_cursor,
  normalize_bitmap_text_blocks,
  remove_special_attachment,
  row_free_segments,
  build_block_occupancy_rows,
  set_bitmap_drag_limit,
  update_special_attachment,
  type BitmapAttachmentPlacement,
  type BitmapCursorDirection,
  type BitmapDocumentLayout,
  type BitmapDragLimit,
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

// 拖拽附件占位的会话状态
interface PlacementDragSession {
  uid: string;
  mode: "move" | "resize";
  start_client_x: number;
  start_client_y: number;
  original: BitmapAttachmentPlacement;
  latest: BitmapAttachmentPlacement | null;
  cleanup: () => void;
}

// 计算文字块在其起始行可用的列宽（避免进入附件占用区域）
function text_block_column_width(
  layout: BitmapDocumentLayout,
  block_id: string,
  block: BitmapTextBlock,
  columns: number,
  cell_width: number,
): number {
  const occupancy = build_block_occupancy_rows(layout, block_id, columns);
  const row_cells = occupancy.get(block.start_row) ?? new Set<number>();
  const segments = row_free_segments(row_cells, columns);
  const start_col = Math.max(0, Math.min(columns - 1, block.start_col));
  const containing = segments.find((segment) => start_col >= segment.start && start_col < segment.end);
  if (containing)
    return Math.max(cell_width * 4, (containing.end - start_col) * cell_width);
  const right = segments.find((segment) => segment.start >= start_col);
  if (right)
    return Math.max(cell_width * 4, (right.end - right.start) * cell_width);
  return Math.max(cell_width * 4, (columns - start_col) * cell_width);
}

// 无边框文字块：使用非受控原生 textarea，保证光标、选区与输入法稳定可用
function BitmapEditableTextBlock({
  block,
  left_px,
  top_px,
  width_px,
  max_height_px,
  row_height,
  focus_token,
  on_change,
  on_blur,
  on_move_cursor,
}: {
  block: BitmapTextBlock;
  left_px: number;
  top_px: number;
  width_px: number;
  max_height_px: number;
  row_height: number;
  focus_token: number | null;
  on_change: (block_id: string, text: string) => void;
  on_blur: (block_id: string, text: string) => void;
  on_move_cursor: (block_id: string, direction: BitmapCursorDirection) => void;
}) {
  const element_ref = useRef<HTMLTextAreaElement | null>(null);
  const focused_ref = useRef(false);
  const composing_ref = useRef(false);
  const timer_ref = useRef<number | null>(null);
  const handled_focus_token_ref = useRef<number | null>(null);

  // 根据内容自动调整高度（无滚动条、无边框，视觉与正文一致）
  const adjust_height = useCallback(() => {
    const element = element_ref.current;
    if (!element)
      return;
    element.style.height = "auto";
    const content_height = Math.max(row_height, element.scrollHeight);
    const next_height = Math.min(Math.max(row_height, max_height_px), content_height);
    element.style.height = `${next_height}px`;
    element.style.overflowY = content_height > next_height ? "auto" : "hidden";
  }, [row_height, max_height_px]);

  // 外部文本变化（非聚焦与非法组合输入期间）同步到原生 textarea
  useEffect(() => {
    const element = element_ref.current;
    if (!element || focused_ref.current || composing_ref.current)
      return;
    if (element.value !== block.text) {
      element.value = block.text;
      adjust_height();
    }
  }, [block.text, adjust_height]);

  // 收到聚焦请求后自动聚焦并把光标放到末尾（多次重试避免被编辑器焦点抢占）
  useEffect(() => {
    if (focus_token === null || handled_focus_token_ref.current === focus_token)
      return;
    handled_focus_token_ref.current = focus_token;
    let cancelled = false;
    let attempts = 0;
    const try_focus = () => {
      if (cancelled)
        return;
      const element = element_ref.current;
      if (!element)
        return;
      element.focus({ preventScroll: true });
      const end = element.value.length;
      try {
        element.setSelectionRange(end, end);
      } catch {
        // 忽略暂不可设置选区的状态
      }
      if (document.activeElement !== element && attempts < 12) {
        attempts += 1;
        window.requestAnimationFrame(try_focus);
        return;
      }
      adjust_height();
    };
    const timer = window.setTimeout(try_focus, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [focus_token, adjust_height]);

  useEffect(() => {
    adjust_height();
  }, [width_px, adjust_height]);

  // 清理防抖计时器与尺寸观察
  useEffect(() => {
    const element = element_ref.current;
    const report = () => adjust_height();
    window.addEventListener("resize", report);
    let observer: ResizeObserver | null = null;
    if (element && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(report);
      observer.observe(element);
    }
    return () => {
      if (timer_ref.current !== null)
        window.clearTimeout(timer_ref.current);
      window.removeEventListener("resize", report);
      observer?.disconnect();
    };
  }, [adjust_height]);

  // 暂存并延迟提交内容；空文本立即提交以便及时释放特殊行起点占用
  function schedule_commit(value: string) {
    if (timer_ref.current !== null)
      window.clearTimeout(timer_ref.current);
    if (value.trim() === "") {
      timer_ref.current = null;
      on_change(block.id, value);
      return;
    }
    timer_ref.current = window.setTimeout(() => {
      timer_ref.current = null;
      on_change(block.id, value);
    }, 260);
  }

  return (
    <textarea
      ref={element_ref}
      className="bitmap-text-block"
      data-bitmap-text-block={block.id}
      rows={1}
      spellCheck={false}
      wrap="soft"
      style={{
        left: `${left_px}px`,
        top: `${top_px}px`,
        width: `${width_px}px`,
        minHeight: `${row_height}px`,
        height: `${row_height}px`,
        maxHeight: `${Math.max(row_height, max_height_px)}px`,
        lineHeight: `${row_height}px`,
        fontSize: "15px",
      }}
      onPointerDown={(event) => {
        // 空文本块允许冒泡到舞台以重置起点位置；有文本时阻止冒泡保持原生光标与选区
        if (event.currentTarget.value.trim() !== "")
          event.stopPropagation();
      }}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (composing_ref.current || event.nativeEvent.isComposing)
          return;
        if (event.ctrlKey || event.altKey || event.metaKey)
          return;
        const direction: BitmapCursorDirection | null =
          event.key === "ArrowLeft" ? "left"
            : event.key === "ArrowRight" ? "right"
              : event.key === "ArrowUp" ? "up"
                : event.key === "ArrowDown" ? "down"
                  : null;
        if (!direction)
          return;
        event.stopPropagation();
        // 有文本时方向键交给原生 textarea 移动文本光标
        if (event.currentTarget.value.trim() !== "")
          return;
        event.preventDefault();
        on_move_cursor(block.id, direction);
      }}
      onFocus={() => {
        focused_ref.current = true;
      }}
      onInput={(event) => {
        adjust_height();
        if (composing_ref.current)
          return;
        schedule_commit(event.currentTarget.value);
      }}
      onCompositionStart={() => {
        composing_ref.current = true;
        if (timer_ref.current !== null) {
          window.clearTimeout(timer_ref.current);
          timer_ref.current = null;
        }
      }}
      onCompositionEnd={(event) => {
        composing_ref.current = false;
        adjust_height();
        schedule_commit(event.currentTarget.value);
      }}
      onBlur={(event) => {
        focused_ref.current = false;
        if (timer_ref.current !== null) {
          window.clearTimeout(timer_ref.current);
          timer_ref.current = null;
        }
        on_blur(block.id, event.currentTarget.value);
      }}
    />
  );
}

// 特殊附件位图混排块视图（视觉上融入普通编辑器，不显示任何位图区域框/标记）
function BitmapMixedBlockView({ editor, node, updateAttributes, deleteNode, getPos }: NodeViewProps) {
  const layout = use_bitmap_layout(editor);
  const block_id = typeof node.attrs.block_id === "string" ? node.attrs.block_id : "";
  const text_blocks = useMemo(
    () => normalize_bitmap_text_blocks(node.attrs.text_blocks),
    [node.attrs.text_blocks],
  );
  // 最新文字块引用，避免失焦与新建文字块同一帧内使用旧闭包互相覆盖
  const text_blocks_ref = useRef(text_blocks);
  useEffect(() => {
    text_blocks_ref.current = text_blocks;
  }, [text_blocks]);
  const cell_width = layout.cell_width;
  const row_height = layout.row_height || BITMAP_ROW_HEIGHT;
  const columns = layout.columns;
  const expected_width = columns * cell_width;
  // 外层宽度测量与响应式缩放
  const wrapper_ref = useRef<HTMLDivElement | null>(null);
  const [stage_width, set_stage_width] = useState(expected_width);
  // 聚焦请求：每次点击通过递增 token 触发对应文字块重新聚焦
  const [focus_request, set_focus_request] = useState<{ block_id: string; token: number } | null>(null);
  const focus_token_ref = useRef(0);
  const did_cleanup_empty_ref = useRef(false);
  // 拖拽预览与错误提示
  const [preview_placement, set_preview_placement] = useState<BitmapAttachmentPlacement | null>(null);
  const [error_text, set_error_text] = useState<string | null>(null);
  // 当前全屏预览的图片附件
  const [fullscreen_image, set_fullscreen_image] = useState<{ src: string; name: string } | null>(null);
  const [limit_panel_open, set_limit_panel_open] = useState(false);
  const [limit_draft, set_limit_draft] = useState<BitmapDragLimit | null>(null);
  const [limit_panel_anchor, set_limit_panel_anchor] = useState({ left: 0, top: 0 });
  const drag_session_ref = useRef<PlacementDragSession | null>(null);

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
  const bitmap_rows = bitmap_block_row_count(layout, block_id);
  const special_rows = useMemo(
    () => bitmap_block_special_rows(layout, block_id, columns),
    [layout, block_id, columns],
  );
  const drag_limit = useMemo(
    () => get_bitmap_drag_limit(layout, block_id),
    [layout, block_id],
  );
  // 仅由当前特殊附件占用的特殊行决定位图范围，不添加额外空行，也不随文字高度扩张
  const content_rows = Math.max(bitmap_rows, 1);
  const canvas_height = placements.length === 0 && text_blocks.length === 0
    ? 0
    : content_rows * row_height;
  const stage_height = canvas_height * scale;
  // 附件卡片展示框外轮廓（含信息框高度），多个附件的线性边框按并集合并
  const attachment_outline = useMemo(
    () =>
      build_attachment_union_outline(
        placements.map((placement) => {
          const left = placement.col * cell_width;
          const top = placement.row * row_height;
          return {
            left,
            top,
            right: left + placement.width_px,
            bottom: top + bitmap_card_height(placement.height_px),
          };
        }),
      ),
    [placements, cell_width, row_height],
  );

  // 更新文字块列表到节点属性
  const commit_text_blocks = useCallback(
    (next_blocks: BitmapTextBlock[]) => {
      text_blocks_ref.current = next_blocks;
      updateAttributes({ text_blocks: next_blocks });
    },
    [updateAttributes],
  );

  // 请求将焦点移动到指定文字块
  const request_text_block_focus = useCallback((target_block_id: string) => {
    focus_token_ref.current += 1;
    set_focus_request({ block_id: target_block_id, token: focus_token_ref.current });
  }, []);

  // 初次挂载回收历史遗留的空文字块（空文本不占用起点）
  useEffect(() => {
    if (did_cleanup_empty_ref.current)
      return;
    did_cleanup_empty_ref.current = true;
    const cleaned = text_blocks_ref.current.filter((block) => block.text.trim() !== "");
    if (cleaned.length === text_blocks_ref.current.length)
      return;
    commit_text_blocks(cleaned);
  }, [commit_text_blocks]);

  // 更新位图布局并触发保存
  const commit_layout = useCallback(
    (next_layout: BitmapDocumentLayout) => {
      set_editor_bitmap_layout(editor, next_layout, true);
    },
    [editor],
  );

  // 按等比例尺寸生成占位（宽度/高度保持原比例，占用行列由位图网格向上取整），并受拖拽限制框约束
  function sized_placement(
    base: BitmapAttachmentPlacement,
    width_px: number,
    height_px: number,
    row = base.row,
    col = base.col,
  ): BitmapAttachmentPlacement {
    const base_width = base.base_width_px || base.width_px || width_px;
    const base_height = base.base_height_px || base.height_px || height_px;
    const safe_width = Math.max(1, width_px);
    const safe_height = Math.max(1, height_px);
    const cols = Math.max(1, Math.min(columns, Math.ceil(safe_width / cell_width)));
    const rows = bitmap_placement_rows(safe_height, row_height);
    const max_col = Math.max(0, columns - cols);
    const clamped_col = Math.max(0, Math.min(max_col, Math.floor(col)));
    const next: BitmapAttachmentPlacement = {
      ...base,
      row: Math.max(0, Math.floor(row)),
      col: clamped_col,
      rows,
      cols,
      width_px: safe_width,
      height_px: safe_height,
      base_width_px: base_width,
      base_height_px: base_height,
      scale_percent: Math.round((safe_width / Math.max(1, base_width)) * 10000) / 100,
      special: true,
    };
    return clamp_placement_resize_to_limit(next, drag_limit, layout);
  }

  // 仅移动附件位置，不改变其尺寸与比例；受拖拽限制框约束
  function moved_placement(
    base: BitmapAttachmentPlacement,
    x_px: number,
    y_px: number,
  ): BitmapAttachmentPlacement {
    const max_col = Math.max(0, columns - base.cols);
    const col = Math.max(0, Math.min(max_col, Math.floor(x_px / cell_width)));
    const row = Math.max(0, Math.floor(y_px / row_height));
    const next: BitmapAttachmentPlacement = {
      ...base,
      row,
      col,
      width_px: base.width_px,
      height_px: base.height_px,
      base_width_px: base.base_width_px || base.width_px,
      base_height_px: base.base_height_px || base.height_px,
      scale_percent: base.scale_percent
        ?? Math.round((base.width_px / Math.max(1, base.base_width_px || base.width_px)) * 10000) / 100,
      special: true,
    };
    return clamp_placement_move_to_limit(next, drag_limit, columns);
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

  // 读取舞台内文字块 DOM 最新文本并同步到引用（防止防抖未提交期间误判起点占用）
  function read_latest_text_blocks(): { blocks: BitmapTextBlock[]; changed: boolean } {
    const dom_values = new Map<string, string>();
    const wrapper = wrapper_ref.current;
    if (wrapper) {
      wrapper
        .querySelectorAll<HTMLTextAreaElement>("textarea.bitmap-text-block[data-bitmap-text-block]")
        .forEach((element) => {
          const id = element.getAttribute("data-bitmap-text-block");
          if (id)
            dom_values.set(id, element.value);
        });
    }
    let changed = false;
    const blocks = text_blocks_ref.current.map((block) => {
      const value = dom_values.get(block.id);
      if (value !== undefined && value !== block.text) {
        changed = true;
        return { ...block, text: value };
      }
      return block;
    });
    if (changed)
      text_blocks_ref.current = blocks;
    return { blocks, changed };
  }

  // 点击特殊行：有非空文字起点则聚焦已有块；有空起点则重置位置；否则创建新起点
  function handle_stage_pointer_down(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0)
      return;
    const target = event.target as HTMLElement;
    // 非空文字块会自行阻止冒泡；空文字块允许冒泡到这里以重置起点
    if (target.closest("button, input, select, a, video, [data-bitmap-attachment], [data-bitmap-drag-handle], [data-bitmap-limit-panel]"))
      return;
    const point = logical_pointer(event);
    const row = Math.max(0, Math.floor(point.y / row_height));
    // 非特殊行不创建文字块，也不扩展位图块高度/特殊行范围
    if (!special_rows.has(row))
      return;
    const col = Math.max(0, Math.min(columns - 1, Math.floor(point.x / cell_width)));
    // 点击必须落在该特殊行的空闲分段内（不落入附件占用列）
    const segment = bitmap_row_free_segment(layout, block_id, row, col, columns);
    if (!segment)
      return;
    // 阻止默认鼠标按下行为抢走即将聚焦的文字块焦点
    event.preventDefault();
    const { blocks: current_blocks, changed: dom_changed } = read_latest_text_blocks();
    const space_blocks = current_blocks.filter(
      (block) =>
        block.start_row === row &&
        block.start_col >= segment.start &&
        block.start_col < segment.end,
    );
    // 同一行同一空闲分段已有非空文字起点：不再允许重置，只聚焦已有文字块
    const occupied_block = space_blocks.find((block) => block.text.trim() !== "");
    if (occupied_block) {
      // 聚焦已有非空起点时同步未提交文本并回收残留空文字块
      const cleaned_blocks = current_blocks.filter((block) => block.text.trim() !== "");
      if (dom_changed || cleaned_blocks.length !== current_blocks.length)
        commit_text_blocks(cleaned_blocks);
      request_text_block_focus(occupied_block.id);
      return;
    }
    const empty_blocks = space_blocks.filter((block) => block.text.trim() === "");
    // 空文本不占用起点：复用并重置已有空起点，同时回收其他空文字块
    if (empty_blocks.length > 0) {
      const target_block = empty_blocks[0];
      const next_blocks = current_blocks
        .filter((block) => block.text.trim() !== "" || block.id === target_block.id)
        .map((block) =>
          block.id === target_block.id ? { ...block, start_row: row, start_col: col } : block,
        );
      commit_text_blocks(next_blocks);
      request_text_block_focus(target_block.id);
      return;
    }
    const block: BitmapTextBlock = clamp_text_block_position(
      { id: create_bitmap_id("text"), start_row: row, start_col: col, text: "" },
      columns,
    );
    // 新建起点时同步回收其他空文字块
    commit_text_blocks([...current_blocks.filter((item) => item.text.trim() !== ""), block]);
    request_text_block_focus(block.id);
  }

  // 文字变化即时写入节点属性（用于自动保存）
  function handle_text_change(block_id_target: string, value: string) {
    commit_text_blocks(
      text_blocks_ref.current.map((block) =>
        block.id === block_id_target ? { ...block, text: value } : block,
      ),
    );
  }

  // 文字块失焦：空块自动移除，非空块提交最终内容
  function handle_text_blur(block_id_target: string, value: string) {
    if (value.trim() === "") {
      commit_text_blocks(text_blocks_ref.current.filter((block) => block.id !== block_id_target));
      return;
    }
    handle_text_change(block_id_target, value);
  }

  // 空起点文字块方向键移动特殊行光标（左右 1 列，上下相邻特殊行）
  function handle_move_cursor(block_id_target: string, direction: BitmapCursorDirection) {
    const { blocks: current_blocks } = read_latest_text_blocks();
    const moving = current_blocks.find((block) => block.id === block_id_target);
    if (!moving || moving.text.trim() !== "")
      return;
    const target = move_bitmap_empty_cursor(
      layout,
      block_id,
      current_blocks,
      block_id_target,
      direction,
      columns,
    );
    if (!target)
      return;
    if (target.row === moving.start_row && target.col === moving.start_col)
      return;
    // 移动空起点时回收其他空文字块，保证每个空闲分段最多一个活跃起点
    const next_blocks = current_blocks
      .filter((block) => block.id === block_id_target || block.text.trim() !== "")
      .map((block) =>
        block.id === block_id_target
          ? { ...block, start_row: target.row, start_col: target.col }
          : block,
      );
    commit_text_blocks(next_blocks);
  }

  // 从起始行起连续特殊行能容纳的最大文字高度（文字不得扩展特殊行范围）
  function max_text_height_from(start_row: number): number {
    let count = 0;
    while (special_rows.has(start_row + count))
      count += 1;
    return Math.max(1, count) * row_height;
  }

  // 打开拖拽限制框设置面板，默认覆盖当前位图范围
  function open_limit_panel(anchor: { left: number; top: number } = { left: 0, top: 0 }) {
    const base: BitmapDragLimit = drag_limit ?? {
      enabled: true,
      min_row: 0,
      max_row: Math.max(0, bitmap_rows - 1),
      min_col: 0,
      max_col: columns - 1,
    };
    set_limit_draft({ ...base });
    set_limit_panel_anchor(anchor);
    set_limit_panel_open(true);
  }

  // 更新拖拽限制框草稿字段
  function update_limit_draft(patch: Partial<BitmapDragLimit>) {
    set_limit_draft((previous) => (previous ? { ...previous, ...patch } : previous));
  }

  // 应用拖拽限制框
  function apply_limit_panel() {
    if (!limit_draft)
      return;
    const current_layout = get_editor_bitmap_layout(editor);
    commit_layout(set_bitmap_drag_limit(current_layout, block_id, limit_draft));
    set_limit_panel_open(false);
  }

  // 清除拖拽限制框
  function clear_limit_panel() {
    const current_layout = get_editor_bitmap_layout(editor);
    commit_layout(set_bitmap_drag_limit(current_layout, block_id, null));
    set_limit_draft(null);
    set_limit_panel_open(false);
  }

  // 一键清空当前位图块全部特殊附件、文字块并移除空位图块
  function handle_clear_block_contents() {
    const current_layout = get_editor_bitmap_layout(editor);
    commit_layout(clear_block_special_attachments(current_layout, block_id));
    set_limit_draft(null);
    set_limit_panel_open(false);
    deleteNode();
  }

  // 开始拖拽附件：使用 window 级指针监听，避免节点视图重渲染导致事件丢失
  function start_placement_drag(
    event: ReactPointerEvent<HTMLElement>,
    placement: BitmapAttachmentPlacement,
    mode: "move" | "resize",
  ) {
    event.preventDefault();
    event.stopPropagation();
    if (drag_session_ref.current)
      drag_session_ref.current.cleanup();
    const drag_scale = scale;
    const session: PlacementDragSession = {
      uid: placement.uid,
      mode,
      start_client_x: event.clientX,
      start_client_y: event.clientY,
      original: placement,
      latest: null,
      cleanup: () => {},
    };
    const handle_pointer_move = (move_event: PointerEvent) => {
      move_event.preventDefault();
      const dx = (move_event.clientX - session.start_client_x) / drag_scale;
      const dy = (move_event.clientY - session.start_client_y) / drag_scale;
      let next: BitmapAttachmentPlacement;
      if (mode === "move") {
        next = moved_placement(
          placement,
          (placement.col * cell_width) + dx,
          (placement.row * row_height) + dy,
        );
      } else {
        // 缩放始终保持原始宽高比，禁止不等比例拉伸
        const start_width = Math.max(1, placement.width_px);
        const start_height = Math.max(1, placement.height_px);
        const use_x = Math.abs(dx / start_width) >= Math.abs(dy / start_height);
        let factor = 1 + (use_x ? dx / start_width : dy / start_height);
        factor = Math.max(0.05, factor);
        const max_width = Math.max(cell_width * 2, (columns - placement.col) * cell_width);
        if (start_width * factor > max_width)
          factor = max_width / start_width;
        next = sized_placement(
          placement,
          start_width * factor,
          start_height * factor,
          placement.row,
          placement.col,
        );
      }
      session.latest = next;
      set_preview_placement(next);
    };
    const handle_pointer_up = (up_event: PointerEvent) => {
      if (up_event.type === "pointercancel")
        session.latest = null;
      const latest = session.latest;
      session.cleanup();
      drag_session_ref.current = null;
      set_preview_placement(null);
      if (!latest)
        return;
      const current_layout = get_editor_bitmap_layout(editor);
      commit_layout(update_special_attachment(current_layout, session.uid, latest));
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", handle_pointer_move);
      window.removeEventListener("pointerup", handle_pointer_up);
      window.removeEventListener("pointercancel", handle_pointer_up);
    };
    session.cleanup = cleanup;
    drag_session_ref.current = session;
    window.addEventListener("pointermove", handle_pointer_move, { passive: false });
    window.addEventListener("pointerup", handle_pointer_up);
    window.addEventListener("pointercancel", handle_pointer_up);
    set_preview_placement(placement);
  }

  // 移除特殊附件位图占位（位图随占用行自动回收）
  function handle_remove_placement(placement: BitmapAttachmentPlacement) {
    const current_layout = get_editor_bitmap_layout(editor);
    const next_layout = remove_special_attachment(current_layout, placement.uid);
    const remaining = next_layout.nodes.reduce(
      (count, bitmap_node) =>
        !block_id || !bitmap_node.block_id || bitmap_node.block_id === block_id
          ? count + bitmap_node.attachments.length
          : count,
      0,
    );
    if (remaining > 0) {
      commit_layout(next_layout);
      return;
    }
    // 位图块内已无特殊附件：残留文字按顺序还原为普通段落并删除空位图块
    const paragraphs = [...text_blocks_ref.current]
      .sort((left, right) => left.start_row - right.start_row || left.start_col - right.start_col)
      .map((block) => block.text.trim())
      .filter((text) => text !== "")
      .map((text) => ({ type: "paragraph", content: [{ type: "text", text }] }));
    set_editor_bitmap_layout(editor, next_layout, true);
    if (paragraphs.length === 0) {
      deleteNode();
      return;
    }
    const pos = getPos();
    if (typeof pos !== "number") {
      deleteNode();
      return;
    }
    editor
      .chain()
      .focus()
      .insertContentAt({ from: pos, to: pos + node.nodeSize }, paragraphs)
      .run();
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

  // 直接输入百分比数值调整附件大小比例
  function handle_scale_percent(placement: BitmapAttachmentPlacement, raw_value: string) {
    const percent = Number(raw_value);
    if (!Number.isFinite(percent) || percent <= 0)
      return;
    const base_width = placement.base_width_px || placement.width_px;
    const base_height = placement.base_height_px || placement.height_px;
    const next = sized_placement(
      placement,
      Math.max(1, base_width * percent / 100),
      Math.max(1, base_height * percent / 100),
      placement.row,
      placement.col,
    );
    next.scale_percent = Math.round(percent * 100) / 100;
    const current_layout = get_editor_bitmap_layout(editor);
    commit_layout(update_special_attachment(current_layout, placement.uid, next));
  }

  // 当前附件缩放百分比
  function current_scale_percent(placement: BitmapAttachmentPlacement): number {
    return placement.scale_percent
      ?? Math.round((placement.width_px / Math.max(1, placement.base_width_px || placement.width_px)) * 10000) / 100;
  }

  // 按 1% 步进缩放附件
  function handle_scale_step(placement: BitmapAttachmentPlacement, delta: number) {
    const current = current_scale_percent(placement);
    const next = Math.max(1, Math.round((current + delta) * 100) / 100);
    handle_scale_percent(placement, String(next));
  }

  // 按像素宽度精确调整附件（保持原比例）
  function handle_width_px(placement: BitmapAttachmentPlacement, raw_value: string) {
    const width = Number(raw_value);
    if (!Number.isFinite(width) || width <= 0)
      return;
    const base_width = placement.base_width_px || placement.width_px;
    const percent = (width / Math.max(1, base_width)) * 100;
    handle_scale_percent(placement, String(percent));
  }

  // 删除空位图块
  function handle_delete_empty_block() {
    if (placements.length === 0 && text_blocks.length === 0)
      deleteNode();
  }

  return (
    <NodeViewWrapper
      as="div"
      className="bitmap-mixed-block"
      contentEditable={false}
      data-bitmap-mixed-block="true"
      data-block-id={block_id}
      onPointerDown={handle_stage_pointer_down}
    >
      <div
        className="bitmap-stage-wrapper"
        ref={wrapper_ref}
        style={{ height: `${stage_height}px` }}
      >
        <div
          className="bitmap-stage"
          data-bitmap-stage="true"
          style={{ width: `${expected_width * scale}px`, height: `${stage_height}px` }}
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
            {text_blocks.map((block) => {
              const width_px = text_block_column_width(
                layout,
                block_id,
                block,
                columns,
                cell_width,
              );
              return (
                <BitmapEditableTextBlock
                  key={block.id}
                  block={block}
                  left_px={block.start_col * cell_width}
                  top_px={block.start_row * row_height}
                  width_px={width_px}
                  max_height_px={max_text_height_from(block.start_row)}
                  row_height={row_height}
                  focus_token={
                    focus_request?.block_id === block.id ? focus_request.token : null
                  }
                  on_change={handle_text_change}
                  on_blur={handle_text_blur}
                  on_move_cursor={handle_move_cursor}
                />
              );
            })}
            {placements.map((placement) => {
              const url = build_asset_url(placement.hash);
              const percent = placement.scale_percent
                ?? Math.round((placement.width_px / Math.max(1, placement.base_width_px || placement.width_px)) * 10000) / 100;
              const percent_text = String(Math.round(percent * 100) / 100);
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
                    width: `${placement.width_px}px`,
                    height: `${bitmap_card_height(placement.height_px)}px`,
                  }}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    const target = event.target as HTMLElement;
                    if (target.closest("button, input, textarea, select, a, video, .video-player, .bitmap-attachment-resize, .bitmap-attachment-head"))
                      return;
                    start_placement_drag(event, placement, "move");
                  }}
                >
                  <div
                    className="bitmap-attachment-head"
                    style={{ height: `${BITMAP_ATTACHMENT_INFO_HEIGHT}px` }}
                  >
                    <div
                      className="bitmap-attachment-title"
                      data-bitmap-drag-handle="true"
                      title="按住拖拽附件（占用位图任意位置）"
                      onPointerDown={(event) => start_placement_drag(event, placement, "move")}
                    >
                      <span className="bitmap-attachment-name" title={placement.name}>
                        {placement.name}
                      </span>
                      {placement.kind === "image" && url && (
                        <button
                          type="button"
                          className="bitmap-attachment-tool"
                          title="全屏查看图片"
                          data-bitmap-fullscreen="true"
                          onPointerDown={(event) => event.stopPropagation()}
                          onMouseDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            set_fullscreen_image({ src: url, name: placement.name });
                          }}
                        >
                          全屏
                        </button>
                      )}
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
                    <div
                      className="bitmap-attachment-controls"
                      onPointerDown={(event) => event.stopPropagation()}
                    >
                      <span
                        className="bitmap-attachment-field"
                        title="直接输入百分比调整附件大小比例（100 为原始大小）"
                      >
                        <input
                          key={`${placement.uid}-${percent_text}`}
                          type="number"
                          className="bitmap-attachment-percent"
                          aria-label="附件缩放百分比"
                          min={1}
                          step="any"
                          defaultValue={percent_text}
                          onPointerDown={(event) => event.stopPropagation()}
                          onMouseDown={(event) => event.stopPropagation()}
                          onClick={(event) => event.stopPropagation()}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              handle_scale_percent(placement, event.currentTarget.value);
                              event.currentTarget.blur();
                            }
                          }}
                          onBlur={(event) => {
                            const value = event.currentTarget.value;
                            if (Math.abs(Number(value) - percent) > 0.0001)
                              handle_scale_percent(placement, value);
                          }}
                        />
                        <span className="bitmap-attachment-unit">%</span>
                      </span>
                      <span
                        className="bitmap-attachment-field"
                        title="直接输入像素宽度（保持原比例）"
                      >
                        <input
                          key={`${placement.uid}-width-${Math.round(placement.width_px * 100) / 100}`}
                          type="number"
                          className="bitmap-attachment-width-input"
                          aria-label="自定义附件宽度"
                          min={1}
                          step="any"
                          defaultValue={String(Math.round(placement.width_px * 100) / 100)}
                          onPointerDown={(event) => event.stopPropagation()}
                          onMouseDown={(event) => event.stopPropagation()}
                          onClick={(event) => event.stopPropagation()}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              handle_width_px(placement, event.currentTarget.value);
                              event.currentTarget.blur();
                            }
                          }}
                          onBlur={(event) => {
                            if (Math.abs(Number(event.currentTarget.value) - placement.width_px) > 0.05)
                              handle_width_px(placement, event.currentTarget.value);
                          }}
                        />
                        <span className="bitmap-attachment-unit">px</span>
                      </span>
                      <span className="bitmap-attachment-steps">
                        <button
                          type="button"
                          className="bitmap-attachment-tool"
                          title="缩小附件（1%）"
                          onMouseDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            handle_scale_step(placement, -1);
                          }}
                        >
                          −
                        </button>
                        <button
                          type="button"
                          className="bitmap-attachment-tool"
                          title="放大附件（1%）"
                          onMouseDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            handle_scale_step(placement, 1);
                          }}
                        >
                          ＋
                        </button>
                        <button
                          type="button"
                          className="bitmap-attachment-tool"
                          title="恢复原始比例（100%）"
                          onMouseDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            handle_scale_percent(placement, "100");
                          }}
                        >
                          1:1
                        </button>
                      </span>
                    </div>
                  </div>
                  <div className="bitmap-attachment-body">
                    {placement.kind === "image" && (
                      <img src={url} alt={placement.name} draggable={false} />
                    )}
                    {placement.kind === "video" && (
                      <VideoPlayer className="bitmap-attachment-video" src={url} overlay_controls />
                    )}
                  </div>
                  <span
                    className="bitmap-attachment-resize"
                    title="按住拖拽调整附件占用尺寸"
                    data-bitmap-resize-handle="true"
                    onPointerDown={(event) => start_placement_drag(event, placement, "resize")}
                  />
                </div>
              );
            })}
            {attachment_outline.path !== "" && (
              <svg
                className="bitmap-attachment-outline"
                data-bitmap-attachment-outline="true"
                width={expected_width}
                height={Math.max(1, canvas_height)}
                viewBox={`0 0 ${expected_width} ${Math.max(1, canvas_height)}`}
                aria-hidden="true"
              >
                <path d={attachment_outline.path} />
              </svg>
            )}
            {attachment_outline.components.map((component, index) => (
              <button
                key={`${component.left}-${component.top}-${index}`}
                type="button"
                className="bitmap-attachment-menu"
                data-bitmap-limit-toggle="true"
                title="设置拖拽范围或删除特殊行全部内容"
                style={{
                  left: `${component.left}px`,
                  top: `${component.top}px`,
                }}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  open_limit_panel({
                    left: component.left * scale,
                    top: component.top * scale + 20,
                  });
                }}
              >
                <span className="bitmap-attachment-menu-bars" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      </div>
      {placements.length > 0 && limit_panel_open && limit_draft && (
        <div
          className="bitmap-limit-panel"
          data-bitmap-limit-panel="true"
          onPointerDown={(event) => event.stopPropagation()}
          style={{
            left: `${Math.max(0, Math.min(limit_panel_anchor.left, Math.max(0, stage_width - 214)))}px`,
            top: `${limit_panel_anchor.top}px`,
          }}
        >
          <label className="bitmap-limit-enable">
            <input
              type="checkbox"
              checked={limit_draft.enabled}
              onChange={(event) => update_limit_draft({ enabled: event.target.checked })}
            />
            启用拖拽范围限制
          </label>
          <div className="bitmap-limit-grid">
            <label>
              最小行
              <input
                type="number"
                min={0}
                step={1}
                value={limit_draft.min_row}
                onChange={(event) =>
                  update_limit_draft({
                    min_row: Math.max(0, Math.floor(Number(event.target.value) || 0)),
                  })
                }
              />
            </label>
            <label>
              最大行
              <input
                type="number"
                min={0}
                step={1}
                value={limit_draft.max_row}
                onChange={(event) =>
                  update_limit_draft({
                    max_row: Math.max(0, Math.floor(Number(event.target.value) || 0)),
                  })
                }
              />
            </label>
            <label>
              最小列
              <input
                type="number"
                min={0}
                max={columns - 1}
                step={1}
                value={limit_draft.min_col}
                onChange={(event) =>
                  update_limit_draft({
                    min_col: Math.max(0, Math.floor(Number(event.target.value) || 0)),
                  })
                }
              />
            </label>
            <label>
              最大列
              <input
                type="number"
                min={0}
                max={columns - 1}
                step={1}
                value={limit_draft.max_col}
                onChange={(event) =>
                  update_limit_draft({
                    max_col: Math.max(0, Math.floor(Number(event.target.value) || 0)),
                  })
                }
              />
            </label>
          </div>
          <div className="bitmap-limit-actions">
            <button
              type="button"
              className="bitmap-limit-delete"
              title="删除当前特殊位图块内全部特殊附件与文字"
              onClick={handle_clear_block_contents}
            >
              删除全部内容
            </button>
            <button type="button" className="bitmap-limit-confirm" onClick={apply_limit_panel}>
              应用
            </button>
            <button type="button" onClick={clear_limit_panel}>
              清除
            </button>
            <button type="button" onClick={() => set_limit_panel_open(false)}>
              取消
            </button>
          </div>
        </div>
      )}
      {error_text && <p className="bitmap-error">{error_text}</p>}
      {placements.length === 0 && text_blocks.length === 0 && (
        <button
          type="button"
          className="bitmap-empty-delete"
          title="删除空位图块"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={handle_delete_empty_block}
        >
          ×
        </button>
      )}
      {fullscreen_image && (
        <FullscreenImage
          src={fullscreen_image.src}
          name={fullscreen_image.name}
          on_close={() => set_fullscreen_image(null)}
        />
      )}
    </NodeViewWrapper>
  );
}

// 特殊附件位图混排块（块级原子节点，仅保存 block_id 与文字块；视觉无边框融入正文）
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
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(BitmapMixedBlockView);
  },
});
