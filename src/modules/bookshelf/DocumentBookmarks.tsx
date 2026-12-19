import { useState } from "react";
import { bookmark_set_documents } from "../../shared/ipc/bookmark";
import { parse_app_error } from "../../shared/ipc/error";
import type { Bookmark } from "../../shared/ipc/types";
import { use_now } from "../../shared/hooks/use_now";
import { compute_countdown, compute_countup } from "../../shared/utils/countdown";
import "./DocumentBookmarks.css";

interface DocumentBookmarksProps {
  document_id: string;
  bookmarks: Bookmark[];
  // 挂载关系变化后刷新书签列表
  on_refresh: () => Promise<void> | void;
}

// 文档书签栏：展示已挂载书签（含实时倒计时）并提供多书签挂载管理
export default function DocumentBookmarks({
  document_id,
  bookmarks,
  on_refresh,
}: DocumentBookmarksProps) {
  // 定时刷新当前时间以驱动倒计时
  const now = use_now(30000);
  // 是否展开挂载选择面板
  const [picker_open, set_picker_open] = useState(false);
  // 正在提交的书签 ID
  const [pending_id, set_pending_id] = useState<string | null>(null);
  // 错误提示
  const [error, set_error] = useState<string | null>(null);

  // 当前文档已挂载的书签
  const mounted = bookmarks.filter((bookmark) => bookmark.document_ids.includes(document_id));

  // 切换书签对当前文档的挂载状态
  async function toggle_mount(bookmark: Bookmark) {
    const is_mounted = bookmark.document_ids.includes(document_id);
    const next_document_ids = is_mounted
      ? bookmark.document_ids.filter((id) => id !== document_id)
      : [...bookmark.document_ids, document_id];
    set_pending_id(bookmark.id);
    set_error(null);
    try {
      await bookmark_set_documents(bookmark.id, next_document_ids);
      await on_refresh();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_pending_id(null);
    }
  }

  return (
    <div className="doc-bookmarks">
      <div className="doc-bookmark-bar">
        <div className="doc-bookmark-chips">
          {mounted.length === 0 ? (
            <span className="muted-text">未挂载书签</span>
          ) : (
            mounted.map((bookmark) => {
              const countdown =
                bookmark.kind === "countdown"
                  ? compute_countdown(new Date(now), bookmark.start_at, bookmark.end_at, bookmark.deadline_at)
                  : bookmark.kind === "countup"
                    ? compute_countup(new Date(now), bookmark.start_at, bookmark.end_at)
                    : null;
              return (
                <span
                  key={bookmark.id}
                  className="doc-bookmark-chip"
                  style={{ borderColor: bookmark.color || undefined }}
                  title={bookmark.tags.length > 0 ? `标签：${bookmark.tags.join("、")}` : undefined}
                >
                  <span
                    className="doc-bookmark-dot"
                    style={{ backgroundColor: bookmark.color || undefined }}
                  />
                  <span className="doc-bookmark-name">{bookmark.name}</span>
                  {countdown && (
                    <span className={`doc-bookmark-countdown countdown-${countdown.phase}`}>
                      {countdown.label}
                    </span>
                  )}
                </span>
              );
            })
          )}
        </div>
        <button
          type="button"
          className="text-button"
          onClick={() => set_picker_open((value) => !value)}
        >
          {picker_open ? "收起书签" : "挂载书签"}
        </button>
      </div>
      {picker_open && (
        <div className="doc-bookmark-picker">
          {bookmarks.length === 0 ? (
            <p className="muted-text">当前书籍还没有定义书签，请在左侧「书签」页签中创建。</p>
          ) : (
            bookmarks.map((bookmark) => {
              const checked = bookmark.document_ids.includes(document_id);
              const pending = pending_id === bookmark.id;
              return (
                <label key={bookmark.id} className="doc-bookmark-option">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => void toggle_mount(bookmark)}
                    disabled={pending_id !== null}
                  />
                  <span
                    className="doc-bookmark-dot"
                    style={{ backgroundColor: bookmark.color || undefined }}
                  />
                  <span className="doc-bookmark-option-name">{bookmark.name}</span>
                  {bookmark.tags.length > 0 && (
                    <span className="doc-bookmark-option-tags">{bookmark.tags.join("、")}</span>
                  )}
                  {pending && <span className="muted-text">保存中…</span>}
                </label>
              );
            })
          )}
          {error && <p className="bookmark-error">{error}</p>}
        </div>
      )}
    </div>
  );
}
