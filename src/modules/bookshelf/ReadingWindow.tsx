import { useEffect, useState } from "react";
import { parse_app_error } from "../../shared/ipc/error";
import { document_load } from "../../shared/ipc/document";
import type { DocumentRecord, FileChainItem } from "../../shared/ipc/types";
import FullscreenImage from "../../shared/components/FullscreenImage";
import VideoPlayer from "../../shared/components/VideoPlayer";
import { build_asset_url } from "../../shared/utils/asset";
import { format_size } from "../../shared/utils/format";
import DocumentReader from "./DocumentReader";
import "./ReadingWindow.css";

// 可内置文本阅读的扩展名
const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "js",
  "ts",
  "tsx",
  "jsx",
  "css",
  "html",
  "xml",
  "yml",
  "yaml",
  "rs",
  "toml",
  "csv",
  "log",
  "c",
  "cpp",
  "h",
  "hpp",
  "py",
  "java",
  "go",
  "sh",
  "bat",
  "ps1",
  "ini",
  "conf",
]);

interface ReadingWindowProps {
  items: FileChainItem[];
  index: number;
  on_change_index: (index: number) => void;
  on_close: () => void;
}

// 阅读/播放窗口：按文件链顺序查看书内文档或附件
export default function ReadingWindow({
  items,
  index,
  on_change_index,
  on_close,
}: ReadingWindowProps) {
  const item = items[index] ?? null;
  // 当前文档内容
  const [document, set_document] = useState<DocumentRecord | null>(null);
  const [loading, set_loading] = useState(false);
  const [error, set_error] = useState<string | null>(null);
  // 文本类附件的读取内容
  const [asset_text, set_asset_text] = useState<string | null>(null);
  const [asset_error, set_asset_error] = useState<string | null>(null);

  // 加载当前文档或文本附件
  useEffect(() => {
    set_error(null);
    set_asset_error(null);
    set_asset_text(null);
    if (!item) {
      set_document(null);
      return;
    }
    if (item.kind === "document" && item.document_id) {
      let cancelled = false;
      set_loading(true);
      set_document(null);
      document_load(item.document_id)
        .then((record) => {
          if (!cancelled)
            set_document(record);
        })
        .catch((err) => {
          if (!cancelled)
            set_error(parse_app_error(err).message);
        })
        .finally(() => {
          if (!cancelled)
            set_loading(false);
        });
      return () => {
        cancelled = true;
      };
    }
    set_loading(false);
    set_document(null);
    // 文本类附件通过自定义协议读取文本内容
    if (item.kind === "attachment" && item.asset_hash) {
      const mime = item.asset_mime ?? "";
      const ext = (item.asset_ext ?? "").toLowerCase();
      const is_text = mime.startsWith("text/") || TEXT_EXTENSIONS.has(ext);
      const url = build_asset_url(item.asset_hash);
      if (!is_text || !url)
        return;
      let cancelled = false;
      fetch(url)
        .then((response) => {
          if (!response.ok)
            throw new Error(`读取失败（HTTP ${response.status}）`);
          return response.text();
        })
        .then((text) => {
          if (!cancelled)
            set_asset_text(text);
        })
        .catch((err) => {
          if (!cancelled)
            set_asset_error(err instanceof Error ? err.message : "附件读取失败");
        });
      return () => {
        cancelled = true;
      };
    }
  }, [item?.id, item?.kind, item?.document_id, item?.asset_hash]);

  // 键盘快捷键：Esc 关闭，左右方向键切换链项
  useEffect(() => {
    function handle_keydown(event: KeyboardEvent) {
      if (event.key === "Escape")
        on_close();
      else if (event.key === "ArrowLeft" && index > 0)
        on_change_index(index - 1);
      else if (event.key === "ArrowRight" && index < items.length - 1)
        on_change_index(index + 1);
    }
    window.addEventListener("keydown", handle_keydown);
    return () => window.removeEventListener("keydown", handle_keydown);
  }, [index, items.length, on_change_index, on_close]);

  if (!item)
    return null;

  return (
    <div className="reading-overlay" role="dialog" aria-modal="true" aria-label="阅读与播放窗口">
      <div className="reading-window">
        <header className="reading-header">
          <div className="reading-title-block">
            <span className="reading-kind-badge">
              {item.kind === "document" ? "文档" : "附件"}
            </span>
            <h2 className="reading-title">{item.title}</h2>
            {item.anchor && <span className="reading-anchor">#{item.anchor}</span>}
          </div>
          <div className="reading-controls">
            <button
              type="button"
              className="button-secondary reading-nav-button"
              onClick={() => on_change_index(index - 1)}
              disabled={index <= 0}
              title="上一项 (←)"
            >
              上一项
            </button>
            <span className="reading-position">
              {index + 1} / {items.length}
            </span>
            <button
              type="button"
              className="button-secondary reading-nav-button"
              onClick={() => on_change_index(index + 1)}
              disabled={index >= items.length - 1}
              title="下一项 (→)"
            >
              下一项
            </button>
            <button
              type="button"
              className="button-secondary reading-nav-button"
              onClick={on_close}
              title="关闭 (Esc)"
            >
              关闭
            </button>
          </div>
        </header>
        <div className="reading-body">
          {item.kind === "document" ? (
            loading ? (
              <p className="muted-text">正在加载文档…</p>
            ) : error ? (
              <p className="view-error">{error}</p>
            ) : document ? (
              <DocumentReader
                content={document.content}
                anchor={item.anchor}
                layout={document.bitmap_layout}
              />
            ) : (
              <p className="muted-text">文档不存在或已被删除。</p>
            )
          ) : (
            <AttachmentPreview item={item} asset_text={asset_text} asset_error={asset_error} />
          )}
        </div>
      </div>
    </div>
  );
}

// 附件预览：图片/音频/视频直接播放，文本类展示内容，其余展示文件卡片
function AttachmentPreview({
  item,
  asset_text,
  asset_error,
}: {
  item: FileChainItem;
  asset_text: string | null;
  asset_error: string | null;
}) {
  const hash = item.asset_hash ?? "";
  const mime = item.asset_mime ?? "application/octet-stream";
  const ext = (item.asset_ext ?? "").toLowerCase();
  const name = item.asset_name ?? item.title;
  const url = hash ? build_asset_url(hash) : "";
  // 媒体预览图片是否打开全屏遮罩
  const [fullscreen_open, set_fullscreen_open] = useState(false);
  const is_audio = mime.startsWith("audio/");
  const is_video = mime.startsWith("video/");
  const is_image = mime.startsWith("image/");
  const is_pdf = mime === "application/pdf" || ext === "pdf";
  const is_text = mime.startsWith("text/") || TEXT_EXTENSIONS.has(ext);

  if (!hash) {
    return <p className="muted-text">附件信息缺失，无法预览。</p>;
  }
  if (is_audio)
    return <audio className="reading-media-audio" controls src={url} preload="metadata" />;
  if (is_video)
    return <VideoPlayer className="reading-media-video" src={url} />;
  if (is_image) {
    return (
      <div className="reading-media-image-wrap">
        <img className="reading-media-image" src={url} alt={name} />
        <button
          type="button"
          className="reading-media-fullscreen"
          title="全屏查看图片"
          data-reading-fullscreen="true"
          onClick={() => set_fullscreen_open(true)}
        >
          全屏
        </button>
        {fullscreen_open && (
          <FullscreenImage src={url} name={name} on_close={() => set_fullscreen_open(false)} />
        )}
      </div>
    );
  }
  if (is_pdf && url)
    return <iframe className="reading-media-pdf" src={url} title={name} />;
  if (is_text) {
    if (asset_error)
      return <p className="view-error">{asset_error}</p>;
    if (asset_text === null)
      return <p className="muted-text">正在读取附件内容…</p>;
    return <pre className="reading-text-content">{asset_text}</pre>;
  }
  return (
    <div className="reading-file-card">
      <span className="reading-file-badge">{(item.asset_ext ?? "FILE").toUpperCase()}</span>
      <div>
        <strong>{name}</strong>
        <p className="muted-text">
          {format_size(item.asset_size ?? 0)} · {mime}
        </p>
        <p className="muted-text">该文件类型暂不支持内置预览。</p>
      </div>
    </div>
  );
}
