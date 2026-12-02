use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

/// Where the desktop window points when nothing else is configured. Self-hosted
/// operators change it with `VIBE_DESKTOP_URL` or `desktop.json` in the app
/// config directory.
const DEFAULT_SERVER_URL: &str = "https://vibe.antonio-code.duckdns.org";

fn configured_url(app: &tauri::AppHandle) -> Option<String> {
    if let Ok(value) = std::env::var("VIBE_DESKTOP_URL") {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    let path = app.path().app_config_dir().ok()?.join("desktop.json");
    let raw = std::fs::read_to_string(path).ok()?;
    let parsed: serde_json::Value = serde_json::from_str(&raw).ok()?;
    parsed
        .get("server_url")
        .and_then(|value| value.as_str())
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn url_or_setup(raw: Option<String>) -> WebviewUrl {
    let Some(candidate) = raw else {
        return WebviewUrl::App("index.html".into());
    };
    match tauri::Url::parse(&candidate) {
        Ok(url) if url.scheme() == "https" || url.scheme() == "http" => WebviewUrl::External(url),
        _ => WebviewUrl::App("index.html".into()),
    }
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let target = url_or_setup(
                configured_url(app.handle()).or_else(|| Some(DEFAULT_SERVER_URL.to_string())),
            );
            let window = WebviewWindowBuilder::new(app, "main", target)
                .title("Vibe Code")
                .inner_size(1280.0, 860.0)
                .min_inner_size(720.0, 520.0)
                .build()?;
            window.set_focus().ok();
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Vibe Code");
}
