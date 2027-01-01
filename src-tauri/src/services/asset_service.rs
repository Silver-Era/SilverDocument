use crate::domain::model::AssetMeta;
use crate::domain::validation::{normalize_required_name, validate_hash};
use crate::infra::error::AppError;
use crate::infra::id::{new_id, validate_id};
use crate::infra::time::now_iso8601;
use crate::services::library_service::LibrarySession;
use crate::storage::atomic::{read_json, remove_dir_all_retry};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{ErrorKind, Read, Seek, SeekFrom};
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

// 附件垃圾回收报告
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct GcReport {
    pub batch_id: String,
    pub moved_count: usize,
    pub moved_bytes: u64,
    pub kept_count: usize,
    pub moved: Vec<AssetMeta>,
}

// 隔离区附件条目
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TrashAssetEntry {
    pub batch_id: String,
    pub hash: String,
    pub original_name: String,
    pub size: u64,
    pub mime: String,
    pub ext: String,
}

// 重命名附件并在文档库全部引用位置同步更新显示名称
pub fn rename_asset(
    session: &mut LibrarySession,
    hash: &str,
    new_name: &str,
) -> Result<AssetMeta, AppError> {
    let normalized_name = normalize_required_name(new_name, "附件名称")?;
    let meta_path = session.store.paths().asset_meta_file(hash)?;
    // 附件元数据不存在时返回未找到
    if !meta_path.exists() {
        return Err(AppError::NotFound(format!("附件不存在：{hash}")));
    }
    let mut meta = session.store.load_asset_meta(hash)?;
    meta.original_name = normalized_name.clone();
    session.store.save_asset_meta(&meta)?;
    session.index.upsert_asset(&meta)?;

    let now = now_iso8601();
    let books = session.store.list_books()?;
    for book in &books {
        // 文档正文与独立位图布局中的引用名称
        let mut documents = session.store.list_documents(&book.id)?;
        for document in documents.iter_mut() {
            let mut changed =
                rename_asset_refs_in_value(&mut document.content, hash, &normalized_name);
            if let Some(layout) = document.bitmap_layout.as_mut() {
                changed |= rename_asset_refs_in_value(layout, hash, &normalized_name);
            }
            if changed {
                document.updated_at = now.clone();
                session.store.save_document(document)?;
                session.index.upsert_document(document)?;
            }
        }
        // 文件链中的附件链项
        let mut chain = session.store.load_file_chain(&book.id)?;
        let mut chain_changed = false;
        for item in chain.items.iter_mut() {
            if item.kind == "attachment" && item.asset_hash.as_deref() == Some(hash) {
                if item.asset_name.is_some() {
                    item.asset_name = Some(normalized_name.clone());
                }
                item.title = normalized_name.clone();
                chain_changed = true;
            }
        }
        if chain_changed {
            chain.updated_at = now.clone();
            session.store.save_file_chain(&chain)?;
        }
    }
    // 小记正文中的引用名称
    let mut notes = session.store.list_notes()?;
    for note in notes.iter_mut() {
        if rename_asset_refs_in_value(&mut note.content, hash, &normalized_name) {
            note.updated_at = now.clone();
            session.store.save_note(note)?;
            session.index.upsert_note(note)?;
        }
    }
    Ok(meta)
}

// 递归更新 JSON 中引用指定附件哈希的对象名称（附件节点、图集图片与位图布局附件均适用）
fn rename_asset_refs_in_value(value: &mut Value, hash: &str, new_name: &str) -> bool {
    match value {
        Value::Object(map) => {
            let matched = map.get("hash").and_then(Value::as_str) == Some(hash)
                && map.get("name").map(Value::is_string).unwrap_or(false);
            let mut changed = false;
            // 哈希匹配且存在字符串名称字段时更新名称
            if matched {
                map.insert("name".to_string(), Value::String(new_name.to_string()));
                changed = true;
            }
            for child in map.values_mut() {
                changed |= rename_asset_refs_in_value(child, hash, new_name);
            }
            changed
        }
        Value::Array(items) => {
            let mut changed = false;
            for item in items {
                changed |= rename_asset_refs_in_value(item, hash, new_name);
            }
            changed
        }
        _ => false,
    }
}

