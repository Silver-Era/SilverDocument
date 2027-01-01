import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { book_create, book_delete, book_list, book_move, book_shelve } from "../../shared/ipc/book";
import {
  shelf_create,
  shelf_delete,
  shelf_list,
  shelf_update,
} from "../../shared/ipc/shelf";
import {
  directory_create,
  directory_delete,
  directory_list,
  directory_move,
  directory_update,
} from "../../shared/ipc/directory";
import {
  document_create,
  document_delete,
  document_list,
  document_load,
  document_move,
  document_save,
} from "../../shared/ipc/document";
import { bookmark_list } from "../../shared/ipc/bookmark";
import { parse_app_error } from "../../shared/ipc/error";
import { file_chain_get, file_chain_scan } from "../../shared/ipc/file_chain";
import { stats_book } from "../../shared/ipc/stats";
import type {
  Book,
  Bookmark,
  BookStats,
  Bookshelf,
  DirectoryRecord,
  DocumentRecord,
  DocumentSummary,
  FileChain,
} from "../../shared/ipc/types";
import { format_time } from "../../shared/utils/format";
import { format_count } from "../../shared/utils/stats";
import { build_asset_url } from "../../shared/utils/asset";
import DocumentEditor from "../editor/DocumentEditor";
import {
  FILE_CHAIN_AUTO_REBUILD_EVENT,
  load_file_chain_auto_rebuild,
  normalize_file_chain_auto_rebuild,
} from "../settings/file_chain_preferences";
import { book_cover_hash } from "./BookCover";
import BookHomePage from "./BookHomePage";
import BookmarkPanel from "./BookmarkPanel";
import DocumentBookmarks from "./DocumentBookmarks";
import FileChainPanel from "./FileChainPanel";
import ReadingWindow from "./ReadingWindow";
import ShelfHomePage from "./ShelfHomePage";
import {
  load_shelf_layout,
  save_shelf_layout,
  type ShelfLayout,
} from "./shelf_layout";
import {
  build_book_tree,
  find_ancestor_directory_ids,
  find_parent_of,
  get_container_children,
  type BookTreeItem,
} from "./tree";
import {
  expand_directory_ids,
  is_directory_expanded,
  load_expanded_map,
  save_expanded_map,
  set_directory_expanded,
  type ExpandedMap,
} from "./fold_memory";
import "./BookshelfView.css";

type NodeSelection = { kind: "directory" | "document"; id: string };
type DropPosition = "before" | "after" | "inside";
type NodeDrop = { kind: "directory" | "document"; id: string; position: DropPosition };

// 书籍封面预加载超时上限（毫秒），避免慢图长期阻塞目录就绪
const COVER_PRELOAD_TIMEOUT_MS = 1200;

// 书籍第一阶段缓存：目录与文档摘要
interface BookPrimaryCache {
  directories: DirectoryRecord[];
  documents: DocumentSummary[];
}

// 书籍第二阶段缓存：书签与文件链
interface BookSecondaryCache {
  bookmarks?: Bookmark[];
  file_chain?: FileChain;
}

interface BookshelfViewProps {
  focus?: { book_id: string; directory_id?: string; document_id?: string } | null;
  on_focus_consumed?: () => void;
  // 初始定位的真实书架 ID（由书房层板进入独立书架时使用）
  initial_shelf_id?: string | null;
}

interface NodeItemProps {
  item: BookTreeItem;
  depth: number;
  selected_node: NodeSelection | null;
  node_drop: NodeDrop | null;
  on_select: (node: NodeSelection) => void;
  on_drag_start: (event: DragEvent<HTMLDivElement>, node: NodeSelection) => void;
  on_drag_over: (
    event: DragEvent<HTMLDivElement>,
    kind: "directory" | "document",
    id: string,
  ) => void;
  on_drop: (event: DragEvent<HTMLDivElement>, kind: "directory" | "document", id: string) => void;
  on_drag_end: () => void;
  // 目录展开状态映射与切换回调（由书籍维度统一管理并持久化）
  expanded_map: ExpandedMap;
  on_toggle_expanded: (directory_id: string, expanded: boolean) => void;
  // 各文档与目录字数统计映射（目录含子目录与文档累计）
  document_words: Record<string, number>;
  directory_words: Record<string, number>;
  // 在指定目录下快捷新建文档
  on_create_document_in_directory: (directory_id: string) => void;
}

