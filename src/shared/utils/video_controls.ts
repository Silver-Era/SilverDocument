// 视频可用倍速档位
export const VIDEO_PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

// 将秒数格式化为 mm:ss 或 h:mm:ss（非法或负值按 0 处理）
export function format_media_time(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0)
    return "00:00";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${pad(minutes)}:${pad(secs)}`;
}

// 将播放时间收敛到合法区间（时长未知或非法时返回 0）
export function clamp_video_time(value: number, duration: number): number {
  if (!Number.isFinite(value) || value <= 0)
    return 0;
  if (!Number.isFinite(duration) || duration <= 0)
    return 0;
  return Math.min(duration, value);
}

// 计算跳转后的播放时间并收敛到合法区间
export function jump_video_time(current: number, delta: number, duration: number): number {
  const base = Number.isFinite(current) && current > 0 ? current : 0;
  const offset = Number.isFinite(delta) ? delta : 0;
  return clamp_video_time(base + offset, duration);
}
