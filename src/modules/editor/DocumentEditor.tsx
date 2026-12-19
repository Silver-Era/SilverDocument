import { useCallback, useEffect, useRef, useState } from "react";
import { parse_app_error } from "../../shared/ipc/error";
import type { ProseMirrorDoc } from "../../shared/ipc/types";
import RichTextEditor from "./RichTextEditor";
import "./DocumentEditor.css";

// 自动保存防抖时间（毫秒）
const AUTO_SAVE_DELAY = 800;

interface DocumentEditorProps {
  initial_title: string;
  initial_content: ProseMirrorDoc;
  title_placeholder?: string;
  on_persist: (title: string, content: ProseMirrorDoc) => Promise<void>;
}

// 文档 / 小记通用编辑器：标题 + 富文本 + 自动保存与手动保存
export default function DocumentEditor({
  initial_title,
  initial_content,
  title_placeholder = "未命名文档",
  on_persist,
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

  // 最新标题与正文引用，供保存逻辑读取
  const title_ref = useRef(initial_title);
  const content_ref = useRef(initial_content);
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
    mark_dirty();
  }

  // 编辑正文
  function handle_content_change(content: ProseMirrorDoc) {
    content_ref.current = content;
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
    try {
      await on_persist_ref.current(pending_title, pending_content);
      // 保存期间若用户继续编辑则保留脏标记
      if (title_ref.current === pending_title && content_ref.current === pending_content) {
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
        void on_persist_ref.current(title_ref.current, content_ref.current);
    };
  }, []);

  // 监听 Ctrl+S 手动保存
  useEffect(() => {
    function handle_keydown(event: KeyboardEvent) {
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
      <RichTextEditor initial_content={initial_content} on_change={handle_content_change} />
    </div>
  );
}