// 递归渲染目录/文档树节点
function NodeItem({
  item,
  depth,
  selected_node,
  node_drop,
  on_select,
  on_drag_start,
  on_drag_over,
  on_drop,
  on_drag_end,
  expanded_map,
  on_toggle_expanded,
  document_words,
  directory_words,
  on_create_document_in_directory,
}: NodeItemProps) {
  // 目录展开状态：优先读取记忆，未记忆时仅根级默认展开
  const expanded = is_directory_expanded(expanded_map, item.id, depth);
  const is_selected =
    selected_node !== null &&
    selected_node.kind === item.kind &&
    selected_node.id === item.id;
  const is_drop_target = node_drop !== null && node_drop.kind === item.kind && node_drop.id === item.id;
  const drop_class = is_drop_target && node_drop ? ` drop-${node_drop.position}` : "";

  if (item.kind === "directory") {
    return (
      <div className="tree-node">
        <div
          className={`tree-row tree-row-directory${is_selected ? " tree-row-active" : ""}${drop_class}`}
          style={{ paddingLeft: 8 + depth * 16 }}
          draggable
          onDragStart={(event) => on_drag_start(event, { kind: "directory", id: item.id })}
          onDragOver={(event) => on_drag_over(event, "directory", item.id)}
          onDrop={(event) => on_drop(event, "directory", item.id)}
          onDragEnd={on_drag_end}
          onClick={() => on_select({ kind: "directory", id: item.id })}
        >
          <span className="drag-handle" title="拖拽排序或移动到其他目录">⋮⋮</span>
          <button
            type="button"
            className="tree-toggle"
            title={expanded ? "折叠目录" : "展开目录"}
            onClick={(event) => {
              event.stopPropagation();
              on_toggle_expanded(item.id, !expanded);
            }}
          >
            {expanded ? "▾" : "▸"}
          </button>
          <span className="node-badge node-badge-directory">目</span>
          <span className="tree-label">{item.directory.name}</span>
          {item.directory.description && (
            <span className="tree-description" title={item.directory.description}>
              {item.directory.description}
            </span>
          )}
          {typeof directory_words[item.id] === "number" && (
            <span className="tree-words" title="目录内字数（含子目录与全部文档）">
              {format_count(directory_words[item.id])} 字
            </span>
          )}
          <button
            type="button"
            className="tree-add-doc"
            title="在此目录新建文档"
            onClick={(event) => {
              event.stopPropagation();
              on_create_document_in_directory(item.id);
            }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            ＋文档
          </button>
        </div>
        {expanded && item.children.length > 0 && (
          <div className="tree-children">
            {item.children.map((child) => (
              <NodeItem
                key={`${child.kind}-${child.id}`}
                item={child}
                depth={depth + 1}
                selected_node={selected_node}
                node_drop={node_drop}
                on_select={on_select}
                on_drag_start={on_drag_start}
                on_drag_over={on_drag_over}
                on_drop={on_drop}
                on_drag_end={on_drag_end}
                expanded_map={expanded_map}
                on_toggle_expanded={on_toggle_expanded}
                document_words={document_words}
                directory_words={directory_words}
                on_create_document_in_directory={on_create_document_in_directory}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="tree-node">
      <div
        className={`tree-row tree-row-document${is_selected ? " tree-row-active" : ""}${drop_class}`}
        style={{ paddingLeft: 8 + depth * 16 }}
        draggable
        onDragStart={(event) => on_drag_start(event, { kind: "document", id: item.id })}
        onDragOver={(event) => on_drag_over(event, "document", item.id)}
        onDrop={(event) => on_drop(event, "document", item.id)}
        onDragEnd={on_drag_end}
        onClick={() => on_select({ kind: "document", id: item.id })}
      >
        <span className="drag-handle" title="拖拽排序或移动到目录">⋮⋮</span>
        <span className="node-badge node-badge-document">文</span>
        <span className="tree-label">{item.document.title || "未命名文档"}</span>
        {typeof document_words[item.id] === "number" && (
          <span className="tree-words" title="文档正文字数">
            {format_count(document_words[item.id])} 字
          </span>
        )}
        <span className="tree-meta">{format_time(item.document.updated_at)}</span>
      </div>
    </div>
  );
}

// 计算树节点相对鼠标位置对应的放置方式
function compute_node_position(
  event: DragEvent<HTMLDivElement>,
  target_kind: "directory" | "document",
): DropPosition {
  const rect = event.currentTarget.getBoundingClientRect();
  const ratio = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5;
  if (target_kind === "directory") {
    if (ratio < 0.28)
      return "before";
    if (ratio > 0.72)
      return "after";
    return "inside";
  }
  return ratio < 0.5 ? "before" : "after";
}

// 预加载单张封面图片（加载完成、失败或超时均视为完成）
function preload_image(url: string, timeout_ms: number): Promise<void> {
  if (!url)
    return Promise.resolve();
  return new Promise((resolve) => {
    const image = new Image();
    let settled = false;
    let timer: number | null = null;
    const finish = () => {
      if (settled)
        return;
      settled = true;
      if (timer !== null)
        window.clearTimeout(timer);
      resolve();
    };
    timer = window.setTimeout(finish, timeout_ms);
    image.onload = finish;
    image.onerror = finish;
    image.src = url;
    if (image.complete)
      finish();
  });
}

// 预加载书籍正面/背面/侧面自定义封面，全部完成或超时后返回
function preload_book_covers(
  book: Book | null,
  timeout_ms = COVER_PRELOAD_TIMEOUT_MS,
): Promise<void> {
  if (!book)
    return Promise.resolve();
  const urls = (["front", "back", "spine"] as const)
    .map((side) => {
      const hash = book_cover_hash(book, side);
      return hash ? build_asset_url(hash) : "";
    })
    .filter((url) => url.length > 0);
  return Promise.all(urls.map((url) => preload_image(url, timeout_ms))).then(() => undefined);
}

// 书架视图：平级书籍拖拽排序 + 书籍内目录/文档树拖拽排序
export default function BookshelfView({
  focus,
  on_focus_consumed,
  initial_shelf_id = null,
}: BookshelfViewProps) {
  // 书籍列表（含已上架与未上架）
  const [books, set_books] = useState<Book[]>([]);
  // 书架列表
  const [shelves, set_shelves] = useState<Bookshelf[]>([]);
  // 当前选中书架 ID
  const [selected_shelf_id, set_selected_shelf_id] = useState<string | null>(null);
  // 新建书架输入
  const [new_shelf_name, set_new_shelf_name] = useState("");
  // 正在重命名的书架 ID 与输入草稿
  const [renaming_shelf_id, set_renaming_shelf_id] = useState<string | null>(null);
  const [rename_shelf_name, set_rename_shelf_name] = useState("");
  // 当前书籍目录展开状态记忆
  const [expanded_map, set_expanded_map] = useState<ExpandedMap>({});
  // 当前选中书籍 ID
  const [selected_book_id, set_selected_book_id] = useState<string | null>(null);
  // 切换书籍时待选中的节点
  const [pending_node, set_pending_node] = useState<NodeSelection | null>(null);
  // 当前书籍的目录与文档
  const [directories, set_directories] = useState<DirectoryRecord[]>([]);
  const [documents, set_documents] = useState<DocumentSummary[]>([]);
  // 当前书籍第一阶段加载状态（封面与目录优先加载）
  const [book_primary_loading, set_book_primary_loading] = useState(false);
  // 已完成封面与目录加载的书籍 ID（就绪后再加载文档正文与其他资源）
  const [book_primary_book_id, set_book_primary_book_id] = useState<string | null>(null);
  // 当前选中书籍的封面与目录是否已完全加载
  const book_primary_ready = selected_book_id !== null && book_primary_book_id === selected_book_id;
  // 当前书籍的书签定义
  const [bookmarks, set_bookmarks] = useState<Bookmark[]>([]);
  // 当前书籍的文件链
  const [file_chain, set_file_chain] = useState<FileChain | null>(null);
  // 文件链自动重建偏好（开启后进入文件链页签时自动重建文档链项）
  const [file_chain_auto_rebuild, set_file_chain_auto_rebuild] = useState<boolean>(() =>
    load_file_chain_auto_rebuild(),
  );
  // 当前书籍的字数统计
  const [book_stats, set_book_stats] = useState<BookStats | null>(null);
  const [stats_version, set_stats_version] = useState(0);
  // 书籍内容左栏当前页签（目录 / 书签 / 文件链）
  const [left_panel_tab, set_left_panel_tab] = useState<"tree" | "bookmarks" | "chain">("tree");
  // 阅读/播放窗口开关与当前链项索引
  const [reading_open, set_reading_open] = useState(false);
  const [reading_index, set_reading_index] = useState(0);
  // 当前选中节点（目录或文档）
  const [selected_node, set_selected_node] = useState<NodeSelection | null>(null);
  // 当前加载的完整文档
  const [loaded_document, set_loaded_document] = useState<DocumentRecord | null>(null);
  const [doc_loading, set_doc_loading] = useState(false);
  const [doc_error, set_doc_error] = useState<string | null>(null);
  // 新建输入
  const [new_book_name, set_new_book_name] = useState("");
  const [new_dir_name, set_new_dir_name] = useState("");
  const [new_doc_title, set_new_doc_title] = useState("");
  // 目录信息编辑
  const [dir_name, set_dir_name] = useState("");
  const [dir_description, set_dir_description] = useState("");
  // 通用状态
  const [busy, set_busy] = useState(false);
  const [error, set_error] = useState<string | null>(null);
  // 书籍拖拽排序状态
  const [dragging_book_id, set_dragging_book_id] = useState<string | null>(null);
  const [book_drop, set_book_drop] = useState<{ id: string; position: "before" | "after" } | null>(null);
  // 目录/文档树拖拽状态
  const [dragging_node, set_dragging_node] = useState<NodeSelection | null>(null);
  const [node_drop, set_node_drop] = useState<NodeDrop | null>(null);
  // 右侧内容页：书架首页 / 书籍页（默认书架首页）
  const [content_page, set_content_page] = useState<"shelf" | "book">("shelf");
  // 书架首页陈列方式（持久化到本地存储）
  const [shelf_layout, set_shelf_layout] = useState<ShelfLayout>(() =>
    load_shelf_layout(window.localStorage),
  );
  // 是否展示目录与文档树面板
  const [show_tree_panel, set_show_tree_panel] = useState(true);
  // 是否展开新建目录/文档输入区
  const [show_tree_creator, set_show_tree_creator] = useState(false);
  // 按书籍缓存已加载数据，减少重复切换书籍的请求与等待
  const primary_cache_ref = useRef(new Map<string, BookPrimaryCache>());
  const secondary_cache_ref = useRef(new Map<string, BookSecondaryCache>());
  const stats_cache_ref = useRef(new Map<string, BookStats>());
  // 当前选中书籍 ID 引用，用于异步回调判断是否仍为当前书籍
  const selected_book_id_ref = useRef<string | null>(null);
  selected_book_id_ref.current = selected_book_id;
  // 本次进入文件链页签后已完成自动重建的书籍 ID（避免重复触发）
  const auto_rebuilt_book_ref = useRef<string | null>(null);

  // 构建目录与文档混合树
  const tree = useMemo(() => build_book_tree(directories, documents), [directories, documents]);
  // 当前选中书籍
  const selected_book = books.find((book) => book.id === selected_book_id) ?? null;
  // 仅采用与当前书籍匹配的统计结果
  const active_book_stats =
    book_stats && book_stats.book_id === selected_book_id ? book_stats : null;
  // 文档 ID → 字数
  const document_words = useMemo(() => {
    const result: Record<string, number> = {};
    for (const item of active_book_stats?.documents ?? [])
      result[item.document_id] = item.word_count;
    return result;
  }, [active_book_stats]);
  // 目录 ID → 累计字数
  const directory_words = useMemo(() => {
    const result: Record<string, number> = {};
    for (const item of active_book_stats?.directories ?? [])
      result[item.directory_id] = item.word_count;
    return result;
  }, [active_book_stats]);
  // 当前选中书架
  const selected_shelf = shelves.find((shelf) => shelf.id === selected_shelf_id) ?? null;
  // 当前书架内已上架书籍
  const shelved_books = useMemo(
    () =>
      books
        .filter((book) => selected_shelf_id !== null && book.shelf_id === selected_shelf_id)
        .sort(
          (left, right) =>
            left.sort_order - right.sort_order || left.id.localeCompare(right.id),
        ),
    [books, selected_shelf_id],
  );
  // 未上架书籍
  const unshelved_books = useMemo(
    () =>
      books
        .filter((book) => book.shelf_id === null)
        .sort(
          (left, right) =>
            left.sort_order - right.sort_order || left.id.localeCompare(right.id),
        ),
    [books],
  );
  // 当前选中目录
  const selected_directory =
    selected_node?.kind === "directory"
      ? directories.find((item) => item.id === selected_node.id) ?? null
      : null;
  // 当前选中目录的累计统计
  const selected_directory_stats = selected_directory
    ? active_book_stats?.directories.find(
        (item) => item.directory_id === selected_directory.id,
      ) ?? null
    : null;
  // 待新建节点所在目录（根级为 null）
  const context_parent_id = selected_node?.kind === "directory" ? selected_node.id : null;
  const context_parent_name =
    selected_directory && context_parent_id === selected_directory.id ? selected_directory.name : "书籍根级";

  // 加载书籍列表
  async function load_books() {
    try {
      const list = await book_list();
      set_books(list);
      return list;
    } catch (err) {
      set_error(parse_app_error(err).message);
      return [];
    }
  }

  // 加载书架列表
  async function load_shelves() {
    try {
      const list = await shelf_list();
      set_shelves(list);
      // 保持当前选中书架，其次使用初始指定书架，最后回落到第一项
      set_selected_shelf_id((previous) => {
        if (previous && list.some((shelf) => shelf.id === previous))
          return previous;
        if (initial_shelf_id && list.some((shelf) => shelf.id === initial_shelf_id))
          return initial_shelf_id;
        return list[0]?.id ?? null;
      });
      return list;
    } catch (err) {
      set_error(parse_app_error(err).message);
      return [];
    }
  }

  // 更新第二阶段缓存中的指定字段
  function update_secondary_cache(
    book_id: string,
    patch: Partial<BookSecondaryCache>,
  ) {
    const previous = secondary_cache_ref.current.get(book_id) ?? {};
    secondary_cache_ref.current.set(book_id, { ...previous, ...patch });
  }

  // 加载当前书籍的目录与文档
  async function refresh_book_content(book_id: string) {
    try {
      const [dirs, docs] = await Promise.all([directory_list(book_id), document_list(book_id)]);
      primary_cache_ref.current.set(book_id, { directories: dirs, documents: docs });
      // 仅在仍为当前书籍时更新界面
      if (selected_book_id_ref.current === book_id) {
        set_directories(dirs);
        set_documents(docs);
      }
      // 内容结构变化后使统计缓存失效并刷新书籍统计
      stats_cache_ref.current.delete(book_id);
      set_stats_version((value) => value + 1);
    } catch (err) {
      set_error(parse_app_error(err).message);
    }
  }

  // 加载当前书籍的书签定义
  async function refresh_bookmarks() {
    const book_id = selected_book_id_ref.current;
    if (!book_id) {
      set_bookmarks([]);
      return;
    }
    try {
      const list = await bookmark_list(book_id);
      update_secondary_cache(book_id, { bookmarks: list });
      if (selected_book_id_ref.current === book_id)
        set_bookmarks(list);
    } catch (err) {
      set_error(parse_app_error(err).message);
    }
  }

  // 加载当前书籍的文件链
  async function refresh_file_chain() {
    const book_id = selected_book_id_ref.current;
    if (!book_id) {
      set_file_chain(null);
      return;
    }
    try {
      const chain = await file_chain_get(book_id);
      update_secondary_cache(book_id, { file_chain: chain });
      if (selected_book_id_ref.current === book_id)
        set_file_chain(chain);
    } catch (err) {
      set_error(parse_app_error(err).message);
    }
  }

  // 文件链面板更新后同步状态与缓存
  function handle_chain_update(chain: FileChain) {
    set_file_chain(chain);
    const book_id = selected_book_id_ref.current;
    if (book_id)
      update_secondary_cache(book_id, { file_chain: chain });
  }

  useEffect(() => {
    void load_books();
    void load_shelves();
  }, []);

  // 加载当前书籍字数统计（封面与目录就绪后，在浏览器空闲时加载）
  useEffect(() => {
    if (!selected_book_id) {
      set_book_stats(null);
      return;
    }
    if (!book_primary_ready)
      return;
    const book_id = selected_book_id;
    const cached_stats = stats_cache_ref.current.get(book_id);
    if (cached_stats) {
      set_book_stats(cached_stats);
      return;
    }
    let cancelled = false;
    let idle_handle: number | null = null;
    let idle_kind: "idle" | "timeout" = "timeout";
    const idle_window = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    const run_stats = () => {
      stats_book(book_id)
        .then((stats) => {
          stats_cache_ref.current.set(book_id, stats);
          if (!cancelled && selected_book_id_ref.current === book_id)
            set_book_stats(stats);
        })
        .catch(() => {
          if (!cancelled && selected_book_id_ref.current === book_id)
            set_book_stats(null);
        });
    };
    if (typeof idle_window.requestIdleCallback === "function") {
      idle_kind = "idle";
      idle_handle = idle_window.requestIdleCallback(run_stats, { timeout: 600 });
    } else {
      idle_handle = window.setTimeout(run_stats, 0);
    }
    return () => {
      cancelled = true;
      if (idle_handle === null)
        return;
      if (idle_kind === "idle")
        idle_window.cancelIdleCallback?.(idle_handle);
      else
        window.clearTimeout(idle_handle);
    };
  }, [selected_book_id, stats_version, book_primary_ready]);

  // 切换书籍：第一阶段优先加载目录与封面，就绪后再触发第二阶段
  useEffect(() => {
    const pending = pending_node;
    set_pending_node(null);
    set_selected_node(pending);
    set_loaded_document(null);
    set_doc_error(null);
    set_bookmarks([]);
    set_file_chain(null);
    set_book_stats(null);
    set_book_primary_loading(false);
    // 切换书籍时恢复该书的目录折叠记忆
    set_expanded_map(
      selected_book_id ? load_expanded_map(window.localStorage, selected_book_id) : {},
    );
    if (!selected_book_id) {
      set_directories([]);
      set_documents([]);
      set_book_primary_book_id(null);
      set_reading_open(false);
      return;
    }
    const book_id = selected_book_id;
    // 命中第一阶段缓存时直接呈现，无需等待网络
    const cached_primary = primary_cache_ref.current.get(book_id);
    if (cached_primary) {
      set_directories(cached_primary.directories);
      set_documents(cached_primary.documents);
      set_book_primary_book_id(book_id);
      const cached_secondary = secondary_cache_ref.current.get(book_id);
      if (cached_secondary?.bookmarks !== undefined)
        set_bookmarks(cached_secondary.bookmarks);
      if (cached_secondary?.file_chain !== undefined)
        set_file_chain(cached_secondary.file_chain);
      const cached_stats = stats_cache_ref.current.get(book_id);
      if (cached_stats)
        set_book_stats(cached_stats);
      return;
    }
    // 未命中缓存：清空旧书籍内容，避免短暂显示上一本书的目录
    set_directories([]);
    set_documents([]);
    set_book_primary_book_id(null);
    let cancelled = false;
    set_book_primary_loading(true);
    const target_book = books.find((book) => book.id === book_id) ?? null;
    (async () => {
      try {
        // 第一阶段：目录与文档摘要请求与封面预加载并行，封面预加载带超时上限
        const [[dirs, docs]] = await Promise.all([
          Promise.all([directory_list(book_id), document_list(book_id)]),
          preload_book_covers(target_book, COVER_PRELOAD_TIMEOUT_MS),
        ]);
        if (cancelled)
          return;
        primary_cache_ref.current.set(book_id, { directories: dirs, documents: docs });
        set_directories(dirs);
        set_documents(docs);
        // 封面与目录全部就绪，允许第二阶段加载文档正文与其他资源
        set_book_primary_book_id(book_id);
      } catch (err) {
        if (!cancelled)
          set_error(parse_app_error(err).message);
      } finally {
        if (!cancelled)
          set_book_primary_loading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selected_book_id]);

  // 第二阶段：封面与目录完全加载后再加载书签与文件链（命中缓存则直接使用）
  useEffect(() => {
    if (!selected_book_id || !book_primary_ready)
      return;
    const book_id = selected_book_id;
    const cached = secondary_cache_ref.current.get(book_id);
    if (cached && cached.bookmarks !== undefined && cached.file_chain !== undefined) {
      set_bookmarks(cached.bookmarks);
      set_file_chain(cached.file_chain);
      return;
    }
    let cancelled = false;
    Promise.all([bookmark_list(book_id), file_chain_get(book_id)])
      .then(([book_bookmarks, chain]) => {
        secondary_cache_ref.current.set(book_id, {
          bookmarks: book_bookmarks,
          file_chain: chain,
        });
        if (cancelled)
          return;
        set_bookmarks(book_bookmarks);
        set_file_chain(chain);
      })
      .catch((err) => {
        if (!cancelled)
          set_error(parse_app_error(err).message);
      });
    return () => {
      cancelled = true;
    };
  }, [selected_book_id, book_primary_ready]);

  // 监听文件链自动重建偏好变更，实时同步开关状态
  useEffect(() => {
    function handle_change(event: Event) {
      const detail = (event as CustomEvent).detail;
      set_file_chain_auto_rebuild(normalize_file_chain_auto_rebuild(detail));
    }
    window.addEventListener(FILE_CHAIN_AUTO_REBUILD_EVENT, handle_change);
    return () => window.removeEventListener(FILE_CHAIN_AUTO_REBUILD_EVENT, handle_change);
  }, []);

  // 文件链自动重建：开启偏好并进入文件链页签时按目录树顺序重建一次文档链项
  useEffect(() => {
    // 离开文件链页签或未选中书籍时清空记录，便于再次进入时按需执行
    if (left_panel_tab !== "chain" || !selected_book_id) {
      auto_rebuilt_book_ref.current = null;
      return;
    }
    if (!file_chain_auto_rebuild) {
      auto_rebuilt_book_ref.current = null;
      return;
    }
    const book_id = selected_book_id;
    // 等待当前书籍文件链加载完成，避免与初始加载请求竞态覆盖重建结果
    if (!file_chain || file_chain.book_id !== book_id)
      return;
    // 同一书籍在本次进入文件链页签期间仅自动重建一次
    if (auto_rebuilt_book_ref.current === book_id)
      return;
    auto_rebuilt_book_ref.current = book_id;
    file_chain_scan(book_id, "rebuild")
      .then((updated) => {
        update_secondary_cache(book_id, { file_chain: updated });
        if (selected_book_id_ref.current === book_id)
          set_file_chain(updated);
      })
      .catch((err) => {
        // 自动重建失败不阻塞界面，也不影响手动重建能力
        console.warn("文件链自动重建失败", err);
      });
  }, [left_panel_tab, selected_book_id, file_chain_auto_rebuild, file_chain]);

  // 选中目录变化时同步编辑草稿
  useEffect(() => {
    if (selected_directory) {
      set_dir_name(selected_directory.name);
      set_dir_description(selected_directory.description);
    }
  }, [selected_directory?.id, selected_directory?.name, selected_directory?.description]);

  // 选中文档变化时加载完整正文（需等待封面与目录就绪）
  const selected_document_id = selected_node?.kind === "document" ? selected_node.id : null;
  useEffect(() => {
    set_doc_error(null);
    if (!selected_document_id) {
      set_loaded_document(null);
      set_doc_loading(false);
      return;
    }
    if (!book_primary_ready) {
      set_loaded_document(null);
      set_doc_loading(true);
      return;
    }
    let cancelled = false;
    set_doc_loading(true);
    set_loaded_document(null);
    document_load(selected_document_id)
      .then((document) => {
        if (!cancelled)
          set_loaded_document(document);
      })
      .catch((err) => {
        if (!cancelled)
          set_doc_error(parse_app_error(err).message);
      })
      .finally(() => {
        if (!cancelled)
          set_doc_loading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selected_document_id, book_primary_ready]);

  // 选中节点位于折叠目录内时自动展开其祖先目录
  useEffect(() => {
    if (!selected_node || !selected_book_id)
      return;
    const ancestors = find_ancestor_directory_ids(tree, selected_node.kind, selected_node.id);
    if (ancestors.length === 0)
      return;
    set_expanded_map((previous) => {
      const next = expand_directory_ids(previous, ancestors);
      // 仅在状态变化时写回本地记忆
      if (next !== previous)
        save_expanded_map(window.localStorage, selected_book_id, next);
      return next;
    });
  }, [selected_node, tree, selected_book_id]);

  // 切换目录展开/折叠并持久化到当前书籍的折叠记忆
  function handle_toggle_expanded(directory_id: string, expanded: boolean) {
    set_expanded_map((previous) => {
      const next = set_directory_expanded(previous, directory_id, expanded);
      if (next !== previous && selected_book_id)
        save_expanded_map(window.localStorage, selected_book_id, next);
      return next;
    });
  }

  // 响应搜索或外部跳转定位
  useEffect(() => {
    if (!focus)
      return;
    const target_node: NodeSelection | null = focus.directory_id
      ? { kind: "directory", id: focus.directory_id }
      : focus.document_id
        ? { kind: "document", id: focus.document_id }
        : null;
    set_content_page("book");
    if (selected_book_id === focus.book_id) {
      set_selected_node(target_node);
      void refresh_book_content(focus.book_id);
    } else {
      set_pending_node(target_node);
      set_selected_book_id(focus.book_id);
    }
    on_focus_consumed?.();
  }, [focus]);

  // 点击书架：自动跳转到该书架首页并展示书籍封面
  function handle_select_shelf(shelf_id: string) {
    set_error(null);
    set_selected_shelf_id(shelf_id);
    set_content_page("shelf");
    set_selected_book_id(null);
    set_selected_node(null);
    set_pending_node(null);
    set_loaded_document(null);
    set_show_tree_creator(false);
  }

  // 选择书籍：进入书籍首页（再次点击当前书籍返回书籍首页）
  function handle_select_book(id: string) {
    set_error(null);
    set_content_page("book");
    if (id === selected_book_id) {
      set_selected_node(null);
      set_loaded_document(null);
      return;
    }
    set_pending_node(null);
    set_selected_book_id(id);
  }

  // 书籍信息更新后同步本地状态
  function handle_book_updated(updated: Book) {
    set_books((previous) =>
      previous.map((book) => (book.id === updated.id ? updated : book)),
    );
  }

  // 切换书架首页陈列方式并持久化
  function handle_change_shelf_layout(layout: ShelfLayout) {
    set_shelf_layout(layout);
    save_shelf_layout(layout, window.localStorage);
  }

  // 新建书籍
  async function handle_create_book() {
    const name = new_book_name.trim();
    if (!name)
      return;
    set_busy(true);
    set_error(null);
    try {
      // 新书默认不上架
      const created = await book_create(name, null);
      set_new_book_name("");
      await load_books();
      set_pending_node(null);
      set_selected_book_id(created.id);
      set_content_page("book");
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 删除书籍
  async function handle_delete_book(id: string) {
    if (!window.confirm("确定删除这本书籍及其全部目录与文档？此操作不可撤销。"))
      return;
    set_busy(true);
    set_error(null);
    try {
      await book_delete(id);
      // 清理被删除书籍的本地缓存
      primary_cache_ref.current.delete(id);
      secondary_cache_ref.current.delete(id);
      stats_cache_ref.current.delete(id);
      if (selected_book_id === id) {
        set_selected_book_id(null);
        set_directories([]);
        set_documents([]);
        set_bookmarks([]);
        set_file_chain(null);
        set_reading_open(false);
        set_selected_node(null);
        set_content_page("shelf");
      }
      await load_books();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 新建书架并切换到新书架
  async function handle_create_shelf() {
    const name = new_shelf_name.trim();
    if (!name)
      return;
    set_busy(true);
    set_error(null);
    try {
      const created = await shelf_create(name);
      set_new_shelf_name("");
      await load_shelves();
      set_selected_shelf_id(created.id);
      set_content_page("shelf");
      set_selected_book_id(null);
      set_selected_node(null);
      set_pending_node(null);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 进入书架重命名编辑状态
  function begin_rename_shelf(shelf: Bookshelf) {
    set_renaming_shelf_id(shelf.id);
    set_rename_shelf_name(shelf.name);
    set_error(null);
  }

  // 取消书架重命名
  function cancel_rename_shelf() {
    set_renaming_shelf_id(null);
    set_rename_shelf_name("");
  }

  // 提交书架重命名（默认书架与普通书架共用同一流程）
  async function handle_submit_rename_shelf(shelf: Bookshelf) {
    const name = rename_shelf_name.trim();
    // 名称未变化时直接退出编辑态
    if (!name || name === shelf.name) {
      cancel_rename_shelf();
      return;
    }
    set_busy(true);
    set_error(null);
    try {
      await shelf_update(shelf.id, name);
      await load_shelves();
      set_renaming_shelf_id(null);
      set_rename_shelf_name("");
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 删除当前书架（其中书籍回到未上架组）
  async function handle_delete_shelf(shelf: Bookshelf) {
    if (!window.confirm(`确定删除书架《${shelf.name}》？其中的书籍会移到未上架。`))
      return;
    set_busy(true);
    set_error(null);
    try {
      await shelf_delete(shelf.id);
      await load_shelves();
      await load_books();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 上架或下架书籍
  async function handle_shelve_book(book_id: string, shelf_id: string | null) {
    set_busy(true);
    set_error(null);
    try {
      await book_shelve(book_id, shelf_id);
      await load_books();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 创建目录（位于当前选中目录下，否则位于书籍根级）
  async function handle_create_directory() {
    if (!selected_book_id)
      return;
    const name = new_dir_name.trim();
    if (!name)
      return;
    set_busy(true);
    set_error(null);
    try {
      const created = await directory_create(selected_book_id, context_parent_id, name);
      set_new_dir_name("");
      await refresh_book_content(selected_book_id);
      set_selected_node({ kind: "directory", id: created.id });
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 创建文档（位于当前选中目录下，否则位于书籍根级）
  async function handle_create_document() {
    if (!selected_book_id)
      return;
    set_busy(true);
    set_error(null);
    try {
      const created = await document_create(
        selected_book_id,
        context_parent_id,
        new_doc_title.trim(),
      );
      set_new_doc_title("");
      await refresh_book_content(selected_book_id);
      set_selected_node({ kind: "document", id: created.id });
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 从书签下拉直达打开指定文档
  function handle_open_document_from_bookmark(document_id: string) {
    set_content_page("book");
    set_selected_node({ kind: "document", id: document_id });
  }

  // 在指定目录下快捷新建文档并直接进入编辑
  async function handle_create_document_in_directory(directory_id: string) {
    if (!selected_book_id)
      return;
    set_busy(true);
    set_error(null);
    try {
      const created = await document_create(selected_book_id, directory_id, "");
      await refresh_book_content(selected_book_id);
      // 展开目标目录并选中新建文档进入编辑器
      handle_toggle_expanded(directory_id, true);
      set_content_page("book");
      set_selected_node({ kind: "document", id: created.id });
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 保存目录名称与介绍
  async function handle_save_directory() {
    if (!selected_directory || !selected_book_id)
      return;
    const name = dir_name.trim();
    if (!name)
      return;
    set_busy(true);
    set_error(null);
    try {
      await directory_update(selected_directory.id, name, dir_description);
      await refresh_book_content(selected_book_id);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 删除目录（递归）
  async function handle_delete_directory(id: string) {
    if (!window.confirm("确定删除该目录及其全部子目录和文档？此操作不可撤销。"))
      return;
    if (!selected_book_id)
      return;
    set_busy(true);
    set_error(null);
    try {
      await directory_delete(id);
      set_selected_node(null);
      await refresh_book_content(selected_book_id);
      await refresh_bookmarks();
      await refresh_file_chain();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 删除文档
  async function handle_delete_document(id: string) {
    if (!window.confirm("确定删除这篇文档？此操作不可撤销。"))
      return;
    if (!selected_book_id)
      return;
    set_busy(true);
    set_error(null);
    try {
      await document_delete(id);
      set_selected_node(null);
      await refresh_book_content(selected_book_id);
      await refresh_bookmarks();
      await refresh_file_chain();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 书籍拖拽开始
  function handle_book_drag_start(event: DragEvent<HTMLDivElement>, id: string) {
    set_dragging_book_id(id);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", id);
  }

  // 书籍拖拽经过
  function handle_book_drag_over(event: DragEvent<HTMLDivElement>, target_id: string) {
    if (!dragging_book_id || dragging_book_id === target_id)
      return;
    const dragged = books.find((book) => book.id === dragging_book_id);
    const target = books.find((book) => book.id === target_id);
    // 仅允许在同一分组内拖拽排序
    if (!dragged || !target || dragged.shelf_id !== target.shelf_id)
      return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const position = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
    set_book_drop({ id: target_id, position });
  }

  // 书籍拖拽放下
  async function handle_book_drop(event: DragEvent<HTMLDivElement>, target_id: string) {
    event.preventDefault();
    const dragged_id = dragging_book_id;
    set_dragging_book_id(null);
    set_book_drop(null);
    if (!dragged_id || dragged_id === target_id)
      return;
    const dragged = books.find((book) => book.id === dragged_id);
    const target = books.find((book) => book.id === target_id);
    // 仅处理同一分组内的排序
    if (!dragged || !target || dragged.shelf_id !== target.shelf_id)
      return;
    const rect = event.currentTarget.getBoundingClientRect();
    const position = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
    const remaining = books
      .filter((book) => book.shelf_id === dragged.shelf_id && book.id !== dragged_id)
      .sort(
        (left, right) =>
          left.sort_order - right.sort_order || left.id.localeCompare(right.id),
      );
    const target_index = remaining.findIndex((book) => book.id === target_id);
    if (target_index === -1)
      return;
    const insert_index = target_index + (position === "after" ? 1 : 0);
    set_busy(true);
    set_error(null);
    try {
      await book_move(dragged_id, insert_index);
      await load_books();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 树节点拖拽开始
  function handle_node_drag_start(event: DragEvent<HTMLDivElement>, node: NodeSelection) {
    event.stopPropagation();
    set_dragging_node(node);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", `${node.kind}:${node.id}`);
  }

  // 树节点拖拽经过
  function handle_node_drag_over(
    event: DragEvent<HTMLDivElement>,
    kind: "directory" | "document",
    id: string,
  ) {
    if (!dragging_node)
      return;
    if (dragging_node.kind === kind && dragging_node.id === id)
      return;
    event.preventDefault();
    event.stopPropagation();
    const position = compute_node_position(event, kind);
    set_node_drop({ kind, id, position });
  }

  // 树节点拖拽放下
  async function handle_node_drop(
    event: DragEvent<HTMLDivElement>,
    target_kind: "directory" | "document",
    target_id: string,
  ) {
    event.preventDefault();
    event.stopPropagation();
    const dragged = dragging_node;
    set_dragging_node(null);
    set_node_drop(null);
    if (!dragged || !selected_book_id)
      return;
    if (dragged.kind === target_kind && dragged.id === target_id)
      return;
    const position = compute_node_position(event, target_kind);
    let target_parent_id: string | null;
    let insertion_index: number;
    if (position === "inside") {
      if (target_kind !== "directory")
        return;
      target_parent_id = target_id;
      const children = get_container_children(tree, target_parent_id).filter(
        (child) => !(child.kind === dragged.kind && child.id === dragged.id),
      );
      insertion_index = children.length;
    } else {
      const parent = find_parent_of(tree, target_kind, target_id);
      if (parent === undefined)
        return;
      target_parent_id = parent;
      const children = get_container_children(tree, target_parent_id).filter(
        (child) => !(child.kind === dragged.kind && child.id === dragged.id),
      );
      const target_index = children.findIndex(
        (child) => child.kind === target_kind && child.id === target_id,
      );
      if (target_index === -1)
        return;
      insertion_index = target_index + (position === "after" ? 1 : 0);
    }
    set_busy(true);
    set_error(null);
    try {
      if (dragged.kind === "directory")
        await directory_move(dragged.id, target_parent_id, insertion_index);
      else
        await document_move(dragged.id, selected_book_id, target_parent_id, insertion_index);
      await refresh_book_content(selected_book_id);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 渲染书籍行（含组内拖拽排序与上架/下架按钮）
  function render_book_row(book: Book, is_shelved: boolean) {
    const is_drop_target = book_drop?.id === book.id;
    const drop_class = is_drop_target && book_drop ? ` drop-${book_drop.position}` : "";
    return (
      <div
        key={book.id}
        className={`book-row${book.id === selected_book_id ? " book-row-active" : ""}${drop_class}`}
        draggable
        onDragStart={(event) => handle_book_drag_start(event, book.id)}
        onDragOver={(event) => handle_book_drag_over(event, book.id)}
        onDrop={(event) => void handle_book_drop(event, book.id)}
        onDragEnd={() => {
          set_dragging_book_id(null);
          set_book_drop(null);
        }}
        onClick={() => handle_select_book(book.id)}
      >
        <span className="drag-handle" title="拖拽调整同组书籍顺序">⋮⋮</span>
        <span className="book-name">{book.name}</span>
        {is_shelved ? (
          <button
            type="button"
            className="icon-button"
            title="下架到未上架组"
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation();
              void handle_shelve_book(book.id, null);
            }}
          >
            下架
          </button>
        ) : (
          <button
            type="button"
            className="icon-button"
            title={selected_shelf_id ? "上架到当前书架" : "请先新建或选择书架"}
            disabled={busy || !selected_shelf_id}
            onClick={(event) => {
              event.stopPropagation();
              if (selected_shelf_id)
                void handle_shelve_book(book.id, selected_shelf_id);
            }}
          >
            上架
          </button>
        )}
        <button
          type="button"
          className="icon-button"
          onClick={(event) => {
            event.stopPropagation();
            void handle_delete_book(book.id);
          }}
        >
          删除
        </button>
      </div>
    );
  }

  return (
    <section className="bookshelf-view">
      {error && <p className="view-error">{error}</p>}
      <div className="bookshelf-layout">
        <aside className="book-tree-panel">
          <div className="panel-heading">
            <h2>书架</h2>
            <span className="muted-text">{shelves.length} 个书架 · {books.length} 本书</span>
          </div>
          <div className="shelf-tabs">
            {shelves.length === 0 ? (
              <span className="muted-text">还没有书架，先新建一个书架</span>
            ) : (
              shelves.map((shelf) => (
                <button
                  key={shelf.id}
                  type="button"
                  className={`shelf-tab${shelf.id === selected_shelf_id ? " shelf-tab-active" : ""}`}
                  title="点击进入书架首页，双击重命名书架"
                  onClick={() => handle_select_shelf(shelf.id)}
                  onDoubleClick={() => begin_rename_shelf(shelf)}
                >
                  {shelf.name}
                </button>
              ))
            )}
          </div>
          <div className="create-row">
            <input
              type="text"
              value={new_shelf_name}
              onChange={(event) => set_new_shelf_name(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter")
                  void handle_create_shelf();
              }}
              placeholder="新建书架名称"
              disabled={busy}
            />
            <button
              type="button"
              className="button-secondary"
              onClick={() => void handle_create_shelf()}
              disabled={busy || !new_shelf_name.trim()}
            >
              新建书架
            </button>
          </div>
          {selected_shelf &&
            (renaming_shelf_id === selected_shelf.id ? (
              <div className="shelf-rename-row">
                <input
                  type="text"
                  className="shelf-rename-input"
                  value={rename_shelf_name}
                  onChange={(event) => set_rename_shelf_name(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter")
                      void handle_submit_rename_shelf(selected_shelf);
                    else if (event.key === "Escape")
                      cancel_rename_shelf();
                  }}
                  placeholder="新的书架名称"
                  aria-label="新的书架名称"
                  autoFocus
                  disabled={busy}
                />
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() => void handle_submit_rename_shelf(selected_shelf)}
                  disabled={busy || !rename_shelf_name.trim()}
                >
                  保存
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={cancel_rename_shelf}
                  disabled={busy}
                >
                  取消
                </button>
              </div>
            ) : (
              <div className="shelf-actions">
                <button
                  type="button"
                  className="text-button"
                  onClick={() => begin_rename_shelf(selected_shelf)}
                  disabled={busy}
                >
                  重命名书架
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => void handle_delete_shelf(selected_shelf)}
                  disabled={busy}
                >
                  删除书架
                </button>
              </div>
            ))}
          <div className="create-row">
            <input
              type="text"
              value={new_book_name}
              onChange={(event) => set_new_book_name(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter")
                  void handle_create_book();
              }}
              placeholder="新建书籍名称（默认不上架）"
              disabled={busy}
            />
            <button
              type="button"
              className="button-secondary"
              onClick={handle_create_book}
              disabled={busy || !new_book_name.trim()}
            >
              新建
            </button>
          </div>
          <div className="book-tree">
            <div className="book-group">
              <div className="book-group-heading">
                <span>已上架{selected_shelf ? ` · ${selected_shelf.name}` : ""}</span>
                <span className="muted-text">{shelved_books.length}</span>
              </div>
              {!selected_shelf ? (
                <p className="muted-text">先新建或选择一个书架</p>
              ) : shelved_books.length === 0 ? (
                <p className="muted-text">当前书架还没有书籍，可从下方未上架组上架</p>
              ) : (
                shelved_books.map((book) => render_book_row(book, true))
              )}
            </div>
            <div className="book-group">
              <div className="book-group-heading">
                <span>未上架</span>
                <span className="muted-text">{unshelved_books.length}</span>
              </div>
              {unshelved_books.length === 0 ? (
                <p className="muted-text">所有书籍都已上架</p>
              ) : (
                unshelved_books.map((book) => render_book_row(book, false))
              )}
            </div>
          </div>
        </aside>

        <div className="book-content-panel">
          {content_page === "shelf" ? (
            <ShelfHomePage
              shelf={selected_shelf}
              books={shelved_books}
              layout={shelf_layout}
              on_layout_change={handle_change_shelf_layout}
              on_open_book={handle_select_book}
            />
          ) : selected_book ? (
            <>
              <header className="book-header">
                <div className="book-header-title">
                  <h2>{selected_book.name}</h2>
                  <p>
                    {selected_book.description.split("\n")[0] || "目录与文档 · 可拖拽排序"}
                    {active_book_stats && (
                      <span
                        className="book-stats-summary"
                        title={`全书 ${format_count(active_book_stats.word_count)} 字 · ${format_count(active_book_stats.char_count)} 字符`}
                      >
                        {" · "}
                        {format_count(active_book_stats.word_count)} 字 ·{" "}
                        {active_book_stats.document_count} 篇 · {active_book_stats.directory_count} 个目录
                      </span>
                    )}
                  </p>
                </div>
                <div className="book-header-actions">
                  {selected_node && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        set_selected_node(null);
                        set_loaded_document(null);
                      }}
                    >
                      书籍首页
                    </button>
                  )}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => set_show_tree_panel((value) => !value)}
                  >
                    {show_tree_panel ? "收起目录" : "展开目录"}
                  </button>
                </div>
              </header>

              <div className={`content-split${show_tree_panel ? "" : " content-split-collapsed"}`}>
                {show_tree_panel && (
                <aside className="content-tree-panel">
                  <div className="panel-heading">
                    <div className="content-panel-tabs" role="tablist" aria-label="书籍面板">
                      <button
                        type="button"
                        className={`content-panel-tab${left_panel_tab === "tree" ? " content-panel-tab-active" : ""}`}
                        onClick={() => set_left_panel_tab("tree")}
                        title="拖拽目录/文档可排序或移动"
                      >
                        目录
                      </button>
                      <button
                        type="button"
                        className={`content-panel-tab${left_panel_tab === "bookmarks" ? " content-panel-tab-active" : ""}`}
                        onClick={() => set_left_panel_tab("bookmarks")}
                        title="书籍级书签定义与倒计时"
                      >
                        书签
                      </button>
                      <button
                        type="button"
                        className={`content-panel-tab${left_panel_tab === "chain" ? " content-panel-tab-active" : ""}`}
                        onClick={() => set_left_panel_tab("chain")}
                        title="书籍级文件链：书内文档与附件阅读/播放索引"
                      >
                        文件链
                      </button>
                    </div>
                    {left_panel_tab === "tree" && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => set_show_tree_creator((value) => !value)}
                      >
                        {show_tree_creator ? "收起新建" : "＋ 新建"}
                      </button>
                    )}
                  </div>
                  {left_panel_tab === "bookmarks" ? (
                    <BookmarkPanel
                      book_id={selected_book.id}
                      bookmarks={bookmarks}
                      directories={directories}
                      documents={documents}
                      on_open_document={handle_open_document_from_bookmark}
                      on_refresh={refresh_bookmarks}
                    />
                  ) : left_panel_tab === "chain" ? (
                    <FileChainPanel
                      book_id={selected_book.id}
                      directories={directories}
                      documents={documents}
                      chain={file_chain}
                      on_chain_update={handle_chain_update}
                      on_open_item={(index) => {
                        set_reading_index(index);
                        set_reading_open(true);
                      }}
                    />
                  ) : (
                    <>
                  {show_tree_creator && (
                    <div className="tree-creator">
                      <p className="tree-context">
                        新建位置：<strong>{context_parent_name}</strong>
                      </p>
                      <div className="create-row">
                        <input
                          type="text"
                          value={new_dir_name}
                          onChange={(event) => set_new_dir_name(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter")
                              void handle_create_directory();
                          }}
                          placeholder="新建目录名称"
                          disabled={busy}
                        />
                        <button
                          type="button"
                          className="button-secondary"
                          onClick={handle_create_directory}
                          disabled={busy || !new_dir_name.trim()}
                        >
                          新建目录
                        </button>
                      </div>
                      <div className="create-row">
                        <input
                          type="text"
                          value={new_doc_title}
                          onChange={(event) => set_new_doc_title(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter")
                              void handle_create_document();
                          }}
                          placeholder="新建文档标题"
                          disabled={busy}
                        />
                        <button
                          type="button"
                          className="button-secondary"
                          onClick={handle_create_document}
                          disabled={busy}
                        >
                          新建文档
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="content-tree">
                    {tree.length === 0 ? (
                      <p className="muted-text">这本书还没有目录或文档。</p>
                    ) : (
                      tree.map((item) => (
                        <NodeItem
                          key={`${item.kind}-${item.id}`}
                          item={item}
                          depth={0}
                          selected_node={selected_node}
                          node_drop={node_drop}
                          on_select={set_selected_node}
                          on_drag_start={handle_node_drag_start}
                          on_drag_over={handle_node_drag_over}
                          on_drop={(event, kind, id) => void handle_node_drop(event, kind, id)}
                          on_drag_end={() => {
                            set_dragging_node(null);
                            set_node_drop(null);
                          }}
                          expanded_map={expanded_map}
                          on_toggle_expanded={handle_toggle_expanded}
                          document_words={document_words}
                          directory_words={directory_words}
                          on_create_document_in_directory={(directory_id) =>
                            void handle_create_document_in_directory(directory_id)
                          }
                        />
                      ))
                    )}
                  </div>
                    </>
                  )}
                </aside>
                )}

                <section className="node-detail-panel">
                  {selected_directory ? (
                    <div className="directory-detail">
                      <h3>目录信息</h3>
                      <label className="form-field">
                        <span>目录名称</span>
                        <input
                          type="text"
                          value={dir_name}
                          onChange={(event) => set_dir_name(event.target.value)}
                          placeholder="目录名称"
                          disabled={busy}
                        />
                      </label>
                      <label className="form-field">
                        <span>目录介绍（可编辑）</span>
                        <textarea
                          rows={5}
                          value={dir_description}
                          onChange={(event) => set_dir_description(event.target.value)}
                          placeholder="填写目录的介绍说明"
                          disabled={busy}
                        />
                      </label>
                      <div className="detail-actions">
                        <button
                          type="button"
                          className="button-primary"
                          onClick={handle_save_directory}
                          disabled={
                            busy ||
                            !dir_name.trim() ||
                            (dir_name.trim() === selected_directory.name &&
                              dir_description.trim() === selected_directory.description)
                          }
                        >
                          保存目录
                        </button>
                        <button
                          type="button"
                          className="button-secondary"
                          onClick={() => void handle_delete_directory(selected_directory.id)}
                          disabled={busy}
                        >
                          删除目录
                        </button>
                      </div>
                      {selected_directory_stats && (
                        <p className="directory-stats" title="包含本目录及全部子目录内文档的统计">
                          本目录共 {selected_directory_stats.document_count} 篇文档 ·{" "}
                          {format_count(selected_directory_stats.word_count)} 字 ·{" "}
                          {format_count(selected_directory_stats.char_count)} 字符（含子目录）
                        </p>
                      )}
                      <p className="muted-text">
                        创建时间：{format_time(selected_directory.created_at)} · 更新时间：
                        {format_time(selected_directory.updated_at)}
                      </p>
                    </div>
                  ) : selected_document_id ? (
                    doc_loading ? (
                      <div className="empty-hint">
                        <p>正在加载文档…</p>
                      </div>
                    ) : doc_error ? (
                      <div className="empty-hint">
                        <p className="view-error">{doc_error}</p>
                      </div>
                    ) : loaded_document && loaded_document.id === selected_document_id ? (
                      <div className="document-detail">
                        <div className="detail-actions">
                          <button
                            type="button"
                            className="button-secondary"
                            onClick={() => void handle_delete_document(loaded_document.id)}
                            disabled={busy}
                          >
                            删除文档
                          </button>
                        </div>
                        <DocumentBookmarks
                          document_id={loaded_document.id}
                          bookmarks={bookmarks}
                          on_refresh={refresh_bookmarks}
                        />
                        <DocumentEditor
                          key={loaded_document.id}
                          initial_title={loaded_document.title}
                          initial_content={loaded_document.content}
                          initial_bitmap_layout={loaded_document.bitmap_layout}
                          bitmap_layout_enabled={true}
                          on_persist={async (title, content, bitmap_layout) => {
                            const updated = await document_save(
                              loaded_document.id,
                              title,
                              content,
                              bitmap_layout,
                            );
                            set_documents((previous) =>
                              previous.map((item) =>
                                item.id === updated.id
                                  ? { ...item, title: updated.title, updated_at: updated.updated_at }
                                  : item,
                              ),
                            );
                            // 同步更新第一阶段缓存中的文档摘要
                            const cached_book_id = selected_book_id_ref.current;
                            if (cached_book_id) {
                              const cached = primary_cache_ref.current.get(cached_book_id);
                              if (cached) {
                                primary_cache_ref.current.set(cached_book_id, {
                                  ...cached,
                                  documents: cached.documents.map((item) =>
                                    item.id === updated.id
                                      ? { ...item, title: updated.title, updated_at: updated.updated_at }
                                      : item,
                                  ),
                                });
                              }
                              // 使统计缓存失效，保存后刷新书籍与目录字数统计
                              stats_cache_ref.current.delete(cached_book_id);
                            }
                            set_stats_version((value) => value + 1);
                          }}
                        />
                      </div>
                    ) : (
                      <div className="empty-hint">
                        <h3>选择或新建目录/文档</h3>
                        <p>目录支持无限嵌套与介绍字段，文档可放在目录或书籍根级。</p>
                      </div>
                    )
                  ) : (
                    <BookHomePage
                      book={selected_book}
                      directories={directories}
                      documents={documents}
                      stats={active_book_stats}
                      toc_loading={book_primary_loading}
                      on_book_updated={handle_book_updated}
                      on_open_node={set_selected_node}
                    />
                  )}
                </section>
              </div>
            </>
          ) : (
            <div className="empty-hint">
              <h3>从左侧选择一本书籍</h3>
              <p>点击左侧书架标签进入书架首页，或点击书籍进入书籍首页与目录。</p>
            </div>
          )}
        </div>
      </div>
      {reading_open && file_chain && file_chain.items.length > 0 && (
        <ReadingWindow
          items={file_chain.items}
          index={Math.min(reading_index, file_chain.items.length - 1)}
          on_change_index={set_reading_index}
          on_close={() => set_reading_open(false)}
        />
      )}
    </section>
  );
}
