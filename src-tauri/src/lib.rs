mod commands;
pub mod domain;
pub mod infra;
pub mod services;
pub mod storage;

use crate::infra::error::AppError;
use services::library_service::AppState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .register_uri_scheme_protocol("silverasset", |ctx, request| {
            use tauri::http::{header, Response, StatusCode};
            // 解析请求路径中的附件哈希
            let path = request.uri().path().trim_start_matches('/');
            let hash = path.split('/').next().unwrap_or_default();
            let state = ctx.app_handle().state::<AppState>();
            let loaded = state.with_session(|session| {
                let meta = session.store.load_asset_meta(hash)?;
                let blob_path = session.store.paths().asset_blob_file(hash, &meta.ext)?;
                let bytes = std::fs::read(&blob_path).map_err(|err| AppError::io(&blob_path, err))?;
                Ok((meta, bytes))
            });
            match loaded {
                Ok((meta, bytes)) => Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, meta.mime)
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .body(bytes)
                    .unwrap_or_else(|_| {
                        Response::builder()
                            .status(StatusCode::INTERNAL_SERVER_ERROR)
                            .body(Vec::new())
                            .expect("构造错误响应失败")
                    }),
                Err(_) => Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .body(Vec::new())
                    .expect("构造未找到响应失败"),
            }
        })
        .setup(|app| {
            // 最近文档库记录保存在应用配置目录
            let config_dir = app.path().app_config_dir()?;
            app.manage(AppState::new(config_dir.join("recent_libraries.json")));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::system::system_ping,
            commands::library::library_create,
            commands::library::library_open,
            commands::library::library_current,
            commands::library::library_close,
            commands::library::library_recent,
            commands::book::book_tree,
            commands::book::book_create,
            commands::book::book_update,
            commands::book::book_move,
            commands::book::book_delete,
            commands::document::document_create,
            commands::document::document_list,
            commands::document::document_load,
            commands::document::document_save,
            commands::document::document_delete,
            commands::note::note_list,
            commands::note::note_create,
            commands::note::note_load,
            commands::note::note_save,
            commands::note::note_delete,
            commands::asset::asset_import,
            commands::asset::asset_info,
            commands::asset::asset_path,
        ])
        .run(tauri::generate_context!())
        .expect("启动白银纪事失败");
}
