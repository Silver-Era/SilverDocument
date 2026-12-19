use crate::domain::model::{AssetMeta, FileChain};
use crate::infra::error::AppError;
use crate::services::asset_service;
use crate::services::file_chain_service;
use crate::services::library_service::AppState;
use tauri::State;

// 获取指定书籍的文件链
#[tauri::command(rename_all = "snake_case")]
pub fn file_chain_get(state: State<'_, AppState>, book_id: String) -> Result<FileChain, AppError> {
    state.with_session(|session| file_chain_service::get_file_chain(session, &book_id))
}

// 追加书内文档链项
#[tauri::command(rename_all = "snake_case")]
pub fn file_chain_add_document(
    state: State<'_, AppState>,
    book_id: String,
    document_id: String,
    anchor: Option<String>,
) -> Result<FileChain, AppError> {
    state.with_session(|session| {
        file_chain_service::add_document_item(session, &book_id, &document_id, anchor)
    })
}

// 追加附件链项
#[tauri::command(rename_all = "snake_case")]
pub fn file_chain_add_attachment(
    state: State<'_, AppState>,
    book_id: String,
    asset_hash: String,
    title: Option<String>,
) -> Result<FileChain, AppError> {
    state.with_session(|session| {
        file_chain_service::add_attachment_item(session, &book_id, &asset_hash, title)
    })
}

// 列出书籍内可加入文件链的超文本文档（纯文本文件不返回）
#[tauri::command(rename_all = "snake_case")]
pub fn file_chain_candidates(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<Vec<file_chain_service::FileChainDocumentCandidate>, AppError> {
    state.with_session(|session| file_chain_service::list_hypertext_documents(session, &book_id))
}

// 自动扫描书籍内超文本文档并建立文件链
#[tauri::command(rename_all = "snake_case")]
pub fn file_chain_scan(
    state: State<'_, AppState>,
    book_id: String,
    mode: Option<String>,
) -> Result<FileChain, AppError> {
    state.with_session(|session| {
        file_chain_service::scan_book_documents(session, &book_id, mode.as_deref())
    })
}

// 移除文件链链项
#[tauri::command(rename_all = "snake_case")]
pub fn file_chain_remove_item(
    state: State<'_, AppState>,
    book_id: String,
    item_id: String,
) -> Result<FileChain, AppError> {
    state.with_session(|session| file_chain_service::remove_item(session, &book_id, &item_id))
}

// 调整文件链链项顺序
#[tauri::command(rename_all = "snake_case")]
pub fn file_chain_move_item(
    state: State<'_, AppState>,
    book_id: String,
    item_id: String,
    index: usize,
) -> Result<FileChain, AppError> {
    state.with_session(|session| {
        file_chain_service::move_item(session, &book_id, &item_id, index)
    })
}

// 获取书籍内文档引用的附件列表
#[tauri::command(rename_all = "snake_case")]
pub fn book_asset_list(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<Vec<AssetMeta>, AppError> {
    state.with_session(|session| asset_service::list_book_assets(session, &book_id))
}
