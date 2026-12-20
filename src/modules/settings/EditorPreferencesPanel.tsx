import { useState } from "react";
import {
  DEFAULT_EDITOR_VISIBLE_LINES,
  MAX_EDITOR_VISIBLE_LINES,
  MIN_EDITOR_VISIBLE_LINES,
  clamp_editor_visible_lines,
  load_editor_visible_lines,
  save_editor_visible_lines,
} from "../editor/editor_preferences";
import "./EditorPreferencesPanel.css";

// 设置页编辑体验面板：自定义编辑模式下同时显示的正文行数
export default function EditorPreferencesPanel() {
  const [visible_lines, set_visible_lines] = useState<number>(() =>
    load_editor_visible_lines(),
  );

  // 更新并持久化显示行数
  function apply_lines(next_value: number) {
    const clamped = clamp_editor_visible_lines(next_value);
    const saved = save_editor_visible_lines(clamped);
    set_visible_lines(saved);
  }

  // 恢复默认行数
  function handle_reset() {
    apply_lines(DEFAULT_EDITOR_VISIBLE_LINES);
  }

  return (
    <div className="panel-card editor-preferences-panel" data-editor-preferences="true">
      <h2>编辑体验</h2>
      <div className="editor-pref-row">
        <div className="editor-pref-label">
          <strong>编辑模式下同时显示行数</strong>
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
            aria-label="同时显示行数滑块"
            onChange={(event) => apply_lines(Number(event.target.value))}
          />
          <input
            type="number"
            className="editor-pref-number"
            min={MIN_EDITOR_VISIBLE_LINES}
            max={MAX_EDITOR_VISIBLE_LINES}
            step={1}
            value={visible_lines}
            aria-label="同时显示行数"
            onChange={(event) => apply_lines(Number(event.target.value))}
          />
          <span className="editor-pref-unit">行</span>
        </div>
      </div>
      <div className="editor-pref-footer">
        <span className="muted-text">
          当前设置：同时显示 {visible_lines} 行（可选范围 {MIN_EDITOR_VISIBLE_LINES}–{MAX_EDITOR_VISIBLE_LINES} 行）
        </span>
        <button
          type="button"
          className="button-secondary"
          onClick={handle_reset}
          disabled={visible_lines === DEFAULT_EDITOR_VISIBLE_LINES}
        >
          恢复默认（{DEFAULT_EDITOR_VISIBLE_LINES} 行）
        </button>
      </div>
    </div>
  );
}
