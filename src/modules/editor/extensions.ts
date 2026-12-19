import StarterKit from "@tiptap/starter-kit";
import { Attachment } from "./attachment_node";

// 编辑器扩展集合：基础排版、下划线、删除线、标题、列表、链接、历史撤销、附件节点
export const EDITOR_EXTENSIONS = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: {
      openOnClick: false,
      autolink: true,
      HTMLAttributes: { class: "editor-link" },
    },
  }),
  Attachment,
];
