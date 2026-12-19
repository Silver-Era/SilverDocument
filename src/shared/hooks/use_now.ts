import { useEffect, useState } from "react";

// 定时刷新的当前时间（毫秒时间戳），用于自动更新倒计时展示
export function use_now(interval_ms = 30000): number {
  const [now, set_now] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => set_now(Date.now()), interval_ms);
    return () => window.clearInterval(timer);
  }, [interval_ms]);

  return now;
}
