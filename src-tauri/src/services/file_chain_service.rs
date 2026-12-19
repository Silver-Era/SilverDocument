use crate::domain::model::{Directory, Document, FileChain, FileChainItem};
use crate::infra::error::AppError;
use crate::infra::id::validate_id;
use crate::infra::time::now_iso8601;
use crate::services::library_service::LibrarySession;
use std::collections::HashSet;

// 获取指定书籍的文件链
pub fn get_file_chain(session: &mut LibrarySession, book_id: &str) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    session.store.load_file_chain(book_id)
}

// 追加书内文档链项（可带标题锚点）
pub fn add_document_item(
    session: &mut LibrarySession,
    book_id: &str,
    document_id: &str,
    anchor: Option<String>,
) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    validate_id(document_id)?;
    let documents = session.store.list_documents(book_id)?;
    let document = documents
        .iter()
        .find(|item| item.id == document_id)
        .ok_or_else(|| AppError::NotFound(format!("文档不存在或不属于指定书籍：{document_id}")))?;
    let item = FileChainItem::from_document(document, anchor)?;
    let mut chain = session.store.load_file_chain(book_id)?;
    chain.items.push(item);
    chain.updated_at = now_iso8601();
    session.store.save_file_chain(&chain)?;
    Ok(chain)
}

// 追加附件链项
pub fn add_attachment_item(
    session: &mut LibrarySession,
    book_id: &str,
    asset_hash: &str,
    title: Option<String>,
) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    let meta = session.store.load_asset_meta(asset_hash)?;
    let item = FileChainItem::from_asset(&meta, title)?;
    let mut chain = session.store.load_file_chain(book_id)?;
    chain.items.push(item);
    chain.updated_at = now_iso8601();
    session.store.save_file_chain(&chain)?;
    Ok(chain)
}

// 移除文件链链项
pub fn remove_item(
    session: &mut LibrarySession,
    book_id: &str,
    item_id: &str,
) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    validate_id(item_id)?;
    let mut chain = session.store.load_file_chain(book_id)?;
    let Some(position) = chain.items.iter().position(|item| item.id == item_id) else {
        return Err(AppError::NotFound(format!("文件链项不存在：{item_id}")));
    };
    chain.items.remove(position);
    chain.updated_at = now_iso8601();
    session.store.save_file_chain(&chain)?;
    Ok(chain)
}

// 调整文件链链项顺序：移动到目标索引位置
pub fn move_item(
    session: &mut LibrarySession,
    book_id: &str,
    item_id: &str,
    index: usize,
) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    validate_id(item_id)?;
    let mut chain = session.store.load_file_chain(book_id)?;
    let Some(position) = chain.items.iter().position(|item| item.id == item_id) else {
        return Err(AppError::NotFound(format!("文件链项不存在：{item_id}")));
    };
    let item = chain.items.remove(position);
    let target_index = index.min(chain.items.len());
    chain.items.insert(target_index, item);
    chain.updated_at = now_iso8601();
    session.store.save_file_chain(&chain)?;
    Ok(chain)
}

// 自动扫描书籍内全部文档并按目录/文档树顺序建立文件链
// mode 为 append（保留现有项并追加缺失文档）或 rebuild（重建文档链项并保留附件项）
pub fn scan_book_documents(
    session: &mut LibrarySession,
    book_id: &str,
    mode: Option<&str>,
) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    let mode_value = mode.unwrap_or("append");
    // 校验扫描模式
    if !matches!(mode_value, "append" | "rebuild") {
        return Err(AppError::Validation(format!(
            "未知文件链扫描模式：{mode_value}（仅支持 append 或 rebuild）"
        )));
    }
    let directories = session.store.list_directories(book_id)?;
    let documents = session.store.list_documents(book_id)?;
    let ordered_documents = order_documents_by_tree(&directories, &documents);
    let mut chain = session.store.load_file_chain(book_id)?;
    let original_len = chain.items.len();
    // 重建模式先移除现有文档类链项，保留附件链项
    if mode_value == "rebuild" {
        chain.items.retain(|item| item.kind != "document");
    }
    // 已收录文档 ID 用于去重
    let existing_ids: HashSet<String> = chain
        .items
        .iter()
        .filter_map(|item| item.document_id.clone())
        .collect();
    let mut added = 0;
    for document in &ordered_documents {
        // 跳过链项中已存在的文档
        if existing_ids.contains(&document.id) {
            continue;
        }
        chain.items.push(FileChainItem::from_document(document, None)?);
        added += 1;
    }
    // 链项发生变化时写回更新时间与文件
    if added > 0 || chain.items.len() != original_len {
        chain.updated_at = now_iso8601();
        session.store.save_file_chain(&chain)?;
    }
    Ok(chain)
}

