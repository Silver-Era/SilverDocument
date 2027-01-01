use crate::domain::validation::{
    empty_document_content, normalize_bookmark_color, normalize_bookmark_description,
    normalize_bookmark_kind, normalize_bookmark_tags, normalize_bookmark_times,
    normalize_optional_title, normalize_required_name, validate_hash, CURRENT_SCHEMA_VERSION,
};
use crate::infra::error::AppError;
use crate::infra::id::{new_id, validate_id};
use crate::infra::time::now_iso8601;
use serde::{Deserialize, Serialize};
use serde_json::Value;

// 文档库元数据
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Library {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
    pub app_version: String,
    // 书架模型是否已完成初始化迁移
    #[serde(default)]
    pub shelves_ready: bool,
}

impl Library {
    // 创建新的文档库元数据
    pub fn new(name: &str) -> Result<Self, AppError> {
        let now = now_iso8601();
        Ok(Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            id: new_id(),
            name: normalize_required_name(name, "文档库名称")?,
            created_at: now.clone(),
            updated_at: now,
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            shelves_ready: false,
        })
    }
}

// 书架元数据（书架为显式集合，书籍可归属某个书架或不属于任何书架）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Bookshelf {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

impl Bookshelf {
    // 创建新的书架元数据
    pub fn new(name: &str, sort_order: i64) -> Result<Self, AppError> {
        let now = now_iso8601();
        Ok(Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            id: new_id(),
            name: normalize_required_name(name, "书架名称")?,
            sort_order,
            created_at: now.clone(),
            updated_at: now,
        })
    }
}

// 书籍元数据（shelf_id 为空表示未上架，sort_order 在所属分组内排序）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Book {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    // 所属书架 ID，空表示未上架（独立书库）
    #[serde(default)]
    pub shelf_id: Option<String>,
    pub sort_order: i64,
    pub description: String,
    // 自定义书封哈希：正面、背面、侧面（书脊），空表示使用默认占位书封
    #[serde(default)]
    pub cover_front: Option<String>,
    #[serde(default)]
    pub cover_back: Option<String>,
    #[serde(default)]
    pub cover_spine: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub deleted_at: Option<String>,
}

impl Book {
    // 创建未上架的新书籍元数据
    pub fn new(name: &str, sort_order: i64) -> Result<Self, AppError> {
        Self::new_in_shelf(name, None, sort_order)
    }

    // 创建指定书架归属的新书籍元数据
    pub fn new_in_shelf(
        name: &str,
        shelf_id: Option<String>,
        sort_order: i64,
    ) -> Result<Self, AppError> {
        // 校验所属书架 ID 格式
        if let Some(shelf_id) = &shelf_id {
            validate_id(shelf_id)?;
        }
        let now = now_iso8601();
        Ok(Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            id: new_id(),
            name: normalize_required_name(name, "书籍名称")?,
            shelf_id,
            sort_order,
            description: String::new(),
            cover_front: None,
            cover_back: None,
            cover_spine: None,
            created_at: now.clone(),
            updated_at: now,
            deleted_at: None,
        })
    }
}

// 目录元数据（书籍内部层级，可无限嵌套，带可编辑介绍字段）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Directory {
    pub schema_version: u32,
    pub id: String,
    pub book_id: String,
    pub parent_id: Option<String>,
    pub name: String,
    pub description: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

impl Directory {
    // 创建新的目录元数据
    pub fn new(
        book_id: &str,
        parent_id: Option<String>,
        name: &str,
        sort_order: i64,
    ) -> Result<Self, AppError> {
        validate_id(book_id)?;
        // 校验父目录 ID 格式
        if let Some(parent) = &parent_id {
            validate_id(parent)?;
        }
        let now = now_iso8601();
        Ok(Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            id: new_id(),
            book_id: book_id.to_string(),
            parent_id,
            name: normalize_required_name(name, "目录名称")?,
            description: String::new(),
            sort_order,
            created_at: now.clone(),
            updated_at: now,
        })
    }
}

