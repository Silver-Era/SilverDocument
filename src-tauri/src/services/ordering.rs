use crate::domain::model::{Directory, Document};
use crate::infra::error::AppError;
use crate::services::library_service::LibrarySession;
use std::collections::HashMap;

// 同级子项类型
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum ChildKind {
    Directory,
    Document,
}

// 同级子项引用
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChildRef {
    pub kind: ChildKind,
    pub id: String,
    pub sort_order: i64,
}

// 计算容器下同级下一个排序值（目录与文档共享排序空间）
pub fn next_sort_order(
    directories: &[Directory],
    documents: &[Document],
    parent_id: Option<&str>,
) -> i64 {
    let max_dir = directories
        .iter()
        .filter(|item| item.parent_id.as_deref() == parent_id)
        .map(|item| item.sort_order)
        .max();
    let max_doc = documents
        .iter()
        .filter(|item| item.directory_id.as_deref() == parent_id)
        .map(|item| item.sort_order)
        .max();
    max_dir
        .into_iter()
        .chain(max_doc)
        .max()
        .map(|value| value + 1)
        .unwrap_or(0)
}

// 获取容器下全部同级子项（目录 + 文档），按排序值升序
pub fn container_children(
    directories: &[Directory],
    documents: &[Document],
    parent_id: Option<&str>,
) -> Vec<ChildRef> {
    let mut items = Vec::new();
    for directory in directories {
        if directory.parent_id.as_deref() == parent_id {
            items.push(ChildRef {
                kind: ChildKind::Directory,
                id: directory.id.clone(),
                sort_order: directory.sort_order,
            });
        }
    }
    for document in documents {
        if document.directory_id.as_deref() == parent_id {
            items.push(ChildRef {
                kind: ChildKind::Document,
                id: document.id.clone(),
                sort_order: document.sort_order,
            });
        }
    }
    items.sort_by(|a, b| a.sort_order.cmp(&b.sort_order).then(a.id.cmp(&b.id)));
    items
}

// 根据容器子项顺序生成排序映射
pub fn build_order_map(lists: &[Vec<ChildRef>]) -> HashMap<(ChildKind, String), i64> {
    let mut map = HashMap::new();
    for list in lists {
        for (index, item) in list.iter().enumerate() {
            map.insert((item.kind.clone(), item.id.clone()), index as i64);
        }
    }
    map
}

// 将排序映射应用到目录与文档并持久化有变化的项
pub fn apply_orders(
    session: &mut LibrarySession,
    directories: &mut [Directory],
    documents: &mut [Document],
    order_map: &HashMap<(ChildKind, String), i64>,
    now: &str,
) -> Result<(), AppError> {
    for directory in directories.iter_mut() {
        if let Some(order) = order_map.get(&(ChildKind::Directory, directory.id.clone())) {
            if directory.sort_order != *order {
                directory.sort_order = *order;
                directory.updated_at = now.to_string();
                session.store.save_directory(directory)?;
                session.index.upsert_directory(directory)?;
            }
        }
    }
    for document in documents.iter_mut() {
        if let Some(order) = order_map.get(&(ChildKind::Document, document.id.clone())) {
            if document.sort_order != *order {
                document.sort_order = *order;
                document.updated_at = now.to_string();
                session.store.save_document(document)?;
                session.index.upsert_document(document)?;
            }
        }
    }
    Ok(())
}

// 通过索引定位并加载目录
pub fn load_directory_by_id(
    session: &mut LibrarySession,
    directory_id: &str,
) -> Result<Directory, AppError> {
    let book_id = session
        .index
        .directory_book_id(directory_id)?
        .ok_or_else(|| AppError::NotFound(format!("目录不存在：{directory_id}")))?;
    session.store.load_directory(&book_id, directory_id)
}

// 校验目录存在且属于指定书籍
pub fn ensure_directory_in_book(
    session: &mut LibrarySession,
    book_id: &str,
    directory_id: &str,
) -> Result<Directory, AppError> {
    let directory = load_directory_by_id(session, directory_id)?;
    if directory.book_id != book_id {
        return Err(AppError::Validation(format!(
            "目录不属于指定书籍：{directory_id}"
        )));
    }
    Ok(directory)
}

// 校验目标父目录不会造成环路（同书且父链不含当前目录）
pub fn ensure_parent_not_descendant(
    directories: &[Directory],
    directory_id: &str,
    parent_id: Option<&str>,
) -> Result<(), AppError> {
    let Some(parent) = parent_id else {
        return Ok(());
    };
    let by_id: HashMap<&str, &Directory> = directories
        .iter()
        .map(|item| (item.id.as_str(), item))
        .collect();
    let mut cursor: Option<&str> = Some(parent);
    while let Some(current) = cursor {
        if current == directory_id {
            return Err(AppError::Validation(
                "目录不能移动到自身或其后代之下".to_string(),
            ));
        }
        cursor = by_id
            .get(current)
            .and_then(|item| item.parent_id.as_deref());
    }
    Ok(())
}
