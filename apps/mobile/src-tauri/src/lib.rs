// Henchly on the phone. The bot loop runs in the web view (src/agent.ts); Rust only provides
// HTTP without CORS (model APIs, web pages), opening phone screens (call, text, mail, links) and the local store.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .setup(|app| {
            // iOS shrinks the web view by the safe areas, leaving a bare strip at the bottom; the CSS already pads for them.
            #[cfg(target_os = "ios")]
            {
                use tauri::Manager;
                if let Some(w) = app.get_webview_window("main") {
                    w.with_webview(|wv| unsafe {
                        let view = wv.inner() as *mut objc2::runtime::AnyObject;
                        let scroll: *mut objc2::runtime::AnyObject = objc2::msg_send![view, scrollView];
                        let _: () = objc2::msg_send![scroll, setContentInsetAdjustmentBehavior: 2isize]; // UIScrollViewContentInsetAdjustmentNever
                    })?;
                }
            }
            #[cfg(not(target_os = "ios"))]
            let _ = app;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Henchly");
}
