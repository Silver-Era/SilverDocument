use crate::domain::model::Document;
use crate::domain::validation::{
    normalize_optional_title, validate_bitmap_layout, validate_document_content,
};
use crate::infra::error::AppError;
use crate::infra::time::now_iso8601;
use crate::services::bookmark_service;
use crate::services::file_chain_service;
use crate::services::library_service::LibrarySession;
use crate::services::ordering::{
    apply_orders, build_order_map, container_children, ensure_directory_in_book, next_sort_order,
    ChildKind, ChildRef,
};
use serde::Serialize;
use serde_json::Value;

// 文档列表摘要
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DocumentSummary {
    pub id: String,
    pub book_id: String,
    pub directory_id: Option<String>,
    pub title: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

// 获取指定书籍下的文档摘要列表
pub fn list_documents(
    session: &mut LibrarySession,
    book_id: &str,
) -> Result<Vec<DocumentSummary>, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    // 直接读取索引摘要，避免解析全部文档正文
    let documents = session.index.list_indexed_documents(book_id)?;
    Ok(documents
        .into_iter()
        .map(|document| DocumentSummary {
            id: document.id,
            book_id: document.book_id,
            directory_id: document.directory_id,
            title: document.title,
            sort_order: document.sort_order,
            created_at: document.created_at,
            updated_at: document.updated_at,
        })
        .collect())
}

// 在指定书籍或目录下创建文档
pub fn create_document(
    session: &mut LibrarySession,
    book_id: &str,
    directory_id: Option<String>,
    title: &str,
) -> Result<Document, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    // 目录必须属于同一本书
    if let Some(directory) = &directory_id {
        ensure_directory_in_book(session, book_id, directory)?;
    }
    let directories = session.store.list_directories(book_id)?;
    let documents = session.store.list_documents(book_id)?;
    let sort_order = next_sort_order(&directories, &documents, directory_id.as_deref());
    let document = Document::new(book_id, directory_id, title, sort_order)?;
    session.store.save_document(&document)?;
    session.index.upsert_document(&document)?;
    Ok(document)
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
    save_document_with_layout(session, id, title, content, None)
}

// 保存文档标题、正文与可选独立位图布局字段
pub fn save_document_with_layout(
    session: &mut LibrarySession,
    id: &str,
    title: Option<String>,
    content: Value,
    bitmap_layout: Option<Value>,
) -> Result<Document, AppError> {
    let book_id = find_document_book_id(session, id)?;
    let mut document = session.store.load_document(&book_id, id)?;
    // 标题允许为空，由界面以占位符展示
    if let Some(new_title) = title {
        document.title = normalize_optional_title(&new_title, "文档标题")?;
    }
    validate_document_content(&content)?;
    // 仅在传入位图布局时校验并覆盖，未传入时保留原有布局
    if let Some(layout) = bitmap_layout {
        validate_bitmap_layout(&layout)?;
        document.bitmap_layout = Some(layout);
    }
    document.content = content;
    document.updated_at = now_iso8601();
    session.store.save_document(&document)?;
    session.index.upsert_document(&document)?;
    Ok(document)
}

