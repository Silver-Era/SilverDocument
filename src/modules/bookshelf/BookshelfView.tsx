import { useEffect, useState } from "react";
import { book_create, book_delete, book_move, book_tree, book_update } from "../../shared/ipc/book";
import {
  document_create,
  document_delete,
  document_list,
  document_load,
  document_move,
  document_save,
} from "../../shared/ipc/document";
import { parse_app_error } from "../../shared/ipc/error";
import type { BookTreeNode, DocumentRecord, DocumentSummary } from "../../shared/ipc/types";
import DocumentEditor from "../editor/DocumentEditor";
import "./BookshelfView.css";

// 将 ISO 时间裁剪为便于阅读的日期时间
function format_time(value: string): string {
  return value.replace("T", " ").slice(0, 16);
}

// 收集指定子树全部节点 ID
function collect_subtree_ids(node: BookTreeNode, out: Set<string>) {
  out.add(node.id);
  for (const child of node.children)
    collect_subtree_ids(child, out);
}

// 展平可选的父书籍选项（排除当前子树）
function collect_parent_options(
  nodes: BookTreeNode[],
  excluded: Set<string>,
  depth = 0,
  acc: { id: string; name: string; depth: number }[] = [],
): { id: string; name: string; depth: number }[] {
  for (const node of nodes) {
    if (excluded.has(node.id))
      continue;
    acc.push({ id: node.id, name: node.name, depth });
    collect_parent_options(node.children, excluded, depth + 1, acc);
  }
  return acc;
}

// 展平全部书籍选项（用于移动文档）
function collect_all_books(
  nodes: BookTreeNode[],
  depth = 0,
  acc: { id: string; name: string; depth: number }[] = [],
): { id: string; name: string; depth: number }[] {
  for (const node of nodes) {
    acc.push({ id: node.id, name: node.name, depth });
    collect_all_books(node.children, depth + 1, acc);
  }
  return acc;
}

// 在书籍树中查找指定节点
function find_node(nodes: BookTreeNode[], id: string): BookTreeNode | null {
  for (const node of nodes) {
    if (node.id === id)
      return node;
    const child = find_node(node.children, id);
    if (child)
      return child;
  }
  return null;
}

interface BookTreeItemProps {
  node: BookTreeNode;
  depth: number;
  selected_id: string | null;
  on_select: (id: string) => void;
  on_delete: (id: string) => void;
}

// 递归书籍树节点
function BookTreeItem({ node, depth, selected_id, on_select, on_delete }: BookTreeItemProps) {
  return (
    <div className="book-node">
      <div
        className={node.id === selected_id ? "book-row book-row-active" : "book-row"}
        style={{ paddingLeft: 12 + depth * 16 }}
        onClick={() => on_select(node.id)}
      >
        <span className="book-name">{node.name}</span>
        {node.children.length > 0 && <span className="book-meta">{node.children.length} 子集</span>}
        <button
          type="button"
          className="icon-button"
          onClick={(event) => {
            event.stopPropagation();
            on_delete(node.id);
          }}
        >
          删除
        </button>
      </div>
      {node.children.map((child) => (
        <BookTreeItem
          key={child.id}
          node={child}
          depth={depth + 1}
          selected_id={selected_id}
          on_select={on_select}
          on_delete={on_delete}
        />
      ))}
    </div>
  );
}

interface BookshelfViewProps {
  focus?: { book_id: string; document_id?: string } | null;
  on_focus_consumed?: () => void;
}

