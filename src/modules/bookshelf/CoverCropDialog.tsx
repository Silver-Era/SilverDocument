import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { BookCoverSide } from "../../shared/ipc/book";
import { parse_app_error } from "../../shared/ipc/error";
import {
  COVER_ASPECT_LABELS,
  COVER_OUTPUT_SIZES,
  cover_aspect_ratio,
  create_initial_crop,
  crop_percent_style,
  move_crop,
  resize_crop,
  type CropHandle,
  type CropRect,
  type ImageSize,
} from "./cover_crop";
import { book_cover_side_label } from "./BookCover";
import "./CoverCropDialog.css";

// 裁剪完成后的输出数据
export interface CroppedCoverPayload {
  base64: string;
  width: number;
  height: number;
  file_name: string;
  mime: string;
  ext: string;
}

interface CoverCropDialogProps {
  book_name: string;
  side: BookCoverSide;
  image_data_url: string;
  source_file_name: string;
  on_confirm: (payload: CroppedCoverPayload) => Promise<void>;
  on_close: () => void;
}

// 拖拽会话状态
interface DragSession {
  mode: "move" | `resize-${CropHandle}`;
  start_x: number;
  start_y: number;
  start_crop: CropRect;
  // 每个屏幕像素对应的图片自然像素数
  scale: number;
}

const CROP_HANDLES: CropHandle[] = ["nw", "ne", "sw", "se"];

