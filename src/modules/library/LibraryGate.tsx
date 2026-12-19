import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { parse_app_error } from "../../shared/ipc/error";
import { library_create, library_open, library_recent } from "../../shared/ipc/library";
import type { LibraryInfo, RecentEntry } from "../../shared/ipc/types";
import "./LibraryGate.css";

interface LibraryGateProps {
  onOpened: (info: LibraryInfo) => void;
}

// 文档库入口：新建、打开与最近列表
export default function LibraryGate({ onOpened }: LibraryGateProps) {
  // 最近打开的文档库
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  // 新建文档库名称与目录
  const [createName, setCreateName] = useState("我的文档库");
  const [createRoot, setCreateRoot] = useState("");
  // 打开已有文档库目录
  const [openRoot, setOpenRoot] = useState("");
  // 操作进行中标记
  const [busy, setBusy] = useState(false);
  // 错误提示
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // 读取最近打开的文档库
    library_recent()
      .then(setRecent)
      .catch(() => setRecent([]));
  }, []);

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
            <h3>最近打开</h3>
            {recent.length === 0 ? (
              <p className="muted-text">暂无最近打开的文档库</p>
            ) : (
              <ul className="recent-list">
                {recent.map((entry) => (
                  <li key={entry.root}>
                    <button
                      type="button"
                      className="recent-item"
                      onClick={() => handleOpen(entry.root)}
                      disabled={busy}
                    >
                      <span className="recent-name">{entry.name}</span>
                      <span className="recent-path">{entry.root}</span>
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
