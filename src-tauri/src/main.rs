// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // --api 参数表示无窗口纯应答模式（仅启动本地控制 HTTP 服务）
    if std::env::args().any(|arg| arg == "--api") {
        silver_document_lib::run_api_mode();
        return;
    }
    silver_document_lib::run()
}
