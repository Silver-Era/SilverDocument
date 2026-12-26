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
