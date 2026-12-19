use crate::domain::model::Directory;
use crate::domain::validation::normalize_required_name;
use crate::infra::error::AppError;
use crate::infra::time::now_iso8601;
use crate::services::bookmark_service;
use crate::services::file_chain_service;
use crate::services::library_service::LibrarySession;
use crate::services::ordering::{
    apply_orders, build_order_map, container_children, ensure_directory_in_book,
    ensure_parent_not_descendant, load_directory_by_id, next_sort_order, ChildKind, ChildRef,
};
use std::collections::HashSet;

// 目录介绍最大字符数
const MAX_DESCRIPTION_CHARS: usize = 2000;

// 获取指定书籍内全部目录（平铺，按排序值升序）
pub fn list_directories(
    session: &mut LibrarySession,
    book_id: &str,
) -> Result<Vec<Directory>, AppError> {
    session.store.load_book(book_id)?;
    session.store.list_directories(book_id)
}

// 在书籍或指定目录下创建子目录
pub fn create_directory(
    session: &mut LibrarySession,
    book_id: &str,
    parent_id: Option<String>,
    name: &str,
    description: Option<String>,
) -> Result<Directory, AppError> {
    session.store.load_book(book_id)?;
    // 父目录必须属于同一本书
    if let Some(parent) = &parent_id {
        ensure_directory_in_book(session, book_id, parent)?;
    }
    let directories = session.store.list_directories(book_id)?;
    let documents = session.store.list_documents(book_id)?;
    let sort_order = next_sort_order(&directories, &documents, parent_id.as_deref());
    let mut directory = Directory::new(book_id, parent_id, name, sort_order)?;
    if let Some(intro) = description {
        directory.description = normalize_description(&intro)?;
    }
    session.store.save_directory(&directory)?;
    session.index.upsert_directory(&directory)?;
    Ok(directory)
}

// 更新目录名称或介绍
pub fn update_directory(
    session: &mut LibrarySession,
    id: &str,
    name: Option<String>,
    description: Option<String>,
) -> Result<Directory, AppError> {
    let mut directory = load_directory_by_id(session, id)?;
    // 更新名称时重新校验
    if let Some(new_name) = name {
        directory.name = normalize_required_name(&new_name, "目录名称")?;
    }
    // 更新介绍
    if let Some(new_description) = description {
        directory.description = normalize_description(&new_description)?;
    }
    directory.updated_at = now_iso8601();
    session.store.save_directory(&directory)?;
    session.index.upsert_directory(&directory)?;
    Ok(directory)
}

// 调整目录位置或顺序：移动到指定父目录并插入目标索引位置
pub fn move_directory(
    session: &mut LibrarySession,
    id: &str,
    new_parent_id: Option<String>,
    index: usize,
) -> Result<(), AppError> {
    let directory = load_directory_by_id(session, id)?;
    let book_id = directory.book_id.clone();
    let old_parent_id = directory.parent_id.clone();
    let mut directories = session.store.list_directories(&book_id)?;
    // 目标父目录必须同书且不能形成环路
    if let Some(parent_id) = &new_parent_id {
        ensure_directory_in_book(session, &book_id, parent_id)?;
    }
    ensure_parent_not_descendant(&directories, id, new_parent_id.as_deref())?;

    let mut documents = session.store.list_documents(&book_id)?;
    let old_siblings: Vec<ChildRef> =
        container_children(&directories, &documents, old_parent_id.as_deref())
            .into_iter()
            .filter(|item| !(item.kind == ChildKind::Directory && item.id == id))
            .collect();
    let mut target_siblings: Vec<ChildRef> =
        container_children(&directories, &documents, new_parent_id.as_deref())
            .into_iter()
            .filter(|item| !(item.kind == ChildKind::Directory && item.id == id))
            .collect();
    let target_index = index.min(target_siblings.len());
    target_siblings.insert(
        target_index,
        ChildRef {
            kind: ChildKind::Directory,
            id: id.to_string(),
            sort_order: 0,
        },
    );

    let order_map = if old_parent_id == new_parent_id {
        build_order_map(&[target_siblings])
    } else {
        build_order_map(&[old_siblings, target_siblings])
    };
    let now = now_iso8601();
    // 更新移动目录的父节点（记录是否需要单独落盘）
    let mut parent_changed = false;
    for item in directories.iter_mut() {
        if item.id == id && item.parent_id != new_parent_id {
            item.parent_id = new_parent_id.clone();
            item.updated_at = now.clone();
            parent_changed = true;
        }
    }
    apply_orders(session, &mut directories, &mut documents, &order_map, &now)?;
    // 父级变化但排序值恰好未变时仍需保存移动节点
    if parent_changed {
        if let Some(directory) = directories.iter().find(|item| item.id == id) {
            session.store.save_directory(directory)?;
            session.index.upsert_directory(directory)?;
        }
    }
    Ok(())
}

// 递归删除目录及其内部子目录和文档
pub fn delete_directory(session: &mut LibrarySession, id: &str) -> Result<(), AppError> {
    let root = load_directory_by_id(session, id)?;
    let book_id = root.book_id.clone();
    let directories = session.store.list_directories(&book_id)?;
    let documents = session.store.list_documents(&book_id)?;

    // 收集目录子树节点
    let mut directory_ids = HashSet::new();
    let mut stack = vec![id.to_string()];
    while let Some(current) = stack.pop() {
        if !directory_ids.insert(current.clone()) {
            continue;
        }
        for child in &directories {
            if child.parent_id.as_deref() == Some(current.as_str()) {
                stack.push(child.id.clone());
            }
        }
    }
    // 先删除子树内文档并记录被删除的文档 ID
    let mut deleted_document_ids = Vec::new();
    for document in &documents {
        if let Some(directory_id) = &document.directory_id {
            if directory_ids.contains(directory_id) {
                session.store.delete_document(&book_id, &document.id)?;
                session.index.remove_document(&document.id)?;
                deleted_document_ids.push(document.id.clone());
            }
        }
    }
    // 清理书籍内书签对已删除文档的挂载关系
    bookmark_service::remove_document_mounts(session, &book_id, &deleted_document_ids)?;
    // 清理书籍文件链中已删除文档对应的链项
    file_chain_service::remove_document_items(session, &book_id, &deleted_document_ids)?;
    // 再删除目录元数据
    for directory_id in &directory_ids {
        session.store.delete_directory(&book_id, directory_id)?;
        session.index.remove_directory(directory_id)?;
    }
    Ok(())
}

// 规范化目录介绍文本
fn normalize_description(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.chars().count() > MAX_DESCRIPTION_CHARS {
        return Err(AppError::Validation(format!(
            "目录介绍长度不能超过 {MAX_DESCRIPTION_CHARS} 个字符"
        )));
    }
    Ok(trimmed.to_string())
}
