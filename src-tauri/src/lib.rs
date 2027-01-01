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
            use crate::services::asset_service::{self, ByteRange};
            // 解析请求路径中的附件哈希
            let path = request.uri().path().trim_start_matches('/');
            let hash = path.split('/').next().unwrap_or_default();
            // 读取客户端 Range 请求头，供视频/音频拖动跳转使用
            let range_header = request
                .headers()
                .get(header::RANGE)
                .and_then(|value| value.to_str().ok());
            let state = ctx.app_handle().state::<AppState>();
            let loaded = state.with_session(|session| asset_service::asset_media_info(session, hash));
            let error_response = |status: StatusCode| {
                Response::builder()
                    .status(status)
                    .body(Vec::new())
                    .unwrap_or_else(|_| {
                        Response::builder()
                            .status(StatusCode::INTERNAL_SERVER_ERROR)
                            .body(Vec::new())
                            .expect("构造错误响应失败")
                    })
            };
            match loaded {
                Ok((mime, file_path, total_len)) => {
                    let base = Response::builder()
                        .header(header::CONTENT_TYPE, mime)
                        .header(header::ACCEPT_RANGES, "bytes")
                        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                        .header(
                            header::ACCESS_CONTROL_EXPOSE_HEADERS,
                            "Content-Range, Content-Length, Accept-Ranges",
                        );
                    match asset_service::resolve_byte_range(range_header, total_len) {
                        ByteRange::Unsatisfiable => base
                            .status(StatusCode::RANGE_NOT_SATISFIABLE)
                            .header(header::CONTENT_RANGE, format!("bytes */{total_len}"))
                            .body(Vec::new())
                            .unwrap_or_else(|_| error_response(StatusCode::INTERNAL_SERVER_ERROR)),
                        ByteRange::Full => {
                            // 空文件直接返回空响应体
                            if total_len == 0 {
                                return base
                                    .status(StatusCode::OK)
                                    .header(header::CONTENT_LENGTH, "0")
                                    .body(Vec::new())
                                    .unwrap_or_else(|_| {
                                        error_response(StatusCode::INTERNAL_SERVER_ERROR)
                                    });
                            }
                            match asset_service::read_asset_slice(&file_path, 0, total_len - 1) {
                                Ok(bytes) => base
                                    .status(StatusCode::OK)
                                    .header(header::CONTENT_LENGTH, total_len.to_string())
                                    .body(bytes)
                                    .unwrap_or_else(|_| {
                                        error_response(StatusCode::INTERNAL_SERVER_ERROR)
                                    }),
                                Err(_) => error_response(StatusCode::INTERNAL_SERVER_ERROR),
                            }
                        }
                        ByteRange::Partial { start, end } => {
                            match asset_service::read_asset_slice(&file_path, start, end) {
                                Ok(bytes) => base
                                    .status(StatusCode::PARTIAL_CONTENT)
                                    .header(
                                        header::CONTENT_RANGE,
                                        format!("bytes {start}-{end}/{total_len}"),
                                    )
                                    .header(header::CONTENT_LENGTH, (end - start + 1).to_string())
                                    .body(bytes)
                                    .unwrap_or_else(|_| {
                                        error_response(StatusCode::INTERNAL_SERVER_ERROR)
                                    }),
                                Err(_) => error_response(StatusCode::INTERNAL_SERVER_ERROR),
                            }
                        }
                    }
                }
                Err(_) => error_response(StatusCode::NOT_FOUND),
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
            commands::asset::asset_rename,
            commands::asset::asset_gc_run,
            commands::asset::asset_trash_list,
            commands::asset::asset_trash_restore,
            commands::asset::asset_trash_clear,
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
