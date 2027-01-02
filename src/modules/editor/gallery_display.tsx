import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { build_asset_url } from "../../shared/utils/asset";
import { format_size } from "../../shared/utils/format";
import FullscreenImage from "../../shared/components/FullscreenImage";
import {
  carousel_aspect_ratio,
  carousel_drag_offset,
  carousel_swipe_target,
  fit_image_size,
  type GalleryImage,
  type GalleryLayout,
} from "./gallery_utils";
import "./gallery.css";

interface GalleryDisplayProps {
  images: GalleryImage[];
  layout: GalleryLayout;
  // 传入时展示移除图片按钮（编辑态使用）
  on_remove?: (index: number) => void;
  // 传入时展示重命名按钮（编辑态使用）
  on_rename?: (index: number) => void;
}

// 滑动图集视口最小高度（px）
const CAROUSEL_MIN_HEIGHT = 140;
// 滑动图集视口最大高度（px）
const CAROUSEL_MAX_HEIGHT = 560;
// 滑动图集视口最大高度占窗口高度比例
const CAROUSEL_MAX_VIEWPORT_RATIO = 0.58;
// 滑动图集默认宽高比
const CAROUSEL_DEFAULT_RATIO = 16 / 9;

// 读取图片地址（浏览器预览环境返回空串）
function image_url(hash: string): string {
  return hash ? build_asset_url(hash) : "";
}

