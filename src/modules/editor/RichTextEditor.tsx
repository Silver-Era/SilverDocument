import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { JSONContent } from "@tiptap/core";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { open } from "@tauri-apps/plugin-dialog";
import { asset_import } from "../../shared/ipc/asset";
import { parse_app_error } from "../../shared/ipc/error";
import { keybinding_list } from "../../shared/ipc/keybinding";
import { shortcut_word_list } from "../../shared/ipc/shortcut";
import { encrypt_text } from "../../shared/utils/crypto";
import {
  DEFAULT_KEYBINDINGS,
  MANAGED_DEFAULT_KEYS,
  build_keybinding_map,
  event_to_keybinding,
  format_keybinding,
} from "../../shared/utils/keybindings";
import { split_shortcut_lines } from "../../shared/utils/shortcut_words";
import type { Keybinding, ProseMirrorDoc, ShortcutWord } from "../../shared/ipc/types";
import { normalize_editor_content } from "./content_normalize";
import {
  EDITOR_VISIBLE_LINES_EVENT,
  EDITOR_VISIBLE_LINES_STORAGE_KEY,
  clamp_editor_visible_lines,
  load_editor_visible_lines,
} from "./editor_preferences";
import { EDITOR_EXTENSIONS } from "./extensions";
import { asset_to_gallery_image, is_image_asset } from "./gallery_utils";
import { ShortcutWords } from "./shortcut_words_extension";
import "./RichTextEditor.css";

// 工具栏折叠偏好存储键
const TOOLBAR_COLLAPSED_KEY = "silverdocument:editor-toolbar-collapsed";

