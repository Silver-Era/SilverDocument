use crate::domain::model::AssetMeta;
use crate::infra::error::AppError;
use crate::services::asset_service;
use crate::services::library_service::AppState;
use tauri::State;

// 批量导入本地附件（拷贝入库并按内容哈希去重）
#[tauri::command(rename_all = "snake_case")]
pub fn asset_import(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<AssetMeta>, AppError> {
    state.with_session(|session| asset_service::import_assets(session, paths))
}

// 获取附件元数据
#[tauri::command(rename_all = "snake_case")]
pub fn asset_info(state: State<'_, AppState>, hash: String) -> Result<AssetMeta, AppError> {
    state.with_session(|session| asset_service::asset_info(session, &hash))
}

// 获取附件二进制文件本地路径
#[tauri::command(rename_all = "snake_case")]
pub fn asset_path(state: State<'_, AppState>, hash: String) -> Result<String, AppError> {
    state.with_session(|session| asset_service::asset_blob_path(session, &hash))
}
