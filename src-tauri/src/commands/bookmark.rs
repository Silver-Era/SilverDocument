use crate::domain::model::Bookmark;
use crate::infra::error::AppError;
use crate::services::bookmark_service::{self, BookmarkPatch};
use crate::services::library_service::AppState;
use tauri::State;

// 获取指定书籍内全部书签定义
#[tauri::command(rename_all = "snake_case")]
pub fn bookmark_list(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<Vec<Bookmark>, AppError> {
    state.with_session(|session| bookmark_service::list_bookmarks(session, &book_id))
}

// 在指定书籍内创建书签定义
#[tauri::command(rename_all = "snake_case")]
pub fn bookmark_create(
    state: State<'_, AppState>,
    book_id: String,
    name: String,
    tags: Vec<String>,
    color: Option<String>,
    kind: Option<String>,
    description: Option<String>,
    start_at: Option<String>,
    end_at: Option<String>,
    deadline_at: Option<String>,
) -> Result<Bookmark, AppError> {
    state.with_session(|session| {
        bookmark_service::create_bookmark(
            session,
            &book_id,
            &name,
            tags,
            color,
            kind,
            description,
            start_at,
            end_at,
            deadline_at,
        )
    })
}

// 更新书签定义
#[tauri::command(rename_all = "snake_case")]
pub fn bookmark_update(
    state: State<'_, AppState>,
    id: String,
    name: Option<String>,
    tags: Option<Vec<String>>,
    color: Option<String>,
    kind: Option<String>,
    description: Option<String>,
    start_at: Option<String>,
    end_at: Option<String>,
    deadline_at: Option<String>,
) -> Result<Bookmark, AppError> {
    state.with_session(|session| {
        bookmark_service::update_bookmark(
            session,
            &id,
            BookmarkPatch {
                name,
                tags,
                color,
                kind,
                description,
                start_at,
                end_at,
                deadline_at,
            },
        )
    })
}

// 删除书签定义
#[tauri::command(rename_all = "snake_case")]
pub fn bookmark_delete(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    state.with_session(|session| bookmark_service::delete_bookmark(session, &id))
}

// 设置挂载到书签的文档列表
#[tauri::command(rename_all = "snake_case")]
pub fn bookmark_set_documents(
    state: State<'_, AppState>,
    id: String,
    document_ids: Vec<String>,
) -> Result<Bookmark, AppError> {
    state.with_session(|session| {
        bookmark_service::set_bookmark_documents(session, &id, document_ids)
    })
}