// 书封图片裁剪弹窗：选中框可移动、四角自由缩放并锁定书封固定长宽比
export default function CoverCropDialog({
  book_name,
  side,
  image_data_url,
  source_file_name,
  on_confirm,
  on_close,
}: CoverCropDialogProps) {
  const aspect = cover_aspect_ratio(side);
  const output_size = COVER_OUTPUT_SIZES[side];
  const side_label = book_cover_side_label(side);
  const img_ref = useRef<HTMLImageElement | null>(null);
  const drag_session_ref = useRef<DragSession | null>(null);
  const [natural, set_natural] = useState<ImageSize>({ width: 0, height: 0 });
  const [crop, set_crop] = useState<CropRect>({ x: 0, y: 0, width: 0, height: 0 });
  const [dragging, set_dragging] = useState(false);
  const [submitting, set_submitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Esc 关闭裁剪弹窗
  useEffect(() => {
    function handle_keydown(event: KeyboardEvent) {
      if (event.key === "Escape" && !submitting) {
        event.preventDefault();
        on_close();
      }
    }
    window.addEventListener("keydown", handle_keydown);
    return () => window.removeEventListener("keydown", handle_keydown);
  }, [on_close, submitting]);

  // 图片加载完成后初始化最大居中选区
  function handle_image_load() {
    const image = img_ref.current;
    if (!image || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
      setError("图片加载失败，请更换图片后重试");
      return;
    }
    const size = { width: image.naturalWidth, height: image.naturalHeight };
    set_natural(size);
    set_crop(create_initial_crop(size, aspect));
    setError(null);
  }

  // 重置选区为最大居中选区
  function handle_reset_crop() {
    if (natural.width <= 0 || natural.height <= 0)
      return;
    set_crop(create_initial_crop(natural, aspect));
    setError(null);
  }

  // 开始拖动选区或缩放手柄
  function begin_drag(
    event: ReactPointerEvent<HTMLElement>,
    mode: DragSession["mode"],
  ) {
    if (submitting || natural.width <= 0)
      return;
    const image = img_ref.current;
    if (!image)
      return;
    const rect = image.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0)
      return;
    event.preventDefault();
    event.stopPropagation();
    drag_session_ref.current = {
      mode,
      start_x: event.clientX,
      start_y: event.clientY,
      start_crop: crop,
      scale: natural.width / rect.width,
    };
    set_dragging(true);
  }

  // 拖拽中实时更新选区（移动 / 锁定比例缩放）
  useEffect(() => {
    if (!dragging)
      return;
    function handle_move(event: PointerEvent) {
      const session = drag_session_ref.current;
      if (!session || natural.width <= 0 || natural.height <= 0)
        return;
      const dx = (event.clientX - session.start_x) * session.scale;
      const dy = (event.clientY - session.start_y) * session.scale;
      if (session.mode === "move") {
        set_crop(move_crop(natural, session.start_crop, dx, dy));
        return;
      }
      const handle = session.mode.replace("resize-", "") as CropHandle;
      set_crop(resize_crop(natural, session.start_crop, handle, dx, dy, aspect));
    }
    function handle_up() {
      drag_session_ref.current = null;
      set_dragging(false);
    }
    window.addEventListener("pointermove", handle_move);
    window.addEventListener("pointerup", handle_up);
    window.addEventListener("pointercancel", handle_up);
    return () => {
      window.removeEventListener("pointermove", handle_move);
      window.removeEventListener("pointerup", handle_up);
      window.removeEventListener("pointercancel", handle_up);
    };
  }, [dragging, natural, aspect]);

  // 裁剪预览的图片定位样式
  const preview_image_style = useMemo(() => {
    if (natural.width <= 0 || natural.height <= 0 || crop.width <= 0 || crop.height <= 0)
      return undefined;
    return {
      width: `${(natural.width / crop.width) * 100}%`,
      height: `${(natural.height / crop.height) * 100}%`,
      left: `${-(crop.x / crop.width) * 100}%`,
      top: `${-(crop.y / crop.height) * 100}%`,
    };
  }, [natural, crop]);

  // 输出裁剪后的 PNG 并交给父组件导入绑定
  async function handle_confirm() {
    if (submitting || natural.width <= 0 || crop.width <= 0 || crop.height <= 0)
      return;
    const image = img_ref.current;
    if (!image) {
      setError("图片未就绪");
      return;
    }
    set_submitting(true);
    setError(null);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = output_size.width;
      canvas.height = output_size.height;
      const context = canvas.getContext("2d");
      if (!context)
        throw new Error("无法创建裁剪画布");
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(
        image,
        crop.x,
        crop.y,
        crop.width,
        crop.height,
        0,
        0,
        output_size.width,
        output_size.height,
      );
      const data_url = canvas.toDataURL("image/png");
      const base64 = data_url.includes(",") ? data_url.split(",", 2)[1] : data_url;
      if (!base64)
        throw new Error("裁剪图片生成失败");
      const base_name = source_file_name.replace(/\.[^.]+$/, "") || "书封";
      await on_confirm({
        base64,
        width: output_size.width,
        height: output_size.height,
        file_name: `${base_name}-${side_label}-${output_size.width}x${output_size.height}.png`,
        mime: "image/png",
        ext: "png",
      });
      on_close();
    } catch (err) {
      setError(parse_app_error(err).message);
    } finally {
      set_submitting(false);
    }
  }

  return (
    <div
      className="cover-crop-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`裁剪${side_label}：${book_name}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting)
          on_close();
      }}
    >
      <div
        className="cover-crop-panel"
        data-cover-crop-dialog="true"
        data-crop-side={side}
        data-crop-ratio={COVER_ASPECT_LABELS[side]}
      >
        <header className="cover-crop-head">
          <div className="cover-crop-title">
            <span className="cover-crop-kicker">书封裁剪 · 固定比例 {COVER_ASPECT_LABELS[side]}</span>
            <h2>{side_label} · 《{book_name}》</h2>
          </div>
          <button
            type="button"
            className="cover-crop-close"
            title="关闭裁剪弹窗"
            onClick={on_close}
            disabled={submitting}
          >
            关闭
          </button>
        </header>

        <div className="cover-crop-body">
          <div className="cover-crop-stage">
            <div className="cover-crop-canvas-wrap">
              <img
                ref={img_ref}
                className="cover-crop-image"
                src={image_data_url}
                alt="待裁剪的书封图片"
                draggable={false}
                onLoad={handle_image_load}
              />
              {natural.width > 0 && (
                <div
                  className={`cover-crop-selection${dragging ? " cover-crop-selection-dragging" : ""}`}
                  data-crop-selection="true"
                  style={crop_percent_style(natural, crop)}
                  title="按住拖动选中的书封区域"
                  onPointerDown={(event) => begin_drag(event, "move")}
                >
                  <div className="cover-crop-grid" aria-hidden="true" />
                  {CROP_HANDLES.map((handle) => (
                    <span
                      key={handle}
                      className={`cover-crop-handle cover-crop-handle-${handle}`}
                      data-crop-handle={handle}
                      title="拖拽缩放选区（保持书封固定比例）"
                      onPointerDown={(event) =>
                        begin_drag(event, `resize-${handle}` as DragSession["mode"])
                      }
                    />
                  ))}
                </div>
              )}
            </div>
            <p className="cover-crop-stage-hint">
              {natural.width > 0
                ? "拖动选框可移动位置，拖拽四角手柄可自由缩放；选框比例固定为 " + COVER_ASPECT_LABELS[side]
                : "正在加载图片…"}
            </p>
          </div>

          <aside className="cover-crop-side">
            <div className="cover-crop-info">
              <h3>裁剪说明</h3>
              <p>
                书封长宽比例固定为 <strong>{COVER_ASPECT_LABELS[side]}</strong>，
                选中图片中的部分或全部内容后，将按固定比例输出为本地书封图片并保存到文档库。
              </p>
              <dl className="cover-crop-stats">
                <dt>原图尺寸</dt>
                <dd>
                  {natural.width > 0 ? `${natural.width} × ${natural.height} px` : "—"}
                </dd>
                <dt>选区尺寸</dt>
                <dd>
                  {natural.width > 0
                    ? `${Math.round(crop.width)} × ${Math.round(crop.height)} px`
                    : "—"}
                </dd>
                <dt>输出尺寸</dt>
                <dd>{output_size.width} × {output_size.height} px</dd>
                <dt>固定比例</dt>
                <dd>{COVER_ASPECT_LABELS[side]}</dd>
              </dl>
            </div>
            <div className="cover-crop-preview-block">
              <span className="cover-crop-preview-label">裁剪效果预览</span>
              <div className={`cover-crop-preview-frame cover-crop-preview-${side}`}>
                {preview_image_style && (
                  <img
                    className="cover-crop-preview-image"
                    src={image_data_url}
                    alt="裁剪效果预览"
                    style={preview_image_style}
                    draggable={false}
                  />
                )}
              </div>
            </div>
          </aside>
        </div>

        {error && <p className="cover-crop-error">{error}</p>}

        <footer className="cover-crop-footer">
          <button
            type="button"
            className="button-secondary"
            onClick={handle_reset_crop}
            disabled={submitting || natural.width <= 0}
          >
            重置选区
          </button>
          <span className="cover-crop-footer-spacer" />
          <button
            type="button"
            className="button-secondary"
            onClick={on_close}
            disabled={submitting}
          >
            取消
          </button>
          <button
            type="button"
            className="button-primary"
            onClick={() => void handle_confirm()}
            disabled={submitting || natural.width <= 0}
          >
            {submitting ? "正在裁剪并上传…" : "确定裁剪并上传"}
          </button>
        </footer>
      </div>
    </div>
  );
}

