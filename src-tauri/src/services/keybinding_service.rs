use crate::domain::model::Keybinding;
use crate::infra::error::AppError;
use crate::services::library_service::AppState;
use crate::storage::atomic::{read_json, write_json_atomic};
use std::collections::HashSet;

// 允许自定义快捷键的编辑器动作集合
pub const KEYBINDING_ACTIONS: &[&str] = &[
    "bold",
    "italic",
    "underline",
    "strike",
    "highlight",
    "inlineCode",
    "heading1",
    "heading2",
    "heading3",
    "bulletList",
    "orderedList",
    "blockquote",
    "codeBlock",
    "link",
    "clearFormat",
    "horizontalRule",
    "encryptText",
    "shortcutWords",
    "insertGallery",
    "insertAttachment",
    "undo",
    "redo",
];

// 默认快捷键表
const DEFAULT_KEYBINDINGS: &[(&str, &str)] = &[
    ("bold", "Mod-b"),
    ("italic", "Mod-i"),
    ("underline", "Mod-u"),
    ("strike", "Mod-Shift-s"),
    ("highlight", "Mod-Shift-h"),
    ("inlineCode", "Mod-e"),
    ("heading1", "Mod-Alt-1"),
    ("heading2", "Mod-Alt-2"),
    ("heading3", "Mod-Alt-3"),
    ("bulletList", "Mod-Shift-8"),
    ("orderedList", "Mod-Shift-7"),
    ("blockquote", "Mod-Shift-b"),
    ("codeBlock", "Mod-Alt-c"),
    ("link", "Mod-k"),
    ("clearFormat", "Mod-Shift-x"),
    ("horizontalRule", "Mod-Alt-h"),
    ("encryptText", "Mod-Alt-e"),
    ("shortcutWords", "Mod-Alt-k"),
    ("insertGallery", "Mod-Shift-g"),
    ("insertAttachment", "Mod-Shift-a"),
    ("undo", "Mod-z"),
    ("redo", "Mod-Shift-z"),
];

// 允许的命名按键（小写映射）
const NAMED_KEYS: &[&str] = &[
    "enter",
    "tab",
    "space",
    "backspace",
    "delete",
    "escape",
    "arrowup",
    "arrowdown",
    "arrowleft",
    "arrowright",
    "home",
    "end",
    "pageup",
    "pagedown",
    "insert",
    "comma",
    "period",
    "slash",
    "minus",
    "equal",
    "bracketleft",
    "bracketright",
    "backquote",
    "quote",
    "semicolon",
    "backslash",
    "f1",
    "f2",
    "f3",
    "f4",
    "f5",
    "f6",
    "f7",
    "f8",
    "f9",
    "f10",
    "f11",
    "f12",
];

// 获取默认快捷键表
pub fn default_keybindings() -> Vec<Keybinding> {
    DEFAULT_KEYBINDINGS
        .iter()
        .map(|(action, keys)| Keybinding {
            action: (*action).to_string(),
            keys: (*keys).to_string(),
        })
        .collect()
}

// 读取当前生效的全部快捷键（缺失项回落默认值）
pub fn list_keybindings(state: &AppState) -> Result<Vec<Keybinding>, AppError> {
    let path = state.keybindings_file();
    let mut merged = default_keybindings();
    if path.exists() {
        let stored: Vec<Keybinding> = read_json(&path)?;
        // 仅接受合法动作的已存配置覆盖默认值
        for entry in stored {
            if let Some(target) = merged.iter_mut().find(|item| item.action == entry.action) {
                if let Ok(keys) = normalize_keys(&entry.keys) {
                    target.keys = keys;
                }
            }
        }
    }
    Ok(merged)
}

// 更新快捷键配置（仅更新传入的动作，其余保持默认/已存值）
pub fn update_keybindings(
    state: &AppState,
    entries: Vec<Keybinding>,
) -> Result<Vec<Keybinding>, AppError> {
    let path = state.keybindings_file();
    let mut merged = list_keybindings(state)?;
    for entry in entries {
        let action = entry.action.trim();
        // 校验动作必须存在于支持的集合
        if !KEYBINDING_ACTIONS.contains(&action) {
            return Err(AppError::Validation(format!(
                "未知的快捷键动作：{}",
                entry.action
            )));
        }
        let keys = normalize_keys(&entry.keys)?;
        if let Some(target) = merged.iter_mut().find(|item| item.action == action) {
            target.keys = keys;
        }
    }
    // 校验最终键位不得重复
    ensure_unique_keys(&merged)?;
    write_json_atomic(&path, &merged)?;
    Ok(merged)
}

// 恢复默认快捷键
pub fn reset_keybindings(state: &AppState) -> Result<Vec<Keybinding>, AppError> {
    let path = state.keybindings_file();
    if path.exists() {
        std::fs::remove_file(&path).map_err(|err| AppError::io(&path, err))?;
    }
    Ok(default_keybindings())
}

