import { describe, expect, it } from "vitest";
import {
  BITMAP_ATTACHMENT_INFO_HEIGHT,
  BITMAP_CELL_WIDTH,
  BITMAP_ROW_HEIGHT,
  bitmap_block_special_rows,
  bitmap_card_height,
  bitmap_get_bit,
  bitmap_placement_rows,
  bitmap_row_free_segment,
  build_attachment_union_outline,
  build_block_occupancy_rows,
  clamp_placement_move_to_limit,
  clamp_placement_resize_to_limit,
  clear_block_special_attachments,
  create_empty_bitmap_layout,
  create_special_placement,
  find_free_bitmap_placement,
  find_row_space_text_block,
  get_bitmap_drag_limit,
  insert_special_attachment,
  layout_bitmap_text_blocks,
  list_special_placements,
  move_bitmap_empty_cursor,
  normalize_bitmap_layout,
  normalize_bitmap_text_blocks,
  remove_special_attachment,
  set_bitmap_drag_limit,
  update_special_attachment,
  type BitmapAttachmentPlacement,
  type BitmapDragLimit,
} from "./bitmap_layout";

// 构造测试占位
function make_placement(
  uid: string,
  row: number,
  col: number,
  rows: number,
  cols: number,
): BitmapAttachmentPlacement {
  const width_px = cols * BITMAP_CELL_WIDTH;
  const height_px = rows * BITMAP_ROW_HEIGHT;
  return {
    uid,
    hash: "a".repeat(64),
    name: `${uid}.png`,
    mime: "image/png",
    size: 1024,
    ext: "png",
    kind: "image",
    special: true,
    row,
    col,
    rows,
    cols,
    width_px,
    height_px,
    base_width_px: width_px,
    base_height_px: height_px,
    scale_percent: 100,
  };
}

