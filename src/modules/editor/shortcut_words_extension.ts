import { Extension, type Editor } from "@tiptap/core";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { ShortcutWord } from "../../shared/ipc/types";
import {
  find_shortcut_match,
  shortcut_inserted_length,
  split_shortcut_lines,
} from "../../shared/utils/shortcut_words";

// 快捷词扩展配置
interface ShortcutWordsOptions {
  get_words: () => ShortcutWord[];
}

// 由快捷词内容构造行内节点片段（换行转为硬换行）
function build_fragment(schema: Editor["schema"], content: string): Fragment {
  const lines = split_shortcut_lines(content);
  const nodes: ProseMirrorNode[] = [];
  lines.forEach((line, index) => {
    if (index > 0)
      nodes.push(schema.nodes.hardBreak.create());
    if (line.length > 0)
      nodes.push(schema.text(line));
  });
  return Fragment.fromArray(nodes);
}

// 获取光标所在文本块中、光标之前的纯文本
function get_text_before_cursor(view: EditorView): { text: string; from: number } | null {
  const { selection } = view.state;
  if (!selection.empty)
    return null;
  const from = selection.from;
  const $from = view.state.doc.resolve(from);
  // 代码块内不触发快捷词展开
  if ($from.parent.type.name === "codeBlock")
    return null;
  const text = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
  return { text, from };
}

// 替换光标前的匹配触发词为预定义内容
function expand_match(
  view: EditorView,
  word: ShortcutWord,
  from: number,
): boolean {
  const start = from - word.trigger.length;
  if (start < 0)
    return false;
  const fragment = build_fragment(view.state.schema, word.content);
  const inserted_length = shortcut_inserted_length(split_shortcut_lines(word.content));
  const tr = view.state.tr.replaceWith(start, from, fragment);
  const cursor_position = Math.min(tr.doc.content.size, start + inserted_length);
  tr.setSelection(TextSelection.create(tr.doc, cursor_position));
  view.dispatch(tr);
  return true;
}

// 在编辑器命令中尝试展开光标前快捷词
function try_expand_editor(editor: Editor, words: ShortcutWord[]): boolean {
  const info = get_text_before_cursor(editor.view);
  if (!info)
    return false;
  const matched = find_shortcut_match(info.text, words);
  if (!matched)
    return false;
  return expand_match(editor.view, matched, info.from);
}

// 快捷词扩展：输入触发词后跟空格、Tab 或回车时自动展开
export const ShortcutWords = Extension.create<ShortcutWordsOptions>({
  name: "shortcutWords",

  addOptions() {
    return { get_words: () => [] };
  },

  addProseMirrorPlugins() {
    const get_words = this.options.get_words;
    return [
      new Plugin({
        props: {
          handleTextInput(view, from, _to, text) {
            // 仅在输入空格时触发快捷词展开
            if (text !== " ")
              return false;
            const info = get_text_before_cursor(view);
            if (!info || info.from !== from)
              return false;
            const matched = find_shortcut_match(info.text, get_words());
            if (!matched)
              return false;
            return expand_match(view, matched, info.from);
          },
        },
      }),
    ];
  },

  addKeyboardShortcuts() {
    const get_words = this.options.get_words;
    return {
      Enter: ({ editor }) => try_expand_editor(editor, get_words()),
      Tab: ({ editor }) => try_expand_editor(editor, get_words()),
    };
  },
});
