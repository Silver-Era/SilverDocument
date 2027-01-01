import StarterKit from "@tiptap/starter-kit";
import Highlight from "@tiptap/extension-highlight";
import Placeholder from "@tiptap/extension-placeholder";
import { Attachment } from "./attachment_node";
import { BitmapMixedBlock } from "./bitmap_node";
import { CollapsibleCodeBlock } from "./code_block_node";
import { EncryptedText } from "./encrypted_node";
import { Gallery } from "./gallery_node";
import { TextStyle } from "./text_style";

// 编辑器扩展集合：基础排版、高亮、占位提示、可折叠代码块、附件节点、加密文本与图集节点
export const EDITOR_EXTENSIONS = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    codeBlock: false,
    link: {
      openOnClick: false,
      autolink: true,
      HTMLAttributes: { class: "editor-link" },
    },
  }),
  Highlight.configure({ multicolor: false }),
  TextStyle,
  Placeholder.configure({
    placeholder: "开始书写…",
    emptyEditorClass: "is-editor-empty",
  }),
  CollapsibleCodeBlock,
  Attachment,
  BitmapMixedBlock,
  EncryptedText,
  Gallery,
];