// 按目录与文档混合树先序收集文档顺序
fn order_documents_by_tree(directories: &[Directory], documents: &[Document]) -> Vec<Document> {
    let known_dir_ids: HashSet<&str> = directories.iter().map(|dir| dir.id.as_str()).collect();
    let mut visited_dirs: HashSet<String> = HashSet::new();
    let mut ordered = Vec::new();
    collect_container_documents(
        None,
        directories,
        documents,
        &known_dir_ids,
        &mut visited_dirs,
        &mut ordered,
    );
    ordered
}

// 递归收集指定容器下的文档（目录优先递归，同类按 sort_order 与 id 排序）
fn collect_container_documents(
    parent_id: Option<&str>,
    directories: &[Directory],
    documents: &[Document],
    known_dir_ids: &HashSet<&str>,
    visited_dirs: &mut HashSet<String>,
    ordered: &mut Vec<Document>,
) {
    enum TreeEntry<'a> {
        Directory(&'a Directory),
        Document(&'a Document),
    }
    let mut entries: Vec<(i64, String, TreeEntry)> = Vec::new();
    for directory in directories {
        let matches = match parent_id {
            Some(parent) => directory.parent_id.as_deref() == Some(parent),
            None => directory.parent_id.is_none()
                || directory
                    .parent_id
                    .as_deref()
                    .map(|parent| !known_dir_ids.contains(parent))
                    .unwrap_or(false),
        };
        // 跳过不匹配或已访问目录
        if !matches || visited_dirs.contains(&directory.id) {
            continue;
        }
        entries.push((
            directory.sort_order,
            format!("{}:{}", directory.id, "0"),
            TreeEntry::Directory(directory),
        ));
    }
    for document in documents {
        if (document.directory_id.as_deref()) != parent_id {
            continue;
        }
        entries.push((
            document.sort_order,
            format!("{}:{}", document.id, "1"),
            TreeEntry::Document(document),
        ));
    }
    entries.sort_by(|left, right| {
        left.0
            .cmp(&right.0)
            .then_with(|| left.1.cmp(&right.1))
    });
    for (_, _, entry) in entries {
        match entry {
            TreeEntry::Directory(directory) => {
                // 标记目录已访问并递归其子项
                if !visited_dirs.insert(directory.id.clone()) {
                    continue;
                }
                collect_container_documents(
                    Some(&directory.id),
                    directories,
                    documents,
                    known_dir_ids,
                    visited_dirs,
                    ordered,
                );
            }
            TreeEntry::Document(document) => ordered.push(document.clone()),
        }
    }
}

// 从书籍文件链移除已删除或移出文档对应的链项
pub fn remove_document_items(
    session: &mut LibrarySession,
    book_id: &str,
    document_ids: &[String],
) -> Result<(), AppError> {
    // 没有目标文档时无需处理
    if document_ids.is_empty() {
        return Ok(());
    }
    let mut chain = session.store.load_file_chain(book_id)?;
    let original_len = chain.items.len();
    // 仅保留不再引用目标文档的链项
    chain.items.retain(|item| {
        !item
            .document_id
            .as_deref()
            .map(|document_id| document_ids.iter().any(|target| target == document_id))
            .unwrap_or(false)
    });
    // 链项数量发生变化时才写回
    if chain.items.len() != original_len {
        chain.updated_at = now_iso8601();
        session.store.save_file_chain(&chain)?;
    }
    Ok(())
}
