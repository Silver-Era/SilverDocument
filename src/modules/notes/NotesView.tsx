import { useEffect, useRef, useState } from "react";
import { parse_app_error } from "../../shared/ipc/error";
import { note_create, note_delete, note_list, note_load, note_save } from "../../shared/ipc/note";
import type {
  NoteRecord,
  NoteSummary,
  NoteTransferResult,
  ProseMirrorDoc,
} from "../../shared/ipc/types";
import DocumentEditor from "../editor/DocumentEditor";
import { format_time } from "../../shared/utils/format";
import NoteTransferDialog from "./NoteTransferDialog";
import "./NotesView.css";

interface NotesViewProps {
  focus_note_id?: string | null;
  on_focus_consumed?: () => void;
}

// 小记视图：独立于书架的随手记录
export default function NotesView({ focus_note_id, on_focus_consumed }: NotesViewProps) {
  // 小记摘要列表
  const [notes, set_notes] = useState<NoteSummary[]>([]);
  // 当前选中小记 ID
  const [selected_id, set_selected_id] = useState<string | null>(null);
  // 当前加载的完整小记
  const [loaded_note, set_loaded_note] = useState<NoteRecord | null>(null);
  // 小记加载中标记
  const [note_loading, set_note_loading] = useState(false);
  // 小记加载错误
  const [note_error, set_note_error] = useState<string | null>(null);
  // 新建小记标题
  const [new_title, set_new_title] = useState("");
  // 操作进行中标记
  const [busy, set_busy] = useState(false);
  // 错误提示与操作成功提示
  const [error, set_error] = useState<string | null>(null);
  const [notice, set_notice] = useState<string | null>(null);
  // 待转入书籍的小记与弹窗状态
  const [transfer_note, set_transfer_note] = useState<NoteRecord | null>(null);
  // 当前编辑中的最新草稿（用于转入前先落盘）
  const draft_ref = useRef<{ note_id: string; title: string; content: ProseMirrorDoc } | null>(null);

  // 加载小记列表
  async function load_notes() {
    try {
      const list = await note_list();
      set_notes(list);
    } catch (err) {
      set_error(parse_app_error(err).message);
    }
  }

  useEffect(() => {
    void load_notes();
  }, []);

  // 响应搜索或外部跳转定位小记
  useEffect(() => {
    if (!focus_note_id)
      return;
    set_selected_id(focus_note_id);
    on_focus_consumed?.();
  }, [focus_note_id]);

  // 选中小记变化时加载完整内容
  useEffect(() => {
    set_note_error(null);
    draft_ref.current = null;
    if (!selected_id) {
      set_loaded_note(null);
      set_note_loading(false);
      return;
    }
    let cancelled = false;
    set_note_loading(true);
    set_loaded_note(null);
    note_load(selected_id)
      .then((note) => {
        if (!cancelled)
          set_loaded_note(note);
      })
      .catch((err) => {
        if (!cancelled)
          set_note_error(parse_app_error(err).message);
      })
      .finally(() => {
        if (!cancelled)
          set_note_loading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selected_id]);

  // 创建小记
  async function handle_create() {
    set_busy(true);
    set_error(null);
    try {
      const created = await note_create(new_title.trim() || "未命名小记");
      set_new_title("");
      await load_notes();
      set_selected_id(created.id);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 删除小记
  async function handle_delete(id: string) {
    if (!window.confirm("确定删除这则小记？此操作不可撤销。"))
      return;
    set_busy(true);
    set_error(null);
    try {
      await note_delete(id);
      if (selected_id === id)
        set_selected_id(null);
      await load_notes();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 打开小记转入书籍弹窗（若为当前编辑小记，先保存最新草稿）
  async function handle_open_transfer(note_id: string) {
    set_error(null);
    set_notice(null);
    set_busy(true);
    try {
      let target: NoteRecord | null =
        loaded_note && loaded_note.id === note_id ? loaded_note : null;
      const draft = draft_ref.current;
      // 当前小记存在未落盘草稿时先保存，确保转入的是最新内容
      if (draft && draft.note_id === note_id) {
        const saved = await note_save(note_id, draft.title, draft.content);
        draft_ref.current = null;
        target = saved;
        set_loaded_note(saved);
        set_notes((previous) =>
          previous.map((item) =>
            item.id === saved.id
              ? { ...item, title: saved.title, updated_at: saved.updated_at }
              : item,
          ),
        );
      }
      if (!target)
        target = await note_load(note_id);
      set_transfer_note(target);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 处理小记转入书籍完成：刷新列表、提示结果并在删除原小记时清空选中
  async function handle_transfer_finished(result: NoteTransferResult) {
    const transferred = transfer_note;
    set_transfer_note(null);
    const note_title = transferred?.title || "未命名小记";
    const document_title = result.document.title || "未命名文档";
    set_notice(
      `已将小记《${note_title}》转入书籍《${result.book_name}》，生成文档《${document_title}》` +
        (result.note_deleted ? "；原小记已删除。" : "；原小记已保留。"),
    );
    if (result.note_deleted && transferred && selected_id === transferred.id) {
      set_selected_id(null);
      draft_ref.current = null;
    }
    await load_notes();
  }

  // 当前选中小记摘要（保留引用避免未使用告警）
  const selected = notes.find((item) => item.id === selected_id) ?? null;

  return (
    <section className="notes-view">
      {error && <p className="view-error">{error}</p>}
      {notice && (
        <p className="note-transfer-notice" role="status" data-note-transfer-notice="true">
          {notice}
        </p>
      )}
      <div className="notes-layout">
        <aside className="notes-list-panel">
          <div className="create-row">
            <input
              type="text"
              value={new_title}
              onChange={(event) => set_new_title(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter")
                  void handle_create();
              }}
              placeholder="新建小记标题"
              disabled={busy}
            />
            <button
              type="button"
              className="button-secondary"
              onClick={handle_create}
              disabled={busy}
            >
              新建
            </button>
          </div>
          {notes.length === 0 ? (
            <p className="muted-text">还没有小记，记录下第一条想法吧。</p>
          ) : (
            <ul className="notes-list">
              {notes.map((note) => (
                <li key={note.id}>
                  <div
                    className={note.id === selected_id ? "note-row note-row-active" : "note-row"}
                    onClick={() => set_selected_id(note.id)}
                  >
                    <div className="note-row-main">
                      <span className="note-title">{note.title || "未命名小记"}</span>
                      <span className="note-time">{format_time(note.updated_at)}</span>
                    </div>
                    <button
                      type="button"
                      className="icon-button"
                      title="将小记转入书籍成为文档"
                      disabled={busy}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handle_open_transfer(note.id);
                      }}
                    >
                      转书籍
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void handle_delete(note.id);
                      }}
                    >
                      删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section className="note-editor-panel">
          {selected_id ? (
            note_loading ? (
              <div className="empty-hint">
                <p>正在加载小记…</p>
              </div>
            ) : note_error ? (
              <div className="empty-hint">
                <p className="view-error">{note_error}</p>
              </div>
            ) : loaded_note && loaded_note.id === selected_id ? (
              <>
                <div className="note-editor-actions">
                  <button
                    type="button"
                    className="button-secondary"
                    title="将当前小记转入指定书籍成为一篇文档"
                    disabled={busy}
                    data-note-transfer-open="true"
                    onClick={() => void handle_open_transfer(loaded_note.id)}
                  >
                    转入书籍
                  </button>
                </div>
                <DocumentEditor
                  key={loaded_note.id}
                  initial_title={loaded_note.title}
                  initial_content={loaded_note.content}
                  title_placeholder="未命名小记"
                  on_draft_change={(title, content) => {
                    draft_ref.current = { note_id: loaded_note.id, title, content };
                  }}
                  on_persist={async (title, content) => {
                    const updated = await note_save(loaded_note.id, title, content);
                    draft_ref.current = null;
                    set_notes((previous) =>
                      previous.map((item) =>
                        item.id === updated.id
                          ? { ...item, title: updated.title, updated_at: updated.updated_at }
                          : item,
                      ),
                    );
                  }}
                />
              </>
            ) : selected ? (
              <div className="editor-placeholder">
                <h3>{selected.title || "未命名小记"}</h3>
              </div>
            ) : (
              <div className="empty-hint">
                <h3>选择或新建一则小记</h3>
                <p>小记独立于书架，适合存放随手记录与灵感片段。</p>
              </div>
            )
          ) : (
            <div className="empty-hint">
              <h3>选择或新建一则小记</h3>
              <p>小记独立于书架，适合存放随手记录与灵感片段。</p>
            </div>
          )}
        </section>
      </div>
      {transfer_note && (
        <NoteTransferDialog
          note={transfer_note}
          on_close={() => set_transfer_note(null)}
          on_transferred={handle_transfer_finished}
        />
      )}
    </section>
  );
}
