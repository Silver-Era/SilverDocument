import type { Editor } from "@tiptap/core";
import { useSyncExternalStore } from "react";
import {
  create_empty_bitmap_layout,
  normalize_bitmap_layout,
  type BitmapDocumentLayout,
} from "./bitmap_layout";

// 每个编辑器实例对应的位图布局绑定
interface BitmapLayoutBinding {
  layout: BitmapDocumentLayout;
  listeners: Set<() => void>;
  on_change: ((layout: BitmapDocumentLayout) => void) | null;
}

const bindings = new WeakMap<Editor, BitmapLayoutBinding>();

// 获取编辑器布局绑定
function ensure_binding(editor: Editor): BitmapLayoutBinding {
  let binding = bindings.get(editor);
  if (!binding) {
    binding = {
      layout: create_empty_bitmap_layout(),
      listeners: new Set(),
      on_change: null,
    };
    bindings.set(editor, binding);
  }
  return binding;
}

// 绑定编辑器位图布局（编辑器创建时调用一次）
export function bind_bitmap_layout(
  editor: Editor,
  raw_layout: unknown,
  on_change?: ((layout: BitmapDocumentLayout) => void) | null,
): BitmapDocumentLayout {
  const binding = ensure_binding(editor);
  binding.layout = normalize_bitmap_layout(raw_layout);
  binding.on_change = on_change ?? null;
  binding.listeners.forEach((listener) => listener());
  return binding.layout;
}

// 读取编辑器当前位图布局
export function get_editor_bitmap_layout(editor: Editor): BitmapDocumentLayout {
  return ensure_binding(editor).layout;
}

// 更新编辑器位图布局并通知界面与上层保存状态
export function set_editor_bitmap_layout(
  editor: Editor,
  raw_layout: BitmapDocumentLayout,
  notify_change = true,
): BitmapDocumentLayout {
  const binding = ensure_binding(editor);
  const next = normalize_bitmap_layout(raw_layout);
  binding.layout = next;
  binding.listeners.forEach((listener) => listener());
  if (notify_change && binding.on_change)
    binding.on_change(next);
  return next;
}

// 解除编辑器绑定（销毁时清理监听）
export function unbind_bitmap_layout(editor: Editor): void {
  bindings.delete(editor);
}

// React Hook：订阅并读取当前编辑器位图布局
export function use_bitmap_layout(editor: Editor): BitmapDocumentLayout {
  return useSyncExternalStore(
    (listener) => {
      const binding = ensure_binding(editor);
      binding.listeners.add(listener);
      return () => {
        binding.listeners.delete(listener);
      };
    },
    () => ensure_binding(editor).layout,
    () => ensure_binding(editor).layout,
  );
}