describe("bitmap_layout", () => {
  it("规范化文档布局并串联链表", () => {
    const layout = normalize_bitmap_layout({
      columns: 160,
      nodes: [
        {
          id: "node_a",
          block_id: "block_1",
          start_row: 4,
          end_row: 4,
          attachments: [make_placement("a", 4, 2, 1, 3)],
        },
        {
          id: "node_b",
          block_id: "block_1",
          start_row: 0,
          end_row: 1,
          attachments: [make_placement("b", 0, 0, 2, 4)],
        },
      ],
    });
    expect(layout.nodes).toHaveLength(2);
    expect(layout.head_id).toBe(layout.nodes[0].id);
    expect(layout.nodes[0].start_row).toBe(0);
    expect(layout.nodes[0].end_row).toBe(1);
    expect(layout.nodes[1].start_row).toBe(4);
    expect(layout.nodes[1].end_row).toBe(4);
    expect(layout.nodes[0].next_id).toBe(layout.nodes[1].id);
    expect(layout.nodes[1].next_id).toBeNull();
    const occupancy = build_block_occupancy_rows(layout, "block_1", 160);
    expect(occupancy.get(0)?.has(0)).toBe(true);
    expect(occupancy.get(4)?.has(2)).toBe(true);
    expect(normalize_bitmap_layout(null).nodes).toEqual([]);
    expect(normalize_bitmap_text_blocks([{ id: "t1", start_row: 1, start_col: 3, text: "hi" }])[0].text).toBe("hi");
    const scaled = normalize_bitmap_layout({
      columns: 160,
      nodes: [{
        id: "n1",
        block_id: "b1",
        start_row: 0,
        end_row: 0,
        attachments: [{
          ...make_placement("s", 0, 0, 1, 10),
          width_px: 60,
          height_px: 40.5,
          base_width_px: 40,
          base_height_px: 27,
          scale_percent: 150,
        }],
      }],
    });
    expect(scaled.nodes[0].attachments[0].scale_percent).toBe(150);
    expect(scaled.nodes[0].attachments[0].base_width_px).toBe(40);
    expect(scaled.nodes[0].attachments[0].width_px).toBe(60);
    expect(scaled.nodes[0].attachments[0].height_px).toBeCloseTo(40.5);
  });

  it("不重叠附件作为独立位图节点加入链表", () => {
    let layout = create_empty_bitmap_layout();
    layout = insert_special_attachment(layout, "block_1", make_placement("a", 0, 0, 2, 10)).layout;
    const second = insert_special_attachment(layout, "block_1", make_placement("b", 4, 0, 2, 8));
    expect(second.merged_count).toBe(0);
    expect(second.layout.nodes).toHaveLength(2);
    expect(second.layout.head_id).toBe(second.layout.nodes[0].id);
    // 链表 head -> next 顺序存在
    const head = second.layout.nodes.find((node) => node.id === second.layout.head_id)!;
    expect(head.next_id).toBe(second.layout.nodes[1].id);
    expect(list_special_placements(second.layout)).toHaveLength(2);
  });

  it("重叠附件合并位图并持续合并级联重叠节点", () => {
    let layout = create_empty_bitmap_layout();
    layout = insert_special_attachment(layout, "block_1", make_placement("a", 0, 0, 2, 12)).layout;
    layout = insert_special_attachment(layout, "block_1", make_placement("b", 4, 4, 2, 10)).layout;
    expect(layout.nodes).toHaveLength(2);
    // 新附件覆盖行 1-4，先与 a 重叠，合并后行范围 0-4 再与 b 重叠
    const merged = insert_special_attachment(layout, "block_1", make_placement("c", 1, 2, 4, 6));
    expect(merged.merged_count).toBe(2);
    expect(merged.layout.nodes).toHaveLength(1);
    expect(merged.layout.nodes[0].attachments.map((item) => item.uid).sort()).toEqual(["a", "b", "c"]);
    expect(merged.layout.nodes[0].start_row).toBe(0);
    expect(merged.layout.nodes[0].end_row).toBe(5);
    // 位图包含 a 的列 0..11、b 的列 4..13
    const occupancy = build_block_occupancy_rows(merged.layout, "block_1", 160);
    expect(occupancy.get(0)?.has(0)).toBe(true);
    expect(occupancy.get(5)?.has(13)).toBe(true);
    expect(occupancy.get(5)?.has(14)).toBe(false);
  });

  it("拖拽/缩放更新占位时重新扫描合并并删除空节点", () => {
    let layout = create_empty_bitmap_layout();
    layout = insert_special_attachment(layout, "block_1", make_placement("a", 0, 0, 2, 6)).layout;
    layout = insert_special_attachment(layout, "block_1", make_placement("b", 5, 0, 2, 6)).layout;
    expect(layout.nodes).toHaveLength(2);
    // 将 b 拖到行 2-3 后与 a 邻接不重叠仍为 2 节点
    layout = update_special_attachment(layout, "b", make_placement("b", 2, 0, 2, 6));
    expect(layout.nodes).toHaveLength(2);
    // 将 b 拖到行 1-2 与 a 重叠 -> 合并为 1 节点
    layout = update_special_attachment(layout, "b", make_placement("b", 1, 0, 2, 6));
    expect(layout.nodes).toHaveLength(1);
    expect(layout.nodes[0].attachments).toHaveLength(2);
    // 移除 a 后只剩 b，位图保留 b 行范围
    layout = remove_special_attachment(layout, "a");
    expect(layout.nodes).toHaveLength(1);
    expect(layout.nodes[0].start_row).toBe(1);
    expect(layout.nodes[0].end_row).toBe(2);
    layout = remove_special_attachment(layout, "b");
    expect(layout.nodes).toHaveLength(0);
    expect(layout.head_id).toBeNull();
  });

  it("自动排布寻找不重叠空位并支持像素格构造", () => {
    let layout = create_empty_bitmap_layout();
    const first = create_special_placement({
      hash: "b".repeat(64),
      name: "video.mp4",
      mime: "video/mp4",
      size: 2048,
      ext: "mp4",
      kind: "video",
      x_px: 0,
      y_px: 0,
      width_px: 40,
      height_px: 54,
    });
    expect(first.special).toBe(true);
    expect(first.cols).toBe(10);
    expect(first.rows).toBe(bitmap_placement_rows(54, BITMAP_ROW_HEIGHT));
    expect(first.scale_percent).toBe(100);
    expect(first.base_width_px).toBe(40);
    expect(first.base_height_px).toBe(54);
    layout = insert_special_attachment(layout, "block_1", first).layout;
    const free = find_free_bitmap_placement(
      layout,
      "block_1",
      10,
      bitmap_placement_rows(54, BITMAP_ROW_HEIGHT),
    );
    expect(free.row).toBe(0);
    expect(free.col).toBe(10);
    const second = create_special_placement({
      hash: "c".repeat(64),
      name: "photo.png",
      mime: "image/png",
      size: 1024,
      ext: "png",
      kind: "image",
      x_px: free.col * BITMAP_CELL_WIDTH,
      y_px: free.row * BITMAP_ROW_HEIGHT,
      width_px: 40,
      height_px: 54,
    });
    const inserted = insert_special_attachment(layout, "block_1", second);
    expect(inserted.layout.nodes).toHaveLength(1);
    expect(inserted.merged_count).toBe(1);
    expect(bitmap_get_bit(inserted.layout.nodes[0].rows[0], 10)).toBe(true);
  });

  it("文字从用户起始行与缩进位置填充并避让中间附件左右分栏", () => {
    let layout = create_empty_bitmap_layout();
    // 中间占位列 10..19，行 0..2
    layout = insert_special_attachment(layout, "block_1", make_placement("center", 0, 10, 3, 10)).layout;
    const text_blocks = [
      { id: "left", start_row: 0, start_col: 2, text: "左侧文字左侧文字" },
      { id: "right", start_row: 0, start_col: 22, text: "右侧文字右侧文字右侧" },
    ];
    // 每字符宽度 2 列，便于断言
    const result = layout_bitmap_text_blocks(layout, "block_1", text_blocks, 40, () => 2);
    const left = result.blocks.find((block) => block.id === "left")!;
    const right = result.blocks.find((block) => block.id === "right")!;
    // 左侧首行从缩进列 2 开始，不能进入附件占用的 10..19
    expect(left.lines[0]).toEqual({ row: 0, col: 2, text: "左侧文字" });
    expect(left.lines[1].row).toBe(1);
    expect(left.lines[1].col).toBe(0);
    // 右侧首行从列 22 开始，行 0 只占右半段（列 20..39）
    expect(right.lines[0].row).toBe(0);
    expect(right.lines[0].col).toBe(22);
    expect(right.lines[0].text.startsWith("右侧文字")).toBe(true);
    // 所有左侧文本行都不占用附件列
    for (const line of left.lines) {
      const end = line.col + line.text.length * 2;
      if (line.row <= 2)
        expect(end).toBeLessThanOrEqual(10);
    }
    // 右侧文本行不进入附件占用的 10..19 列
    for (const line of right.lines) {
      if (line.row <= 2)
        expect(line.col).toBeGreaterThanOrEqual(20);
    }
    // 两侧文本互不覆盖
    const left_cells = new Set(left.lines.map((line) => `${line.row}:${line.col}`));
    for (const line of right.lines)
      expect(left_cells.has(`${line.row}:${line.col}`)).toBe(false);
  });

  it("规范化忽略陈旧位图行并清除空节点", () => {
    const stale_row = "f".repeat(40);
    const layout = normalize_bitmap_layout({
      columns: 160,
      nodes: [
        {
          id: "stale",
          block_id: "b1",
          start_row: 0,
          end_row: 2,
          rows: [stale_row, stale_row, stale_row],
          attachments: [make_placement("a", 1, 0, 1, 2)],
        },
        {
          id: "empty",
          block_id: "b1",
          start_row: 5,
          end_row: 6,
          rows: [stale_row, stale_row],
          attachments: [],
        },
      ],
    });
    expect(layout.nodes).toHaveLength(1);
    expect(layout.nodes[0].start_row).toBe(1);
    expect(layout.nodes[0].end_row).toBe(1);
    expect(layout.nodes[0].rows).toHaveLength(1);
    expect(bitmap_get_bit(layout.nodes[0].rows[0], 0)).toBe(true);
    expect(bitmap_get_bit(layout.nodes[0].rows[0], 1)).toBe(true);
    expect(bitmap_get_bit(layout.nodes[0].rows[0], 2)).toBe(false);
    expect(bitmap_get_bit(layout.nodes[0].rows[0], 100)).toBe(false);
    expect([...bitmap_block_special_rows(layout, "b1")]).toEqual([1]);
  });

  it("相邻或间隔普通行不合并位图且不被特殊化", () => {
    let layout = create_empty_bitmap_layout();
    layout = insert_special_attachment(layout, "block_1", make_placement("a", 0, 0, 2, 6)).layout;
    // 相邻但不重叠行范围的附件保持独立节点
    const adjacent = insert_special_attachment(layout, "block_1", make_placement("b", 2, 0, 2, 6));
    expect(adjacent.merged_count).toBe(0);
    expect(adjacent.layout.nodes).toHaveLength(2);
    expect([...bitmap_block_special_rows(adjacent.layout, "block_1")]).toEqual([0, 1, 2, 3]);
    // 两附件之间夹着的普通行不并入特殊行
    let gap_layout = create_empty_bitmap_layout();
    gap_layout = insert_special_attachment(gap_layout, "block_1", make_placement("a", 0, 0, 2, 6)).layout;
    gap_layout = insert_special_attachment(gap_layout, "block_1", make_placement("b", 4, 0, 2, 6)).layout;
    expect(gap_layout.nodes).toHaveLength(2);
    const gap_special = bitmap_block_special_rows(gap_layout, "block_1");
    expect([...gap_special]).toEqual([0, 1, 4, 5]);
    const gap_occupancy = build_block_occupancy_rows(gap_layout, "block_1", 160);
    expect(gap_occupancy.has(2)).toBe(false);
    expect(gap_occupancy.has(3)).toBe(false);
  });

  it("不同位图块即使占用行重叠也不合并", () => {
    let layout = create_empty_bitmap_layout();
    layout = insert_special_attachment(layout, "block_a", make_placement("a", 0, 0, 2, 6)).layout;
    const second = insert_special_attachment(layout, "block_b", make_placement("b", 0, 0, 2, 6));
    expect(second.merged_count).toBe(0);
    expect(second.layout.nodes).toHaveLength(2);
    expect(new Set(second.layout.nodes.map((node) => node.block_id))).toEqual(
      new Set(["block_a", "block_b"]),
    );
    expect(second.layout.nodes.every((node) => node.attachments.length === 1)).toBe(true);
  });

  it("新位图块插入附件不合并旧块且保持旧附件原位置", () => {
    let layout = create_empty_bitmap_layout();
    layout = insert_special_attachment(layout, "block_old", make_placement("old", 4, 30, 2, 10)).layout;
    const inserted = insert_special_attachment(layout, "block_new", make_placement("fresh", 0, 0, 2, 10));
    expect(inserted.merged_count).toBe(0);
    expect(inserted.layout.nodes).toHaveLength(2);
    const old_block = inserted.layout.nodes.find((node) => node.block_id === "block_old")!;
    const new_block = inserted.layout.nodes.find((node) => node.block_id === "block_new")!;
    expect(old_block.attachments[0]).toMatchObject({ uid: "old", row: 4, col: 30 });
    expect(new_block.attachments[0]).toMatchObject({ uid: "fresh", row: 0, col: 0 });
  });

  it("附件移动或删除后旧占用行自动回收并清理拖拽限制框", () => {
    let layout = create_empty_bitmap_layout();
    layout = insert_special_attachment(layout, "block_1", make_placement("a", 0, 0, 2, 6)).layout;
    layout = set_bitmap_drag_limit(layout, "block_1", {
      enabled: true,
      min_row: 0,
      max_row: 4,
      min_col: 0,
      max_col: 20,
    });
    expect(get_bitmap_drag_limit(layout, "block_1")?.max_row).toBe(4);
    // 移动附件到新行后旧行标记必须取消，位图仅覆盖新占用行
    layout = update_special_attachment(layout, "a", make_placement("a", 4, 0, 2, 6));
    expect(layout.nodes).toHaveLength(1);
    expect(layout.nodes[0].start_row).toBe(4);
    expect(layout.nodes[0].end_row).toBe(5);
    expect(layout.nodes[0].rows).toHaveLength(2);
    expect([...bitmap_block_special_rows(layout, "block_1")]).toEqual([4, 5]);
    expect(build_block_occupancy_rows(layout, "block_1", 160).has(0)).toBe(false);
    expect(get_bitmap_drag_limit(layout, "block_1")?.enabled).toBe(true);
    // 删除最后附件后节点、位图与限制框一并回收
    layout = remove_special_attachment(layout, "a");
    expect(layout.nodes).toHaveLength(0);
    expect(layout.head_id).toBeNull();
    expect(get_bitmap_drag_limit(layout, "block_1")).toBeNull();
    expect(bitmap_block_special_rows(layout, "block_1").size).toBe(0);
  });

  it("拖拽限制框约束附件移动与等比例缩放", () => {
    const layout = create_empty_bitmap_layout();
    const limit: BitmapDragLimit = {
      enabled: true,
      min_row: 1,
      max_row: 6,
      min_col: 10,
      max_col: 60,
    };
    const placement = make_placement("a", 0, 0, 2, 10);
    const moved = clamp_placement_move_to_limit({ ...placement, row: 0, col: 0 }, limit, 160);
    expect(moved.row).toBe(1);
    expect(moved.col).toBe(10);
    const moved_far = clamp_placement_move_to_limit({ ...placement, row: 5, col: 55 }, limit, 160);
    // 起始行最大 = max_row - rows + 1，起始列最大 = max_col - cols + 1
    expect(moved_far.row).toBe(5);
    expect(moved_far.col).toBe(51);
    // 禁用时不限制移动
    const disabled = clamp_placement_move_to_limit(
      { ...placement, row: 9, col: 100 },
      { ...limit, enabled: false },
      160,
    );
    expect(disabled.row).toBe(9);
    expect(disabled.col).toBe(100);
    // 缩放超出限制框时保持原比例缩小并留在框内
    const big = {
      ...placement,
      rows: 10,
      cols: 80,
      width_px: 320,
      height_px: 270,
      base_width_px: 320,
      base_height_px: 270,
    };
    const resized = clamp_placement_resize_to_limit(big, limit, layout);
    expect(resized.cols).toBeLessThanOrEqual(51);
    expect(resized.rows).toBeLessThanOrEqual(6);
    expect(resized.row).toBeGreaterThanOrEqual(limit.min_row);
    expect(resized.row + resized.rows - 1).toBeLessThanOrEqual(limit.max_row);
    expect(resized.col).toBeGreaterThanOrEqual(limit.min_col);
    expect(resized.col + resized.cols - 1).toBeLessThanOrEqual(limit.max_col);
    expect(resized.width_px / resized.height_px).toBeCloseTo(320 / 270, 5);
    // 缩放后的展示框总高度（媒体 + 信息框）不超过限制框行高
    expect(bitmap_card_height(resized.height_px)).toBeLessThanOrEqual(6 * BITMAP_ROW_HEIGHT + 1e-6);
  });

  it("文字排版不扩展到非特殊行", () => {
    let layout = create_empty_bitmap_layout();
    layout = insert_special_attachment(layout, "block_1", make_placement("a", 0, 20, 1, 10)).layout;
    const result = layout_bitmap_text_blocks(
      layout,
      "block_1",
      [{ id: "t", start_row: 0, start_col: 0, text: "一二三四五六七八九十一二三四五六七八九十" }],
      40,
      () => 2,
    );
    const block = result.blocks[0];
    expect(block.lines.length).toBeGreaterThan(0);
    for (const line of block.lines)
      expect(line.row).toBe(0);
    // 第 0 行可用列 0..19 共 20 列（每字符 2 列，最多 10 字）
    expect(block.lines[0].text.length).toBe(10);
    expect(result.used_rows).toBe(1);
  });

  it("同一特殊行空闲分段内的非空文字起点占位且左右分段互不干扰", () => {
    let layout = create_empty_bitmap_layout();
    // 附件占行 0-1、列 10-19，40 列范围内行 0 空闲分段为 [0,10) 与 [20,40)
    layout = insert_special_attachment(layout, "block_1", make_placement("center", 0, 10, 2, 10)).layout;
    expect(bitmap_row_free_segment(layout, "block_1", 0, 5, 40)).toEqual({ start: 0, end: 10 });
    expect(bitmap_row_free_segment(layout, "block_1", 0, 22, 40)).toEqual({ start: 20, end: 40 });
    expect(bitmap_row_free_segment(layout, "block_1", 0, 12, 40)).toBeNull();
    const blocks = [
      { id: "left", start_row: 0, start_col: 2, text: "左侧" },
      { id: "empty", start_row: 0, start_col: 3, text: "  " },
    ];
    // 左侧分段可找到左侧非空起点
    const left_found = find_row_space_text_block(layout, "block_1", blocks, 0, 5, 40);
    expect(left_found?.block.id).toBe("left");
    expect(left_found?.segment).toEqual({ start: 0, end: 10 });
    // 右侧分段不受左侧起点影响
    expect(find_row_space_text_block(layout, "block_1", blocks, 0, 22, 40)).toBeNull();
    // 空文本默认不占用起点，开启 include_empty 后可找到
    const empty_only = [{ id: "empty", start_row: 0, start_col: 3, text: "  " }];
    expect(find_row_space_text_block(layout, "block_1", empty_only, 0, 5, 40)).toBeNull();
    expect(
      find_row_space_text_block(layout, "block_1", empty_only, 0, 5, 40, { include_empty: true })?.block.id,
    ).toBe("empty");
    // 同分段同时存在空块与非空块时优先匹配非空块
    const mixed = [
      { id: "empty", start_row: 0, start_col: 3, text: "" },
      { id: "text", start_row: 0, start_col: 4, text: "内容" },
    ];
    expect(
      find_row_space_text_block(layout, "block_1", mixed, 0, 5, 40, { include_empty: true })?.block.id,
    ).toBe("text");
  });

  it("空起点方向键移动限制在空闲分段并跳过普通行与不可落位行", () => {
    let layout = create_empty_bitmap_layout();
    // 附件 A 占行 0-1 列 20-29（行内空闲分段 [0,20) 与 [30,160)）
    layout = insert_special_attachment(layout, "block_1", make_placement("a", 0, 20, 2, 10)).layout;
    // 附件 B 占行 4-5 列 20-29，行 2-3 为夹心普通行
    layout = insert_special_attachment(layout, "block_1", make_placement("b", 4, 20, 2, 10)).layout;
    const cursor = [{ id: "cursor", start_row: 0, start_col: 5, text: "" }];
    // 左右每次移动 1 位图列
    expect(move_bitmap_empty_cursor(layout, "block_1", cursor, "cursor", "left", 160)).toEqual({ row: 0, col: 4 });
    expect(move_bitmap_empty_cursor(layout, "block_1", cursor, "cursor", "right", 160)).toEqual({ row: 0, col: 6 });
    // 到达空闲分段边界停止，不进入附件占用列或跨分段
    expect(
      move_bitmap_empty_cursor(
        layout,
        "block_1",
        [{ id: "cursor", start_row: 0, start_col: 0, text: "" }],
        "cursor",
        "left",
        160,
      ),
    ).toBeNull();
    expect(
      move_bitmap_empty_cursor(
        layout,
        "block_1",
        [{ id: "cursor", start_row: 0, start_col: 19, text: "" }],
        "cursor",
        "right",
        160,
      ),
    ).toBeNull();
    // 向下先落入相邻特殊行 1，再向下跳过普通行 2、3 落入行 4 同列
    expect(move_bitmap_empty_cursor(layout, "block_1", cursor, "cursor", "down", 160)).toEqual({ row: 1, col: 5 });
    expect(
      move_bitmap_empty_cursor(
        layout,
        "block_1",
        [{ id: "cursor", start_row: 1, start_col: 5, text: "" }],
        "cursor",
        "down",
        160,
      ),
    ).toEqual({ row: 4, col: 5 });
    // 从行 4 向上跳回行 1
    expect(
      move_bitmap_empty_cursor(
        layout,
        "block_1",
        [{ id: "cursor", start_row: 4, start_col: 5, text: "" }],
        "cursor",
        "up",
        160,
      ),
    ).toEqual({ row: 1, col: 5 });
    // 目标分段已有非空文字块时跳过该行
    const down_with_text = [
      { id: "cursor", start_row: 0, start_col: 5, text: "" },
      { id: "existing", start_row: 1, start_col: 8, text: "已占用" },
    ];
    expect(move_bitmap_empty_cursor(layout, "block_1", down_with_text, "cursor", "down", 160)).toEqual({ row: 4, col: 5 });
    const up_with_text = [
      { id: "cursor", start_row: 4, start_col: 5, text: "" },
      { id: "existing", start_row: 1, start_col: 8, text: "已占用" },
    ];
    expect(move_bitmap_empty_cursor(layout, "block_1", up_with_text, "cursor", "up", 160)).toEqual({ row: 0, col: 5 });
    // 目标列被附件占用时跳过不可落位特殊行
    let blocked_layout = create_empty_bitmap_layout();
    blocked_layout = insert_special_attachment(blocked_layout, "block_1", make_placement("a", 0, 20, 2, 10)).layout;
    blocked_layout = insert_special_attachment(blocked_layout, "block_1", make_placement("c", 4, 0, 2, 20)).layout;
    expect(
      move_bitmap_empty_cursor(
        blocked_layout,
        "block_1",
        [{ id: "cursor", start_row: 1, start_col: 5, text: "" }],
        "cursor",
        "down",
        160,
      ),
    ).toBeNull();
    // 左右移动目标列存在非空文字块时停止
    const right_occupied = [
      { id: "cursor", start_row: 0, start_col: 5, text: "" },
      { id: "existing", start_row: 0, start_col: 6, text: "占用" },
    ];
    expect(move_bitmap_empty_cursor(layout, "block_1", right_occupied, "cursor", "right", 160)).toBeNull();
    // 非空文字块不响应方向键起点移动
    expect(
      move_bitmap_empty_cursor(
        layout,
        "block_1",
        [{ id: "cursor", start_row: 0, start_col: 5, text: "文本" }],
        "cursor",
        "down",
        160,
      ),
    ).toBeNull();
  });

  it("特殊附件展示框高度计入信息框并纳入位图占位", () => {
    expect(BITMAP_ATTACHMENT_INFO_HEIGHT).toBeGreaterThan(0);
    expect(bitmap_card_height(54)).toBe(54 + BITMAP_ATTACHMENT_INFO_HEIGHT);
    expect(bitmap_placement_rows(54, BITMAP_ROW_HEIGHT)).toBe(
      Math.ceil((54 + BITMAP_ATTACHMENT_INFO_HEIGHT) / BITMAP_ROW_HEIGHT),
    );
    // 最小媒体高度下也至少占用能容纳信息框的行数
    expect(bitmap_placement_rows(1, BITMAP_ROW_HEIGHT)).toBeGreaterThanOrEqual(2);
    const placement = create_special_placement({
      hash: "d".repeat(64),
      name: "photo.png",
      mime: "image/png",
      size: 1024,
      ext: "png",
      kind: "image",
      x_px: 0,
      y_px: 0,
      width_px: 40,
      height_px: 54,
    });
    expect(placement.rows).toBe(bitmap_placement_rows(54, BITMAP_ROW_HEIGHT));
    expect(bitmap_card_height(placement.height_px)).toBe(54 + BITMAP_ATTACHMENT_INFO_HEIGHT);
  });

  it("清空位图块全部特殊附件并保留其他位图块", () => {
    let layout = create_empty_bitmap_layout();
    layout = insert_special_attachment(layout, "block_a", make_placement("a", 0, 0, 2, 6)).layout;
    layout = insert_special_attachment(layout, "block_b", make_placement("b", 0, 0, 2, 6)).layout;
    layout = set_bitmap_drag_limit(layout, "block_a", {
      enabled: true,
      min_row: 0,
      max_row: 3,
      min_col: 0,
      max_col: 10,
    });
    layout = clear_block_special_attachments(layout, "block_a");
    expect(layout.nodes).toHaveLength(1);
    expect(layout.nodes[0].block_id).toBe("block_b");
    expect(get_bitmap_drag_limit(layout, "block_a")).toBeNull();
    expect(list_special_placements(layout).map((item) => item.uid)).toEqual(["b"]);
    expect(bitmap_block_special_rows(layout, "block_a").size).toBe(0);
  });

  it("多特殊附件线性边框按矩形并集合并外轮廓", () => {
    const single = build_attachment_union_outline([
      { left: 0, top: 0, right: 50, bottom: 40 },
    ]);
    expect(single.components).toEqual([{ left: 0, top: 0, right: 50, bottom: 40 }]);
    expect(single.segments).toHaveLength(4);
    expect(single.path.length).toBeGreaterThan(0);
    // 相邻矩形共享边合并为连续外轮廓，不保留中间分界线
    const adjacent = build_attachment_union_outline([
      { left: 0, top: 0, right: 40, bottom: 40 },
      { left: 40, top: 0, right: 80, bottom: 40 },
    ]);
    expect(adjacent.components).toEqual([{ left: 0, top: 0, right: 80, bottom: 40 }]);
    expect(adjacent.segments.some((segment) => segment.x1 === 40 && segment.x2 === 40)).toBe(false);
    expect(
      adjacent.segments.some(
        (segment) =>
          segment.y1 === 0 &&
          segment.y2 === 0 &&
          Math.min(segment.x1, segment.x2) === 0 &&
          Math.max(segment.x1, segment.x2) === 80,
      ),
    ).toBe(true);
    // 重叠矩形内部边界不绘制，整体外轮廓包住并集
    const overlap = build_attachment_union_outline([
      { left: 0, top: 0, right: 50, bottom: 40 },
      { left: 30, top: 10, right: 80, bottom: 60 },
    ]);
    expect(overlap.components).toEqual([{ left: 0, top: 0, right: 80, bottom: 60 }]);
    // 重叠范围内 x=50 的共享内部边界不应出现在轮廓中（仅矩形外露的短边保留）
    expect(
      overlap.segments.some(
        (segment) =>
          segment.x1 === 50 &&
          segment.x2 === 50 &&
          Math.min(segment.y1, segment.y2) >= 10 &&
          Math.max(segment.y1, segment.y2) <= 40,
      ),
    ).toBe(false);
    // 分离矩形形成两个独立合并边框与菜单锚点
    const separated = build_attachment_union_outline([
      { left: 0, top: 0, right: 20, bottom: 20 },
      { left: 40, top: 0, right: 60, bottom: 20 },
    ]);
    expect(separated.components).toEqual([
      { left: 0, top: 0, right: 20, bottom: 20 },
      { left: 40, top: 0, right: 60, bottom: 20 },
    ]);
    expect(separated.segments.some((segment) => segment.x1 === 20 && segment.x2 === 20)).toBe(true);
    expect(separated.segments.some((segment) => segment.x1 === 40 && segment.x2 === 40)).toBe(true);
    expect(build_attachment_union_outline([]).path).toBe("");
  });
});
