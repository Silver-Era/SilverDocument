use crate::domain::model::Book;
use crate::domain::validation::normalize_required_name;
use crate::infra::error::AppError;
use crate::infra::time::now_iso8601;
use crate::services::library_service::LibrarySession;

// 获取书架中全部书籍（平级，按排序值升序）
pub fn list_books(session: &mut LibrarySession) -> Result<Vec<Book>, AppError> {
    session.store.list_books()
}

// 在书架末尾创建新书籍
pub fn create_book(session: &mut LibrarySession, name: &str) -> Result<Book, AppError> {
    let books = session.store.list_books()?;
    // 同级末尾排序值
    let next_sort_order = books
        .iter()
        .map(|book| book.sort_order)
        .max()
        .map(|value| value + 1)
        .unwrap_or(0);
    let book = Book::new(name, next_sort_order)?;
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

// 调整书籍顺序：将指定书籍插入到目标索引位置
pub fn move_book(session: &mut LibrarySession, id: &str, index: usize) -> Result<Vec<Book>, AppError> {
    let mut books = session.store.list_books()?;
    let Some(position) = books.iter().position(|book| book.id == id) else {
        return Err(AppError::NotFound(format!("书籍不存在：{id}")));
    };
    let mut book = books.remove(position);
    let target_index = index.min(books.len());
    books.insert(target_index, book.clone());
    let now = now_iso8601();
    // 重写全部书籍顺序
    for (order, item) in books.iter_mut().enumerate() {
        let new_order = order as i64;
        if item.sort_order != new_order || item.id == id {
            item.sort_order = new_order;
            item.updated_at = now.clone();
            session.store.save_book(item)?;
            session.index.upsert_book(item)?;
        }
    }
    book.sort_order = target_index as i64;
    Ok(books)
}

// 删除书籍及其内部全部目录与文档
pub fn delete_book(session: &mut LibrarySession, id: &str) -> Result<(), AppError> {
    // 书籍必须存在
    session.store.load_book(id)?;
    session.index.remove_book(id)?;
    session.store.delete_book(id)
}