// 书架视图：书籍树、子书籍、文档列表
export default function BookshelfView({ focus, on_focus_consumed }: BookshelfViewProps) {
  // 书籍树
  const [tree, set_tree] = useState<BookTreeNode[]>([]);
  // 书籍树是否已加载完成
  const [tree_loaded, set_tree_loaded] = useState(false);
  // 切书后待选中的文档 ID
  const [pending_doc_id, set_pending_doc_id] = useState<string | null>(null);
  // 当前选中书籍 ID
  const [selected_book_id, set_selected_book_id] = useState<string | null>(null);
  // 当前书籍下的文档摘要列表
  const [documents, set_documents] = useState<DocumentSummary[]>([]);
  // 当前选中文档 ID
  const [selected_doc_id, set_selected_doc_id] = useState<string | null>(null);
  // 当前加载的完整文档
  const [loaded_document, set_loaded_document] = useState<DocumentRecord | null>(null);
  // 文档加载中标记
  const [doc_loading, set_doc_loading] = useState(false);
  // 文档加载错误
  const [doc_error, set_doc_error] = useState<string | null>(null);
  // 新建根书籍名称
  const [new_root_name, set_new_root_name] = useState("");
  // 新建子书籍名称
  const [new_child_name, set_new_child_name] = useState("");
  // 当前书籍名称与简介编辑草稿
  const [edit_name, set_edit_name] = useState("");
  const [edit_description, set_edit_description] = useState("");
  // 移动目标父书籍（空串表示书架顶层）
  const [move_target, set_move_target] = useState("");
  // 文档移动目标书籍
  const [doc_move_target, set_doc_move_target] = useState("");
  // 新建文档标题
  const [new_doc_title, set_new_doc_title] = useState("");
  // 操作进行中标记
  const [busy, set_busy] = useState(false);
  // 错误提示
  const [error, set_error] = useState<string | null>(null);

  // 加载书籍树
  async function load_tree() {
    try {
      const roots = await book_tree();
      set_tree(roots);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_tree_loaded(true);
    }
  }

  // 加载指定书籍的文档列表
  async function load_documents(book_id: string) {
    try {
      const list = await document_list(book_id);
      set_documents(list);
    } catch (err) {
      set_error(parse_app_error(err).message);
    }
  }

  useEffect(() => {
    void load_tree();
  }, []);

  useEffect(() => {
    // 树加载完成后若选中书籍已不存在则清理选择
    if (tree_loaded && selected_book_id && !find_node(tree, selected_book_id)) {
      set_selected_book_id(null);
      set_documents([]);
      set_selected_doc_id(null);
    }
  }, [tree, tree_loaded, selected_book_id]);

  useEffect(() => {
    // 切书时应用待选中文档并加载新书文档列表
    set_selected_doc_id(pending_doc_id);
    set_pending_doc_id(null);
    if (!selected_book_id) {
      set_documents([]);
      return;
    }
    void load_documents(selected_book_id);
  }, [selected_book_id]);

  // 响应搜索或外部跳转定位
  useEffect(() => {
    if (!focus)
      return;
    if (selected_book_id === focus.book_id) {
      set_selected_doc_id(focus.document_id ?? null);
      void load_documents(focus.book_id);
    } else {
      set_pending_doc_id(focus.document_id ?? null);
      set_selected_book_id(focus.book_id);
    }
    on_focus_consumed?.();
  }, [focus]);

  // 选中文档变化时加载完整正文
  useEffect(() => {
    set_doc_error(null);
    if (!selected_doc_id) {
      set_loaded_document(null);
      set_doc_loading(false);
      return;
    }
    // 避免切换文档时旧请求回写
    let cancelled = false;
    set_doc_loading(true);
    set_loaded_document(null);
    document_load(selected_doc_id)
      .then((document) => {
        if (!cancelled)
          set_loaded_document(document);
      })
      .catch((err) => {
        if (!cancelled)
          set_doc_error(parse_app_error(err).message);
      })
      .finally(() => {
        if (!cancelled)
          set_doc_loading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selected_doc_id]);

  // 当前选中书籍节点
  const selected_book = selected_book_id ? find_node(tree, selected_book_id) : null;

  // 选中书籍变化或树刷新后同步编辑草稿
  useEffect(() => {
    if (selected_book) {
      set_edit_name(selected_book.name);
      set_edit_description(selected_book.description);
      set_move_target(selected_book.parent_id ?? "");
    }
  }, [
    selected_book?.id,
    selected_book?.name,
    selected_book?.description,
    selected_book?.parent_id,
  ]);

  // 可作为新父级的书籍选项（排除自身及后代）
  const parent_options = selected_book
    ? (() => {
        const excluded = new Set<string>();
        collect_subtree_ids(selected_book, excluded);
        return collect_parent_options(tree, excluded);
      })()
    : [];

  // 全部书籍选项（用于移动文档）
  const all_book_options = collect_all_books(tree);

  // 移动当前选中文档到其他书籍
  async function handle_move_document() {
    if (!selected_doc_id || !selected_book_id || !doc_move_target)
      return;
    set_busy(true);
    set_error(null);
    try {
      await document_move(selected_doc_id, doc_move_target, null);
      set_selected_doc_id(null);
      set_doc_move_target("");
      await load_documents(selected_book_id);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 保存书籍名称与简介
  async function handle_save_book_info() {
    if (!selected_book)
      return;
    const name = edit_name.trim();
    if (!name)
      return;
    set_busy(true);
    set_error(null);
    try {
      await book_update(selected_book.id, name, edit_description);
      await load_tree();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 移动书籍到指定父级（自动追加到末尾）
  async function handle_move_book() {
    if (!selected_book)
      return;
    set_busy(true);
    set_error(null);
    try {
      await book_move(selected_book.id, move_target === "" ? null : move_target, null);
      await load_tree();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 新建根书籍
  async function handle_create_root() {
    const name = new_root_name.trim();
    if (!name)
      return;
    set_busy(true);
    set_error(null);
    try {
      const book = await book_create(null, name);
      set_new_root_name("");
      await load_tree();
      set_selected_book_id(book.id);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 在当前书籍下新建子书籍
  async function handle_create_child() {
    const name = new_child_name.trim();
    if (!selected_book_id || !name)
      return;
    set_busy(true);
    set_error(null);
    try {
      const book = await book_create(selected_book_id, name);
      set_new_child_name("");
      await load_tree();
      set_selected_book_id(book.id);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 删除书籍
  async function handle_delete_book(id: string) {
    if (!window.confirm("确定删除这本书籍及其全部子书籍、文档？此操作不可撤销。"))
      return;
    set_busy(true);
    set_error(null);
    try {
      await book_delete(id);
      if (selected_book_id === id) {
        set_selected_book_id(null);
        set_documents([]);
        set_selected_doc_id(null);
      }
      await load_tree();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 新建文档
  async function handle_create_document() {
    if (!selected_book_id)
      return;
    set_busy(true);
    set_error(null);
    try {
      const created = await document_create(
        selected_book_id,
        null,
        new_doc_title.trim() || "未命名文档",
      );
      set_new_doc_title("");
      await load_documents(selected_book_id);
      set_selected_doc_id(created.id);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 删除文档
  async function handle_delete_document(id: string) {
    if (!window.confirm("确定删除这篇文档？此操作不可撤销。"))
      return;
    if (!selected_book_id)
      return;
    set_busy(true);
    set_error(null);
    try {
      await document_delete(id);
      if (selected_doc_id === id)
        set_selected_doc_id(null);
      await load_documents(selected_book_id);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  return (
    <section className="bookshelf-view">
      {error && <p className="view-error">{error}</p>}
      <div className="bookshelf-layout">
        <aside className="book-tree-panel">
          <div className="panel-heading">
            <h2>书籍</h2>
            <span className="muted-text">{tree.length} 本根书籍</span>
          </div>
          <div className="create-row">
            <input
              type="text"
              value={new_root_name}
              onChange={(event) => set_new_root_name(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter")
                  void handle_create_root();
              }}
              placeholder="新建书籍名称"
              disabled={busy}
            />
            <button
              type="button"
              className="button-secondary"
              onClick={handle_create_root}
              disabled={busy || !new_root_name.trim()}
            >
              新建
            </button>
          </div>
          <div className="book-tree">
            {tree.length === 0 ? (
              <p className="muted-text">书架还没有书籍，先创建一本根书籍吧。</p>
            ) : (
              tree.map((node) => (
                <BookTreeItem
                  key={node.id}
                  node={node}
                  depth={0}
                  selected_id={selected_book_id}
                  on_select={(id) => {
                    set_selected_book_id(id);
                    set_new_child_name("");
                    set_new_doc_title("");
                    set_error(null);
                  }}
                  on_delete={(id) => void handle_delete_book(id)}
                />
              ))
            )}
          </div>
        </aside>

        <div className="book-content-panel">
          {selected_book ? (
            <>
              <header className="book-header">
                <div>
                  <h2>{selected_book.name}</h2>
                  <p>{selected_book.description || `共 ${documents.length} 篇文档`}</p>
                </div>
              </header>

              <div className="book-settings">
                <div className="create-row">
                  <input
                    type="text"
                    value={edit_name}
                    onChange={(event) => set_edit_name(event.target.value)}
                    placeholder="书籍名称"
                    disabled={busy}
                  />
                  <input
                    type="text"
                    className="desc-input"
                    value={edit_description}
                    onChange={(event) => set_edit_description(event.target.value)}
                    placeholder="书籍简介（可选）"
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className="button-secondary"
                    onClick={handle_save_book_info}
                    disabled={
                      busy ||
                      !edit_name.trim() ||
                      (edit_name.trim() === selected_book.name &&
                        edit_description.trim() === selected_book.description)
                    }
                  >
                    保存信息
                  </button>
                </div>
                <div className="book-move-row">
                  <span className="muted-text">移动到</span>
                  <select
                    value={move_target}
                    onChange={(event) => set_move_target(event.target.value)}
                    disabled={busy}
                  >
                    <option value="">书架顶层</option>
                    {parent_options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {"　".repeat(option.depth) + option.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="button-secondary"
                    onClick={handle_move_book}
                    disabled={busy || (selected_book.parent_id ?? "") === move_target}
                  >
                    移动书籍
                  </button>
                </div>
              </div>

              <div className="book-actions">
                <div className="create-row">
                  <input
                    type="text"
                    value={new_child_name}
                    onChange={(event) => set_new_child_name(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter")
                        void handle_create_child();
                    }}
                    placeholder="新建子书籍名称"
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className="button-secondary"
                    onClick={handle_create_child}
                    disabled={busy || !new_child_name.trim()}
                  >
                    添加子书籍
                  </button>
                </div>
                <div className="create-row">
                  <input
                    type="text"
                    value={new_doc_title}
                    onChange={(event) => set_new_doc_title(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter")
                        void handle_create_document();
                    }}
                    placeholder="新建文档标题"
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className="button-secondary"
                    onClick={handle_create_document}
                    disabled={busy}
                  >
                    新建文档
                  </button>
                </div>
              </div>

              <div className="book-split">
                <aside className="doc-list-panel">
                  <h3>文档列表</h3>
                  {documents.length === 0 ? (
                    <p className="muted-text">这本书还没有文档。</p>
                  ) : (
                    <ul className="doc-list">
                      {documents.map((document) => (
                        <li key={document.id}>
                          <div
                            className={
                              document.id === selected_doc_id
                                ? "doc-row doc-row-active"
                                : "doc-row"
                            }
                            onClick={() => set_selected_doc_id(document.id)}
                          >
                            <div className="doc-row-main">
                              <span className="doc-title">{document.title}</span>
                              <span className="doc-time">{format_time(document.updated_at)}</span>
                            </div>
                            <button
                              type="button"
                              className="icon-button"
                              onClick={(event) => {
                                event.stopPropagation();
                                void handle_delete_document(document.id);
                              }}
                            >
                              删除
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  {selected_doc_id && (
                    <div className="doc-move-row">
                      <select
                        value={doc_move_target}
                        onChange={(event) => set_doc_move_target(event.target.value)}
                        disabled={busy}
                      >
                        <option value="">移动到书籍…</option>
                        {all_book_options.map((option) => (
                          <option key={option.id} value={option.id}>
                            {"　".repeat(option.depth) + option.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="button-secondary"
                        onClick={handle_move_document}
                        disabled={busy || !doc_move_target}
                      >
                        移动
                      </button>
                    </div>
                  )}
                </aside>

                <section className="doc-editor-panel">
                  {selected_doc_id ? (
                    doc_loading ? (
                      <div className="empty-hint">
                        <p>正在加载文档…</p>
                      </div>
                    ) : doc_error ? (
                      <div className="empty-hint">
                        <p className="view-error">{doc_error}</p>
                      </div>
                    ) : loaded_document && loaded_document.id === selected_doc_id ? (
                      <DocumentEditor
                        key={loaded_document.id}
                        initial_title={loaded_document.title}
                        initial_content={loaded_document.content}
                        on_persist={async (title, content) => {
                          const updated = await document_save(loaded_document.id, title, content);
                          set_documents((previous) =>
                            previous.map((item) =>
                              item.id === updated.id
                                ? {
                                    ...item,
                                    title: updated.title,
                                    updated_at: updated.updated_at,
                                  }
                                : item,
                            ),
                          );
                        }}
                      />
                    ) : (
                      <div className="empty-hint">
                        <h3>选择或新建一篇文档</h3>
                        <p>文档将保存在当前书籍下，正文使用编辑器 JSON 格式存储。</p>
                      </div>
                    )
                  ) : (
                    <div className="empty-hint">
                      <h3>选择或新建一篇文档</h3>
                      <p>文档将保存在当前书籍下，正文使用编辑器 JSON 格式存储。</p>
                    </div>
                  )}
                </section>
              </div>
            </>
          ) : (
            <div className="empty-hint">
              <h3>从左侧选择一本书籍</h3>
              <p>书籍支持无限嵌套，你可以在选中书籍后添加子书籍与文档。</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
