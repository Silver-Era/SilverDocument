import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { book_list } from "../../shared/ipc/book";
import { parse_app_error } from "../../shared/ipc/error";
import { shelf_list } from "../../shared/ipc/shelf";
import type { Book, Bookshelf } from "../../shared/ipc/types";
import StudyCharacterSprite from "./StudyCharacterSprite";
import "./StudySceneView.css";

interface StudySceneViewProps {
  // 点击案头「书籍」：进入独立新建书籍界面
  on_new_book: () => void;
  // 点击 A4 纸：创建小记并进入独立小记界面
  on_create_note: () => void | Promise<void>;
  // 点击人物关星采：进入独立设置界面
  on_open_settings: () => void;
  // 点击书架/层板：进入独立书架界面（可指定真实书架）
  on_open_bookshelf: (shelf_id: string | null) => void;
  // 点击木门：切换回经典界面
  on_switch_classic: () => void;
}

// 书架层板几何（按书房背景实测换算为百分比）
interface ShelfRowGeometry {
  top: number;
  height: number;
}

const SHELF_ROWS: ShelfRowGeometry[] = [
  { top: 26.0, height: 7.9 },
  { top: 35.65, height: 8.85 },
  { top: 46.2, height: 8.4 },
  { top: 56.2, height: 8.2 },
  { top: 66.0, height: 8.7 },
];
const SHELF_INNER_LEFT = "74.1%";
const SHELF_INNER_WIDTH = "14.75%";
// 每次切换固定切换五层（每页对应 5 个真实书架）
const SHELVES_PER_PAGE = SHELF_ROWS.length;

// 热点区域样式
function rect_style(left: string, top: string, width: string, height: string): CSSProperties {
  return { left, top, width, height };
}

