use crate::infra::error::AppError;
use serde_json::{json, Value};

// 当前支持的结构版本
pub const CURRENT_SCHEMA_VERSION: u32 = 1;

// 名称与标题最大字符数
const MAX_NAME_CHARS: usize = 200;

// 校验实体结构版本是否受支持
pub fn ensure_supported_version(version: u32, entity: &str) -> Result<(), AppError> {
    // 拒绝零版本或高于当前支持版本的实体
    if version == 0 || version > CURRENT_SCHEMA_VERSION {
        return Err(AppError::UnsupportedVersion(format!(
            "{entity} 结构版本 {version} 不受支持（当前支持 1..={CURRENT_SCHEMA_VERSION}）"
        )));
    }
    Ok(())
}

// 校验文本不含控制字符
fn ensure_no_control_chars(value: &str, field: &str) -> Result<(), AppError> {
    // 控制字符可能破坏展示与文件格式
    if value.chars().any(|ch| ch.is_control()) {
        return Err(AppError::Validation(format!(
            "{field}不能包含控制字符"
        )));
    }
    Ok(())
}

// 规范化必填名称
pub fn normalize_required_name(raw: &str, field: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    // 必填名称不能为空
    if trimmed.is_empty() {
        return Err(AppError::Validation(format!("{field}不能为空")));
    }
    // 名称长度受限
    if trimmed.chars().count() > MAX_NAME_CHARS {
        return Err(AppError::Validation(format!(
            "{field}长度不能超过 {MAX_NAME_CHARS} 个字符"
        )));
    }
    ensure_no_control_chars(trimmed, field)?;
    Ok(trimmed.to_string())
}

// 规范化可空标题
pub fn normalize_optional_title(raw: &str, field: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    // 标题长度受限
    if trimmed.chars().count() > MAX_NAME_CHARS {
        return Err(AppError::Validation(format!(
            "{field}长度不能超过 {MAX_NAME_CHARS} 个字符"
        )));
    }
    ensure_no_control_chars(trimmed, field)?;
    Ok(trimmed.to_string())
}

// 校验附件哈希为 64 位十六进制字符串
pub fn validate_hash(hash: &str) -> Result<(), AppError> {
    let valid = hash.len() == 64 && hash.chars().all(|ch| ch.is_ascii_hexdigit());
    // 哈希用于内容寻址，必须是合法的 64 位十六进制串
    if !valid {
        return Err(AppError::Validation(format!("附件哈希格式非法：{hash}")));
    }
    Ok(())
}

// 校验文档正文符合 ProseMirror 文档结构
pub fn validate_document_content(content: &Value) -> Result<(), AppError> {
    let Some(object) = content.as_object() else {
        return Err(AppError::Validation("文档正文必须是 JSON 对象".to_string()));
    };
    // 顶层节点类型必须为 doc
    if object.get("type").and_then(Value::as_str) != Some("doc") {
        return Err(AppError::Validation(
            "文档正文顶层节点类型必须为 doc".to_string(),
        ));
    }
    // 若存在 content 字段则必须为数组
    if let Some(children) = object.get("content") {
        if !children.is_array() {
            return Err(AppError::Validation(
                "文档正文 content 字段必须为数组".to_string(),
            ));
        }
    }
    Ok(())
}

// 构造空文档正文
pub fn empty_document_content() -> Value {
    json!({ "type": "doc", "content": [{ "type": "paragraph" }] })
}
