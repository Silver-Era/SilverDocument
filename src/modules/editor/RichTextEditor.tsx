import { useRef, useState } from "react";
import type { JSONContent } from "@tiptap/core";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { open } from "@tauri-apps/plugin-dialog";
import { asset_import } from "../../shared/ipc/asset";
import { parse_app_error } from "../../shared/ipc/error";
import { encrypt_text } from "../../shared/utils/crypto";
import type { ProseMirrorDoc } from "../../shared/ipc/types";
import { EDITOR_EXTENSIONS } from "./extensions";
import "./RichTextEditor.css";

// 加密所选文本对话框状态
interface EncryptDialogState {
  from: number;
  to: number;
  text: string;
  password: string;
  confirm: string;
  hint: string;
}

interface RichTextEditorProps {
  initial_content: ProseMirrorDoc;
  on_change: (content: ProseMirrorDoc) => void;
}

interface ToolbarButtonProps {
  editor: Editor;
  label: string;
  title: string;
  active?: boolean;
  on_click: () => void;
}

// 工具栏按钮
function ToolbarButton({ label, title, active, on_click }: ToolbarButtonProps) {
  return (
    <button
      type="button"
      title={title}
      className={active ? "toolbar-button toolbar-button-active" : "toolbar-button"}
      // 防止点击工具栏时编辑器失去选区
      onMouseDown={(event) => event.preventDefault()}
      onClick={on_click}
    >
      {label}
    </button>
  );
}

