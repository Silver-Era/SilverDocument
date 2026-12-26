use crate::domain::model::Keybinding;
use crate::infra::error::AppError;
use crate::services::keybinding_service;
use crate::services::library_service::AppState;
use tauri::State;

// 获取全部编辑器快捷键配置
#[tauri::command(rename_all = "snake_case")]
pub fn keybinding_list(state: State<'_, AppState>) -> Result<Vec<Keybinding>, AppError> {
    keybinding_service::list_keybindings(state.inner())
}

// 更新编辑器快捷键配置
#[tauri::command(rename_all = "snake_case")]
pub fn keybinding_update(
    state: State<'_, AppState>,
    entries: Vec<Keybinding>,
) -> Result<Vec<Keybinding>, AppError> {
    keybinding_service::update_keybindings(state.inner(), entries)
}

// 恢复默认快捷键配置（actions 为空时全部恢复，否则仅恢复指定动作）
#[tauri::command(rename_all = "snake_case")]
pub fn keybinding_reset(
    state: State<'_, AppState>,
    actions: Option<Vec<String>>,
) -> Result<Vec<Keybinding>, AppError> {
    match actions {
        Some(list) if !list.is_empty() => {
            keybinding_service::reset_keybindings_for_actions(state.inner(), list)
        }
        _ => keybinding_service::reset_keybindings(state.inner()),
    }
}
