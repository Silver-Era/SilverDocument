use crate::domain::model::Directory;
use crate::infra::error::AppError;
use crate::services::directory_service;
use crate::services::library_service::AppState;
use tauri::State;

// 获取指定书籍内全部目录（平铺）
#[tauri::command(rename_all = "snake_case")]
pub fn directory_list(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<Vec<Directory>, AppError> {
    state.with_session(|session| directory_service::list_directories(session, &book_id))
}

// 创建目录
#[tauri::command(rename_all = "snake_case")]
pub fn directory_create(
    state: State<'_, AppState>,
    book_id: String,
    parent_id: Option<String>,
    name: String,
    description: Option<String>,
) -> Result<Directory, AppError> {
    state.with_session(|session| {
        directory_service::create_directory(session, &book_id, parent_id, &name, description)
    })
}

// 更新目录名称或介绍
#[tauri::command(rename_all = "snake_case")]
pub fn directory_update(
    state: State<'_, AppState>,
    id: String,
    name: Option<String>,
    description: Option<String>,
) -> Result<Directory, AppError> {
    state.with_session(|session| directory_service::update_directory(session, &id, name, description))
}

// 移动目录或调整顺序（插入到目标父目录下的索引位置）
#[tauri::command(rename_all = "snake_case")]
pub fn directory_move(
    state: State<'_, AppState>,
    id: String,
    parent_id: Option<String>,
    index: usize,
) -> Result<(), AppError> {
    state.with_session(|session| directory_service::move_directory(session, &id, parent_id, index))
}

// 递归删除目录及其子目录和文档
#[tauri::command(rename_all = "snake_case")]
pub fn directory_delete(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    state.with_session(|session| directory_service::delete_directory(session, &id))
}
