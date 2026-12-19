mod commands;
pub mod domain;
pub mod infra;
pub mod storage;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![commands::system::system_ping])
        .run(tauri::generate_context!())
        .expect("启动白银纪事失败");
}
