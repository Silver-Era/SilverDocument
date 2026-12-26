use crate::domain::model::ShortcutWord;
use crate::infra::error::AppError;
use crate::services::library_service::AppState;
use crate::services::shortcut_service;
use tauri::State;

// 获取全部快捷词
#[tauri::command(rename_all = "snake_case")]
pub fn shortcut_word_list(state: State<'_, AppState>) -> Result<Vec<ShortcutWord>, AppError> {
    shortcut_service::list_shortcut_words(state.inner())
}

// 创建快捷词
#[tauri::command(rename_all = "snake_case")]
pub fn shortcut_word_create(
    state: State<'_, AppState>,
    trigger: String,
    content: String,
    description: Option<String>,
    kind: Option<String>,
    tool_action: Option<String>,
) -> Result<ShortcutWord, AppError> {
    shortcut_service::create_shortcut_word(
        state.inner(),
        &trigger,
        &content,
        description.as_deref(),
        kind.as_deref(),
        tool_action.as_deref(),
    )
}

// 更新快捷词
#[tauri::command(rename_all = "snake_case")]
pub fn shortcut_word_update(
    state: State<'_, AppState>,
    id: String,
    trigger: Option<String>,
    content: Option<String>,
    description: Option<String>,
    kind: Option<String>,
    tool_action: Option<String>,
) -> Result<ShortcutWord, AppError> {
    shortcut_service::update_shortcut_word(
        state.inner(),
        &id,
        trigger.as_deref(),
        content.as_deref(),
        description.as_deref(),
        kind.as_deref(),
        tool_action.as_deref(),
    )
}

// 删除快捷词
#[tauri::command(rename_all = "snake_case")]
pub fn shortcut_word_delete(state: State<'_, AppState>, id: String) -> Result<(), AppError> {
    shortcut_service::delete_shortcut_word(state.inner(), &id)
}
