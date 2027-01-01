import { useEffect, useState } from "react";
import { parse_app_error } from "../../shared/ipc/error";
import {
  bookmark_create,
  bookmark_delete,
  bookmark_update,
  type BookmarkUpdateInput,
} from "../../shared/ipc/bookmark";
import type { Bookmark, DirectoryRecord, DocumentSummary } from "../../shared/ipc/types";
import { use_now } from "../../shared/hooks/use_now";
import {
  compute_countdown,
  compute_countup,
  format_bookmark_time,
  from_datetime_local_value,
  to_datetime_local_value,
} from "../../shared/utils/countdown";
import { build_pruned_document_tree, type HierarchyNode } from "./hierarchy";
import "./BookmarkPanel.css";

// 书签可选颜色
const BOOKMARK_COLORS = ["#4f6b86", "#2f7d5b", "#c45c5c", "#b7791f", "#7c5cbf", "#3a7ca5"];

// 书签挂载文档目录树渲染属性
interface BookmarkDocumentTreeProps {
  bookmark_id: string;
  nodes: HierarchyNode[];
  depth: number;
  collapsed_dirs: Set<string>;
  on_toggle_directory: (bookmark_id: string, directory_id: string) => void;
  on_open_document: (document_id: string) => void;
}

// 递归渲染仅含书签挂载文档的原始目录层级树
function BookmarkDocumentTree({
  bookmark_id,
  nodes,
  depth,
  collapsed_dirs,
  on_toggle_directory,
  on_open_document,
}: BookmarkDocumentTreeProps) {
  return (
    <>
      {nodes.map((node) => {
        if (node.kind === "directory") {
          const collapsed = collapsed_dirs.has(`${bookmark_id}:${node.id}`);
          return (
            <div key={`directory-${node.id}`} className="bookmark-tree-node">
              <div
                className="bookmark-directory-row"
                style={{ paddingLeft: 4 + depth * 14 }}
              >
                <button
                  type="button"
                  className="bookmark-dir-toggle"
                  title={collapsed ? "展开目录" : "折叠目录"}
                  aria-expanded={!collapsed}
                  onClick={() => on_toggle_directory(bookmark_id, node.id)}
                >
                  {collapsed ? "▸" : "▾"}
                </button>
                <span className="bookmark-dir-badge">目</span>
                <span className="bookmark-directory-name">
                  {node.name || "未命名目录"}
                </span>
              </div>
              {!collapsed && node.children.length > 0 && (
                <div className="bookmark-tree-children">
                  <BookmarkDocumentTree
                    bookmark_id={bookmark_id}
                    nodes={node.children}
                    depth={depth + 1}
                    collapsed_dirs={collapsed_dirs}
                    on_toggle_directory={on_toggle_directory}
                    on_open_document={on_open_document}
                  />
                </div>
              )}
            </div>
          );
        }
        const title = node.document.title || "未命名文档";
        return (
          <button
            key={`document-${node.id}`}
            type="button"
            role="listitem"
            className="bookmark-document-link"
            style={{ paddingLeft: 6 + depth * 14 }}
            title={`打开文档《${title}》`}
            onClick={() => on_open_document(node.id)}
          >
            <span className="bookmark-document-badge">文</span>
            <span className="bookmark-document-title">{title}</span>
            <span className="bookmark-document-go">打开 ›</span>
          </button>
        );
      })}
    </>
  );
}

interface BookmarkPanelProps {
  book_id: string;
  bookmarks: Bookmark[];
  // 当前书籍目录（用于按原始目录结构展示挂载文档）
  directories: DirectoryRecord[];
  // 当前书籍文档摘要（用于解析书签挂载文档的直达标题）
  documents: DocumentSummary[];
  // 点击书签下拉文档直达链接时打开对应文档
  on_open_document: (document_id: string) => void;
  // 书签发生变化后的刷新回调
  on_refresh: () => Promise<void> | void;
}

