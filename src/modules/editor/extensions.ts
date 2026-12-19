import StarterKit from "@tiptap/starter-kit";

// 编辑器扩展集合：基础排版、下划线、删除线、标题、列表、链接、历史撤销等
export const EDITOR_EXTENSIONS = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: {
      openOnClick: false,
      autolink: true,
      HTMLAttributes: { class: "editor-link" },
    },
  }),
];
