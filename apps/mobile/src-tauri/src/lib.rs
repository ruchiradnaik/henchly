// Henchly on the phone. The bot loop runs in the web view (src/agent.ts); Rust only provides
// HTTP without CORS (model APIs, web pages), opening phone screens (call, text, mail, links) and the local store.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .run(tauri::generate_context!())
        .expect("error while running Henchly");
}
