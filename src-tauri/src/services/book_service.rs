use crate::domain::model::Book;
use crate::domain::validation::normalize_required_name;
use crate::infra::error::AppError;
use crate::infra::time::now_iso8601;
use crate::services::library_service::LibrarySession;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

// 书籍树节点
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BookTreeNode {
    #[serde(flatten)]
    pub book: Book,
    pub children: Vec<BookTreeNode>,
}

// 创建书籍
pub fn create_book(
    session: &mut LibrarySession,
    parent_id: Option<String>,
    name: &str,
) -> Result<Book, AppError> {
    // 父书籍必须存在
    if let Some(parent) = &parent_id {
        session.store.load_book(parent)?;
    }
    let books = session.store.list_books()?;
    // 同级书籍排序值取最大值加一
    let next_sort_order = books
        .iter()
        .filter(|book| book.parent_id.as_deref() == parent_id.as_deref())
        .map(|book| book.sort_order)
        .max()
        .map(|value| value + 1)
        .unwrap_or(0);
    let book = Book::new(parent_id, name, next_sort_order)?;
    session.store.save_book(&book)?;
    session.index.upsert_book(&book)?;
    Ok(book)
}

// 更新书籍名称或简介
pub fn update_book(
    session: &mut LibrarySession,
    id: &str,
    name: Option<String>,
    description: Option<String>,
) -> Result<Book, AppError> {
    let mut book = session.store.load_book(id)?;
    // 更新名称时重新校验
    if let Some(new_name) = name {
        book.name = normalize_required_name(&new_name, "书籍名称")?;
    }
    // 更新简介
    if let Some(new_description) = description {
        book.description = new_description.trim().to_string();
    }
    book.updated_at = now_iso8601();
    session.store.save_book(&book)?;
    session.index.upsert_book(&book)?;
    Ok(book)
}

// 移动书籍并校验环路；sort_order 为空时追加到目标同级末尾
pub fn move_book(
    session: &mut LibrarySession,
    id: &str,
    new_parent_id: Option<String>,
    sort_order: Option<i64>,
) -> Result<Book, AppError> {
    let mut book = session.store.load_book(id)?;
    // 目标父书籍不能是自身
    if new_parent_id.as_deref() == Some(id) {
        return Err(AppError::Validation(
            "书籍不能移动到自身之下".to_string(),
        ));
    }
    let books = session.store.list_books()?;
    let by_id: HashMap<&str, &Book> = books.iter().map(|item| (item.id.as_str(), item)).collect();
    // 目标父书籍必须存在且不能是当前书籍的后代
    if let Some(parent_id) = &new_parent_id {
        let Some(parent) = by_id.get(parent_id.as_str()) else {
            return Err(AppError::NotFound(format!("书籍不存在：{parent_id}")));
        };
        let mut cursor: Option<&str> = Some(parent.id.as_str());
        while let Some(current_id) = cursor {
            // 沿父链上溯发现当前书籍则形成环路
            if current_id == id {
                return Err(AppError::Validation(
                    "书籍不能移动到自身的后代之下".to_string(),
                ));
            }
            cursor = by_id
                .get(current_id)
                .and_then(|item| item.parent_id.as_deref());
        }
    }
    // 未指定排序值时追加到目标父级同级末尾
    let target_sort_order = match sort_order {
        Some(value) => value,
        None => books
            .iter()
            .filter(|item| {
                item.id != book.id && item.parent_id.as_deref() == new_parent_id.as_deref()
            })
            .map(|item| item.sort_order)
            .max()
            .map(|value| value + 1)
            .unwrap_or(0),
    };
    book.parent_id = new_parent_id;
    book.sort_order = target_sort_order;
    book.updated_at = now_iso8601();
    session.store.save_book(&book)?;
    session.index.upsert_book(&book)?;
    Ok(book)
}

// 递归删除书籍及其后代
pub fn delete_book(session: &mut LibrarySession, id: &str) -> Result<(), AppError> {
    let books = session.store.list_books()?;
    // 目标书籍不存在时报错
    if !books.iter().any(|book| book.id == id) {
        return Err(AppError::NotFound(format!("书籍不存在：{id}")));
    }
    let mut children: HashMap<Option<&str>, Vec<&str>> = HashMap::new();
    for book in &books {
        children
            .entry(book.parent_id.as_deref())
            .or_default()
            .push(book.id.as_str());
    }
    // 收集全部后代书籍 ID
    let mut to_delete = Vec::new();
    let mut visited = HashSet::new();
    let mut stack = vec![id.to_string()];
    while let Some(current) = stack.pop() {
        if !visited.insert(current.clone()) {
            continue;
        }
        to_delete.push(current.clone());
        if let Some(kids) = children.get(&Some(current.as_str())) {
            for kid in kids {
                stack.push((*kid).to_string());
            }
        }
    }
    // 先移除索引，再删除文件目录
    for book_id in &to_delete {
        session.index.remove_book(book_id)?;
        session.store.delete_book(book_id)?;
    }
    Ok(())
}

// 获取书架下的书籍树
pub fn book_tree(session: &mut LibrarySession) -> Result<Vec<BookTreeNode>, AppError> {
    let books = session.store.list_books()?;
    let known_ids: HashSet<&str> = books.iter().map(|book| book.id.as_str()).collect();
    let mut grouped: HashMap<Option<String>, Vec<Book>> = HashMap::new();
    for book in &books {
        grouped
            .entry(book.parent_id.clone())
            .or_default()
            .push(book.clone());
    }
    let mut visited = HashSet::new();
    let mut roots = Vec::new();
    // 顶层书籍与父节点缺失的孤儿书籍均作为根节点
    for book in &books {
        let is_root = match &book.parent_id {
            None => true,
            Some(parent) => !known_ids.contains(parent.as_str()),
        };
        if is_root && !visited.contains(&book.id) {
            roots.push(build_tree_node(book.clone(), &grouped, &mut visited));
        }
    }
    Ok(roots)
}

// 递归构造书籍树节点
fn build_tree_node(
    book: Book,
    grouped: &HashMap<Option<String>, Vec<Book>>,
    visited: &mut HashSet<String>,
) -> BookTreeNode {
    visited.insert(book.id.clone());
    let mut children = Vec::new();
    if let Some(items) = grouped.get(&Some(book.id.clone())) {
        for child in items {
            // 跳过环路中已访问节点
            if visited.contains(&child.id) {
                continue;
            }
            children.push(build_tree_node(child.clone(), grouped, visited));
        }
    }
    BookTreeNode { book, children }
}
