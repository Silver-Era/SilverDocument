use crate::domain::model::Note;
use crate::infra::error::AppError;
use crate::services::library_service::AppState;
use crate::services::note_service::{self, NoteSummary, NoteTransferResult};
use serde_json::Value;
use tauri::State;

// 获取小记摘要列表
#[tauri::command(rename_all = "snake_case")]
pub fn note_list(state: State<'_, AppState>) -> Result<Vec<NoteSummary>, AppError> {
    state.with_session(note_service::list_notes)
}

// 创建小记
#[tauri::command(rename_all = "snake_case")]
pub fn note_create(state: State<'_, AppState>, title: String) -> Result<Note, AppError> {
    state.with_session(|session| note_service::create_note(session, &title))
}

// 加载小记
#[tauri::command(rename_all = "snake_case")]
pub fn note_load(state: State<'_, AppState>, id: String) -> Result<Note, AppError> {
    state.with_session(|session| note_service::load_note(session, &id))
}

// 保存小记标题与正文
#[tauri::command(rename_all = "snake_case")]
pub fn note_save(
    state: State<'_, AppState>,
    id: String,
    title: Option<String>,
    content: Value,
) -> Result<Note, AppError> {
    state.with_session(|session| note_service::save_note(session, &id, title, content))
}

// 删除小记
#[tauri::command(rename_all = "snake_case")]
pub fn note_delete(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    state.with_session(|session| note_service::delete_note(session, &id))
}

// 将小记转入指定书籍成为一篇文档（keep_note 为 false 时删除原小记）
#[tauri::command(rename_all = "snake_case")]
pub fn note_transfer_to_book(
    state: State<'_, AppState>,
    id: String,
    book_id: String,
    directory_id: Option<String>,
    keep_note: bool,
) -> Result<NoteTransferResult, AppError> {
    state.with_session(|session| {
        note_service::transfer_note_to_book(session, &id, &book_id, directory_id, keep_note)
    })
}
