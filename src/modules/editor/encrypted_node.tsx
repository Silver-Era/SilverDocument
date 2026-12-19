import { useEffect, useRef, useState } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { decrypt_text, encrypt_text } from "../../shared/utils/crypto";
import "./encrypted_node.css";

// 加密节点属性
interface EncryptedAttrs {
  version: number;
  ciphertext: string;
  iv: string;
  salt: string;
  iterations: number;
  hint: string;
}

// 由节点属性构造解密载荷
function payload_from_attrs(attrs: EncryptedAttrs) {
  return {
    version: attrs.version || 1,
    ciphertext: attrs.ciphertext || "",
    iv: attrs.iv || "",
    salt: attrs.salt || "",
    iterations: attrs.iterations || 120000,
  };
}

// 加密文本节点视图：锁定标签、密码解锁、查看编辑与重新加密
function EncryptedTextView({
  node,
  updateAttributes,
  deleteNode,
  selected,
}: NodeViewProps) {
  const attrs = node.attrs as EncryptedAttrs;
  // 是否已解锁展示明文
  const [unlocked, set_unlocked] = useState(false);
  // 是否展开密码输入
  const [asking, set_asking] = useState(false);
  // 密码输入与当前解锁密码
  const [password_input, set_password_input] = useState("");
  const [password, set_password] = useState("");
  const [plaintext, set_plaintext] = useState("");
  // 编辑状态与草稿
  const [editing, set_editing] = useState(false);
  const [draft, set_draft] = useState("");
  // 操作状态与错误提示
  const [busy, set_busy] = useState(false);
  const [error, set_error] = useState<string | null>(null);
  // 由本节点保存引起的属性变化标记，避免重置解锁状态
  const self_update_ref = useRef(false);
  const last_cipher_ref = useRef(attrs.ciphertext);

  // 外部密文变化（撤销/重做）时重新锁定
  useEffect(() => {
    if (attrs.ciphertext === last_cipher_ref.current)
      return;
    last_cipher_ref.current = attrs.ciphertext;
    if (self_update_ref.current) {
      self_update_ref.current = false;
      return;
    }
    set_unlocked(false);
    set_plaintext("");
    set_password("");
    set_editing(false);
    set_asking(false);
  }, [attrs.ciphertext]);

  // 尝试使用输入密码解锁
  async function handle_unlock() {
    if (!password_input) {
      set_error("请输入密码");
      return;
    }
    set_busy(true);
    set_error(null);
    try {
      const text = await decrypt_text(payload_from_attrs(attrs), password_input);
      set_plaintext(text);
      set_draft(text);
      set_password(password_input);
      set_password_input("");
      set_unlocked(true);
      set_asking(false);
    } catch (err) {
      set_error(err instanceof Error ? err.message : "解锁失败");
    } finally {
      set_busy(false);
    }
  }

  // 保存编辑并用当前密码重新加密
  async function handle_save_edit() {
    if (busy)
      return;
    set_busy(true);
    set_error(null);
    try {
      const payload = await encrypt_text(draft, password);
      self_update_ref.current = true;
      updateAttributes({
        version: payload.version,
        ciphertext: payload.ciphertext,
        iv: payload.iv,
        salt: payload.salt,
        iterations: payload.iterations,
      });
      set_plaintext(draft);
      set_editing(false);
    } catch (err) {
      self_update_ref.current = false;
      set_error(err instanceof Error ? err.message : "加密保存失败");
    } finally {
      set_busy(false);
    }
  }

  // 重新锁定并清空内存中的明文与密码
  function handle_lock() {
    set_unlocked(false);
    set_editing(false);
    set_asking(false);
    set_plaintext("");
    set_draft("");
    set_password("");
    set_error(null);
  }

  return (
    <NodeViewWrapper
      as="span"
      className={`encrypted-node${unlocked ? " encrypted-node-unlocked" : " encrypted-node-locked"}${selected ? " encrypted-node-selected" : ""}`}
      contentEditable={false}
      data-encrypted-node="true"
    >
      {unlocked ? (
        editing ? (
          <span className="encrypted-editor">
            <textarea
              className="encrypted-textarea"
              rows={3}
              value={draft}
              onChange={(event) => set_draft(event.target.value)}
              disabled={busy}
              autoFocus
            />
            <span className="encrypted-actions">
              <button
                type="button"
                className="encrypted-action"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void handle_save_edit()}
                disabled={busy}
              >
                {busy ? "加密中…" : "保存并加密"}
              </button>
              <button
                type="button"
                className="encrypted-action"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  set_editing(false);
                  set_draft(plaintext);
                  set_error(null);
                }}
                disabled={busy}
              >
                取消
              </button>
            </span>
            {error && <span className="encrypted-error">{error}</span>}
          </span>
        ) : (
          <span className="encrypted-unlocked-content">
            <span className="encrypted-plaintext">{plaintext}</span>
            <span className="encrypted-actions">
              <button
                type="button"
                className="encrypted-action"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  set_draft(plaintext);
                  set_editing(true);
                  set_error(null);
                }}
                title="编辑明文，保存时会用原密码重新加密"
              >
                编辑
              </button>
              <button
                type="button"
                className="encrypted-action"
                onMouseDown={(event) => event.preventDefault()}
                onClick={handle_lock}
                title="重新锁定并清除内存中的明文"
              >
                锁定
              </button>
              <button
                type="button"
                className="encrypted-action encrypted-action-danger"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => deleteNode()}
                title="移除该加密文本节点"
              >
                移除
              </button>
            </span>
            {error && <span className="encrypted-error">{error}</span>}
          </span>
        )
      ) : asking ? (
        <span className="encrypted-prompt">
          <input
            type="password"
            className="encrypted-password-input"
            value={password_input}
            placeholder="输入密码解锁"
            onChange={(event) => set_password_input(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter")
                void handle_unlock();
              else if (event.key === "Escape")
                set_asking(false);
            }}
            disabled={busy}
            autoFocus
          />
          <button
            type="button"
            className="encrypted-action"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => void handle_unlock()}
            disabled={busy}
          >
            {busy ? "解锁中…" : "解锁"}
          </button>
          <button
            type="button"
            className="encrypted-action"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              set_asking(false);
              set_password_input("");
              set_error(null);
            }}
            disabled={busy}
          >
            取消
          </button>
          {error && <span className="encrypted-error">{error}</span>}
        </span>
      ) : (
        <span className="encrypted-locked-content">
          <button
            type="button"
            className="encrypted-chip"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              set_asking(true);
              set_error(null);
            }}
            title="点击输入密码解锁查看或编辑"
          >
            🔒 加密文本{attrs.hint ? ` · ${attrs.hint}` : ""}
          </button>
          <button
            type="button"
            className="encrypted-remove"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => deleteNode()}
            title="移除该加密文本节点"
          >
            ×
          </button>
        </span>
      )}
    </NodeViewWrapper>
  );
}

// TipTap 自定义加密文本节点（行内原子节点，密文保存于节点属性）
export const EncryptedText = Node.create({
  name: "encryptedText",
  inline: true,
  group: "inline",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      version: { default: 1 },
      ciphertext: { default: "" },
      iv: { default: "" },
      salt: { default: "" },
      iterations: { default: 120000 },
      hint: { default: "" },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-encrypted-text]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-encrypted-text": "true" })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(EncryptedTextView);
  },
});
