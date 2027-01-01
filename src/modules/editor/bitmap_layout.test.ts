import { describe, expect, it } from "vitest";
import {
  BITMAP_CELL_WIDTH,
  BITMAP_ROW_HEIGHT,
  bitmap_get_bit,
  build_block_occupancy_rows,
  create_empty_bitmap_layout,
  create_special_placement,
  find_free_bitmap_placement,
  insert_special_attachment,
  layout_bitmap_text_blocks,
  list_special_placements,
  normalize_bitmap_layout,
  normalize_bitmap_text_blocks,
  remove_special_attachment,
  update_special_attachment,
  type BitmapAttachmentPlacement,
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
    expect(layout.head_id).toBe("node_a");
    expect(layout.nodes.map((node) => node.id)).toEqual(["node_a", "node_b"]);
    expect(layout.nodes[0].next_id).toBe("node_b");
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
    expect(first.rows).toBe(2);
    expect(first.scale_percent).toBe(100);
    expect(first.base_width_px).toBe(40);
    expect(first.base_height_px).toBe(54);
    layout = insert_special_attachment(layout, "block_1", first).layout;
    const free = find_free_bitmap_placement(layout, "block_1", 10, 2);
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
});