// 执行附件垃圾回收：把未被引用的附件移入隔离区批次目录（可恢复）
pub fn gc_collect_unreferenced_assets(session: &mut LibrarySession) -> Result<GcReport, AppError> {
    let mut referenced = HashSet::new();
    let books = session.store.list_books()?;
    for book in &books {
        // 书籍封面哈希
        for cover in [&book.cover_front, &book.cover_back, &book.cover_spine] {
            if let Some(hash) = cover {
                if validate_hash(hash).is_ok() {
                    referenced.insert(hash.clone());
                }
            }
        }
        // 文档正文与独立位图布局引用
        for document in session.store.list_documents(&book.id)? {
            collect_referenced_hashes(&document.content, &mut referenced);
            if let Some(layout) = &document.bitmap_layout {
                collect_referenced_hashes(layout, &mut referenced);
            }
        }
        // 文件链附件引用
        for item in session.store.load_file_chain(&book.id)?.items {
            if let Some(hash) = item.asset_hash {
                referenced.insert(hash);
            }
        }
    }
    // 全部小记引用
    for note in session.store.list_notes()? {
        collect_referenced_hashes(&note.content, &mut referenced);
    }

    let assets = session.store.list_asset_meta()?;
    let mut kept_count = 0usize;
    let mut unreferenced = Vec::new();
    for meta in assets {
        if referenced.contains(&meta.hash) {
            kept_count += 1;
        } else {
            unreferenced.push(meta);
        }
    }
    // 没有未引用附件时不创建批次目录
    if unreferenced.is_empty() {
        return Ok(GcReport {
            batch_id: String::new(),
            moved_count: 0,
            moved_bytes: 0,
            kept_count,
            moved: Vec::new(),
        });
    }
    let batch_id = new_id();
    let batch_dir = session.store.paths().trash_assets_dir().join(&batch_id);
    fs::create_dir_all(&batch_dir).map_err(|err| AppError::io(&batch_dir, err))?;
    let mut moved = Vec::with_capacity(unreferenced.len());
    let mut moved_bytes = 0u64;
    for meta in unreferenced {
        let meta_path = session.store.paths().asset_meta_file(&meta.hash)?;
        let blob_path = session.store.paths().asset_blob_file(&meta.hash, &meta.ext)?;
        // 先移动元数据，再移动二进制（二进制缺失时仅移动元数据）
        move_file_between(&meta_path, &batch_dir.join(format!("{}.json", meta.hash)))?;
        if blob_path.exists() {
            let blob_name = blob_path
                .file_name()
                .map(|name| name.to_os_string())
                .unwrap_or_else(|| std::ffi::OsString::from(meta.hash.clone()));
            move_file_between(&blob_path, &batch_dir.join(blob_name))?;
        }
        session.index.remove_asset(&meta.hash)?;
        moved_bytes += meta.size;
        moved.push(meta);
    }
    Ok(GcReport {
        batch_id,
        moved_count: moved.len(),
        moved_bytes,
        kept_count,
        moved,
    })
}

// 列出隔离区中全部被回收的附件条目
pub fn list_trashed_assets(session: &LibrarySession) -> Result<Vec<TrashAssetEntry>, AppError> {
    let trash_dir = session.store.paths().trash_assets_dir();
    let mut entries = Vec::new();
    let batches = match fs::read_dir(&trash_dir) {
        Ok(batches) => batches,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(entries),
        Err(err) => return Err(AppError::io(&trash_dir, err)),
    };
    for batch in batches {
        let batch = batch.map_err(|err| AppError::io(&trash_dir, err))?;
        if !batch
            .file_type()
            .map_err(|err| AppError::io(batch.path(), err))?
            .is_dir()
        {
            continue;
        }
        let batch_name = batch.file_name().to_string_lossy().into_owned();
        // 跳过非法批次目录名
        if validate_id(&batch_name).is_err() {
            continue;
        }
        let batch_dir = batch.path();
        let files = match fs::read_dir(&batch_dir) {
            Ok(files) => files,
            Err(_) => continue,
        };
        for file in files {
            let Ok(file) = file else { continue };
            let path = file.path();
            // 仅解析 .json 元数据文件，跳过临时与非法文件
            if !path.is_file() || path.extension().and_then(|ext| ext.to_str()) != Some("json") {
                continue;
            }
            let Ok(text) = fs::read_to_string(&path) else {
                continue;
            };
            let Ok(meta) = serde_json::from_str::<AssetMeta>(&text) else {
                continue;
            };
            entries.push(TrashAssetEntry {
                batch_id: batch_name.clone(),
                hash: meta.hash,
                original_name: meta.original_name,
                size: meta.size,
                mime: meta.mime,
                ext: meta.ext,
            });
        }
    }
    entries.sort_by(|a, b| {
        a.original_name
            .cmp(&b.original_name)
            .then(a.hash.cmp(&b.hash))
    });
    Ok(entries)
}

