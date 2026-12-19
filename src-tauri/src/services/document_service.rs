use crate::domain::model::Document;
use crate::domain::validation::{normalize_optional_title, validate_document_content};
use crate::infra::error::AppError;
use crate::infra::time::now_iso8601;
use crate::services::library_service::LibrarySession;
use serde::Serialize;
use serde_json::Value;

// 文档列表摘要
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DocumentSummary {
    pub id: String,
    pub book_id: String,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
}

// 在指定书籍下创建文档
pub fn create_document(
    session: &mut LibrarySession,
    book_id: &str,
    parent_node_id: Option<String>,
    title: &str,
) -> Result<Document, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    let document = Document::new(book_id, parent_node_id, title)?;
    session.store.save_document(&document)?;
    session.index.upsert_document(&document)?;
    Ok(document)
}

// 获取指定书籍下的文档摘要列表
pub fn list_documents(
    session: &mut LibrarySession,
    book_id: &str,
) -> Result<Vec<DocumentSummary>, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    let documents = session.store.list_documents(book_id)?;
    Ok(documents
        .into_iter()
        .map(|document| DocumentSummary {
            id: document.id,
            book_id: document.book_id,
            title: document.title,
            created_at: document.created_at,
            updated_at: document.updated_at,
        })
        .collect())
}

// 按 ID 加载文档
pub fn load_document(session: &mut LibrarySession, id: &str) -> Result<Document, AppError> {
    let book_id = find_document_book_id(session, id)?;
    session.store.load_document(&book_id, id)
}

// 保存文档标题与正文
pub fn save_document(
    session: &mut LibrarySession,
    id: &str,
    title: Option<String>,
    content: Value,
) -> Result<Document, AppError> {
    let book_id = find_document_book_id(session, id)?;
    let mut document = session.store.load_document(&book_id, id)?;
    // 标题为空时回落为默认标题
    if let Some(new_title) = title {
        let normalized = normalize_optional_title(&new_title, "文档标题")?;
        document.title = if normalized.is_empty() {
            "未命名文档".to_string()
        } else {
            normalized
        };
    }
    validate_document_content(&content)?;
    document.content = content;
    document.updated_at = now_iso8601();
    session.store.save_document(&document)?;
    session.index.upsert_document(&document)?;
    Ok(document)
}

// 移动文档到指定书籍（可选指定书籍内部节点）
pub fn move_document(
    session: &mut LibrarySession,
    id: &str,
    target_book_id: &str,
    parent_node_id: Option<String>,
) -> Result<Document, AppError> {
    let old_book_id = find_document_book_id(session, id)?;
    // 目标书籍必须存在
    session.store.load_book(target_book_id)?;
    let mut document = session.store.load_document(&old_book_id, id)?;
    // 校验目标节点 ID 格式
    if let Some(node_id) = &parent_node_id {
        crate::infra::id::validate_id(node_id)?;
    }
    document.book_id = target_book_id.to_string();
    document.parent_node_id = parent_node_id;
    document.updated_at = now_iso8601();
    session.store.save_document(&document)?;
    // 跨书移动时清理旧文件
    if old_book_id != target_book_id {
        session.store.delete_document(&old_book_id, id)?;
    }
    session.index.upsert_document(&document)?;
    Ok(document)
}

// 删除文档
pub fn delete_document(session: &mut LibrarySession, id: &str) -> Result<(), AppError> {
    let book_id = find_document_book_id(session, id)?;
    session.store.delete_document(&book_id, id)?;
    session.index.remove_document(id)?;
    Ok(())
}

// 通过索引查找文档所属书籍 ID
fn find_document_book_id(session: &LibrarySession, document_id: &str) -> Result<String, AppError> {
    session
        .index
        .document_book_id(document_id)?
        .ok_or_else(|| AppError::NotFound(format!("文档不存在：{document_id}")))
}
