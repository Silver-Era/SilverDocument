import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { build_asset_url } from "../../shared/utils/asset";
import { format_size } from "../../shared/utils/format";
import type { GalleryImage, GalleryLayout } from "./gallery_utils";
import "./gallery.css";

interface GalleryDisplayProps {
  images: GalleryImage[];
  layout: GalleryLayout;
  // 传入时展示移除图片按钮（编辑态使用）
  on_remove?: (index: number) => void;
}

// 读取图片地址（浏览器预览环境返回空串）
function image_url(hash: string): string {
  return hash ? build_asset_url(hash) : "";
}

// 图片加载占位
function GalleryMedia({ image, className }: { image: GalleryImage; className: string }) {
  const url = image_url(image.hash);
  const name = image.name || "未命名图片";
  if (!url) {
    return <span className={`gallery-placeholder ${className}`}>{image.ext?.toUpperCase() || "IMG"}</span>;
  }
  return <img className={className} src={url} alt={name} draggable={false} loading="lazy" />;
}

// 图片放大预览层
function GalleryLightbox({
  images,
  index,
  on_close,
  on_change,
}: {
  images: GalleryImage[];
  index: number;
  on_close: () => void;
  on_change: (index: number) => void;
}) {
  const image = images[index];
  if (!image)
    return null;
  const url = image_url(image.hash);
  const name = image.name || "未命名图片";
  return (
    <div
      className="gallery-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="图片预览"
      onClick={on_close}
    >
      <div className="gallery-lightbox-inner" onClick={(event) => event.stopPropagation()}>
        <div className="gallery-lightbox-stage">
          {url ? (
            <img className="gallery-lightbox-image" src={url} alt={name} draggable={false} />
          ) : (
            <span className="gallery-lightbox-placeholder">{image.ext?.toUpperCase() || "IMG"}</span>
          )}
          {images.length > 1 && (
            <button
              type="button"
              className="gallery-lightbox-nav gallery-lightbox-prev"
              title="上一张"
              onClick={() => on_change((index - 1 + images.length) % images.length)}
            >
              ‹
            </button>
          )}
          {images.length > 1 && (
            <button
              type="button"
              className="gallery-lightbox-nav gallery-lightbox-next"
              title="下一张"
              onClick={() => on_change((index + 1) % images.length)}
            >
              ›
            </button>
          )}
        </div>
        <div className="gallery-lightbox-bar">
          <span className="gallery-lightbox-name" title={name}>{name}</span>
          <span className="gallery-lightbox-meta">
            {index + 1} / {images.length} · {format_size(image.size)}
          </span>
          <button type="button" className="gallery-lightbox-close" onClick={on_close}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

// 图集展示组件：九宫格 / 列表 / 滑动，可复用于编辑器与阅读窗口
export default function GalleryDisplay({ images, layout, on_remove }: GalleryDisplayProps) {
  const [current, set_current] = useState(0);
  const [preview_index, set_preview_index] = useState<number | null>(null);
  // 滑动拖拽起点
  const drag_start_ref = useRef<number | null>(null);

  // 图片数量变化时收敛越界索引
  useEffect(() => {
    set_current((value) => Math.min(value, Math.max(0, images.length - 1)));
    set_preview_index((value) =>
      value === null ? null : value >= images.length ? (images.length > 0 ? images.length - 1 : null) : value,
    );
  }, [images.length]);

  if (images.length === 0) {
    return <div className="gallery-empty">图集暂无图片</div>;
  }

  // 切换滑动式索引（限制在合法范围）
  function step_carousel(delta: number) {
    set_current((value) => Math.min(images.length - 1, Math.max(0, value + delta)));
  }

  // 处理滑动式指针按下
  function handle_pointer_down(event: ReactPointerEvent<HTMLDivElement>) {
    drag_start_ref.current = event.clientX;
  }

  // 处理滑动式指针抬起：检测水平滑动距离
  function handle_pointer_up(event: ReactPointerEvent<HTMLDivElement>) {
    const start = drag_start_ref.current;
    drag_start_ref.current = null;
    if (start === null)
      return;
    const delta = event.clientX - start;
    if (Math.abs(delta) < 36)
      return;
    step_carousel(delta < 0 ? 1 : -1);
  }

  return (
    <div className={`gallery-display gallery-display-${layout}`}>
      {layout === "grid" && (
        <div className="gallery-grid">
          {images.map((image, index) => (
            <figure className="gallery-grid-item" key={`${image.hash}-${index}`}>
              <button
                type="button"
                className="gallery-grid-button"
                title={image.name || "查看图片"}
                onClick={() => set_preview_index(index)}
              >
                <GalleryMedia image={image} className="gallery-grid-image" />
              </button>
              {on_remove && (
                <button
                  type="button"
                  className="gallery-remove gallery-remove-corner"
                  title="从图集移除这张图片"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    event.stopPropagation();
                    on_remove(index);
                  }}
                >
                  ×
                </button>
              )}
            </figure>
          ))}
        </div>
      )}

      {layout === "list" && (
        <div className="gallery-list">
          {images.map((image, index) => (
            <div className="gallery-list-item" key={`${image.hash}-${index}`}>
              <button
                type="button"
                className="gallery-list-thumb"
                title={image.name || "查看图片"}
                onClick={() => set_preview_index(index)}
              >
                <GalleryMedia image={image} className="gallery-list-image" />
              </button>
              <div className="gallery-list-info">
                <span className="gallery-image-name" title={image.name}>
                  {image.name || "未命名图片"}
                </span>
                <span className="gallery-image-meta">
                  {format_size(image.size)} · {(image.mime || "image/*").replace(/^image\//, "")}
                </span>
              </div>
              {on_remove && (
                <button
                  type="button"
                  className="gallery-remove gallery-remove-text"
                  title="从图集移除这张图片"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => on_remove(index)}
                >
                  移除
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {layout === "carousel" && (
        <div className="gallery-carousel">
          <div
            className="gallery-carousel-viewport"
            onPointerDown={handle_pointer_down}
            onPointerUp={handle_pointer_up}
          >
            <div
              className="gallery-carousel-track"
              style={{ transform: `translateX(-${current * 100}%)` }}
            >
              {images.map((image, index) => (
                <div className="gallery-carousel-slide" key={`${image.hash}-${index}`}>
                  <button
                    type="button"
                    className="gallery-carousel-media"
                    title={image.name || "查看图片"}
                    onClick={() => set_preview_index(index)}
                  >
                    <GalleryMedia image={image} className="gallery-carousel-image" />
                  </button>
                </div>
              ))}
            </div>
            {images.length > 1 && (
              <button
                type="button"
                className="gallery-carousel-nav gallery-carousel-prev"
                title="上一张"
                disabled={current <= 0}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => step_carousel(-1)}
              >
                ‹
              </button>
            )}
            {images.length > 1 && (
              <button
                type="button"
                className="gallery-carousel-nav gallery-carousel-next"
                title="下一张"
                disabled={current >= images.length - 1}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => step_carousel(1)}
              >
                ›
              </button>
            )}
          </div>
          <div className="gallery-carousel-footer">
            <span className="gallery-carousel-counter">
              {current + 1} / {images.length}
            </span>
            <div className="gallery-carousel-dots">
              {images.map((image, index) => (
                <button
                  key={`${image.hash}-dot-${index}`}
                  type="button"
                  className={`gallery-carousel-dot${index === current ? " gallery-carousel-dot-active" : ""}`}
                  title={`第 ${index + 1} 张：${image.name || "未命名图片"}`}
                  aria-label={`第 ${index + 1} 张`}
                  onClick={() => set_current(index)}
                />
              ))}
            </div>
            <span className="gallery-carousel-name" title={images[current]?.name}>
              {images[current]?.name || "未命名图片"}
            </span>
            {on_remove && (
              <button
                type="button"
                className="gallery-remove gallery-remove-text"
                title="从图集移除当前图片"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => on_remove(current)}
              >
                移除当前
              </button>
            )}
          </div>
        </div>
      )}

      {preview_index !== null && images[preview_index] && (
        <GalleryLightbox
          images={images}
          index={preview_index}
          on_close={() => set_preview_index(null)}
          on_change={set_preview_index}
        />
      )}
    </div>
  );
}
