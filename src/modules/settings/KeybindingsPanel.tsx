import { useEffect, useMemo, useState } from "react";
import { parse_app_error } from "../../shared/ipc/error";
import {
  keybinding_list,
  keybinding_reset,
  keybinding_update,
} from "../../shared/ipc/keybinding";
import type { Keybinding } from "../../shared/ipc/types";
import {
  DEFAULT_KEYBINDINGS,
  KEYBINDING_ACTION_META,
  event_to_keybinding,
  format_keybinding,
  type KeybindingActionMeta,
} from "../../shared/utils/keybindings";
import "./KeybindingsPanel.css";

// 按分组归并动作元数据
function group_bindings_meta(): { name: string; items: KeybindingActionMeta[] }[] {
  const groups: { name: string; items: KeybindingActionMeta[] }[] = [];
  for (const meta of KEYBINDING_ACTION_META) {
    const last = groups[groups.length - 1];
    if (!last || last.name !== meta.group)
      groups.push({ name: meta.group, items: [meta] });
    else
      last.items.push(meta);
  }
  return groups;
}

// 快捷键设置面板：展示全部动作、按键录制修改与恢复默认
export default function KeybindingsPanel() {
  const [bindings, set_bindings] = useState<Keybinding[]>(DEFAULT_KEYBINDINGS);
  // 正在录制按键的动作标识
  const [recording_action, set_recording_action] = useState<string | null>(null);
  const [busy, set_busy] = useState(false);
  const [error, set_error] = useState<string | null>(null);
  const [loaded, set_loaded] = useState(false);

  const groups = useMemo(() => group_bindings_meta(), []);
  // 动作 → 当前键位
  const keys_map = useMemo(
    () => new Map(bindings.map((item) => [item.action, item.keys])),
    [bindings],
  );

  // 加载当前快捷键配置
  async function refresh_bindings() {
    try {
      const list = await keybinding_list();
      set_bindings(Array.isArray(list) && list.length > 0 ? list : DEFAULT_KEYBINDINGS);
      set_error(null);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_loaded(true);
    }
  }

  useEffect(() => {
    void refresh_bindings();
  }, []);

  // 录制按键：捕获新一轮全局键盘事件并保存
  useEffect(() => {
    if (!recording_action)
      return;
    function handle_keydown(event: KeyboardEvent) {
      if (!recording_action)
        return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat)
        return;
      // 单独按 Esc 取消录制
      if (
        event.key === "Escape" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        set_recording_action(null);
        set_error(null);
        return;
      }
      if (busy)
        return;
      const keys = event_to_keybinding(event);
      // 仅按下修饰键时继续等待主键
      if (!keys)
        return;
      set_busy(true);
      set_error(null);
      keybinding_update([{ action: recording_action, keys }])
        .then((list) => {
          set_bindings(Array.isArray(list) && list.length > 0 ? list : DEFAULT_KEYBINDINGS);
          set_recording_action(null);
        })
        .catch((err) => {
          set_error(parse_app_error(err).message);
        })
        .finally(() => {
          set_busy(false);
        });
    }
    window.addEventListener("keydown", handle_keydown, true);
    return () => window.removeEventListener("keydown", handle_keydown, true);
  }, [recording_action, busy]);

  // 恢复默认快捷键
  async function handle_reset() {
    if (!window.confirm("确定将全部编辑器快捷键恢复为默认键位？"))
      return;
    set_busy(true);
    set_error(null);
    try {
      const list = await keybinding_reset();
      set_bindings(Array.isArray(list) && list.length > 0 ? list : DEFAULT_KEYBINDINGS);
      set_recording_action(null);
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_busy(false);
    }
  }

  // 正在录制的动作名称
  const recording_meta = recording_action
    ? KEYBINDING_ACTION_META.find((item) => item.action === recording_action) ?? null
    : null;

  return (
    <div className="panel-card keybindings-panel">
      <div className="keybindings-head">
        <h2>编辑快捷键</h2>
        <div className="keybindings-head-actions">
          <button
            type="button"
            className="button-secondary"
            onClick={() => void refresh_bindings()}
            disabled={busy}
          >
            刷新
          </button>
          <button
            type="button"
            className="button-secondary"
            onClick={() => void handle_reset()}
            disabled={busy}
          >
            恢复默认
          </button>
        </div>
      </div>
      <p className="muted-text">
        点击「修改」后直接按下新的组合键即可保存（Esc 取消）。修改后旧键位会自动失效；若按键与其他动作冲突会给出提示。文档保存 Ctrl+S 与快捷词触发不受此处影响。
      </p>
      {recording_meta && (
        <div className="keybinding-recording" role="status">
          <span>
            正在为「{recording_meta.label}」录制快捷键，请按下新的组合键…
          </span>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              set_recording_action(null);
              set_error(null);
            }}
            disabled={busy}
          >
            取消录制
          </button>
        </div>
      )}
      {error && <p className="error-text keybinding-error">{error}</p>}
      {!loaded ? (
        <p className="muted-text">正在加载快捷键配置…</p>
      ) : (
        <div className="keybinding-groups">
          {groups.map((group) => (
            <section className="keybinding-group" key={group.name}>
              <h3>{group.name}</h3>
              <div className="keybinding-list">
                {group.items.map((meta) => {
                  const keys = keys_map.get(meta.action) ?? meta.default_keys;
                  const customized = keys !== meta.default_keys;
                  const is_recording = recording_action === meta.action;
                  return (
                    <div
                      className={`keybinding-row${is_recording ? " keybinding-row-recording" : ""}`}
                      key={meta.action}
                    >
                      <div className="keybinding-info">
                        <strong>{meta.label}</strong>
                        <span>{meta.description}</span>
                      </div>
                      <kbd
                        className="keybinding-keys"
                        title={
                          customized
                            ? `默认键位：${format_keybinding(meta.default_keys)}`
                            : "默认键位"
                        }
                      >
                        {is_recording ? "等待按键…" : format_keybinding(keys)}
                      </kbd>
                      <span className={`keybinding-tag${customized ? " keybinding-tag-custom" : ""}`}>
                        {customized ? "自定义" : "默认"}
                      </span>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => {
                          set_error(null);
                          set_recording_action(is_recording ? null : meta.action);
                        }}
                        disabled={busy}
                      >
                        {is_recording ? "取消" : "修改"}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
