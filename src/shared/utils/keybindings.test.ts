import { describe, expect, it } from "vitest";
import {
  DEFAULT_KEYBINDINGS,
  KEYBINDING_ACTION_META,
  MANAGED_DEFAULT_KEYS,
  build_keybinding_map,
  event_to_keybinding,
  format_keybinding,
} from "./keybindings";

// 构造键盘事件测试数据
function key_event(
  key: string,
  code: string,
  modifiers: Partial<Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">> = {},
): Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"> {
  return {
    key,
    code,
    ctrlKey: modifiers.ctrlKey ?? false,
    metaKey: modifiers.metaKey ?? false,
    altKey: modifiers.altKey ?? false,
    shiftKey: modifiers.shiftKey ?? false,
  };
}

describe("format_keybinding", () => {
  it("formats canonical keys into readable shortcut labels", () => {
    expect(format_keybinding("Mod-Shift-b")).toBe("Ctrl+Shift+B");
    expect(format_keybinding("Mod-Alt-1")).toBe("Ctrl+Alt+1");
    expect(format_keybinding("Mod-Shift-8")).toBe("Ctrl+Shift+8");
    expect(format_keybinding("Mod-Alt-enter")).toBe("Ctrl+Alt+Enter");
    expect(format_keybinding("Mod-slash")).toBe("Ctrl+/");
    expect(format_keybinding("")).toBe("未设置");
  });
});

describe("event_to_keybinding", () => {
  it("maps ctrl and shift combinations to canonical keys", () => {
    expect(event_to_keybinding(key_event("B", "KeyB", { ctrlKey: true, shiftKey: true }))).toBe(
      "Mod-Shift-b",
    );
    expect(event_to_keybinding(key_event("b", "KeyB", { ctrlKey: true }))).toBe("Mod-b");
    // Shift+8 的 key 为 "*"，应使用物理键码还原为数字
    expect(event_to_keybinding(key_event("*", "Digit8", { ctrlKey: true, shiftKey: true }))).toBe(
      "Mod-Shift-8",
    );
    expect(event_to_keybinding(key_event("Enter", "Enter", { ctrlKey: true, altKey: true }))).toBe(
      "Mod-Alt-enter",
    );
  });

  it("returns null for pure modifier keys and unsupported keys", () => {
    expect(event_to_keybinding(key_event("Control", "ControlLeft", { ctrlKey: true }))).toBeNull();
    expect(event_to_keybinding(key_event("Shift", "ShiftLeft", { shiftKey: true }))).toBeNull();
    expect(event_to_keybinding(key_event("Dead", "Unknown"))).toBeNull();
  });
});

describe("keybinding metadata", () => {
  it("keeps defaults aligned with action metadata and includes new actions", () => {
    expect(DEFAULT_KEYBINDINGS).toHaveLength(KEYBINDING_ACTION_META.length);
    const actions = new Set(DEFAULT_KEYBINDINGS.map((item) => item.action));
    expect(actions.has("insertGallery")).toBe(true);
    expect(actions.has("insertAttachment")).toBe(true);
    expect(actions.has("encryptText")).toBe(true);
    expect(MANAGED_DEFAULT_KEYS.has("mod-shift-g")).toBe(true);
  });

  it("builds a lowercase lookup map from bindings", () => {
    const map = build_keybinding_map([
      { action: "bold", keys: "Mod-Alt-b" },
      { action: "italic", keys: "Mod-i" },
    ]);
    expect(map.get("mod-alt-b")).toBe("bold");
    expect(map.get("mod-i")).toBe("italic");
    expect(map.has("mod-b")).toBe(false);
  });
});