// 书房独立场景界面：全屏背景 + 提示文字热点 + 每层对应真实书架的书架陈列
export default function StudySceneView({
  on_new_book,
  on_create_note,
  on_open_settings,
  on_open_bookshelf,
  on_switch_classic,
}: StudySceneViewProps) {
  const [books, set_books] = useState<Book[]>([]);
  const [shelves, set_shelves] = useState<Bookshelf[]>([]);
  const [load_error, set_load_error] = useState<string | null>(null);
  const [note_error, set_note_error] = useState<string | null>(null);
  const [creating_note, set_creating_note] = useState(false);
  const [show_labels, set_show_labels] = useState(true);
  const [image_loaded, set_image_loaded] = useState(false);
  // 当前书架页（每页固定 5 层，一次性切换五层）
  const [shelf_page, set_shelf_page] = useState(0);

  // 读取真实书架与书籍列表
  useEffect(() => {
    let cancelled = false;
    Promise.all([shelf_list(), book_list()])
      .then(([shelf_list_data, book_list_data]) => {
        if (cancelled)
          return;
        set_shelves(shelf_list_data);
        set_books(book_list_data);
        set_load_error(null);
      })
      .catch((err) => {
        if (!cancelled)
          set_load_error(parse_app_error(err).message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 总页数与当前页收敛
  const total_pages = Math.max(1, Math.ceil(shelves.length / SHELVES_PER_PAGE));
  useEffect(() => {
    if (shelf_page >= total_pages)
      set_shelf_page(total_pages - 1);
  }, [shelf_page, total_pages]);

  // 每层对应一个真实书架（只展示当前页的 5 个书架）
  const page_shelves = useMemo(() => {
    const start = shelf_page * SHELVES_PER_PAGE;
    const visible = shelves.slice(start, start + SHELVES_PER_PAGE);
    return SHELF_ROWS.map((_, index) => visible[index] ?? null);
  }, [shelves, shelf_page]);

  // 真实书架 ID → 书籍数量
  const book_counts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const book of books) {
      if (book.shelf_id)
        counts[book.shelf_id] = (counts[book.shelf_id] ?? 0) + 1;
    }
    return counts;
  }, [books]);

  // 切换上一组/下一组真实书架（固定一次性切换五层）
  function switch_shelf_page(direction: -1 | 1) {
    if (total_pages <= 1)
      return;
    set_shelf_page((previous) => (previous + direction + total_pages) % total_pages);
  }

  // 触发小记创建并进入独立小记界面
  async function handle_create_note() {
    if (creating_note)
      return;
    set_creating_note(true);
    set_note_error(null);
    try {
      await on_create_note();
    } catch (err) {
      set_note_error(parse_app_error(err).message);
    } finally {
      set_creating_note(false);
    }
  }

  const page_start = shelf_page * SHELVES_PER_PAGE + 1;
  const page_end = Math.min(shelves.length, (shelf_page + 1) * SHELVES_PER_PAGE);

  return (
    <section className="study-scene-view" data-study-scene="true">
      <header className="study-scene-toolbar">
        <div className="study-toolbar-title">
          <span className="study-toolbar-kicker">白银纪元 · 书房</span>
          <span className="study-toolbar-desc">
            独立书房区域 · {shelves.length > 0
              ? `共 ${shelves.length} 个书架，当前展示第 ${page_start}–${page_end} 个`
              : "暂无真实书架"}
          </span>
        </div>
        <div className="study-toolbar-actions">
          <button
            type="button"
            className="study-toolbar-button"
            onClick={() => set_show_labels((value) => !value)}
          >
            {show_labels ? "隐藏提示" : "显示提示"}
          </button>
          <button
            type="button"
            className="study-toolbar-button"
            onClick={on_switch_classic}
          >
            经典界面
          </button>
        </div>
      </header>

      {load_error && <p className="view-error">读取书架失败：{load_error}</p>}
      {note_error && <p className="view-error">创建小记失败：{note_error}</p>}

      <div className="study-scene-stage">
        <div className="study-scene-frame">
          <img
            className="study-scene-image"
            src="/study_room_concept.png"
            alt="白银纪元书房场景"
            draggable={false}
            onLoad={() => set_image_loaded(true)}
          />
          {!image_loaded && <div className="study-scene-loading">正在展开书房场景…</div>}
          {/* 关星采待机精灵动画：覆盖静态人物区域并保持与原场景对齐 */}
          <StudyCharacterSprite />

          {/* 仅显示提示文字、不显示范围框的物件层 */}
          <div className={`study-scene-objects${show_labels ? "" : " study-scene-objects-quiet"}`}>
            {/* 窗户：不绑定功能，仅保留提示文字 */}
            <span
              className="study-object-label-static"
              style={{ left: "14.5%", top: "58%" }}
            >
              窗户
            </span>

            {/* 吊灯：不绑定功能，仅保留提示文字 */}
            <span
              className="study-object-label-static"
              style={{ left: "57.8%", top: "23%" }}
            >
              吊灯
            </span>

            {/* 书籍（案头叠书）：新建书籍 */}
            <button
              type="button"
              className="study-hotspot study-hotspot-books"
              style={rect_style("16.0%", "48.8%", "11.0%", "15.0%")}
              aria-label="书籍：新建书籍"
              title="书籍 · 新建书籍"
              onClick={on_new_book}
            >
              <span className="study-hotspot-label">书籍 · 新建书籍</span>
            </button>

            {/* A4纸：创建小记 */}
            <button
              type="button"
              className="study-hotspot study-hotspot-paper"
              style={rect_style("36.6%", "55.8%", "16.8%", "11.2%")}
              aria-label="A4纸：新建小记"
              title="A4纸 · 新建小记"
              disabled={creating_note}
              onClick={() => void handle_create_note()}
            >
              <span className="study-hotspot-label">
                {creating_note ? "正在创建小记…" : "A4纸 · 新建小记"}
              </span>
            </button>

            {/* 人物关星采：设置 */}
            <button
              type="button"
              className="study-hotspot study-hotspot-character"
              style={rect_style("45.0%", "29.5%", "28.0%", "69.0%")}
              aria-label="关星采：进入设置"
              title="关星采 · 设置"
              onClick={on_open_settings}
            >
              <span className="study-hotspot-label">关星采 · 设置</span>
            </button>

            {/* 木门：切换经典界面 */}
            <button
              type="button"
              className="study-hotspot study-hotspot-door"
              style={rect_style("30.2%", "22.8%", "15.4%", "38.5%")}
              aria-label="木门：切换经典界面"
              title="木门 · 切换经典界面"
              onClick={on_switch_classic}
            >
              <span className="study-hotspot-label">木门 · 经典界面</span>
            </button>

            {/* 书架空白区域：进入书架界面 */}
            <button
              type="button"
              className="study-hotspot study-hotspot-bookshelf"
              style={rect_style("71.8%", "21.6%", "18.9%", "62.8%")}
              aria-label="书架：进入书架"
              title="书架 · 查看书架"
              onClick={() => on_open_bookshelf(null)}
            >
              <span className="study-hotspot-label">书架 · 查看书架</span>
            </button>
          </div>

          {/* 书架五层与真实书架一一对应，层板按钮位于背景热点之上 */}
          <div className="study-shelf-layer" aria-label="书架层板与真实书架对应">
            {SHELF_ROWS.map((row, row_index) => {
              const shelf = page_shelves[row_index];
              const book_count = shelf ? (book_counts[shelf.id] ?? 0) : 0;
              const label = shelf
                ? `${shelf.name} · ${book_count} 本`
                : "空位 · 暂无书架";
              return (
                <button
                  key={`shelf-slot-${row_index}`}
                  type="button"
                  className={`study-shelf-slot${shelf ? "" : " study-shelf-slot-empty"}`}
                  data-shelf-layer={row_index + 1}
                  data-shelf-id={shelf?.id ?? ""}
                  data-shelf-name={shelf?.name ?? ""}
                  style={{
                    top: `${row.top}%`,
                    height: `${row.height}%`,
                    left: SHELF_INNER_LEFT,
                    width: SHELF_INNER_WIDTH,
                  }}
                  title={shelf
                    ? `打开真实书架《${shelf.name}》（${book_count} 本）`
                    : "该层暂无对应书架，点击进入书架管理"}
                  aria-label={shelf ? `书架层板 ${row_index + 1}：${shelf.name}` : `书架层板 ${row_index + 1}：空位`}
                  onClick={() => on_open_bookshelf(shelf?.id ?? null)}
                >
                  <span className="study-shelf-slot-label">{label}</span>
                </button>
              );
            })}
          </div>

          {/* 书架下方左右切换按钮：每页固定一次性切换五层 */}
          <div className="study-shelf-pager" data-shelf-pager="true">
            <button
              type="button"
              className="study-shelf-pager-button"
              title="上一组书架（同时切换五层）"
              aria-label="上一组书架，同时切换五层"
              disabled={total_pages <= 1}
              onClick={() => switch_shelf_page(-1)}
            >
              ‹
            </button>
            <span className="study-shelf-pager-page">
              {shelf_page + 1} / {total_pages}
            </span>
            <button
              type="button"
              className="study-shelf-pager-button"
              title="下一组书架（同时切换五层）"
              aria-label="下一组书架，同时切换五层"
              disabled={total_pages <= 1}
              onClick={() => switch_shelf_page(1)}
            >
              ›
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
