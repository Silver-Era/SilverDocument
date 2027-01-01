// 特殊附件位图混排：数据结构、链表合并与文字避让排版纯函数

// 位图默认列数（每列 4px，总宽 640px）
export const BITMAP_DEFAULT_COLUMNS = 160;
// 位图列宽（像素）
export const BITMAP_CELL_WIDTH = 4;
// 位图行高（像素，与正文行高一致）
export const BITMAP_ROW_HEIGHT = 27;
// 特殊附件信息框高度（计入展示框总尺寸与位图占位，需与样式保持一致）
export const BITMAP_ATTACHMENT_INFO_HEIGHT = 50;

// 特殊附件卡片展示框总高度（媒体高度 + 信息框高度）
export function bitmap_card_height(height_px: number): number {
  return Math.max(1, height_px) + BITMAP_ATTACHMENT_INFO_HEIGHT;
}

// 按媒体高度计算包含信息框后的位图占用行数
export function bitmap_placement_rows(height_px: number, row_height = BITMAP_ROW_HEIGHT): number {
  return Math.max(1, Math.ceil(bitmap_card_height(height_px) / Math.max(1, row_height)));
}

// 特殊附件类型
export type SpecialAttachmentKind = "image" | "video";

// 特殊附件占位（内部标记 special: true，不在界面暴露）
export interface BitmapAttachmentPlacement {
  uid: string;
  hash: string;
  name: string;
  mime: string;
  size: number;
  ext: string;
  kind: SpecialAttachmentKind;
  special: true;
  row: number;
  col: number;
  rows: number;
  cols: number;
  width_px: number;
  height_px: number;
  // 100% 基准宽高与当前缩放百分比（支持直接输入数值调整比例）
  base_width_px: number;
  base_height_px: number;
  scale_percent: number;
}

// 文字填充起始行与文字块
export interface BitmapTextBlock {
  id: string;
  start_row: number;
  start_col: number;
  text: string;
}

// 单个位图节点（以 next_id 串成单文档内链表）
export interface BitmapNode {
  id: string;
  next_id: string | null;
  block_id: string;
  start_row: number;
  end_row: number;
  cols: number;
  // 每行占用位图，十六进制字符串，每字符 4 列
  rows: string[];
  attachments: BitmapAttachmentPlacement[];
}

// 位图块级拖拽限制框（位图格坐标，含边界）
export interface BitmapDragLimit {
  enabled: boolean;
  min_row: number;
  max_row: number;
  min_col: number;
  max_col: number;
}

// 文档级位图链表布局
export interface BitmapDocumentLayout {
  version: 1;
  cell_width: number;
  row_height: number;
  columns: number;
  head_id: string | null;
  nodes: BitmapNode[];
  drag_limits?: Record<string, BitmapDragLimit>;
}

// 排好版的单行文字
export interface BitmapLaidOutLine {
  row: number;
  col: number;
  text: string;
}

// 单个文字块的排版结果
export interface BitmapLaidOutBlock {
  id: string;
  lines: BitmapLaidOutLine[];
}

// 位图区域内文字排版结果
export interface BitmapTextLayout {
  blocks: BitmapLaidOutBlock[];
  used_rows: number;
}

