use crate::domain::model::Book;
use crate::infra::error::AppError;
use crate::services::book_service::{self, BookTreeNode};
use crate::services::library_service::AppState;
use tauri::State;

// 获取书架下的书籍树
#[tauri::command(rename_all = "snake_case")]
pub fn book_tree(state: State<'_, AppState>) -> Result<Vec<BookTreeNode>, AppError> {
    state.with_session(book_service::book_tree)
}

// 创建书籍
#[tauri::command(rename_all = "snake_case")]
pub fn book_create(
    state: State<'_, AppState>,
    parent_id: Option<String>,
    name: String,
) -> Result<Book, AppError> {
    state.with_session(|session| book_service::create_book(session, parent_id, &name))
}

// 更新书籍名称或简介
#[tauri::command(rename_all = "snake_case")]
pub fn book_update(
    state: State<'_, AppState>,
    id: String,
    name: Option<String>,
    description: Option<String>,
) -> Result<Book, AppError> {
    state.with_session(|session| book_service::update_book(session, &id, name, description))
}

// 移动书籍并校验环路
#[tauri::command(rename_all = "snake_case")]
pub fn book_move(
    state: State<'_, AppState>,
    id: String,
    new_parent_id: Option<String>,
    sort_order: Option<i64>,
) -> Result<Book, AppError> {
    state.with_session(|session| book_service::move_book(session, &id, new_parent_id, sort_order))
}

// 递归删除书籍及其后代
#[tauri::command(rename_all = "snake_case")]
pub fn book_delete(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    state.with_session(|session| book_service::delete_book(session, &id))
}
