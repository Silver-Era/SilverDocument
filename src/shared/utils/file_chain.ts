import type { AssetMeta } from "../ipc/types";

// 纯文本/源码类扩展名集合（与后端文件链过滤规则保持一致）
export const PURE_TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  "txt", "md", "markdown", "rst", "log", "csv", "tsv", "json", "xml", "yaml", "yml",
  "toml", "ini", "conf", "cfg", "env", "html", "htm", "css", "js", "mjs", "cjs", "ts",
  "tsx", "jsx", "vue", "svelte", "rs", "c", "h", "cpp", "cc", "cxx", "hpp", "hh", "cs",
  "java", "kt", "kts", "go", "py", "rb", "php", "swift", "m", "mm", "sh", "bash", "zsh",
  "ps1", "bat", "cmd", "sql", "graphql", "gql", "proto", "asm", "s",
]);

// 判断附件元数据是否属于纯文本文件（纯文本文件不收录进文件链）
export function is_pure_text_asset(asset: Pick<AssetMeta, "mime" | "ext" | "original_name">): boolean {
  if ((asset.mime ?? "").toLowerCase().startsWith("text/"))
    return true;
  const ext = (asset.ext ?? "").toLowerCase();
  if (ext)
    return PURE_TEXT_EXTENSIONS.has(ext);
  const name = asset.original_name ?? "";
  const dot = name.lastIndexOf(".");
  if (dot < 0)
    return false;
  return PURE_TEXT_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

// 按本地文件路径后缀判断是否属于纯文本文件（导入前预过滤）
export function is_pure_text_path(file_path: string): boolean {
  const normalized = file_path.replace(/\\/g, "/");
  const name = normalized.slice(normalized.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  if (dot < 0)
    return false;
  return PURE_TEXT_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}
