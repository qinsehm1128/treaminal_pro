mod terminal;

use tauri::{
    menu::MenuBuilder,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, WindowEvent,
};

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
        .setup(|app| {
            let app_handle = app.handle();
            setup_system_tray(&app_handle)?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                let _ = window.hide();
                api.prevent_close();
            }
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

fn setup_system_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = MenuBuilder::new(app)
        .text("show", "Show Window")
        .text("hide", "Hide Window")
        .separator()
        .text("quit", "Quit")
        .build()?;

    let mut tray_builder = TrayIconBuilder::new().menu(&menu);

    if let Some(image) = tray_icon_image(app) {
        tray_builder = tray_builder.icon(image);
    }

    let tooltip = app.package_info().name.clone();
    if !tooltip.is_empty() {
        tray_builder = tray_builder.tooltip(tooltip);
    }

    tray_builder = tray_builder
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => show_main_window(app),
            "hide" => hide_main_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button,
                button_state,
                ..
            } => {
                if button == MouseButton::Left && button_state == MouseButtonState::Up {
                    toggle_main_window(tray.app_handle());
                }
            }
            TrayIconEvent::DoubleClick { .. } => toggle_main_window(tray.app_handle()),
            _ => {}
        });

    tray_builder.build(app)?;
    Ok(())
}

fn tray_icon_image(app: &AppHandle) -> Option<tauri::image::Image<'static>> {
    app.default_window_icon()
        .map(|icon| icon.clone().to_owned())
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn hide_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        match window.is_visible() {
            Ok(true) => {
                let _ = window.hide();
            }
            Ok(false) => {
                let _ = window.show();
                let _ = window.set_focus();
            }
            Err(_) => {}
        }
    }
}
