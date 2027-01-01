import { useEffect, useMemo, useRef, useState } from "react";
import { build_asset_url } from "../../shared/utils/asset";
import VideoPlayer from "../../shared/components/VideoPlayer";
import {
  BITMAP_ROW_HEIGHT,
  bitmap_block_row_count,
  layout_bitmap_text_blocks,
  normalize_bitmap_layout,
  normalize_bitmap_text_blocks,
  type BitmapTextBlock,
} from "./bitmap_layout";
import "./bitmap_node.css";

// 阅读态文本测量画布与字符列宽缓存
let readonly_measure_context: CanvasRenderingContext2D | null = null;
const readonly_measure_cache = new Map<string, number>();

// 测量单字符占用列数（与编辑区字体一致）
function measure_readonly_columns(text: string, cell_width: number): number {
  if (typeof document === "undefined")
    return Math.max(1, Math.ceil((text.length * 15) / Math.max(1, cell_width)));
  if (!readonly_measure_context) {
    const canvas = document.createElement("canvas");
    readonly_measure_context = canvas.getContext("2d");
  }
  if (!readonly_measure_context)
    return Math.max(1, Math.ceil((text.length * 15) / Math.max(1, cell_width)));
  const key = `${cell_width}:${text}`;
  const cached = readonly_measure_cache.get(key);
  if (cached !== undefined)
    return cached;
  readonly_measure_context.font = '15px "Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
  const columns = Math.max(1, Math.ceil(readonly_measure_context.measureText(text).width / Math.max(1, cell_width)));
  readonly_measure_cache.set(key, columns);
  return columns;
}

interface BitmapMixedReadOnlyProps {
  layout_raw: unknown;
  block_id: string;
  text_blocks_raw: unknown;
}

// 阅读窗只读位图混排视图：与编辑区共用同一份位图布局与文字避让排版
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

  // 阅读态使用固定列宽估算字符宽度（与编辑区字体一致）
  const text_layout = useMemo(
    () =>
      layout_bitmap_text_blocks(
        layout,
        block_id,
        text_blocks,
        columns,
        (text: string) => measure_readonly_columns(text, cell_width),
      ),
    [layout, block_id, text_blocks, columns, cell_width],
  );
  const content_rows = Math.max(
    bitmap_block_row_count(layout, block_id),
    text_layout.used_rows,
    2,
  ) + 1;
  const canvas_height = content_rows * row_height;
  const placements = useMemo(
    () =>
      layout.nodes
        .filter((node) => !block_id || !node.block_id || node.block_id === block_id)
        .flatMap((node) => node.attachments),
    [layout, block_id],
  );

  return (
    <div className="bitmap-mixed-block bitmap-readonly" data-bitmap-readonly="true">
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
            {text_layout.blocks.map((laid) =>
              laid.lines.map((line, line_index) => (
                <div
                  key={`${laid.id}-${line_index}`}
                  className="bitmap-text-line"
                  style={{
                    left: `${line.col * cell_width}px`,
                    top: `${line.row * row_height}px`,
                    height: `${row_height}px`,
                    lineHeight: `${row_height}px`,
                    fontSize: "15px",
                  }}
                >
                  {line.text}
                </div>
              )),
            )}
            {placements.map((placement) => (
              <div
                key={placement.uid}
                className="bitmap-attachment-card"
                style={{
                  left: `${placement.col * cell_width}px`,
                  top: `${placement.row * row_height}px`,
                  width: `${placement.cols * cell_width}px`,
                  height: `${placement.rows * row_height}px`,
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

// 供阅读窗访问的辅助类型导出（避免重复声明文字块结构）
export type { BitmapTextBlock };