// 图片加载占位
function GalleryMedia({
  image,
  className,
  on_load,
  eager = false,
  image_style,
}: {
  image: GalleryImage;
  className: string;
  // 图片加载完成回调（返回原始宽高，用于自适应尺寸计算）
  on_load?: (natural_width: number, natural_height: number) => void;
  // 是否立即加载（滑动图集当前图片使用）
  eager?: boolean;
  // 图片内联尺寸样式（滑动图集使用显式像素宽高保证完整展示）
  image_style?: CSSProperties;
}) {
  const url = image_url(image.hash);
  const name = image.name || "未命名图片";
  if (!url) {
    return (
      <span className={`gallery-placeholder ${className}`} style={image_style}>
        {image.ext?.toUpperCase() || "IMG"}
      </span>
    );
  }
  return (
    <img
      className={className}
      src={url}
      alt={name}
      draggable={false}
      loading={eager ? "eager" : "lazy"}
      style={image_style}
      ref={(node) => {
        if (node && node.complete && node.naturalWidth > 0)
          on_load?.(node.naturalWidth, node.naturalHeight);
      }}
      onLoad={(event) => on_load?.(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)}
    />
  );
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
  // 是否进入应用内沉浸全屏预览
  const [fullscreen, set_fullscreen] = useState(false);
  const image = images[index];
  if (!image)
    return null;
  const url = image_url(image.hash);
  const name = image.name || "未命名图片";
  if (fullscreen && url) {
    return (
      <FullscreenImage
        src={url}
        name={name}
        position_text={`${index + 1} / ${images.length}`}
        on_close={() => set_fullscreen(false)}
        on_prev={images.length > 1 ? () => on_change((index - 1 + images.length) % images.length) : undefined}
        on_next={images.length > 1 ? () => on_change((index + 1) % images.length) : undefined}
      />
    );
  }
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
          {url && (
            <button
              type="button"
              className="gallery-lightbox-fullscreen"
              title="全屏查看"
              data-gallery-fullscreen="true"
              onClick={() => set_fullscreen(true)}
            >
              全屏
            </button>
          )}
          <button type="button" className="gallery-lightbox-close" onClick={on_close}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

// 图集展示组件：九宫格 / 列表 / 滑动，可复用于编辑器与阅读窗口
export default function GalleryDisplay({ images, layout, on_remove, on_rename }: GalleryDisplayProps) {
  const [current, set_current] = useState(0);
  const [preview_index, set_preview_index] = useState<number | null>(null);
  // 各图片加载后的原始宽高（键为 哈希-索引）
  const [dimensions_map, set_dimensions_map] = useState<Record<string, { width: number; height: number }>>({});
  // 滑动视口实测宽度与高度上限（按像素显式计算高度，保证图片完整展示）
  const viewport_ref = useRef<HTMLDivElement | null>(null);
  const [viewport_width, set_viewport_width] = useState(0);
  const [viewport_limit, set_viewport_limit] = useState(() =>
    typeof window === "undefined"
      ? 420
      : Math.min(CAROUSEL_MAX_HEIGHT, Math.max(180, Math.round(window.innerHeight * CAROUSEL_MAX_VIEWPORT_RATIO))),
  );
  // 滑动拖动实时位移与拖动状态
  const [drag_offset, set_drag_offset] = useState(0);
  const [dragging, set_dragging] = useState(false);
  // 滑动拖动会话
  const drag_ref = useRef<{
    pointer_id: number;
    start_x: number;
    moved: boolean;
    latest_delta: number;
  } | null>(null);
  // 拖动结束后抑制一次点击放大
  const suppress_click_ref = useRef(false);

  // 图片数量变化时收敛越界索引
  useEffect(() => {
    set_current((value) => Math.min(value, Math.max(0, images.length - 1)));
    set_preview_index((value) =>
      value === null ? null : value >= images.length ? (images.length > 0 ? images.length - 1 : null) : value,
    );
  }, [images.length]);

  // 监听滑动视口宽度与窗口高度变化，用于像素级自适应高度计算
  useEffect(() => {
    const element = viewport_ref.current;
    if (!element || layout !== "carousel")
      return;
    const update = () => {
      const width = element.clientWidth;
      set_viewport_width((previous) => (previous === width ? previous : width));
      const limit = Math.min(
        CAROUSEL_MAX_HEIGHT,
        Math.max(180, Math.round(window.innerHeight * CAROUSEL_MAX_VIEWPORT_RATIO)),
      );
      set_viewport_limit((previous) => (previous === limit ? previous : limit));
    };
    update();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [layout, images.length]);

  if (images.length === 0) {
    return <div className="gallery-empty">图集暂无图片</div>;
  }

  // 当前图片键与自适应视口宽高比
  const current_key = `${images[current]?.hash ?? ""}-${current}`;
  const current_dimensions = dimensions_map[current_key];
  const current_ratio = current_dimensions
    ? carousel_aspect_ratio(current_dimensions.width, current_dimensions.height) ||
      String(Math.round(CAROUSEL_DEFAULT_RATIO * 10000) / 10000)
    : String(Math.round(CAROUSEL_DEFAULT_RATIO * 10000) / 10000);
  const current_ratio_number = Number(current_ratio) || CAROUSEL_DEFAULT_RATIO;
  const desired_height = viewport_width > 0 ? viewport_width / current_ratio_number : 220;
  const carousel_height = Math.round(
    Math.min(viewport_limit, Math.max(CAROUSEL_MIN_HEIGHT, desired_height)),
  );

  // 记录指定图片的原始宽高
  function record_dimensions(key: string, natural_width: number, natural_height: number) {
    if (!Number.isFinite(natural_width) || !Number.isFinite(natural_height) || natural_width <= 0 || natural_height <= 0)
      return;
    set_dimensions_map((previous) => {
      const existing = previous[key];
      if (existing && existing.width === natural_width && existing.height === natural_height)
        return previous;
      return { ...previous, [key]: { width: natural_width, height: natural_height } };
    });
  }

  // 切换滑动式索引（限制在合法范围）
  function step_carousel(delta: number) {
    set_current((value) => Math.min(images.length - 1, Math.max(0, value + delta)));
  }

  // 点击滑动图片打开放大预览（拖动后不触发）
  function handle_slide_click(index: number) {
    if (suppress_click_ref.current)
      return;
    set_preview_index(index);
  }

  // 处理滑动式指针按下：记录拖动起点并捕获指针
  function handle_pointer_down(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || images.length <= 1)
      return;
    const target = event.target as HTMLElement | null;
    // 导航按钮与底部控件不参与拖动
    if (target?.closest(".gallery-carousel-nav"))
      return;
    drag_ref.current = {
      pointer_id: event.pointerId,
      start_x: event.clientX,
      moved: false,
      latest_delta: 0,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 指针捕获不可用时依赖元素上的冒泡事件
    }
    set_dragging(true);
  }

  // 处理滑动式指针移动：实时跟手位移
  function handle_pointer_move(event: ReactPointerEvent<HTMLDivElement>) {
    const session = drag_ref.current;
    if (!session || session.pointer_id !== event.pointerId)
      return;
    const delta = event.clientX - session.start_x;
    if (!session.moved && Math.abs(delta) < 6)
      return;
    session.moved = true;
    session.latest_delta = delta;
    set_drag_offset(carousel_drag_offset(delta, current, images.length));
  }

  // 结束拖动：达到阈值翻页并复位位移
  function finish_drag(event: ReactPointerEvent<HTMLDivElement>) {
    const session = drag_ref.current;
    if (!session || session.pointer_id !== event.pointerId)
      return;
    drag_ref.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // 忽略已释放的指针捕获
    }
    set_dragging(false);
    set_drag_offset(0);
    if (!session.moved)
      return;
    const target = carousel_swipe_target(session.latest_delta, 36, current, images.length);
    if (target !== current)
      set_current(target);
    suppress_click_ref.current = true;
    window.setTimeout(() => {
      suppress_click_ref.current = false;
    }, 0);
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
              {on_rename && (
                <button
                  type="button"
                  className="gallery-rename gallery-remove-text"
                  title="重命名图片附件"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => on_rename(index)}
                >
                  重命名
                </button>
              )}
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
            ref={viewport_ref}
            className="gallery-carousel-viewport"
            data-carousel-ratio={current_ratio}
            data-carousel-height={carousel_height}
            style={{ height: `${carousel_height}px` }}
            onPointerDown={handle_pointer_down}
            onPointerMove={handle_pointer_move}
            onPointerUp={finish_drag}
            onPointerCancel={finish_drag}
          >
            <div
              className={`gallery-carousel-track${dragging ? " gallery-carousel-track-dragging" : ""}`}
              style={{
                height: `${carousel_height}px`,
                transform: `translateX(calc(-${current * 100}% + ${drag_offset}px))`,
              }}
            >
              {images.map((image, index) => {
                const key = `${image.hash}-${index}`;
                const dimensions = dimensions_map[key];
                const fitted = dimensions && viewport_width > 0
                  ? fit_image_size(dimensions.width, dimensions.height, viewport_width, carousel_height)
                  : null;
                const image_style: CSSProperties | undefined = fitted
                  ? { width: `${fitted.width}px`, height: `${fitted.height}px` }
                  : undefined;
                return (
                  <div
                    className="gallery-carousel-slide"
                    key={key}
                    style={{ height: `${carousel_height}px` }}
                  >
                    <button
                      type="button"
                      className="gallery-carousel-media"
                      style={{ height: `${carousel_height}px` }}
                      title={image.name || "查看图片"}
                      onClick={() => handle_slide_click(index)}
                    >
                      <GalleryMedia
                        image={image}
                        className="gallery-carousel-image"
                        eager={Math.abs(index - current) <= 1}
                        image_style={image_style}
                        on_load={(natural_width, natural_height) =>
                          record_dimensions(key, natural_width, natural_height)
                        }
                      />
                    </button>
                  </div>
                );
              })}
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
            {on_rename && (
              <button
                type="button"
                className="gallery-rename gallery-remove-text"
                title="重命名当前图片附件"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => on_rename(current)}
              >
                重命名
              </button>
            )}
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
