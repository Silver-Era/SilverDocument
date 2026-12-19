use crate::domain::model::Bookshelf;
use crate::infra::error::AppError;
use crate::services::library_service::AppState;
use crate::services::shelf_service;
use tauri::State;

// 获取全部书架
#[tauri::command(rename_all = "snake_case")]
pub fn shelf_list(state: State<'_, AppState>) -> Result<Vec<Bookshelf>, AppError> {
    state.with_session(shelf_service::list_shelves)
}

// 创建书架
#[tauri::command(rename_all = "snake_case")]
pub fn shelf_create(state: State<'_, AppState>, name: String) -> Result<Bookshelf, AppError> {
    state.with_session(|session| shelf_service::create_shelf(session, &name))
}

// 更新书架名称
#[tauri::command(rename_all = "snake_case")]
pub fn shelf_update(
    state: State<'_, AppState>,
    id: String,
    name: Option<String>,
) -> Result<Bookshelf, AppError> {
    state.with_session(|session| shelf_service::update_shelf(session, &id, name))
}

// 调整书架顺序
#[tauri::command(rename_all = "snake_case")]
pub fn shelf_move(
    state: State<'_, AppState>,
    id: String,
    index: usize,
) -> Result<Vec<Bookshelf>, AppError> {
    state.with_session(|session| shelf_service::move_shelf(session, &id, index))
}

// 删除书架（其中书籍回到未上架组）
#[tauri::command(rename_all = "snake_case")]
pub fn shelf_delete(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    state.with_session(|session| shelf_service::delete_shelf(session, &id))
}
