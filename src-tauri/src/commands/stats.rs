use crate::infra::error::AppError;
use crate::services::library_service::AppState;
use crate::services::stats_service::{
    self, BookStats, DocumentStats, LibraryStats, ShelfStats,
};
use tauri::State;

// 获取单文档字数统计
#[tauri::command(rename_all = "snake_case")]
pub fn stats_document(state: State<'_, AppState>, id: String) -> Result<DocumentStats, AppError> {
    state.with_session(|session| stats_service::document_stats(session, &id))
}

// 获取书籍字数统计（含目录与文档明细）
#[tauri::command(rename_all = "snake_case")]
pub fn stats_book(state: State<'_, AppState>, book_id: String) -> Result<BookStats, AppError> {
    state.with_session(|session| stats_service::book_stats(session, &book_id))
}

// 获取文档库整体字数统计
#[tauri::command(rename_all = "snake_case")]
pub fn stats_library(state: State<'_, AppState>) -> Result<LibraryStats, AppError> {
    state.with_session(stats_service::library_stats)
}

// 获取指定书架字数统计
#[tauri::command(rename_all = "snake_case")]
pub fn stats_shelf(state: State<'_, AppState>, shelf_id: String) -> Result<ShelfStats, AppError> {
    state.with_session(|session| stats_service::shelf_stats(session, &shelf_id))
}
