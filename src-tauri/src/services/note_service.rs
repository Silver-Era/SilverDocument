use crate::domain::model::Note;
use crate::domain::validation::{normalize_optional_title, validate_document_content};
use crate::infra::error::AppError;
use crate::infra::time::now_iso8601;
use crate::services::library_service::LibrarySession;
use serde::Serialize;
use serde_json::Value;

// 小记列表摘要
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct NoteSummary {
    pub id: String,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
}

// 获取小记摘要列表
pub fn list_notes(session: &mut LibrarySession) -> Result<Vec<NoteSummary>, AppError> {
    let notes = session.store.list_notes()?;
    Ok(notes
        .into_iter()
        .map(|note| NoteSummary {
            id: note.id,
            title: note.title,
            created_at: note.created_at,
            updated_at: note.updated_at,
        })
        .collect())
}

// 创建小记
pub fn create_note(session: &mut LibrarySession, title: &str) -> Result<Note, AppError> {
    let note = Note::new(title)?;
    session.store.save_note(&note)?;
    session.index.upsert_note(&note)?;
    Ok(note)
}

// 加载小记
pub fn load_note(session: &mut LibrarySession, id: &str) -> Result<Note, AppError> {
    session.store.load_note(id)
}

// 保存小记标题与正文
pub fn save_note(
    session: &mut LibrarySession,
    id: &str,
    title: Option<String>,
    content: Value,
) -> Result<Note, AppError> {
    let mut note = session.store.load_note(id)?;
    // 更新标题
    if let Some(new_title) = title {
        note.title = normalize_optional_title(&new_title, "小记标题")?;
    }
    validate_document_content(&content)?;
    note.content = content;
    note.updated_at = now_iso8601();
    session.store.save_note(&note)?;
    session.index.upsert_note(&note)?;
    Ok(note)
}

// 删除小记
pub fn delete_note(session: &mut LibrarySession, id: &str) -> Result<(), AppError> {
    session.store.delete_note(id)?;
    session.index.remove_note(id)?;
    Ok(())
}
