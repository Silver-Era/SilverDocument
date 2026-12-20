use crate::domain::model::Book;
use crate::domain::validation::{normalize_required_name, validate_hash};
use crate::infra::error::AppError;
use crate::infra::time::now_iso8601;
use crate::services::library_service::LibrarySession;

// 获取全部书籍（按分组与排序值稳定排序）
pub fn list_books(session: &mut LibrarySession) -> Result<Vec<Book>, AppError> {
    session.store.list_books()
}

// 创建未上架的新书籍
pub fn create_book(session: &mut LibrarySession, name: &str) -> Result<Book, AppError> {
    create_book_in_shelf(session, name, None)
}

// 在指定书架（或未上架组）末尾创建新书籍
pub fn create_book_in_shelf(
    session: &mut LibrarySession,
    name: &str,
    shelf_id: Option<String>,
) -> Result<Book, AppError> {
    // 归属书架时必须存在
    if let Some(shelf_id) = &shelf_id {
        session.store.load_shelf(shelf_id)?;
    }
    let books = session.store.list_books()?;
    let sort_order = next_book_order(&books, shelf_id.as_deref());
    let book = Book::new_in_shelf(name, shelf_id, sort_order)?;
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

// 设置或清除书籍指定位置的自定义书封（正面 front / 背面 back / 侧面 spine）
pub fn set_book_cover(
    session: &mut LibrarySession,
    id: &str,
    side: &str,
    hash: Option<String>,
) -> Result<Book, AppError> {
    let mut book = session.store.load_book(id)?;
    // 空白哈希视为清除书封，非空哈希校验格式
    let normalized = match hash {
        Some(value) if !value.trim().is_empty() => {
            let normalized = value.trim().to_string();
            validate_hash(&normalized)?;
            Some(normalized)
        }
        _ => None,
    };
    match side {
        "front" => book.cover_front = normalized,
        "back" => book.cover_back = normalized,
        "spine" => book.cover_spine = normalized,
        _ => {
            return Err(AppError::Validation(format!(
                "未知的书封位置：{side}（仅支持 front / back / spine）"
            )))
        }
    }
    book.updated_at = now_iso8601();
    session.store.save_book(&book)?;
    session.index.upsert_book(&book)?;
    Ok(book)
}

// 调整书籍顺序：在所属分组内插入到目标索引位置
pub fn move_book(session: &mut LibrarySession, id: &str, index: usize) -> Result<Vec<Book>, AppError> {
    let books = session.store.list_books()?;
    let Some(position) = books.iter().position(|book| book.id == id) else {
        return Err(AppError::NotFound(format!("书籍不存在：{id}")));
    };
    let shelf_id = books[position].shelf_id.clone();
    // 仅提取同分组书籍进行重排
    let mut group: Vec<Book> = books
        .into_iter()
        .filter(|book| book.shelf_id == shelf_id)
        .collect();
    group.sort_by(|a, b| a.sort_order.cmp(&b.sort_order).then(a.id.cmp(&b.id)));
    let Some(group_position) = group.iter().position(|book| book.id == id) else {
        return Err(AppError::NotFound(format!("书籍不存在：{id}")));
    };
    let moved = group.remove(group_position);
    let target_index = index.min(group.len());
    group.insert(target_index, moved);
    let now = now_iso8601();
    // 重写该分组内全部书籍顺序
    for (order, item) in group.iter_mut().enumerate() {
        let new_order = order as i64;
        if item.sort_order != new_order || item.id == id {
            item.sort_order = new_order;
            item.updated_at = now.clone();
            session.store.save_book(item)?;
            session.index.upsert_book(item)?;
        }
    }
    session.store.list_books()
}

// 上架或下架书籍：目标书架为空表示下架到未上架组，移动后追加到目标组末尾
pub fn shelve_book(
    session: &mut LibrarySession,
    id: &str,
    target_shelf_id: Option<String>,
) -> Result<Book, AppError> {
    // 目标书架必须存在
    if let Some(shelf_id) = &target_shelf_id {
        session.store.load_shelf(shelf_id)?;
    }
    let books = session.store.list_books()?;
    let Some(position) = books.iter().position(|book| book.id == id) else {
        return Err(AppError::NotFound(format!("书籍不存在：{id}")));
    };
    let mut book = books[position].clone();
    // 已在目标分组时无需移动
    if book.shelf_id == target_shelf_id {
        return Ok(book);
    }
    let old_shelf_id = book.shelf_id.clone();
    let now = now_iso8601();
    // 重排原分组剩余书籍
    let mut old_group: Vec<Book> = books
        .iter()
        .filter(|item| item.id != id && item.shelf_id == old_shelf_id)
        .cloned()
        .collect();
    old_group.sort_by(|a, b| a.sort_order.cmp(&b.sort_order).then(a.id.cmp(&b.id)));
    for (order, item) in old_group.iter_mut().enumerate() {
        let new_order = order as i64;
        if item.sort_order != new_order {
            item.sort_order = new_order;
            item.updated_at = now.clone();
            session.store.save_book(item)?;
            session.index.upsert_book(item)?;
        }
    }
    // 追加到目标分组末尾
    let target_order = books
        .iter()
        .filter(|item| item.id != id && item.shelf_id == target_shelf_id)
        .map(|item| item.sort_order)
        .max()
        .map(|value| value + 1)
        .unwrap_or(0);
    book.shelf_id = target_shelf_id;
    book.sort_order = target_order;
    book.updated_at = now;
    session.store.save_book(&book)?;
    session.index.upsert_book(&book)?;
    Ok(book)
}

// 删除书籍及其内部全部目录与文档
pub fn delete_book(session: &mut LibrarySession, id: &str) -> Result<(), AppError> {
    // 书籍必须存在
    session.store.load_book(id)?;
    session.index.remove_book(id)?;
    session.store.delete_book(id)
}

// 计算指定分组内的下一个排序值
fn next_book_order(books: &[Book], shelf_id: Option<&str>) -> i64 {
    books
        .iter()
        .filter(|book| book.shelf_id.as_deref() == shelf_id)
        .map(|book| book.sort_order)
        .max()
        .map(|value| value + 1)
        .unwrap_or(0)
}
