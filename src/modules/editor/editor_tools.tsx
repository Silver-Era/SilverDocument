import type { ReactNode } from "react";

// 生成的图片工具图标（存在时优先使用）
const TOOL_ICON_MODULES = import.meta.glob("../../assets/tool_icons/*.png", {
  eager: true,
  query: "?url",
  import: "default",
}) as Record<string, string>;

// 按工具 ID 索引图片图标地址
const TOOL_ICON_URLS: Record<string, string> = {};
for (const [path, url] of Object.entries(TOOL_ICON_MODULES)) {
  const match = path.match(/([^/]+)\.png$/);
  if (match)
    TOOL_ICON_URLS[match[1]] = url;
}

// 构造图片工具图标（无对应图片时返回 null 以回退内置 SVG）
export function tool_image_icon(id: string): ReactNode | null {
  const url = TOOL_ICON_URLS[id];
  if (!url)
    return null;
  return (
    <img
      className="tool-icon"
      src={url}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}

// 编辑器工具元数据（工具栏与快捷词工具选择共用）
export interface EditorToolMeta {
  id: string;
  label: string;
  title: string;
  group: string;
  // 是否允许作为快捷词调用的工具
  allow_shortcut_word: boolean;
  icon: ReactNode;
}

// 构造统一风格的内置 SVG 图标
function tool_icon(children: ReactNode): ReactNode {
  return (
    <svg
      className="tool-icon"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

// 编辑器工具基础定义（SVG 为图片资产缺失时的回退）
const TOOL_DEFINITIONS: EditorToolMeta[] = [
  {
    id: "undo",
    label: "撤销",
    title: "撤销上一步操作",
    group: "历史",
    allow_shortcut_word: false,
    icon: tool_icon(<><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 6 6v4" /></>),
  },
  {
    id: "redo",
    label: "重做",
    title: "重做已撤销的操作",
    group: "历史",
    allow_shortcut_word: false,
    icon: tool_icon(<><path d="m15 14 5-5-5-5" /><path d="M20 9H10a6 6 0 0 0-6 6v4" /></>),
  },
  {
    id: "paragraph",
    label: "正文",
    title: "正文段落",
    group: "标题与段落",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="M13 4v16" /><path d="M17 4v16" /><path d="M9 4h8a4 4 0 0 1 0 8H9z" /></>),
  },
  {
    id: "heading1",
    label: "一级标题",
    title: "切换一级标题",
    group: "标题与段落",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="M4 6v12M11 6v12M4 12h7" /><path d="m16 9 2-2v11" /></>),
  },
  {
    id: "heading2",
    label: "二级标题",
    title: "切换二级标题",
    group: "标题与段落",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="M4 6v12M11 6v12M4 12h7" /><path d="M16 10a2 2 0 1 1 4 0c0 2-4 3-4 5h4" /></>),
  },
  {
    id: "heading3",
    label: "三级标题",
    title: "切换三级标题",
    group: "标题与段落",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="M4 6v12M11 6v12M4 12h7" /><path d="M16 8h4l-2 3a2.5 2.5 0 1 1-2 4" /></>),
  },
  {
    id: "bold",
    label: "加粗",
    title: "切换加粗",
    group: "文本格式",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="M7 5h6a3.5 3.5 0 0 1 0 7H7z" /><path d="M7 12h7a3.5 3.5 0 0 1 0 7H7z" /></>),
  },
  {
    id: "italic",
    label: "斜体",
    title: "切换斜体",
    group: "文本格式",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="M10 5h7" /><path d="M7 19h7" /><path d="M14 5l-4 14" /></>),
  },
  {
    id: "underline",
    label: "下划线",
    title: "切换下划线",
    group: "文本格式",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="M7 4v7a5 5 0 0 0 10 0V4" /><path d="M5 20h14" /></>),
  },
  {
    id: "strike",
    label: "删除线",
    title: "切换删除线",
    group: "文本格式",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="M6 12h12" /><path d="M16 7c-.8-1.5-2.3-2.3-4-2.3-2.2 0-3.8 1.2-3.8 2.8 0 1 .6 1.8 1.8 2.3" /><path d="M8 17c.8 1.4 2.3 2.2 4 2.2 2.2 0 3.8-1.2 3.8-2.8 0-.9-.5-1.6-1.4-2.1" /></>),
  },
  {
    id: "highlight",
    label: "高亮",
    title: "切换文本高亮",
    group: "文本格式",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="m14 4 6 6-8 8-6 1 1-6z" /><path d="m12 6 6 6" /></>),
  },
  {
    id: "inlineCode",
    label: "行内代码",
    title: "切换行内代码",
    group: "文本格式",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="m8 8-4 4 4 4" /><path d="m16 8 4 4-4 4" /><path d="m13 6-2 12" /></>),
  },
  {
    id: "link",
    label: "链接",
    title: "插入或编辑链接",
    group: "文本格式",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.2 1.2" /><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.2-1.2" /></>),
  },
  {
    id: "clearFormat",
    label: "清除格式",
    title: "清除选中内容的全部格式与块样式",
    group: "文本格式",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="m4 15 9-9 5 5-9 9H6z" /><path d="M13 20h7" /></>),
  },
  {
    id: "bulletList",
    label: "无序列表",
    title: "切换无序列表",
    group: "列表与块",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></>),
  },
  {
    id: "orderedList",
    label: "有序列表",
    title: "切换有序列表",
    group: "列表与块",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="M10 6h10M10 12h10M10 18h10" /><path d="M4 5v3M3 8h2" /><path d="M3 12h2l-2 3h2" /><path d="M3 18h2a1 1 0 0 1 0 2H4a1 1 0 0 1 0-2h1a1 1 0 0 0 0-2H3" /></>),
  },
  {
    id: "blockquote",
    label: "引用",
    title: "切换引用块",
    group: "列表与块",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="M6 7h4v4H7c0 2-1 3-2 4" /><path d="M14 7h4v4h-3c0 2-1 3-2 4" /></>),
  },
  {
    id: "codeBlock",
    label: "代码块",
    title: "切换代码块",
    group: "列表与块",
    allow_shortcut_word: true,
    icon: tool_icon(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m9 10-2 2 2 2" /><path d="m15 10 2 2-2 2" /><path d="m13 9-2 6" /></>),
  },
  {
    id: "horizontalRule",
    label: "分隔线",
    title: "插入分隔线",
    group: "列表与块",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="M4 12h16" /></>),
  },
  {
    id: "shortcutWords",
    label: "快捷词",
    title: "打开快捷词列表，点击即可快速插入预定义内容或调用工具",
    group: "插入与工具",
    allow_shortcut_word: false,
    icon: tool_icon(<><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 10h.01M11 10h.01M15 10h.01M8 14h8" /></>),
  },
  {
    id: "insertGallery",
    label: "图集",
    title: "选择多张本地图片插入图集，支持九宫格/列表/滑动展示",
    group: "插入与工具",
    allow_shortcut_word: true,
    icon: tool_icon(<><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>),
  },
  {
    id: "insertAttachment",
    label: "插入附件",
    title: "从本地选择源码/音频/视频等文件，拷贝入库并插入文档",
    group: "插入与工具",
    allow_shortcut_word: true,
    icon: tool_icon(<><path d="m20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8.5-8.5" /></>),
  },
  {
    id: "encryptText",
    label: "加密文本",
    title: "将选中的文本加密加锁（需设置独立密码）",
    group: "插入与工具",
    allow_shortcut_word: true,
    icon: tool_icon(<><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>),
  },
];

