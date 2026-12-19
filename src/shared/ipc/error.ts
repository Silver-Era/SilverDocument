import type { AppErrorPayload } from "./types";

// 将 invoke 抛出的未知错误规范化为 { code, message }
export function parse_app_error(error: unknown): AppErrorPayload {
  // 后端结构化错误对象
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    "message" in error
  ) {
    const candidate = error as { code: unknown; message: unknown };
    if (typeof candidate.code === "string" && typeof candidate.message === "string") {
      return { code: candidate.code, message: candidate.message };
    }
  }
  // 浏览器 / 原生 Error
  if (error instanceof Error)
    return { code: "unknown", message: error.message };
  // 字符串错误
  if (typeof error === "string")
    return { code: "unknown", message: error };
  return { code: "unknown", message: "未知错误" };
}
