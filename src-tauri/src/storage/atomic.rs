use crate::infra::error::AppError;
use crate::infra::id::new_id;
use serde::de::DeserializeOwned;
use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::Path;
use std::time::Duration;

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

// 递归删除目录：优先使用标准库，遇 Windows 目录非空/占用错误时逐项重试清理
pub fn remove_dir_all_retry(path: &Path) -> io::Result<()> {
    // 先尝试标准库递归删除
    match fs::remove_dir_all(path) {
        Ok(()) => return Ok(()),
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(()),
        Err(_) => {}
    }
    // 若目录已不存在则视为成功
    if !path.exists() {
        return Ok(());
    }
    // 逐项删除目录内容，带短暂重试以兼容文件系统短暂占用
    let entries = match fs::read_dir(path) {
        Ok(entries) => entries,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(()),
        Err(err) => return Err(err),
    };
    for entry in entries {
        let entry = entry?;
        let entry_path = entry.path();
        let file_type = entry.file_type()?;
        // 子目录递归删除，普通文件重试删除
        if file_type.is_dir() {
            remove_dir_all_retry(&entry_path)?;
        } else {
            remove_file_retry(&entry_path)?;
        }
    }
    // 删除空目录本身，失败时短暂重试
    for attempt in 0..8 {
        match fs::remove_dir(path) {
            Ok(()) => return Ok(()),
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(()),
            Err(_) if attempt < 7 => {
                std::thread::sleep(Duration::from_millis(20 * (attempt + 1)));
            }
            Err(err) => return Err(err),
        }
    }
    Ok(())
}

// 删除单个文件，遇占用时短暂重试
fn remove_file_retry(path: &Path) -> io::Result<()> {
    for attempt in 0..8 {
        match fs::remove_file(path) {
            Ok(()) => return Ok(()),
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(()),
            Err(_) if attempt < 7 => {
                std::thread::sleep(Duration::from_millis(20 * (attempt + 1)));
            }
            Err(err) => return Err(err),
        }
    }
    Ok(())
}
