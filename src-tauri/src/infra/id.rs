use crate::infra::error::AppError;
use uuid::Uuid;

// 实体 ID 最大长度
const MAX_ID_LEN: usize = 64;

// 生成时间有序实体 ID
pub fn new_id() -> String {
    Uuid::now_v7().to_string()
}

// 校验实体 ID 是否安全可用
pub fn validate_id(id: &str) -> Result<(), AppError> {
    let valid = !id.is_empty()
        && id.len() <= MAX_ID_LEN
        && id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_');
    // 拒绝空值、超长与路径分隔等非法字符
    if !valid {
        return Err(AppError::InvalidId(id.to_string()));
    }
    Ok(())
}
