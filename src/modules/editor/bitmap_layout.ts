// 特殊附件位图混排：数据结构、链表合并与文字避让排版纯函数

// 位图默认列数（每列 4px，总宽 640px）
export const BITMAP_DEFAULT_COLUMNS = 160;
// 位图列宽（像素）
export const BITMAP_CELL_WIDTH = 4;
// 位图行高（像素，与正文行高一致）
export const BITMAP_ROW_HEIGHT = 27;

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
  base_width_px?: number;
  base_height_px?: number;
  scale_percent?: number;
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

// 文档级位图链表布局
export interface BitmapDocumentLayout {
  version: 1;
  cell_width: number;
  row_height: number;
  columns: number;
  head_id: string | null;
  nodes: BitmapNode[];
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
  let rows = Math.max(1, to_non_negative_int(record.rows, 1));
  let cols = Math.max(1, to_non_negative_int(record.cols, 1));
  let width_px = Math.max(1, Number(record.width_px) || cols * BITMAP_CELL_WIDTH);
  let height_px = Math.max(1, Number(record.height_px) || rows * BITMAP_ROW_HEIGHT);
  const base_width_px = Math.max(1, Number(record.base_width_px) || width_px);
  const base_height_px = Math.max(1, Number(record.base_height_px) || height_px);
  const scale_percent = Number.isFinite(Number(record.scale_percent)) && Number(record.scale_percent) > 0
    ? Math.round(Number(record.scale_percent) * 100) / 100
    : Math.round((width_px / base_width_px) * 10000) / 100;
  // 附件缩放统一保持原始宽高比：存在基准尺寸与百分比时按比例还原显示宽高
  if ((record.base_width_px !== undefined || record.base_height_px !== undefined || record.scale_percent !== undefined)
    && Number.isFinite(scale_percent) && scale_percent > 0) {
    width_px = Math.max(1, base_width_px * scale_percent / 100);
    height_px = Math.max(1, base_height_px * scale_percent / 100);
    cols = Math.max(1, Math.ceil(width_px / BITMAP_CELL_WIDTH));
    rows = Math.max(1, Math.ceil(height_px / BITMAP_ROW_HEIGHT));
  }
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

// 规范化位图行（十六进制位图字符串）
function normalize_bitmap_rows(raw: unknown, row_count: number, cols: number): string[] {
  const expected_length = Math.max(1, Math.ceil(cols / 4));
  const source = Array.isArray(raw) ? raw : [];
  const rows: string[] = [];
  for (let index = 0; index < row_count; index += 1) {
    const item = source[index];
    if (typeof item !== "string") {
      rows.push("0".repeat(expected_length));
      continue;
    }
    const normalized = item.toLowerCase().replace(/[^0-9a-f]/g, "").slice(0, expected_length);
    rows.push(normalized.padEnd(expected_length, "0"));
  }
  return rows;
}

// 规范化单个位图节点
function normalize_node(raw: unknown): BitmapNode | null {
  if (!raw || typeof raw !== "object")
    return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== "string" || !record.id)
    return null;
  const attachments = Array.isArray(record.attachments)
    ? record.attachments
        .map((item) => normalize_placement(item))
        .filter((item): item is BitmapAttachmentPlacement => Boolean(item))
    : [];
  let start_row = to_non_negative_int(record.start_row, 0);
  let end_row = to_non_negative_int(record.end_row, start_row);
  if (attachments.length > 0) {
    start_row = Math.min(start_row, ...attachments.map((item) => item.row));
    end_row = Math.max(
      end_row,
      ...attachments.map((item) => item.row + Math.max(1, item.rows) - 1),
    );
  }
  if (end_row < start_row)
    end_row = start_row;
  const columns = Math.max(BITMAP_DEFAULT_COLUMNS, to_non_negative_int(record.cols, BITMAP_DEFAULT_COLUMNS));
  const raw_rows = Array.isArray(record.rows) ? record.rows : [];
  // 若存在附件占位，按附件实际占位重建位图行（保证保存数据与占位一致）
  const rows = attachments.length > 0
    ? build_rows_for_placements(attachments, start_row, end_row, columns)
    : normalize_bitmap_rows(raw_rows, end_row - start_row + 1, columns);
  return {
    id: record.id,
    next_id: typeof record.next_id === "string" && record.next_id ? record.next_id : null,
    block_id: typeof record.block_id === "string" ? record.block_id : "",
    start_row,
    end_row,
    cols: columns,
    rows,
    attachments,
  };
}