// 富文本编辑器（TipTap / ProseMirror JSON）
export default function RichTextEditor({ initial_content, on_change }: RichTextEditorProps) {
  // 使用 ref 持有最新回调，避免编辑器重复创建
  const on_change_ref = useRef(on_change);
  on_change_ref.current = on_change;
  // 附件导入中标记
  const [attaching, set_attaching] = useState(false);
  // 附件导入错误
  const [attach_error, set_attach_error] = useState<string | null>(null);
  // 加密文本对话框与状态
  const [encrypt_dialog, set_encrypt_dialog] = useState<EncryptDialogState | null>(null);
  const [encrypt_error, set_encrypt_error] = useState<string | null>(null);
  const [encrypting, set_encrypting] = useState(false);

  const editor = useEditor(
    {
      extensions: EDITOR_EXTENSIONS,
      content: initial_content as unknown as JSONContent,
      shouldRerenderOnTransaction: true,
      editorProps: {
        attributes: {
          class: "rich-editor-content",
          spellcheck: "false",
        },
      },
      onUpdate({ editor: current_editor }) {
        // 将最新文档 JSON 传给上层做脏标记与自动保存
        on_change_ref.current(current_editor.getJSON() as unknown as ProseMirrorDoc);
      },
    },
    [],
  );

  if (!editor)
    return <div className="editor-loading">编辑器准备中…</div>;

  // 选择本地文件并导入为附件节点
  async function handle_attach() {
    if (!editor || attaching)
      return;
    set_attach_error(null);
    try {
      const selected = await open({ multiple: true, title: "选择要插入的附件文件" });
      // 规范化对话框返回值为路径数组
      const paths: string[] =
        typeof selected === "string"
          ? [selected]
          : Array.isArray(selected)
            ? selected.filter((item): item is string => typeof item === "string")
            : [];
      if (paths.length === 0)
        return;
      set_attaching(true);
      const assets = await asset_import(paths);
      // 插入附件节点（仅存哈希与显示属性，二进制由文档库附件目录托管）
      const nodes = assets.map((asset) => ({
        type: "attachment",
        attrs: {
          hash: asset.hash,
          name: asset.original_name,
          mime: asset.mime,
          size: asset.size,
          ext: asset.ext,
        },
      }));
      editor.chain().focus().insertContent(nodes).run();
    } catch (err) {
      set_attach_error(parse_app_error(err).message);
    } finally {
      set_attaching(false);
    }
  }

  // 插入或编辑链接
  function handle_link() {
    if (!editor)
      return;
    const previous = editor.getAttributes("link").href as string | undefined;
    const url = window.prompt("输入链接地址（留空可移除链接）", previous ?? "https://");
    if (url === null)
      return;
    if (url.trim() === "" || url.trim() === "https://") {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: url.trim() }).run();
  }

  // 打开加密文本对话框并记录当前选区
  function handle_encrypt_click() {
    if (!editor)
      return;
    const { from, to, empty } = editor.state.selection;
    if (empty || from === to) {
      set_encrypt_error("请先选中要加密的文本");
      return;
    }
    const selected_text = editor.state.doc.textBetween(from, to, "\n");
    if (!selected_text.trim()) {
      set_encrypt_error("选中的内容不包含可加密的文本");
      return;
    }
    set_encrypt_error(null);
    set_encrypt_dialog({
      from,
      to,
      text: selected_text,
      password: "",
      confirm: "",
      hint: "",
    });
  }

  // 确认加密：替换选中文本为加密节点
  async function handle_confirm_encrypt() {
    if (!editor || !encrypt_dialog || encrypting)
      return;
    if (!encrypt_dialog.password) {
      set_encrypt_error("请输入密码");
      return;
    }
    if (encrypt_dialog.password !== encrypt_dialog.confirm) {
      set_encrypt_error("两次输入的密码不一致");
      return;
    }
    set_encrypting(true);
    set_encrypt_error(null);
    try {
      const payload = await encrypt_text(encrypt_dialog.text, encrypt_dialog.password);
      const node = {
        type: "encryptedText",
        attrs: {
          version: payload.version,
          ciphertext: payload.ciphertext,
          iv: payload.iv,
          salt: payload.salt,
          iterations: payload.iterations,
          hint: encrypt_dialog.hint.trim(),
        },
      };
      editor
        .chain()
        .focus()
        .deleteRange({ from: encrypt_dialog.from, to: encrypt_dialog.to })
        .insertContentAt(encrypt_dialog.from, node)
        .run();
      set_encrypt_dialog(null);
    } catch (err) {
      set_encrypt_error(err instanceof Error ? err.message : "加密失败");
    } finally {
      set_encrypting(false);
    }
  }

  // 取消加密并恢复原选区
  function handle_cancel_encrypt() {
    const dialog = encrypt_dialog;
    set_encrypt_dialog(null);
    set_encrypt_error(null);
    if (editor && dialog)
      editor.chain().focus().setTextSelection({ from: dialog.from, to: dialog.to }).run();
  }

  return (
    <div className="rich-editor">
      <div className="editor-toolbar" role="toolbar" aria-label="编辑工具栏">
        <div className="toolbar-group">
          <ToolbarButton
            editor={editor}
            label="撤销"
            title="撤销 (Ctrl+Z)"
            on_click={() => editor.chain().focus().undo().run()}
          />
          <ToolbarButton
            editor={editor}
            label="重做"
            title="重做 (Ctrl+Shift+Z)"
            on_click={() => editor.chain().focus().redo().run()}
          />
        </div>
        <div className="toolbar-group">
          <ToolbarButton
            editor={editor}
            label="正文"
            title="正文段落"
            active={editor.isActive("paragraph")}
            on_click={() => editor.chain().focus().setParagraph().run()}
          />
          <ToolbarButton
            editor={editor}
            label="H1"
            title="一级标题 (Ctrl+Alt+1)"
            active={editor.isActive("heading", { level: 1 })}
            on_click={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
          />
          <ToolbarButton
            editor={editor}
            label="H2"
            title="二级标题 (Ctrl+Alt+2)"
            active={editor.isActive("heading", { level: 2 })}
            on_click={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          />
          <ToolbarButton
            editor={editor}
            label="H3"
            title="三级标题 (Ctrl+Alt+3)"
            active={editor.isActive("heading", { level: 3 })}
            on_click={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          />
        </div>
        <div className="toolbar-group">
          <ToolbarButton
            editor={editor}
            label="加粗"
            title="加粗 (Ctrl+B)"
            active={editor.isActive("bold")}
            on_click={() => editor.chain().focus().toggleBold().run()}
          />
          <ToolbarButton
            editor={editor}
            label="斜体"
            title="斜体 (Ctrl+I)"
            active={editor.isActive("italic")}
            on_click={() => editor.chain().focus().toggleItalic().run()}
          />
          <ToolbarButton
            editor={editor}
            label="下划线"
            title="下划线 (Ctrl+U)"
            active={editor.isActive("underline")}
            on_click={() => editor.chain().focus().toggleUnderline().run()}
          />
          <ToolbarButton
            editor={editor}
            label="删除线"
            title="删除线 (Ctrl+Shift+S)"
            active={editor.isActive("strike")}
            on_click={() => editor.chain().focus().toggleStrike().run()}
          />
          <ToolbarButton
            editor={editor}
            label="高亮"
            title="文本高亮 (Ctrl+Shift+H)"
            active={editor.isActive("highlight")}
            on_click={() => editor.chain().focus().toggleHighlight().run()}
          />
          <ToolbarButton
            editor={editor}
            label="行内代码"
            title="行内代码 (Ctrl+E)"
            active={editor.isActive("code")}
            on_click={() => editor.chain().focus().toggleCode().run()}
          />
          <ToolbarButton
            editor={editor}
            label="链接"
            title="插入或编辑链接"
            active={editor.isActive("link")}
            on_click={handle_link}
          />
          <ToolbarButton
            editor={editor}
            label="清除格式"
            title="清除选中内容的全部格式与块样式"
            on_click={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}
          />
        </div>
        <div className="toolbar-group">
          <ToolbarButton
            editor={editor}
            label="无序列表"
            title="无序列表 (Ctrl+Shift+8)"
            active={editor.isActive("bulletList")}
            on_click={() => editor.chain().focus().toggleBulletList().run()}
          />
          <ToolbarButton
            editor={editor}
            label="有序列表"
            title="有序列表 (Ctrl+Shift+7)"
            active={editor.isActive("orderedList")}
            on_click={() => editor.chain().focus().toggleOrderedList().run()}
          />
          <ToolbarButton
            editor={editor}
            label="引用"
            title="引用 (Ctrl+Shift+B)"
            active={editor.isActive("blockquote")}
            on_click={() => editor.chain().focus().toggleBlockquote().run()}
          />
          <ToolbarButton
            editor={editor}
            label="代码块"
            title="代码块 (Ctrl+Alt+C)"
            active={editor.isActive("codeBlock")}
            on_click={() => editor.chain().focus().toggleCodeBlock().run()}
          />
          <ToolbarButton
            editor={editor}
            label="分隔线"
            title="插入分隔线"
            on_click={() => editor.chain().focus().setHorizontalRule().run()}
          />
        </div>
        <div className="toolbar-group">
          <ToolbarButton
            editor={editor}
            label={attaching ? "导入中…" : "插入附件"}
            title="从本地选择源码/音频/视频等文件，拷贝入库并插入文档"
            on_click={() => void handle_attach()}
          />
          <ToolbarButton
            editor={editor}
            label="加密文本"
            title="将选中的文本加密加锁（需设置独立密码）"
            on_click={handle_encrypt_click}
          />
        </div>
      </div>
      {attach_error && <p className="editor-error">附件导入失败：{attach_error}</p>}
      {encrypt_error && !encrypt_dialog && (
        <p className="editor-error">加密文本：{encrypt_error}</p>
      )}
      <EditorContent editor={editor} className="editor-content-host" />
      {encrypt_dialog && (
        <div className="encrypt-dialog-overlay" role="dialog" aria-modal="true" aria-label="加密所选文本">
          <div className="encrypt-dialog">
            <h3>加密所选文本</h3>
            <p className="encrypt-dialog-hint">
              将加密选中的 {encrypt_dialog.text.length} 个字符并替换为锁节点。密码不会保存，忘记密码将无法恢复内容。
            </p>
            <label className="encrypt-dialog-field">
              <span>密码</span>
              <input
                type="password"
                value={encrypt_dialog.password}
                onChange={(event) =>
                  set_encrypt_dialog({ ...encrypt_dialog, password: event.target.value })
                }
                placeholder="设置独立密码"
                disabled={encrypting}
                autoFocus
              />
            </label>
            <label className="encrypt-dialog-field">
              <span>确认密码</span>
              <input
                type="password"
                value={encrypt_dialog.confirm}
                onChange={(event) =>
                  set_encrypt_dialog({ ...encrypt_dialog, confirm: event.target.value })
                }
                placeholder="再次输入密码"
                disabled={encrypting}
                onKeyDown={(event) => {
                  if (event.key === "Enter")
                    void handle_confirm_encrypt();
                  else if (event.key === "Escape")
                    handle_cancel_encrypt();
                }}
              />
            </label>
            <label className="encrypt-dialog-field">
              <span>提示（可选，明文显示）</span>
              <input
                type="text"
                value={encrypt_dialog.hint}
                onChange={(event) =>
                  set_encrypt_dialog({ ...encrypt_dialog, hint: event.target.value })
                }
                placeholder="例如：资产预算"
                disabled={encrypting}
              />
            </label>
            {encrypt_error && <p className="editor-error">{encrypt_error}</p>}
            <div className="encrypt-dialog-actions">
              <button
                type="button"
                className="button-secondary"
                onClick={handle_cancel_encrypt}
                disabled={encrypting}
              >
                取消
              </button>
              <button
                type="button"
                className="button-primary"
                onClick={() => void handle_confirm_encrypt()}
                disabled={encrypting}
              >
                {encrypting ? "加密中…" : "加密并加锁"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
