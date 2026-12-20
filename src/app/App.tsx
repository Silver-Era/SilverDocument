import { useEffect, useState } from "react";
import { parse_app_error } from "../shared/ipc/error";
import {
  library_close,
  library_current,
  library_default_clear,
  library_default_get,
  library_default_open,
  library_default_set,
} from "../shared/ipc/library";
import { note_create } from "../shared/ipc/note";
import type { Book, DefaultLibrary, LibraryInfo } from "../shared/ipc/types";
import LibraryGate from "../modules/library/LibraryGate";
import BookshelfView from "../modules/bookshelf/BookshelfView";
import NotesView from "../modules/notes/NotesView";
import NewBookPage from "../modules/study/NewBookPage";
import StandaloneShell from "../modules/study/StandaloneShell";
import StudySceneView from "../modules/study/StudySceneView";
import SearchView from "../modules/search/SearchView";
import EditorPreferencesPanel from "../modules/settings/EditorPreferencesPanel";
import KeybindingsPanel from "../modules/settings/KeybindingsPanel";
import LibraryStatsPanel from "../modules/settings/LibraryStatsPanel";
import ShortcutWordsPanel from "../modules/settings/ShortcutWordsPanel";
import type { SearchRecord } from "../shared/ipc/types";
import "./App.css";

// 经典界面导航分区
type ClassicSection = "bookshelf" | "notes" | "search" | "settings";
// 全局导航分区（书房为独立区域，从经典侧栏进入）
type NavSection = "study" | ClassicSection;

// 跨视图跳转目标
type JumpTarget =
  | { kind: "book"; book_id: string }
  | { kind: "directory"; book_id: string; directory_id: string }
  | { kind: "document"; book_id: string; document_id: string }
  | { kind: "note"; note_id: string };

// 导航项配置
const NAV_ITEMS: { id: NavSection; label: string; hint: string }[] = [
  { id: "study", label: "书房", hint: "以书房场景为底图的多样化交互界面" },
  { id: "bookshelf", label: "书架", hint: "多书架与书籍文档入口" },
  { id: "notes", label: "小记", hint: "独立于书架的随手记录" },
  { id: "search", label: "搜索", hint: "全文检索文档与小记" },
  { id: "settings", label: "设置", hint: "文档库信息与偏好" },
];

// 导航栏图标字符
const NAV_ICONS: Record<NavSection, string> = {
  study: "房",
  bookshelf: "书",
  notes: "记",
  search: "搜",
  settings: "设",
};

// 分区标题
const SECTION_TITLES: Record<NavSection, { title: string; subtitle: string }> = {
  study: { title: "书房", subtitle: "沉浸式书房场景 · 点击物件进入对应界面" },
  bookshelf: { title: "书架", subtitle: "总入口 · 多书架与独立书库" },
  notes: { title: "小记", subtitle: "独立于书架的随手记录" },
  search: { title: "搜索", subtitle: "检索书籍、文档与小记" },
  settings: { title: "设置", subtitle: "本地文档库与应用偏好" },
};

