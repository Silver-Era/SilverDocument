import { useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { asset_import } from "../../shared/ipc/asset";
import { parse_app_error } from "../../shared/ipc/error";
import {
  book_asset_list,
  file_chain_add_attachment,
  file_chain_add_document,
  file_chain_candidates,
  file_chain_move_item,
  file_chain_remove_item,
  file_chain_scan,
} from "../../shared/ipc/file_chain";
import { document_load } from "../../shared/ipc/document";
import type {
  AssetMeta,
  DirectoryRecord,
  DocumentSummary,
  FileChain,
  FileChainItem,
} from "../../shared/ipc/types";
import { is_pure_text_asset, is_pure_text_path } from "../../shared/utils/file_chain";
import { extract_headings, type DocumentHeading } from "../../shared/utils/headings";
import { build_pruned_document_tree, type HierarchyNode } from "./hierarchy";
import "./FileChainPanel.css";

// 文件链链项及其在完整文件链中的全局索引
interface ChainEntry {
  item: FileChainItem;
  index: number;
}

// 文件链文档目录树渲染属性
interface ChainDocumentTreeProps {
  nodes: HierarchyNode[];
  entries_by_document: Map<string, ChainEntry[]>;
  collapsed_dirs: Set<string>;
  on_toggle_directory: (directory_id: string) => void;
  on_open_item: (index: number) => void;
  on_remove_item: (item_id: string, title: string) => void;
  busy: boolean;
  depth: number;
}

// 递归渲染文件链文档的原始目录层级树
function ChainDocumentTree({
  nodes,
  entries_by_document,
  collapsed_dirs,
  on_toggle_directory,
  on_open_item,
  on_remove_item,
  busy,
  depth,
}: ChainDocumentTreeProps) {
  return (
    <>
      {nodes.map((node) => {
        if (node.kind === "directory") {
          const collapsed = collapsed_dirs.has(node.id);
          return (
            <div key={`directory-${node.id}`} className="chain-tree-node">
              <div
                className="chain-directory-row"
                style={{ paddingLeft: 6 + depth * 14 }}
              >
                <button
                  type="button"
                  className="chain-dir-toggle"
                  title={collapsed ? "展开目录" : "折叠目录"}
                  aria-expanded={!collapsed}
                  onClick={() => on_toggle_directory(node.id)}
                >
                  {collapsed ? "▸" : "▾"}
                </button>
                <span className="chain-dir-badge">目</span>
                <span className="chain-dir-name">{node.name || "未命名目录"}</span>
              </div>
              {!collapsed && node.children.length > 0 && (
                <div className="chain-tree-children">
                  <ChainDocumentTree
                    nodes={node.children}
                    entries_by_document={entries_by_document}
                    collapsed_dirs={collapsed_dirs}
                    on_toggle_directory={on_toggle_directory}
                    on_open_item={on_open_item}
                    on_remove_item={on_remove_item}
                    busy={busy}
                    depth={depth + 1}
                  />
                </div>
              )}
            </div>
          );
        }
        const entries = entries_by_document.get(node.id) ?? [];
        const fallback_title = node.document.title || "未命名文档";
        return entries.map(({ item, index }) => {
          const title = item.title || fallback_title;
          return (
            <div
              key={item.id}
              className="chain-item chain-tree-item"
              style={{ marginLeft: depth * 14 }}
            >
              <span className="chain-index">{index + 1}</span>
              <button
                type="button"
                className="chain-item-main"
                title="打开阅读/播放窗口"
                onClick={() => on_open_item(index)}
              >
                <span className="chain-kind chain-kind-document">文</span>
                <span className="chain-item-text">
                  <span className="chain-title">{title}</span>
                  {item.anchor && <span className="chain-anchor">#{item.anchor}</span>}
                </span>
              </button>
              <div className="chain-item-actions">
                <button
                  type="button"
                  className="chain-mini-button"
                  title="移除链项"
                  onClick={() => on_remove_item(item.id, title)}
                  disabled={busy}
                >
                  ×
                </button>
              </div>
            </div>
          );
        });
      })}
    </>
  );
}

interface FileChainPanelProps {
  book_id: string;
  directories: DirectoryRecord[];
  documents: DocumentSummary[];
  chain: FileChain | null;
  // 文件链变化后的回调
  on_chain_update: (chain: FileChain) => void;
  // 点击链项打开阅读/播放窗口
  on_open_item: (index: number) => void;
}

// 书籍级文件链面板：有序链项管理、文档锚点与附件添加
export default function FileChainPanel({
  book_id,
  directories,
  documents,
  chain,
  on_chain_update,
  on_open_item,
}: FileChainPanelProps) {
  // 书内已引用的非纯文本附件
  const [assets, set_assets] = useState<AssetMeta[]>([]);
  // 书内可收录进文件链的超文本文档（纯文本文件已由后端过滤）
  const [candidates, set_candidates] = useState<DocumentSummary[]>([]);
  // 添加文档表单状态
  const [selected_doc_id, set_selected_doc_id] = useState("");
  const [headings, set_headings] = useState<DocumentHeading[]>([]);
  const [anchor, set_anchor] = useState("");
  // 添加附件表单状态
  const [selected_asset_hash, set_selected_asset_hash] = useState("");
  // 操作状态与错误
  const [busy, set_busy] = useState(false);
  const [error, set_error] = useState<string | null>(null);
  // 自动扫描结果提示
  const [scan_hint, set_scan_hint] = useState<string | null>(null);
  // 文档目录树中被折叠的目录 ID 集合（默认全部展开）
  const [collapsed_dirs, set_collapsed_dirs] = useState<Set<string>>(() => new Set());

  // 切换书籍或文档列表变化时刷新书内附件与超文本文档候选
  useEffect(() => {
    set_error(null);
    set_scan_hint(null);
    set_selected_doc_id("");
    set_anchor("");
    set_headings([]);
    set_selected_asset_hash("");
    set_collapsed_dirs(new Set());
    let cancelled = false;
    // 仅保留非纯文本附件
    book_asset_list(book_id)
      .then((list) => {
        if (!cancelled)
          set_assets(list.filter((asset) => !is_pure_text_asset(asset)));
      })
      .catch(() => {
        if (!cancelled)
          set_assets([]);
      });
    // 仅加载后端筛选出的超文本文档（纯文本文件不收录）
    file_chain_candidates(book_id)
      .then((list) => {
        if (!cancelled)
          set_candidates(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (!cancelled)
          set_candidates([]);
      });
    return () => {
      cancelled = true;
    };
  }, [book_id, documents]);

  // 候选文档列表变化后若已选文档不存在则清空选择
  useEffect(() => {
    if (selected_doc_id && !candidates.some((doc) => doc.id === selected_doc_id)) {
      set_selected_doc_id("");
      set_anchor("");
      set_headings([]);
    }
  }, [candidates, selected_doc_id]);

  // 选择文档后加载其标题锚点
  useEffect(() => {
    set_anchor("");
    set_headings([]);
    if (!selected_doc_id)
      return;
    let cancelled = false;
    document_load(selected_doc_id)
      .then((record) => {
        if (!cancelled)
          set_headings(extract_headings(record.content));
      })
      .catch(() => {
        if (!cancelled)
          set_headings([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selected_doc_id]);

  // 添加书内文档链项
  async function handle_add_document() {
    if (!selected_doc_id)
      return;
    set_busy(true);
    set_error(null);
    try {
      const updated = await file_chain_add_document(book_id, selected_doc_id, anchor || null);
      on_chain_update(updated);
      set_anchor("");
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 添加已有附件链项
  async function handle_add_asset() {
    if (!selected_asset_hash)
      return;
    set_busy(true);
    set_error(null);
    try {
      const updated = await file_chain_add_attachment(book_id, selected_asset_hash, null);
      on_chain_update(updated);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 导入本地文件并追加为附件链项
  async function handle_import_local() {
    if (busy)
      return;
    set_error(null);
    try {
      const selected = await open({ multiple: true, title: "选择要加入文件链的文件" });
      const paths: string[] =
        typeof selected === "string"
          ? [selected]
          : Array.isArray(selected)
            ? selected.filter((item): item is string => typeof item === "string")
            : [];
      if (paths.length === 0)
        return;
      // 导入前按扩展名过滤纯文本文件，避免无效入库
      const allowed_paths = paths.filter((item) => !is_pure_text_path(item));
      const skipped_by_path = paths.length - allowed_paths.length;
      if (allowed_paths.length === 0) {
        set_scan_hint(`已跳过 ${skipped_by_path} 个纯文本文件（文件链仅收录超文本内容）`);
        return;
      }
      set_busy(true);
      const imported = await asset_import(allowed_paths);
      const allowed_assets = imported.filter((meta) => !is_pure_text_asset(meta));
      const skipped = skipped_by_path + (imported.length - allowed_assets.length);
      let latest = chain;
      for (const meta of allowed_assets) {
        latest = await file_chain_add_attachment(book_id, meta.hash, null);
      }
      if (allowed_assets.length > 0 && latest)
        on_chain_update(latest);
      if (skipped > 0)
        set_scan_hint(`已跳过 ${skipped} 个纯文本文件（文件链仅收录超文本内容）`);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 自动扫描书籍内全部文档并建立文件链
  async function handle_scan(mode: "append" | "rebuild") {
    if (mode === "rebuild" && !window.confirm("重建文档链将按目录顺序重排全部文档链项（附件链项保留），继续？"))
      return;
    set_busy(true);
    set_error(null);
    try {
      const before_count = chain?.items.length ?? 0;
      const updated = await file_chain_scan(book_id, mode);
      on_chain_update(updated);
      if (mode === "rebuild")
        set_scan_hint(`已按目录顺序重建超文本文件链，共 ${updated.items.length} 项`);
      else {
        const added = Math.max(0, updated.items.length - before_count);
        set_scan_hint(
          added > 0
            ? `扫描完成，新增 ${added} 个超文本内容，当前共 ${updated.items.length} 项`
            : `未发现可新增的超文本内容（纯文本文件不收录），当前共 ${updated.items.length} 项`,
        );
      }
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 调整链项顺序（target_index 为完整文件链中的目标位置）
  async function handle_move(item_id: string, target_index: number) {
    if (!chain || target_index < 0 || target_index >= chain.items.length)
      return;
    set_busy(true);
    set_error(null);
    try {
      on_chain_update(await file_chain_move_item(book_id, item_id, target_index));
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 切换目录展开/折叠状态（仅记录被折叠的目录，默认全部展开）
  function toggle_directory(directory_id: string) {
    set_collapsed_dirs((previous) => {
      const next = new Set(previous);
      if (next.has(directory_id))
        next.delete(directory_id);
      else
        next.add(directory_id);
      return next;
    });
  }

  // 移除链项
  async function handle_remove(item_id: string, title: string) {
    if (!window.confirm(`确定从文件链中移除「${title}」？`))
      return;
    set_busy(true);
    set_error(null);
    try {
      on_chain_update(await file_chain_remove_item(book_id, item_id));
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  const items = chain?.items ?? [];

  // 按原始目录结构整理文件链文档项，并将附件与失效项独立分组
  const layout = useMemo(() => {
    const document_entries: ChainEntry[] = [];
    const attachment_entries: ChainEntry[] = [];
    const other_entries: ChainEntry[] = [];
    items.forEach((item, index) => {
      const entry: ChainEntry = { item, index };
      if (item.kind === "attachment")
        attachment_entries.push(entry);
      else if (item.kind === "document")
        document_entries.push(entry);
      else
        other_entries.push(entry);
    });
    const entries_by_document = new Map<string, ChainEntry[]>();
    const target_ids = new Set<string>();
    for (const entry of document_entries) {
      const document_id = entry.item.document_id;
      // 缺少文档引用的链项归入“其他”分组兜底展示
      if (!document_id) {
        other_entries.push(entry);
        continue;
      }
      target_ids.add(document_id);
      const existing = entries_by_document.get(document_id);
      if (existing)
        existing.push(entry);
      else
        entries_by_document.set(document_id, [entry]);
    }
    const { nodes, missing_document_ids } = build_pruned_document_tree(
      directories,
      documents,
      target_ids,
    );
    // 找不到原文的文档链项归入“其他”分组兜底展示
    for (const document_id of missing_document_ids) {
      for (const entry of entries_by_document.get(document_id) ?? [])
        other_entries.push(entry);
      entries_by_document.delete(document_id);
    }
    other_entries.sort((left, right) => left.index - right.index);
    return { nodes, entries_by_document, attachment_entries, other_entries };
  }, [directories, documents, items]);

  return (
    <div className="chain-panel">
      {error && <p className="chain-error">{error}</p>}
      <div className="chain-scan-section">
        <button
          type="button"
          className="button-secondary chain-scan-button"
          onClick={() => void handle_scan("append")}
          disabled={busy || candidates.length === 0}
          title="扫描书籍内全部超文本内容，保留现有链项并按目录顺序追加尚未收录的文档（纯文本文件不收录）"
        >
          {busy ? "处理中…" : "自动扫描超文本内容"}
        </button>
        <button
          type="button"
          className="text-button chain-rebuild-button"
          onClick={() => void handle_scan("rebuild")}
          disabled={busy || candidates.length === 0}
          title="按目录顺序重建全部超文本内容链项（保留非纯文本附件链项）"
        >
          重建文档链
        </button>
        {scan_hint && <p className="chain-scan-hint">{scan_hint}</p>}
      </div>
      <div className="chain-list">
        {items.length === 0 ? (
          <p className="muted-text">
            文件链为空，仅收录超文本内容（纯文本文件不收录）。可自动扫描或手动添加，点击链项即可在阅读/播放窗口中打开。
          </p>
        ) : (
          <>
            {layout.nodes.length > 0 && (
              <div className="chain-tree">
                <ChainDocumentTree
                  nodes={layout.nodes}
                  entries_by_document={layout.entries_by_document}
                  collapsed_dirs={collapsed_dirs}
                  on_toggle_directory={toggle_directory}
                  on_open_item={on_open_item}
                  on_remove_item={(item_id, title) => void handle_remove(item_id, title)}
                  busy={busy}
                  depth={0}
                />
              </div>
            )}
            {layout.attachment_entries.length > 0 && (
              <div className="chain-group">
                <strong className="chain-group-title">
                  独立附件（{layout.attachment_entries.length}）
                </strong>
                {layout.attachment_entries.map((entry, position) => {
                  const previous = layout.attachment_entries[position - 1];
                  const next = layout.attachment_entries[position + 1];
                  const display_title =
                    entry.item.title || entry.item.asset_name || "未命名附件";
                  return (
                    <div key={entry.item.id} className="chain-item">
                      <span className="chain-index">{entry.index + 1}</span>
                      <button
                        type="button"
                        className="chain-item-main"
                        title="打开阅读/播放窗口"
                        onClick={() => on_open_item(entry.index)}
                      >
                        <span className="chain-kind chain-kind-attachment">附</span>
                        <span className="chain-item-text">
                          <span className="chain-title">{display_title}</span>
                        </span>
                      </button>
                      <div className="chain-item-actions">
                        <button
                          type="button"
                          className="chain-mini-button"
                          title="上移"
                          onClick={() => previous && void handle_move(entry.item.id, previous.index)}
                          disabled={busy || !previous}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="chain-mini-button"
                          title="下移"
                          onClick={() => next && void handle_move(entry.item.id, next.index)}
                          disabled={busy || !next}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          className="chain-mini-button"
                          title="移除链项"
                          onClick={() => void handle_remove(entry.item.id, display_title)}
                          disabled={busy}
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {layout.other_entries.length > 0 && (
              <div className="chain-group">
                <strong className="chain-group-title">
                  其他（{layout.other_entries.length}）
                </strong>
                {layout.other_entries.map((entry) => {
                  const is_document = entry.item.kind === "document";
                  const display_title = is_document
                    ? entry.item.title || "未命名文档"
                    : entry.item.title || entry.item.asset_name || "未命名附件";
                  return (
                    <div key={entry.item.id} className="chain-item">
                      <span className="chain-index">{entry.index + 1}</span>
                      <button
                        type="button"
                        className="chain-item-main"
                        title="打开阅读/播放窗口"
                        onClick={() => on_open_item(entry.index)}
                      >
                        <span
                          className={`chain-kind ${is_document ? "chain-kind-document" : "chain-kind-attachment"}`}
                        >
                          {is_document ? "文" : "附"}
                        </span>
                        <span className="chain-item-text">
                          <span className="chain-title">{display_title}</span>
                          {entry.item.anchor && (
                            <span className="chain-anchor">#{entry.item.anchor}</span>
                          )}
                        </span>
                      </button>
                      <div className="chain-item-actions">
                        <button
                          type="button"
                          className="chain-mini-button"
                          title="移除链项"
                          onClick={() => void handle_remove(entry.item.id, display_title)}
                          disabled={busy}
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      <div className="chain-add-section">
        <strong className="chain-add-title">添加超文本内容文档</strong>
        <select
          className="panel-input"
          value={selected_doc_id}
          onChange={(event) => set_selected_doc_id(event.target.value)}
          disabled={busy || candidates.length === 0}
        >
          <option value="">
            {candidates.length === 0 ? "本书暂无可收录的超文本内容" : "选择超文本文档"}
          </option>
          {candidates.map((doc) => (
            <option key={doc.id} value={doc.id}>
              {doc.title || "未命名文档"}
            </option>
          ))}
        </select>
        <select
          className="panel-input"
          value={anchor}
          onChange={(event) => set_anchor(event.target.value)}
          disabled={busy || !selected_doc_id}
          title="可选跳转到文档内的某个标题"
        >
          <option value="">整篇文档（无锚点）</option>
          {headings.map((heading) => (
            <option key={`${heading.index}-${heading.text}`} value={heading.text}>
              {`H${heading.level} ${heading.text}`}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="button-secondary chain-add-button"
          onClick={() => void handle_add_document()}
          disabled={busy || !selected_doc_id}
        >
          添加到文件链
        </button>
      </div>

      <div className="chain-add-section">
        <strong className="chain-add-title">添加媒体/文档附件（不含纯文本）</strong>
        <select
          className="panel-input"
          value={selected_asset_hash}
          onChange={(event) => set_selected_asset_hash(event.target.value)}
          disabled={busy || assets.length === 0}
        >
          <option value="">
            {assets.length === 0 ? "本书暂无可收录的非纯文本附件" : "选择书内附件"}
          </option>
          {assets.map((asset) => (
            <option key={asset.hash} value={asset.hash}>
              {asset.original_name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="button-secondary chain-add-button"
          onClick={() => void handle_add_asset()}
          disabled={busy || !selected_asset_hash}
        >
          添加所选附件
        </button>
        <button
          type="button"
          className="button-secondary chain-add-button"
          onClick={() => void handle_import_local()}
          disabled={busy}
          title="仅导入音视频/图片/PDF 等非纯文本文件；.txt/.md/源码等纯文本文件会被跳过"
        >
          {busy ? "处理中…" : "导入本地文件（自动跳过纯文本）…"}
        </button>
      </div>
    </div>
  );
}
