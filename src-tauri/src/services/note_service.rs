use crate::domain::model::{Document, Note};
use crate::domain::validation::{normalize_optional_title, validate_document_content};
use crate::infra::error::AppError;
use crate::infra::id::validate_id;
use crate::infra::time::now_iso8601;
use crate::services::document_service;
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

// 小记转入书籍结果
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct NoteTransferResult {
    pub document: Document,
    pub book_id: String,
    pub book_name: String,
    pub note_deleted: bool,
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

// 将小记转入指定书籍成为一篇文档（可多次插入；keep_note 为 false 时插入后删除原小记）
pub fn transfer_note_to_book(
    session: &mut LibrarySession,
    note_id: &str,
    book_id: &str,
    directory_id: Option<String>,
    keep_note: bool,
) -> Result<NoteTransferResult, AppError> {
    validate_id(note_id)?;
    validate_id(book_id)?;
    // 缺失的小记或书籍统一返回 NotFound
    if !session.store.paths().note_file(note_id)?.exists() {
        return Err(AppError::NotFound(format!("小记不存在：{note_id}")));
    }
    if !session.store.paths().book_file(book_id)?.exists() {
        return Err(AppError::NotFound(format!("书籍不存在：{book_id}")));
    }
    let note = session.store.load_note(note_id)?;
    let book = session.store.load_book(book_id)?;
    // 插入前先校验小记正文结构，避免创建空文档后才失败
    validate_document_content(&note.content)?;
    // 每次插入都创建新的文档记录，因此同一篇小记可重复插入
    let created = document_service::create_document(session, &book.id, directory_id, &note.title)?;
    let document = match document_service::save_document(session, &created.id, None, note.content.clone()) {
        Ok(document) => document,
        Err(err) => {
            // 正文写入失败时回滚刚创建的空文档
            let _ = document_service::delete_document(session, &created.id);
            return Err(err);
        }
    };
    // 用户选择不保留原小记时删除小记
    if !keep_note {
        if let Err(err) = delete_note(session, note_id) {
            // 删除小记失败时回滚刚创建的文档，保持两侧一致
            let _ = document_service::delete_document(session, &document.id);
            return Err(err);
        }
    }
    Ok(NoteTransferResult {
        document,
        book_id: book.id,
        book_name: book.name,
        note_deleted: !keep_note,
    })
}