// 移动文档：可跨书籍/目录，并按目标索引位置插入排序
pub fn move_document(
    session: &mut LibrarySession,
    id: &str,
    target_book_id: &str,
    target_directory_id: Option<String>,
    index: usize,
) -> Result<Document, AppError> {
    let old_book_id = find_document_book_id(session, id)?;
    // 目标书籍与目录必须存在且匹配
    session.store.load_book(target_book_id)?;
    if let Some(directory_id) = &target_directory_id {
        ensure_directory_in_book(session, target_book_id, directory_id)?;
    }
    let mut document = session.store.load_document(&old_book_id, id)?;
    let now = now_iso8601();

    if old_book_id == target_book_id {
        let book_id = old_book_id.clone();
        let mut directories = session.store.list_directories(&book_id)?;
        let mut documents = session.store.list_documents(&book_id)?;
        // 从列表中移除待移动文档，仅对其余项重排
        documents.retain(|item| item.id != id);
        let old_parent_id = document.directory_id.clone();
        let old_siblings: Vec<ChildRef> =
            container_children(&directories, &documents, old_parent_id.as_deref());
        let mut target_siblings: Vec<ChildRef> =
            container_children(&directories, &documents, target_directory_id.as_deref());
        let target_index = index.min(target_siblings.len());
        target_siblings.insert(
            target_index,
            ChildRef {
                kind: ChildKind::Document,
                id: id.to_string(),
                sort_order: 0,
            },
        );
        let order_map = if old_parent_id == target_directory_id {
            build_order_map(&[target_siblings])
        } else {
            build_order_map(&[old_siblings, target_siblings])
        };
        apply_orders(session, &mut directories, &mut documents, &order_map, &now)?;
        document.book_id = target_book_id.to_string();
        document.directory_id = target_directory_id;
        document.sort_order = *order_map
            .get(&(ChildKind::Document, id.to_string()))
            .unwrap_or(&document.sort_order);
        document.updated_at = now;
        session.store.save_document(&document)?;
        session.index.upsert_document(&document)?;
        return Ok(document);
    }

    // 跨书移动：先重排原书籍容器
    let mut old_directories = session.store.list_directories(&old_book_id)?;
    let mut old_documents = session.store.list_documents(&old_book_id)?;
    old_documents.retain(|item| item.id != id);
    let old_siblings: Vec<ChildRef> = container_children(
        &old_directories,
        &old_documents,
        document.directory_id.as_deref(),
    );
    let old_order_map = build_order_map(&[old_siblings]);
    apply_orders(
        session,
        &mut old_directories,
        &mut old_documents,
        &old_order_map,
        &now,
    )?;

    // 再计算目标书籍容器顺序
    let mut target_directories = session.store.list_directories(target_book_id)?;
    let mut target_documents = session.store.list_documents(target_book_id)?;
    let mut target_siblings: Vec<ChildRef> = container_children(
        &target_directories,
        &target_documents,
        target_directory_id.as_deref(),
    );
    let target_index = index.min(target_siblings.len());
    target_siblings.insert(
        target_index,
        ChildRef {
            kind: ChildKind::Document,
            id: id.to_string(),
            sort_order: 0,
        },
    );
    let target_order_map = build_order_map(&[target_siblings]);
    apply_orders(
        session,
        &mut target_directories,
        &mut target_documents,
        &target_order_map,
        &now,
    )?;

    document.book_id = target_book_id.to_string();
    document.directory_id = target_directory_id;
    document.sort_order = *target_order_map
        .get(&(ChildKind::Document, id.to_string()))
        .unwrap_or(&0);
    document.updated_at = now;
    // 先写入目标书籍目录，再删除旧文件并同步索引
    session.store.save_document(&document)?;
    session.store.delete_document(&old_book_id, id)?;
    session.index.upsert_document(&document)?;
    // 跨书移动后清理原书籍内的书签挂载关系
    bookmark_service::remove_document_mounts(session, &old_book_id, &[id.to_string()])?;
    // 跨书移动后清理原书籍文件链中的文档链项
    file_chain_service::remove_document_items(session, &old_book_id, &[id.to_string()])?;
    Ok(document)
}

// 删除文档
pub fn delete_document(session: &mut LibrarySession, id: &str) -> Result<(), AppError> {
    let book_id = find_document_book_id(session, id)?;
    session.store.delete_document(&book_id, id)?;
    session.index.remove_document(id)?;
    // 清理书籍内书签对该文档的挂载关系
    bookmark_service::remove_document_mounts(session, &book_id, &[id.to_string()])?;
    // 清理书籍文件链中的文档链项
    file_chain_service::remove_document_items(session, &book_id, &[id.to_string()])?;
    Ok(())
}

// 通过索引查找文档所属书籍 ID
fn find_document_book_id(session: &LibrarySession, document_id: &str) -> Result<String, AppError> {
    session
        .index
        .document_book_id(document_id)?
        .ok_or_else(|| AppError::NotFound(format!("文档不存在：{document_id}")))
}
