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

// 校验位图布局字段：仅允许 JSON 对象（空值由调用方以 None 表达）
pub fn validate_bitmap_layout(layout: &Value) -> Result<(), AppError> {
    if !layout.is_object() {
        return Err(AppError::Validation(
            "位图布局必须是 JSON 对象".to_string(),
        ));
    }
    Ok(())
}

// 构造空文档正文
pub fn empty_document_content() -> Value {
    json!({ "type": "doc", "content": [{ "type": "paragraph" }] })
}

// 书签类型：普通标签书签、倒计时书签与正计时书签
pub const BOOKMARK_KIND_TAG: &str = "tag";
pub const BOOKMARK_KIND_COUNTDOWN: &str = "countdown";
pub const BOOKMARK_KIND_COUNTUP: &str = "countup";

// 规范化书签类型
pub fn normalize_bookmark_kind(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    // 仅支持普通标签、倒计时与正计时三种书签形式
    if trimmed != BOOKMARK_KIND_TAG
        && trimmed != BOOKMARK_KIND_COUNTDOWN
        && trimmed != BOOKMARK_KIND_COUNTUP
    {
        return Err(AppError::Validation(format!(
            "未知书签类型：{raw}（仅支持 tag、countdown 或 countup）"
        )));
    }
    Ok(trimmed.to_string())
}

// 规范化书签标签组：去空白、去重并保留顺序
pub fn normalize_bookmark_tags(raw: Vec<String>) -> Result<Vec<String>, AppError> {
    let mut tags = Vec::new();
    for item in raw {
        let trimmed = item.trim();
        // 跳过空标签
        if trimmed.is_empty() {
            continue;
        }
        // 单个标签长度受限
        if trimmed.chars().count() > 50 {
            return Err(AppError::Validation(
                "书签标签长度不能超过 50 个字符".to_string(),
            ));
        }
        ensure_no_control_chars(trimmed, "书签标签")?;
        // 重复标签只保留首次出现
        if !tags.iter().any(|existing| existing == trimmed) {
            tags.push(trimmed.to_string());
        }
    }
    // 标签数量受限
    if tags.len() > 20 {
        return Err(AppError::Validation(
            "单个书签最多只能定义 20 个标签".to_string(),
        ));
    }
    Ok(tags)
}

// 规范化书签颜色值（十六进制颜色或预置名称）
pub fn normalize_bookmark_color(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    // 留空时使用默认主题色
    if trimmed.is_empty() {
        return Ok("#4f6b86".to_string());
    }
    let valid = trimmed.len() <= 32
        && trimmed
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '#');
    if !valid {
        return Err(AppError::Validation(format!("书签颜色格式非法：{raw}")));
    }
    Ok(trimmed.to_string())
}

// 规范化书签说明文本
pub fn normalize_bookmark_description(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    // 说明长度受限
    if trimmed.chars().count() > 2000 {
        return Err(AppError::Validation(
            "书签说明长度不能超过 2000 个字符".to_string(),
        ));
    }
    Ok(trimmed.to_string())
}

// 校验并规范化书签时间字段（起止时间与截止时间）
pub fn normalize_bookmark_times(
    kind: &str,
    start_at: Option<String>,
    end_at: Option<String>,
    deadline_at: Option<String>,
) -> Result<(Option<String>, Option<String>, Option<String>), AppError> {
    // 普通标签书签不保存时间字段
    if kind == BOOKMARK_KIND_TAG {
        return Ok((None, None, None));
    }
    let format = |time: chrono::DateTime<chrono::Utc>| {
        time.to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
    };
    let parse_optional_time = |raw: Option<String>,
                               field: &str|
     -> Result<Option<chrono::DateTime<chrono::Utc>>, AppError> {
        let value = raw.unwrap_or_default();
        let trimmed = value.trim();
        // 空字符串视为未提供该时间
        if trimmed.is_empty() {
            return Ok(None);
        }
        chrono::DateTime::parse_from_rfc3339(trimmed)
            .map(|time| Some(time.with_timezone(&chrono::Utc)))
            .map_err(|_| AppError::Validation(format!("{field}格式非法：{trimmed}")))
    };
    // 正计时书签：开始时间必填，结束时间可选，不使用截止时间
    if kind == BOOKMARK_KIND_COUNTUP {
        let start = parse_optional_time(start_at, "开始时间")?
            .ok_or_else(|| AppError::Validation("正计时书签缺少开始时间".to_string()))?;
        let end = parse_optional_time(end_at, "结束时间")?;
        // 若提供结束时间，则不得早于开始时间
        if let Some(end_time) = end {
            if start > end_time {
                return Err(AppError::Validation(
                    "正计时书签结束时间不能早于开始时间".to_string(),
                ));
            }
        }
        return Ok((Some(format(start)), end.map(format), None));
    }
    let parse_required_time = |raw: Option<String>, field: &str| -> Result<chrono::DateTime<chrono::Utc>, AppError> {
        parse_optional_time(raw, field)?
            .ok_or_else(|| AppError::Validation(format!("倒计时书签缺少{field}")))
    };
    let start = parse_required_time(start_at, "开始时间")?;
    let end = parse_required_time(end_at, "结束时间")?;
    let deadline = parse_required_time(deadline_at, "截止时间")?;
    // 开始时间不得晚于结束时间
    if start > end {
        return Err(AppError::Validation(
            "倒计时书签开始时间不能晚于结束时间".to_string(),
        ));
    }
    // 开始时间不得晚于截止时间
    if start > deadline {
        return Err(AppError::Validation(
            "倒计时书签开始时间不能晚于截止时间".to_string(),
        ));
    }
    Ok((Some(format(start)), Some(format(end)), Some(format(deadline))))
}
