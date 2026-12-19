import { useEffect, useState } from "react";
import { system_ping, type PingResponse } from "../shared/ipc/system";
import "./App.css";

// 全局导航分区
type NavSection = "bookshelf" | "notes" | "settings";

// 桌面核心连通状态
type CoreState =
  | { status: "checking" }
  | { status: "connected"; info: PingResponse }
  | { status: "disconnected" };

// 导航项配置
const NAV_ITEMS: { id: NavSection; label: string; hint: string }[] = [
  { id: "bookshelf", label: "书架", hint: "书籍归集与阅读入口" },
  { id: "notes", label: "小记", hint: "独立于书架的随手记录" },
  { id: "settings", label: "设置", hint: "文档库与编辑器偏好" },
];

// 分区标题与说明
const SECTION_COPY: Record<NavSection, { title: string; subtitle: string; emptyTitle: string; emptyText: string }> = {
  bookshelf: {
    title: "书架",
    subtitle: "总入口 · 书籍归集于此",
    emptyTitle: "书架尚未就绪",
    emptyText: "文档库创建、书籍无限嵌套层级与文档编辑将在后续迭代中依次开放。",
  },
  notes: {
    title: "小记",
    subtitle: "独立于书架的随手记录",
    emptyTitle: "还没有小记",
    emptyText: "小记列表与富文本编辑将在后续迭代中开放。",
  },
  settings: {
    title: "设置",
    subtitle: "本地文档库与应用偏好",
    emptyTitle: "设置项尚未开放",
    emptyText: "文档库路径、编辑器偏好与快捷键设置将在后续迭代中开放。",
  },
};

function App() {
  // 当前导航分区
  const [activeSection, setActiveSection] = useState<NavSection>("bookshelf");
  // 桌面核心连通状态
  const [coreState, setCoreState] = useState<CoreState>({ status: "checking" });

  useEffect(() => {
    // 标记组件是否仍挂载，避免异步回调写入已卸载组件
    let cancelled = false;

    // 探测 Rust 桌面核心连通性
    system_ping()
      .then((info) => {
        if (!cancelled)
          setCoreState({ status: "connected", info });
      })
      .catch(() => {
        if (!cancelled)
          setCoreState({ status: "disconnected" });
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // 当前分区文案
  const copy = SECTION_COPY[activeSection];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">白</span>
          <div>
            <div className="brand-title">白银纪事</div>
            <div className="brand-subtitle">本地富文本文档</div>
          </div>
        </div>

        <nav className="nav" aria-label="主导航">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={item.id === activeSection ? "nav-item nav-item-active" : "nav-item"}
              onClick={() => setActiveSection(item.id)}
            >
              <span className="nav-label">{item.label}</span>
              <span className="nav-hint">{item.hint}</span>
            </button>
          ))}
        </nav>

        <div className="core-status" data-status={coreState.status}>
          <span className="status-dot" aria-hidden="true" />
          {coreState.status === "checking" && <span>正在连接桌面核心…</span>}
          {coreState.status === "connected" && (
            <span>
              {coreState.info.appName} · v{coreState.info.version}
            </span>
          )}
          {coreState.status === "disconnected" && <span>桌面核心未连接</span>}
        </div>
      </aside>

      <main className="workspace">
        <header className="workspace-header">
          <div>
            <h1>{copy.title}</h1>
            <p>{copy.subtitle}</p>
          </div>
        </header>

        <section className="empty-state">
          <div className="empty-card">
            <h2>{copy.emptyTitle}</h2>
            <p>{copy.emptyText}</p>
          </div>
        </section>
      </main>
    </div>
  );
}

export default App;
