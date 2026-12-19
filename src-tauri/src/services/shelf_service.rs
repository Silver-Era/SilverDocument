use crate::domain::model::Bookshelf;
use crate::domain::validation::normalize_required_name;
use crate::infra::error::AppError;
use crate::infra::time::now_iso8601;
use crate::services::library_service::LibrarySession;

// 获取全部书架（按排序值升序）
pub fn list_shelves(session: &mut LibrarySession) -> Result<Vec<Bookshelf>, AppError> {
    session.store.list_shelves()
}

// 在末尾创建新书架
pub fn create_shelf(session: &mut LibrarySession, name: &str) -> Result<Bookshelf, AppError> {
    let shelves = session.store.list_shelves()?;
    // 计算末尾排序值
    let next_sort_order = shelves
        .iter()
        .map(|shelf| shelf.sort_order)
        .max()
        .map(|value| value + 1)
        .unwrap_or(0);
    let shelf = Bookshelf::new(name, next_sort_order)?;
    session.store.save_shelf(&shelf)?;
    session.index.upsert_shelf(&shelf)?;
    Ok(shelf)
}

// 更新书架名称
pub fn update_shelf(
    session: &mut LibrarySession,
    id: &str,
    name: Option<String>,
) -> Result<Bookshelf, AppError> {
    let mut shelf = session.store.load_shelf(id)?;
    // 更新名称时重新校验
    if let Some(new_name) = name {
        shelf.name = normalize_required_name(&new_name, "书架名称")?;
    }
    shelf.updated_at = now_iso8601();
    session.store.save_shelf(&shelf)?;
    session.index.upsert_shelf(&shelf)?;
    Ok(shelf)
}

// 调整书架顺序：将指定书架插入目标索引位置
pub fn move_shelf(
    session: &mut LibrarySession,
    id: &str,
    index: usize,
) -> Result<Vec<Bookshelf>, AppError> {
    let mut shelves = session.store.list_shelves()?;
    let Some(position) = shelves.iter().position(|shelf| shelf.id == id) else {
        return Err(AppError::NotFound(format!("书架不存在：{id}")));
    };
    let moved = shelves.remove(position);
    let target_index = index.min(shelves.len());
    shelves.insert(target_index, moved);
    let now = now_iso8601();
    // 重写全部书架顺序
    for (order, item) in shelves.iter_mut().enumerate() {
        let new_order = order as i64;
        if item.sort_order != new_order || item.id == id {
            item.sort_order = new_order;
            item.updated_at = now.clone();
            session.store.save_shelf(item)?;
            session.index.upsert_shelf(item)?;
        }
    }
    Ok(shelves)
}

// 删除书架：其中书籍回到未上架组末尾，不删除书籍本身
pub fn delete_shelf(session: &mut LibrarySession, id: &str) -> Result<(), AppError> {
    // 书架必须存在
    session.store.load_shelf(id)?;
    let books = session.store.list_books()?;
    let now = now_iso8601();
    // 计算未上架组末尾排序值
    let mut next_order = books
        .iter()
        .filter(|book| book.shelf_id.is_none())
        .map(|book| book.sort_order)
        .max()
        .map(|value| value + 1)
        .unwrap_or(0);
    // 收集该书架内书籍并按原顺序排到未上架组末尾
    let mut shelf_books: Vec<_> = books
        .into_iter()
        .filter(|book| book.shelf_id.as_deref() == Some(id))
        .collect();
    shelf_books.sort_by(|a, b| a.sort_order.cmp(&b.sort_order).then(a.id.cmp(&b.id)));
    for mut book in shelf_books {
        book.shelf_id = None;
        book.sort_order = next_order;
        next_order += 1;
        book.updated_at = now.clone();
        session.store.save_book(&book)?;
        session.index.upsert_book(&book)?;
    }
    session.store.delete_shelf(id)?;
    session.index.remove_shelf(id)?;
    Ok(())
}
