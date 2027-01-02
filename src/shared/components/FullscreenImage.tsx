import { useEffect } from "react";
import { createPortal } from "react-dom";
import { media_overlay_key_action } from "../utils/media_overlay";
import "./FullscreenImage.css";

interface FullscreenImageProps {
  src: string;
  name?: string;
  // 序号文本（如 1 / 5，图集全屏预览使用）
  position_text?: string;
  on_close: () => void;
  on_prev?: () => void;
  on_next?: () => void;
}

// 图片应用内沉浸全屏预览遮罩
export default function FullscreenImage({
  src,
  name,
  position_text,
  on_close,
  on_prev,
  on_next,
}: FullscreenImageProps) {
  const has_prev = Boolean(on_prev);
  const has_next = Boolean(on_next);

  // 捕获阶段拦截 Esc 与左右方向键，避免触发阅读窗等底层快捷键
  useEffect(() => {
    function handle_keydown(event: KeyboardEvent) {
      const action = media_overlay_key_action(event.key, has_prev, has_next);
      const is_arrow = event.key === "ArrowLeft" || event.key === "ArrowRight";
      if (!action && !is_arrow)
        return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (action === "close")
        on_close();
      else if (action === "prev")
        on_prev?.();
      else if (action === "next")
        on_next?.();
    }
    window.addEventListener("keydown", handle_keydown, true);
    return () => window.removeEventListener("keydown", handle_keydown, true);
  }, [has_prev, has_next, on_close, on_prev, on_next]);

  return createPortal(
    <div
      className="fullscreen-image-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="图片全屏预览"
      data-fullscreen-image="true"
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={on_close}
    >
      <div className="fullscreen-image-bar" onClick={(event) => event.stopPropagation()}>
        <span className="fullscreen-image-name" title={name}>
          {name || "图片预览"}
        </span>
        {position_text && <span className="fullscreen-image-position">{position_text}</span>}
        <button
          type="button"
          className="fullscreen-image-close"
          title="退出全屏 (Esc)"
          data-fullscreen-image-close="true"
          onClick={on_close}
        >
          退出全屏
        </button>
      </div>
      <div className="fullscreen-image-stage">
        <img
          className="fullscreen-image"
          src={src}
          alt={name || "图片预览"}
          draggable={false}
          onClick={(event) => event.stopPropagation()}
        />
        {on_prev && (
          <button
            type="button"
            className="fullscreen-image-nav fullscreen-image-prev"
            title="上一张 (←)"
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              on_prev();
            }}
          >
            ‹
          </button>
        )}
        {on_next && (
          <button
            type="button"
            className="fullscreen-image-nav fullscreen-image-next"
            title="下一张 (→)"
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              on_next();
            }}
          >
            ›
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
