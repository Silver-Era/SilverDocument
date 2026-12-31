use crate::domain::model::AssetMeta;
use crate::infra::error::AppError;
use crate::infra::id::new_id;
use crate::services::library_service::LibrarySession;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

// 本地图片预览大小上限（字节）
const MAX_PREVIEW_IMAGE_BYTES: u64 = 30 * 1024 * 1024;
// 允许本地预览与裁剪的图片扩展名
const PREVIEW_IMAGE_EXTENSIONS: [&str; 8] = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"];

// 流式读取分块大小
const HASH_BUFFER_SIZE: usize = 64 * 1024;

// 导入单个本地文件作为附件（拷贝入库并按内容哈希去重）
pub fn import_asset(session: &mut LibrarySession, source_path: &str) -> Result<AssetMeta, AppError> {
    let source = Path::new(source_path);
    let metadata = fs::metadata(source).map_err(|err| AppError::io(source, err))?;
    // 仅允许普通文件入库
    if !metadata.is_file() {
        return Err(AppError::Validation(format!(
            "只能导入普通文件：{}",
            source.display()
        )));
    }
    let hash = hash_file(source)?;
    let size = metadata.len();
    let original_name = source
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| "未命名文件".to_string());
    let ext = sanitize_extension(source);
    let mime = mime_guess::from_path(source)
        .first_or_octet_stream()
        .essence_str()
        .to_string();

    let meta_path = session.store.paths().asset_meta_file(&hash)?;
    let meta = if meta_path.exists() {
        // 相同内容已入库时复用首次元数据
        session.store.load_asset_meta(&hash)?
    } else {
        let meta = AssetMeta::new(&hash, size, &mime, &original_name, &ext)?;
        session.store.save_asset_meta(&meta)?;
        meta
    };
    // 确保二进制已落盘（新入库或元数据存在但二进制缺失时补拷）
    let blob_path = session.store.paths().asset_blob_file(&hash, &meta.ext)?;
    ensure_blob_copied(source, &blob_path)?;
    session.index.upsert_asset(&meta)?;
    Ok(meta)
}

// 从字节数据导入附件（用于裁剪后的书封等生成内容，按内容哈希去重）
pub fn import_asset_bytes(
    session: &mut LibrarySession,
    bytes: Vec<u8>,
    original_name: &str,
    mime: &str,
    ext: &str,
) -> Result<AssetMeta, AppError> {
    // 空内容无法形成有效附件
    if bytes.is_empty() {
        return Err(AppError::Validation("导入内容为空，无法保存附件".to_string()));
    }
    let hash = blake3::hash(&bytes).to_hex().to_string();
    let normalized_ext = sanitize_extension_value(ext);
    // 文件名为空时生成回退名称
    let normalized_name = if original_name.trim().is_empty() {
        if normalized_ext.is_empty() {
            "导入附件.bin".to_string()
        } else {
            format!("导入附件.{normalized_ext}")
        }
    } else {
        original_name.trim().to_string()
    };
    let meta_path = session.store.paths().asset_meta_file(&hash)?;
    let meta = if meta_path.exists() {
        // 相同内容已入库时复用首次元数据
        session.store.load_asset_meta(&hash)?
    } else {
        let meta = AssetMeta::new(&hash, bytes.len() as u64, mime, &normalized_name, &normalized_ext)?;
        session.store.save_asset_meta(&meta)?;
        meta
    };
    // 二进制缺失时原子写入
    let blob_path = session.store.paths().asset_blob_file(&hash, &meta.ext)?;
    if !blob_path.exists() {
        let parent = blob_path.parent().ok_or_else(|| {
            AppError::Validation(format!("附件路径非法：{}", blob_path.display()))
        })?;
        fs::create_dir_all(parent).map_err(|err| AppError::io(parent, err))?;
        let temp_path = parent.join(format!(".{}.tmp", new_id()));
        if let Err(err) = fs::write(&temp_path, &bytes) {
            let _ = fs::remove_file(&temp_path);
            return Err(AppError::io(&temp_path, err));
        }
        if let Err(err) = fs::rename(&temp_path, &blob_path) {
            // 并发情况下目标可能已由其他来源写入
            if blob_path.exists() {
                let _ = fs::remove_file(&temp_path);
            } else {
                let _ = fs::remove_file(&temp_path);
                return Err(AppError::io(blob_path, err));
            }
        }
    }
    session.index.upsert_asset(&meta)?;
    Ok(meta)
}

