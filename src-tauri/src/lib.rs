mod terminal;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .manage(terminal::SessionManager::default())
        .invoke_handler(tauri::generate_handler![
            terminal::list_shells,
            terminal::create_session,
            terminal::write_session,
            terminal::resize_session,
            terminal::close_session
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
