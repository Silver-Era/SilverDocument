import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { Book } from "../../shared/ipc/types";
import BookCover from "./BookCover";
import "./BookInspector.css";

interface BookInspectorProps {
  book: Book;
  on_close: () => void;
}

// 书籍检视的拖拽旋转会话
interface RotateSession {
  pointer_id: number;
  start_x: number;
  start_y: number;
  start_yaw: number;
  start_pitch: number;
}

// 默认展示角度：略偏转以同时看到正面书封与侧面书脊
const DEFAULT_YAW = 24;
const DEFAULT_PITCH = -8;
const MIN_PITCH = -85;
const MAX_PITCH = 85;

// 一键查看各面的预设角度
const FACE_PRESETS: { id: string; label: string; yaw: number; pitch: number }[] = [
  { id: "front", label: "正面", yaw: 0, pitch: 0 },
  { id: "spine", label: "侧面（书脊）", yaw: 90, pitch: 0 },
  { id: "back", label: "背面", yaw: 180, pitch: 0 },
  { id: "fore-edge", label: "书口", yaw: -90, pitch: 0 },
  { id: "top", label: "顶部", yaw: 0, pitch: -75 },
  { id: "bottom", label: "底部", yaw: 0, pitch: 75 },
];

// 规范化角度到 [0, 360)
function normalize_angle(value: number): number {
  return ((value % 360) + 360) % 360;
}

// 限制俯仰角范围，避免万向锁翻转造成画面跳变
function clamp_pitch(value: number): number {
  return Math.min(MAX_PITCH, Math.max(MIN_PITCH, value));
}

// 根据当前旋转角度推断正对观察者的面
export function resolve_visible_face(yaw: number, pitch: number): string {
  if (pitch <= -58)
    return "顶部";
  if (pitch >= 58)
    return "底部";
  const normalized_yaw = normalize_angle(yaw);
  if (normalized_yaw >= 45 && normalized_yaw < 135)
    return "侧面（书脊）";
  if (normalized_yaw >= 135 && normalized_yaw < 225)
    return "背面";
  if (normalized_yaw >= 225 && normalized_yaw < 315)
    return "书口";
  return "正面";
}