// 从 base64 数据导入附件（支持带 data URL 前缀的输入）
pub fn import_asset_data(
    session: &mut LibrarySession,
    data_base64: &str,
    original_name: &str,
    mime: &str,
    ext: &str,
) -> Result<AssetMeta, AppError> {
    let trimmed = data_base64.trim();
    // 去掉 data URL 前缀（data:image/png;base64,）
    let payload = match trimmed.split_once(',') {
        Some((prefix, data)) if prefix.starts_with("data:") => data,
        _ => trimmed,
    };
    let bytes = STANDARD
        .decode(payload)
        .map_err(|err| AppError::Validation(format!("base64 数据解码失败：{err}")))?;
    import_asset_bytes(session, bytes, original_name, mime, ext)
}

// 读取本地图片并返回 base64 data URL（供书封裁剪界面预览）
pub fn local_image_data_url(path: &str) -> Result<String, AppError> {
    let source = Path::new(path);
    let metadata = fs::metadata(source).map_err(|err| AppError::io(source, err))?;
    // 仅允许普通文件
    if !metadata.is_file() {
        return Err(AppError::Validation(format!(
            "只能读取普通图片文件：{}",
            source.display()
        )));
    }
    let ext = sanitize_extension(source);
    // 仅允许常见图片扩展名，避免将任意文件暴露给前端预览
    if !PREVIEW_IMAGE_EXTENSIONS.contains(&ext.as_str()) {
        return Err(AppError::Validation(format!(
            "不支持的图片格式：{}（支持 PNG / JPG / GIF / WebP / BMP / SVG / AVIF）",
            if ext.is_empty() { "未知格式" } else { ext.as_str() }
        )));
    }
    // 限制图片大小，防止过大文件占用内存
    if metadata.len() > MAX_PREVIEW_IMAGE_BYTES {
        return Err(AppError::Validation("图片文件过大，最大支持 30MB".to_string()));
    }
    let bytes = fs::read(source).map_err(|err| AppError::io(source, err))?;
    let mime = mime_guess::from_path(source)
        .first_or_octet_stream()
        .essence_str()
        .to_string();
    let encoded = STANDARD.encode(bytes);
    Ok(format!("data:{mime};base64,{encoded}"))
}

// 批量导入本地文件
pub fn import_assets(
    session: &mut LibrarySession,
    source_paths: Vec<String>,
) -> Result<Vec<AssetMeta>, AppError> {
    let mut imported = Vec::with_capacity(source_paths.len());
    for source_path in source_paths {
        imported.push(import_asset(session, &source_path)?);
    }
    Ok(imported)
}

// 获取附件元数据
pub fn asset_info(session: &mut LibrarySession, hash: &str) -> Result<AssetMeta, AppError> {
    session.store.load_asset_meta(hash)
}

// 获取附件二进制文件本地路径
pub fn asset_blob_path(session: &mut LibrarySession, hash: &str) -> Result<String, AppError> {
    let meta = session.store.load_asset_meta(hash)?;
    let path = session.store.paths().asset_blob_file(hash, &meta.ext)?;
    // 二进制文件不存在时返回未找到
    if !path.exists() {
        return Err(AppError::NotFound(format!("附件文件不存在：{hash}")));
    }
    Ok(path.to_string_lossy().into_owned())
}

// 读取附件二进制内容与 MIME（供自定义协议与预览使用）
pub fn asset_bytes(session: &mut LibrarySession, hash: &str) -> Result<(String, Vec<u8>), AppError> {
    let meta = session.store.load_asset_meta(hash)?;
    let path = session.store.paths().asset_blob_file(hash, &meta.ext)?;
    let bytes = fs::read(&path).map_err(|err| AppError::io(&path, err))?;
    Ok((meta.mime, bytes))
}

// 附件 Range 请求解析结果
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ByteRange {
    // 完整响应 200
    Full,
    // 部分响应 206（闭区间）
    Partial { start: u64, end: u64 },
    // 范围不可满足 416
    Unsatisfiable,
}

// 解析 HTTP Range 请求头（仅支持单个 bytes 范围；非法格式按完整响应处理）
pub fn resolve_byte_range(range_header: Option<&str>, total_len: u64) -> ByteRange {
    let Some(raw) = range_header else {
        return ByteRange::Full;
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return ByteRange::Full;
    }
    let Some(spec) = trimmed.strip_prefix("bytes=") else {
        return ByteRange::Full;
    };
    // 多范围请求暂不支持，按完整响应处理
    if spec.contains(',') {
        return ByteRange::Full;
    }
    let Some((start_part, end_part)) = spec.split_once('-') else {
        return ByteRange::Full;
    };
    let start_part = start_part.trim();
    let end_part = end_part.trim();
    if start_part.is_empty() && end_part.is_empty() {
        return ByteRange::Full;
    }
    if total_len == 0 {
        return ByteRange::Unsatisfiable;
    }
    // 后缀范围：bytes=-N
    if start_part.is_empty() {
        let Ok(suffix) = end_part.parse::<u64>() else {
            return ByteRange::Full;
        };
        if suffix == 0 {
            return ByteRange::Unsatisfiable;
        }
        let start = total_len.saturating_sub(suffix);
        return ByteRange::Partial {
            start,
            end: total_len - 1,
        };
    }
    let Ok(start) = start_part.parse::<u64>() else {
        return ByteRange::Full;
    };
    if start >= total_len {
        return ByteRange::Unsatisfiable;
    }
    // 开放结尾：bytes=N-
    if end_part.is_empty() {
        return ByteRange::Partial {
            start,
            end: total_len - 1,
        };
    }
    let Ok(end) = end_part.parse::<u64>() else {
        return ByteRange::Full;
    };
    if end < start {
        return ByteRange::Unsatisfiable;
    }
    ByteRange::Partial {
        start,
        end: end.min(total_len - 1),
    }
}

