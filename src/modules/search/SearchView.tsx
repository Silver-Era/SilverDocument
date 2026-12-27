import { useState } from "react";
import { parse_app_error } from "../../shared/ipc/error";
import { search_query } from "../../shared/ipc/search";
import type { SearchRecord } from "../../shared/ipc/types";
import { format_time } from "../../shared/utils/format";
import "./SearchView.css";

// 文档类型中文标签
const KIND_LABELS: Record<string, string> = {
  book: "书籍",
  directory: "目录",
  document: "文档",
  note: "小记",
};

interface SearchViewProps {
  on_open_result?: (record: SearchRecord) => void;
}

// 检索视图：按关键词搜索书籍、文档与小记
export default function SearchView({ on_open_result }: SearchViewProps) {
  // 搜索关键词
  const [keyword, set_keyword] = useState("");
  // 搜索范围
  const [scope, set_scope] = useState<
    "all" | "books" | "directories" | "documents" | "notes" | "bookmarks"
  >("all");
  // 检索结果
  const [results, set_results] = useState<SearchRecord[]>([]);
  // 是否已经执行过检索
  const [searched, set_searched] = useState(false);
  // 检索中标记
  const [loading, set_loading] = useState(false);
  // 错误提示
  const [error, set_error] = useState<string | null>(null);

  // 执行检索
  async function handle_search() {
    const trimmed = keyword.trim();
    if (!trimmed) {
      set_results([]);
      set_searched(false);
      return;
    }
    set_loading(true);
    set_error(null);
    try {
      const records = await search_query(trimmed, scope === "all" ? null : scope);
      set_results(records);
      set_searched(true);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_loading(false);
    }
  }

  return (
    <section className="search-view">
      <div className="search-bar">
        <input
          type="text"
          value={keyword}
          onChange={(event) => set_keyword(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter")
              void handle_search();
          }}
          placeholder={
            scope === "bookmarks"
              ? "输入书签名称或标签关键词检索挂载文档"
              : "输入关键词检索书籍、文档与小记"
          }
          disabled={loading}
        />
        <select
          value={scope}
          onChange={(event) =>
            set_scope(
              event.target.value as
                | "all"
                | "books"
                | "directories"
                | "documents"
                | "notes"
                | "bookmarks",
            )
          }
          disabled={loading}
        >
          <option value="all">全部范围</option>
          <option value="books">仅书籍</option>
          <option value="directories">仅目录</option>
          <option value="documents">仅文档</option>
          <option value="notes">仅小记</option>
          <option value="bookmarks">按书签</option>
        </select>
        <button
          type="button"
          className="button-primary"
          onClick={handle_search}
          disabled={loading || !keyword.trim()}
        >
          {loading ? "检索中…" : "搜索"}
        </button>
      </div>

      {error && <p className="view-error">{error}</p>}

      <div className="search-results-panel">
        {!searched ? (
          <div className="empty-hint">
            <h3>全文检索与书签检索</h3>
            <p>
              可检索书籍名称与简介、文档标题与正文、小记标题与正文；选择「按书签」可按书签名称或标签检索挂载文档。
            </p>
          </div>
        ) : results.length === 0 ? (
          <div className="empty-hint">
            <h3>没有找到相关内容</h3>
            <p>尝试更换关键词或放宽搜索范围。</p>
          </div>
        ) : (
          <ul className="search-results">
            {results.map((record) => (
              <li key={`${record.kind}-${record.id}`} className="search-result">
                <button
                  type="button"
                  className="search-result-button"
                  onClick={() => on_open_result?.(record)}
                  disabled={!on_open_result}
                  title="打开该结果"
                >
                  <span className="search-result-head">
                    <span className={`kind-badge kind-${record.kind}`}>
                      {KIND_LABELS[record.kind] ?? record.kind}
                    </span>
                    <span className="search-result-title">
                      {record.title || (record.kind === "document" ? "未命名文档" : "未命名")}
                    </span>
                    <span className="search-result-time">{format_time(record.updated_at)}</span>
                  </span>
                  {record.snippet && <span className="search-result-snippet">{record.snippet}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
