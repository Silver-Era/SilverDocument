import type { AssetMeta } from "../../shared/ipc/types";
import { build_asset_url } from "../../shared/utils/asset";
import {
  BITMAP_CELL_WIDTH,
  BITMAP_ROW_HEIGHT,
  bitmap_placement_rows,
  create_special_placement,
  find_free_bitmap_placement,
  insert_special_attachment,
  special_attachment_kind,
  type BitmapDocumentLayout,
  type SpecialAttachmentKind,
} from "./bitmap_layout";

// 媒体原始尺寸测量结果
interface MediaDimensions {
  width: number;
  height: number;
}

// 带超时保护的媒体尺寸测量（读取图片/视频元数据）
function measure_media(
  url: string,
  kind: SpecialAttachmentKind,
): Promise<MediaDimensions | null> {
  return new Promise((resolve) => {
    if (typeof document === "undefined" || typeof window === "undefined") {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (dimensions: MediaDimensions | null) => {
      if (settled)
        return;
      settled = true;
      window.clearTimeout(timer);
      resolve(dimensions);
    };
    const timer = window.setTimeout(() => finish(null), 1500);
    if (kind === "image") {
      const image = new Image();
      image.onload = () => {
        if (image.naturalWidth > 0 && image.naturalHeight > 0)
          finish({ width: image.naturalWidth, height: image.naturalHeight });
        else
          finish(null);
      };
      image.onerror = () => finish(null);
      image.src = url;
      return;
    }
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.onloadedmetadata = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0)
        finish({ width: video.videoWidth, height: video.videoHeight });
      else
        finish(null);
    };
    video.onerror = () => finish(null);
    video.src = url;
  });
}

// 计算特殊附件的初始占位宽高（像素，适配默认列宽并限制最大高度）
function initial_media_size(kind: SpecialAttachmentKind, dimensions: MediaDimensions | null): MediaDimensions {
  const natural = dimensions?.width && dimensions?.height
    ? dimensions
    : kind === "image"
      ? { width: 4, height: 3 }
      : { width: 16, height: 9 };
  const max_width = kind === "image" ? 240 : 320;
  // 视频卡片需完整容纳自定义控制条按钮，初始最小宽度放宽至 240px
  let width = Math.max(kind === "image" ? 96 : 240, Math.min(max_width, natural.width));
  // 高度按原始比例缩放并限制不超过 12 行
  const max_height = BITMAP_ROW_HEIGHT * 12;
  let height = width * (natural.height / natural.width);
  if (height > max_height) {
    height = max_height;
    width = height * (natural.width / natural.height);
  }
  if (height < BITMAP_ROW_HEIGHT)
    height = BITMAP_ROW_HEIGHT;
  return { width, height };
}

// 将特殊附件（图片/视频）批量加入位图布局：自动寻找不重叠空位并执行重叠合并
export async function add_special_assets_to_layout(
  layout: BitmapDocumentLayout,
  block_id: string,
  assets: AssetMeta[],
): Promise<BitmapDocumentLayout> {
  let next_layout = layout;
  const columns = next_layout.columns;
  const cell_width = BITMAP_CELL_WIDTH;
  const row_height = BITMAP_ROW_HEIGHT;
  for (const asset of assets) {
    const kind = special_attachment_kind(asset.mime);
    if (!kind)
      continue;
    const url = build_asset_url(asset.hash);
    const dimensions = await measure_media(url, kind);
    const size = initial_media_size(kind, dimensions);
    const cols = Math.max(1, Math.min(columns, Math.ceil(size.width / cell_width)));
    const rows = bitmap_placement_rows(size.height, row_height);
    const free = find_free_bitmap_placement(next_layout, block_id, cols, rows);
    const placement = create_special_placement({
      hash: asset.hash,
      name: asset.original_name,
      mime: asset.mime,
      size: asset.size,
      ext: asset.ext,
      kind,
      x_px: free.col * cell_width,
      y_px: free.row * row_height,
      width_px: size.width,
      height_px: size.height,
      columns,
    });
    next_layout = insert_special_attachment(next_layout, block_id, placement).layout;
  }
  return next_layout;
}
