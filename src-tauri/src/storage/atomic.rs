use crate::infra::error::AppError;
use crate::infra::id::new_id;
use serde::de::DeserializeOwned;
use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;

// 读取 JSON 文件
pub fn read_json<T: DeserializeOwned>(path: &Path) -> Result<T, AppError> {
    let text = fs::read_to_string(path).map_err(|err| AppError::io(path, err))?;
    serde_json::from_str(&text).map_err(|err| AppError::json(path, err))
}

// 原子写入 JSON 文件
pub fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<(), AppError> {
    let mut bytes = serde_json::to_vec_pretty(value).map_err(|err| AppError::json(path, err))?;
    bytes.push(b'\n');
    write_bytes_atomic(path, &bytes)
}

// 原子写入字节内容
pub fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::Validation(format!("路径缺少父目录：{}", path.display())))?;
    // 确保目标目录存在
    fs::create_dir_all(parent).map_err(|err| AppError::io(parent, err))?;
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| AppError::Validation(format!("非法文件路径：{}", path.display())))?;
    // 临时文件与目标文件同目录，保证重命名原子性
    let temp_path = path.with_file_name(format!(".{file_name}.{}.tmp", new_id()));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp_path)
        .map_err(|err| AppError::io(&temp_path, err))?;

    // 写入并落盘，失败时清理临时文件
    let write_result = (|| -> Result<(), AppError> {
        file.write_all(bytes)
            .map_err(|err| AppError::io(&temp_path, err))?;
        file.sync_all()
            .map_err(|err| AppError::io(&temp_path, err))?;
        Ok(())
    })();

    // 写入失败不留下半成品
    if let Err(err) = write_result {
        let _ = fs::remove_file(&temp_path);
        return Err(err);
    }

    // 原子替换目标文件，失败时清理临时文件
    if let Err(err) = fs::rename(&temp_path, path) {
        let _ = fs::remove_file(&temp_path);
        return Err(AppError::io(path, err));
    }
    Ok(())
}