// 生成唯一 ID
export function create_bitmap_id(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${random}`;
}

// 判断 MIME 是否属于特殊附件（图片/视频）
export function special_attachment_kind(mime: string): SpecialAttachmentKind | null {
  const lower = (mime || "").toLowerCase();
  if (lower.startsWith("image/"))
    return "image";
  if (lower.startsWith("video/"))
    return "video";
  return null;
}

// 创建空位图布局
export function create_empty_bitmap_layout(): BitmapDocumentLayout {
  return {
    version: 1,
    cell_width: BITMAP_CELL_WIDTH,
    row_height: BITMAP_ROW_HEIGHT,
    columns: BITMAP_DEFAULT_COLUMNS,
    head_id: null,
    nodes: [],
    drag_limits: {},
  };
}

// 将数值规范化为非负整数
function to_non_negative_int(value: unknown, fallback = 0): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0)
    return fallback;
  return Math.floor(numeric);
}

// 规范化附件占位
function normalize_placement(raw: unknown): BitmapAttachmentPlacement | null {
  if (!raw || typeof raw !== "object")
    return null;
  const record = raw as Record<string, unknown>;
  const hash = typeof record.hash === "string" ? record.hash : "";
  if (!hash)
    return null;
  const kind: SpecialAttachmentKind = record.kind === "video" ? "video" : "image";
  const mime = typeof record.mime === "string"
    ? record.mime
    : kind === "video" ? "video/mp4" : "image/*";
  const raw_cols = Math.max(1, to_non_negative_int(record.cols, 1));
  const raw_rows = Math.max(1, to_non_negative_int(record.rows, 1));
  const width_px = Math.max(1, Number(record.width_px) || raw_cols * BITMAP_CELL_WIDTH);
  const height_px = Math.max(1, Number(record.height_px) || raw_rows * BITMAP_ROW_HEIGHT);
  const base_width_px = Math.max(1, Number(record.base_width_px) || width_px);
  const base_height_px = Math.max(1, Number(record.base_height_px) || height_px);
  const scale_percent = Number.isFinite(Number(record.scale_percent)) && Number(record.scale_percent) > 0
    ? Math.round(Number(record.scale_percent) * 100) / 100
    : Math.round((width_px / base_width_px) * 10000) / 100;
  const rows = Math.max(1, to_non_negative_int(record.rows, bitmap_placement_rows(height_px)));
  const cols = Math.max(1, to_non_negative_int(record.cols, Math.ceil(width_px / BITMAP_CELL_WIDTH)));
  return {
    uid: typeof record.uid === "string" && record.uid
      ? record.uid
      : create_bitmap_id("att"),
    hash,
    name: typeof record.name === "string" && record.name ? record.name : "未命名附件",
    mime,
    size: to_non_negative_int(record.size, 0),
    ext: typeof record.ext === "string" ? record.ext : "",
    kind,
    special: true,
    row: to_non_negative_int(record.row, 0),
    col: to_non_negative_int(record.col, 0),
    rows,
    cols,
    width_px,
    height_px,
    base_width_px,
    base_height_px,
    scale_percent,
  };
}

// 规范化拖拽限制框映射（只保留仍存在特殊附件的位图块）
function normalize_drag_limits(
  raw: unknown,
  columns: number,
  active_block_ids: Set<string>,
): Record<string, BitmapDragLimit> {
  const result: Record<string, BitmapDragLimit> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return result;
  for (const [block_id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!block_id || !active_block_ids.has(block_id))
      continue;
    if (!value || typeof value !== "object" || Array.isArray(value))
      continue;
    const record = value as Record<string, unknown>;
    const min_row = Math.max(0, to_non_negative_int(record.min_row, 0));
    const max_row = Math.max(min_row, to_non_negative_int(record.max_row, min_row));
    const min_col = Math.min(columns - 1, Math.max(0, to_non_negative_int(record.min_col, 0)));
    const max_col = Math.min(columns - 1, Math.max(min_col, to_non_negative_int(record.max_col, min_col)));
    result[block_id] = {
      enabled: Boolean(record.enabled),
      min_row,
      max_row,
      min_col,
      max_col,
    };
  }
  return result;
}

// 将附件占位按位图块分组，并仅合并特殊行有重叠的占位为同一节点
function group_placements_into_nodes(
  entries: { block_id: string; placement: BitmapAttachmentPlacement }[],
  columns: number,
): BitmapNode[] {
  const groups = new Map<string, BitmapAttachmentPlacement[]>();
  for (const entry of entries) {
    const list = groups.get(entry.block_id) ?? [];
    list.push(entry.placement);
    groups.set(entry.block_id, list);
  }
  const nodes: BitmapNode[] = [];
  for (const [block_id, placements] of groups.entries()) {
    const sorted = [...placements].sort(
      (left, right) =>
        left.row - right.row ||
        left.col - right.col ||
        left.uid.localeCompare(right.uid),
    );
    let current: BitmapAttachmentPlacement[] = [];
    let current_end = -1;
    const flush = () => {
      if (current.length === 0)
        return;
      const start_row = Math.min(...current.map((item) => item.row));
      const end_row = Math.max(
        ...current.map((item) => item.row + Math.max(1, item.rows) - 1),
      );
      nodes.push({
        id: `bitmap_${block_id || "block"}_${start_row}_${end_row}`,
        next_id: null,
        block_id,
        start_row,
        end_row,
        cols: columns,
        rows: build_rows_for_placements(current, start_row, end_row, columns),
        attachments: current.map((item) => ({ ...item })),
      });
    };
    for (const placement of sorted) {
      const start = placement.row;
      const end = placement.row + Math.max(1, placement.rows) - 1;
      // 只有占用行真正重叠才合并；相邻或间隔的普通行不并入同一特殊位图
      if (current.length > 0 && start <= current_end) {
        current.push(placement);
        current_end = Math.max(current_end, end);
      } else {
        flush();
        current = [placement];
        current_end = end;
      }
    }
    flush();
  }
  nodes.sort(
    (left, right) =>
      left.start_row - right.start_row ||
      left.block_id.localeCompare(right.block_id) ||
      left.id.localeCompare(right.id),
  );
  return nodes;
}

// 由占位重建全部位图节点链表（自动剔除空行/陈旧占用并保留有效拖拽限制）
function rebuild_layout_from_entries(
  layout: BitmapDocumentLayout,
  entries: { block_id: string; placement: BitmapAttachmentPlacement }[],
): BitmapDocumentLayout {
  const nodes = group_placements_into_nodes(entries, layout.columns);
  const relinked = relink_nodes(nodes);
  const active_blocks = new Set(nodes.map((node) => node.block_id));
  const drag_limits: Record<string, BitmapDragLimit> = {};
  for (const [block_id, limit] of Object.entries(layout.drag_limits ?? {})) {
    if (active_blocks.has(block_id))
      drag_limits[block_id] = limit;
  }
  return {
    ...layout,
    head_id: relinked.head_id,
    nodes: relinked.nodes,
    drag_limits,
  };
}

// 规范化文档位图布局：只由当前附件占位推导特殊行与位图链表
export function normalize_bitmap_layout(raw: unknown): BitmapDocumentLayout {
  const base = create_empty_bitmap_layout();
  if (!raw || typeof raw !== "object")
    return base;
  const record = raw as Record<string, unknown>;
  const columns = Math.max(
    16,
    to_non_negative_int(record.columns, BITMAP_DEFAULT_COLUMNS),
  );
  const entries: { block_id: string; placement: BitmapAttachmentPlacement }[] = [];
  if (Array.isArray(record.nodes)) {
    for (const item of record.nodes) {
      if (!item || typeof item !== "object")
        continue;
      const node = item as Record<string, unknown>;
      const block_id = typeof node.block_id === "string" ? node.block_id : "";
      const attachments = Array.isArray(node.attachments) ? node.attachments : [];
      for (const raw_placement of attachments) {
        const placement = normalize_placement(raw_placement);
        if (!placement)
          continue;
        entries.push({
          block_id,
          placement: normalize_placement_grid(placement, columns),
        });
      }
    }
  }
  const nodes = group_placements_into_nodes(entries, columns);
  const relinked = relink_nodes(nodes);
  const active_block_ids = new Set(nodes.map((node) => node.block_id));
  const drag_limits = normalize_drag_limits(record.drag_limits, columns, active_block_ids);
  return {
    version: 1,
    cell_width: Math.max(1, Number(record.cell_width) || BITMAP_CELL_WIDTH),
    row_height: Math.max(1, Number(record.row_height) || BITMAP_ROW_HEIGHT),
    columns,
    head_id: relinked.head_id,
    nodes: relinked.nodes,
    drag_limits,
  };
}

// 规范化文字块列表
export function normalize_bitmap_text_blocks(raw: unknown): BitmapTextBlock[] {
  if (!Array.isArray(raw))
    return [];
  const blocks: BitmapTextBlock[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object")
      continue;
    const record = item as Record<string, unknown>;
    blocks.push({
      id: typeof record.id === "string" && record.id
        ? record.id
        : create_bitmap_id("text"),
      start_row: to_non_negative_int(record.start_row, 0),
      start_col: to_non_negative_int(record.start_col, 0),
      text: typeof record.text === "string" ? record.text : "",
    });
  }
  return blocks;
}

// 读取位图行中指定列的占用状态
export function bitmap_get_bit(row: string, col: number): boolean {
  if (col < 0)
    return false;
  const index = col >> 2;
  if (index >= row.length)
    return false;
  const nibble = parseInt(row[index], 16);
  if (Number.isNaN(nibble))
    return false;
  const shift = (3 - (col & 3)) * 1;
  return ((nibble >> shift) & 1) === 1;
}

// 设置位图行中指定列占用状态，返回新字符串
export function bitmap_set_bit(row: string, col: number, value: boolean): string {
  if (col < 0)
    return row;
  const index = col >> 2;
  const padded = row.padEnd(index + 1, "0").split("");
  const current = parseInt(padded[index] || "0", 16) || 0;
  const bit = 1 << ((3 - (col & 3)) * 1);
  const next = value ? current | bit : current & ~bit;
  padded[index] = (next & 0xf).toString(16);
  return padded.join("");
}

// 生成空位图行
export function create_empty_row(cols: number): string {
  return "0".repeat(Math.max(1, Math.ceil(cols / 4)));
}

// 读取行占用位，返回该行全部占用单元格集合
export function row_occupied_cells(row: string, cols: number): Set<number> {
  const cells = new Set<number>();
  for (let col = 0; col < cols; col += 1) {
    if (bitmap_get_bit(row, col))
      cells.add(col);
  }
  return cells;
}

// 向位图行写入一个矩形占用区域
export function set_row_rect(row: string, start_col: number, span: number, cols: number): string {
  let output = row.padEnd(Math.max(1, Math.ceil(cols / 4)), "0");
  for (let offset = 0; offset < span; offset += 1) {
    const col = start_col + offset;
    if (col >= 0 && col < cols)
      output = bitmap_set_bit(output, col, true);
  }
  return output;
}

// 将两个位图行按位或合并
export function merge_bitmap_rows(first: string, second: string, cols: number): string {
  const length = Math.max(1, Math.ceil(cols / 4));
  const a = first.padEnd(length, "0");
  const b = second.padEnd(length, "0");
  let output = "";
  for (let index = 0; index < length; index += 1) {
    const merged = (parseInt(a[index] || "0", 16) || 0) | (parseInt(b[index] || "0", 16) || 0);
    output += (merged & 0xf).toString(16);
  }
  return output;
}

// 根据附件占位建立单行位图数组
function build_rows_for_placements(
  placements: BitmapAttachmentPlacement[],
  start_row: number,
  end_row: number,
  cols: number,
): string[] {
  const rows: string[] = [];
  for (let row_index = start_row; row_index <= end_row; row_index += 1) {
    let bitmap_row = create_empty_row(cols);
    for (const placement of placements) {
      if (row_index < placement.row || row_index >= placement.row + placement.rows)
        continue;
      bitmap_row = set_row_rect(bitmap_row, placement.col, placement.cols, cols);
    }
    rows.push(bitmap_row);
  }
  return rows;
}

// 规范化附件占位范围（至少 1 行 1 列，位置非负）
export function normalize_placement_grid(
  placement: BitmapAttachmentPlacement,
  columns: number,
): BitmapAttachmentPlacement {
  const rows = Math.max(1, Math.floor(placement.rows));
  const cols = Math.max(1, Math.min(columns, Math.floor(placement.cols)));
  const max_col = Math.max(0, columns - cols);
  return {
    ...placement,
    special: true,
    row: Math.max(0, Math.floor(placement.row)),
    col: Math.max(0, Math.min(max_col, Math.floor(placement.col))),
    rows,
    cols,
  };
}

// 根据像素尺寸与位置构造特殊附件占位
export function create_special_placement(input: {
  hash: string;
  name: string;
  mime: string;
  size: number;
  ext: string;
  kind: SpecialAttachmentKind;
  x_px: number;
  y_px: number;
  width_px: number;
  height_px: number;
  uid?: string;
  columns?: number;
}): BitmapAttachmentPlacement {
  const columns = input.columns ?? BITMAP_DEFAULT_COLUMNS;
  const width_px = Math.max(16, input.width_px);
  const height_px = Math.max(16, input.height_px);
  const cols = Math.max(1, Math.min(columns, Math.ceil(width_px / BITMAP_CELL_WIDTH)));
  const rows = bitmap_placement_rows(height_px);
  return normalize_placement_grid(
    {
      uid: input.uid || create_bitmap_id("att"),
      hash: input.hash,
      name: input.name,
      mime: input.mime,
      size: input.size,
      ext: input.ext,
      kind: input.kind,
      special: true,
      row: Math.floor(Math.max(0, input.y_px) / BITMAP_ROW_HEIGHT),
      col: Math.floor(Math.max(0, input.x_px) / BITMAP_CELL_WIDTH),
      rows,
      cols,
      width_px,
      height_px,
      base_width_px: width_px,
      base_height_px: height_px,
      scale_percent: 100,
    },
    columns,
  );
}

// 重新计算节点位图（严格由节点内当前附件占位推导，不保留陈旧占用行）
export function rebuild_bitmap_node(
  node: BitmapNode,
  columns: number,
): BitmapNode {
  if (node.attachments.length === 0) {
    return { ...node, start_row: 0, end_row: -1, rows: [], cols: columns };
  }
  const start_row = Math.min(...node.attachments.map((item) => item.row));
  const end_row = Math.max(
    ...node.attachments.map((item) => item.row + Math.max(1, item.rows) - 1),
  );
  const rows = build_rows_for_placements(node.attachments, start_row, end_row, columns);
  return { ...node, start_row, end_row, cols: columns, rows };
}

// 将节点数组按链表节点顺序重新串联并返回头节点
function relink_nodes(nodes: BitmapNode[]): { nodes: BitmapNode[]; head_id: string | null } {
  const ordered = nodes.map((node, index) => ({
    ...node,
    next_id: index + 1 < nodes.length ? nodes[index + 1].id : null,
  }));
  return { nodes: ordered, head_id: ordered[0]?.id ?? null };
}

// 查找一个矩形区域在现有位图中不重叠的自动放置位置
export function find_free_bitmap_placement(
  layout: BitmapDocumentLayout,
  block_id: string,
  cols: number,
  rows: number,
): { row: number; col: number } {
  const columns = layout.columns;
  const occupied = build_block_occupancy_rows(layout, block_id, columns);
  const fits = (start_row: number, start_col: number): boolean => {
    if (start_col + cols > columns)
      return false;
    for (let row = start_row; row < start_row + rows; row += 1) {
      const line = occupied.get(row);
      if (!line || line.size === 0)
        continue;
      const bit_row = convert_cells_to_bitmap_row(line, columns);
      for (let col = start_col; col < start_col + cols; col += 1) {
        if (bitmap_get_bit(bit_row, col))
          return false;
      }
    }
    return true;
  };
  // 先按行扫描左对齐位置
  let max_row = 0;
  for (const node of layout.nodes) {
    if (node.block_id === block_id)
      max_row = Math.max(max_row, node.end_row + 1);
  }
  const search_rows = Math.max(1, max_row + rows + 4);
  for (let row = 0; row <= search_rows; row += 1) {
    for (let col = 0; col + cols <= columns; col += 1) {
      if (fits(row, col))
        return { row, col };
    }
  }
  return { row: Math.max(0, max_row), col: 0 };
}

// 将单元格集合转回位图行
function convert_cells_to_bitmap_row(cells: Set<number>, cols: number): string {
  let row = create_empty_row(cols);
  for (const col of cells) {
    row = set_row_rect(row, col, 1, cols);
  }
  return row;
}

// 读取同文档某位图块的全部占用网格（合并所有节点的位图行）
export function build_block_occupancy_rows(
  layout: BitmapDocumentLayout,
  block_id: string,
  columns = layout.columns,
): Map<number, Set<number>> {
  const result = new Map<number, Set<number>>();
  for (const node of layout.nodes) {
    if (block_id && node.block_id !== block_id)
      continue;
    for (let offset = 0; offset < node.rows.length; offset += 1) {
      const row_index = node.start_row + offset;
      const cells = row_occupied_cells(node.rows[offset], columns);
      if (cells.size === 0)
        continue;
      const existing = result.get(row_index) ?? new Set<number>();
      for (const col of cells)
        existing.add(col);
      result.set(row_index, existing);
    }
  }
  return result;
}

// 行范围是否重叠（仅用于判断特殊行重叠，不跨越普通空行合并）
function row_ranges_overlap(a_start: number, a_end: number, b_start: number, b_end: number): boolean {
  return a_start <= b_end && b_start <= a_end;
}

// 读取区块内全部占位条目
function layout_placement_entries(
  layout: BitmapDocumentLayout,
): { block_id: string; placement: BitmapAttachmentPlacement }[] {
  const entries: { block_id: string; placement: BitmapAttachmentPlacement }[] = [];
  for (const node of layout.nodes) {
    for (const placement of node.attachments)
      entries.push({ block_id: node.block_id, placement: { ...placement } });
  }
  return entries;
}

// 向链表插入新特殊附件：仅与同一位图块且特殊行有重叠的节点合并；空行不位图化
export function insert_special_attachment(
  layout: BitmapDocumentLayout,
  block_id: string,
  raw_placement: BitmapAttachmentPlacement,
): { layout: BitmapDocumentLayout; node_id: string; merged_count: number } {
  const normalized = normalize_bitmap_layout(layout);
  const columns = normalized.columns;
  const placement = normalize_placement_grid(raw_placement, columns);
  const placement_end = placement.row + placement.rows - 1;
  const merged_count = normalized.nodes.filter(
    (node) =>
      node.block_id === block_id &&
      row_ranges_overlap(node.start_row, node.end_row, placement.row, placement_end),
  ).length;
  const entries = layout_placement_entries(normalized);
  entries.push({ block_id, placement });
  const next_layout = rebuild_layout_from_entries(normalized, entries);
  const node_id = next_layout.nodes.find(
    (node) => node.block_id === block_id && node.attachments.some((item) => item.uid === placement.uid),
  )?.id ?? "";
  return { layout: next_layout, node_id, merged_count };
}

// 从布局中移除指定特殊附件占位（旧占用行随重算自动回收，空节点移除）
export function remove_special_attachment(
  layout: BitmapDocumentLayout,
  uid: string,
): BitmapDocumentLayout {
  const normalized = normalize_bitmap_layout(layout);
  const entries = layout_placement_entries(normalized).filter(
    (entry) => entry.placement.uid !== uid,
  );
  return rebuild_layout_from_entries(normalized, entries);
}

// 清空指定位图块的全部特殊附件（旧占用行、空节点与拖拽限制自动回收）
export function clear_block_special_attachments(
  layout: BitmapDocumentLayout,
  block_id: string,
): BitmapDocumentLayout {
  const normalized = normalize_bitmap_layout(layout);
  const entries = layout_placement_entries(normalized).filter(
    (entry) => entry.block_id !== block_id,
  );
  return rebuild_layout_from_entries(normalized, entries);
}

// 更新指定附件的占位（拖拽/缩放后重新推导特殊行并仅合并重叠位图）
export function update_special_attachment(
  layout: BitmapDocumentLayout,
  uid: string,
  next_placement: BitmapAttachmentPlacement,
): BitmapDocumentLayout {
  const normalized = normalize_bitmap_layout(layout);
  const columns = normalized.columns;
  const existing_entry = layout_placement_entries(normalized).find(
    (entry) => entry.placement.uid === uid,
  );
  const block_id = existing_entry?.block_id ?? "";
  const entries = layout_placement_entries(normalized).filter(
    (entry) => entry.placement.uid !== uid,
  );
  entries.push({
    block_id,
    placement: normalize_placement_grid({ ...next_placement, uid }, columns),
  });
  return rebuild_layout_from_entries(normalized, entries);
}

// 读取位图块拖拽限制框
export function get_bitmap_drag_limit(
  layout: BitmapDocumentLayout,
  block_id: string,
): BitmapDragLimit | null {
  const limit = layout.drag_limits?.[block_id];
  return limit ? { ...limit } : null;
}

// 设置/清除位图块拖拽限制框
export function set_bitmap_drag_limit(
  layout: BitmapDocumentLayout,
  block_id: string,
  limit: BitmapDragLimit | null,
): BitmapDocumentLayout {
  const next_limits = { ...(layout.drag_limits ?? {}) };
  if (limit) {
    const min_row = Math.max(0, Math.floor(limit.min_row));
    const max_row = Math.max(min_row, Math.floor(limit.max_row));
    const min_col = Math.min(layout.columns - 1, Math.max(0, Math.floor(limit.min_col)));
    const max_col = Math.min(layout.columns - 1, Math.max(min_col, Math.floor(limit.max_col)));
    next_limits[block_id] = {
      enabled: Boolean(limit.enabled),
      min_row,
      max_row,
      min_col,
      max_col,
    };
  } else {
    delete next_limits[block_id];
  }
  return { ...layout, drag_limits: next_limits };
}

// 拖拽限制框：仅约束位置（保持附件尺寸不变）
export function clamp_placement_move_to_limit(
  placement: BitmapAttachmentPlacement,
  limit: BitmapDragLimit | null,
  columns: number,
): BitmapAttachmentPlacement {
  const base = normalize_placement_grid(placement, columns);
  if (!limit?.enabled)
    return base;
  const max_start_row = Math.max(limit.min_row, limit.max_row - base.rows + 1);
  const max_start_col = Math.max(limit.min_col, limit.max_col - base.cols + 1);
  return {
    ...base,
    row: Math.max(limit.min_row, Math.min(max_start_row, base.row)),
    col: Math.max(limit.min_col, Math.min(max_start_col, base.col)),
  };
}

// 拖拽限制框：缩放时将附件限制在框内并保持等比例、位置不越界
export function clamp_placement_resize_to_limit(
  placement: BitmapAttachmentPlacement,
  limit: BitmapDragLimit | null,
  layout: BitmapDocumentLayout,
): BitmapAttachmentPlacement {
  const columns = layout.columns;
  let next = normalize_placement_grid(placement, columns);
  if (!limit?.enabled)
    return next;
  const max_cols = Math.max(1, limit.max_col - limit.min_col + 1);
  const max_rows = Math.max(1, limit.max_row - limit.min_row + 1);
  const row_height = layout.row_height || BITMAP_ROW_HEIGHT;
  if (next.cols > max_cols || next.rows > max_rows) {
    const width_limit = max_cols * (layout.cell_width || BITMAP_CELL_WIDTH);
    // 限制框高度包含信息框，媒体可用高度需先扣除信息框高度
    const max_media_height = Math.max(1, max_rows * row_height - BITMAP_ATTACHMENT_INFO_HEIGHT);
    const ratio = Math.min(
      1,
      width_limit / Math.max(1, next.width_px),
      max_media_height / Math.max(1, next.height_px),
    );
    const width_px = Math.max(1, next.width_px * ratio);
    const height_px = Math.max(1, next.height_px * ratio);
    next = {
      ...next,
      width_px,
      height_px,
      cols: Math.max(1, Math.min(max_cols, Math.ceil(width_px / (layout.cell_width || BITMAP_CELL_WIDTH)))),
      rows: Math.max(1, Math.min(max_rows, bitmap_placement_rows(height_px, row_height))),
      scale_percent: Math.round((width_px / Math.max(1, next.base_width_px)) * 10000) / 100,
    };
  }
  return clamp_placement_move_to_limit(next, limit, columns);
}

// 查找附件所在节点
export function find_attachment_node(
  layout: BitmapDocumentLayout,
  uid: string,
): BitmapNode | null {
  return layout.nodes.find((node) => node.attachments.some((item) => item.uid === uid)) ?? null;
}

// 查找附件占位
export function find_attachment_placement(
  layout: BitmapDocumentLayout,
  uid: string,
): BitmapAttachmentPlacement | null {
  for (const node of layout.nodes) {
    const found = node.attachments.find((item) => item.uid === uid);
    if (found)
      return found;
  }
  return null;
}

// 链表中全部特殊附件占位（按链表顺序）
export function list_special_placements(layout: BitmapDocumentLayout): BitmapAttachmentPlacement[] {
  return layout.nodes.flatMap((node) => node.attachments);
}

// 计算位图块最大占用行号 + 1
export function bitmap_block_row_count(layout: BitmapDocumentLayout, block_id: string): number {
  let max_row = -1;
  for (const node of layout.nodes) {
    if (block_id && node.block_id !== block_id)
      continue;
    max_row = Math.max(max_row, node.end_row);
  }
  return max_row + 1;
}

// 位图块当前真正被特殊附件占用的特殊行集合（不含相邻空行/普通行）
export function bitmap_block_special_rows(
  layout: BitmapDocumentLayout,
  block_id: string,
  columns = layout.columns,
): Set<number> {
  const rows = new Set<number>();
  for (const node of layout.nodes) {
    if (block_id && node.block_id !== block_id)
      continue;
    for (let offset = 0; offset < node.rows.length; offset += 1) {
      if (row_occupied_cells(node.rows[offset], columns).size > 0)
        rows.add(node.start_row + offset);
    }
  }
  return rows;
}

// 测量文本宽度的回调（返回列数）
export type MeasureTextColumns = (text: string) => number;

// 默认字符宽度估算：CJK/全角字符约 4 列，ASCII 约 2 列
export function estimate_text_columns(text: string, cell_width: number): number {
  let total_px = 0;
  for (const ch of Array.from(text)) {
    const code = ch.codePointAt(0) ?? 0;
    // 全角/CJK 按两倍字符宽度估算
    const wide = code > 0x2e7f || (code >= 0xff00 && code <= 0xffef);
    total_px += wide ? 15 : 7.5;
  }
  return Math.ceil(total_px / Math.max(1, cell_width));
}

// 计算单行空闲分段（[start,end) 闭开区间）
export function row_free_segments(occupied: Set<number>, columns: number): { start: number; end: number }[] {
  const segments: { start: number; end: number }[] = [];
  let cursor = 0;
  while (cursor < columns) {
    while (cursor < columns && occupied.has(cursor))
      cursor += 1;
    if (cursor >= columns)
      break;
    const start = cursor;
    while (cursor < columns && !occupied.has(cursor))
      cursor += 1;
    segments.push({ start, end: cursor });
  }
  return segments;
}

// 方向键移动空起点文字块的方向
export type BitmapCursorDirection = "left" | "right" | "up" | "down";

// 读取某行某列所在空闲分段（不包含附件占用列）
export function row_free_segment_at(
  occupied: Set<number>,
  col: number,
  columns: number,
): { start: number; end: number } | null {
  return row_free_segments(occupied, columns).find(
    (segment) => col >= segment.start && col < segment.end,
  ) ?? null;
}

// 读取布局中某特殊行某列所在空闲分段
export function bitmap_row_free_segment(
  layout: BitmapDocumentLayout,
  block_id: string,
  row: number,
  col: number,
  columns = layout.columns,
): { start: number; end: number } | null {
  const occupancy = build_block_occupancy_rows(layout, block_id, columns);
  return row_free_segment_at(occupancy.get(row) ?? new Set<number>(), col, columns);
}

// 查找同一特殊行同一空闲分段内的已有文字块（默认只匹配非空文字块）
export function find_row_space_text_block(
  layout: BitmapDocumentLayout,
  block_id: string,
  text_blocks: BitmapTextBlock[],
  row: number,
  col: number,
  columns = layout.columns,
  options: { exclude_id?: string; include_empty?: boolean } = {},
): { block: BitmapTextBlock; segment: { start: number; end: number } } | null {
  const occupancy = build_block_occupancy_rows(layout, block_id, columns);
  const segment = row_free_segment_at(occupancy.get(row) ?? new Set<number>(), col, columns);
  if (!segment)
    return null;
  const candidates = text_blocks.filter(
    (block) =>
      block.id !== options.exclude_id &&
      block.start_row === row &&
      block.start_col >= segment.start &&
      block.start_col < segment.end &&
      (options.include_empty === true || block.text.trim() !== ""),
  );
  if (candidates.length === 0)
    return null;
  // 同分段存在多个历史文字块时优先返回非空块
  const preferred = candidates.find((block) => block.text.trim() !== "") ?? candidates[0];
  return { block: preferred, segment };
}

// 计算空起点文字块按方向键移动后的目标位置；无合法目标返回 null
export function move_bitmap_empty_cursor(
  layout: BitmapDocumentLayout,
  block_id: string,
  text_blocks: BitmapTextBlock[],
  moving_id: string,
  direction: BitmapCursorDirection,
  columns = layout.columns,
): { row: number; col: number } | null {
  const moving = text_blocks.find((block) => block.id === moving_id);
  if (!moving || moving.text.trim() !== "")
    return null;
  const occupancy = build_block_occupancy_rows(layout, block_id, columns);
  const current_segment = row_free_segment_at(
    occupancy.get(moving.start_row) ?? new Set<number>(),
    moving.start_col,
    columns,
  );
  if (!current_segment)
    return null;
  if (direction === "left" || direction === "right") {
    // 左右按 1 位图列移动，限定在当前空闲分段内
    const next_col = moving.start_col + (direction === "left" ? -1 : 1);
    if (next_col < current_segment.start || next_col >= current_segment.end)
      return null;
    const occupied = find_row_space_text_block(
      layout,
      block_id,
      text_blocks,
      moving.start_row,
      next_col,
      columns,
      { exclude_id: moving_id },
    );
    if (occupied)
      return null;
    return { row: moving.start_row, col: next_col };
  }
  // 上下跳到相邻特殊行同列，跳过普通行与同列不可落位（占用/已有非空文字）的特殊行
  const special_rows = [...bitmap_block_special_rows(layout, block_id, columns)].sort(
    (left, right) => left - right,
  );
  const current_index = special_rows.indexOf(moving.start_row);
  if (current_index < 0)
    return null;
  const step = direction === "up" ? -1 : 1;
  for (let index = current_index + step; index >= 0 && index < special_rows.length; index += step) {
    const target_row = special_rows[index];
    const target_segment = row_free_segment_at(
      occupancy.get(target_row) ?? new Set<number>(),
      moving.start_col,
      columns,
    );
    if (!target_segment)
      continue;
    const occupied = find_row_space_text_block(
      layout,
      block_id,
      text_blocks,
      target_row,
      moving.start_col,
      columns,
      { exclude_id: moving_id },
    );
    if (occupied)
      continue;
    return { row: target_row, col: moving.start_col };
  }
  return null;
}

// 在空闲分段中选择文字续行所在分段：优先包含 lane_col 的分段，否则其右侧最近分段，再否则最左分段
function pick_segment_for_lane(
  segments: { start: number; end: number }[],
  lane_col: number,
): { start: number; end: number } | null {
  if (segments.length === 0)
    return null;
  const containing = segments.find((segment) => lane_col >= segment.start && lane_col < segment.end);
  if (containing)
    return containing;
  const right = segments.find((segment) => segment.start >= lane_col);
  if (right)
    return right;
  return segments[0];
}

// 在列范围 [start, end) 内尽量放入字符，返回可放入文本与占用列数
function fit_text_to_segment(
  segment: { start: number; end: number },
  characters: string[],
  start_index: number,
  measure: MeasureTextColumns,
): { text: string; next_index: number; width_cols: number } {
  let text = "";
  let width = 0;
  let index = start_index;
  while (index < characters.length) {
    const ch = characters[index];
    if (ch === "\n")
      break;
    const char_width = Math.max(1, measure(ch));
    if (width + char_width > segment.end - segment.start)
      break;
    text += ch;
    width += char_width;
    index += 1;
  }
  return { text, next_index: index, width_cols: width };
}

// 按位图占用网格排版多个文字块（逐行避让附件与已排文字，多起始行互不覆盖）
export function layout_bitmap_text_blocks(
  layout: BitmapDocumentLayout,
  block_id: string,
  text_blocks: BitmapTextBlock[],
  columns: number,
  measure?: MeasureTextColumns,
): BitmapTextLayout {
  const measure_cols: MeasureTextColumns = measure
    ?? ((text: string) => estimate_text_columns(text, layout.cell_width));
  const occupancy = build_block_occupancy_rows(layout, block_id, columns);
  // 仅当前被特殊附件占用的行才是特殊行；文字不得扩充到相邻普通行
  const special_rows = new Set<number>(occupancy.keys());
  // 复制占用集合用于分配文字单元格
  const working = new Map<number, Set<number>>();
  for (const [row, cells] of occupancy.entries())
    working.set(row, new Set(cells));
  const get_row = (row: number): Set<number> => {
    let cells = working.get(row);
    if (!cells) {
      cells = new Set<number>();
      working.set(row, cells);
    }
    return cells;
  };
  const results: BitmapLaidOutBlock[] = [];
  let used_rows = bitmap_block_row_count(layout, block_id);
  // 以起始行、起始列顺序依次排版，保证已有文字先占位
  const ordered_blocks = [...text_blocks].sort(
    (left, right) => left.start_row - right.start_row || left.start_col - right.start_col,
  );
  for (const block of ordered_blocks) {
    const lines: BitmapLaidOutLine[] = [];
    const characters = Array.from(block.text);
    let index = 0;
    let row = Math.max(0, Math.floor(block.start_row));
    let first_line = true;
    const lane_col = Math.max(0, Math.min(columns - 1, Math.floor(block.start_col)));
    // 空文字块也记录起始行，供界面显示标记
    while (index < characters.length) {
      if (!special_rows.has(row))
        break;
      // 跳过换行符
      if (characters[index] === "\n") {
        index += 1;
        row += 1;
        first_line = false;
        continue;
      }
      const row_occupied = get_row(row);
      const segments = row_free_segments(row_occupied, columns);
      let segment: { start: number; end: number } | null = null;
      let line_start_col = 0;
      if (first_line) {
        // 起始行：定位到起始列所在分段，允许自由缩进
        const preferred = segments.find(
          (item) => lane_col >= item.start && lane_col <= item.end,
        ) ?? pick_segment_for_lane(segments, lane_col);
        if (preferred && preferred.end > preferred.start) {
          segment = preferred;
          line_start_col = Math.max(preferred.start, lane_col);
        }
      } else {
        const preferred = pick_segment_for_lane(segments, lane_col);
        if (preferred && preferred.end > preferred.start) {
          segment = preferred;
          line_start_col = preferred.start;
        }
      }
      if (!segment || line_start_col >= segment.end) {
        row += 1;
        first_line = false;
        continue;
      }
      const available = { start: line_start_col, end: segment.end };
      const fitted = fit_text_to_segment(available, characters, index, measure_cols);
      if (fitted.text.length === 0) {
        // 该分段放不下一个字符，换到下一行
        row += 1;
        first_line = false;
        continue;
      }
      lines.push({ row, col: line_start_col, text: fitted.text });
      // 占用已排文字单元格，避免后续文字块重叠
      const occupied_row = get_row(row);
      for (let col = line_start_col; col < line_start_col + fitted.width_cols; col += 1)
        occupied_row.add(col);
      used_rows = Math.max(used_rows, row + 1);
      index = fitted.next_index;
      first_line = false;
      // 文字块尚未结束但当前行已满则换到下一行
      if (index < characters.length && characters[index] !== "\n")
        row += 1;
    }
    // 空文字块仍记录起始行（用于定位起始标记与编辑）
    if (lines.length === 0) {
      used_rows = Math.max(used_rows, Math.max(0, block.start_row) + 1);
    }
    results.push({ id: block.id, lines });
  }
  return { blocks: results, used_rows };
}

// 计算文字块起始行在无占用时的默认缩进（保持用户选中列）
export function clamp_text_block_position(
  block: BitmapTextBlock,
  columns: number,
): BitmapTextBlock {
  return {
    ...block,
    start_row: Math.max(0, Math.floor(block.start_row)),
    start_col: Math.max(0, Math.min(Math.max(0, columns - 1), Math.floor(block.start_col))),
  };
}

// 附件卡片矩形（逻辑像素坐标）
export interface BitmapBorderRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

// 合并后的特殊附件外轮廓与连通区域边界
export interface BitmapAttachmentOutline {
  path: string;
  components: BitmapBorderRect[];
  segments: { x1: number; y1: number; x2: number; y2: number }[];
}

// 将多个矩形并集转换为连续线性外轮廓与连通分量（用于多附件边框合并）
export function build_attachment_union_outline(
  rectangles: BitmapBorderRect[],
): BitmapAttachmentOutline {
  const valid = rectangles.filter(
    (rect) => rect.right > rect.left && rect.bottom > rect.top,
  );
  if (valid.length === 0)
    return { path: "", components: [], segments: [] };
  const xs = [...new Set(valid.flatMap((rect) => [rect.left, rect.right]))].sort((a, b) => a - b);
  const ys = [...new Set(valid.flatMap((rect) => [rect.top, rect.bottom]))].sort((a, b) => a - b);
  const nx = xs.length - 1;
  const ny = ys.length - 1;
  // 以坐标压缩网格判断每个小矩形是否被附件卡片覆盖
  const covered: boolean[][] = [];
  for (let iy = 0; iy < ny; iy += 1) {
    const row: boolean[] = [];
    for (let ix = 0; ix < nx; ix += 1) {
      const cell_left = xs[ix];
      const cell_right = xs[ix + 1];
      const cell_top = ys[iy];
      const cell_bottom = ys[iy + 1];
      row.push(
        valid.some(
          (rect) =>
            rect.left <= cell_left &&
            rect.right >= cell_right &&
            rect.top <= cell_top &&
            rect.bottom >= cell_bottom,
        ),
      );
    }
    covered.push(row);
  }
  const is_covered = (ix: number, iy: number): boolean =>
    ix >= 0 && ix < nx && iy >= 0 && iy < ny && covered[iy][ix];
  // 收集覆盖区域与非覆盖区域交界的边界线段
  const horizontal = new Map<number, { start: number; end: number }[]>();
  const vertical = new Map<number, { start: number; end: number }[]>();
  const add_segment = (
    map: Map<number, { start: number; end: number }[]>,
    key: number,
    start: number,
    end: number,
  ) => {
    const list = map.get(key) ?? [];
    list.push({ start, end });
    map.set(key, list);
  };
  for (let iy = 0; iy < ny; iy += 1) {
    for (let ix = 0; ix < nx; ix += 1) {
      if (!covered[iy][ix])
        continue;
      const left = xs[ix];
      const right = xs[ix + 1];
      const top = ys[iy];
      const bottom = ys[iy + 1];
      if (!is_covered(ix, iy - 1))
        add_segment(horizontal, top, left, right);
      if (!is_covered(ix, iy + 1))
        add_segment(horizontal, bottom, left, right);
      if (!is_covered(ix - 1, iy))
        add_segment(vertical, left, top, bottom);
      if (!is_covered(ix + 1, iy))
        add_segment(vertical, right, top, bottom);
    }
  }
  // 合并同一直线上相邻或重叠的边界区间
  const merge_intervals = (intervals: { start: number; end: number }[]) => {
    const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end);
    const merged: { start: number; end: number }[] = [];
    for (const item of sorted) {
      const last = merged[merged.length - 1];
      if (last && item.start <= last.end + 1e-6)
        last.end = Math.max(last.end, item.end);
      else
        merged.push({ ...item });
    }
    return merged;
  };
  const segments: { x1: number; y1: number; x2: number; y2: number }[] = [];
  const path_parts: string[] = [];
  for (const [y, intervals] of horizontal.entries()) {
    for (const interval of merge_intervals(intervals)) {
      segments.push({ x1: interval.start, y1: y, x2: interval.end, y2: y });
      path_parts.push(`M${interval.start} ${y}L${interval.end} ${y}`);
    }
  }
  for (const [x, intervals] of vertical.entries()) {
    for (const interval of merge_intervals(intervals)) {
      segments.push({ x1: x, y1: interval.start, x2: x, y2: interval.end });
      path_parts.push(`M${x} ${interval.start}L${x} ${interval.end}`);
    }
  }
  // 四邻接遍历覆盖网格，提取每个连续合并区域的包围盒
  const visited: boolean[][] = covered.map((row) => row.map(() => false));
  const components: BitmapBorderRect[] = [];
  for (let iy = 0; iy < ny; iy += 1) {
    for (let ix = 0; ix < nx; ix += 1) {
      if (!covered[iy][ix] || visited[iy][ix])
        continue;
      const stack: [number, number][] = [[ix, iy]];
      visited[iy][ix] = true;
      let min_x = Infinity;
      let min_y = Infinity;
      let max_x = -Infinity;
      let max_y = -Infinity;
      while (stack.length > 0) {
        const [cx, cy] = stack.pop()!;
        min_x = Math.min(min_x, xs[cx]);
        max_x = Math.max(max_x, xs[cx + 1]);
        min_y = Math.min(min_y, ys[cy]);
        max_y = Math.max(max_y, ys[cy + 1]);
        const neighbors: [number, number][] = [
          [cx - 1, cy],
          [cx + 1, cy],
          [cx, cy - 1],
          [cx, cy + 1],
        ];
        for (const [nx2, ny2] of neighbors) {
          if (is_covered(nx2, ny2) && !visited[ny2][nx2]) {
            visited[ny2][nx2] = true;
            stack.push([nx2, ny2]);
          }
        }
      }
      components.push({ left: min_x, top: min_y, right: max_x, bottom: max_y });
    }
  }
  components.sort((a, b) => a.top - b.top || a.left - b.left);
  return { path: path_parts.join(""), components, segments };
}
