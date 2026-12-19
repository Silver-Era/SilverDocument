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
