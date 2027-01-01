import { useState } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { open } from "@tauri-apps/plugin-dialog";
import { asset_import } from "../../shared/ipc/asset";
import { parse_app_error } from "../../shared/ipc/error";
import GalleryDisplay from "./gallery_display";
import {
  apply_asset_global_rename,
  format_rename_error,
  prompt_attachment_rename,
} from "./attachment_rename";
import {
  GALLERY_LAYOUTS,
  asset_to_gallery_image,
  is_image_asset,
  normalize_gallery_collapsed,
  normalize_gallery_images,
  normalize_gallery_layout,
} from "./gallery_utils";
import "./gallery.css";

// 图集节点视图：布局切换、折叠/展开、添加/移除图片与删除图集
function GalleryNodeView({ editor, node, updateAttributes, deleteNode }: NodeViewProps) {
  const layout = normalize_gallery_layout(node.attrs.layout);
  const images = normalize_gallery_images(node.attrs.images);
  const collapsed = normalize_gallery_collapsed(node.attrs.collapsed);
  const [importing, set_importing] = useState(false);
  const [error, set_error] = useState<string | null>(null);

  // 选择本地图片并追加到图集
  async function handle_add_images() {
    if (importing)
      return;
    set_error(null);
    try {
      const selected = await open({
        multiple: true,
        title: "选择图片加入图集",
        filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"] }],
      });
      const paths: string[] =
        typeof selected === "string"
          ? [selected]
          : Array.isArray(selected)
            ? selected.filter((item): item is string => typeof item === "string")
            : [];
      if (paths.length === 0)
        return;
      set_importing(true);
      const assets = await asset_import(paths);
      const new_images = assets.filter((asset) => is_image_asset(asset)).map(asset_to_gallery_image);
      if (new_images.length === 0) {
        set_error("请选择图片文件（PNG / JPG / GIF / WebP 等）");
        return;
      }
      updateAttributes({ images: [...images, ...new_images] });
    } catch (err) {
      set_error(parse_app_error(err).message);
    } finally {
      set_importing(false);
    }
  }

  // 移除指定索引的图片
  function handle_remove_image(index: number) {
    updateAttributes({ images: images.filter((_, current) => current !== index) });
  }

  // 重命名图集内图片附件（支持仅当前引用或全局所有引用）
  async function handle_rename_image(index: number) {
    const target = images[index];
    if (!target)
      return;
    set_error(null);
    const choice = prompt_attachment_rename(target.name || "未命名图片");
    if (!choice)
      return;
    try {
      if (choice.apply_all) {
        await apply_asset_global_rename(editor, target.hash, choice.name);
      } else {
        updateAttributes({
          images: images.map((image, current) =>
            current === index ? { ...image, name: choice.name } : image,
          ),
        });
      }
    } catch (err) {
      set_error(format_rename_error(err));
    }
  }

  return (
    <NodeViewWrapper className="gallery-node" data-gallery="true" contentEditable={false}>
      <div className="gallery-toolbar">
        <span className="gallery-badge">图集</span>
        <div className="gallery-layout-switch" role="group" aria-label="图集展示方式">
          {GALLERY_LAYOUTS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`gallery-layout-button${layout === item.id ? " gallery-layout-button-active" : ""}`}
              title={item.hint}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => updateAttributes({ layout: item.id })}
            >
              {item.label}
            </button>
          ))}
        </div>
        <span className="gallery-count">{images.length} 张</span>
        <button
          type="button"
          className="gallery-toolbar-action"
          title={collapsed ? "展开图集图片" : "折叠图集图片"}
          aria-expanded={!collapsed}
          data-gallery-collapse-toggle="true"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => updateAttributes({ collapsed: !collapsed })}
        >
          {collapsed ? "展开 ▾" : "折叠 ▴"}
        </button>
        <button
          type="button"
          className="gallery-toolbar-action"
          title="从本地选择图片加入图集"
          disabled={importing}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void handle_add_images()}
        >
          {importing ? "导入中…" : "添加图片"}
        </button>
        <button
          type="button"
          className="gallery-toolbar-action gallery-toolbar-delete"
          title="删除整个图集节点"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => deleteNode()}
        >
          删除图集
        </button>
      </div>
      {error && <p className="gallery-error">图集操作失败：{error}</p>}
      {collapsed ? (
        <div className="gallery-collapsed-hint" data-gallery-collapsed="true">
          图集已折叠 · 共 {images.length} 张图片
        </div>
      ) : (
        <GalleryDisplay
          images={images}
          layout={layout}
          on_remove={handle_remove_image}
          on_rename={(index) => void handle_rename_image(index)}
        />
      )}
    </NodeViewWrapper>
  );
}

// TipTap 自定义图集节点（块级原子节点，图片列表存储于节点属性）
export const Gallery = Node.create({
  name: "gallery",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      layout: {
        default: "grid",
        parseHTML: (element) => element.getAttribute("data-layout") || "grid",
        renderHTML: (attributes) => ({ "data-layout": attributes.layout || "grid" }),
      },
      images: { default: [] },
      collapsed: {
        default: false,
        parseHTML: (element) => element.getAttribute("data-collapsed") === "true",
        renderHTML: (attributes) => ({ "data-collapsed": attributes.collapsed ? "true" : "false" }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-gallery]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-gallery": "true" })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(GalleryNodeView);
  },
});