// 书籍 3D 检视弹窗：CSS 3D 六面体书模，支持拖拽自由翻转查看各个书面
export default function BookInspector({ book, on_close }: BookInspectorProps) {
  const [yaw, set_yaw] = useState(DEFAULT_YAW);
  const [pitch, set_pitch] = useState(DEFAULT_PITCH);
  const [dragging, set_dragging] = useState(false);
  const [transitioning, set_transitioning] = useState(false);
  const rotate_session_ref = useRef<RotateSession | null>(null);

  // Esc 关闭检视弹窗
  useEffect(() => {
    function handle_keydown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        on_close();
      }
    }
    window.addEventListener("keydown", handle_keydown);
    return () => window.removeEventListener("keydown", handle_keydown);
  }, [on_close]);

  // 重置到默认展示角度
  function reset_view() {
    set_transitioning(true);
    set_yaw(DEFAULT_YAW);
    set_pitch(DEFAULT_PITCH);
  }

  // 切换到预设面
  function apply_preset(next_yaw: number, next_pitch: number) {
    set_transitioning(true);
    set_yaw(next_yaw);
    set_pitch(next_pitch);
  }

  // 开始拖拽旋转
  function handle_pointer_down(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0)
      return;
    event.preventDefault();
    const stage = event.currentTarget;
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {
      // 指针捕获不可用时依赖元素冒泡事件
    }
    rotate_session_ref.current = {
      pointer_id: event.pointerId,
      start_x: event.clientX,
      start_y: event.clientY,
      start_yaw: yaw,
      start_pitch: pitch,
    };
    set_dragging(true);
    set_transitioning(false);
  }

  // 拖拽旋转中：横向拖动改变水平旋转，纵向拖动改变俯仰角
  function handle_pointer_move(event: ReactPointerEvent<HTMLDivElement>) {
    const session = rotate_session_ref.current;
    if (!session || session.pointer_id !== event.pointerId)
      return;
    event.preventDefault();
    const delta_x = event.clientX - session.start_x;
    const delta_y = event.clientY - session.start_y;
    set_yaw(session.start_yaw + delta_x * 0.55);
    set_pitch(clamp_pitch(session.start_pitch - delta_y * 0.45));
  }

  // 结束拖拽
  function finish_rotate(event: ReactPointerEvent<HTMLDivElement>) {
    const session = rotate_session_ref.current;
    if (!session || session.pointer_id !== event.pointerId)
      return;
    rotate_session_ref.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // 忽略已释放的指针捕获
    }
    set_dragging(false);
  }

  const current_face = resolve_visible_face(yaw, pitch);
  const normalized_yaw = Math.round(normalize_angle(yaw));
  const rounded_pitch = Math.round(pitch);

  return (
    <div
      className="book-inspector-overlay"
      data-book-inspector="true"
      role="dialog"
      aria-modal="true"
      aria-label={`书籍检视：${book.name}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget)
          on_close();
      }}
    >
      <div className="book-inspector-panel">
        <header className="book-inspector-head">
          <div className="book-inspector-title">
            <span className="book-inspector-kicker">书籍检视</span>
            <h2>{book.name}</h2>
          </div>
          <button
            type="button"
            className="book-inspector-close"
            title="关闭检视（Esc）"
            onClick={on_close}
          >
            关闭
          </button>
        </header>

        <div
          className={`book-inspector-stage${dragging ? " book-inspector-stage-dragging" : ""}`}
          onPointerDown={handle_pointer_down}
          onPointerMove={handle_pointer_move}
          onPointerUp={finish_rotate}
          onPointerCancel={finish_rotate}
          onDoubleClick={reset_view}
          title="按住拖拽自由翻转书籍，双击复位"
        >
          <div
            className={`book-inspector-book${transitioning && !dragging ? " book-inspector-book-animated" : ""}`}
            data-yaw={normalized_yaw}
            data-pitch={rounded_pitch}
            data-dragging={dragging ? "true" : "false"}
            style={{ transform: `rotateX(${pitch}deg) rotateY(${yaw}deg)` }}
          >
            <div className="book-face book-face-front" data-book-face="front">
              <BookCover book={book} side="front" />
            </div>
            <div className="book-face book-face-back" data-book-face="back">
              <BookCover book={book} side="back" />
            </div>
            <div className="book-face book-face-spine" data-book-face="spine">
              <BookCover book={book} side="spine" />
            </div>
            <div className="book-face book-face-pages book-face-fore-edge" data-book-face="fore-edge">
              <span className="book-face-page-label">书口 · 书页边</span>
            </div>
            <div className="book-face book-face-pages book-face-top" data-book-face="top">
              <span className="book-face-page-label">顶部书页</span>
            </div>
            <div className="book-face book-face-pages book-face-bottom" data-book-face="bottom">
              <span className="book-face-page-label">底部书页</span>
            </div>
          </div>
          <div className="book-inspector-floor-shadow" aria-hidden="true" />
        </div>

        <div className="book-inspector-status">
          <span className="book-inspector-face-badge" data-current-face={current_face}>
            当前面：{current_face}
          </span>
          <span className="book-inspector-angles">
            Yaw {normalized_yaw}° · Pitch {rounded_pitch}°
          </span>
          <span className="book-inspector-hint">按住拖拽自由翻转 · 双击复位 · Esc 关闭</span>
        </div>

        <div className="book-inspector-controls">
          {FACE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="book-inspector-preset"
              onClick={() => apply_preset(preset.yaw, preset.pitch)}
            >
              {preset.label}
            </button>
          ))}
          <button
            type="button"
            className="book-inspector-preset book-inspector-preset-reset"
            onClick={reset_view}
          >
            复位
          </button>
        </div>
      </div>
    </div>
  );
}