// 规范化文档位图布局（兼容旧文档缺失字段）
export function normalize_bitmap_layout(raw: unknown): BitmapDocumentLayout {
  const base = create_empty_bitmap_layout();
  if (!raw || typeof raw !== "object")
    return base;
  const record = raw as Record<string, unknown>;
  const columns = Math.max(
    16,
    to_non_negative_int(record.columns, BITMAP_DEFAULT_COLUMNS),
  );
  const nodes = Array.isArray(record.nodes)
    ? record.nodes.map((item) => normalize_node(item)).filter((item): item is BitmapNode => Boolean(item))
    : [];
  const node_ids = new Set(nodes.map((node) => node.id));
  // 清理断链与环：按 head 沿 next_id 收集有效节点，未连接的节点按数组顺序补到链尾
  const ordered: BitmapNode[] = [];
  const visited = new Set<string>();
  const map = new Map(nodes.map((node) => [node.id, node]));
  let cursor: string | null = typeof record.head_id === "string" && node_ids.has(record.head_id)
    ? record.head_id
    : nodes[0]?.id ?? null;
  while (cursor && map.has(cursor) && !visited.has(cursor)) {
    visited.add(cursor);
    const node: BitmapNode = map.get(cursor)!;
    ordered.push(node);
    cursor = node.next_id && map.has(node.next_id) ? node.next_id : null;
  }
  for (const node of nodes) {
    if (!visited.has(node.id))
      ordered.push(node);
  }
  for (let index = 0; index < ordered.length; index += 1) {
    const node = ordered[index];
    node.cols = columns;
    node.next_id = index + 1 < ordered.length ? ordered[index + 1].id : null;
    if (node.rows.length !== node.end_row - node.start_row + 1)
      node.rows = normalize_bitmap_rows(node.rows, node.end_row - node.start_row + 1, columns);
  }
  return {
    version: 1,
    cell_width: Math.max(1, Number(record.cell_width) || BITMAP_CELL_WIDTH),
    row_height: Math.max(1, Number(record.row_height) || BITMAP_ROW_HEIGHT),
    columns,
    head_id: ordered[0]?.id ?? null,
    nodes: ordered,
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
  const rows = Math.max(1, Math.ceil(height_px / BITMAP_ROW_HEIGHT));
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

// 重新计算节点位图（由节点内所有附件占位合并）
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
    if (block_id && node.block_id && node.block_id !== block_id)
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

// 节点行范围是否与目标行范围重叠
function row_ranges_overlap(a_start: number, a_end: number, b_start: number, b_end: number): boolean {
  return a_start <= b_end && b_start <= a_end;
}

// 合并两个重叠位图节点（保留 first 的节点 ID，合并占用与附件）
function merge_bitmap_nodes(first: BitmapNode, second: BitmapNode, columns: number): BitmapNode {
  const attachments = [...first.attachments, ...second.attachments];
  const base: BitmapNode = {
    ...first,
    start_row: Math.min(first.start_row, second.start_row),
    end_row: Math.max(first.end_row, second.end_row),
    attachments,
    cols: columns,
  };
  const rebuilt = rebuild_bitmap_node(base, columns);
  // 将两者原始位图按行或合并（保留历史位图信息，避免仅依赖附件重算）
  const start_row = Math.min(first.start_row, second.start_row);
  const end_row = Math.max(first.end_row, second.end_row);
  const rows: string[] = [];
  for (let row = start_row; row <= end_row; row += 1) {
    const first_row = row >= first.start_row && row <= first.end_row
      ? first.rows[row - first.start_row]
      : create_empty_row(columns);
    const second_row = row >= second.start_row && row <= second.end_row
      ? second.rows[row - second.start_row]
      : create_empty_row(columns);
    const merged = merge_bitmap_rows(first_row, second_row, columns);
    const rebuilt_row = row >= rebuilt.start_row && row <= rebuilt.end_row
      ? rebuilt.rows[row - rebuilt.start_row]
      : create_empty_row(columns);
    rows.push(merge_bitmap_rows(merged, rebuilt_row, columns));
  }
  return { ...rebuilt, start_row, end_row, rows };
}

// 向链表插入新特殊附件：扫描全链表，重叠则合并并持续检查直到无重叠
export function insert_special_attachment(
  layout: BitmapDocumentLayout,
  block_id: string,
  raw_placement: BitmapAttachmentPlacement,
): { layout: BitmapDocumentLayout; node_id: string; merged_count: number } {
  const columns = layout.columns;
  const placement = normalize_placement_grid(raw_placement, columns);
  const new_node: BitmapNode = {
    id: create_bitmap_id("bitmap"),
    next_id: null,
    block_id,
    start_row: placement.row,
    end_row: placement.row + placement.rows - 1,
    cols: columns,
    rows: build_rows_for_placements([placement], placement.row, placement.row + placement.rows - 1, columns),
    attachments: [placement],
  };
  let merged_node = new_node;
  let merged_count = 0;
  let remaining = layout.nodes.map((node) => ({ ...node }));
  let changed = true;
  while (changed) {
    changed = false;
    const hit_index = remaining.findIndex((node) =>
      row_ranges_overlap(merged_node.start_row, merged_node.end_row, node.start_row, node.end_row),
    );
    if (hit_index >= 0) {
      const [hit] = remaining.splice(hit_index, 1);
      merged_node = merge_bitmap_nodes(merged_node, hit, columns);
      // 合并后归属目标块
      merged_node.block_id = block_id;
      merged_count += 1;
      changed = true;
    }
  }
  remaining.push(merged_node);
  // 按起始行排序后重建链表
  remaining.sort((left, right) => left.start_row - right.start_row || left.id.localeCompare(right.id));
  const relinked = relink_nodes(remaining);
  return {
    layout: { ...layout, head_id: relinked.head_id, nodes: relinked.nodes },
    node_id: merged_node.id,
    merged_count,
  };
}

// 从布局中移除指定特殊附件占位（空节点从链表移除）
export function remove_special_attachment(
  layout: BitmapDocumentLayout,
  uid: string,
): BitmapDocumentLayout {
  const columns = layout.columns;
  const nodes: BitmapNode[] = [];
  for (const node of layout.nodes) {
    if (!node.attachments.some((item) => item.uid === uid)) {
      nodes.push({ ...node });
      continue;
    }
    const attachments = node.attachments.filter((item) => item.uid !== uid);
    if (attachments.length === 0)
      continue;
    nodes.push(rebuild_bitmap_node({ ...node, attachments }, columns));
  }
  const relinked = relink_nodes(nodes);
  return { ...layout, head_id: relinked.head_id, nodes: relinked.nodes };
}

// 更新指定附件的占位（拖拽/缩放后重新扫描合并）
export function update_special_attachment(
  layout: BitmapDocumentLayout,
  uid: string,
  next_placement: BitmapAttachmentPlacement,
): BitmapDocumentLayout {
  const existing = layout.nodes.flatMap((node) => node.attachments).find((item) => item.uid === uid);
  const block_id = existing
    ? layout.nodes.find((node) => node.attachments.some((item) => item.uid === uid))?.block_id ?? ""
    : "";
  const removed = remove_special_attachment(layout, uid);
  const inserted = insert_special_attachment(removed, block_id, { ...next_placement, uid });
  return inserted.layout;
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

// 计算位图块最大行数（含未覆盖行）
export function bitmap_block_row_count(layout: BitmapDocumentLayout, block_id: string): number {
  let max_row = -1;
  for (const node of layout.nodes) {
    if (block_id && node.block_id && node.block_id !== block_id)
      continue;
    max_row = Math.max(max_row, node.end_row);
  }
  return max_row + 1;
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