// 获取附件 MIME、二进制路径与总长度（供自定义协议支持 Range 请求）
pub fn asset_media_info(
    session: &mut LibrarySession,
    hash: &str,
) -> Result<(String, PathBuf, u64), AppError> {
    let meta = session.store.load_asset_meta(hash)?;
    let path = session.store.paths().asset_blob_file(hash, &meta.ext)?;
    let metadata = fs::metadata(&path).map_err(|err| AppError::io(&path, err))?;
    Ok((meta.mime, path, metadata.len()))
}

// 读取附件二进制文件的指定闭区间字节
pub fn read_asset_slice(path: &Path, start: u64, end: u64) -> Result<Vec<u8>, AppError> {
    if end < start {
        return Ok(Vec::new());
    }
    let mut file = File::open(path).map_err(|err| AppError::io(path, err))?;
    file.seek(SeekFrom::Start(start))
        .map_err(|err| AppError::io(path, err))?;
    let length = (end - start + 1) as usize;
    let mut buffer = vec![0u8; length];
    file.read_exact(&mut buffer)
        .map_err(|err| AppError::io(path, err))?;
    Ok(buffer)
}

// 列出指定书籍内全部文档引用的附件
pub fn list_book_assets(
    session: &mut LibrarySession,
    book_id: &str,
) -> Result<Vec<AssetMeta>, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    let hashes = session.index.book_asset_hashes(book_id)?;
    let mut assets = Vec::with_capacity(hashes.len());
    for hash in hashes {
        // 跳过元数据缺失的残留引用
        if let Ok(meta) = session.store.load_asset_meta(&hash) {
            assets.push(meta);
        }
    }
    Ok(assets)
}

// 流式计算文件 BLAKE3 哈希
fn hash_file(path: &Path) -> Result<String, AppError> {
    let mut file = File::open(path).map_err(|err| AppError::io(path, err))?;
    let mut hasher = blake3::Hasher::new();
    let mut buffer = [0u8; HASH_BUFFER_SIZE];
    loop {
        let read = file.read(&mut buffer).map_err(|err| AppError::io(path, err))?;
        // 读到末尾结束
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher.finalize().to_hex().to_string())
}

// 提取并规范化扩展名，非法扩展名回落为空
fn sanitize_extension(path: &Path) -> String {
    let raw = path.extension().and_then(|ext| ext.to_str()).unwrap_or("");
    sanitize_extension_value(raw)
}

// 规范化扩展名字符串，非法扩展名回落为空
fn sanitize_extension_value(raw: &str) -> String {
    let trimmed = raw.trim().trim_start_matches('.');
    let valid = !trimmed.is_empty()
        && trimmed.len() <= 16
        && trimmed.chars().all(|ch| ch.is_ascii_alphanumeric());
    if valid {
        trimmed.to_ascii_lowercase()
    } else {
        String::new()
    }
}

// 若附件二进制尚不存在则以临时文件方式拷贝落盘
fn ensure_blob_copied(source: &Path, blob_path: &PathBuf) -> Result<(), AppError> {
    // 已存在则无需重复拷贝
    if blob_path.exists() {
        return Ok(());
    }
    let parent = blob_path
        .parent()
        .ok_or_else(|| AppError::Validation(format!("附件路径非法：{}", blob_path.display())))?;
    fs::create_dir_all(parent).map_err(|err| AppError::io(parent, err))?;
    let temp_path = parent.join(format!(".{}.tmp", new_id()));
    // 复制到临时文件后原子重命名
    let copy_result = fs::copy(source, &temp_path);
    if let Err(err) = copy_result {
        let _ = fs::remove_file(&temp_path);
        return Err(AppError::io(&temp_path, err));
    }
    if let Err(err) = fs::rename(&temp_path, blob_path) {
        // 并发情况下目标可能已由其他来源写入
        if blob_path.exists() {
            let _ = fs::remove_file(&temp_path);
            return Ok(());
        }
        let _ = fs::remove_file(&temp_path);
        return Err(AppError::io(blob_path, err));
    }
    Ok(())
}
