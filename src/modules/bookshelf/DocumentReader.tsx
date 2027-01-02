import { createElement, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { ProseMirrorDoc } from "../../shared/ipc/types";
import FullscreenImage from "../../shared/components/FullscreenImage";
import VideoPlayer from "../../shared/components/VideoPlayer";
import { build_asset_url } from "../../shared/utils/asset";
import { highlight_code } from "../../shared/utils/code_highlight";
import { format_size } from "../../shared/utils/format";
import GalleryDisplay from "../editor/gallery_display";
import BitmapMixedReadOnly from "../editor/bitmap_readonly";
import {
  normalize_gallery_collapsed,
  normalize_gallery_images,
  normalize_gallery_layout,
} from "../editor/gallery_utils";

// 宽松的 ProseMirror 节点结构
interface AnyNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type?: string; attrs?: Record<string, unknown> }[];
  content?: AnyNode[];
}

interface DocumentReaderProps {
  content: ProseMirrorDoc;
  // 可选标题锚点文本
  anchor?: string | null;
  // 文档级位图混排布局（特殊附件与文字混排）
  layout?: unknown;
}

// 递归收集节点纯文本
function collect_text(node: AnyNode): string {
  if (typeof node.text === "string")
    return node.text;
  if (Array.isArray(node.content))
    return node.content.map((child) => collect_text(child)).join("");
  return "";
}

// 给文本套用 ProseMirror 标记
function apply_marks(text: string, marks: AnyNode["marks"], key: string): ReactNode {
  let node: ReactNode = text;
  (marks ?? []).forEach((mark, index) => {
    const mark_key = `${key}-m${index}`;
    if (mark.type === "bold")
      node = <strong key={mark_key}>{node}</strong>;
    else if (mark.type === "italic")
      node = <em key={mark_key}>{node}</em>;
    else if (mark.type === "underline")
      node = <u key={mark_key}>{node}</u>;
    else if (mark.type === "strike")
      node = <s key={mark_key}>{node}</s>;
    else if (mark.type === "highlight")
      node = <mark key={mark_key}>{node}</mark>;
    else if (mark.type === "code")
      node = <code key={mark_key}>{node}</code>;
    else if (mark.type === "link") {
      const href = typeof mark.attrs?.href === "string" ? mark.attrs.href : undefined;
      node = (
        <a key={mark_key} href={href} target="_blank" rel="noreferrer" className="reader-link">
          {node}
        </a>
      );
    } else if (mark.type === "textStyle") {
      const style: CSSProperties = {};
      if (typeof mark.attrs?.fontSize === "string" && mark.attrs.fontSize)
        style.fontSize = mark.attrs.fontSize;
      if (typeof mark.attrs?.color === "string" && mark.attrs.color)
        style.color = mark.attrs.color;
      if (Object.keys(style).length > 0)
        node = <span key={mark_key} style={style}>{node}</span>;
    }
  });
  return node;
}

// 渲染行内节点
function render_inline(nodes: AnyNode[] | undefined, prefix: string): ReactNode[] {
  if (!Array.isArray(nodes))
    return [];
  const output: ReactNode[] = [];
  nodes.forEach((node, index) => {
    const key = `${prefix}-i${index}`;
    if (node.type === "text") {
      output.push(apply_marks(node.text ?? "", node.marks, key));
      return;
    }
    if (node.type === "hardBreak") {
      output.push(<br key={key} />);
      return;
    }
    if (node.type === "encryptedText") {
      const hint = typeof node.attrs?.hint === "string" ? node.attrs.hint : "";
      output.push(
        <span key={key} className="reader-encrypted" title="加密文本请在文档编辑器中解锁查看">
          🔒 加密文本{hint ? `（${hint}）` : ""}
        </span>,
      );
      return;
    }
    if (node.type === "attachment") {
      output.push(<ReaderAttachment key={key} attrs={node.attrs} />);
      return;
    }
    if (Array.isArray(node.content))
      output.push(...render_inline(node.content, key));
  });
  return output;
}

// 阅读窗内的附件展示
function ReaderAttachment({ attrs }: { attrs?: Record<string, unknown> }) {
  // 图片附件是否打开全屏预览
  const [fullscreen_open, set_fullscreen_open] = useState(false);
  const hash = typeof attrs?.hash === "string" ? attrs.hash : "";
  const name = typeof attrs?.name === "string" ? attrs.name : "未命名附件";
  const mime = typeof attrs?.mime === "string" ? attrs.mime : "application/octet-stream";
  const size = typeof attrs?.size === "number" ? attrs.size : 0;
  const ext = typeof attrs?.ext === "string" ? attrs.ext : "";
  const url = hash ? build_asset_url(hash) : "";
  const is_audio = mime.startsWith("audio/");
  const is_video = mime.startsWith("video/");
  const is_image = mime.startsWith("image/");
  return (
    <div className={`reader-attachment${is_image ? " reader-attachment-image" : ""}`}>
      <div className="reader-attachment-head">
        <span className="reader-attachment-badge">{ext.toUpperCase() || "FILE"}</span>
        <span className="reader-attachment-name">{name}</span>
        <span className="reader-attachment-meta">{format_size(size)}</span>
        {is_image && url && (
          <button
            type="button"
            className="reader-attachment-fullscreen"
            title="全屏查看图片"
            data-reader-fullscreen="true"
            onClick={() => set_fullscreen_open(true)}
          >
            全屏
          </button>
        )}
      </div>
      {is_audio && url && <audio controls src={url} preload="metadata" />}
      {is_video && url && <VideoPlayer src={url} />}
      {is_image && url && <img src={url} alt={name} />}
      {fullscreen_open && url && (
        <FullscreenImage src={url} name={name} on_close={() => set_fullscreen_open(false)} />
      )}
    </div>
  );
}

