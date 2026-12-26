use crate::domain::model::Bookmark;
use crate::domain::validation::{
    normalize_bookmark_color, normalize_bookmark_description, normalize_bookmark_kind,
    normalize_bookmark_tags, normalize_bookmark_times, normalize_required_name,
    BOOKMARK_KIND_COUNTDOWN, BOOKMARK_KIND_COUNTUP,
};
use crate::infra::error::AppError;
use crate::infra::id::validate_id;
use crate::infra::time::now_iso8601;
use crate::services::library_service::LibrarySession;
use crate::storage::index::SearchRecord;
use std::collections::HashMap;

// 书签按文档检索最大返回条数
const MAX_BOOKMARK_SEARCH_RESULTS: usize = 50;

// 书签更新参数（None 表示保持原值）
#[derive(Debug, Clone, Default)]
pub struct BookmarkPatch {
    pub name: Option<String>,
    pub tags: Option<Vec<String>>,
    pub color: Option<String>,
    pub kind: Option<String>,
    pub description: Option<String>,
    pub start_at: Option<String>,
    pub end_at: Option<String>,
    pub deadline_at: Option<String>,
}

// 获取指定书籍内全部书签定义
pub fn list_bookmarks(
    session: &mut LibrarySession,
    book_id: &str,
) -> Result<Vec<Bookmark>, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    session.store.list_bookmarks(book_id)
}

// 在指定书籍内创建书签定义
pub fn create_bookmark(
    session: &mut LibrarySession,
    book_id: &str,
    name: &str,
    tags: Vec<String>,
    color: Option<String>,
    kind: Option<String>,
    description: Option<String>,
    start_at: Option<String>,
    end_at: Option<String>,
    deadline_at: Option<String>,
) -> Result<Bookmark, AppError> {
    // 所属书籍必须存在
    session.store.load_book(book_id)?;
    let bookmark = Bookmark::new(
        book_id,
        name,
        tags,
        color.as_deref().unwrap_or(""),
        kind.as_deref().unwrap_or("tag"),
        description.as_deref().unwrap_or(""),
        start_at,
        end_at,
        deadline_at,
    )?;
    session.store.save_bookmark(&bookmark)?;
    Ok(bookmark)
}

// 更新书签定义名称、标签、颜色、类型或时间字段
pub fn update_bookmark(
    session: &mut LibrarySession,
    id: &str,
    patch: BookmarkPatch,
) -> Result<Bookmark, AppError> {
    let (_, mut bookmark) = load_bookmark_by_id(session, id)?;
    let book_id = bookmark.book_id.clone();
    // 所属书籍必须存在
    session.store.load_book(&book_id)?;
    // 更新名称
    if let Some(name) = patch.name {
        bookmark.name = normalize_required_name(&name, "书签名称")?;
    }
    // 更新标签组
    if let Some(tags) = patch.tags {
        bookmark.tags = normalize_bookmark_tags(tags)?;
    }
    // 更新颜色
    if let Some(color) = patch.color {
        bookmark.color = normalize_bookmark_color(&color)?;
    }
    // 更新说明
    if let Some(description) = patch.description {
        bookmark.description = normalize_bookmark_description(&description)?;
    }
    // 更新类型与时间字段
    let target_kind = normalize_bookmark_kind(
        patch.kind.as_deref().unwrap_or(bookmark.kind.as_str()),
    )?;
    let times = if target_kind == BOOKMARK_KIND_COUNTDOWN || target_kind == BOOKMARK_KIND_COUNTUP {
        normalize_bookmark_times(
            &target_kind,
            patch.start_at.or_else(|| bookmark.start_at.clone()),
            patch.end_at.or_else(|| bookmark.end_at.clone()),
            patch.deadline_at.or_else(|| bookmark.deadline_at.clone()),
        )?
    } else {
        (None, None, None)
    };
    bookmark.kind = target_kind;
    bookmark.start_at = times.0;
    bookmark.end_at = times.1;
    bookmark.deadline_at = times.2;
    bookmark.updated_at = now_iso8601();
    session.store.save_bookmark(&bookmark)?;
    Ok(bookmark)
}

// 删除书签定义
pub fn delete_bookmark(session: &mut LibrarySession, id: &str) -> Result<(), AppError> {
    let (book_id, _) = load_bookmark_by_id(session, id)?;
    session.store.delete_bookmark(&book_id, id)
}

// 设置挂载到该书签的文档列表（文档必须属于同一书籍）
pub fn set_bookmark_documents(
    session: &mut LibrarySession,
    id: &str,
    document_ids: Vec<String>,
) -> Result<Bookmark, AppError> {
    let (_, mut bookmark) = load_bookmark_by_id(session, id)?;
    let book_id = bookmark.book_id.clone();
    // 所属书籍必须存在
    session.store.load_book(&book_id)?;
    let book_documents = session.index.list_indexed_documents(&book_id)?;
    let known_ids: Vec<String> = book_documents.into_iter().map(|doc| doc.id).collect();
    let mut normalized_ids = Vec::new();
    for document_id in document_ids {
        validate_id(&document_id)?;
        // 文档必须属于书签所在书籍
        if !known_ids.iter().any(|known| known == &document_id) {
            return Err(AppError::Validation(format!(
                "文档不属于书签所在书籍：{document_id}"
            )));
        }
        // 重复文档只保留一次
        if !normalized_ids.iter().any(|existing| existing == &document_id) {
            normalized_ids.push(document_id);
        }
    }
    bookmark.document_ids = normalized_ids;
    bookmark.updated_at = now_iso8601();
    session.store.save_bookmark(&bookmark)?;
    Ok(bookmark)
}

