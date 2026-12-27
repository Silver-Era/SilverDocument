import type { AssetMeta } from "../../shared/ipc/types";

// 图集展示方式
export type GalleryLayout = "grid" | "list" | "carousel";

// 图集内单张图片属性
export interface GalleryImage {
  hash: string;
  name: string;
  mime: string;
  size: number;
  ext: string;
}

// 图集展示方式元数据
export const GALLERY_LAYOUTS: { id: GalleryLayout; label: string; hint: string }[] = [
  { id: "grid", label: "九宫格", hint: "三列网格铺排，自动换行" },
  { id: "list", label: "列表", hint: "纵向列表展示缩略图与信息" },
  { id: "carousel", label: "滑动", hint: "左右滑动切换单张图片" },
];

// 常见可放入图集的图片扩展名
const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"];

// 判断附件是否为图片
export function is_image_asset(asset: Pick<AssetMeta, "mime" | "ext">): boolean {
  if (asset.mime?.startsWith("image/"))
    return true;
  return IMAGE_EXTENSIONS.includes((asset.ext || "").toLowerCase());
}

// 将附件元数据转换为图集图片属性
export function asset_to_gallery_image(asset: AssetMeta): GalleryImage {
  return {
    hash: asset.hash,
    name: asset.original_name,
    mime: asset.mime,
    size: asset.size,
    ext: asset.ext,
  };
}

// 规范化图集展示方式
export function normalize_gallery_layout(raw: unknown): GalleryLayout {
  return raw === "list" || raw === "carousel" ? raw : "grid";
}

// 规范化图集折叠状态（仅布尔真值视为折叠）
export function normalize_gallery_collapsed(raw: unknown): boolean {
  return raw === true;
}

// 图片按比例完整展示后的像素尺寸
export interface FittedImageSize {
  width: number;
  height: number;
}

// 按 contain 规则计算图片在给定最大宽高内的完整展示像素尺寸（非法参数返回 null）
export function fit_image_size(
  natural_width: number,
  natural_height: number,
  max_width: number,
  max_height: number,
): FittedImageSize | null {
  if (!Number.isFinite(natural_width) || !Number.isFinite(natural_height) || natural_width <= 0 || natural_height <= 0)
    return null;
  if (!Number.isFinite(max_width) || !Number.isFinite(max_height) || max_width <= 0 || max_height <= 0)
    return null;
  const scale = Math.min(max_width / natural_width, max_height / natural_height);
  return {
    width: Math.max(1, Math.round(natural_width * scale)),
    height: Math.max(1, Math.round(natural_height * scale)),
  };
}

// 按图片原始宽高计算滑动视口宽高比（非法尺寸返回空串）
export function carousel_aspect_ratio(width: number, height: number): string {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
    return "";
  return String(Math.round((width / height) * 10000) / 10000);
}

// 计算滑动图集拖动位移（首尾越界时加入阻尼）
export function carousel_drag_offset(delta: number, current: number, count: number): number {
  const at_start = current <= 0 && delta > 0;
  const at_end = current >= count - 1 && delta < 0;
  return at_start || at_end ? delta * 0.35 : delta;
}

// 计算滑动图集松手后的目标索引
export function carousel_swipe_target(
  delta: number,
  threshold: number,
  current: number,
  count: number,
): number {
  if (count <= 0)
    return 0;
  const clamped = Math.min(count - 1, Math.max(0, current));
  if (Math.abs(delta) < threshold)
    return clamped;
  const step = delta < 0 ? 1 : -1;
  return Math.min(count - 1, Math.max(0, clamped + step));
}

// 规范化图集图片列表（过滤非法项）
export function normalize_gallery_images(raw: unknown): GalleryImage[] {
  if (!Array.isArray(raw))
    return [];
  const images: GalleryImage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object")
      continue;
    const record = item as Record<string, unknown>;
    if (typeof record.hash !== "string" || !record.hash)
      continue;
    images.push({
      hash: record.hash,
      name: typeof record.name === "string" ? record.name : "未命名图片",
      mime: typeof record.mime === "string" ? record.mime : "image/*",
      size: typeof record.size === "number" ? record.size : 0,
      ext: typeof record.ext === "string" ? record.ext : "",
    });
  }
  return images;
}
