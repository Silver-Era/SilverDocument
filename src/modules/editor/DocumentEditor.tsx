import { useCallback, useEffect, useRef, useState } from "react";
import { parse_app_error } from "../../shared/ipc/error";
import type { ContentStats, ProseMirrorDoc } from "../../shared/ipc/types";
import { count_content, format_count } from "../../shared/utils/stats";
import RichTextEditor from "./RichTextEditor";
import "./DocumentEditor.css";

// 自动保存防抖时间（毫秒）
const AUTO_SAVE_DELAY = 800;

interface DocumentEditorProps {
  initial_title: string;
  initial_content: ProseMirrorDoc;
  title_placeholder?: string;
  // 位图混排布局（仅文档启用）
  initial_bitmap_layout?: unknown;
  bitmap_layout_enabled?: boolean;
  on_persist: (title: string, content: ProseMirrorDoc, bitmap_layout?: unknown) => Promise<void>;
  // 编辑草稿变化回调（供外部在转入等操作前先落盘最新内容）
  on_draft_change?: (title: string, content: ProseMirrorDoc) => void;
}

// 文档 / 小记通用编辑器：标题 + 富文本 + 自动保存与手动保存
export default function DocumentEditor({
  initial_title,
  initial_content,
  title_placeholder = "未命名文档",
  initial_bitmap_layout,
  bitmap_layout_enabled = false,
  on_persist,
  on_draft_change,
}: DocumentEditorProps) {
  // 标题受控状态
  const [title, set_title] = useState(initial_title);
  // 是否有未保存更改
  const [dirty, set_dirty] = useState(false);
  // 变更版本号，用于重置自动保存计时器
  const [change_version, set_change_version] = useState(0);
  // 是否正在保存
  const [saving, set_saving] = useState(false);
  // 上次保存成功时间
  const [saved_at, set_saved_at] = useState<string | null>(null);
  // 保存错误
  const [error, set_error] = useState<string | null>(null);
  // 正文字数与字符数（实时随编辑更新）
  const [content_stats, set_content_stats] = useState<ContentStats>(() =>
    count_content(initial_content),
  );

  // 最新标题、正文与位图布局引用，供保存逻辑读取
  const title_ref = useRef(initial_title);
  const content_ref = useRef(initial_content);
  const bitmap_layout_ref = useRef<unknown>(initial_bitmap_layout);
  const dirty_ref = useRef(false);
  const saving_ref = useRef(false);
  const on_persist_ref = useRef(on_persist);
  on_persist_ref.current = on_persist;

  // 标记内容变脏并重置自动保存计时
  function mark_dirty() {
    dirty_ref.current = true;
    set_dirty(true);
    set_change_version((value) => value + 1);
  }

  // 编辑标题
  function handle_title_change(value: string) {
    set_title(value);
    title_ref.current = value;
    on_draft_change?.(value, content_ref.current);
    mark_dirty();
  }

  // 编辑正文
  function handle_content_change(content: ProseMirrorDoc) {
    content_ref.current = content;
    set_content_stats(count_content(content));
    on_draft_change?.(title_ref.current, content);
    mark_dirty();
  }

  // 编辑特殊附件位图布局（拖拽/缩放/合并/文字块）
  function handle_bitmap_layout_change(layout: unknown) {
    bitmap_layout_ref.current = layout;
    mark_dirty();
  }

  // 执行保存
  const perform_save = useCallback(async () => {
    // 已有保存进行中或无变更时跳过
    if (saving_ref.current || !dirty_ref.current)
      return;
    saving_ref.current = true;
    set_saving(true);
    set_error(null);
    const pending_title = title_ref.current;
    const pending_content = content_ref.current;
    const pending_layout = bitmap_layout_ref.current;
    try {
      await on_persist_ref.current(pending_title, pending_content, pending_layout);
      // 保存期间若用户继续编辑则保留脏标记
      if (
        title_ref.current === pending_title &&
        content_ref.current === pending_content &&
        bitmap_layout_ref.current === pending_layout
      ) {
        dirty_ref.current = false;
        set_dirty(false);
      }
      set_saved_at(new Date().toLocaleTimeString());
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      saving_ref.current = false;
      set_saving(false);
    }
  }, []);

  // 防抖自动保存
  useEffect(() => {
    if (!dirty)
      return;
    const timer = window.setTimeout(() => {
      void perform_save();
    }, AUTO_SAVE_DELAY);
    return () => window.clearTimeout(timer);
  }, [dirty, change_version, perform_save]);

  // 组件卸载时尝试保存未落盘更改
  useEffect(() => {
    return () => {
      if (dirty_ref.current)
        void on_persist_ref.current(title_ref.current, content_ref.current, bitmap_layout_ref.current);
    };
  }, []);

  // 监听 Ctrl+S 手动保存
  useEffect(() => {
    function handle_keydown(event: KeyboardEvent) {
      // 已被编辑器快捷键消费的事件不再触发保存
      if (event.defaultPrevented)
        return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void perform_save();
      }
    }
    window.addEventListener("keydown", handle_keydown);
    return () => window.removeEventListener("keydown", handle_keydown);
  }, [perform_save]);

  return (
    <div className="document-editor">
      <div className="document-editor-head">
        <input
          type="text"
          className="document-title-input"
          value={title}
          placeholder={title_placeholder}
          onChange={(event) => handle_title_change(event.target.value)}
        />
        <div className="document-save-bar">
          <span className="save-status" data-dirty={dirty}>
            {error
              ? `保存失败：${error}`
              : saving
                ? "保存中…"
                : dirty
                  ? "有未保存更改"
                  : saved_at
                    ? `已保存 ${saved_at}`
                    : "已同步"}
          </span>
          <button
            type="button"
            className="button-secondary"
            onClick={() => void perform_save()}
            disabled={!dirty || saving}
          >
            保存 (Ctrl+S)
          </button>
        </div>
      </div>
      <RichTextEditor
        initial_content={initial_content}
        on_change={handle_content_change}
        initial_bitmap_layout={initial_bitmap_layout}
        bitmap_layout_enabled={bitmap_layout_enabled}
        on_bitmap_layout_change={handle_bitmap_layout_change}
      />
      <div className="document-stats-bar" aria-label="文档字数统计">
        <span className="document-stat-item" title="按中文逐字、连续英文与数字逐词统计">
          字数 <strong>{format_count(content_stats.word_count)}</strong>
        </span>
        <span className="document-stat-item" title="不含空白字符的字符总数">
          字符 <strong>{format_count(content_stats.char_count)}</strong>
        </span>
      </div>
    </div>
  );
}
