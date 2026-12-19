// 后端实体与 IPC 响应类型（与 Rust snake_case 序列化字段一致）

// ProseMirror / TipTap 文档 JSON
export interface ProseMirrorDoc {
  type: "doc";
  content?: unknown[];
  [key: string]: unknown;
}

// 文档库元数据
export interface Library {
  schema_version: number;
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  app_version: string;
}

// 当前文档库信息
export interface LibraryInfo {
  root: string;
  library: Library;
}

// 最近打开的文档库条目
export interface RecentEntry {
  root: string;
  name: string;
  opened_at: string;
}

// 书架元数据（书籍可归属某个书架或不上架）
export interface Bookshelf {
  schema_version: number;
  id: string;
  name: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

// 书籍元数据（shelf_id 为空表示未上架）
export interface Book {
  schema_version: number;
  id: string;
  name: string;
  shelf_id: string | null;
  sort_order: number;
  description: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

// 目录元数据（可无限嵌套，带可编辑介绍）
export interface DirectoryRecord {
  schema_version: number;
  id: string;
  book_id: string;
  parent_id: string | null;
  name: string;
  description: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

// 文档
export interface DocumentRecord {
  schema_version: number;
  id: string;
  book_id: string;
  directory_id: string | null;
  title: string;
  content: ProseMirrorDoc;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

// 文档列表摘要
export interface DocumentSummary {
  id: string;
  book_id: string;
  directory_id: string | null;
  title: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

// 小记
export interface NoteRecord {
  schema_version: number;
  id: string;
  title: string;
  content: ProseMirrorDoc;
  tags: string[];
  created_at: string;
  updated_at: string;
}

// 小记摘要
export interface NoteSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

// 附件元数据
export interface AssetMeta {
  schema_version: number;
  hash: string;
  size: number;
  mime: string;
  original_name: string;
  ext: string;
  created_at: string;
}

// 检索命中记录
export interface SearchRecord {
  kind: "book" | "directory" | "document" | "note" | string;
  id: string;
  title: string;
  snippet: string;
  book_id: string | null;
  updated_at: string;
}

// 统一接口错误
export interface AppErrorPayload {
  code: string;
  message: string;
}
