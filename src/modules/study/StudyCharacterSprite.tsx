import { useEffect, useState } from "react";

// 精灵表：4×4 共 16 帧，按从左到右、从上到下顺序播放
const SPRITE_URL = "/guanxingcai_idle_4x4.png";
const SPRITE_COLUMNS = 4;
const SPRITE_ROWS = 4;
const SPRITE_FRAMES = SPRITE_COLUMNS * SPRITE_ROWS;
// 待机阅读循环帧率（帧/秒），缓慢自然
const SPRITE_FPS = 8;

// 书房界面关星采待机精灵动画（透明叠加在场景人物位置，不拦截点击）
export default function StudyCharacterSprite() {
  const [frame, set_frame] = useState(0);

  useEffect(() => {
    let timer: number | null = null;
    let reduced_motion = false;
    try {
      reduced_motion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
      reduced_motion = false;
    }
    // 减少动态偏好时仅显示首帧静态姿势
    if (reduced_motion)
      return;
    timer = window.setInterval(() => {
      set_frame((current) => (current + 1) % SPRITE_FRAMES);
    }, 1000 / SPRITE_FPS);
    return () => {
      if (timer !== null)
        window.clearInterval(timer);
    };
  }, []);

  const column = frame % SPRITE_COLUMNS;
  const row = Math.floor(frame / SPRITE_COLUMNS);
  const position_x = `${(column / (SPRITE_COLUMNS - 1)) * 100}%`;
  const position_y = `${(row / (SPRITE_ROWS - 1)) * 100}%`;

  return (
    <div
      className="study-character-sprite"
      data-study-character-sprite="true"
      data-sprite-frame={frame}
      aria-hidden="true"
      style={{
        backgroundImage: `url("${SPRITE_URL}")`,
        backgroundPosition: `${position_x} ${position_y}`,
      }}
    />
  );
}
