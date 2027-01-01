import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { JSONContent } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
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
import { is_tool_shortcut_word, split_shortcut_lines } from "../../shared/utils/shortcut_words";
import type { AssetMeta, Keybinding, ProseMirrorDoc, ShortcutWord } from "../../shared/ipc/types";
import {
  create_bitmap_id,
  special_attachment_kind,
  type BitmapDocumentLayout,
} from "./bitmap_layout";
import { add_special_assets_to_layout } from "./bitmap_ingest";
import {
  bind_bitmap_layout,
  get_editor_bitmap_layout,
  set_editor_bitmap_layout,
  unbind_bitmap_layout,
} from "./bitmap_layout_store";
import {
  EDITOR_AUTO_SCROLL_LINE_EVENT,
  EDITOR_AUTO_SCROLL_LINE_STORAGE_KEY,
  EDITOR_LINE_HEIGHT_PX,
  EDITOR_VISIBLE_LINES_EVENT,
  EDITOR_VISIBLE_LINES_STORAGE_KEY,
  clamp_editor_auto_scroll_line,
  clamp_editor_visible_lines,
  compute_editor_line_number,
  load_editor_auto_scroll_line,
  load_editor_visible_lines,
} from "./editor_preferences";
import { EDITOR_EXTENSIONS } from "./extensions";
import {
  EDITOR_TOOL_MAP,
  type EditorToolMeta,
} from "./editor_tools";
import { asset_to_gallery_image, is_image_asset } from "./gallery_utils";
import { ShortcutWords } from "./shortcut_words_extension";
import { apply_text_style } from "./text_style";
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
  // 文档级位图混排布局（仅文档启用；小记不启用）
  initial_bitmap_layout?: unknown;
  bitmap_layout_enabled?: boolean;
  on_bitmap_layout_change?: (layout: BitmapDocumentLayout) => void;
}

interface ToolbarToolButtonProps {
  tool: EditorToolMeta;
  title: string;
  active?: boolean;
  busy?: boolean;
  on_click: () => void;
}

// 工具栏工具按钮（图形化工具图标）
function ToolbarToolButton({ tool, title, active, busy, on_click }: ToolbarToolButtonProps) {
  const class_name = [
    "toolbar-button",
    "toolbar-button-icon",
    active ? "toolbar-button-active" : "",
    busy ? "toolbar-button-busy" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      type="button"
      title={title}
      aria-label={tool.label}
      data-tool-id={tool.id}
      data-tool-label={tool.label}
      className={class_name}
      disabled={busy}
      // 防止点击工具栏时编辑器失去选区
      onMouseDown={(event) => event.preventDefault()}
      onClick={on_click}
    >
      {tool.icon}
    </button>
  );
}

// 语雀式工具栏工具分组
const STYLE_TOOL_IDS = ["paragraph", "heading1", "heading2", "heading3"];
const HISTORY_TOOL_IDS = ["undo", "redo"];
const FORMAT_TOOL_IDS = ["bold", "italic", "underline", "strike", "highlight", "inlineCode", "link"];
const BLOCK_TOOL_IDS = ["bulletList", "orderedList", "blockquote", "codeBlock"];
const MORE_TOOL_IDS = [
  "clearFormat",
  "horizontalRule",
  "shortcutWords",
  "insertGallery",
  "insertAttachment",
  "encryptText",
];

// 将工具 ID 解析为工具元数据（跳过不存在的项）
function tools_by_ids(ids: string[]): EditorToolMeta[] {
  return ids
    .map((id) => EDITOR_TOOL_MAP.get(id))
    .filter((tool): tool is EditorToolMeta => Boolean(tool));
}

const STYLE_TOOLS = tools_by_ids(STYLE_TOOL_IDS);
const HISTORY_TOOLS = tools_by_ids(HISTORY_TOOL_IDS);
const FORMAT_TOOLS = tools_by_ids(FORMAT_TOOL_IDS);
const BLOCK_TOOLS = tools_by_ids(BLOCK_TOOL_IDS);
const MORE_TOOLS = tools_by_ids(MORE_TOOL_IDS);

