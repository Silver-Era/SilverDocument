import StarterKit from "@tiptap/starter-kit";
import Highlight from "@tiptap/extension-highlight";
import Placeholder from "@tiptap/extension-placeholder";
import { Attachment } from "./attachment_node";
import { EncryptedText } from "./encrypted_node";

// 编辑器扩展集合：基础排版、下划线、删除线、高亮、占位提示、附件节点与加密文本节点等
export const EDITOR_EXTENSIONS = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: {
      openOnClick: false,
      autolink: true,
      HTMLAttributes: { class: "editor-link" },
    },
  }),
  Highlight.configure({ multicolor: false }),
  Placeholder.configure({
    placeholder: "开始书写…",
    emptyEditorClass: "is-editor-empty",
  }),
  Attachment,
  EncryptedText,
];