// 文档元数据与正文（可挂在目录下或直接位于书籍根下）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Document {
    pub schema_version: u32,
    pub id: String,
    pub book_id: String,
    #[serde(default)]
    pub directory_id: Option<String>,
    pub title: String,
    pub content: Value,
    // 独立位图布局字段：保存特殊附件占用位图链表（旧文档缺失时按 None 兼容）
    #[serde(default)]
    pub bitmap_layout: Option<Value>,
    #[serde(default)]
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

impl Document {
    // 创建新的空文档
    pub fn new(
        book_id: &str,
        directory_id: Option<String>,
        title: &str,
        sort_order: i64,
    ) -> Result<Self, AppError> {
        validate_id(book_id)?;
        // 校验所属目录 ID 格式
        if let Some(directory_id) = &directory_id {
            validate_id(directory_id)?;
        }
        let normalized_title = normalize_optional_title(title, "文档标题")?;
        let now = now_iso8601();
        Ok(Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            id: new_id(),
            book_id: book_id.to_string(),
            directory_id,
            // 空标题保持为空，由界面以“未命名文档”占位符展示
            title: normalized_title,
            content: empty_document_content(),
            bitmap_layout: None,
            sort_order,
            created_at: now.clone(),
            updated_at: now,
        })
    }
}

// 小记（独立于书架）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Note {
    pub schema_version: u32,
    pub id: String,
    pub title: String,
    pub content: Value,
    pub tags: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

impl Note {
    // 创建新的空小记
    pub fn new(title: &str) -> Result<Self, AppError> {
        let now = now_iso8601();
        Ok(Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            id: new_id(),
            title: normalize_optional_title(title, "小记标题")?,
            content: empty_document_content(),
            tags: Vec::new(),
            created_at: now.clone(),
            updated_at: now,
        })
    }
}

// 书籍级书签定义（可挂载到本书多篇文档）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Bookmark {
    pub schema_version: u32,
    pub id: String,
    pub book_id: String,
    pub name: String,
    pub tags: Vec<String>,
    pub color: String,
    pub kind: String,
    pub description: String,
    #[serde(default)]
    pub start_at: Option<String>,
    #[serde(default)]
    pub end_at: Option<String>,
    #[serde(default)]
    pub deadline_at: Option<String>,
    #[serde(default)]
    pub document_ids: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

impl Bookmark {
    // 创建新的书籍级书签定义
    pub fn new(
        book_id: &str,
        name: &str,
        tags: Vec<String>,
        color: &str,
        kind: &str,
        description: &str,
        start_at: Option<String>,
        end_at: Option<String>,
        deadline_at: Option<String>,
    ) -> Result<Self, AppError> {
        validate_id(book_id)?;
        let normalized_kind = normalize_bookmark_kind(kind)?;
        let normalized_times =
            normalize_bookmark_times(&normalized_kind, start_at, end_at, deadline_at)?;
        let now = now_iso8601();
        Ok(Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            id: new_id(),
            book_id: book_id.to_string(),
            name: normalize_required_name(name, "书签名称")?,
            tags: normalize_bookmark_tags(tags)?,
            color: normalize_bookmark_color(color)?,
            kind: normalized_kind,
            description: normalize_bookmark_description(description)?,
            start_at: normalized_times.0,
            end_at: normalized_times.1,
            deadline_at: normalized_times.2,
            document_ids: Vec::new(),
            created_at: now.clone(),
            updated_at: now,
        })
    }
}

// 应用级编辑器快捷键定义
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Keybinding {
    pub action: String,
    pub keys: String,
}

// 应用级快捷词定义（触发词替换为预定义内容或调用编辑器工具）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ShortcutWord {
    pub schema_version: u32,
    pub id: String,
    pub trigger: String,
    pub content: String,
    pub description: String,
    // 快捷词类型：text 插入文本 / tool 调用编辑器工具（旧数据默认 text）
    #[serde(default = "default_shortcut_kind")]
    pub kind: String,
    // 工具动作 ID（kind 为 tool 时生效）
    #[serde(default)]
    pub tool_action: String,
    pub created_at: String,
    pub updated_at: String,
}

// 旧快捷词数据缺少类型字段时按文本快捷词兼容
fn default_shortcut_kind() -> String {
    "text".to_string()
}

// 书籍级文件链（有序链项集合）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FileChain {
    pub schema_version: u32,
    pub book_id: String,
    #[serde(default)]
    pub items: Vec<FileChainItem>,
    pub created_at: String,
    pub updated_at: String,
}

