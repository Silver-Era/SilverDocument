import { useEffect, useState } from "react";
import { parse_app_error } from "../../shared/ipc/error";
import { note_create, note_delete, note_list } from "../../shared/ipc/note";
import type { NoteSummary } from "../../shared/ipc/types";
import "./NotesView.css";

// 将 ISO 时间裁剪为便于阅读的日期时间
function format_time(value: string): string {
  return value.replace("T", " ").slice(0, 16);
}

// 小记视图：独立于书架的随手记录
export default function NotesView() {
  // 小记摘要列表
  const [notes, set_notes] = useState<NoteSummary[]>([]);
  // 当前选中小记 ID
  const [selected_id, set_selected_id] = useState<string | null>(null);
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

  // 当前选中小记摘要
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
          {selected ? (
            <div className="editor-placeholder">
              <h3>{selected.title || "未命名小记"}</h3>
              <p className="muted-text">小记已加载。富文本编辑器将在后续迭代接入此区域。</p>
            </div>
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
