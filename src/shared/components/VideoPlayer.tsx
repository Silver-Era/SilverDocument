import { useEffect, useRef, useState } from "react";
import {
  VIDEO_PLAYBACK_RATES,
  clamp_video_time,
  format_media_time,
  jump_video_time,
} from "../utils/video_controls";
import "./VideoPlayer.css";

interface VideoPlayerProps {
  src: string;
  // 视频元素样式类（沿用各场景既有宽度、高度限制）
  className?: string;
  // 元数据加载完成回调（如编辑器附件读取视频原始宽度）
  on_loaded_metadata?: (video: HTMLVideoElement) => void;
}

// 通用视频播放器：进度拖动、重播、倍速、±5 秒跳转与播放暂停
export default function VideoPlayer({ src, className, on_loaded_metadata }: VideoPlayerProps) {
  const video_ref = useRef<HTMLVideoElement | null>(null);
  const [playing, set_playing] = useState(false);
  const [current_time, set_current_time] = useState(0);
  const [duration, set_duration] = useState(0);
  const [rate, set_rate] = useState(1);
  // 拖动进度条时使用独立预览值，避免 timeupdate 覆盖滑块位置
  const [dragging, set_dragging] = useState(false);
  const [drag_value, set_drag_value] = useState(0);

  // 元数据加载后同步时长、倍速并通知外部
  function handle_metadata(video: HTMLVideoElement) {
    const next_duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    set_duration(next_duration);
    video.playbackRate = rate;
    on_loaded_metadata?.(video);
  }

  // 切换视频源时复位进度状态并读取已缓存元数据
  useEffect(() => {
    set_playing(false);
    set_current_time(0);
    set_duration(0);
    set_dragging(false);
    set_drag_value(0);
    const video = video_ref.current;
    if (!video)
      return;
    video.playbackRate = rate;
    if (video.readyState >= 1)
      handle_metadata(video);
  }, [src]);

  // 倍速变化时立即应用到视频
  useEffect(() => {
    const video = video_ref.current;
    if (video)
      video.playbackRate = rate;
  }, [rate]);

  // 播放或暂停；播放结束后再次播放时从头回放
  async function toggle_play() {
    const video = video_ref.current;
    if (!video)
      return;
    if (video.paused || video.ended) {
      if (video.ended || (duration > 0 && video.currentTime >= duration - 0.05)) {
        video.currentTime = 0;
        set_current_time(0);
      }
      try {
        await video.play();
      } catch {
        // 忽略自动播放限制或媒体加载失败
      }
    } else {
      video.pause();
    }
  }

  // 从头重播
  async function replay() {
    const video = video_ref.current;
    if (!video)
      return;
    video.currentTime = 0;
    set_current_time(0);
    set_drag_value(0);
    try {
      await video.play();
    } catch {
      // 忽略播放失败
    }
  }

  // 跳转到指定时间
  function seek_to(seconds: number) {
    const video = video_ref.current;
    if (!video)
      return;
    const next = clamp_video_time(seconds, duration);
    video.currentTime = next;
    set_current_time(next);
    if (dragging)
      set_drag_value(next);
  }

  // 相对当前时间跳转（±5 秒）
  function jump(delta: number) {
    const base = dragging ? drag_value : current_time;
    seek_to(jump_video_time(base, delta, duration));
  }

  // 切换倍速
  function change_rate(value: number) {
    if (!Number.isFinite(value) || value <= 0)
      return;
    set_rate(value);
    const video = video_ref.current;
    if (video)
      video.playbackRate = value;
  }

  const display_time = dragging ? drag_value : current_time;
  const progress_value = duration > 0 ? Math.min(duration, Math.max(0, display_time)) : 0;

  return (
    <div
      className="video-player"
      data-video-player="true"
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <video
        ref={video_ref}
        className={`video-player-video${className ? ` ${className}` : ""}`}
        src={src}
        preload="metadata"
        playsInline
        onClick={() => void toggle_play()}
        onLoadedMetadata={(event) => handle_metadata(event.currentTarget)}
        onDurationChange={(event) => handle_metadata(event.currentTarget)}
        onTimeUpdate={(event) => {
          if (!dragging)
            set_current_time(event.currentTarget.currentTime);
        }}
        onPlay={() => set_playing(true)}
        onPause={() => set_playing(false)}
        onEnded={(event) => {
          set_playing(false);
          set_current_time(duration > 0 ? duration : event.currentTarget.currentTime);
        }}
      />
      <div className="video-player-controls">
        <input
          type="range"
          className="video-player-progress"
          aria-label="播放进度"
          data-video-progress="true"
          min={0}
          max={duration > 0 ? duration : 1}
          step={0.01}
          value={progress_value}
          disabled={duration <= 0}
          onPointerDown={() => {
            set_dragging(true);
            set_drag_value(current_time);
          }}
          onPointerUp={() => set_dragging(false)}
          onPointerCancel={() => set_dragging(false)}
          onBlur={() => set_dragging(false)}
          onChange={(event) => {
            const next = clamp_video_time(Number(event.target.value), duration);
            if (dragging)
              set_drag_value(next);
            set_current_time(next);
            const video = video_ref.current;
            if (video)
              video.currentTime = next;
          }}
        />
        <div className="video-player-row">
          <button
            type="button"
            className="video-player-button"
            title={playing ? "暂停" : "播放"}
            aria-label={playing ? "暂停" : "播放"}
            data-video-play="true"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void toggle_play()}
          >
            {playing ? "⏸ 暂停" : "▶ 播放"}
          </button>
          <button
            type="button"
            className="video-player-button"
            title="从头重播"
            aria-label="重播"
            data-video-replay="true"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void replay()}
          >
            ↺ 重播
          </button>
          <button
            type="button"
            className="video-player-button"
            title="后退 5 秒"
            aria-label="后退 5 秒"
            data-video-back="true"
            disabled={duration <= 0}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => jump(-5)}
          >
            -5s
          </button>
          <button
            type="button"
            className="video-player-button"
            title="前进 5 秒"
            aria-label="前进 5 秒"
            data-video-forward="true"
            disabled={duration <= 0}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => jump(5)}
          >
            +5s
          </button>
          <span className="video-player-time" data-video-time="true">
            {format_media_time(display_time)} / {format_media_time(duration)}
          </span>
          <label className="video-player-rate-label" title="播放速度">
            <span className="video-player-rate-title">倍速</span>
            <select
              className="video-player-rate"
              aria-label="播放速度"
              data-video-rate="true"
              value={rate}
              onChange={(event) => change_rate(Number(event.target.value))}
            >
              {VIDEO_PLAYBACK_RATES.map((value) => (
                <option key={value} value={value}>
                  {value}×
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
    </div>
  );
}
