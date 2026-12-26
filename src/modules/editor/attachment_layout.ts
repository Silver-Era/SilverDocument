import type { CSSProperties } from "react";

// 图片位图布局方式：左环绕 / 右环绕 / 居中独占 / 行内排列
export type AttachmentImageLayout = "left" | "right" | "center" | "inline";

// 图片位图布局元数据
export const ATTACHMENT_IMAGE_LAYOUTS: {
  id: AttachmentImageLayout;
  label: string;
  title: string;
}[] = [
  { id: "left", label: "左绕", title: "图片靠左，文字在右侧环绕" },
  { id: "right", label: "右绕", title: "图片靠右，文字在左侧环绕" },
  { id: "center", label: "居中", title: "图片独占一行并居中显示" },
  { id: "inline", label: "行内", title: "图片作为行内元素与文字、其他图片并排" },
];

// 图片位图默认布局
export const DEFAULT_IMAGE_LAYOUT: AttachmentImageLayout = "left";

// 规范化图片位图布局
export function normalize_image_layout(raw: unknown): AttachmentImageLayout {
  return raw === "right" || raw === "center" || raw === "inline" ? raw : DEFAULT_IMAGE_LAYOUT;
}

// 规范化位图坐标偏移（px，保留一位小数，仅要求为有限数值）
export function normalize_image_offset(raw: unknown): number {
  const numeric = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(numeric))
    return 0;
  return Math.round(numeric * 10) / 10;
}

// 计算图片位图在所在行中的坐标样式（正 offset_x 始终向右移动）
export function compute_image_placement(
  layout: AttachmentImageLayout,
  offset_x: number,
  offset_y: number,
): CSSProperties {
  const x = normalize_image_offset(offset_x);
  const y = normalize_image_offset(offset_y);
  // 右环绕：减小右外边距使图片向右移动
  if (layout === "right") {
    return {
      float: "right",
      display: "block",
      marginLeft: 10,
      marginRight: Math.round((10 - x) * 10) / 10,
      marginTop: Math.round((2 + y) * 10) / 10,
    };
  }
  // 居中独占一行：通过相对定位微调横坐标
  if (layout === "center") {
    return {
      float: "none",
      display: "block",
      marginLeft: "auto",
      marginRight: "auto",
      marginTop: Math.round((2 + y) * 10) / 10,
      position: "relative",
      left: x,
    };
  }
  // 行内排列：作为行内块与文字、其他图片并排
  if (layout === "inline") {
    return {
      float: "none",
      display: "inline-block",
      marginLeft: x,
      marginRight: 6,
      marginTop: Math.round((2 + y) * 10) / 10,
      verticalAlign: "middle",
    };
  }
  // 左环绕：正横坐标通过增大左外边距向右移动
  return {
    float: "left",
    display: "block",
    marginLeft: x,
    marginRight: 10,
    marginTop: Math.round((2 + y) * 10) / 10,
    verticalAlign: "top",
  };
}
