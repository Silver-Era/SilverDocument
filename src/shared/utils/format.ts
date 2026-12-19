// 将 ISO 时间裁剪为便于阅读的日期时间
export function format_time(value: string): string {
  return value.replace("T", " ").slice(0, 16);
}

// 格式化文件大小
export function format_size(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0)
    return "未知大小";
  if (bytes < 1024)
    return `${bytes} B`;
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
