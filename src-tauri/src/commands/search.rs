use crate::infra::error::AppError;
use crate::services::library_service::AppState;
use crate::services::search_service;
use crate::storage::index::SearchRecord;
use tauri::State;

// 全文检索书籍、文档与小记
#[tauri::command(rename_all = "snake_case")]
pub fn search_query(
    state: State<'_, AppState>,
    keyword: String,
    scope: Option<String>,
) -> Result<Vec<SearchRecord>, AppError> {
    state.with_session(|session| search_service::search_query(session, &keyword, scope.as_deref()))
}
