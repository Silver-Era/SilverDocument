import { useState } from "react";
import type { DefaultLibrary, LibraryInfo } from "../../shared/ipc/types";
import EditorPreferencesPanel from "./EditorPreferencesPanel";
import KeybindingsPanel from "./KeybindingsPanel";
import LibraryStatsPanel from "./LibraryStatsPanel";
import ShortcutWordsPanel from "./ShortcutWordsPanel";
import StartupInterfacePanel from "./StartupInterfacePanel";
import "./SettingsView.css";

// 设置页面标识
type SettingsPageId = "library" | "interface" | "keybindings" | "shortcuts";

// 设置页面清单
const SETTINGS_PAGES: { id: SettingsPageId; label: string; hint: string }[] = [
  { id: "library", label: "文档库", hint: "当前文档库、默认文档库与统计" },
  { id: "interface", label: "界面", hint: "进入界面与编辑显示行数" },
  { id: "keybindings", label: "快捷键", hint: "编辑器快捷键键位设置" },
  { id: "shortcuts", label: "快捷词", hint: "快捷词列表管理" },
];

interface SettingsViewProps {
  library_info: LibraryInfo;
  default_library: DefaultLibrary | null;
  settings_error: string | null;
  on_set_default: () => void | Promise<void>;
  on_clear_default: () => void | Promise<void>;
  on_close_library: () => void;
}

// 设置页：按类别分页展示，避免单页过长滚动
export default function SettingsView({
  library_info,
  default_library,
  settings_error,
  on_set_default,
  on_clear_default,
  on_close_library,
}: SettingsViewProps) {
  const [active_page, set_active_page] = useState<SettingsPageId>("library");

  return (
    <section className="settings-panel settings-view" data-settings-view="true">
      <div className="settings-page-tabs" role="tablist" aria-label="设置分类">
        {SETTINGS_PAGES.map((page) => (
          <button
            key={page.id}
            type="button"
            role="tab"
            aria-selected={active_page === page.id}
            className={`settings-page-tab${active_page === page.id ? " settings-page-tab-active" : ""}`}
            data-settings-tab={page.id}
            title={page.hint}
            onClick={() => set_active_page(page.id)}
          >
            {page.label}
          </button>
        ))}
      </div>

      <div
        className="settings-page-body"
        role="tabpanel"
        data-settings-page={active_page}
        aria-label={SETTINGS_PAGES.find((page) => page.id === active_page)?.label}
      >
        {active_page === "library" && (
          <>
            <div className="panel-card">
              <h2>当前文档库</h2>
              <dl className="info-list">
                <dt>名称</dt>
                <dd>{library_info.library.name}</dd>
                <dt>本地路径</dt>
                <dd className="mono">{library_info.root}</dd>
                <dt>文档库 ID</dt>
                <dd className="mono">{library_info.library.id}</dd>
                <dt>数据结构版本</dt>
                <dd>{library_info.library.schema_version}</dd>
              </dl>
              {settings_error && <p className="error-text">{settings_error}</p>}
              <div className="default-library-block">
                <h3>默认文档库</h3>
                <p className="muted-text">
                  每次打开或创建文档库会自动设为默认，下次启动时自动打开；取消默认后启动将显示入口页。
                </p>
                {default_library ? (
                  <>
                    <p className="default-library-status">
                      <span className="default-library-badge">
                        {default_library.root === library_info.root ? "当前默认" : "默认"}
                      </span>
                      <strong>{default_library.name}</strong>
                      <span className="mono">{default_library.root}</span>
                    </p>
                    <div className="default-library-actions">
                      {default_library.root !== library_info.root && (
                        <button
                          type="button"
                          className="button-secondary"
                          onClick={() => void on_set_default()}
                        >
                          将当前文档库设为默认
                        </button>
                      )}
                      <button
                        type="button"
                        className="button-secondary"
                        onClick={() => void on_clear_default()}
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
                        onClick={() => void on_set_default()}
                      >
                        将当前文档库设为默认
                      </button>
                    </div>
                  </>
                )}
              </div>
              <button type="button" className="button-secondary" onClick={on_close_library}>
                关闭当前文档库
              </button>
            </div>
            <LibraryStatsPanel />
          </>
        )}

        {active_page === "interface" && (
          <>
            <StartupInterfacePanel />
            <EditorPreferencesPanel />
          </>
        )}

        {active_page === "keybindings" && <KeybindingsPanel />}

        {active_page === "shortcuts" && <ShortcutWordsPanel />}
      </div>
    </section>
  );
}