// 从隔离区恢复指定批次的附件（若已重新导入同哈希附件则直接清理隔离区副本）
pub fn restore_trashed_asset(
    session: &mut LibrarySession,
    batch_id: &str,
    hash: &str,
) -> Result<AssetMeta, AppError> {
    validate_id(batch_id)?;
    validate_hash(hash)?;
    let batch_dir = session.store.paths().trash_assets_dir().join(batch_id);
    let meta_file = batch_dir.join(format!("{hash}.json"));
    // 隔离区元数据缺失时返回未找到
    if !meta_file.is_file() {
        return Err(AppError::NotFound(format!("隔离区中不存在该附件：{hash}")));
    }
    let trashed: AssetMeta = read_json(&meta_file)?;
    let trash_blob = batch_dir.join(blob_file_name(hash, &trashed.ext));
    let meta_path = session.store.paths().asset_meta_file(hash)?;
    // 已重新导入同哈希附件时删除隔离区副本并返回现有元数据
    if meta_path.exists() {
        let existing = session.store.load_asset_meta(hash)?;
        let _ = fs::remove_file(&meta_file);
        if trash_blob.exists() {
            let _ = fs::remove_file(&trash_blob);
        }
        remove_dir_if_empty(&batch_dir);
        return Ok(existing);
    }
    move_file_between(&meta_file, &meta_path)?;
    if trash_blob.exists() {
        let blob_path = session.store.paths().asset_blob_file(hash, &trashed.ext)?;
        move_file_between(&trash_blob, &blob_path)?;
    }
    session.index.upsert_asset(&trashed)?;
    remove_dir_if_empty(&batch_dir);
    Ok(trashed)
}

// 清空隔离区全部文件与批次目录，返回清理的附件条目数（按元数据 json 计数）
pub fn clear_trash(session: &LibrarySession) -> Result<usize, AppError> {
    let trash_dir = session.store.paths().trash_assets_dir();
    if !trash_dir.exists() {
        return Ok(0);
    }
    let mut removed = 0usize;
    let batches = match fs::read_dir(&trash_dir) {
        Ok(batches) => batches,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(0),
        Err(err) => return Err(AppError::io(&trash_dir, err)),
    };
    for batch in batches {
        let batch = batch.map_err(|err| AppError::io(&trash_dir, err))?;
        let batch_dir = batch.path();
        if !batch_dir.is_dir() {
            continue;
        }
        let files = match fs::read_dir(&batch_dir) {
            Ok(files) => files,
            Err(_) => continue,
        };
        for file in files {
            let Ok(file) = file else { continue };
            let path = file.path();
            if path.is_file() && path.extension().and_then(|ext| ext.to_str()) == Some("json") {
                removed += 1;
            }
        }
    }
    // 清空整个隔离区目录后重建空目录
    remove_dir_all_retry(&trash_dir).map_err(|err| AppError::io(&trash_dir, err))?;
    fs::create_dir_all(&trash_dir).map_err(|err| AppError::io(&trash_dir, err))?;
    Ok(removed)
}

// 递归收集 JSON 中的合法附件哈希
fn collect_referenced_hashes(value: &Value, out: &mut HashSet<String>) {
    match value {
        Value::Object(map) => {
            if let Some(hash) = map.get("hash").and_then(Value::as_str) {
                if validate_hash(hash).is_ok() {
                    out.insert(hash.to_string());
                }
            }
            for child in map.values() {
                collect_referenced_hashes(child, out);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_referenced_hashes(item, out);
            }
        }
        _ => {}
    }
}

// 计算附件二进制文件名（扩展名为空时仅使用哈希）
fn blob_file_name(hash: &str, ext: &str) -> String {
    let normalized_ext = ext.trim().to_ascii_lowercase();
    if normalized_ext.is_empty() {
        hash.to_string()
    } else {
        format!("{hash}.{normalized_ext}")
    }
}

// 移动文件（跨盘或占用时回退复制后删除源文件）
fn move_file_between(source: &Path, target: &Path) -> Result<(), AppError> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|err| AppError::io(parent, err))?;
    }
    match fs::rename(source, target) {
        Ok(()) => Ok(()),
        Err(_) => {
            fs::copy(source, target).map_err(|err| AppError::io(target, err))?;
            fs::remove_file(source).map_err(|err| AppError::io(source, err))?;
            Ok(())
        }
    }
}

// 批次目录为空时删除
fn remove_dir_if_empty(dir: &Path) {
    if let Ok(mut entries) = fs::read_dir(dir) {
        if entries.next().is_none() {
            let _ = fs::remove_dir(dir);
        }
    }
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
