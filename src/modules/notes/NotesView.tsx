import { useEffect, useState } from "react";
import { parse_app_error } from "../../shared/ipc/error";
import { note_create, note_delete, note_list, note_load, note_save } from "../../shared/ipc/note";
import type { NoteRecord, NoteSummary } from "../../shared/ipc/types";
import DocumentEditor from "../editor/DocumentEditor";
import "./NotesView.css";

// 将 ISO 时间裁剪为便于阅读的日期时间
function format_time(value: string): string {
  return value.replace("T", " ").slice(0, 16);
}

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
  // 错误提示
  const [error, set_error] = useState<string | null>(null);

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

  // 当前选中小记摘要（保留引用避免未使用告警）
  const selected = notes.find((item) => item.id === selected_id) ?? null;

  return (
    <section className="notes-view">
      {error && <p className="view-error">{error}</p>}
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
              <DocumentEditor
                key={loaded_note.id}
                initial_title={loaded_note.title}
                initial_content={loaded_note.content}
                title_placeholder="未命名小记"
                on_persist={async (title, content) => {
                  const updated = await note_save(loaded_note.id, title, content);
                  set_notes((previous) =>
                    previous.map((item) =>
                      item.id === updated.id
                        ? { ...item, title: updated.title, updated_at: updated.updated_at }
                        : item,
                    ),
                  );
                }}
              />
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
    </section>
  );
}
