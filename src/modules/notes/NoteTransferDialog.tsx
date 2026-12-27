import { useEffect, useState } from "react";
import { book_list } from "../../shared/ipc/book";
import { directory_list } from "../../shared/ipc/directory";
import { parse_app_error } from "../../shared/ipc/error";
import { note_transfer_to_book } from "../../shared/ipc/note";
import type {
  Book,
  DirectoryRecord,
  NoteRecord,
  NoteTransferResult,
} from "../../shared/ipc/types";
import "./NoteTransferDialog.css";

interface NoteTransferDialogProps {
  note: NoteRecord;
  on_close: () => void;
  on_transferred: (result: NoteTransferResult) => void | Promise<void>;
}

// 小记转入书籍弹窗：选择目标书籍/目录与是否保留原小记
export default function NoteTransferDialog({
  note,
  on_close,
  on_transferred,
}: NoteTransferDialogProps) {
  // 书籍列表与目录列表
  const [books, set_books] = useState<Book[]>([]);
  const [directories, set_directories] = useState<DirectoryRecord[]>([]);
  // 选中的书籍与目录（空字符串表示书籍根级）
  const [book_id, set_book_id] = useState("");
  const [directory_id, set_directory_id] = useState("");
  // 是否保留原小记（默认保留）
  const [keep_note, set_keep_note] = useState(true);
  // 加载与提交状态
  const [loading, set_loading] = useState(true);
  const [busy, set_busy] = useState(false);
  const [error, set_error] = useState<string | null>(null);

  // 打开弹窗时加载书籍列表并默认选中第一本
  useEffect(() => {
    let cancelled = false;
    book_list()
      .then((list) => {
        if (cancelled)
          return;
        set_books(list);
        set_book_id(list[0]?.id ?? "");
      })
      .catch((err) => {
        if (!cancelled)
          set_error(parse_app_error(err).message);
      })
      .finally(() => {
        if (!cancelled)
          set_loading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 切换书籍时加载该书目录并复位目录选择
  useEffect(() => {
    set_directory_id("");
    if (!book_id) {
      set_directories([]);
      return;
    }
    let cancelled = false;
    directory_list(book_id)
      .then((list) => {
        if (!cancelled)
          set_directories(list);
      })
      .catch(() => {
        if (!cancelled)
          set_directories([]);
      });
    return () => {
      cancelled = true;
    };
  }, [book_id]);

  // 确认转入书籍
  async function handle_confirm() {
    if (!book_id || busy)
      return;
    set_busy(true);
    set_error(null);
    try {
      const result = await note_transfer_to_book(
        note.id,
        book_id,
        directory_id || null,
        keep_note,
      );
      await on_transferred(result);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  return (
    <div
      className="note-transfer-overlay"
      role="presentation"
      onClick={() => {
        if (!busy)
          on_close();
      }}
    >
      <div
        className="note-transfer-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="将小记转入书籍"
        onClick={(event) => event.stopPropagation()}
      >
        <h3>将小记转入书籍</h3>
        <p className="note-transfer-subtitle">
          小记《{note.title || "未命名小记"}》将作为一篇新文档插入到所选书籍中；同一篇小记可多次插入。
        </p>

        {loading ? (
          <p className="note-transfer-hint">正在加载书籍列表…</p>
        ) : books.length === 0 ? (
          <p className="note-transfer-hint">还没有书籍，请先在书架中新建书籍后再转入。</p>
        ) : (
          <>
            <label className="note-transfer-field">
              <span>目标书籍</span>
              <select
                value={book_id}
                onChange={(event) => set_book_id(event.target.value)}
                disabled={busy}
                data-note-transfer-book="true"
              >
                {books.map((book) => (
                  <option key={book.id} value={book.id}>
                    {book.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="note-transfer-field">
              <span>目标位置</span>
              <select
                value={directory_id}
                onChange={(event) => set_directory_id(event.target.value)}
                disabled={busy}
                data-note-transfer-directory="true"
              >
                <option value="">书籍根级</option>
                {directories.map((directory) => (
                  <option key={directory.id} value={directory.id}>
                    {directory.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="note-transfer-checkbox">
              <input
                type="checkbox"
                checked={keep_note}
                onChange={(event) => set_keep_note(event.target.checked)}
                disabled={busy}
                data-note-transfer-keep="true"
              />
              <span>保留原小记</span>
            </label>
            <p className="note-transfer-hint">
              {keep_note
                ? "原小记会保留，之后仍可再次转入其他书籍或目录。"
                : "原小记将在转入成功后删除，此操作不可恢复。"}
            </p>
          </>
        )}

        {error && <p className="view-error">{error}</p>}

        <div className="note-transfer-actions">
          <button
            type="button"
            className="button-secondary"
            onClick={on_close}
            disabled={busy}
          >
            取消
          </button>
          <button
            type="button"
            className="button-primary"
            onClick={() => void handle_confirm()}
            disabled={busy || loading || !book_id}
            data-note-transfer-confirm="true"
          >
            {busy ? "转入中…" : keep_note ? "转入并保留小记" : "转入并删除小记"}
          </button>
        </div>
      </div>
    </div>
  );
}