// 局部恢复指定动作的默认快捷键（保留其他自定义动作）
pub fn reset_keybindings_for_actions(
    state: &AppState,
    actions: Vec<String>,
) -> Result<Vec<Keybinding>, AppError> {
    // 空动作列表视为全部恢复默认
    if actions.is_empty() {
        return reset_keybindings(state);
    }
    let path = state.keybindings_file();
    let defaults = default_keybindings();
    let mut merged = list_keybindings(state)?;
    for raw_action in actions {
        let action = raw_action.trim();
        // 校验动作必须存在于支持的集合
        if !KEYBINDING_ACTIONS.contains(&action) {
            return Err(AppError::Validation(format!(
                "未知的快捷键动作：{raw_action}"
            )));
        }
        let Some(default_entry) = defaults.iter().find(|item| item.action == action) else {
            continue;
        };
        // 将目标动作键位恢复为默认值
        if let Some(target) = merged.iter_mut().find(|item| item.action == action) {
            target.keys = default_entry.keys.clone();
        }
    }
    // 恢复后仍需保证全部键位不冲突
    ensure_unique_keys(&merged)?;
    // 若全部动作已与默认一致则删除配置文件
    let all_default = merged.iter().all(|item| {
        defaults
            .iter()
            .any(|default| default.action == item.action && default.keys == item.keys)
    });
    if all_default {
        if path.exists() {
            std::fs::remove_file(&path).map_err(|err| AppError::io(&path, err))?;
        }
        return Ok(defaults);
    }
    write_json_atomic(&path, &merged)?;
    Ok(merged)
}

// 规范化并校验按键串（输出 ProseMirror keymap 格式，如 Mod-Shift-s）
pub fn normalize_keys(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("快捷键不能为空".to_string()));
    }
    let mut modifiers: Vec<&str> = Vec::new();
    let mut key_token: Option<String> = None;
    // 同时接受 "+" 分隔的录入格式与 "-" 分隔的规范存储格式
    let raw_parts: Vec<&str> = if trimmed.contains('+') {
        trimmed.split('+').collect()
    } else {
        trimmed.split('-').collect()
    };
    for part in raw_parts {
        let token = part.trim();
        if token.is_empty() {
            return Err(AppError::Validation(format!("快捷键格式非法：{raw}")));
        }
        let lower = token.to_ascii_lowercase();
        let modifier = match lower.as_str() {
            "mod" | "ctrl" | "control" | "cmdorctrl" | "commandorcontrol" => Some("Mod"),
            "meta" | "cmd" | "command" | "super" => Some("Meta"),
            "alt" | "option" => Some("Alt"),
            "shift" => Some("Shift"),
            _ => None,
        };
        if let Some(modifier) = modifier {
            if modifiers.contains(&modifier) {
                return Err(AppError::Validation(format!(
                    "快捷键修饰键重复：{raw}"
                )));
            }
            modifiers.push(modifier);
            continue;
        }
        // 仅允许一个非修饰键
        if key_token.is_some() {
            return Err(AppError::Validation(format!(
                "快捷键只能包含一个主键：{raw}"
            )));
        }
        let key = normalize_key_token(token)?;
        key_token = Some(key);
    }
    let Some(key) = key_token else {
        return Err(AppError::Validation(format!(
            "快捷键缺少主键：{raw}"
        )));
    };
    // 固定修饰键顺序，保证比较与存储稳定
    let order = ["Mod", "Meta", "Alt", "Shift"];
    let mut parts: Vec<String> = Vec::new();
    for name in order {
        if modifiers.contains(&name) {
            parts.push(name.to_string());
        }
    }
    parts.push(key);
    Ok(parts.join("-"))
}

// 规范化主键名称
fn normalize_key_token(token: &str) -> Result<String, AppError> {
    let lower = token.to_ascii_lowercase();
    // 单字符按键统一小写
    if token.chars().count() == 1 {
        let ch = token.chars().next().unwrap();
        if ch.is_ascii_graphic() {
            return Ok(ch.to_ascii_lowercase().to_string());
        }
        return Err(AppError::Validation(format!("不支持的快捷键主键：{token}")));
    }
    // 命名按键
    if NAMED_KEYS.contains(&lower.as_str()) {
        return Ok(lower);
    }
    Err(AppError::Validation(format!("不支持的快捷键主键：{token}")))
}

// 校验全部动作键位不冲突
fn ensure_unique_keys(entries: &[Keybinding]) -> Result<(), AppError> {
    let mut seen: HashSet<String> = HashSet::new();
    for entry in entries {
        let normalized = entry.keys.to_ascii_lowercase();
        if !seen.insert(normalized.clone()) {
            return Err(AppError::Conflict(format!(
                "快捷键冲突：{} 已被其他动作占用",
                entry.keys
            )));
        }
    }
    Ok(())
}
