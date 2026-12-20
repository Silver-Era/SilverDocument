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

// 从 base64 图片数据导入附件（裁剪后的书封等）
#[tauri::command(rename_all = "snake_case")]
pub fn asset_import_data(
    state: State<'_, AppState>,
    data_base64: String,
    original_name: String,
    mime: Option<String>,
    ext: Option<String>,
) -> Result<AssetMeta, AppError> {
    let resolved_mime = mime.unwrap_or_else(|| "application/octet-stream".to_string());
    let resolved_ext = ext.unwrap_or_default();
    state.with_session(|session| {
        asset_service::import_asset_data(
            session,
            &data_base64,
            &original_name,
            &resolved_mime,
            &resolved_ext,
        )
    })
}

// 读取本地图片为 data URL 供裁剪预览
#[tauri::command(rename_all = "snake_case")]
pub fn asset_local_data_url(path: String) -> Result<String, AppError> {
    asset_service::local_image_data_url(&path)
}
