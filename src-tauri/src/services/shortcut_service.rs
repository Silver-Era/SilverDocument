use crate::domain::model::ShortcutWord;
use crate::domain::validation::CURRENT_SCHEMA_VERSION;
use crate::infra::error::AppError;
use crate::infra::id::{new_id, validate_id};
use crate::infra::time::now_iso8601;
use crate::services::library_service::AppState;
use crate::storage::atomic::{read_json, write_json_atomic};
use std::path::Path;

// 触发词最大长度
const MAX_TRIGGER_CHARS: usize = 32;
// 预定义内容最大长度
const MAX_CONTENT_CHARS: usize = 20000;
// 说明最大长度
const MAX_DESCRIPTION_CHARS: usize = 100;

// 读取全部快捷词
pub fn list_shortcut_words(state: &AppState) -> Result<Vec<ShortcutWord>, AppError> {
    read_words(&state.shortcut_words_file())
}

// 创建快捷词
pub fn create_shortcut_word(
    state: &AppState,
    trigger: &str,
    content: &str,
    description: Option<&str>,
) -> Result<ShortcutWord, AppError> {
    let path = state.shortcut_words_file();
    let mut words = read_words(&path)?;
    let normalized_trigger = normalize_trigger(trigger)?;
    // 触发词不得与现有快捷词重复
    ensure_trigger_unique(&words, &normalized_trigger, None)?;
    let normalized_content = normalize_content(content)?;
    let normalized_description = normalize_description(description.unwrap_or(""))?;
    let now = now_iso8601();
    let word = ShortcutWord {
        schema_version: CURRENT_SCHEMA_VERSION,
        id: new_id(),
        trigger: normalized_trigger,
        content: normalized_content,
        description: normalized_description,
        created_at: now.clone(),
        updated_at: now,
    };
    words.push(word.clone());
    write_json_atomic(&path, &words)?;
    Ok(word)
}

// 更新快捷词（未提供的字段保持原值）
pub fn update_shortcut_word(
    state: &AppState,
    id: &str,
    trigger: Option<&str>,
    content: Option<&str>,
    description: Option<&str>,
) -> Result<ShortcutWord, AppError> {
    validate_id(id)?;
    let path = state.shortcut_words_file();
    let mut words = read_words(&path)?;
    let Some(position) = words.iter().position(|word| word.id == id) else {
        return Err(AppError::NotFound(format!("快捷词不存在：{id}")));
    };
    if let Some(new_trigger) = trigger {
        let normalized_trigger = normalize_trigger(new_trigger)?;
        // 排除自身后校验触发词唯一
        ensure_trigger_unique(&words, &normalized_trigger, Some(id))?;
        words[position].trigger = normalized_trigger;
    }
    if let Some(new_content) = content {
        words[position].content = normalize_content(new_content)?;
    }
    if let Some(new_description) = description {
        words[position].description = normalize_description(new_description)?;
    }
    words[position].updated_at = now_iso8601();
    let updated = words[position].clone();
    write_json_atomic(&path, &words)?;
    Ok(updated)
}

// 删除快捷词
pub fn delete_shortcut_word(state: &AppState, id: &str) -> Result<(), AppError> {
    validate_id(id)?;
    let path = state.shortcut_words_file();
    let mut words = read_words(&path)?;
    let Some(position) = words.iter().position(|word| word.id == id) else {
        return Err(AppError::NotFound(format!("快捷词不存在：{id}")));
    };
    words.remove(position);
    write_json_atomic(&path, &words)
}

// 读取快捷词配置文件（不存在视为空列表）
fn read_words(path: &Path) -> Result<Vec<ShortcutWord>, AppError> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    read_json(path)
}

// 规范化并校验触发词
fn normalize_trigger(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    // 触发词不能为空
    if trimmed.is_empty() {
        return Err(AppError::Validation("快捷词触发词不能为空".to_string()));
    }
    // 触发词长度受限
    if trimmed.chars().count() > MAX_TRIGGER_CHARS {
        return Err(AppError::Validation(format!(
            "快捷词触发词长度不能超过 {MAX_TRIGGER_CHARS} 个字符"
        )));
    }
    // 触发词不能包含空白或控制字符
    if trimmed.chars().any(|ch| ch.is_whitespace() || ch.is_control()) {
        return Err(AppError::Validation(
            "快捷词触发词不能包含空白或控制字符".to_string(),
        ));
    }
    Ok(trimmed.to_string())
}

// 规范化并校验预定义内容
fn normalize_content(raw: &str) -> Result<String, AppError> {
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    // 内容不能为空
    if normalized.trim().is_empty() {
        return Err(AppError::Validation("快捷词内容不能为空".to_string()));
    }
    // 内容长度受限
    if normalized.chars().count() > MAX_CONTENT_CHARS {
        return Err(AppError::Validation(format!(
            "快捷词内容长度不能超过 {MAX_CONTENT_CHARS} 个字符"
        )));
    }
    Ok(normalized)
}

// 规范化并校验说明
fn normalize_description(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.chars().count() > MAX_DESCRIPTION_CHARS {
        return Err(AppError::Validation(format!(
            "快捷词说明长度不能超过 {MAX_DESCRIPTION_CHARS} 个字符"
        )));
    }
    Ok(trimmed.to_string())
}

// 校验触发词是否唯一（忽略大小写）
fn ensure_trigger_unique(
    words: &[ShortcutWord],
    trigger: &str,
    exclude_id: Option<&str>,
) -> Result<(), AppError> {
    let target_lower = trigger.to_lowercase();
    let duplicate = words.iter().any(|word| {
        Some(word.id.as_str()) != exclude_id && word.trigger.to_lowercase() == target_lower
    });
    if duplicate {
        return Err(AppError::Conflict(format!(
            "快捷词触发词已存在：{trigger}"
        )));
    }
    Ok(())
}
