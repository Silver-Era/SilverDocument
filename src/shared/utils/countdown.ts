// 倒计时展示阶段
export type CountdownPhase = "before_start" | "active" | "overdue";
// 正计时展示阶段
export type CountupPhase = "before_start" | "running" | "ended";

// 倒计时计算结果
export interface CountdownResult {
  phase: CountdownPhase;
  label: string;
  // 距离目标时间点的毫秒数（未开始为距开始，其余为距截止或逾期）
  remaining_ms: number;
}

// 正计时计算结果
export interface CountupResult {
  phase: CountupPhase;
  label: string;
  // 已累计毫秒数（未开始为 0；已结束为结束时间减开始时间）
  elapsed_ms: number;
}

// 解析时间字符串为毫秒时间戳
function parse_time(value: string | null | undefined): number | null {
  if (!value)
    return null;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

// 格式化剩余或逾期时长
export function format_duration(ms: number): string {
  const total_minutes = Math.floor(Math.max(0, ms) / 60000);
  // 不足一分钟的时长统一展示
  if (total_minutes < 1)
    return "不足 1 分钟";
  const days = Math.floor(total_minutes / 1440);
  const hours = Math.floor((total_minutes % 1440) / 60);
  const minutes = total_minutes % 60;
  const parts: string[] = [];
  if (days > 0)
    parts.push(`${days} 天`);
  if (hours > 0)
    parts.push(`${hours} 小时`);
  if (minutes > 0 && days === 0)
    parts.push(`${minutes} 分钟`);
  return parts.join(" ");
}

// 计算倒计时书签在指定时刻的阶段与展示文案
// 起止为计划时段，截止为倒计时终点：未开始 -> 进行中 -> 已截止
export function compute_countdown(
  now: Date,
  start_at: string | null | undefined,
  end_at: string | null | undefined,
  deadline_at: string | null | undefined,
): CountdownResult | null {
  const start = parse_time(start_at);
  const end = parse_time(end_at);
  const deadline = parse_time(deadline_at);
  // 任一时间缺失或非法时不计算倒计时
  if (start === null || end === null || deadline === null)
    return null;
  const now_ms = now.getTime();
  // 早于开始时间：展示距开始倒计时
  if (now_ms < start) {
    const remaining = start - now_ms;
    return {
      phase: "before_start",
      label: `未开始 · 距开始 ${format_duration(remaining)}`,
      remaining_ms: remaining,
    };
  }
  // 晚于截止时间：展示已截止与逾期时长
  if (now_ms > deadline) {
    const overdue = now_ms - deadline;
    return {
      phase: "overdue",
      label: `已截止 · 逾期 ${format_duration(overdue)}`,
      remaining_ms: overdue,
    };
  }
  // 处于开始与截止之间：展示距截止倒计时
  const remaining = deadline - now_ms;
  return {
    phase: "active",
    label: `进行中 · 距截止 ${format_duration(remaining)}`,
    remaining_ms: remaining,
  };
}

// 计算正计时书签在指定时刻的阶段与展示文案
// 从开始时间正向累计；若提供结束时间，则到达结束时间后停止计时
export function compute_countup(
  now: Date,
  start_at: string | null | undefined,
  end_at?: string | null,
): CountupResult | null {
  const start = parse_time(start_at);
  // 开始时间缺失或非法时不计算正计时
  if (start === null)
    return null;
  const end = parse_time(end_at);
  const now_ms = now.getTime();
  // 早于开始时间：展示距开始倒计时
  if (now_ms < start) {
    const remaining = start - now_ms;
    return {
      phase: "before_start",
      label: `未开始 · 距开始 ${format_duration(remaining)}`,
      elapsed_ms: 0,
    };
  }
  // 已到结束时间：停止累计并展示总历时
  if (end !== null && now_ms >= end) {
    const elapsed = Math.max(0, end - start);
    return {
      phase: "ended",
      label: `已结束 · 历时 ${format_duration(elapsed)}`,
      elapsed_ms: elapsed,
    };
  }
  // 持续计时中：展示从开始时间累计至今
  const elapsed = now_ms - start;
  return {
    phase: "running",
    label: `正计时 · 已进行 ${format_duration(elapsed)}`,
    elapsed_ms: elapsed,
  };
}

// 将 ISO 时间转换为 datetime-local 输入框值（本地时区）
export function to_datetime_local_value(iso: string | null | undefined): string {
  if (!iso)
    return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime()))
    return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// 将 datetime-local 输入框值转换为 ISO 时间
export function from_datetime_local_value(value: string): string | null {
  if (!value)
    return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()))
    return null;
  return date.toISOString();
}

// 格式化书签计划时间展示文案（本地时区）
export function format_bookmark_time(iso: string | null | undefined): string {
  if (!iso)
    return "未设置";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime()))
    return iso;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
