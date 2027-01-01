use crate::domain::model::AssetMeta;
use crate::infra::error::AppError;
use crate::services::asset_service::{self, GcReport, TrashAssetEntry};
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

// 全局重命名附件（同步更新全部文档、位图布局、小记与文件链引用）
#[tauri::command(rename_all = "snake_case")]
pub fn asset_rename(
    state: State<'_, AppState>,
    hash: String,
    new_name: String,
) -> Result<AssetMeta, AppError> {
    state.with_session(|session| asset_service::rename_asset(session, &hash, &new_name))
}

// 手动执行附件垃圾回收（未引用附件移入隔离区）
#[tauri::command(rename_all = "snake_case")]
pub fn asset_gc_run(state: State<'_, AppState>) -> Result<GcReport, AppError> {
    state.with_session(asset_service::gc_collect_unreferenced_assets)
}

// 列出隔离区中的附件
#[tauri::command(rename_all = "snake_case")]
pub fn asset_trash_list(state: State<'_, AppState>) -> Result<Vec<TrashAssetEntry>, AppError> {
    state.with_session(|session| asset_service::list_trashed_assets(session))
}

// 从隔离区恢复指定附件
#[tauri::command(rename_all = "snake_case")]
pub fn asset_trash_restore(
    state: State<'_, AppState>,
    batch_id: String,
    hash: String,
) -> Result<AssetMeta, AppError> {
    state.with_session(|session| {
        asset_service::restore_trashed_asset(session, &batch_id, &hash)
    })
}

// 清空隔离区
#[tauri::command(rename_all = "snake_case")]
pub fn asset_trash_clear(state: State<'_, AppState>) -> Result<usize, AppError> {
    state.with_session(|session| asset_service::clear_trash(session))
}
