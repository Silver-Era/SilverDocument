import { useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { asset_import_data, asset_local_data_url } from "../../shared/ipc/asset";
import { book_cover_set, book_update, type BookCoverSide } from "../../shared/ipc/book";
import { parse_app_error } from "../../shared/ipc/error";
import type { Book, BookStats, DirectoryRecord, DocumentSummary } from "../../shared/ipc/types";
import { format_time } from "../../shared/utils/format";
import { format_count } from "../../shared/utils/stats";
import BookCover, { book_cover_hash, book_cover_side_label } from "./BookCover";
import BookInspector from "./BookInspector";
import CoverCropDialog, { type CroppedCoverPayload } from "./CoverCropDialog";
import { build_book_tree, type BookTreeItem } from "./tree";
import "./BookHomePage.css";

interface BookHomePageProps {
  book: Book;
  directories: DirectoryRecord[];
  documents: DocumentSummary[];
  stats: BookStats | null;
  // 目录是否仍在加载（优先加载封面与目录阶段）
  toc_loading?: boolean;
  on_book_updated: (book: Book) => void;
  on_open_node: (node: { kind: "directory" | "document"; id: string }) => void;
}

// 书封展示顺序：正面、侧面（书脊）、背面
const COVER_SIDES: BookCoverSide[] = ["front", "spine", "back"];

// 书籍首页目录节点递归渲染
function TocRows({
  items,
  depth,
  on_open_node,
}: {
  items: BookTreeItem[];
  depth: number;
  on_open_node: (node: { kind: "directory" | "document"; id: string }) => void;
}) {
  return (
    <>
      {items.map((item) =>
        item.kind === "directory" ? (
          <div className="book-toc-group" key={`directory-${item.id}`}>
            <button
              type="button"
              className="book-toc-row book-toc-row-directory"
              style={{ paddingLeft: 8 + depth * 16 }}
              title={`查看目录《${item.directory.name}》`}
              onClick={() => on_open_node({ kind: "directory", id: item.id })}
            >
              <span className="book-toc-badge book-toc-badge-directory">目</span>
              <span className="book-toc-label">{item.directory.name}</span>
              {item.directory.description && (
                <span className="book-toc-desc" title={item.directory.description}>
                  {item.directory.description}
                </span>
              )}
              <span className="book-toc-open">查看目录</span>
            </button>
            {item.children.length > 0 && (
              <TocRows items={item.children} depth={depth + 1} on_open_node={on_open_node} />
            )}
          </div>
        ) : (
          <button
            type="button"
            key={`document-${item.id}`}
            className="book-toc-row book-toc-row-document"
            style={{ paddingLeft: 8 + depth * 16 }}
            title={`打开文档《${item.document.title || "未命名文档"}》`}
            onClick={() => on_open_node({ kind: "document", id: item.id })}
          >
            <span className="book-toc-badge book-toc-badge-document">文</span>
            <span className="book-toc-label">{item.document.title || "未命名文档"}</span>
            <span className="book-toc-open">打开</span>
          </button>
        ),
      )}
    </>
  );
}

// 书籍默认首页：展示可编辑书籍信息、正/背/侧三类书封与书籍目录
export default function BookHomePage({
  book,
  directories,
  documents,
  stats,
  toc_loading = false,
  on_book_updated,
  on_open_node,
}: BookHomePageProps) {
  const [editing, set_editing] = useState(false);
  const [edit_name, set_edit_name] = useState(book.name);
  const [edit_intro, set_edit_intro] = useState(book.description);
  const [busy, set_busy] = useState(false);
  const [error, set_error] = useState<string | null>(null);
  // 是否打开 3D 书籍检视弹窗
  const [inspecting, set_inspecting] = useState(false);
  // 待裁剪的书封任务（选择本地图片后先进入裁剪弹窗）
  const [crop_task, set_crop_task] = useState<{
    side: BookCoverSide;
    file_name: string;
    image_data_url: string;
  } | null>(null);

  // 书籍树用于同步展示目录
  const tree = useMemo(() => build_book_tree(directories, documents), [directories, documents]);

  // 书籍信息变化时同步编辑草稿
  useEffect(() => {
    set_edit_name(book.name);
    set_edit_intro(book.description);
  }, [book.id, book.name, book.description]);

  // 切换书籍时退出编辑态
  useEffect(() => {
    set_editing(false);
    set_inspecting(false);
    set_crop_task(null);
    set_error(null);
  }, [book.id]);

  // 进入编辑书籍信息
  function begin_edit() {
    set_edit_name(book.name);
    set_edit_intro(book.description);
    set_error(null);
    set_editing(true);
  }

  // 取消编辑并恢复草稿
  function cancel_edit() {
    set_edit_name(book.name);
    set_edit_intro(book.description);
    set_editing(false);
    set_error(null);
  }

  // 保存书名与书籍介绍
  async function handle_save_info() {
    const name = edit_name.trim();
    if (!name)
      return;
    set_busy(true);
    set_error(null);
    try {
      const updated = await book_update(book.id, name, edit_intro);
      on_book_updated(updated);
      set_editing(false);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 选择本地图片并打开固定比例裁剪弹窗
  async function handle_pick_cover(side: BookCoverSide) {
    if (busy || crop_task)
      return;
    set_busy(true);
    set_error(null);
    try {
      const label = book_cover_side_label(side);
      const selected = await open({
        multiple: false,
        title: `选择${label}图片`,
        filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"] }],
      });
      const path = typeof selected === "string" ? selected : null;
      if (!path)
        return;
      // 读取图片为 data URL 供裁剪界面使用
      const image_data_url = await asset_local_data_url(path);
      const file_name = path.split(/[\\/]/).pop() || `${label}.png`;
      set_crop_task({ side, file_name, image_data_url });
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 接收裁剪结果：导入裁剪后的书封图片并绑定到书籍
  async function handle_confirm_cover_crop(payload: CroppedCoverPayload) {
    const task = crop_task;
    if (!task)
      throw new Error("裁剪任务已失效，请重新选择图片");
    const imported = await asset_import_data(
      payload.base64,
      payload.file_name,
      payload.mime,
      payload.ext,
    );
    const updated = await book_cover_set(book.id, task.side, imported.hash);
    on_book_updated(updated);
  }

  // 移除指定位置自定义书封，恢复默认占位封面
  async function handle_remove_cover(side: BookCoverSide) {
    if (busy)
      return;
    set_busy(true);
    set_error(null);
    try {
      const updated = await book_cover_set(book.id, side, null);
      on_book_updated(updated);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  const info_dirty =
    edit_name.trim() !== book.name || edit_intro !== book.description;

  return (
    <div className="book-home" data-book-home="true">
      {error && <p className="view-error">{error}</p>}
      <section className="book-home-hero">
        <div className="book-home-cover-trio" aria-label="书籍书封">
          {COVER_SIDES.map((side) => {
            const hash = book_cover_hash(book, side);
            const label = book_cover_side_label(side);
            return (
              <div className="book-home-cover-slot" data-cover-slot={side} key={side}>
                <div className={`book-home-cover-frame book-home-cover-frame-${side}`}>
                  <BookCover book={book} side={side} />
                </div>
                <div className="book-home-cover-bar">
                  <span className="book-home-cover-label">
                    {label}
                    <span className="book-home-cover-state">{hash ? "自定义" : "默认"}</span>
                  </span>
                  <span className="book-home-cover-actions">
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => void handle_pick_cover(side)}
                      disabled={busy}
                    >
                      {hash ? "更换" : "上传"}
                    </button>
                    {hash && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => void handle_remove_cover(side)}
                        disabled={busy}
                      >
                        移除
                      </button>
                    )}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="book-home-info">
          <div className="book-home-title-row">
            <div className="book-home-title-group">
              <span className="book-home-kicker">书籍首页</span>
              <h2>{book.name}</h2>
            </div>
            {!editing && (
              <div className="book-home-title-actions">
                <button
                  type="button"
                  className="button-secondary"
                  title="打开 3D 书籍检视，拖拽翻转查看正面、书脊、背面等各个面"
                  onClick={() => set_inspecting(true)}
                >
                  检视书籍
                </button>
                <button type="button" className="button-secondary" onClick={begin_edit}>
                  编辑书籍信息
                </button>
              </div>
            )}
          </div>

          {editing ? (
            <div className="book-home-edit-form">
              <label className="form-field">
                <span>书籍名称</span>
                <input
                  type="text"
                  value={edit_name}
                  onChange={(event) => set_edit_name(event.target.value)}
                  placeholder="书籍名称"
                  disabled={busy}
                />
              </label>
              <label className="form-field">
                <span>书籍介绍（可编辑，支持多行）</span>
                <textarea
                  rows={5}
                  value={edit_intro}
                  onChange={(event) => set_edit_intro(event.target.value)}
                  placeholder="填写书籍介绍，展示于书籍首页与背面默认书封"
                  disabled={busy}
                />
              </label>
              <div className="book-home-edit-actions">
                <button
                  type="button"
                  className="button-primary"
                  onClick={() => void handle_save_info()}
                  disabled={busy || !edit_name.trim() || !info_dirty}
                >
                  保存书籍信息
                </button>
                <button
                  type="button"
                  className="button-secondary"
                  onClick={cancel_edit}
                  disabled={busy}
                >
                  取消
                </button>
              </div>
            </div>
          ) : (
            <p className={`book-home-intro${book.description ? "" : " book-home-intro-empty"}`}>
              {book.description || "暂未填写书籍介绍，点击「编辑书籍信息」补充书名与介绍。"}
            </p>
          )}

          {!editing && (
            <p className="book-home-inspect-hint">
              点击「检视书籍」可自由翻转书本，查看正面、书脊、背面、书口与顶部/底部书页。
            </p>
          )}

          <div className="book-home-meta">
            <span>
              {stats
                ? `${format_count(stats.word_count)} 字 · ${stats.document_count} 篇文档 · ${stats.directory_count} 个目录`
                : `${documents.length} 篇文档 · ${directories.length} 个目录`}
            </span>
            <span>更新于 {format_time(book.updated_at)}</span>
          </div>
        </div>
      </section>

      <section className="book-home-toc">
        <div className="book-home-toc-head">
          <h3>书籍目录</h3>
          <span className="muted-text">
            {directories.length} 个目录 · {documents.length} 篇文档
          </span>
        </div>
        {toc_loading && tree.length === 0 ? (
          <p className="muted-text book-home-toc-empty" data-book-toc-loading="true">
            正在加载书籍封面与目录…
          </p>
        ) : tree.length === 0 ? (
          <p className="muted-text book-home-toc-empty">
            这本书还没有目录或文档，可通过左侧目录面板的新建入口或目录条目的「＋文档」按钮创建。
          </p>
        ) : (
          <div className="book-home-toc-list" role="navigation" aria-label="书籍目录">
            <TocRows items={tree} depth={0} on_open_node={on_open_node} />
          </div>
        )}
      </section>

      {inspecting && (
        <BookInspector book={book} on_close={() => set_inspecting(false)} />
      )}

      {crop_task && (
        <CoverCropDialog
          book_name={book.name}
          side={crop_task.side}
          image_data_url={crop_task.image_data_url}
          source_file_name={crop_task.file_name}
          on_confirm={handle_confirm_cover_crop}
          on_close={() => set_crop_task(null)}
        />
      )}
    </div>
  );
}
