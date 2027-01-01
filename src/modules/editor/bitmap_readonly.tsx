import { useEffect, useMemo, useRef, useState } from "react";
import { build_asset_url } from "../../shared/utils/asset";
import VideoPlayer from "../../shared/components/VideoPlayer";
import {
  BITMAP_ROW_HEIGHT,
  bitmap_block_row_count,
  build_block_occupancy_rows,
  normalize_bitmap_layout,
  normalize_bitmap_text_blocks,
  row_free_segments,
  type BitmapDocumentLayout,
  type BitmapTextBlock,
} from "./bitmap_layout";
import "./bitmap_node.css";

interface BitmapMixedReadOnlyProps {
  layout_raw: unknown;
  block_id: string;
  text_blocks_raw: unknown;
}

// 计算只读文字块在起始行的可用列宽（与编辑区保持一致）
function readonly_column_width(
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

// 阅读窗只读位图混排视图：无可见区域框，直接按位图位置渲染附件与文字块
export default function BitmapMixedReadOnly({
  layout_raw,
  block_id,
  text_blocks_raw,
}: BitmapMixedReadOnlyProps) {
  const layout = useMemo(() => normalize_bitmap_layout(layout_raw), [layout_raw]);
  const text_blocks = useMemo(
    () => normalize_bitmap_text_blocks(text_blocks_raw),
    [text_blocks_raw],
  );
  const wrapper_ref = useRef<HTMLDivElement | null>(null);
  const cell_width = layout.cell_width;
  const row_height = layout.row_height || BITMAP_ROW_HEIGHT;
  const columns = layout.columns;
  const expected_width = columns * cell_width;
  const [stage_width, set_stage_width] = useState(expected_width);

  useEffect(() => {
    const wrapper = wrapper_ref.current;
    if (!wrapper)
      return;
    const update = () => {
      if (wrapper.clientWidth > 0)
        set_stage_width(wrapper.clientWidth);
    };
    update();
    if (typeof ResizeObserver === "undefined")
      return;
    const observer = new ResizeObserver(update);
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [expected_width]);

  const scale = Math.max(0.2, Math.min(2, stage_width / Math.max(1, expected_width)));
  const bitmap_rows = bitmap_block_row_count(layout, block_id);
  // 阅读态按文字块行数粗略估算高度（文字块使用原生换行，容器允许纵向溢出）
  const text_rows = text_blocks.reduce((max_row, block) => {
    const text_columns = Math.max(
      4,
      Math.floor(readonly_column_width(layout, block_id, block, columns, cell_width) / cell_width),
    );
    const chars = Array.from(block.text);
    const lines = Math.max(1, Math.ceil(chars.length / Math.max(1, text_columns * 0.8)));
    return Math.max(max_row, block.start_row + lines);
  }, 0);
  const content_rows = Math.max(bitmap_rows, text_rows, 1);
  const canvas_height = content_rows * row_height
    + (layout.nodes.length === 0 && text_blocks.length === 0 ? 0 : row_height);
  const placements = useMemo(
    () =>
      layout.nodes
        .filter((node) => !block_id || !node.block_id || node.block_id === block_id)
        .flatMap((node) => node.attachments),
    [layout, block_id],
  );

  return (
    <div className="bitmap-mixed-block" data-bitmap-readonly="true">
      <div
        className="bitmap-stage-wrapper"
        ref={wrapper_ref}
        style={{ height: `${canvas_height * scale}px` }}
      >
        <div
          className="bitmap-stage"
          style={{ width: `${expected_width * scale}px`, height: `${canvas_height * scale}px` }}
        >
          <div
            className="bitmap-canvas"
            style={{
              width: `${expected_width}px`,
              height: `${canvas_height}px`,
              transform: `scale(${scale})`,
            }}
          >
            {text_blocks.map((block) => {
              const width_px = readonly_column_width(layout, block_id, block, columns, cell_width);
              return (
                <div
                  key={block.id}
                  className="bitmap-text-block"
                  style={{
                    left: `${block.start_col * cell_width}px`,
                    top: `${block.start_row * row_height}px`,
                    width: `${width_px}px`,
                    minHeight: `${row_height}px`,
                    lineHeight: `${row_height}px`,
                    fontSize: "15px",
                  }}
                >
                  {block.text}
                </div>
              );
            })}
            {placements.map((placement) => (
              <div
                key={placement.uid}
                className="bitmap-attachment-card"
                style={{
                  left: `${placement.col * cell_width}px`,
                  top: `${placement.row * row_height}px`,
                  width: `${placement.width_px}px`,
                  height: `${placement.height_px}px`,
                }}
              >
                <div className="bitmap-attachment-body">
                  {placement.kind === "image" && (
                    <img
                      src={build_asset_url(placement.hash)}
                      alt={placement.name}
                      draggable={false}
                    />
                  )}
                  {placement.kind === "video" && (
                    <VideoPlayer
                      className="bitmap-attachment-video"
                      src={build_asset_url(placement.hash)}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
