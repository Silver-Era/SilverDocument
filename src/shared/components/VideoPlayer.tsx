import {
  useEffect,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  VIDEO_PLAYBACK_RATES,
  clamp_video_time,
  format_media_time,
  jump_video_time,
} from "../utils/video_controls";
import "./VideoPlayer.css";

// 长按空格时的临时加速倍率
const SPACE_BOOST_RATE = 2;

interface VideoPlayerProps {
  src: string;
  // 视频元素样式类（沿用各场景既有宽度、高度限制）
  className?: string;
  // 元数据加载完成回调（如编辑器附件读取视频原始宽度）
  on_loaded_metadata?: (video: HTMLVideoElement) => void;
  // 是否将控制条悬浮叠加在画面上（固定尺寸卡片与全屏遮罩使用）
  overlay_controls?: boolean;
}

// 通用视频播放器：进度拖动、重播、倍速、±5 秒跳转与播放暂停
export default function VideoPlayer({
  src,
  className,
  on_loaded_metadata,
  overlay_controls = false,
}: VideoPlayerProps) {
  const wrapper_ref = useRef<HTMLDivElement | null>(null);
  const video_ref = useRef<HTMLVideoElement | null>(null);
  const [playing, set_playing] = useState(false);
  const [current_time, set_current_time] = useState(0);
  const [duration, set_duration] = useState(0);
  const [rate, set_rate] = useState(1);
  // 长按空格临时加速状态
  const [boosting, set_boosting] = useState(false);
  // 拖动进度条时使用独立预览值，避免 timeupdate 覆盖滑块位置
  const [dragging, set_dragging] = useState(false);
  const [drag_value, set_drag_value] = useState(0);
  // 应用内沉浸全屏遮罩状态
  const [fullscreen, set_fullscreen] = useState(false);
  // 切换全屏导致播放器重挂载时，记录待恢复的播放时间与播放状态
  const resume_ref = useRef<{ time: number; playing: boolean } | null>(null);

  // 当前实际播放倍率（长按空格时提升至 2×）
  const active_rate = boosting ? SPACE_BOOST_RATE : rate;

  // 元数据加载后同步时长、倍速，并在全屏切换后恢复播放位置与播放状态
  function handle_metadata(video: HTMLVideoElement) {
    const next_duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    set_duration(next_duration);
    video.playbackRate = active_rate;
    const resume = resume_ref.current;
    if (resume) {
      resume_ref.current = null;
      const resume_time = clamp_video_time(resume.time, next_duration);
      video.currentTime = resume_time;
      set_current_time(resume_time);
      set_drag_value(resume_time);
      if (resume.playing)
        void video.play().catch(() => {});
    }
    on_loaded_metadata?.(video);
  }

  // 切换视频源时复位进度状态并读取已缓存元数据
  useEffect(() => {
    set_playing(false);
    set_current_time(0);
    set_duration(0);
    set_dragging(false);
    set_drag_value(0);
    set_boosting(false);
    const video = video_ref.current;
    if (!video)
      return;
    video.playbackRate = rate;
    if (video.readyState >= 1)
      handle_metadata(video);
  }, [src]);

  // 倍速或空格加速状态变化时立即应用到视频
  useEffect(() => {
    const video = video_ref.current;
    if (video)
      video.playbackRate = active_rate;
  }, [active_rate]);

  // 全屏时按 Esc 退出沉浸遮罩（捕获阶段拦截，避免关闭阅读窗或编辑器菜单）
  useEffect(() => {
    if (!fullscreen)
      return;
    function handle_fullscreen_keydown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        exit_fullscreen();
        return;
      }
      // 全屏时拦截左右方向键，避免触发阅读窗文件链切换
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        const target = event.target as HTMLElement | null;
        if (target?.closest("input, select, textarea"))
          return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
    }
    window.addEventListener("keydown", handle_fullscreen_keydown, true);
    return () => window.removeEventListener("keydown", handle_fullscreen_keydown, true);
  }, [fullscreen]);

  // 播放或暂停；播放结束后再次播放时从头回放
  async function toggle_play() {
    const video = video_ref.current;
    if (!video)
      return;
    wrapper_ref.current?.focus();
    if (video.paused || video.ended) {
      const effective_duration =
        duration > 0 ? duration : Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      if (video.ended || (effective_duration > 0 && video.currentTime >= effective_duration - 0.05)) {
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
    wrapper_ref.current?.focus();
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
    const effective_duration =
      duration > 0 ? duration : Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (effective_duration <= 0)
      return;
    if (duration <= 0)
      set_duration(effective_duration);
    const next = clamp_video_time(seconds, effective_duration);
    video.currentTime = next;
    set_current_time(next);
    if (dragging)
      set_drag_value(next);
  }

  // 相对当前时间跳转（±5 秒）
  function jump(delta: number) {
    const video = video_ref.current;
    const base = dragging ? drag_value : video ? video.currentTime : current_time;
    const effective_duration =
      duration > 0 ? duration : video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    seek_to(jump_video_time(base, delta, effective_duration));
  }

  // 切换倍速
  function change_rate(value: number) {
    if (!Number.isFinite(value) || value <= 0)
      return;
    set_rate(value);
    const video = video_ref.current;
    if (video)
      video.playbackRate = boosting ? SPACE_BOOST_RATE : value;
  }

  // 记录当前播放位置与播放状态，用于全屏切换重挂载后恢复
  function capture_resume_state() {
    const video = video_ref.current;
    resume_ref.current = video
      ? { time: video.currentTime, playing: !video.paused && !video.ended }
      : null;
  }

  // 切换应用内沉浸全屏遮罩
  function toggle_fullscreen() {
    capture_resume_state();
    set_boosting(false);
    set_fullscreen((value) => !value);
  }

  // 退出全屏并恢复播放状态
  function exit_fullscreen() {
    capture_resume_state();
    set_boosting(false);
    set_fullscreen(false);
  }

  // 判断空格键事件是否应由播放器接管（避开下拉、按钮与文本输入控件）
  function can_handle_space(event: ReactKeyboardEvent<HTMLDivElement>): boolean {
    const target = event.target as HTMLElement | null;
    if (!target)
      return true;
    if (target.closest("select, button, textarea"))
      return false;
    if (target instanceof HTMLInputElement && target.type !== "range")
      return false;
    return true;
  }

  // 长按空格加速播放
  function handle_key_down(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.code !== "Space" && event.key !== " ")
      return;
    if (!can_handle_space(event))
      return;
    event.preventDefault();
    event.stopPropagation();
    if (boosting)
      return;
    set_boosting(true);
    const video = video_ref.current;
    if (video)
      video.playbackRate = SPACE_BOOST_RATE;
  }

  // 松开空格恢复原倍速
  function handle_key_up(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.code !== "Space" && event.key !== " ")
      return;
    if (!can_handle_space(event))
      return;
    event.preventDefault();
    event.stopPropagation();
    if (!boosting)
      return;
    set_boosting(false);
    const video = video_ref.current;
    if (video)
      video.playbackRate = rate;
  }

  // 焦点离开播放器时结束空格加速
  function handle_blur(event: ReactFocusEvent<HTMLDivElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null))
      return;
    if (!boosting)
      return;
    set_boosting(false);
    const video = video_ref.current;
    if (video)
      video.playbackRate = rate;
  }

  const display_time = dragging ? drag_value : current_time;
  const progress_value = duration > 0 ? Math.min(duration, Math.max(0, display_time)) : 0;

  const player = (
    <div
      ref={wrapper_ref}
      className={`video-player${boosting ? " video-player-boosting" : ""}${overlay_controls || fullscreen ? " video-player-overlay" : ""}${fullscreen ? " video-player-fullscreen" : ""}`}
      data-video-player="true"
      data-video-boosting={boosting ? "true" : "false"}
      data-video-fullscreen={fullscreen ? "true" : "false"}
      tabIndex={0}
      title="点击画面播放/暂停；聚焦播放器后长按空格 2× 加速"
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={handle_key_down}
      onKeyUp={handle_key_up}
      onBlur={handle_blur}
    >
      <video
        ref={video_ref}
        className={`video-player-video${className ? ` ${className}` : ""}`}
        src={src}
        preload="metadata"
        playsInline
        onClick={() => {
          wrapper_ref.current?.focus();
          void toggle_play();
        }}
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
      {boosting && (
        <span className="video-player-boost" data-video-boost="true">
          {SPACE_BOOST_RATE}× 加速中
        </span>
      )}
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
          <div className="video-player-group video-player-group-playback">
            <button
              type="button"
              className="video-player-button"
              title={playing ? "暂停" : "播放"}
              aria-label={playing ? "暂停" : "播放"}
              data-video-play="true"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => void toggle_play()}
            >
              <span className="video-player-button-icon" aria-hidden="true">{playing ? "⏸" : "▶"}</span>
              <span className="video-player-button-label">{playing ? "暂停" : "播放"}</span>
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
              <span className="video-player-button-icon" aria-hidden="true">↺</span>
              <span className="video-player-button-label">重播</span>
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
          </div>
          <div className="video-player-group video-player-group-meta">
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
            <button
              type="button"
              className="video-player-button video-player-fullscreen-button"
              title={fullscreen ? "退出全屏 (Esc)" : "全屏播放"}
              aria-label={fullscreen ? "退出全屏" : "全屏播放"}
              data-video-fullscreen-toggle="true"
              onMouseDown={(event) => event.preventDefault()}
              onClick={toggle_fullscreen}
            >
              <span className="video-player-button-icon" aria-hidden="true">⤢</span>
              <span className="video-player-button-label">{fullscreen ? "退出全屏" : "全屏"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  // 全屏时通过 portal 渲染到 body，避免受编辑器缩放/裁切容器限制
  if (fullscreen) {
    return createPortal(
      <div
        className="video-fullscreen-layer"
        data-video-fullscreen-layer="true"
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        {player}
      </div>,
      document.body,
    );
  }
  return player;
}
