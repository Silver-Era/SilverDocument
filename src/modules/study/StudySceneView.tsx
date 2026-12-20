import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { book_list } from "../../shared/ipc/book";
import { parse_app_error } from "../../shared/ipc/error";
import type { Book } from "../../shared/ipc/types";
import BookCover from "../bookshelf/BookCover";
import "./StudySceneView.css";

// 场景可跳转的导航分区
export type StudySceneSection = "bookshelf" | "notes" | "search" | "settings";

interface StudySceneViewProps {
  on_navigate: (section: StudySceneSection) => void;
  on_open_book: (book_id: string) => void;
}

// 书架层板几何（按概念图 2720×1530 实测换算为百分比）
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
const SLOTS_PER_ROW = 10;
const MAX_SHELF_BOOKS = SHELF_ROWS.length * SLOTS_PER_ROW;

// 热点矩形样式
interface HotspotRect {
  left: string;
  top: string;
  width: string;
  height: string;
}

function rect_style(rect: HotspotRect): CSSProperties {
  return rect;
}

// 书房场景界面：以概念图为底图，各物件绑定应用功能，右侧空书架摆放用户书籍
export default function StudySceneView({ on_navigate, on_open_book }: StudySceneViewProps) {
  const [books, setBooks] = useState<Book[]>([]);
  const [load_error, set_load_error] = useState<string | null>(null);
  const [show_hotspots, set_show_hotspots] = useState(true);
  const [lights_on, set_lights_on] = useState(true);
  const [image_loaded, set_image_loaded] = useState(false);

  // 读取用户创建的书籍用于摆放到书架
  useEffect(() => {
    let cancelled = false;
    book_list()
      .then((list) => {
        if (!cancelled) {
          setBooks(list);
          set_load_error(null);
        }
      })
      .catch((err) => {
        if (!cancelled)
          set_load_error(parse_app_error(err).message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 按层板切分书籍，每层最多 10 本
  const shelf_rows = useMemo(() => {
    const visible = books.slice(0, MAX_SHELF_BOOKS);
    return SHELF_ROWS.map((_, row_index) =>
      visible.slice(row_index * SLOTS_PER_ROW, (row_index + 1) * SLOTS_PER_ROW),
    );
  }, [books]);
  const visible_count = Math.min(books.length, MAX_SHELF_BOOKS);
  const overflow_count = Math.max(0, books.length - MAX_SHELF_BOOKS);

  return (
    <section className="study-scene-view" data-study-scene="true">
      <header className="study-scene-toolbar">
        <div className="study-toolbar-title">
          <span className="study-toolbar-kicker">白银纪元 · 书房</span>
          <span className="study-toolbar-desc">
            点击场景物件进入对应界面 · 右侧书架已摆放 {books.length} 本你的书籍
            {overflow_count > 0 ? `（展示前 ${MAX_SHELF_BOOKS} 本，另有 ${overflow_count} 本）` : ""}
          </span>
        </div>
        <div className="study-toolbar-actions">
          <button
            type="button"
            className="study-toolbar-button"
            onClick={() => set_show_hotspots((value) => !value)}
          >
            {show_hotspots ? "隐藏热点" : "显示热点"}
          </button>
          <button
            type="button"
            className="study-toolbar-button"
            onClick={() => on_navigate("bookshelf")}
          >
            返回经典书架
          </button>
        </div>
      </header>

      {load_error && <p className="view-error">读取书籍失败：{load_error}</p>}

      <div className="study-scene-stage">
        <div className="study-scene-frame" data-lights={lights_on ? "on" : "off"}>
          <img
            className="study-scene-image"
            src="/study_room_concept.png"
            alt="白银纪元书房场景"
            draggable={false}
            onLoad={() => set_image_loaded(true)}
          />
          {!image_loaded && <div className="study-scene-loading">正在展开书房场景…</div>}

          {/* 关灯氛围叠层 */}
          {!lights_on && <div className="study-scene-lights-off" aria-hidden="true" />}

          {/* 场景物件热点 */}
          <div className={`study-hotspots${show_hotspots ? "" : " study-hotspots-hidden"}`}>
            <button
              type="button"
              className="study-hotspot study-hotspot-window"
              style={rect_style({ left: "6.0%", top: "0.5%", width: "18.5%", height: "64%" })}
              aria-label="窗户：进入搜索界面"
              title="窗外世界 · 打开搜索"
              onClick={() => on_navigate("search")}
            >
              <span className="study-hotspot-label">窗户 · 搜索</span>
            </button>

            <button
              type="button"
              className="study-hotspot study-hotspot-door"
              style={rect_style({ left: "30.2%", top: "22.8%", width: "15.4%", height: "38.5%" })}
              aria-label="木门：进入设置界面"
              title="书房之门 · 文档库与偏好设置"
              onClick={() => on_navigate("settings")}
            >
              <span className="study-hotspot-label">木门 · 设置</span>
            </button>

            <button
              type="button"
              className={`study-hotspot study-hotspot-chandelier${lights_on ? " study-hotspot-active" : ""}`}
              style={rect_style({ left: "50.6%", top: "0%", width: "14.5%", height: "23.5%" })}
              aria-label={lights_on ? "吊灯：关闭书房灯光" : "吊灯：打开书房灯光"}
              title={lights_on ? "点击关灯" : "点击开灯"}
              onClick={() => set_lights_on((value) => !value)}
            >
              <span className="study-hotspot-label">
                吊灯 · {lights_on ? "关灯" : "开灯"}
              </span>
            </button>

            <button
              type="button"
              className="study-hotspot study-hotspot-desk"
              style={rect_style({ left: "36.8%", top: "55.2%", width: "18.8%", height: "13.8%" })}
              aria-label="书桌纸笔：进入小记界面"
              title="坐到书桌前 · 打开小记"
              onClick={() => on_navigate("notes")}
            >
              <span className="study-hotspot-label">书桌纸笔 · 小记</span>
            </button>

            <button
              type="button"
              className="study-hotspot study-hotspot-book-stack"
              style={rect_style({ left: "16.0%", top: "48.8%", width: "11.0%", height: "15.0%" })}
              aria-label="叠放的书籍：进入书架界面"
              title="案头藏书 · 打开书架"
              onClick={() => on_navigate("bookshelf")}
            >
              <span className="study-hotspot-label">叠书 · 书架</span>
            </button>

            <button
              type="button"
              className="study-hotspot study-hotspot-character"
              style={rect_style({ left: "52.6%", top: "27.5%", width: "18.2%", height: "67.5%" })}
              aria-label="书写中的小纪：进入小记界面"
              title="正在书写的小纪 · 打开小记"
              onClick={() => on_navigate("notes")}
            >
              <span className="study-hotspot-label">小纪 · 小记</span>
            </button>

            <button
              type="button"
              className="study-hotspot study-hotspot-bookshelf"
              style={rect_style({ left: "71.8%", top: "21.6%", width: "18.9%", height: "62.8%" })}
              aria-label="空书架：进入书架界面"
              title="我的书架 · 点击空白处进入书架，点击书脊打开书籍"
              onClick={() => on_navigate("bookshelf")}
            >
              <span className="study-hotspot-label">
                书架 · {books.length > 0 ? `${books.length} 本藏书` : "空书架"}
              </span>
            </button>
          </div>

          {/* 书架层板上动态摆放用户创建的书籍 */}
          <div className="study-shelf-layer" aria-label="书架上的用户书籍">
            {visible_count === 0 ? (
              <div className="study-shelf-empty-note">
                空书架 · 等待你的第一本书
              </div>
            ) : (
              shelf_rows.map((row_books, row_index) => (
                <div
                  key={`shelf-row-${row_index}`}
                  className="study-shelf-row"
                  data-shelf-row={row_index + 1}
                  style={{
                    top: `${SHELF_ROWS[row_index].top}%`,
                    height: `${SHELF_ROWS[row_index].height}%`,
                    left: SHELF_INNER_LEFT,
                    width: SHELF_INNER_WIDTH,
                  }}
                >
                  {row_books.map((book, book_index) => {
                    const global_index = row_index * SLOTS_PER_ROW + book_index;
                    // 让书脊高度略有变化，贴近真实书架
                    const height_percent = 84 + ((global_index * 7) % 10);
                    return (
                      <button
                        key={book.id}
                        type="button"
                        className="study-shelf-book"
                        data-scene-book-id={book.id}
                        title={`打开《${book.name}》`}
                        aria-label={`打开书籍《${book.name}》`}
                        style={{ height: `${height_percent}%`, aspectRatio: "1 / 5" }}
                        onClick={() => on_open_book(book.id)}
                      >
                        <BookCover book={book} side="spine" />
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

