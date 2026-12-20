import { useEffect, useState } from "react";
import { parse_app_error } from "../../shared/ipc/error";
import { stats_library } from "../../shared/ipc/stats";
import type { LibraryStats } from "../../shared/ipc/types";
import { format_count } from "../../shared/utils/stats";
import "./LibraryStatsPanel.css";

// 文档库统计面板：展示整库、各书架及文档/目录/字数汇总
export default function LibraryStatsPanel() {
  const [stats, set_stats] = useState<LibraryStats | null>(null);
  const [loading, set_loading] = useState(true);
  const [error, set_error] = useState<string | null>(null);

  // 加载文档库统计
  async function refresh_stats() {
    set_loading(true);
    set_error(null);
    try {
      set_stats(await stats_library());
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_loading(false);
    }
  }

  useEffect(() => {
    void refresh_stats();
  }, []);

  return (
    <div className="panel-card library-stats-panel">
      <div className="library-stats-head">
        <h2>字数统计</h2>
        <button
          type="button"
          className="button-secondary"
          onClick={() => void refresh_stats()}
          disabled={loading}
        >
          {loading ? "统计中…" : "刷新统计"}
        </button>
      </div>
      {error && <p className="error-text">统计读取失败：{error}</p>}
      {!stats ? (
        <p className="muted-text">{loading ? "正在统计文档库…" : "暂无统计数据。"}</p>
      ) : (
        <>
          <div className="library-stats-cards">
            <div className="library-stat-card">
              <span>总字数</span>
              <strong>{format_count(stats.word_count)}</strong>
            </div>
            <div className="library-stat-card">
              <span>总字符数</span>
              <strong>{format_count(stats.char_count)}</strong>
            </div>
            <div className="library-stat-card">
              <span>书籍</span>
              <strong>{format_count(stats.book_count)}</strong>
            </div>
            <div className="library-stat-card">
              <span>文档</span>
              <strong>{format_count(stats.document_count)}</strong>
            </div>
            <div className="library-stat-card">
              <span>目录</span>
              <strong>{format_count(stats.directory_count)}</strong>
            </div>
          </div>
          <h3>各书架统计</h3>
          <div className="library-shelf-stats">
            {stats.shelves.length === 0 ? (
              <p className="muted-text">暂无书架分组。</p>
            ) : (
              stats.shelves.map((shelf) => (
                <div className="library-shelf-row" key={shelf.shelf_id ?? "__unshelved__"}>
                  <strong className="library-shelf-name">{shelf.name}</strong>
                  <span>{format_count(shelf.book_count)} 本书</span>
                  <span>{format_count(shelf.document_count)} 篇文档</span>
                  <span className="library-shelf-words">{format_count(shelf.word_count)} 字</span>
                  <span className="library-shelf-chars">{format_count(shelf.char_count)} 字符</span>
                </div>
              ))
            )}
          </div>
          <p className="muted-text">
            统计口径：仅统计文档正文中的文本节点，不含空白字符；中文逐字计词，连续英文/数字记为一个词，不包含标题、目录介绍与附件名称。
          </p>
        </>
      )}
    </div>
  );
}
