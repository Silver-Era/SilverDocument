import type { Book, Bookshelf } from "../../shared/ipc/types";
import BookCover from "./BookCover";
import { SHELF_LAYOUTS, type ShelfLayout } from "./shelf_layout";
import "./ShelfHomePage.css";

interface ShelfHomePageProps {
  shelf: Bookshelf | null;
  books: Book[];
  layout: ShelfLayout;
  on_layout_change: (layout: ShelfLayout) => void;
  on_open_book: (book_id: string) => void;
}

// 书架首页：九宫格/列表式展示正面书封，侧列式展示侧面书封（书脊）
export default function ShelfHomePage({
  shelf,
  books,
  layout,
  on_layout_change,
  on_open_book,
}: ShelfHomePageProps) {
  if (!shelf) {
    return (
      <div className="shelf-home shelf-home-empty" data-shelf-home="true">
        <div className="empty-hint">
          <h3>还没有选择书架</h3>
          <p>在左侧新建或选择一个书架，即可进入书架首页浏览书籍封面。</p>
        </div>
      </div>
    );
  }

  return (
    <div className="shelf-home" data-shelf-home="true" data-shelf-layout={layout}>
      <header className="shelf-home-head">
        <div className="shelf-home-title">
          <span className="shelf-home-kicker">书架首页</span>
          <h2>{shelf.name}</h2>
          <p className="muted-text">
            共 {books.length} 本书籍 · 点击书籍封面进入书籍首页
          </p>
        </div>
        <div className="shelf-layout-switch" role="group" aria-label="书架陈列方式">
          {SHELF_LAYOUTS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`shelf-layout-button${layout === item.id ? " shelf-layout-button-active" : ""}`}
              title={item.hint}
              onClick={() => on_layout_change(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {books.length === 0 ? (
        <div className="empty-hint shelf-home-no-books">
          <h3>当前书架还没有书籍</h3>
          <p>可从左侧未上架书籍列表点击「上架」，或在左侧输入书名新建并上架。</p>
        </div>
      ) : (
        <div className={`shelf-books shelf-books-${layout}`}>
          {books.map((book) => {
            // 侧列式象证书架上的书，展示侧面书封（书脊）
            const is_spine_view = layout === "column";
            return (
              <button
                key={book.id}
                type="button"
                className={`shelf-book-card${is_spine_view ? " shelf-book-card-spine" : ""}`}
                data-cover-view={is_spine_view ? "spine" : "front"}
                title={`打开《${book.name}》`}
                onClick={() => on_open_book(book.id)}
              >
                <span className="shelf-book-cover">
                  <BookCover book={book} side={is_spine_view ? "spine" : "front"} />
                </span>
                <span className="shelf-book-info">
                  <span className="shelf-book-name">{book.name}</span>
                  {layout === "list" && (
                    <span className="shelf-book-desc">
                      {book.description || "暂未填写书籍介绍"}
                    </span>
                  )}
                  {layout === "list" && (
                    <span className="shelf-book-meta">
                      {book.cover_front ? "自定义封面" : "默认封面"}
                    </span>
                  )}
                  {is_spine_view && (
                    <span className="shelf-book-meta">
                      {book.cover_spine ? "自定义书脊" : "默认书脊"}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
