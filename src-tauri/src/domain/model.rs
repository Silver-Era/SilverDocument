use crate::domain::validation::{
    empty_document_content, normalize_optional_title, normalize_required_name, validate_hash,
    CURRENT_SCHEMA_VERSION,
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
            // 空标题使用默认标题
            title: if normalized_title.is_empty() {
                "未命名文档".to_string()
            } else {
                normalized_title
            },
            content: empty_document_content(),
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