impl FileChain {
    // 创建空文件链
    pub fn empty(book_id: &str) -> Result<Self, AppError> {
        validate_id(book_id)?;
        let now = now_iso8601();
        Ok(Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            book_id: book_id.to_string(),
            items: Vec::new(),
            created_at: now.clone(),
            updated_at: now,
        })
    }
}

// 文件链链项（书内文档或附件）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FileChainItem {
    pub id: String,
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub document_id: Option<String>,
    #[serde(default)]
    pub anchor: Option<String>,
    #[serde(default)]
    pub asset_hash: Option<String>,
    #[serde(default)]
    pub asset_name: Option<String>,
    #[serde(default)]
    pub asset_mime: Option<String>,
    #[serde(default)]
    pub asset_size: Option<u64>,
    #[serde(default)]
    pub asset_ext: Option<String>,
    pub created_at: String,
}

impl FileChainItem {
    // 由书内文档构造链项（可带标题锚点）
    pub fn from_document(document: &Document, anchor: Option<String>) -> Result<Self, AppError> {
        Self::from_document_fields(&document.id, &document.title, anchor)
    }

    // 由文档标识与标题构造链项（供索引记录直接生成链项）
    pub fn from_document_fields(
        document_id: &str,
        title: &str,
        anchor: Option<String>,
    ) -> Result<Self, AppError> {
        let normalized_anchor = anchor
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());
        // 空标题在文件链与阅读窗使用默认占位名称
        let display_title = if title.trim().is_empty() {
            "未命名文档".to_string()
        } else {
            title.to_string()
        };
        Ok(Self {
            id: new_id(),
            kind: "document".to_string(),
            title: display_title,
            document_id: Some(document_id.to_string()),
            anchor: normalized_anchor,
            asset_hash: None,
            asset_name: None,
            asset_mime: None,
            asset_size: None,
            asset_ext: None,
            created_at: now_iso8601(),
        })
    }

    // 由附件元数据构造链项
    pub fn from_asset(meta: &AssetMeta, title: Option<String>) -> Result<Self, AppError> {
        let custom_title = title.unwrap_or_default();
        let trimmed = custom_title.trim();
        let final_title = if trimmed.is_empty() {
            meta.original_name.clone()
        } else {
            normalize_optional_title(trimmed, "链项名称")?
        };
        Ok(Self {
            id: new_id(),
            kind: "attachment".to_string(),
            title: if final_title.is_empty() {
                meta.original_name.clone()
            } else {
                final_title
            },
            document_id: None,
            anchor: None,
            asset_hash: Some(meta.hash.clone()),
            asset_name: Some(meta.original_name.clone()),
            asset_mime: Some(meta.mime.clone()),
            asset_size: Some(meta.size),
            asset_ext: Some(meta.ext.clone()),
            created_at: now_iso8601(),
        })
    }
}

// 附件元数据（二进制按内容哈希寻址存储）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AssetMeta {
    pub schema_version: u32,
    pub hash: String,
    pub size: u64,
    pub mime: String,
    pub original_name: String,
    pub ext: String,
    pub created_at: String,
}

impl AssetMeta {
    // 创建新的附件元数据
    pub fn new(
        hash: &str,
        size: u64,
        mime: &str,
        original_name: &str,
        ext: &str,
    ) -> Result<Self, AppError> {
        validate_hash(hash)?;
        let normalized_ext = ext.trim().to_ascii_lowercase();
        // 扩展名仅允许字母数字且长度受限
        let valid_ext = normalized_ext.len() <= 16
            && normalized_ext.chars().all(|ch| ch.is_ascii_alphanumeric());
        if !valid_ext {
            return Err(AppError::Validation(format!(
                "附件扩展名格式非法：{ext}"
            )));
        }
        let normalized_mime = mime.trim();
        Ok(Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            hash: hash.to_string(),
            size,
            mime: if normalized_mime.is_empty() {
                "application/octet-stream".to_string()
            } else {
                normalized_mime.to_string()
            },
            original_name: normalize_required_name(original_name, "附件文件名")?,
            ext: normalized_ext,
            created_at: now_iso8601(),
        })
    }
}
