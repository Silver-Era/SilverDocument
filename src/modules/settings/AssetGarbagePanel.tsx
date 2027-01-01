import { useEffect, useState } from "react";
import {
  asset_gc_run,
  asset_trash_clear,
  asset_trash_list,
  asset_trash_restore,
} from "../../shared/ipc/asset";
import { parse_app_error } from "../../shared/ipc/error";
import type { AssetGcReport, AssetTrashEntry } from "../../shared/ipc/types";
import { format_size } from "../../shared/utils/format";
import "./AssetGarbagePanel.css";

// 附件垃圾回收与隔离区管理面板
export default function AssetGarbagePanel() {
  const [trash, set_trash] = useState<AssetTrashEntry[]>([]);
  const [report, set_report] = useState<AssetGcReport | null>(null);
  const [loading, set_loading] = useState(false);
  const [busy, set_busy] = useState(false);
  const [error, set_error] = useState<string | null>(null);
  const [hint, set_hint] = useState<string | null>(null);

  // 加载隔离区列表
  async function refresh_trash() {
    set_loading(true);
    set_error(null);
    try {
      const list = await asset_trash_list();
      set_trash(Array.isArray(list) ? list : []);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_loading(false);
    }
  }

  useEffect(() => {
    void refresh_trash();
  }, []);

  // 立即执行垃圾回收（未引用附件移入隔离区）
  async function handle_gc() {
    if (busy)
      return;
    set_busy(true);
    set_error(null);
    set_hint(null);
    try {
      const result = await asset_gc_run();
      set_report(result);
      set_hint(
        result.moved_count > 0
          ? `已移入隔离区 ${result.moved_count} 个未引用附件（${format_size(result.moved_bytes)}），保留引用附件 ${result.kept_count} 个`
          : `未发现未引用附件，当前引用附件 ${result.kept_count} 个`,
      );
      await refresh_trash();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 恢复单个隔离附件
  async function handle_restore(entry: AssetTrashEntry) {
    if (busy)
      return;
    set_busy(true);
    set_error(null);
    set_hint(null);
    try {
      const restored = await asset_trash_restore(entry.batch_id, entry.hash);
      set_hint(`已恢复附件「${restored.original_name}」`);
      await refresh_trash();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 恢复隔离区全部附件
  async function handle_restore_all() {
    if (busy || trash.length === 0)
      return;
    set_busy(true);
    set_error(null);
    set_hint(null);
    try {
      let restored_count = 0;
      for (const entry of trash) {
        try {
          await asset_trash_restore(entry.batch_id, entry.hash);
          restored_count += 1;
        } catch {
          // 单项恢复失败不影响其余项
        }
      }
      set_hint(`已尝试恢复隔离区附件：成功 ${restored_count} / ${trash.length} 个`);
      await refresh_trash();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 永久清空隔离区
  async function handle_clear_trash() {
    if (busy || trash.length === 0)
      return;
    if (!window.confirm(`确定永久清空隔离区中的 ${trash.length} 个附件？此操作不可恢复。`))
      return;
    set_busy(true);
    set_error(null);
    set_hint(null);
    try {
      const count = await asset_trash_clear();
      set_hint(`已清空隔离区，共永久删除 ${count} 个附件`);
      await refresh_trash();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  return (
    <div className="panel-card asset-gc-panel" data-asset-gc-panel="true">
      <h2>附件垃圾回收</h2>
      <p className="muted-text">
        未被任何文档、小记、图集、书封或文件链引用的附件会移入可恢复隔离区，打开文档库时自动执行；也可随时手动清理。
      </p>
      <div className="asset-gc-actions">
        <button
          type="button"
          className="button-secondary"
          onClick={() => void handle_gc()}
          disabled={busy}
          data-asset-gc-run="true"
        >
          {busy ? "处理中…" : "立即清理未引用附件"}
        </button>
        <button
          type="button"
          className="button-secondary"
          onClick={() => void refresh_trash()}
          disabled={busy || loading}
        >
          {loading ? "加载中…" : "刷新隔离区"}
        </button>
      </div>
      {report && (
        <p className="asset-gc-report" data-asset-gc-report="true">
          上次清理：移入隔离区 {report.moved_count} 个{report.batch_id ? `（批次 ${report.batch_id}）` : ""}，
          保留引用 {report.kept_count} 个
        </p>
      )}
      {hint && <p className="asset-gc-hint">{hint}</p>}
      {error && <p className="error-text">{error}</p>}
      <div className="asset-trash-section">
        <div className="asset-trash-head">
          <strong>隔离区（{trash.length}）</strong>
          <span className="asset-trash-actions">
            <button
              type="button"
              className="text-button"
              onClick={() => void handle_restore_all()}
              disabled={busy || trash.length === 0}
            >
              全部恢复
            </button>
            <button
              type="button"
              className="text-button asset-trash-clear"
              onClick={() => void handle_clear_trash()}
              disabled={busy || trash.length === 0}
            >
              清空隔离区
            </button>
          </span>
        </div>
        {trash.length === 0 ? (
          <p className="muted-text">隔离区为空。</p>
        ) : (
          <ul className="asset-trash-list">
            {trash.map((entry) => (
              <li key={`${entry.batch_id}-${entry.hash}`} className="asset-trash-item">
                <span className="asset-trash-name" title={`${entry.original_name} · ${entry.mime}`}>
                  {entry.original_name}
                </span>
                <span className="asset-trash-meta">
                  {entry.ext ? entry.ext.toUpperCase() : "FILE"} · {format_size(entry.size)}
                </span>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => void handle_restore(entry)}
                  disabled={busy}
                >
                  恢复
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
