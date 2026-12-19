use crate::infra::error::AppError;
use crate::services::bookmark_service;
use crate::services::library_service::LibrarySession;
use crate::storage::index::SearchRecord;

// 检索结果最大返回条数
const MAX_RESULTS: usize = 50;

// 全文检索书籍、文档、小记，或按书签检索文档
pub fn search_query(
    session: &mut LibrarySession,
    keyword: &str,
    scope: Option<&str>,
) -> Result<Vec<SearchRecord>, AppError> {
    let trimmed = keyword.trim();
    // 空关键词直接返回空结果
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    // 校验检索范围参数
    let scope_value = scope.unwrap_or("all");
    if !matches!(
        scope_value,
        "all" | "books" | "directories" | "documents" | "notes" | "bookmarks"
    ) {
        return Err(AppError::Validation(format!(
            "未知检索范围：{scope_value}"
        )));
    }
    // 按书签检索挂载文档
    if scope_value == "bookmarks" {
        return bookmark_service::search_documents_by_bookmarks(session, trimmed);
    }
    let records = session.index.search(trimmed, MAX_RESULTS)?;
    let filtered = records
        .into_iter()
        .filter(|record| match scope_value {
            "books" => record.kind == "book",
            "directories" => record.kind == "directory",
            "documents" => record.kind == "document",
            "notes" => record.kind == "note",
            _ => true,
        })
        .take(MAX_RESULTS)
        .collect();
    Ok(filtered)
}
