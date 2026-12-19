import { describe, expect, it } from "vitest";
import {
  compute_countdown,
  compute_countup,
  format_duration,
  from_datetime_local_value,
  to_datetime_local_value,
} from "./countdown";

// 测试用固定时间字段
const start_at = "2026-12-20T00:00:00Z";
const end_at = "2026-12-25T00:00:00Z";
const deadline_at = "2026-12-31T00:00:00Z";

describe("compute_countdown", () => {
  it("returns before_start phase before the plan starts", () => {
    const result = compute_countdown(new Date("2026-12-19T22:00:00Z"), start_at, end_at, deadline_at);
    expect(result?.phase).toBe("before_start");
    expect(result?.label).toBe("未开始 · 距开始 2 小时");
    expect(result?.remaining_ms).toBe(2 * 3600 * 1000);
  });

  it("returns active phase between start and deadline", () => {
    const result = compute_countdown(new Date("2026-12-22T00:00:00Z"), start_at, end_at, deadline_at);
    expect(result?.phase).toBe("active");
    expect(result?.label).toBe("进行中 · 距截止 9 天");
    expect(result?.remaining_ms).toBe(9 * 24 * 3600 * 1000);
  });

  it("returns overdue phase after deadline with overdue duration", () => {
    const result = compute_countdown(new Date("2026-12-31T03:30:00Z"), start_at, end_at, deadline_at);
    expect(result?.phase).toBe("overdue");
    expect(result?.label).toBe("已截止 · 逾期 3 小时 30 分钟");
  });

  it("returns null when time fields are missing or invalid", () => {
    expect(compute_countdown(new Date(), null, end_at, deadline_at)).toBeNull();
    expect(compute_countdown(new Date(), "非法时间", end_at, deadline_at)).toBeNull();
  });
});

describe("compute_countup", () => {
  const start = "2026-12-20T00:00:00Z";
  const end = "2026-12-25T00:00:00Z";

  it("returns before_start phase before the start time", () => {
    const result = compute_countup(new Date("2026-12-19T22:00:00Z"), start);
    expect(result?.phase).toBe("before_start");
    expect(result?.label).toBe("未开始 · 距开始 2 小时");
    expect(result?.elapsed_ms).toBe(0);
  });

  it("counts up elapsed time while running without end time", () => {
    const result = compute_countup(new Date("2026-12-22T03:00:00Z"), start);
    expect(result?.phase).toBe("running");
    expect(result?.label).toBe("正计时 · 已进行 2 天 3 小时");
    expect(result?.elapsed_ms).toBe((2 * 24 + 3) * 3600 * 1000);
  });

  it("stops at end time when end_at is provided", () => {
    const ended = compute_countup(new Date("2026-12-26T00:00:00Z"), start, end);
    expect(ended?.phase).toBe("ended");
    expect(ended?.label).toBe("已结束 · 历时 5 天");
    expect(endeded_elapsed(ended)).toBe(5 * 24 * 3600 * 1000);
    const running_with_end = compute_countup(new Date("2026-12-21T00:00:00Z"), start, end);
    expect(running_with_end?.phase).toBe("running");
    expect(running_with_end?.label).toBe("正计时 · 已进行 1 天");
  });

  it("returns null when start time is missing or invalid", () => {
    expect(compute_countup(new Date(), null)).toBeNull();
    expect(compute_countup(new Date(), "非法时间")).toBeNull();
  });
});

// 辅助读取已结束正计时累计毫秒
function endeded_elapsed(result: { elapsed_ms: number } | null): number {
  return result?.elapsed_ms ?? -1;
}

describe("format_duration", () => {
  it("handles durations under one minute and multi-day spans", () => {
    expect(format_duration(30 * 1000)).toBe("不足 1 分钟");
    expect(format_duration((2 * 1440 + 3 * 60 + 5) * 60000)).toBe("2 天 3 小时");
    expect(format_duration((1440 + 30) * 60000)).toBe("1 天");
    expect(format_duration(90 * 60000)).toBe("1 小时 30 分钟");
  });
});

describe("datetime-local conversion", () => {
  it("round-trips a datetime-local value to ISO", () => {
    const local_value = "2026-12-20T08:30";
    const iso = from_datetime_local_value(local_value);
    expect(iso).not.toBeNull();
    expect(to_datetime_local_value(iso)).toBe(local_value);
  });

  it("returns null for empty or invalid local values", () => {
    expect(from_datetime_local_value("")).toBeNull();
    expect(from_datetime_local_value("not-a-date")).toBeNull();
    expect(to_datetime_local_value(null)).toBe("");
  });
});
