import { describe, expect, it } from "vitest";
import {
  VIDEO_PLAYBACK_RATES,
  clamp_video_time,
  format_media_time,
  jump_video_time,
} from "./video_controls";

describe("video_controls", () => {
  it("formats media time as mm:ss or h:mm:ss", () => {
    expect(format_media_time(0)).toBe("00:00");
    expect(format_media_time(-3)).toBe("00:00");
    expect(format_media_time(Number.NaN)).toBe("00:00");
    expect(format_media_time(5.9)).toBe("00:05");
    expect(format_media_time(65)).toBe("01:05");
    expect(format_media_time(3661)).toBe("1:01:01");
  });

  it("clamps playback time within duration bounds", () => {
    expect(clamp_video_time(-4, 10)).toBe(0);
    expect(clamp_video_time(4.5, 10)).toBe(4.5);
    expect(clamp_video_time(20, 10)).toBe(10);
    expect(clamp_video_time(4.5, 0)).toBe(0);
    expect(clamp_video_time(Number.NaN, 10)).toBe(0);
    expect(clamp_video_time(4, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("jumps playback time by delta and clamps to bounds", () => {
    expect(jump_video_time(5, 5, 12)).toBe(10);
    expect(jump_video_time(2, -5, 12)).toBe(0);
    expect(jump_video_time(10, 5, 12)).toBe(12);
    expect(jump_video_time(Number.NaN, 5, 12)).toBe(5);
    expect(jump_video_time(5, 5, 0)).toBe(0);
  });

  it("exposes playback rates including normal speed", () => {
    expect(VIDEO_PLAYBACK_RATES).toContain(1);
    expect(VIDEO_PLAYBACK_RATES).toContain(2);
    expect(VIDEO_PLAYBACK_RATES[0]).toBe(0.5);
  });
});
