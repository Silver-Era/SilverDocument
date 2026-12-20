use crate::domain::model::Book;
use crate::infra::error::AppError;
use crate::services::book_service;
use crate::services::library_service::AppState;
use tauri::State;

// 获取书架中全部书籍（平级）
#[tauri::command(rename_all = "snake_case")]
pub fn book_list(state: State<'_, AppState>) -> Result<Vec<Book>, AppError> {
    state.with_session(book_service::list_books)
}

// 创建书籍（未指定书架时默认不上架）
#[tauri::command(rename_all = "snake_case")]
pub fn book_create(
    state: State<'_, AppState>,
    name: String,
    shelf_id: Option<String>,
) -> Result<Book, AppError> {
    state.with_session(|session| book_service::create_book_in_shelf(session, &name, shelf_id))
}

// 上架或下架书籍（shelf_id 为空表示下架到未上架组）
#[tauri::command(rename_all = "snake_case")]
pub fn book_shelve(
    state: State<'_, AppState>,
    id: String,
    shelf_id: Option<String>,
) -> Result<Book, AppError> {
    state.with_session(|session| book_service::shelve_book(session, &id, shelf_id))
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

// 设置或清除书籍指定位置的自定义书封
#[tauri::command(rename_all = "snake_case")]
pub fn book_cover_set(
    state: State<'_, AppState>,
    id: String,
    side: String,
    hash: Option<String>,
) -> Result<Book, AppError> {
    state.with_session(|session| book_service::set_book_cover(session, &id, &side, hash))
}

// 调整书籍顺序：插入到目标索引位置
#[tauri::command(rename_all = "snake_case")]
pub fn book_move(state: State<'_, AppState>, id: String, index: usize) -> Result<Vec<Book>, AppError> {
    state.with_session(|session| book_service::move_book(session, &id, index))
}

// 删除书籍及其内部目录与文档
#[tauri::command(rename_all = "snake_case")]
pub fn book_delete(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    state.with_session(|session| book_service::delete_book(session, &id))
}
