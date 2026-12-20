import { useEffect, useState } from "react";
import { book_create } from "../../shared/ipc/book";
import { parse_app_error } from "../../shared/ipc/error";
import { shelf_list } from "../../shared/ipc/shelf";
import type { Book, Bookshelf } from "../../shared/ipc/types";
import "./NewBookPage.css";

interface NewBookPageProps {
  on_created: (book: Book) => void;
  on_cancel: () => void;
}

// 书房独立新建书籍界面：填写书名、介绍并选择所属真实书架
export default function NewBookPage({ on_created, on_cancel }: NewBookPageProps) {
  const [shelves, set_shelves] = useState<Bookshelf[]>([]);
  const [name, set_name] = useState("");
  const [intro, set_intro] = useState("");
  const [shelf_id, set_shelf_id] = useState<string | null>(null);
  const [busy, set_busy] = useState(false);
  const [error, set_error] = useState<string | null>(null);

  // 读取真实书架列表供归属选择
  useEffect(() => {
    let cancelled = false;
    shelf_list()
      .then((list) => {
        if (cancelled)
          return;
        set_shelves(list);
        // 默认归属第一个书架（无书架时保持未上架）
        set_shelf_id((previous) => previous ?? (list[0]?.id ?? null));
      })
      .catch(() => {
        if (!cancelled)
          set_shelves([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 提交新建书籍
  async function handle_submit() {
    const trimmed_name = name.trim();
    if (!trimmed_name || busy)
      return;
    set_busy(true);
    set_error(null);
    try {
      const created = await book_create(trimmed_name, shelf_id);
      on_created(created);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  return (
    <section className="new-book-page" data-new-book-page="true">
      <div className="new-book-card">
        <div className="new-book-head">
          <span className="new-book-kicker">书籍 · 新建书籍</span>
          <h2>新建一本书籍</h2>
          <p className="muted-text">
            新书创建后会进入独立书架并打开该书籍首页，可继续编辑介绍、上传书封或检视书籍。
          </p>
        </div>
        {error && <p className="view-error">{error}</p>}
        <label className="form-field">
          <span>书籍名称（必填）</span>
          <input
            type="text"
            value={name}
            onChange={(event) => set_name(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter")
                void handle_submit();
            }}
            placeholder="请输入书籍名称"
            autoFocus
            disabled={busy}
          />
        </label>
        <label className="form-field">
          <span>书籍介绍（可选，支持多行）</span>
          <textarea
            rows={5}
            value={intro}
            onChange={(event) => set_intro(event.target.value)}
            placeholder="填写书籍介绍，展示于书籍首页与背面默认书封"
            disabled={busy}
          />
        </label>
        <label className="form-field">
          <span>所属真实书架</span>
          <select
            value={shelf_id ?? ""}
            onChange={(event) => set_shelf_id(event.target.value || null)}
            disabled={busy}
          >
            <option value="">未上架（独立书库）</option>
            {shelves.map((shelf) => (
              <option key={shelf.id} value={shelf.id}>
                {shelf.name}
              </option>
            ))}
          </select>
        </label>
        <div className="new-book-actions">
          <button
            type="button"
            className="button-primary"
            onClick={() => void handle_submit()}
            disabled={busy || !name.trim()}
          >
            {busy ? "正在创建…" : "创建书籍"}
          </button>
          <button
            type="button"
            className="button-secondary"
            onClick={on_cancel}
            disabled={busy}
          >
            取消并返回书房
          </button>
        </div>
      </div>
    </section>
  );
}