// 全部编辑器工具（优先使用生成的图片资产，缺失时回退内置 SVG）
export const EDITOR_TOOLS: EditorToolMeta[] = TOOL_DEFINITIONS.map((tool) => ({
  ...tool,
  icon: tool_image_icon(tool.id) ?? tool.icon,
}));

// 工具 ID 查找映射
export const EDITOR_TOOL_MAP: Map<string, EditorToolMeta> = new Map(
  EDITOR_TOOLS.map((tool) => [tool.id, tool]),
);

// 允许快捷词调用的工具列表（格式与结构工具 + 插入与工具类）
export const SHORTCUT_WORD_TOOLS: EditorToolMeta[] = EDITOR_TOOLS.filter(
  (tool) => tool.allow_shortcut_word,
);

// 快捷词可调用工具 ID 集合
export const SHORTCUT_WORD_TOOL_IDS: string[] = SHORTCUT_WORD_TOOLS.map((tool) => tool.id);

// 按分组归并工具元数据（保持工具顺序）
export function group_editor_tools(tools: EditorToolMeta[]): { name: string; items: EditorToolMeta[] }[] {
  const groups: { name: string; items: EditorToolMeta[] }[] = [];
  for (const tool of tools) {
    const last = groups[groups.length - 1];
    if (!last || last.name !== tool.group)
      groups.push({ name: tool.group, items: [tool] });
    else
      last.items.push(tool);
  }
  return groups;
}
