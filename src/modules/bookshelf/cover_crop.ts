import type { BookCoverSide } from "../../shared/ipc/book";

// 裁剪选区（以图片自然像素为单位）
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// 图片或输出尺寸
export interface ImageSize {
  width: number;
  height: number;
}

// 裁剪手柄类型
export type CropHandle = "nw" | "ne" | "sw" | "se";

// 书封固定长宽比（宽 / 高）：正面与背面 3:4，侧面书脊 1:5
export const COVER_ASPECT_RATIOS: Record<BookCoverSide, number> = {
  front: 3 / 4,
  back: 3 / 4,
  spine: 1 / 5,
};

// 书封裁剪输出尺寸（保持对应固定比例）
export const COVER_OUTPUT_SIZES: Record<BookCoverSide, ImageSize> = {
  front: { width: 600, height: 800 },
  back: { width: 600, height: 800 },
  spine: { width: 180, height: 900 },
};

// 书封比例文字说明
export const COVER_ASPECT_LABELS: Record<BookCoverSide, string> = {
  front: "3:4",
  back: "3:4",
  spine: "1:5",
};

// 获取指定位置书封的固定宽高比
export function cover_aspect_ratio(side: BookCoverSide): number {
  return COVER_ASPECT_RATIOS[side];
}

// 生成默认最大居中选区（原图比例匹配时即选中整图）
export function create_initial_crop(image: ImageSize, aspect: number): CropRect {
  const safe_width = Math.max(1, image.width);
  const safe_height = Math.max(1, image.height);
  let width: number;
  let height: number;
  if (safe_width / safe_height > aspect) {
    height = safe_height;
    width = height * aspect;
  } else {
    width = safe_width;
    height = width / aspect;
  }
  return {
    x: (safe_width - width) / 2,
    y: (safe_height - height) / 2,
    width,
    height,
  };
}

// 移动选区并限制在图片范围内
export function move_crop(
  image: ImageSize,
  crop: CropRect,
  dx: number,
  dy: number,
): CropRect {
  const max_x = Math.max(0, image.width - crop.width);
  const max_y = Math.max(0, image.height - crop.height);
  return {
    ...crop,
    x: Math.min(max_x, Math.max(0, crop.x + dx)),
    y: Math.min(max_y, Math.max(0, crop.y + dy)),
  };
}

// 拖拽四角手柄缩放选区：始终保持固定长宽比并限制在图片范围内
export function resize_crop(
  image: ImageSize,
  start: CropRect,
  handle: CropHandle,
  dx: number,
  dy: number,
  aspect: number,
): CropRect {
  const west = handle === "nw" || handle === "sw";
  const north = handle === "nw" || handle === "ne";
  // 固定不动的对角锚点
  const anchor_x = west ? start.x + start.width : start.x;
  const anchor_y = north ? start.y + start.height : start.y;
  // 横向与纵向拖动分别换算宽度，取位移更大的方向决定缩放
  const width_from_dx = west ? start.width - dx : start.width + dx;
  const width_from_dy = north
    ? (start.height - dy) * aspect
    : (start.height + dy) * aspect;
  const use_horizontal = Math.abs(dx) >= Math.abs(dy * aspect);
  let width = use_horizontal ? width_from_dx : width_from_dy;
  // 选区宽度不能超出锚点到图片边界的可用空间
  const max_width_by_x = west ? anchor_x : image.width - anchor_x;
  const max_width_by_y = north
    ? anchor_y * aspect
    : (image.height - anchor_y) * aspect;
  const max_width = Math.max(1, Math.min(max_width_by_x, max_width_by_y));
  const full_width = Math.min(image.width, image.height * aspect);
  const min_width = Math.min(max_width, Math.max(24, full_width * 0.06));
  width = Math.min(max_width, Math.max(min_width, width));
  const height = width / aspect;
  return {
    x: west ? anchor_x - width : anchor_x,
    y: north ? anchor_y - height : anchor_y,
    width,
    height,
  };
}

// 将图片自然像素坐标转换为便于展示的百分比样式值
export function crop_percent_style(
  image: ImageSize,
  crop: CropRect,
): { left: string; top: string; width: string; height: string } {
  const width = Math.max(1, image.width);
  const height = Math.max(1, image.height);
  return {
    left: `${(crop.x / width) * 100}%`,
    top: `${(crop.y / height) * 100}%`,
    width: `${(crop.width / width) * 100}%`,
    height: `${(crop.height / height) * 100}%`,
  };
}
