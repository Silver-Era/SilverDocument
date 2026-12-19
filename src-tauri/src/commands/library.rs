use crate::infra::error::AppError;
use crate::services::library_service::{self, AppState, LibraryInfo, RecentEntry};
use tauri::State;

// 创建文档库并设为当前会话
#[tauri::command(rename_all = "snake_case")]
pub fn library_create(
    state: State<'_, AppState>,
    root: String,
    name: String,
) -> Result<LibraryInfo, AppError> {
    library_service::create_library(state.inner(), &root, &name)
}

// 打开已有文档库并设为当前会话
#[tauri::command(rename_all = "snake_case")]
pub fn library_open(state: State<'_, AppState>, root: String) -> Result<LibraryInfo, AppError> {
    library_service::open_library(state.inner(), &root)
}

// 获取当前打开的文档库信息
#[tauri::command(rename_all = "snake_case")]
pub fn library_current(state: State<'_, AppState>) -> Result<Option<LibraryInfo>, AppError> {
    library_service::current_library(state.inner())
}

// 关闭当前文档库
#[tauri::command(rename_all = "snake_case")]
pub fn library_close(state: State<'_, AppState>) -> Result<(), AppError> {
    library_service::close_library(state.inner())
}

// 获取最近打开的文档库列表
#[tauri::command(rename_all = "snake_case")]
pub fn library_recent(state: State<'_, AppState>) -> Result<Vec<RecentEntry>, AppError> {
    library_service::recent_libraries(state.inner())
}

// 移除最近打开的文档库记录（单条或批量）
#[tauri::command(rename_all = "snake_case")]
pub fn library_recent_remove(
    state: State<'_, AppState>,
    roots: Vec<String>,
) -> Result<Vec<RecentEntry>, AppError> {
    library_service::remove_recent_libraries(state.inner(), roots)
}
