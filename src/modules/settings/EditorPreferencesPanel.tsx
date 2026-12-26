import { useState } from "react";
import {
  DEFAULT_EDITOR_AUTO_SCROLL_LINE,
  DEFAULT_EDITOR_VISIBLE_LINES,
  MAX_EDITOR_VISIBLE_LINES,
  MIN_EDITOR_AUTO_SCROLL_LINE,
  MIN_EDITOR_VISIBLE_LINES,
  clamp_editor_auto_scroll_line,
  clamp_editor_visible_lines,
  load_editor_auto_scroll_line,
  load_editor_visible_lines,
  save_editor_auto_scroll_line,
  save_editor_visible_lines,
} from "../editor/editor_preferences";
import "./EditorPreferencesPanel.css";

// 设置页编辑体验面板：屏幕展示行数上限与输入法活跃时的自动滚屏触发行
export default function EditorPreferencesPanel() {
  const [visible_lines, set_visible_lines] = useState<number>(() =>
    load_editor_visible_lines(),
  );
  // 自动滚屏触发行（光标到达该行且正在输入时向下滚动一行）
  const [auto_scroll_line, set_auto_scroll_line] = useState<number>(() =>
    load_editor_auto_scroll_line(undefined, load_editor_visible_lines()),
  );

  // 更新并持久化屏幕展示行数上限
  function apply_lines(next_value: number) {
    const clamped = clamp_editor_visible_lines(next_value);
    const saved = save_editor_visible_lines(clamped);
    set_visible_lines(saved);
    // 屏幕展示行数上限变小时同步收敛自动滚屏触发行
    const next_auto = clamp_editor_auto_scroll_line(auto_scroll_line, saved);
    if (next_auto !== auto_scroll_line) {
      const saved_auto = save_editor_auto_scroll_line(next_auto, undefined, saved);
      set_auto_scroll_line(saved_auto);
    }
  }

  // 更新并持久化自动滚屏触发行
  function apply_auto_scroll(next_value: number) {
    const saved = save_editor_auto_scroll_line(next_value, undefined, visible_lines);
    set_auto_scroll_line(saved);
  }

  // 恢复默认屏幕展示行数上限
  function handle_reset_lines() {
    apply_lines(DEFAULT_EDITOR_VISIBLE_LINES);
  }

  // 恢复默认自动滚屏触发行
  function handle_reset_auto_scroll() {
    apply_auto_scroll(Math.min(DEFAULT_EDITOR_AUTO_SCROLL_LINE, visible_lines));
  }

  return (
    <div className="panel-card editor-preferences-panel" data-editor-preferences="true">
      <h2>编辑体验</h2>
      <div className="editor-pref-row">
        <div className="editor-pref-label">
          <strong>屏幕可展示行数上限</strong>
          <span>
            文档与小记编辑区固定展示指定行数的正文视野；超过该行数后才在编辑区内滚动，避免输入几行就自动滚屏。
          </span>
        </div>
        <div className="editor-pref-control">
          <input
            type="range"
            min={MIN_EDITOR_VISIBLE_LINES}
            max={MAX_EDITOR_VISIBLE_LINES}
            step={1}
            value={visible_lines}
            aria-label="屏幕可展示行数上限滑块"
            onChange={(event) => apply_lines(Number(event.target.value))}
          />
          <input
            type="number"
            className="editor-pref-number"
            min={MIN_EDITOR_VISIBLE_LINES}
            max={MAX_EDITOR_VISIBLE_LINES}
            step={1}
            value={visible_lines}
            aria-label="屏幕可展示行数上限"
            onChange={(event) => apply_lines(Number(event.target.value))}
          />
          <span className="editor-pref-unit">行</span>
        </div>
      </div>
      <div className="editor-pref-row">
        <div className="editor-pref-label">
          <strong>编辑光标位于第 N 行时自动滚屏</strong>
          <span>
            仅当输入法处于活跃编辑状态且光标后为空白时生效：光标到达第 N 行后编辑区每次向下滚动一行，保持在视野内。
          </span>
        </div>
        <div className="editor-pref-control">
          <input
            type="range"
            min={MIN_EDITOR_AUTO_SCROLL_LINE}
            max={visible_lines}
            step={1}
            value={auto_scroll_line}
            aria-label="自动滚屏触发行滑块"
            onChange={(event) => apply_auto_scroll(Number(event.target.value))}
          />
          <input
            type="number"
            className="editor-pref-number"
            min={MIN_EDITOR_AUTO_SCROLL_LINE}
            max={visible_lines}
            step={1}
            value={auto_scroll_line}
            aria-label="自动滚屏触发行"
            onChange={(event) => apply_auto_scroll(Number(event.target.value))}
          />
          <span className="editor-pref-unit">行</span>
        </div>
      </div>
      <div className="editor-pref-footer">
        <span className="muted-text">
          当前设置：屏幕展示上限 {visible_lines} 行（{MIN_EDITOR_VISIBLE_LINES}–{MAX_EDITOR_VISIBLE_LINES} 行） · 第 {auto_scroll_line} 行自动滚屏（1–{visible_lines} 行）
        </span>
        <span className="editor-pref-reset-actions">
          <button
            type="button"
            className="button-secondary"
            onClick={handle_reset_auto_scroll}
            disabled={auto_scroll_line === Math.min(DEFAULT_EDITOR_AUTO_SCROLL_LINE, visible_lines)}
          >
            恢复默认触发行
          </button>
          <button
            type="button"
            className="button-secondary"
            onClick={handle_reset_lines}
            disabled={visible_lines === DEFAULT_EDITOR_VISIBLE_LINES}
          >
            恢复默认（{DEFAULT_EDITOR_VISIBLE_LINES} 行）
          </button>
        </span>
      </div>
    </div>
  );
}
