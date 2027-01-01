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

// 默认文档库配置（启动时自动打开）
export interface DefaultLibrary {
  root: string;
  name: string;
  updated_at: string;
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
  cover_front: string | null;
  cover_back: string | null;
  cover_spine: string | null;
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
  // 特殊附件位图混排布局（文档 JSON 独立内部字段，用户不可见）
  bitmap_layout?: unknown;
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

// 书籍级书签定义
export interface Bookmark {
  schema_version: number;
  id: string;
  book_id: string;
  name: string;
  tags: string[];
  color: string;
  kind: "tag" | "countdown" | string;
  description: string;
  start_at: string | null;
  end_at: string | null;
  deadline_at: string | null;
  document_ids: string[];
  created_at: string;
  updated_at: string;
}

// 文件链链项
export interface FileChainItem {
  id: string;
  kind: "document" | "attachment" | string;
  title: string;
  document_id: string | null;
  anchor: string | null;
  asset_hash: string | null;
  asset_name: string | null;
  asset_mime: string | null;
  asset_size: number | null;
  asset_ext: string | null;
  created_at: string;
}

// 书籍级文件链
export interface FileChain {
  schema_version: number;
  book_id: string;
  items: FileChainItem[];
  created_at: string;
  updated_at: string;
}

// 应用级快捷词
export interface ShortcutWord {
  schema_version: number;
  id: string;
  trigger: string;
  content: string;
  description: string;
  // 快捷词类型：text 插入文本 / tool 调用编辑器工具
  kind: string;
  // 工具动作 ID（kind 为 tool 时生效）
  tool_action: string;
  created_at: string;
  updated_at: string;
}

// 编辑器动作快捷键配置
export interface Keybinding {
  action: string;
  keys: string;
}

// 文本字数统计
export interface ContentStats {
  word_count: number;
  char_count: number;
}

// 单文档统计
export interface DocumentStats {
  document_id: string;
  title: string;
  word_count: number;
  char_count: number;
}

// 目录统计（包含全部子目录与文档）
export interface DirectoryStats {
  directory_id: string;
  name: string;
  parent_id: string | null;
  word_count: number;
  char_count: number;
  document_count: number;
}

// 书籍统计
export interface BookStats {
  book_id: string;
  name: string;
  word_count: number;
  char_count: number;
  document_count: number;
  directory_count: number;
  documents: DocumentStats[];
  directories: DirectoryStats[];
}

// 书架/分组统计
export interface ShelfStats {
  shelf_id: string | null;
  name: string;
  book_count: number;
  directory_count: number;
  document_count: number;
  word_count: number;
  char_count: number;
}

// 文档库统计
export interface LibraryStats {
  book_count: number;
  directory_count: number;
  document_count: number;
  word_count: number;
  char_count: number;
  shelves: ShelfStats[];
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

// 小记转入书籍结果
export interface NoteTransferResult {
  document: DocumentRecord;
  book_id: string;
  book_name: string;
  note_deleted: boolean;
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

// 附件垃圾回收报告
export interface AssetGcReport {
  batch_id: string;
  moved_count: number;
  moved_bytes: number;
  kept_count: number;
  moved: AssetMeta[];
}

// 隔离区附件条目
export interface AssetTrashEntry {
  batch_id: string;
  hash: string;
  original_name: string;
  size: number;
  mime: string;
  ext: string;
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
