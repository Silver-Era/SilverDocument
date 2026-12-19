use crate::domain::model::AssetMeta;
use crate::infra::error::AppError;
use crate::infra::id::new_id;
use crate::services::library_service::LibrarySession;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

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
    let valid = !raw.is_empty()
        && raw.len() <= 16
        && raw.chars().all(|ch| ch.is_ascii_alphanumeric());
    if valid {
        raw.to_ascii_lowercase()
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