// 书籍级书签管理面板：定义、编辑、删除与实时倒计时展示
export default function BookmarkPanel({
  book_id,
  bookmarks,
  directories,
  documents,
  on_open_document,
  on_refresh,
}: BookmarkPanelProps) {
  // 定时刷新当前时间，自动驱动倒计时计算
  const now = use_now(30000);
  // 正在编辑的书签 ID（空表示新建）
  const [editing_id, set_editing_id] = useState<string | null>(null);
  // 当前展开文档下拉列表的书签 ID 集合
  const [expanded_ids, set_expanded_ids] = useState<Set<string>>(() => new Set());
  // 文档目录树折叠状态（键为 书签ID:目录ID，仅记录被折叠的目录，默认全部展开）
  const [collapsed_dirs, set_collapsed_dirs] = useState<Set<string>>(() => new Set());
  // 表单字段
  const [name, set_name] = useState("");
  const [tags_input, set_tags_input] = useState("");
  const [color, set_color] = useState(BOOKMARK_COLORS[0]);
  const [kind, set_kind] = useState<"tag" | "countdown" | "countup">("tag");
  const [description, set_description] = useState("");
  const [start_local, set_start_local] = useState("");
  const [end_local, set_end_local] = useState("");
  const [deadline_local, set_deadline_local] = useState("");
  // 操作状态与错误提示
  const [busy, set_busy] = useState(false);
  const [error, set_error] = useState<string | null>(null);

  // 切换书籍时重置表单与展开状态
  useEffect(() => {
    reset_form();
    set_expanded_ids(new Set());
    set_collapsed_dirs(new Set());
  }, [book_id]);

  // 切换指定书签下目录的展开/折叠状态
  function toggle_directory(bookmark_id: string, directory_id: string) {
    const key = `${bookmark_id}:${directory_id}`;
    set_collapsed_dirs((previous) => {
      const next = new Set(previous);
      if (next.has(key))
        next.delete(key);
      else
        next.add(key);
      return next;
    });
  }

  // 切换书签文档下拉列表展开状态
  function toggle_document_dropdown(bookmark_id: string) {
    set_expanded_ids((previous) => {
      const next = new Set(previous);
      if (next.has(bookmark_id))
        next.delete(bookmark_id);
      else
        next.add(bookmark_id);
      return next;
    });
  }

  // 解析挂载文档的标题（空标题使用占位名称，失效文档给出兜底名称）
  function document_title(document_id: string): string {
    const found = documents.find((item) => item.id === document_id);
    if (!found)
      return "已失效文档";
    return found.title || "未命名文档";
  }

  // 重置新建表单
  function reset_form() {
    set_editing_id(null);
    set_name("");
    set_tags_input("");
    set_color(BOOKMARK_COLORS[0]);
    set_kind("tag");
    set_description("");
    set_start_local("");
    set_end_local("");
    set_deadline_local("");
    set_error(null);
  }

  // 进入编辑状态并回填书签内容
  function begin_edit(bookmark: Bookmark) {
    set_editing_id(bookmark.id);
    set_name(bookmark.name);
    set_tags_input(bookmark.tags.join("、"));
    set_color(bookmark.color || BOOKMARK_COLORS[0]);
    set_kind(
      bookmark.kind === "countdown"
        ? "countdown"
        : bookmark.kind === "countup"
          ? "countup"
          : "tag",
    );
    set_description(bookmark.description);
    set_start_local(to_datetime_local_value(bookmark.start_at));
    set_end_local(to_datetime_local_value(bookmark.end_at));
    set_deadline_local(to_datetime_local_value(bookmark.deadline_at));
    set_error(null);
  }

  // 解析标签输入为标签数组
  function parse_tags(value: string): string[] {
    return value
      .split(/[,，、\n]+/)
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }

  // 保存新建或编辑的书签
  async function handle_submit() {
    const trimmed_name = name.trim();
    if (!trimmed_name) {
      set_error("请填写书签名称");
      return;
    }
    let start_at: string | null = null;
    let end_at: string | null = null;
    let deadline_at: string | null = null;
    if (kind === "countdown") {
      start_at = from_datetime_local_value(start_local);
      end_at = from_datetime_local_value(end_local);
      deadline_at = from_datetime_local_value(deadline_local);
      // 倒计时书签必须完整填写三个时间
      if (!start_at || !end_at || !deadline_at) {
        set_error("倒计时书签需要填写开始、结束与截止时间");
        return;
      }
    } else if (kind === "countup") {
      start_at = from_datetime_local_value(start_local);
      end_at = from_datetime_local_value(end_local);
      // 正计时书签必须填写开始时间，结束时间可选
      if (!start_at) {
        set_error("正计时书签需要填写开始时间");
        return;
      }
      if (end_at && new Date(end_at).getTime() < new Date(start_at).getTime()) {
        set_error("正计时书签结束时间不能早于开始时间");
        return;
      }
    }
    set_busy(true);
    set_error(null);
    try {
      const tags = parse_tags(tags_input);
      if (editing_id) {
        const patch: BookmarkUpdateInput = {
          name: trimmed_name,
          tags,
          color,
          kind,
          description,
          start_at,
          end_at,
          deadline_at,
        };
        await bookmark_update(editing_id, patch);
      } else {
        await bookmark_create({
          book_id,
          name: trimmed_name,
          tags,
          color,
          kind,
          description,
          start_at,
          end_at,
          deadline_at,
        });
      }
      reset_form();
      await on_refresh();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 删除书签
  async function handle_delete(bookmark: Bookmark) {
    if (!window.confirm(`确定删除书签「${bookmark.name}」？已挂载的文档将解除该标签。`))
      return;
    set_busy(true);
    set_error(null);
    try {
      await bookmark_delete(bookmark.id);
      if (editing_id === bookmark.id)
        reset_form();
      await on_refresh();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  return (
    <div className="bookmark-panel">
      <div className="bookmark-form">
        <div className="bookmark-form-title">
          <strong>{editing_id ? "编辑书签" : "新建书签"}</strong>
          {editing_id && (
            <button type="button" className="text-button" onClick={reset_form} disabled={busy}>
              取消编辑
            </button>
          )}
        </div>
        <input
          type="text"
          className="panel-input"
          value={name}
          onChange={(event) => set_name(event.target.value)}
          placeholder="书签名称，如：紧急待办"
          disabled={busy}
        />
        <input
          type="text"
          className="panel-input"
          value={tags_input}
          onChange={(event) => set_tags_input(event.target.value)}
          placeholder="标签组（用、或逗号分隔）"
          disabled={busy}
        />
        <div className="bookmark-form-row">
          <select
            className="panel-input"
            value={kind}
            onChange={(event) =>
              set_kind(
                event.target.value === "countdown"
                  ? "countdown"
                  : event.target.value === "countup"
                    ? "countup"
                    : "tag",
              )
            }
            disabled={busy}
          >
            <option value="tag">标签书签</option>
            <option value="countdown">倒计时书签</option>
            <option value="countup">正计时书签</option>
          </select>
          <div className="bookmark-color-list">
            {BOOKMARK_COLORS.map((item) => (
              <button
                key={item}
                type="button"
                title={`选择颜色 ${item}`}
                className={`bookmark-color-dot${color === item ? " bookmark-color-active" : ""}`}
                style={{ backgroundColor: item }}
                onClick={() => set_color(item)}
                disabled={busy}
              />
            ))}
          </div>
        </div>
        {kind === "countdown" && (
          <div className="bookmark-time-fields">
            <label>
              <span>开始时间</span>
              <input
                type="datetime-local"
                className="panel-input"
                value={start_local}
                onChange={(event) => set_start_local(event.target.value)}
                disabled={busy}
              />
            </label>
            <label>
              <span>结束时间</span>
              <input
                type="datetime-local"
                className="panel-input"
                value={end_local}
                onChange={(event) => set_end_local(event.target.value)}
                disabled={busy}
              />
            </label>
            <label>
              <span>截止时间（倒计时终点）</span>
              <input
                type="datetime-local"
                className="panel-input"
                value={deadline_local}
                onChange={(event) => set_deadline_local(event.target.value)}
                disabled={busy}
              />
            </label>
          </div>
        )}
        {kind === "countup" && (
          <div className="bookmark-time-fields">
            <label>
              <span>开始时间（正计时起点）</span>
              <input
                type="datetime-local"
                className="panel-input"
                value={start_local}
                onChange={(event) => set_start_local(event.target.value)}
                disabled={busy}
              />
            </label>
            <label>
              <span>结束时间（可选，留空持续计时）</span>
              <input
                type="datetime-local"
                className="panel-input"
                value={end_local}
                onChange={(event) => set_end_local(event.target.value)}
                disabled={busy}
              />
            </label>
          </div>
        )}
        <input
          type="text"
          className="panel-input"
          value={description}
          onChange={(event) => set_description(event.target.value)}
          placeholder="说明（可选）"
          disabled={busy}
        />
        <button
          type="button"
          className="button-primary bookmark-submit"
          onClick={() => void handle_submit()}
          disabled={busy || !name.trim()}
        >
          {editing_id ? "保存书签" : "创建书签"}
        </button>
        {error && <p className="bookmark-error">{error}</p>}
      </div>

      <div className="bookmark-list">
        {bookmarks.length === 0 ? (
          <p className="muted-text">这本书还没有书签，定义一个标签后即可挂载到文档。</p>
        ) : (
          bookmarks.map((bookmark) => {
            const countdown =
              bookmark.kind === "countdown"
                ? compute_countdown(new Date(now), bookmark.start_at, bookmark.end_at, bookmark.deadline_at)
                : bookmark.kind === "countup"
                  ? compute_countup(new Date(now), bookmark.start_at, bookmark.end_at)
                  : null;
            const kind_label =
              bookmark.kind === "countdown" ? "倒计时" : bookmark.kind === "countup" ? "正计时" : "标签";
            const dropdown_open = expanded_ids.has(bookmark.id);
            // 仅在展开下拉列表时按原始目录结构裁剪挂载文档树
            const document_tree = dropdown_open
              ? build_pruned_document_tree(directories, documents, bookmark.document_ids)
              : null;
            return (
              <div
                key={bookmark.id}
                className="bookmark-card"
                style={{ borderLeftColor: bookmark.color || undefined }}
              >
                <div className="bookmark-card-head">
                  <span className="bookmark-card-name">{bookmark.name}</span>
                  <span className="bookmark-kind-badge">{kind_label}</span>
                </div>
                {bookmark.tags.length > 0 && (
                  <div className="bookmark-tags">
                    {bookmark.tags.map((tag) => (
                      <span key={tag} className="bookmark-tag">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
                {countdown && (
                  <div className={`bookmark-countdown bookmark-countdown-${countdown.phase}`}>
                    {countdown.label}
                  </div>
                )}
                {bookmark.kind === "countdown" && (
                  <div className="bookmark-period" title="起止为计划时段，截止为倒计时终点">
                    计划 {format_bookmark_time(bookmark.start_at)} ~{" "}
                    {format_bookmark_time(bookmark.end_at)}
                    <br />
                    截止 {format_bookmark_time(bookmark.deadline_at)}
                  </div>
                )}
                {bookmark.kind === "countup" && (
                  <div className="bookmark-period" title="从开始时间正向累计；若设置结束时间则到达后停止计时">
                    开始 {format_bookmark_time(bookmark.start_at)}
                    <br />
                    {bookmark.end_at
                      ? `结束 ${format_bookmark_time(bookmark.end_at)}`
                      : "持续计时中（未设置结束时间）"}
                  </div>
                )}
                {bookmark.description && (
                  <p className="bookmark-description">{bookmark.description}</p>
                )}
                <div className="bookmark-card-footer">
                  <button
                    type="button"
                    className="bookmark-dropdown-toggle"
                    aria-expanded={dropdown_open}
                    data-bookmark-dropdown={bookmark.id}
                    title="展开或收起已挂载文档的直达链接列表"
                    onClick={() => toggle_document_dropdown(bookmark.id)}
                  >
                    <span>已挂载 {bookmark.document_ids.length} 篇文档</span>
                    <span className="bookmark-dropdown-caret">{dropdown_open ? "▴" : "▾"}</span>
                  </button>
                  <span className="bookmark-card-actions">
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => begin_edit(bookmark)}
                      disabled={busy}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => void handle_delete(bookmark)}
                      disabled={busy}
                    >
                      删除
                    </button>
                  </span>
                </div>
                {dropdown_open && document_tree && (
                  <div className="bookmark-document-dropdown" role="list" aria-label={`${bookmark.name} 相关文档`}>
                    {bookmark.document_ids.length === 0 ? (
                      <p className="muted-text bookmark-document-empty">暂未挂载文档</p>
                    ) : (
                      <>
                        {document_tree.nodes.length > 0 && (
                          <div className="bookmark-document-tree">
                            <BookmarkDocumentTree
                              bookmark_id={bookmark.id}
                              nodes={document_tree.nodes}
                              depth={0}
                              collapsed_dirs={collapsed_dirs}
                              on_toggle_directory={toggle_directory}
                              on_open_document={(document_id) => {
                                on_open_document(document_id);
                                toggle_document_dropdown(bookmark.id);
                              }}
                            />
                          </div>
                        )}
                        {document_tree.missing_document_ids.length > 0 && (
                          <div className="bookmark-missing-group">
                            <div className="bookmark-group-title">
                              已失效文档（{document_tree.missing_document_ids.length}）
                            </div>
                            {document_tree.missing_document_ids.map((document_id) => (
                              <button
                                key={document_id}
                                type="button"
                                role="listitem"
                                className="bookmark-document-link"
                                title={`打开文档《${document_title(document_id)}》`}
                                onClick={() => {
                                  on_open_document(document_id);
                                  toggle_document_dropdown(bookmark.id);
                                }}
                              >
                                <span className="bookmark-document-badge">文</span>
                                <span className="bookmark-document-title">
                                  {document_title(document_id)}
                                </span>
                                <span className="bookmark-document-go">打开 ›</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