// 渲染列表项内容（段落直接内联，嵌套列表递归渲染）
function render_list_item(item: AnyNode, key: string, layout: unknown): ReactNode {
  const blocks = Array.isArray(item.content) ? item.content : [];
  return (
    <span key={key} className="reader-list-item-content">
      {blocks.map((child, index) => {
        if (child.type === "paragraph")
          return <span key={`${key}-p${index}`}>{render_inline(child.content, `${key}-p${index}`)}</span>;
        return render_block(child, `${key}-b${index}`, layout);
      })}
    </span>
  );
}

// 渲染块级节点
function render_block(node: AnyNode, key: string, layout: unknown): ReactNode {
  switch (node.type) {
    case "paragraph": {
      const inline = render_inline(node.content, key);
      return <p key={key}>{inline.length > 0 ? inline : <br />}</p>;
    }
    case "heading": {
      const level = typeof node.attrs?.level === "number" ? node.attrs.level : 1;
      const tag = `h${Math.min(6, Math.max(1, level))}`;
      return createElement(
        tag,
        { key, "data-reader-heading": "true", className: "reader-heading" },
        render_inline(node.content, key),
      );
    }
    case "bulletList":
    case "orderedList": {
      const list_tag = node.type === "orderedList" ? "ol" : "ul";
      return createElement(
        list_tag,
        { key, className: "reader-list" },
        (node.content ?? []).map((item, index) => render_list_item(item, `${key}-li${index}`, layout)),
      );
    }
    case "blockquote":
      return (
        <blockquote key={key} className="reader-blockquote">
          {(node.content ?? []).map((child, index) => render_block(child, `${key}-q${index}`, layout))}
        </blockquote>
      );
    case "codeBlock": {
      const code = collect_text(node);
      const language_attr = typeof node.attrs?.language === "string" ? node.attrs.language : "";
      const highlighted = highlight_code(code, language_attr);
      return (
        <div key={key} className="reader-code-block">
          <div className="reader-code-head">
            <span className="reader-code-language">
              {highlighted.language_name || "纯文本"}
            </span>
          </div>
          <pre className="reader-code">
            <code dangerouslySetInnerHTML={{ __html: highlighted.html }} />
          </pre>
        </div>
      );
    }
    case "horizontalRule":
      return <hr key={key} />;
    case "gallery": {
      const layout = normalize_gallery_layout(node.attrs?.layout);
      const images = normalize_gallery_images(node.attrs?.images);
      const collapsed = normalize_gallery_collapsed(node.attrs?.collapsed);
      return (
        <details key={key} className="reader-gallery" open={!collapsed}>
          <summary className="reader-gallery-summary">
            图集 · {images.length} 张图片
          </summary>
          <div className="reader-gallery-body">
            <GalleryDisplay images={images} layout={layout} />
          </div>
        </details>
      );
    }
    case "attachment":
      return <ReaderAttachment key={key} attrs={node.attrs} />;
    case "bitmapMixedBlock":
      return (
        <BitmapMixedReadOnly
          key={key}
          layout_raw={layout}
          block_id={typeof node.attrs?.block_id === "string" ? node.attrs.block_id : ""}
          text_blocks_raw={node.attrs?.text_blocks ?? []}
        />
      );
    case "encryptedText":
      return (
        <p key={key}>
          <span className="reader-encrypted">🔒 加密文本</span>
        </p>
      );
    default: {
      const children = node.content ?? [];
      if (children.length === 0)
        return null;
      const has_block = children.some((child) => child.type !== "text");
      if (!has_block)
        return <p key={key}>{render_inline(children, key)}</p>;
      return (
        <div key={key}>
          {children.map((child, index) => render_block(child, `${key}-c${index}`, layout))}
        </div>
      );
    }
  }
}

// 只读文档阅读视图（支持标题锚点定位）
export default function DocumentReader({ content, anchor, layout }: DocumentReaderProps) {
  const container_ref = useRef<HTMLDivElement | null>(null);
  const blocks = (Array.isArray(content.content) ? content.content : []) as AnyNode[];

  useEffect(() => {
    const container = container_ref.current;
    if (!container || !anchor)
      return;
    // 延迟到渲染完成后定位到匹配标题
    const timer = window.setTimeout(() => {
      const headings = Array.from(
        container.querySelectorAll<HTMLElement>("[data-reader-heading]"),
      );
      const target = headings.find((heading) => heading.textContent?.trim() === anchor.trim());
      if (target)
        target.scrollIntoView({ block: "start", behavior: "smooth" });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [anchor, content]);

  return (
    <div className="document-reader" ref={container_ref}>
      {blocks.map((block, index) => render_block(block, `b${index}`, layout))}
    </div>
  );
}