function App() {
  // 是否仍在读取初始状态
  const [booting, setBooting] = useState(true);
  // 启动阶段提示文案
  const [boot_text, set_boot_text] = useState("正在启动白银纪事…");
  // 当前打开的文档库
  const [libraryInfo, setLibraryInfo] = useState<LibraryInfo | null>(null);
  // 启动自动打开默认文档库失败时的提示
  const [startup_notice, set_startup_notice] = useState<string | null>(null);
  // 默认文档库配置
  const [default_library, set_default_library] = useState<DefaultLibrary | null>(null);
  // 当前导航分区
  const [activeSection, setActiveSection] = useState<NavSection>("bookshelf");
  // 是否处于由书房进入的独立功能界面（无侧边栏）
  const [standalone, set_standalone] = useState(false);
  // 独立界面是否处于新建书籍页
  const [new_book_mode, set_new_book_mode] = useState(false);
  // 独立书架界面要定位的真实书架 ID
  const [standalone_shelf_id, set_standalone_shelf_id] = useState<string | null>(null);
  // 设置页操作错误
  const [settingsError, setSettingsError] = useState<string | null>(null);
  // 搜索结果跳转目标
  const [jump_target, set_jump_target] = useState<JumpTarget | null>(null);

  // 处理搜索结果点击：切换到对应视图并定位条目
  function handle_open_search_result(record: SearchRecord) {
    set_standalone(false);
    set_new_book_mode(false);
    set_standalone_shelf_id(null);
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
    async function boot() {
      try {
        let info = await library_current();
        // 当前无会话时尝试自动打开上次使用的默认文档库
        if (!info) {
          if (!cancelled)
            set_boot_text("正在打开默认文档库…");
          try {
            info = await library_default_open();
          } catch (err) {
            if (!cancelled)
              set_startup_notice(`自动打开默认文档库失败：${parse_app_error(err).message}`);
            info = null;
          }
        }
        if (!cancelled)
          setLibraryInfo(info);
      } catch {
        if (!cancelled)
          setLibraryInfo(null);
      } finally {
        if (!cancelled)
          setBooting(false);
      }
    }
    void boot();
    return () => {
      cancelled = true;
    };
  }, []);

  // 读取默认文档库配置（打开设置页或切换文档库时刷新）
  useEffect(() => {
    if (!libraryInfo || activeSection !== "settings")
      return;
    let cancelled = false;
    library_default_get()
      .then((entry) => {
        if (!cancelled)
          set_default_library(entry);
      })
      .catch(() => {
        if (!cancelled)
          set_default_library(null);
      });
    return () => {
      cancelled = true;
    };
  }, [libraryInfo?.root, activeSection]);

  // 创建或打开文档库后的回调
  function handleOpened(info: LibraryInfo) {
    setLibraryInfo(info);
    setActiveSection("bookshelf");
    set_standalone(false);
    set_new_book_mode(false);
    set_standalone_shelf_id(null);
    setSettingsError(null);
    set_startup_notice(null);
  }

  // 从经典侧栏切换分区/进入独立书房
  function handle_nav_click(section: NavSection) {
    set_standalone(false);
    set_new_book_mode(false);
    set_standalone_shelf_id(null);
    setActiveSection(section);
  }

  // 从书房打开独立功能界面（无侧边栏）
  function open_standalone_feature(
    feature: ClassicSection,
    shelf_id: string | null = null,
  ) {
    set_standalone(true);
    set_new_book_mode(false);
    set_standalone_shelf_id(shelf_id);
    setActiveSection(feature);
  }

  // 书房内进入新建书籍独立界面
  function handle_study_new_book() {
    set_standalone(true);
    set_new_book_mode(true);
    set_standalone_shelf_id(null);
    setActiveSection("bookshelf");
  }

  // 新建书籍成功后进入独立书架并打开书籍首页
  function handle_study_book_created(book: Book) {
    set_jump_target({ kind: "book", book_id: book.id });
    set_standalone(true);
    set_new_book_mode(false);
    set_standalone_shelf_id(book.shelf_id ?? null);
    setActiveSection("bookshelf");
  }

  // 书房 A4 纸：创建新小记并进入独立小记界面
  async function handle_study_create_note() {
    const created = await note_create("未命名小记");
    set_jump_target({ kind: "note", note_id: created.id });
    open_standalone_feature("notes");
  }

  // 从独立功能界面返回书房
  function handle_back_to_study() {
    set_standalone(false);
    set_new_book_mode(false);
    set_standalone_shelf_id(null);
    setActiveSection("study");
  }

  // 书房木门：切换回经典界面
  function handle_exit_study_to_classic() {
    set_standalone(false);
    set_new_book_mode(false);
    set_standalone_shelf_id(null);
    setActiveSection("bookshelf");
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

  // 将当前文档库设为默认文档库
  async function handleSetDefaultLibrary() {
    if (!libraryInfo)
      return;
    try {
      const saved = await library_default_set(libraryInfo.root);
      set_default_library(saved);
      setSettingsError(null);
    } catch (error) {
      setSettingsError(parse_app_error(error).message);
    }
  }

  // 取消默认文档库（下次启动回到入口页）
  async function handleClearDefaultLibrary() {
    if (!window.confirm("取消默认文档库后，下次启动将显示文档库入口页。确定取消？"))
      return;
    try {
      await library_default_clear();
      set_default_library(null);
      setSettingsError(null);
    } catch (error) {
      setSettingsError(parse_app_error(error).message);
    }
  }

  if (booting)
    return <div className="boot-screen">{boot_text}</div>;

  if (!libraryInfo)
    return <LibraryGate onOpened={handleOpened} notice={startup_notice} />;

  // 当前分区文案
  const copy = SECTION_TITLES[activeSection];

  // 设置页内容（经典设置与书房独立设置共用）
  const settings_content = (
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
        <div className="default-library-block">
          <h3>默认文档库</h3>
          <p className="muted-text">
            每次打开或创建文档库会自动设为默认，下次启动时自动打开；取消默认后启动将显示入口页。
          </p>
          {default_library ? (
            <>
              <p className="default-library-status">
                <span className="default-library-badge">
                  {default_library.root === libraryInfo.root ? "当前默认" : "默认"}
                </span>
                <strong>{default_library.name}</strong>
                <span className="mono">{default_library.root}</span>
              </p>
              <div className="default-library-actions">
                {default_library.root !== libraryInfo.root && (
                  <button
                    type="button"
                    className="button-secondary"
                    onClick={() => void handleSetDefaultLibrary()}
                  >
                    将当前文档库设为默认
                  </button>
                )}
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() => void handleClearDefaultLibrary()}
                >
                  取消默认文档库
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="default-library-status">当前未设置默认文档库。</p>
              <div className="default-library-actions">
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() => void handleSetDefaultLibrary()}
                >
                  将当前文档库设为默认
                </button>
              </div>
            </>
          )}
        </div>
        <button type="button" className="button-secondary" onClick={handleCloseLibrary}>
          关闭当前文档库
        </button>
      </div>
      <EditorPreferencesPanel />
      <LibraryStatsPanel />
      <KeybindingsPanel />
      <ShortcutWordsPanel />
    </section>
  );

  // 书房独立区域：全屏场景，不与经典功能共享侧边栏
  if (activeSection === "study" && !standalone) {
    return (
      <StudySceneView
        on_new_book={handle_study_new_book}
        on_create_note={handle_study_create_note}
        on_open_settings={() => open_standalone_feature("settings")}
        on_open_bookshelf={(shelf_id) => open_standalone_feature("bookshelf", shelf_id)}
        on_switch_classic={handle_exit_study_to_classic}
      />
    );
  }

  // 由书房进入的功能为独立界面：不显示侧边栏，仅能返回书房
  if (standalone) {
    if (new_book_mode) {
      return (
        <StandaloneShell
          title="新建书籍"
          subtitle="由书房进入的独立界面 · 创建后进入书籍首页"
          on_back_to_study={handle_back_to_study}
        >
          <NewBookPage
            on_created={handle_study_book_created}
            on_cancel={handle_back_to_study}
          />
        </StandaloneShell>
      );
    }
    if (activeSection === "bookshelf") {
      return (
        <StandaloneShell
          title="书架"
          subtitle="由书房进入的独立界面"
          on_back_to_study={handle_back_to_study}
        >
          <BookshelfView
            initial_shelf_id={standalone_shelf_id}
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
        </StandaloneShell>
      );
    }
    if (activeSection === "notes") {
      return (
        <StandaloneShell
          title="小记"
          subtitle="由书房进入的独立界面"
          on_back_to_study={handle_back_to_study}
        >
          <NotesView
            focus_note_id={jump_target?.kind === "note" ? jump_target.note_id : null}
            on_focus_consumed={() => set_jump_target(null)}
          />
        </StandaloneShell>
      );
    }
    if (activeSection === "search") {
      return (
        <StandaloneShell
          title="搜索"
          subtitle="由书房进入的独立界面"
          on_back_to_study={handle_back_to_study}
        >
          <SearchView on_open_result={handle_open_search_result} />
        </StandaloneShell>
      );
    }
    if (activeSection === "settings") {
      return (
        <StandaloneShell
          title="设置"
          subtitle="由书房进入的独立界面"
          on_back_to_study={handle_back_to_study}
        >
          {settings_content}
        </StandaloneShell>
      );
    }
  }

  // 经典界面：带侧边栏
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
              onClick={() => handle_nav_click(item.id)}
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
        {activeSection === "settings" && settings_content}
      </main>
    </div>
  );
}

export default App;
