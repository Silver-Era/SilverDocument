import { useEffect, useState } from "react";
import { parse_app_error } from "../../shared/ipc/error";
import {
  shortcut_word_create,
  shortcut_word_delete,
  shortcut_word_list,
  shortcut_word_update,
} from "../../shared/ipc/shortcut";
import type { ShortcutWord } from "../../shared/ipc/types";
import "./ShortcutWordsPanel.css";

// 快捷词设置面板：管理触发词与预定义内容
export default function ShortcutWordsPanel() {
  const [words, set_words] = useState<ShortcutWord[]>([]);
  // 正在编辑的快捷词 ID（空表示新建）
  const [editing_id, set_editing_id] = useState<string | null>(null);
  // 表单字段
  const [trigger, set_trigger] = useState("");
  const [content, set_content] = useState("");
  const [description, set_description] = useState("");
  // 操作状态与错误提示
  const [busy, set_busy] = useState(false);
  const [error, set_error] = useState<string | null>(null);
  const [loaded, set_loaded] = useState(false);

  // 加载快捷词列表
  async function refresh_words() {
    try {
      const list = await shortcut_word_list();
      set_words(Array.isArray(list) ? list : []);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_loaded(true);
    }
  }

  useEffect(() => {
    void refresh_words();
  }, []);

  // 重置表单为新建状态
  function reset_form() {
    set_editing_id(null);
    set_trigger("");
    set_content("");
    set_description("");
    set_error(null);
  }

  // 进入编辑状态
  function begin_edit(word: ShortcutWord) {
    set_editing_id(word.id);
    set_trigger(word.trigger);
    set_content(word.content);
    set_description(word.description);
    set_error(null);
  }

  // 保存新建或编辑的快捷词
  async function handle_submit() {
    if (!trigger.trim()) {
      set_error("请填写触发词");
      return;
    }
    if (!content.trim()) {
      set_error("请填写预定义内容");
      return;
    }
    set_busy(true);
    set_error(null);
    try {
      if (editing_id) {
        await shortcut_word_update(editing_id, {
          trigger: trigger.trim(),
          content,
          description,
        });
      } else {
        await shortcut_word_create(trigger.trim(), content, description);
      }
      reset_form();
      await refresh_words();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 删除快捷词
  async function handle_delete(word: ShortcutWord) {
    if (!window.confirm(`确定删除快捷词「${word.trigger}」？`))
      return;
    set_busy(true);
    set_error(null);
    try {
      await shortcut_word_delete(word.id);
      if (editing_id === word.id)
        reset_form();
      await refresh_words();
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  return (
    <div className="panel-card shortcut-words-panel">
      <h2>快捷词</h2>
      <p className="muted-text">
        定义「触发词 → 预定义内容」，在文档编辑器中输入触发词后按空格 / Tab / 回车即可自动展开；也可点击编辑器工具栏「快捷词」快速插入。多行内容会保留为换行。
      </p>
      <div className="shortcut-form">
        <div className="shortcut-form-row">
          <label className="shortcut-form-field shortcut-form-trigger">
            <span>触发词</span>
            <input
              type="text"
              value={trigger}
              onChange={(event) => set_trigger(event.target.value)}
              placeholder="如：;sig"
              disabled={busy}
            />
          </label>
          <label className="shortcut-form-field shortcut-form-description">
            <span>说明（可选）</span>
            <input
              type="text"
              value={description}
              onChange={(event) => set_description(event.target.value)}
              placeholder="如：邮件署名"
              disabled={busy}
            />
          </label>
        </div>
        <label className="shortcut-form-field">
          <span>预定义内容</span>
          <textarea
            rows={3}
            value={content}
            onChange={(event) => set_content(event.target.value)}
            placeholder="输入触发后要打出的内容，支持多行"
            disabled={busy}
          />
        </label>
        <div className="shortcut-form-actions">
          <button
            type="button"
            className="button-primary"
            onClick={() => void handle_submit()}
            disabled={busy || !trigger.trim() || !content.trim()}
          >
            {editing_id ? "保存快捷词" : "添加快捷词"}
          </button>
          {editing_id && (
            <button
              type="button"
              className="button-secondary"
              onClick={reset_form}
              disabled={busy}
            >
              取消编辑
            </button>
          )}
          {error && <span className="error-text">{error}</span>}
        </div>
      </div>
      <div className="shortcut-word-list">
        {!loaded ? (
          <p className="muted-text">正在加载快捷词…</p>
        ) : words.length === 0 ? (
          <p className="muted-text">尚未定义快捷词。</p>
        ) : (
          words.map((word) => (
            <div key={word.id} className="shortcut-word-row">
              <div className="shortcut-word-main">
                <span className="shortcut-word-trigger">{word.trigger}</span>
                {word.description && (
                  <span className="shortcut-word-description">{word.description}</span>
                )}
                <pre className="shortcut-word-content">{word.content}</pre>
              </div>
              <div className="shortcut-word-actions">
                <button
                  type="button"
                  className="text-button"
                  onClick={() => begin_edit(word)}
                  disabled={busy}
                >
                  编辑
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => void handle_delete(word)}
                  disabled={busy}
                >
                  删除
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
