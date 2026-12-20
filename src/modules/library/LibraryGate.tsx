import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { parse_app_error } from "../../shared/ipc/error";
import {
  library_create,
  library_default_clear,
  library_default_get,
  library_default_set,
  library_open,
  library_recent,
  library_recent_remove,
} from "../../shared/ipc/library";
import type { DefaultLibrary, LibraryInfo, RecentEntry } from "../../shared/ipc/types";
import "./LibraryGate.css";

interface LibraryGateProps {
  onOpened: (info: LibraryInfo) => void;
  // 启动自动打开默认文档库失败时的提示
  notice?: string | null;
}

// 文档库入口：新建、打开与最近列表
export default function LibraryGate({ onOpened, notice }: LibraryGateProps) {
  // 最近打开的文档库
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  // 当前默认文档库配置
  const [default_library, set_default_library] = useState<DefaultLibrary | null>(null);
  // 最近列表中已勾选待批量删除的根目录
  const [selected_roots, set_selected_roots] = useState<Set<string>>(new Set());
  // 新建文档库名称与目录
  const [createName, setCreateName] = useState("我的文档库");
  const [createRoot, setCreateRoot] = useState("");
  // 打开已有文档库目录
  const [openRoot, setOpenRoot] = useState("");
  // 操作进行中标记
  const [busy, setBusy] = useState(false);
  // 错误提示
  const [error, setError] = useState<string | null>(notice ?? null);

  useEffect(() => {
    if (notice)
      setError(notice);
  }, [notice]);

  useEffect(() => {
    // 读取最近打开的文档库与默认文档库配置
    library_recent()
      .then(setRecent)
      .catch(() => setRecent([]));
    library_default_get()
      .then(set_default_library)
      .catch(() => set_default_library(null));
  }, []);

  // 重新读取默认文档库配置
  async function refresh_default_library() {
    try {
      set_default_library(await library_default_get());
    } catch {
      set_default_library(null);
    }
  }

  // 将最近记录设为默认文档库
  async function handle_set_default(root: string) {
    setBusy(true);
    setError(null);
    try {
      const saved = await library_default_set(root);
      set_default_library(saved);
    } catch (err) {
      setError(parse_app_error(err).message);
    } finally {
      setBusy(false);
    }
  }

  // 取消默认文档库
  async function handle_clear_default() {
    setBusy(true);
    setError(null);
    try {
      await library_default_clear();
      set_default_library(null);
    } catch (err) {
      setError(parse_app_error(err).message);
    } finally {
      setBusy(false);
    }
  }

  // 选择本地目录
  async function chooseDirectory(setter: (value: string) => void) {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "选择文档库目录",
      });
      if (typeof selected === "string")
        setter(selected);
    } catch (err) {
      setError(parse_app_error(err).message);
    }
  }

  // 新建文档库
  async function handleCreate() {
    setBusy(true);
    setError(null);
    try {
      const info = await library_create(createRoot, createName);
      onOpened(info);
    } catch (err) {
      setError(parse_app_error(err).message);
    } finally {
      setBusy(false);
    }
  }

  // 打开已有文档库
  async function handleOpen(root: string) {
    setBusy(true);
    setError(null);
    try {
      const info = await library_open(root);
      onOpened(info);
    } catch (err) {
      setError(parse_app_error(err).message);
    } finally {
      setBusy(false);
    }
  }

  // 切换单条最近记录的勾选状态
  function toggle_selected_root(root: string) {
    set_selected_roots((previous) => {
      const next = new Set(previous);
      if (next.has(root))
        next.delete(root);
      else
        next.add(root);
      return next;
    });
  }

  // 切换全选/取消全选
  function toggle_select_all() {
    set_selected_roots((previous) => {
      const all_selected = recent.length > 0 && recent.every((entry) => previous.has(entry.root));
      return all_selected ? new Set() : new Set(recent.map((entry) => entry.root));
    });
  }

  // 删除最近记录（单条或批量，仅移除记录不删除本地文件）
  async function handle_remove_recent(roots: string[], confirm_text?: string) {
    if (roots.length === 0)
      return;
    if (confirm_text && !window.confirm(confirm_text))
      return;
    setBusy(true);
    setError(null);
    try {
      const updated = await library_recent_remove(roots);
      setRecent(updated);
      set_selected_roots((previous) => {
        const next = new Set(previous);
        roots.forEach((root) => next.delete(root));
        return next;
      });
      // 最近记录移除可能联动清除默认文档库，重新读取默认配置
      await refresh_default_library();
    } catch (err) {
      setError(parse_app_error(err).message);
    } finally {
      setBusy(false);
    }
  }

  // 最近列表全选状态
  const all_recent_selected =
    recent.length > 0 && recent.every((entry) => selected_roots.has(entry.root));

  return (
    <div className="gate-screen">
      <div className="gate-brand">
        <span className="gate-mark">白</span>
        <h1>白银纪事</h1>
        <p>纯本地富文本文档应用</p>
        <ul className="gate-highlights">
          <li>所有数据保存在本地文档库目录，不依赖服务器</li>
          <li>书架支持无限嵌套的书籍层级</li>
          <li>小记独立于书架，随手记录灵感</li>
          <li>附件拷贝入库并按内容哈希自动去重</li>
        </ul>
      </div>

      <div className="gate-panels">
        <section className="gate-card">
          <h2>新建文档库</h2>
          <label className="field">
            <span>文档库名称</span>
            <input
              type="text"
              value={createName}
              onChange={(event) => setCreateName(event.target.value)}
              placeholder="例如：我的文档库"
              disabled={busy}
            />
          </label>
          <label className="field">
            <span>本地目录</span>
            <div className="field-row">
              <input
                type="text"
                value={createRoot}
                onChange={(event) => setCreateRoot(event.target.value)}
                placeholder="选择或输入一个本地目录"
                disabled={busy}
              />
              <button
                type="button"
                className="button-secondary"
                onClick={() => chooseDirectory(setCreateRoot)}
                disabled={busy}
              >
                选择目录
              </button>
            </div>
          </label>
          <button
            type="button"
            className="button-primary"
            onClick={handleCreate}
            disabled={busy || !createRoot.trim() || !createName.trim()}
          >
            创建并打开
          </button>
        </section>

        <section className="gate-card">
          <h2>打开已有文档库</h2>
          <label className="field">
            <span>文档库目录</span>
            <div className="field-row">
              <input
                type="text"
                value={openRoot}
                onChange={(event) => setOpenRoot(event.target.value)}
                placeholder="选择或输入已有文档库目录"
                disabled={busy}
              />
              <button
                type="button"
                className="button-secondary"
                onClick={() => chooseDirectory(setOpenRoot)}
                disabled={busy}
              >
                选择目录
              </button>
            </div>
          </label>
          <button
            type="button"
            className="button-secondary"
            onClick={() => handleOpen(openRoot)}
            disabled={busy || !openRoot.trim()}
          >
            打开文档库
          </button>

          <div className="recent-block">
            <div className="recent-heading">
              <h3>最近打开</h3>
              {recent.length > 0 && (
                <div className="recent-actions">
                  {default_library && (
                    <button
                      type="button"
                      className="text-button"
                      title="取消默认文档库后，下次启动将显示入口页"
                      onClick={() => void handle_clear_default()}
                      disabled={busy}
                    >
                      取消默认
                    </button>
                  )}
                  <button
                    type="button"
                    className="text-button"
                    onClick={toggle_select_all}
                    disabled={busy}
                  >
                    {all_recent_selected ? "取消全选" : "全选"}
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() =>
                      void handle_remove_recent(
                        [...selected_roots],
                        `确定从最近列表中移除选中的 ${selected_roots.size} 条记录？`,
                      )
                    }
                    disabled={busy || selected_roots.size === 0}
                  >
                    删除选中{selected_roots.size > 0 ? ` (${selected_roots.size})` : ""}
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() =>
                      void handle_remove_recent(
                        recent.map((entry) => entry.root),
                        "确定清空最近打开列表？仅移除记录，不删除本地文档库文件。",
                      )
                    }
                    disabled={busy}
                  >
                    清空
                  </button>
                </div>
              )}
            </div>
            {recent.length === 0 ? (
              <p className="muted-text">暂无最近打开的文档库</p>
            ) : (
              <ul className="recent-list">
                {recent.map((entry) => (
                  <li key={entry.root} className="recent-row">
                    <input
                      type="checkbox"
                      className="recent-checkbox"
                      checked={selected_roots.has(entry.root)}
                      onChange={() => toggle_selected_root(entry.root)}
                      disabled={busy}
                      aria-label={`选择 ${entry.name}`}
                    />
                    <button
                      type="button"
                      className="recent-item"
                      onClick={() => handleOpen(entry.root)}
                      disabled={busy}
                    >
                      <span className="recent-name-line">
                        <span className="recent-name">{entry.name}</span>
                        {default_library?.root === entry.root && (
                          <span className="recent-default-badge" title="默认文档库，下次启动将自动打开">
                            默认
                          </span>
                        )}
                      </span>
                      <span className="recent-path">{entry.root}</span>
                    </button>
                    {default_library?.root !== entry.root && (
                      <button
                        type="button"
                        className="recent-set-default"
                        title="设为默认文档库，下次启动自动打开"
                        onClick={() => void handle_set_default(entry.root)}
                        disabled={busy}
                      >
                        设为默认
                      </button>
                    )}
                    <button
                      type="button"
                      className="recent-remove"
                      title="从最近列表移除该记录"
                      onClick={() => void handle_remove_recent([entry.root])}
                      disabled={busy}
                    >
                      删除
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {error && <p className="gate-error">{error}</p>}
      </div>
    </div>
  );
}
