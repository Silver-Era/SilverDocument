// 全屏媒体遮罩的键盘按键动作
export type MediaOverlayKeyAction = "close" | "prev" | "next" | null;

// 根据按键与可用切换项返回全屏媒体遮罩操作
export function media_overlay_key_action(
  key: string,
  has_prev: boolean,
  has_next: boolean,
): MediaOverlayKeyAction {
  if (key === "Escape")
    return "close";
  if (key === "ArrowLeft" && has_prev)
    return "prev";
  if (key === "ArrowRight" && has_next)
    return "next";
  return null;
}