// 读取工具栏折叠偏好
function load_toolbar_collapsed(): boolean {
  try {
    return window.localStorage.getItem(TOOLBAR_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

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
  // 快捷词列表引用，供编辑器扩展实时读取
  const shortcut_words_ref = useRef<ShortcutWord[]>([]);
  const [shortcut_words, set_shortcut_words] = useState<ShortcutWord[]>([]);
  const [shortcut_picker_open, set_shortcut_picker_open] = useState(false);
  // 附件导入中标记
  const [attaching, set_attaching] = useState(false);
  // 附件导入错误
  const [attach_error, set_attach_error] = useState<string | null>(null);
  // 图集导入中标记与错误
  const [inserting_gallery, set_inserting_gallery] = useState(false);
  const [gallery_error, set_gallery_error] = useState<string | null>(null);
  // 加密文本对话框与状态
  const [encrypt_dialog, set_encrypt_dialog] = useState<EncryptDialogState | null>(null);
  const [encrypt_error, set_encrypt_error] = useState<string | null>(null);
  const [encrypting, set_encrypting] = useState(false);
  // 工具栏折叠状态（持久化到本地存储）
  const [toolbar_collapsed, set_toolbar_collapsed] = useState(load_toolbar_collapsed);
  // 编辑模式下同时显示的正文行数（设置页可调）
  const [visible_lines, set_visible_lines] = useState(load_editor_visible_lines);
  // 当前快捷键配置与查找映射
  const [keybindings, set_keybindings] = useState<Keybinding[]>(DEFAULT_KEYBINDINGS);
  const keybinding_map_ref = useRef(build_keybinding_map(DEFAULT_KEYBINDINGS));
  // 编辑器快捷键动作执行器（渲染后绑定最新编辑器实例）
  const key_action_ref = useRef<(action: string) => boolean>(() => false);
  // 当前动作与键位映射，用于工具栏提示
  const action_keys = useMemo(
    () => new Map(keybindings.map((item) => [item.action, item.keys])),
    [keybindings],
  );

  // 监听编辑行数设置变化（设置页调整后实时生效）
  useEffect(() => {
    function handle_custom(event: Event) {
      const detail = (event as CustomEvent<number>).detail;
      if (typeof detail === "number")
        set_visible_lines(clamp_editor_visible_lines(detail));
      else
        set_visible_lines(load_editor_visible_lines());
    }
    function handle_storage(event: StorageEvent) {
      if (event.key === EDITOR_VISIBLE_LINES_STORAGE_KEY)
        set_visible_lines(load_editor_visible_lines());
    }
    window.addEventListener(EDITOR_VISIBLE_LINES_EVENT, handle_custom);
    window.addEventListener("storage", handle_storage);
    return () => {
      window.removeEventListener(EDITOR_VISIBLE_LINES_EVENT, handle_custom);
      window.removeEventListener("storage", handle_storage);
    };
  }, []);

  // 读取自定义快捷键配置（读取失败时沿用默认键位）
  useEffect(() => {
    let cancelled = false;
    keybinding_list()
      .then((list) => {
        if (cancelled)
          return;
        const safe_list = Array.isArray(list) && list.length > 0 ? list : DEFAULT_KEYBINDINGS;
        set_keybindings(safe_list);
        keybinding_map_ref.current = build_keybinding_map(safe_list);
      })
      .catch(() => {
        // 后端不可用时保持默认键位
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 生成带当前键位的工具栏提示
  function key_title(action: string, label: string): string {
    const keys = action_keys.get(action);
    return keys ? `${label} (${format_keybinding(keys)})` : label;
  }

  // 切换工具栏折叠状态并持久化偏好
  function toggle_toolbar() {
    set_toolbar_collapsed((previous) => {
      const next = !previous;
      try {
        window.localStorage.setItem(TOOLBAR_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        // 忽略本地存储不可用导致的偏好保存失败
      }
      return next;
    });
  }

  // 加载应用级快捷词，供工具栏选择与输入触发词展开使用
  useEffect(() => {
    let cancelled = false;
    shortcut_word_list()
      .then((list) => {
        if (cancelled)
          return;
        const safe_list = Array.isArray(list) ? list : [];
        shortcut_words_ref.current = safe_list;
        set_shortcut_words(safe_list);
      })
      .catch(() => {
        if (!cancelled) {
          shortcut_words_ref.current = [];
          set_shortcut_words([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 编辑器扩展集合：附加实时读取快捷词列表的快捷词扩展
  const editor_extensions = useMemo(
    () => [
      ...EDITOR_EXTENSIONS,
      ShortcutWords.configure({ get_words: () => shortcut_words_ref.current }),
    ],
    [],
  );

  const editor = useEditor(
    {
      extensions: editor_extensions,
      // 兼容历史块级附件：载入前包裹进行内段落
      content: normalize_editor_content(initial_content) as unknown as JSONContent,
      shouldRerenderOnTransaction: true,
      editorProps: {
        attributes: {
          class: "rich-editor-content",
          spellcheck: "false",
        },
        handleKeyDown(_view, event) {
          if (event.isComposing)
            return false;
          const canonical = event_to_keybinding(event);
          if (!canonical)
            return false;
          const lower = canonical.toLowerCase();
          const action = keybinding_map_ref.current.get(lower);
          if (action) {
            // 命中自定义键位：执行对应动作并阻止内置快捷键重复处理
            if (key_action_ref.current(action)) {
              event.preventDefault();
              event.stopPropagation();
              return true;
            }
            return false;
          }
          // 已被改键的旧默认键位直接拦截，避免内置快捷键残留生效
          if (MANAGED_DEFAULT_KEYS.has(lower)) {
            event.preventDefault();
            event.stopPropagation();
            return true;
          }
          return false;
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

  // 选择本地图片并插入图集节点
  async function handle_insert_gallery() {
    if (!editor || inserting_gallery)
      return;
    set_gallery_error(null);
    set_inserting_gallery(true);
    try {
      const selected = await open({
        multiple: true,
        title: "选择图片插入图集",
        filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"] }],
      });
      // 规范化对话框返回值为路径数组
      const paths: string[] =
        typeof selected === "string"
          ? [selected]
          : Array.isArray(selected)
            ? selected.filter((item): item is string => typeof item === "string")
            : [];
      if (paths.length === 0)
        return;
      const assets = await asset_import(paths);
      const images = assets.filter((asset) => is_image_asset(asset)).map(asset_to_gallery_image);
      // 仅允许图片进入图集
      if (images.length === 0) {
        set_gallery_error("请选择图片文件（PNG / JPG / GIF / WebP 等）");
        return;
      }
      editor
        .chain()
        .focus()
        .insertContent({ type: "gallery", attrs: { layout: "grid", images } })
        .run();
    } catch (err) {
      set_gallery_error(`图集导入失败：${parse_app_error(err).message}`);
    } finally {
      set_inserting_gallery(false);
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

  // 从快捷键面板插入快捷词内容
  function insert_shortcut_word(word: ShortcutWord) {
    if (!editor)
      return;
    const lines = split_shortcut_lines(word.content);
    const nodes: Record<string, unknown>[] = [];
    lines.forEach((line, index) => {
      if (index > 0)
        nodes.push({ type: "hardBreak" });
      if (line.length > 0)
        nodes.push({ type: "text", text: line });
    });
    if (nodes.length > 0)
      editor.chain().focus().insertContent(nodes).run();
    set_shortcut_picker_open(false);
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

  // 绑定快捷键动作执行器：按动作标识调用对应编辑器命令或界面交互
  key_action_ref.current = (action: string) => {
    if (!editor)
      return false;
    switch (action) {
      case "bold":
        editor.chain().focus().toggleBold().run();
        return true;
      case "italic":
        editor.chain().focus().toggleItalic().run();
        return true;
      case "underline":
        editor.chain().focus().toggleUnderline().run();
        return true;
      case "strike":
        editor.chain().focus().toggleStrike().run();
        return true;
      case "highlight":
        editor.chain().focus().toggleHighlight().run();
        return true;
      case "inlineCode":
        editor.chain().focus().toggleCode().run();
        return true;
      case "heading1":
        editor.chain().focus().toggleHeading({ level: 1 }).run();
        return true;
      case "heading2":
        editor.chain().focus().toggleHeading({ level: 2 }).run();
        return true;
      case "heading3":
        editor.chain().focus().toggleHeading({ level: 3 }).run();
        return true;
      case "bulletList":
        editor.chain().focus().toggleBulletList().run();
        return true;
      case "orderedList":
        editor.chain().focus().toggleOrderedList().run();
        return true;
      case "blockquote":
        editor.chain().focus().toggleBlockquote().run();
        return true;
      case "codeBlock":
        editor.chain().focus().toggleCodeBlock().run();
        return true;
      case "link":
        handle_link();
        return true;
      case "clearFormat":
        editor.chain().focus().unsetAllMarks().clearNodes().run();
        return true;
      case "horizontalRule":
        editor.chain().focus().setHorizontalRule().run();
        return true;
      case "encryptText":
        handle_encrypt_click();
        return true;
      case "shortcutWords":
        set_shortcut_picker_open((value) => !value);
        return true;
      case "insertGallery":
        void handle_insert_gallery();
        return true;
      case "insertAttachment":
        void handle_attach();
        return true;
      case "undo":
        editor.chain().focus().undo().run();
        return true;
      case "redo":
        editor.chain().focus().redo().run();
        return true;
      default:
        return false;
    }
  };

  return (
    <div
      className="rich-editor"
      style={{ "--editor-visible-lines": visible_lines } as CSSProperties}
      data-editor-visible-lines={visible_lines}
    >
      {toolbar_collapsed ? (
        <div
          className="editor-toolbar editor-toolbar-collapsed"
          role="toolbar"
          aria-label="编辑工具栏（已折叠）"
        >
          <span className="toolbar-collapsed-hint">工具栏已折叠 · 快捷键仍可使用</span>
          <button
            type="button"
            className="toolbar-collapse-button"
            title="展开编辑工具栏"
            onMouseDown={(event) => event.preventDefault()}
            onClick={toggle_toolbar}
          >
            展开工具栏 ▾
          </button>
        </div>
      ) : (
      <div className="editor-toolbar" role="toolbar" aria-label="编辑工具栏">
        <div className="toolbar-group">
          <ToolbarButton
            editor={editor}
            label="撤销"
            title={key_title("undo", "撤销")}
            on_click={() => editor.chain().focus().undo().run()}
          />
          <ToolbarButton
            editor={editor}
            label="重做"
            title={key_title("redo", "重做")}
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
            title={key_title("heading1", "一级标题")}
            active={editor.isActive("heading", { level: 1 })}
            on_click={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
          />
          <ToolbarButton
            editor={editor}
            label="H2"
            title={key_title("heading2", "二级标题")}
            active={editor.isActive("heading", { level: 2 })}
            on_click={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          />
          <ToolbarButton
            editor={editor}
            label="H3"
            title={key_title("heading3", "三级标题")}
            active={editor.isActive("heading", { level: 3 })}
            on_click={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          />
        </div>
        <div className="toolbar-group">
          <ToolbarButton
            editor={editor}
            label="加粗"
            title={key_title("bold", "加粗")}
            active={editor.isActive("bold")}
            on_click={() => editor.chain().focus().toggleBold().run()}
          />
          <ToolbarButton
            editor={editor}
            label="斜体"
            title={key_title("italic", "斜体")}
            active={editor.isActive("italic")}
            on_click={() => editor.chain().focus().toggleItalic().run()}
          />
          <ToolbarButton
            editor={editor}
            label="下划线"
            title={key_title("underline", "下划线")}
            active={editor.isActive("underline")}
            on_click={() => editor.chain().focus().toggleUnderline().run()}
          />
          <ToolbarButton
            editor={editor}
            label="删除线"
            title={key_title("strike", "删除线")}
            active={editor.isActive("strike")}
            on_click={() => editor.chain().focus().toggleStrike().run()}
          />
          <ToolbarButton
            editor={editor}
            label="高亮"
            title={key_title("highlight", "文本高亮")}
            active={editor.isActive("highlight")}
            on_click={() => editor.chain().focus().toggleHighlight().run()}
          />
          <ToolbarButton
            editor={editor}
            label="行内代码"
            title={key_title("inlineCode", "行内代码")}
            active={editor.isActive("code")}
            on_click={() => editor.chain().focus().toggleCode().run()}
          />
          <ToolbarButton
            editor={editor}
            label="链接"
            title={key_title("link", "插入或编辑链接")}
            active={editor.isActive("link")}
            on_click={handle_link}
          />
          <ToolbarButton
            editor={editor}
            label="清除格式"
            title={key_title("clearFormat", "清除选中内容的全部格式与块样式")}
            on_click={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}
          />
        </div>
        <div className="toolbar-group">
          <ToolbarButton
            editor={editor}
            label="无序列表"
            title={key_title("bulletList", "无序列表")}
            active={editor.isActive("bulletList")}
            on_click={() => editor.chain().focus().toggleBulletList().run()}
          />
          <ToolbarButton
            editor={editor}
            label="有序列表"
            title={key_title("orderedList", "有序列表")}
            active={editor.isActive("orderedList")}
            on_click={() => editor.chain().focus().toggleOrderedList().run()}
          />
          <ToolbarButton
            editor={editor}
            label="引用"
            title={key_title("blockquote", "引用")}
            active={editor.isActive("blockquote")}
            on_click={() => editor.chain().focus().toggleBlockquote().run()}
          />
          <ToolbarButton
            editor={editor}
            label="代码块"
            title={key_title("codeBlock", "代码块")}
            active={editor.isActive("codeBlock")}
            on_click={() => editor.chain().focus().toggleCodeBlock().run()}
          />
          <ToolbarButton
            editor={editor}
            label="分隔线"
            title={key_title("horizontalRule", "插入分隔线")}
            on_click={() => editor.chain().focus().setHorizontalRule().run()}
          />
        </div>
        <div className="toolbar-group">
          <ToolbarButton
            editor={editor}
            label="快捷词"
            title={key_title("shortcutWords", "打开快捷词列表，点击即可快速插入预定义内容")}
            active={shortcut_picker_open}
            on_click={() => set_shortcut_picker_open((value) => !value)}
          />
          <ToolbarButton
            editor={editor}
            label={inserting_gallery ? "导入图片中…" : "图集"}
            title={key_title("insertGallery", "选择多张本地图片插入图集，支持九宫格/列表/滑动展示")}
            on_click={() => void handle_insert_gallery()}
          />
          <ToolbarButton
            editor={editor}
            label={attaching ? "导入中…" : "插入附件"}
            title={key_title("insertAttachment", "从本地选择源码/音频/视频等文件，拷贝入库并插入文档")}
            on_click={() => void handle_attach()}
          />
          <ToolbarButton
            editor={editor}
            label="加密文本"
            title={key_title("encryptText", "将选中的文本加密加锁（需设置独立密码）")}
            on_click={handle_encrypt_click}
          />
        </div>
        <button
          type="button"
          className="toolbar-collapse-button"
          title="折叠编辑工具栏（偏好会被记住）"
          onMouseDown={(event) => event.preventDefault()}
          onClick={toggle_toolbar}
        >
          收起 ▴
        </button>
      </div>
      )}
      {attach_error && <p className="editor-error">附件导入失败：{attach_error}</p>}
      {gallery_error && <p className="editor-error">{gallery_error}</p>}
      {shortcut_picker_open && (
        <div className="shortcut-picker" role="region" aria-label="快捷词列表">
          <div className="shortcut-picker-head">
            <strong>快捷词</strong>
            <span className="shortcut-picker-tip">输入触发词后按空格 / Tab / 回车也可自动展开</span>
            <button
              type="button"
              className="toolbar-collapse-button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => set_shortcut_picker_open(false)}
            >
              关闭
            </button>
          </div>
          {shortcut_words.length === 0 ? (
            <p className="muted-text">暂未定义快捷词，请到「设置 → 快捷词」中添加。</p>
          ) : (
            <div className="shortcut-picker-list">
              {shortcut_words.map((word) => (
                <button
                  key={word.id}
                  type="button"
                  className="shortcut-picker-item"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => insert_shortcut_word(word)}
                  title={word.description || word.content}
                >
                  <span className="shortcut-picker-trigger">{word.trigger}</span>
                  <span className="shortcut-picker-content">
                    {word.content.length > 48 ? `${word.content.slice(0, 48)}…` : word.content}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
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
