import type { Editor } from "@tiptap/core";
import { asset_rename } from "../../shared/ipc/asset";
import { parse_app_error } from "../../shared/ipc/error";
import {
  get_editor_bitmap_layout,
  set_editor_bitmap_layout,
} from "./bitmap_layout_store";
import type { BitmapDocumentLayout } from "./bitmap_layout";

// 附件重命名结果
export interface AttachmentRenameChoice {
  name: string;
  apply_all: boolean;
}

// 弹出重命名输入与生效范围选择（取消返回 null）
export function prompt_attachment_rename(current_name: string): AttachmentRenameChoice | null {
  const raw = window.prompt("请输入新的附件名称", current_name);
  if (raw === null)
    return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === current_name)
    return null;
  const apply_all = window.confirm(
    "是否同时重命名所有引用？\n确定：重命名所有引用同一附件的文档、图集、文件链与位图\n取消：仅重命名当前引用",
  );
  return { name: trimmed, apply_all };
}

// 更新编辑器中同哈希附件节点与图集项名称
function update_editor_content_names(editor: Editor, hash: string, new_name: string): void {
  const { state, view } = editor;
  const tr = state.tr;
  let changed = false;
  state.doc.descendants((node, pos) => {
    if (node.type.name === "attachment" && node.attrs.hash === hash && node.attrs.name !== new_name) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, name: new_name });
      changed = true;
      return false;
    }
    if (node.type.name === "gallery") {
      const images = Array.isArray(node.attrs.images) ? node.attrs.images : [];
      let gallery_changed = false;
      const next_images = images.map((image: Record<string, unknown>) => {
        if (image && image.hash === hash && image.name !== new_name) {
          gallery_changed = true;
          return { ...image, name: new_name };
        }
        return image;
      });
      if (gallery_changed) {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, images: next_images });
        changed = true;
        return false;
      }
    }
    return true;
  });
  if (changed)
    view.dispatch(tr);
}

// 更新位图布局中同哈希或指定 uid 的附件显示名
export function update_layout_attachment_name(
  layout: BitmapDocumentLayout,
  hash: string,
  new_name: string,
  uid?: string,
): BitmapDocumentLayout {
  let changed = false;
  const nodes = layout.nodes.map((node) => {
    let node_changed = false;
    const attachments = node.attachments.map((placement) => {
      const matches = uid ? placement.uid === uid : placement.hash === hash;
      if (matches && placement.name !== new_name) {
        node_changed = true;
        return { ...placement, name: new_name };
      }
      return placement;
    });
    if (!node_changed)
      return node;
    changed = true;
    return { ...node, attachments };
  });
  return changed ? { ...layout, nodes } : layout;
}

// 执行附件重命名：仅当前引用由调用方处理节点名，这里处理全局重命名与位图布局同步
export async function apply_asset_global_rename(
  editor: Editor,
  hash: string,
  new_name: string,
): Promise<void> {
  await asset_rename(hash, new_name);
  update_editor_content_names(editor, hash, new_name);
  const layout = get_editor_bitmap_layout(editor);
  const next_layout = update_layout_attachment_name(layout, hash, new_name);
  if (next_layout !== layout)
    set_editor_bitmap_layout(editor, next_layout, true);
}

// 仅更新位图布局中单个附件引用名称
export function rename_bitmap_attachment_reference(
  editor: Editor,
  uid: string,
  new_name: string,
): void {
  const layout = get_editor_bitmap_layout(editor);
  const next = update_layout_attachment_name(layout, "", new_name, uid);
  if (next !== layout)
    set_editor_bitmap_layout(editor, next, true);
}

// 格式化重命名错误
export function format_rename_error(error: unknown): string {
  return parse_app_error(error).message;
}
