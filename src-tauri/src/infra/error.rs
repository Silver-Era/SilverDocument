use serde::ser::SerializeStruct;
use serde::{Serialize, Serializer};
use std::path::Path;
use thiserror::Error;

// 应用统一错误类型
#[derive(Debug, Error)]
pub enum AppError {
    #[error("文件读写失败（{path}）：{source}")]
    Io {
        path: String,
        #[source]
        source: std::io::Error,
    },
    #[error("JSON 解析失败（{path}）：{source}")]
    Json {
        path: String,
        #[source]
        source: serde_json::Error,
    },
    #[error("数据校验失败：{0}")]
    Validation(String),
    #[error("实体不存在：{0}")]
    NotFound(String),
    #[error("实体已存在或冲突：{0}")]
    Conflict(String),
    #[error("不支持的格式版本：{0}")]
    UnsupportedVersion(String),
    #[error("非法实体标识：{0}")]
    InvalidId(String),
    #[error("数据库操作失败：{0}")]
    Database(String),
}

impl AppError {
    // 构造文件读写错误
    pub fn io(path: impl AsRef<Path>, source: std::io::Error) -> Self {
        Self::Io {
            path: path.as_ref().display().to_string(),
            source,
        }
    }

    // 构造 JSON 解析错误
    pub fn json(path: impl AsRef<Path>, source: serde_json::Error) -> Self {
        Self::Json {
            path: path.as_ref().display().to_string(),
            source,
        }
    }

    // 构造数据库错误
    pub fn database(message: impl Into<String>) -> Self {
        Self::Database(message.into())
    }

    // 获取错误码
    pub fn code(&self) -> &'static str {
        match self {
            Self::Io { .. } => "io",
            Self::Json { .. } => "json",
            Self::Validation(_) => "validation",
            Self::NotFound(_) => "not_found",
            Self::Conflict(_) => "conflict",
            Self::UnsupportedVersion(_) => "unsupported_version",
            Self::InvalidId(_) => "invalid_id",
            Self::Database(_) => "database",
        }
    }

    // 获取错误消息
    pub fn message(&self) -> String {
        self.to_string()
    }
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut state = serializer.serialize_struct("AppError", 2)?;
        state.serialize_field("code", self.code())?;
        state.serialize_field("message", &self.message())?;
        state.end()
    }
}
