use crate::domain::model::{FileChain, FileChainItem};
use crate::infra::error::AppError;
use crate::infra::id::validate_id;
use crate::infra::time::now_iso8601;
use crate::services::library_service::LibrarySession;

// 获取指定书籍的文件链
pub fn get_file_chain(session: &mut LibrarySession, book_id: &str) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    session.store.load_file_chain(book_id)
}

// 追加书内文档链项（可带标题锚点）
pub fn add_document_item(
    session: &mut LibrarySession,
    book_id: &str,
    document_id: &str,
    anchor: Option<String>,
) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    validate_id(document_id)?;
    let documents = session.store.list_documents(book_id)?;
    let document = documents
        .iter()
        .find(|item| item.id == document_id)
        .ok_or_else(|| AppError::NotFound(format!("文档不存在或不属于指定书籍：{document_id}")))?;
    let item = FileChainItem::from_document(document, anchor)?;
    let mut chain = session.store.load_file_chain(book_id)?;
    chain.items.push(item);
    chain.updated_at = now_iso8601();
    session.store.save_file_chain(&chain)?;
    Ok(chain)
}

// 追加附件链项
pub fn add_attachment_item(
    session: &mut LibrarySession,
    book_id: &str,
    asset_hash: &str,
    title: Option<String>,
) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    let meta = session.store.load_asset_meta(asset_hash)?;
    let item = FileChainItem::from_asset(&meta, title)?;
    let mut chain = session.store.load_file_chain(book_id)?;
    chain.items.push(item);
    chain.updated_at = now_iso8601();
    session.store.save_file_chain(&chain)?;
    Ok(chain)
}

// 移除文件链链项
pub fn remove_item(
    session: &mut LibrarySession,
    book_id: &str,
    item_id: &str,
) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    validate_id(item_id)?;
    let mut chain = session.store.load_file_chain(book_id)?;
    let Some(position) = chain.items.iter().position(|item| item.id == item_id) else {
        return Err(AppError::NotFound(format!("文件链项不存在：{item_id}")));
    };
    chain.items.remove(position);
    chain.updated_at = now_iso8601();
    session.store.save_file_chain(&chain)?;
    Ok(chain)
}

// 调整文件链链项顺序：移动到目标索引位置
pub fn move_item(
    session: &mut LibrarySession,
    book_id: &str,
    item_id: &str,
    index: usize,
) -> Result<FileChain, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    validate_id(item_id)?;
    let mut chain = session.store.load_file_chain(book_id)?;
    let Some(position) = chain.items.iter().position(|item| item.id == item_id) else {
        return Err(AppError::NotFound(format!("文件链项不存在：{item_id}")));
    };
    let item = chain.items.remove(position);
    let target_index = index.min(chain.items.len());
    chain.items.insert(target_index, item);
    chain.updated_at = now_iso8601();
    session.store.save_file_chain(&chain)?;
    Ok(chain)
}

// 从书籍文件链移除已删除或移出文档对应的链项
pub fn remove_document_items(
    session: &mut LibrarySession,
    book_id: &str,
    document_ids: &[String],
) -> Result<(), AppError> {
    // 没有目标文档时无需处理
    if document_ids.is_empty() {
        return Ok(());
    }
    let mut chain = session.store.load_file_chain(book_id)?;
    let original_len = chain.items.len();
    // 仅保留不再引用目标文档的链项
    chain.items.retain(|item| {
        !item
            .document_id
            .as_deref()
            .map(|document_id| document_ids.iter().any(|target| target == document_id))
            .unwrap_or(false)
    });
    // 链项数量发生变化时才写回
    if chain.items.len() != original_len {
        chain.updated_at = now_iso8601();
        session.store.save_file_chain(&chain)?;
    }
    Ok(())
}
