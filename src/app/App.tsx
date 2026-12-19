import { useEffect, useState } from "react";
import { parse_app_error } from "../shared/ipc/error";
import { library_close, library_current } from "../shared/ipc/library";
import type { LibraryInfo } from "../shared/ipc/types";
import LibraryGate from "../modules/library/LibraryGate";
import BookshelfView from "../modules/bookshelf/BookshelfView";
import NotesView from "../modules/notes/NotesView";
import SearchView from "../modules/search/SearchView";
import ShortcutWordsPanel from "../modules/settings/ShortcutWordsPanel";
import type { SearchRecord } from "../shared/ipc/types";
import "./App.css";

// 全局导航分区
type NavSection = "bookshelf" | "notes" | "search" | "settings";

// 跨视图跳转目标
type JumpTarget =
  | { kind: "book"; book_id: string }
  | { kind: "directory"; book_id: string; directory_id: string }
  | { kind: "document"; book_id: string; document_id: string }
  | { kind: "note"; note_id: string };

// 导航项配置
const NAV_ITEMS: { id: NavSection; label: string; hint: string }[] = [
  { id: "bookshelf", label: "书架", hint: "多书架与书籍文档入口" },
  { id: "notes", label: "小记", hint: "独立于书架的随手记录" },
  { id: "search", label: "搜索", hint: "全文检索文档与小记" },
  { id: "settings", label: "设置", hint: "文档库信息与偏好" },
];

// 导航栏图标字符
const NAV_ICONS: Record<NavSection, string> = {
  bookshelf: "书",
  notes: "记",
  search: "搜",
  settings: "设",
};

// 编辑器常用快捷键说明
const EDITOR_SHORTCUTS: { keys: string; action: string }[] = [
  { keys: "Ctrl + B", action: "加粗" },
  { keys: "Ctrl + I", action: "斜体" },
  { keys: "Ctrl + U", action: "下划线" },
  { keys: "Ctrl + Shift + S", action: "删除线" },
  { keys: "Ctrl + Shift + H", action: "文本高亮" },
  { keys: "Ctrl + E", action: "行内代码" },
  { keys: "Ctrl + Alt + 1 / 2 / 3", action: "一级 / 二级 / 三级标题" },
  { keys: "Ctrl + Shift + 7 / 8", action: "有序 / 无序列表" },
  { keys: "Ctrl + Shift + B", action: "引用" },
  { keys: "Ctrl + Alt + C", action: "代码块" },
  { keys: "Ctrl + Z / Ctrl + Shift + Z", action: "撤销 / 重做" },
  { keys: "Ctrl + S", action: "立即保存当前文档或小记" },
];

// 分区标题
const SECTION_TITLES: Record<NavSection, { title: string; subtitle: string }> = {
  bookshelf: { title: "书架", subtitle: "总入口 · 多书架与独立书库" },
  notes: { title: "小记", subtitle: "独立于书架的随手记录" },
  search: { title: "搜索", subtitle: "检索书籍、文档与小记" },
  settings: { title: "设置", subtitle: "本地文档库与应用偏好" },
};

