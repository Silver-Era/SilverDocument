pub mod api;
mod commands;
pub mod domain;
pub mod infra;
pub mod services;
pub mod storage;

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
                crate::services::asset_service::asset_bytes(session, hash)
            });
            match loaded {
                Ok((mime, bytes)) => Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, mime)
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
            let state = AppState::new(config_dir.join("recent_libraries.json"));
            app.manage(state.clone());
            // GUI 模式下自动启动本地控制协议服务（仅 127.0.0.1 + Token，失败不阻塞界面）
            if let Err(err) = api::server::start_api_server(state, config_dir) {
                eprintln!("启动本地控制 API 失败：{err}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::system::system_ping,
            commands::library::library_create,
            commands::library::library_open,
            commands::library::library_current,
            commands::library::library_close,
            commands::library::library_recent,
            commands::library::library_recent_remove,
            commands::library::library_default_get,
            commands::library::library_default_set,
            commands::library::library_default_clear,
            commands::library::library_default_open,
            commands::shelf::shelf_list,
            commands::shelf::shelf_create,
            commands::shelf::shelf_update,
            commands::shelf::shelf_move,
            commands::shelf::shelf_delete,
            commands::book::book_list,
            commands::book::book_create,
            commands::book::book_update,
            commands::book::book_cover_set,
            commands::book::book_move,
            commands::book::book_shelve,
            commands::book::book_delete,
            commands::bookmark::bookmark_list,
            commands::bookmark::bookmark_create,
            commands::bookmark::bookmark_update,
            commands::bookmark::bookmark_delete,
            commands::bookmark::bookmark_set_documents,
            commands::directory::directory_list,
            commands::directory::directory_create,
            commands::directory::directory_update,
            commands::directory::directory_move,
            commands::directory::directory_delete,
            commands::document::document_create,
            commands::document::document_list,
            commands::document::document_load,
            commands::document::document_save,
            commands::document::document_move,
            commands::document::document_delete,
            commands::file_chain::file_chain_get,
            commands::file_chain::file_chain_add_document,
            commands::file_chain::file_chain_add_attachment,
            commands::file_chain::file_chain_remove_item,
            commands::file_chain::file_chain_move_item,
            commands::file_chain::file_chain_candidates,
            commands::file_chain::file_chain_scan,
            commands::file_chain::book_asset_list,
            commands::shortcut::shortcut_word_list,
            commands::shortcut::shortcut_word_create,
            commands::shortcut::shortcut_word_update,
            commands::shortcut::shortcut_word_delete,
            commands::keybinding::keybinding_list,
            commands::keybinding::keybinding_update,
            commands::keybinding::keybinding_reset,
            commands::stats::stats_document,
            commands::stats::stats_book,
            commands::stats::stats_library,
            commands::stats::stats_shelf,
            commands::note::note_list,
            commands::note::note_create,
            commands::note::note_load,
            commands::note::note_save,
            commands::note::note_delete,
            commands::note::note_transfer_to_book,
            commands::asset::asset_import,
            commands::asset::asset_import_data,
            commands::asset::asset_local_data_url,
            commands::asset::asset_info,
            commands::asset::asset_path,
            commands::search::search_query,
        ])
        .run(tauri::generate_context!())
        .expect("启动白银纪事失败");
}

// 无窗口纯应答模式：仅启动本地 HTTP 控制服务
pub fn run_api_mode() {
    let config_dir = api::server::default_config_dir();
    let state = AppState::new(config_dir.join("recent_libraries.json"));
    match api::server::start_api_server(state, config_dir) {
        Ok(info) => {
            println!("SilverDocument API listening on http://127.0.0.1:{}", info.port);
            println!("Token file: {}", info.token_file.display());
            loop {
                std::thread::park();
            }
        }
        Err(err) => {
            eprintln!("启动本地控制 API 失败：{err}");
            std::process::exit(1);
        }
    }
}