// 从书籍内书签移除已删除或移出的文档挂载关系
pub fn remove_document_mounts(
    session: &mut LibrarySession,
    book_id: &str,
    document_ids: &[String],
) -> Result<(), AppError> {
    // 没有目标文档时无需处理
    if document_ids.is_empty() {
        return Ok(());
    }
    let mut bookmarks = session.store.list_bookmarks(book_id)?;
    let mut changed = false;
    let now = now_iso8601();
    for bookmark in bookmarks.iter_mut() {
        let original_len = bookmark.document_ids.len();
        // 移除指向目标文档的挂载记录
        bookmark
            .document_ids
            .retain(|id| !document_ids.iter().any(|target| target == id));
        // 仅保存发生变化的书签
        if bookmark.document_ids.len() != original_len {
            bookmark.updated_at = now.clone();
            session.store.save_bookmark(bookmark)?;
            changed = true;
        }
    }
    // 未发生变化时不需要额外写入
    if !changed {
        return Ok(());
    }
    Ok(())
}

// 按书签名称或标签检索挂载文档
pub fn search_documents_by_bookmarks(
    session: &mut LibrarySession,
    keyword: &str,
) -> Result<Vec<SearchRecord>, AppError> {
    let keyword_lower = keyword.trim().to_lowercase();
    // 空关键词返回空结果
    if keyword_lower.is_empty() {
        return Ok(Vec::new());
    }
    // 以文档 ID 聚合命中记录与对应书签描述
    let mut hits: HashMap<String, (SearchRecord, Vec<String>)> = HashMap::new();
    let books = session.store.list_books()?;
    for book in books {
        let bookmarks = session.store.list_bookmarks(&book.id)?;
        for bookmark in bookmarks {
            // 书签名称或任一标签包含关键词即视为命中
            let name_matched = bookmark.name.to_lowercase().contains(&keyword_lower);
            let tag_matched = bookmark
                .tags
                .iter()
                .any(|tag| tag.to_lowercase().contains(&keyword_lower));
            if !name_matched && !tag_matched {
                continue;
            }
            let bookmark_label = format_bookmark_label(&bookmark);
            for document_id in &bookmark.document_ids {
                // 跳过已失效的文档挂载记录
                let Ok(document) = session.store.load_document(&book.id, document_id) else {
                    continue;
                };
                let entry = hits.entry(document.id.clone()).or_insert_with(|| {
                    (
                        SearchRecord {
                            kind: "document".to_string(),
                            id: document.id.clone(),
                            title: document.title.clone(),
                            snippet: String::new(),
                            book_id: Some(book.id.clone()),
                            updated_at: document.updated_at.clone(),
                        },
                        Vec::new(),
                    )
                });
                // 同一文档命中多个书签时合并展示
                if !entry.1.contains(&bookmark_label) {
                    entry.1.push(bookmark_label.clone());
                }
            }
        }
    }
    let mut records: Vec<SearchRecord> = hits
        .into_values()
        .map(|(mut record, labels)| {
            record.snippet = format!("已挂载书签：{}", labels.join("；"));
            record
        })
        .collect();
    records.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then(a.id.cmp(&b.id)));
    records.truncate(MAX_BOOKMARK_SEARCH_RESULTS);
    Ok(records)
}

// 通过书签 ID 定位所属书籍并加载书签
fn load_bookmark_by_id(
    session: &mut LibrarySession,
    bookmark_id: &str,
) -> Result<(String, Bookmark), AppError> {
    validate_id(bookmark_id)?;
    let books = session.store.list_books()?;
    for book in books {
        let path = session.store.paths().bookmark_file(&book.id, bookmark_id)?;
        // 命中存在书签文件的书籍
        if path.exists() {
            let bookmark = session.store.load_bookmark(&book.id, bookmark_id)?;
            return Ok((book.id, bookmark));
        }
    }
    Err(AppError::NotFound(format!("书签不存在：{bookmark_id}")))
}

// 生成用于检索结果展示的书签描述
fn format_bookmark_label(bookmark: &Bookmark) -> String {
    let mut parts = Vec::new();
    if !bookmark.tags.is_empty() {
        parts.push(format!("标签：{}", bookmark.tags.join("、")));
    }
    if bookmark.kind == BOOKMARK_KIND_COUNTDOWN {
        parts.push("倒计时".to_string());
    } else if bookmark.kind == BOOKMARK_KIND_COUNTUP {
        parts.push("正计时".to_string());
    }
    if parts.is_empty() {
        bookmark.name.clone()
    } else {
        format!("{}（{}）", bookmark.name, parts.join("｜"))
    }
}
