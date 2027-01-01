use crate::domain::model::Document;
use crate::infra::error::AppError;
use crate::services::document_service::{self, DocumentSummary};
use crate::services::library_service::AppState;
use serde_json::Value;
use tauri::State;

// 在指定书籍或目录下创建文档
#[tauri::command(rename_all = "snake_case")]
pub fn document_create(
    state: State<'_, AppState>,
    book_id: String,
    directory_id: Option<String>,
    title: String,
) -> Result<Document, AppError> {
    state.with_session(|session| {
        document_service::create_document(session, &book_id, directory_id, &title)
    })
}

// 获取指定书籍下的文档摘要列表
#[tauri::command(rename_all = "snake_case")]
pub fn document_list(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<Vec<DocumentSummary>, AppError> {
    state.with_session(|session| document_service::list_documents(session, &book_id))
}

// 按 ID 加载文档
#[tauri::command(rename_all = "snake_case")]
pub fn document_load(state: State<'_, AppState>, id: String) -> Result<Document, AppError> {
    state.with_session(|session| document_service::load_document(session, &id))
}

// 保存文档标题、正文与可选位图布局
#[tauri::command(rename_all = "snake_case")]
pub fn document_save(
    state: State<'_, AppState>,
    id: String,
    title: Option<String>,
    content: Value,
    bitmap_layout: Option<Value>,
) -> Result<Document, AppError> {
    state.with_session(|session| {
        document_service::save_document_with_layout(session, &id, title, content, bitmap_layout)
    })
}

// 移动文档到指定书籍/目录并按索引位置排序
#[tauri::command(rename_all = "snake_case")]
pub fn document_move(
    state: State<'_, AppState>,
    id: String,
    book_id: String,
    directory_id: Option<String>,
    index: usize,
) -> Result<Document, AppError> {
    state.with_session(|session| {
        document_service::move_document(session, &id, &book_id, directory_id, index)
    })
}

// 删除文档
#[tauri::command(rename_all = "snake_case")]
pub fn document_delete(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    state.with_session(|session| document_service::delete_document(session, &id))
}