// 字号选项（null 表示恢复默认 15px）
const FONT_SIZE_OPTIONS: { value: string | null; label: string }[] = [
  { value: null, label: "默认" },
  { value: "12px", label: "12" },
  { value: "14px", label: "14" },
  { value: "16px", label: "16" },
  { value: "18px", label: "18" },
  { value: "20px", label: "20" },
  { value: "22px", label: "22" },
  { value: "24px", label: "24" },
  { value: "28px", label: "28" },
  { value: "32px", label: "32" },
  { value: "36px", label: "36" },
  { value: "48px", label: "48" },
];

// 文字颜色选项（null 表示恢复默认文字颜色）
const TEXT_COLOR_OPTIONS: { value: string | null; label: string }[] = [
  { value: null, label: "默认" },
  { value: "#1f2933", label: "墨黑" },
  { value: "#6b7280", label: "灰色" },
  { value: "#d93025", label: "红色" },
  { value: "#e8710a", label: "橙色" },
  { value: "#b7791f", label: "黄色" },
  { value: "#188038", label: "绿色" },
  { value: "#007b83", label: "青色" },
  { value: "#1a73e8", label: "蓝色" },
  { value: "#7c3aed", label: "紫色" },
  { value: "#c2185b", label: "粉色" },
];

// 富文本编辑器（TipTap / ProseMirror JSON）
export default function RichTextEditor({
  initial_content,
  on_change,
  initial_bitmap_layout,
  bitmap_layout_enabled = false,
  on_bitmap_layout_change,
}: RichTextEditorProps) {
  // 使用 ref 持有最新回调，避免编辑器重复创建
  const on_change_ref = useRef(on_change);
  on_change_ref.current = on_change;
  const on_bitmap_layout_change_ref = useRef(on_bitmap_layout_change);
  on_bitmap_layout_change_ref.current = on_bitmap_layout_change;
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
  // 语雀式工具栏下拉菜单与容器引用
  const [style_menu_open, set_style_menu_open] = useState(false);
  const [more_menu_open, set_more_menu_open] = useState(false);
  const [font_size_menu_open, set_font_size_menu_open] = useState(false);
  const [color_menu_open, set_color_menu_open] = useState(false);
  const style_menu_ref = useRef<HTMLDivElement | null>(null);
  const more_menu_ref = useRef<HTMLDivElement | null>(null);
  const font_size_menu_ref = useRef<HTMLDivElement | null>(null);
  const color_menu_ref = useRef<HTMLDivElement | null>(null);
  // 屏幕可展示的正文行数上限（设置页可调）
  const [visible_lines, set_visible_lines] = useState(load_editor_visible_lines);
  // 自动滚屏触发行（输入法活跃且光标后为空白时，到达该行向下滚动一行）
  const [auto_scroll_line, set_auto_scroll_line] = useState<number>(() =>
    load_editor_auto_scroll_line(undefined, load_editor_visible_lines()),
  );
  // 输入法是否处于活跃编辑状态
  const composing_ref = useRef(false);
  // 已触发自动滚屏的行号集合（同一行只滚动一次）
  const scrolled_lines_ref = useRef<Set<number>>(new Set());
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

  // 监听编辑行数与自动滚屏设置变化（设置页调整后实时生效）
  useEffect(() => {
    function handle_visible_custom(event: Event) {
      const detail = (event as CustomEvent<number>).detail;
      const next_visible = typeof detail === "number"
        ? clamp_editor_visible_lines(detail)
        : load_editor_visible_lines();
      set_visible_lines(next_visible);
      // 展示行数上限变小时同步收敛自动滚屏触发行
      set_auto_scroll_line((previous) => clamp_editor_auto_scroll_line(previous, next_visible));
    }
    function handle_auto_scroll_custom(event: Event) {
      const detail = (event as CustomEvent<number>).detail;
      set_auto_scroll_line(() => {
        const base_visible = load_editor_visible_lines();
        if (typeof detail === "number")
          return clamp_editor_auto_scroll_line(detail, base_visible);
        return load_editor_auto_scroll_line(undefined, base_visible);
      });
    }
    function handle_storage(event: StorageEvent) {
      if (event.key === EDITOR_VISIBLE_LINES_STORAGE_KEY) {
        const next_visible = load_editor_visible_lines();
        set_visible_lines(next_visible);
        set_auto_scroll_line((previous) => clamp_editor_auto_scroll_line(previous, next_visible));
      } else if (event.key === EDITOR_AUTO_SCROLL_LINE_STORAGE_KEY) {
        set_auto_scroll_line(load_editor_auto_scroll_line(undefined, load_editor_visible_lines()));
      }
    }
    window.addEventListener(EDITOR_VISIBLE_LINES_EVENT, handle_visible_custom);
    window.addEventListener(EDITOR_AUTO_SCROLL_LINE_EVENT, handle_auto_scroll_custom);
    window.addEventListener("storage", handle_storage);
    return () => {
      window.removeEventListener(EDITOR_VISIBLE_LINES_EVENT, handle_visible_custom);
      window.removeEventListener(EDITOR_AUTO_SCROLL_LINE_EVENT, handle_auto_scroll_custom);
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

  // 点击工具栏下拉外部或按 Esc 时关闭菜单
  useEffect(() => {
    if (!style_menu_open && !more_menu_open && !font_size_menu_open && !color_menu_open)
      return;
    function close_all_menus() {
      set_style_menu_open(false);
      set_more_menu_open(false);
      set_font_size_menu_open(false);
      set_color_menu_open(false);
    }
    function handle_mousedown(event: MouseEvent) {
      const target = event.target as Node | null;
      if (
        target &&
        (style_menu_ref.current?.contains(target) ||
          more_menu_ref.current?.contains(target) ||
          font_size_menu_ref.current?.contains(target) ||
          color_menu_ref.current?.contains(target))
      )
        return;
      close_all_menus();
    }
    function handle_keydown(event: KeyboardEvent) {
      if (event.key === "Escape")
        close_all_menus();
    }
    document.addEventListener("mousedown", handle_mousedown);
    document.addEventListener("keydown", handle_keydown);
    return () => {
      document.removeEventListener("mousedown", handle_mousedown);
      document.removeEventListener("keydown", handle_keydown);
    };
  }, [style_menu_open, more_menu_open, font_size_menu_open, color_menu_open]);

  // 切换工具栏折叠状态并持久化偏好
  function toggle_toolbar() {
    set_style_menu_open(false);
    set_more_menu_open(false);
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
      ShortcutWords.configure({
        get_words: () => shortcut_words_ref.current,
        run_tool: (tool_id: string) => key_action_ref.current(tool_id),
      }),
    ],
    [],
  );

  const editor = useEditor(
    {
      extensions: editor_extensions,
      // 兼容历史块级附件：载入前包裹进行内段落
      content: initial_content as unknown as JSONContent,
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

  // 绑定编辑器位图布局（初始化读取文档独立布局字段并响应更新）
  useEffect(() => {
    if (!editor)
      return;
    bind_bitmap_layout(editor, initial_bitmap_layout, (layout) => {
      on_bitmap_layout_change_ref.current?.(layout);
    });
    return () => unbind_bitmap_layout(editor);
  }, [editor]);

  // 输入法活跃时的自动滚屏：光标到达第 N 行、光标后当前文本块为空白时向下滚动一行
  useEffect(() => {
    if (!editor)
      return;
    const dom = editor.view.dom as HTMLElement;

    // 计算并执行一次自动滚屏判定
    function try_auto_scroll() {
      if (!editor)
        return;
      const composing = composing_ref.current || editor.view.composing;
      // 仅在输入法活跃编辑时触发自动滚屏
      if (!composing)
        return;
      const selection = editor.state.selection;
      // 仅处理折叠光标
      if (!selection.empty)
        return;
      const host = dom.closest(".editor-content-host") as HTMLElement | null;
      // 未找到编辑区滚动容器时跳过
      if (!host)
        return;
      const coords = editor.view.coordsAtPos(selection.from);
      const content_rect = dom.getBoundingClientRect();
      // 按编辑区行高计算光标在文档中的行号（四舍五入避免行边界浮点抖动，不受滚动位置影响）
      const line = compute_editor_line_number(coords.top - content_rect.top);
      const effective_line = clamp_editor_auto_scroll_line(auto_scroll_line, visible_lines);
      // 光标回到触发行以下时清空已滚行记录
      if (line < effective_line) {
        scrolled_lines_ref.current.clear();
        return;
      }
      const $from = editor.state.doc.resolve(selection.from);
      const after_cursor = $from.parent.textBetween(
        $from.parentOffset,
        $from.parent.content.size,
        undefined,
        "\ufffc",
      );
      // 光标后存在非空白内容时不自动滚屏
      if (after_cursor.trim() !== "")
        return;
      // 同一行只向下滚动一次
      if (scrolled_lines_ref.current.has(line))
        return;
      const max_scroll = Math.max(0, host.scrollHeight - host.clientHeight);
      if (max_scroll <= 0)
        return;
      host.scrollTop = Math.min(max_scroll, host.scrollTop + EDITOR_LINE_HEIGHT_PX);
      scrolled_lines_ref.current.add(line);
    }

    function handle_composition_start() {
      composing_ref.current = true;
    }

    function handle_composition_end() {
      composing_ref.current = false;
    }

    function handle_composition_update() {
      window.requestAnimationFrame(() => try_auto_scroll());
    }

    dom.addEventListener("compositionstart", handle_composition_start);
    dom.addEventListener("compositionupdate", handle_composition_update);
    dom.addEventListener("compositionend", handle_composition_end);
    editor.on("update", try_auto_scroll);
    editor.on("selectionUpdate", try_auto_scroll);
    return () => {
      dom.removeEventListener("compositionstart", handle_composition_start);
      dom.removeEventListener("compositionupdate", handle_composition_update);
      dom.removeEventListener("compositionend", handle_composition_end);
      editor.off("update", try_auto_scroll);
      editor.off("selectionUpdate", try_auto_scroll);
    };
  }, [editor, auto_scroll_line, visible_lines]);

  if (!editor)
    return <div className="editor-loading">编辑器准备中…</div>;

  // 附件上传后恢复编辑器焦点并确保存在可见文本光标
  function restore_editor_cursor_after_upload() {
    if (!editor || editor.isDestroyed)
      return;
    const { state, view } = editor;
    if (state.selection instanceof TextSelection) {
      editor.chain().focus().run();
      return;
    }
    const doc_size = state.doc.content.size;
    // 插入位图块后若文档末尾没有文本块，追加空段落承载光标
    if (state.selection.to >= doc_size) {
      editor.chain().focus().insertContentAt(doc_size, { type: "paragraph" }).run();
      editor.commands.focus("end");
      return;
    }
    const near_after = TextSelection.near(
      state.doc.resolve(Math.min(state.selection.to, doc_size)),
      1,
    );
    if (near_after instanceof TextSelection) {
      view.dispatch(state.tr.setSelection(near_after));
      editor.chain().focus().run();
      return;
    }
    const near_before = TextSelection.near(
      state.doc.resolve(Math.max(0, state.selection.from)),
      -1,
    );
    if (near_before instanceof TextSelection)
      view.dispatch(state.tr.setSelection(near_before));
    editor.chain().focus().run();
  }

  // 将图片/视频等特殊附件加入位图混排块（不存在则创建位图块）
  async function insert_special_assets(special_assets: AssetMeta[]) {
    if (!editor || special_assets.length === 0)
      return;
    // 复用文档内已有位图块，否则在光标位置创建新的位图块
    let target_block_id = "";
    editor.state.doc.descendants((node) => {
      if (!target_block_id && node.type.name === "bitmapMixedBlock" && typeof node.attrs.block_id === "string")
        target_block_id = node.attrs.block_id;
      return !target_block_id;
    });
    if (!target_block_id) {
      target_block_id = create_bitmap_id("block");
      editor
        .chain()
        .focus()
        .insertContent({ type: "bitmapMixedBlock", attrs: { block_id: target_block_id, text_blocks: [] } })
        .run();
    }
    const current_layout = get_editor_bitmap_layout(editor);
    const next_layout = await add_special_assets_to_layout(current_layout, target_block_id, special_assets);
    set_editor_bitmap_layout(editor, next_layout, true);
    // 上传完成后恢复编辑器焦点与可见文本光标
    restore_editor_cursor_after_upload();
    window.requestAnimationFrame(() => {
      if (!editor.isDestroyed)
        editor.chain().focus().run();
    });
  }

  // 选择本地文件并导入为附件节点（图片/视频进入位图混排，其余作为普通行内附件）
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
      const special_assets = bitmap_layout_enabled
        ? assets.filter((asset) => special_attachment_kind(asset.mime) !== null)
        : [];
      const regular_assets = assets.filter((asset) => !special_assets.includes(asset));
      if (special_assets.length > 0)
        await insert_special_assets(special_assets);
      if (regular_assets.length > 0) {
        // 插入普通附件节点（仅存哈希与显示属性，二进制由文档库附件目录托管）
        const nodes = regular_assets.map((asset) => ({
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
      }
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

  // 从快捷词面板插入内容或调用绑定的编辑器工具
  function insert_shortcut_word(word: ShortcutWord) {
    if (!editor)
      return;
    // 工具快捷词直接执行对应工具动作
    if (is_tool_shortcut_word(word)) {
      key_action_ref.current(word.tool_action);
      set_shortcut_picker_open(false);
      return;
    }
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
      case "paragraph":
        editor.chain().focus().setParagraph().run();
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

  // 判断工具在当前选区是否处于激活状态
  function is_tool_active(tool_id: string): boolean {
    if (!editor)
      return false;
    switch (tool_id) {
      case "paragraph":
        return editor.isActive("paragraph");
      case "heading1":
        return editor.isActive("heading", { level: 1 });
      case "heading2":
        return editor.isActive("heading", { level: 2 });
      case "heading3":
        return editor.isActive("heading", { level: 3 });
      case "bold":
        return editor.isActive("bold");
      case "italic":
        return editor.isActive("italic");
      case "underline":
        return editor.isActive("underline");
      case "strike":
        return editor.isActive("strike");
      case "highlight":
        return editor.isActive("highlight");
      case "inlineCode":
        return editor.isActive("code");
      case "link":
        return editor.isActive("link");
      case "bulletList":
        return editor.isActive("bulletList");
      case "orderedList":
        return editor.isActive("orderedList");
      case "blockquote":
        return editor.isActive("blockquote");
      case "codeBlock":
        return editor.isActive("codeBlock");
      case "shortcutWords":
        return shortcut_picker_open;
      default:
        return false;
    }
  }

  // 构造工具按钮提示（附带当前快捷键与导入状态）
  function tool_title(tool: EditorToolMeta): string {
    if (tool.id === "insertGallery" && inserting_gallery)
      return "导入图片中…";
    if (tool.id === "insertAttachment" && attaching)
      return "导入中…";
    const keys = action_keys.get(tool.id);
    return keys ? `${tool.title} (${format_keybinding(keys)})` : tool.title;
  }

  // 执行指定工具动作（工具栏与快捷词共用）
  function run_tool(tool_id: string): boolean {
    return key_action_ref.current(tool_id);
  }

  // 工具是否处于导入中状态
  function tool_busy(tool_id: string): boolean {
    return (
      (tool_id === "insertGallery" && inserting_gallery) ||
      (tool_id === "insertAttachment" && attaching)
    );
  }

  // 当前段落样式（用于正文样式下拉展示）
  const active_style_id = STYLE_TOOL_IDS.find((id) => is_tool_active(id)) ?? "paragraph";
  const active_style_tool = EDITOR_TOOL_MAP.get(active_style_id);
  // 当前选区文字样式（字号与文字颜色）
  const current_text_style = editor.getAttributes("textStyle") as {
    fontSize?: string | null;
    color?: string | null;
  };
  const current_font_size = typeof current_text_style.fontSize === "string" && current_text_style.fontSize
    ? current_text_style.fontSize
    : "";
  const current_font_size_label = (current_font_size || "15px").replace(/px$/i, "");
  const current_color = typeof current_text_style.color === "string" && current_text_style.color
    ? current_text_style.color
    : "";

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
      <div className="editor-toolbar editor-toolbar-yuque" role="toolbar" aria-label="编辑工具栏">
        <div className="toolbar-dropdown" ref={more_menu_ref}>
          <button
            type="button"
            className={`toolbar-button toolbar-dropdown-more${more_menu_open ? " toolbar-button-active" : ""}`}
            title="更多工具（清除格式 / 分隔线 / 快捷词 / 图集 / 插入附件 / 加密文本）"
            aria-haspopup="menu"
            aria-expanded={more_menu_open}
            data-toolbar-more-trigger="true"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              set_more_menu_open((previous) => !previous);
              set_style_menu_open(false);
              set_font_size_menu_open(false);
              set_color_menu_open(false);
            }}
          >
            <span>⋯ 更多</span>
            <span className="toolbar-dropdown-arrow">▾</span>
          </button>
          {more_menu_open && (
            <div className="toolbar-dropdown-menu" role="menu" aria-label="更多工具">
              {MORE_TOOLS.map((tool) => {
                const active = is_tool_active(tool.id);
                const busy = tool_busy(tool.id);
                return (
                  <button
                    key={tool.id}
                    type="button"
                    role="menuitem"
                    className={`toolbar-dropdown-item${active ? " toolbar-dropdown-item-active" : ""}${busy ? " toolbar-dropdown-item-busy" : ""}`}
                    title={tool_title(tool)}
                    data-tool-id={tool.id}
                    data-tool-label={tool.label}
                    disabled={busy}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      set_more_menu_open(false);
                      run_tool(tool.id);
                    }}
                  >
                    <span className="toolbar-dropdown-item-icon">{tool.icon}</span>
                    <span className="toolbar-dropdown-item-label">{tool.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div className="toolbar-divider" aria-hidden="true" />
        <div className="toolbar-group" role="group" aria-label="历史">
          {HISTORY_TOOLS.map((tool) => (
            <ToolbarToolButton
              key={tool.id}
              tool={tool}
              title={tool_title(tool)}
              active={is_tool_active(tool.id)}
              busy={tool_busy(tool.id)}
              on_click={() => run_tool(tool.id)}
            />
          ))}
        </div>
        <div className="toolbar-divider" aria-hidden="true" />
        <div className="toolbar-dropdown" ref={style_menu_ref}>
          <button
            type="button"
            className={`toolbar-dropdown-trigger${style_menu_open ? " toolbar-dropdown-trigger-open" : ""}`}
            title="段落样式（正文 / 标题）"
            aria-haspopup="menu"
            aria-expanded={style_menu_open}
            data-toolbar-style-trigger="true"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              set_style_menu_open((previous) => !previous);
              set_more_menu_open(false);
              set_font_size_menu_open(false);
              set_color_menu_open(false);
            }}
          >
            <span className="toolbar-dropdown-current">
              {active_style_tool?.icon}
              <span>{active_style_tool?.label || "正文"}</span>
            </span>
            <span className="toolbar-dropdown-arrow">▾</span>
          </button>
          {style_menu_open && (
            <div className="toolbar-dropdown-menu" role="menu" aria-label="段落样式">
              {STYLE_TOOLS.map((tool) => {
                const active = active_style_id === tool.id;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    className={`toolbar-dropdown-item${active ? " toolbar-dropdown-item-active" : ""}`}
                    title={tool_title(tool)}
                    data-tool-id={tool.id}
                    data-tool-label={tool.label}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      run_tool(tool.id);
                      set_style_menu_open(false);
                    }}
                  >
                    <span className="toolbar-dropdown-item-icon">{tool.icon}</span>
                    <span className="toolbar-dropdown-item-label">{tool.label}</span>
                    {active && <span className="toolbar-dropdown-check">✓</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div className="toolbar-divider" aria-hidden="true" />
        <div className="toolbar-group" role="group" aria-label="字号与文字颜色">
          <div className="toolbar-dropdown" ref={font_size_menu_ref}>
            <button
              type="button"
              className={`toolbar-dropdown-trigger toolbar-font-size-trigger${font_size_menu_open ? " toolbar-dropdown-trigger-open" : ""}`}
              title={`字号（当前 ${current_font_size_label}px）`}
              aria-haspopup="menu"
              aria-expanded={font_size_menu_open}
              data-toolbar-fontsize-trigger="true"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                set_font_size_menu_open((previous) => !previous);
                set_style_menu_open(false);
                set_more_menu_open(false);
                set_color_menu_open(false);
              }}
            >
              <span className="toolbar-font-size-symbol">A</span>
              <span className="toolbar-font-size-value">{current_font_size_label}</span>
              <span className="toolbar-dropdown-arrow">▾</span>
            </button>
            {font_size_menu_open && (
              <div className="toolbar-dropdown-menu toolbar-font-size-menu" role="menu" aria-label="字号">
                {FONT_SIZE_OPTIONS.map((option) => {
                  const active = option.value === null
                    ? current_font_size === ""
                    : current_font_size.toLowerCase() === option.value.toLowerCase();
                  return (
                    <button
                      key={option.value ?? "default"}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      className={`toolbar-dropdown-item toolbar-font-size-item${active ? " toolbar-dropdown-item-active" : ""}`}
                      title={option.value ? `字号 ${option.label}px` : "恢复默认字号"}
                      data-font-size={option.value ?? "default"}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        apply_text_style(editor, { fontSize: option.value });
                        set_font_size_menu_open(false);
                      }}
                    >
                      <span
                        className="toolbar-dropdown-item-label"
                        style={option.value ? { fontSize: option.value } : undefined}
                      >
                        {option.label}
                      </span>
                      {active && <span className="toolbar-dropdown-check">✓</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="toolbar-dropdown" ref={color_menu_ref}>
            <button
              type="button"
              className={`toolbar-dropdown-trigger toolbar-text-color-trigger${color_menu_open ? " toolbar-dropdown-trigger-open" : ""}`}
              title={`文字颜色（当前 ${current_color || "默认"}）`}
              aria-haspopup="menu"
              aria-expanded={color_menu_open}
              data-toolbar-color-trigger="true"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                set_color_menu_open((previous) => !previous);
                set_style_menu_open(false);
                set_more_menu_open(false);
                set_font_size_menu_open(false);
              }}
            >
              <span className="toolbar-text-color-symbol">
                <span
                  className="toolbar-text-color-letter"
                  style={{ color: current_color || "var(--color-ink)" }}
                >
                  A
                </span>
                <span
                  className="toolbar-text-color-bar"
                  style={{ background: current_color || "var(--color-ink)" }}
                />
              </span>
              <span className="toolbar-dropdown-arrow">▾</span>
            </button>
            {color_menu_open && (
              <div className="toolbar-dropdown-menu toolbar-color-menu" role="menu" aria-label="文字颜色">
                {TEXT_COLOR_OPTIONS.map((option) => {
                  const active = option.value === null
                    ? current_color === ""
                    : current_color.toLowerCase() === option.value.toLowerCase();
                  return (
                    <button
                      key={option.value ?? "default"}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      className={`toolbar-color-item${active ? " toolbar-color-item-active" : ""}`}
                      title={option.value ? `文字颜色：${option.label}` : "恢复默认文字颜色"}
                      data-text-color={option.value ?? "default"}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        apply_text_style(editor, { color: option.value });
                        set_color_menu_open(false);
                      }}
                    >
                      {option.value === null ? (
                        <span className="toolbar-color-default">默认</span>
                      ) : (
                        <span className="toolbar-color-dot" style={{ background: option.value }} />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        <div className="toolbar-divider" aria-hidden="true" />
        <div className="toolbar-group" role="group" aria-label="文本格式">
          {FORMAT_TOOLS.map((tool) => (
            <ToolbarToolButton
              key={tool.id}
              tool={tool}
              title={tool_title(tool)}
              active={is_tool_active(tool.id)}
              busy={tool_busy(tool.id)}
              on_click={() => run_tool(tool.id)}
            />
          ))}
        </div>
        <div className="toolbar-divider" aria-hidden="true" />
        <div className="toolbar-group" role="group" aria-label="列表与块">
          {BLOCK_TOOLS.map((tool) => (
            <ToolbarToolButton
              key={tool.id}
              tool={tool}
              title={tool_title(tool)}
              active={is_tool_active(tool.id)}
              busy={tool_busy(tool.id)}
              on_click={() => run_tool(tool.id)}
            />
          ))}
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
              {shortcut_words.map((word) => {
                const tool_meta =
                  word.kind === "tool" ? EDITOR_TOOL_MAP.get(word.tool_action) : undefined;
                return (
                  <button
                    key={word.id}
                    type="button"
                    className="shortcut-picker-item"
                    data-shortcut-kind={word.kind || "text"}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => insert_shortcut_word(word)}
                    title={
                      word.description ||
                      (tool_meta ? `调用工具：${tool_meta.label}` : word.content)
                    }
                  >
                    <span className="shortcut-picker-trigger">{word.trigger}</span>
                    {tool_meta ? (
                      <span className="shortcut-picker-tool">
                        {tool_meta.icon}
                        <span>{tool_meta.label}</span>
                      </span>
                    ) : (
                      <span className="shortcut-picker-content">
                        {word.content.length > 48 ? `${word.content.slice(0, 48)}…` : word.content}
                      </span>
                    )}
                  </button>
                );
              })}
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
