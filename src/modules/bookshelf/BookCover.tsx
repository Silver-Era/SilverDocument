import { build_asset_url } from "../../shared/utils/asset";
import type { Book } from "../../shared/ipc/types";
import type { BookCoverSide } from "../../shared/ipc/book";
import "./BookCover.css";

interface BookCoverProps {
  book: Book;
  // 书封位置：正面 / 背面 / 侧面（书脊）
  side?: BookCoverSide;
  className?: string;
}

// 读取指定位置的自定义书封哈希
export function book_cover_hash(book: Book, side: BookCoverSide): string | null {
  if (side === "front")
    return book.cover_front || null;
  if (side === "back")
    return book.cover_back || null;
  return book.cover_spine || null;
}

// 判断书封位置对应的中文名称
export function book_cover_side_label(side: BookCoverSide): string {
  if (side === "front")
    return "正面书封";
  if (side === "back")
    return "背面书封";
  return "侧面书封";
}

// 书籍封面统一组件：自定义图片优先，缺省时使用按书籍信息生成的默认占位封面
export default function BookCover({ book, side = "front", className = "" }: BookCoverProps) {
  const hash = book_cover_hash(book, side);
  const url = hash ? build_asset_url(hash) : "";
  const label = book_cover_side_label(side);

  return (
    <span
      className={`book-cover book-cover-${side}${className ? ` ${className}` : ""}`}
      data-cover-side={side}
      data-cover-custom={url ? "true" : "false"}
      title={`${book.name} · ${label}`}
    >
      {url ? (
        <img className="book-cover-image" src={url} alt={`${book.name} ${label}`} draggable={false} />
      ) : side === "spine" ? (
        <span className="book-cover-fallback book-cover-fallback-spine">
          <span className="book-cover-spine-title">{book.name}</span>
          <span className="book-cover-spine-mark">白银纪事</span>
        </span>
      ) : side === "back" ? (
        <span className="book-cover-fallback book-cover-fallback-back">
          <span className="book-cover-back-mark">白银纪事</span>
          <span className="book-cover-back-intro">
            {book.description || "书籍介绍待补充，可在书籍首页编辑。"}
          </span>
          <span className="book-cover-back-line" aria-hidden="true" />
        </span>
      ) : (
        <span className="book-cover-fallback book-cover-fallback-front">
          <span className="book-cover-front-kicker">白银纪事 · 藏书</span>
          <span className="book-cover-title">{book.name}</span>
          <span className="book-cover-front-line" aria-hidden="true" />
          <span className="book-cover-subtitle">SILVER DOCUMENT</span>
        </span>
      )}
    </span>
  );
}