function App() {
  // 是否仍在读取初始状态
  const [booting, setBooting] = useState(true);
  // 当前打开的文档库
  const [libraryInfo, setLibraryInfo] = useState<LibraryInfo | null>(null);
  // 当前导航分区
  const [activeSection, setActiveSection] = useState<NavSection>("bookshelf");
  // 设置页操作错误
  const [settingsError, setSettingsError] = useState<string | null>(null);
  // 搜索结果跳转目标
  const [jump_target, set_jump_target] = useState<JumpTarget | null>(null);

  // 处理搜索结果点击：切换到对应视图并定位条目
  function handle_open_search_result(record: SearchRecord) {
    if (record.kind === "book") {
      set_jump_target({ kind: "book", book_id: record.id });
      setActiveSection("bookshelf");
    } else if (record.kind === "directory" && record.book_id) {
      set_jump_target({ kind: "directory", book_id: record.book_id, directory_id: record.id });
      setActiveSection("bookshelf");
    } else if (record.kind === "document" && record.book_id) {
      set_jump_target({ kind: "document", book_id: record.book_id, document_id: record.id });
      setActiveSection("bookshelf");
    } else if (record.kind === "note") {
      set_jump_target({ kind: "note", note_id: record.id });
      setActiveSection("notes");
    }
  }

  useEffect(() => {
    // 标记组件是否仍挂载
    let cancelled = false;
    library_current()
      .then((info) => {
        if (!cancelled)
          setLibraryInfo(info);
      })
      .catch(() => {
        if (!cancelled)
          setLibraryInfo(null);
      })
      .finally(() => {
        if (!cancelled)
          setBooting(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 创建或打开文档库后的回调
  function handleOpened(info: LibraryInfo) {
    setLibraryInfo(info);
    setActiveSection("bookshelf");
    setSettingsError(null);
  }

  // 关闭当前文档库回到入口页
  async function handleCloseLibrary() {
    try {
      await library_close();
      setLibraryInfo(null);
      setSettingsError(null);
    } catch (error) {
      setSettingsError(parse_app_error(error).message);
    }
  }

  if (booting)
    return <div className="boot-screen">正在启动白银纪事…</div>;

  if (!libraryInfo)
    return <LibraryGate onOpened={handleOpened} />;

  // 当前分区文案
  const copy = SECTION_TITLES[activeSection];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand" title={`白银纪事 · ${libraryInfo.library.name}`}>
          <span className="brand-mark">白</span>
        </div>

        <nav className="nav" aria-label="主导航">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              title={item.hint}
              className={item.id === activeSection ? "nav-item nav-item-active" : "nav-item"}
              onClick={() => setActiveSection(item.id)}
            >
              <span className="nav-icon" aria-hidden="true">{NAV_ICONS[item.id]}</span>
              <span className="nav-label">{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="core-status" data-status="connected" title="本地文档库已打开">
          <span className="status-dot" aria-hidden="true" />
        </div>
      </aside>

      <main className="workspace">
        <header className="workspace-header">
          <div>
            <h1>{copy.title}</h1>
            <p>{copy.subtitle}</p>
          </div>
        </header>

        {activeSection === "bookshelf" && (
          <BookshelfView
            focus={
              jump_target && jump_target.kind !== "note"
                ? {
                    book_id: jump_target.book_id,
                    directory_id:
                      jump_target.kind === "directory" ? jump_target.directory_id : undefined,
                    document_id:
                      jump_target.kind === "document" ? jump_target.document_id : undefined,
                  }
                : null
            }
            on_focus_consumed={() => set_jump_target(null)}
          />
        )}
        {activeSection === "notes" && (
          <NotesView
            focus_note_id={jump_target?.kind === "note" ? jump_target.note_id : null}
            on_focus_consumed={() => set_jump_target(null)}
          />
        )}
        {activeSection === "search" && <SearchView on_open_result={handle_open_search_result} />}
        {activeSection === "settings" && (
          <section className="settings-panel">
            <div className="panel-card">
              <h2>当前文档库</h2>
              <dl className="info-list">
                <dt>名称</dt>
                <dd>{libraryInfo.library.name}</dd>
                <dt>本地路径</dt>
                <dd className="mono">{libraryInfo.root}</dd>
                <dt>文档库 ID</dt>
                <dd className="mono">{libraryInfo.library.id}</dd>
                <dt>数据结构版本</dt>
                <dd>{libraryInfo.library.schema_version}</dd>
              </dl>
              {settingsError && <p className="error-text">{settingsError}</p>}
              <button type="button" className="button-secondary" onClick={handleCloseLibrary}>
                关闭当前文档库
              </button>
            </div>
            <div className="panel-card">
              <h2>编辑快捷键</h2>
              <dl className="shortcut-list">
                {EDITOR_SHORTCUTS.map((item) => (
                  <div className="shortcut-row" key={item.keys}>
                    <dt>{item.keys}</dt>
                    <dd>{item.action}</dd>
                  </div>
                ))}
              </dl>
              <p className="muted-text">
                编辑器支持工具栏操作与上述快捷键；工具栏可折叠并记住折叠偏好。
              </p>
            </div>
            <ShortcutWordsPanel />
          </section>
        )}
      </main>
    </div>
  );
}

export default App;
