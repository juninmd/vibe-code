# Desktop app (Tauri 2)

A thin desktop shell around the same workspace the PWA serves. It is a client:
the server keeps running wherever it already runs, and the window loads that
origin. No second backend, no duplicated state.

```text
Tauri webview (WebView2/WKWebView/WebKitGTK)
        │  loads https://<server>
        ▼
vibe-code server  ──  same API, WS, push and sessions as the PWA
```

## Run

```bash
bun run desktop:dev      # cargo run (debug, opens the configured server)
bun run desktop:build    # cargo build --release
```

Bundle installers (MSI/NSIS on Windows, .deb/AppImage on Linux, .dmg on macOS)
need the Tauri CLI once:

```bash
cargo install tauri-cli --version "^2"
cd desktop && cargo tauri build
```

## Point it at a server

Resolution order:

1. `VIBE_DESKTOP_URL` environment variable.
2. `desktop.json` in the app config directory:
   - Windows: `%APPDATA%\org.vibecode.desktop\desktop.json`
   - macOS: `~/Library/Application Support/org.vibecode.desktop/desktop.json`
   - Linux: `~/.config/org.vibecode.desktop/desktop.json`
   ```json
   { "server_url": "https://vibe.example.com" }
   ```
3. The default deployment baked into `desktop/src/main.rs`.

Without a usable URL the window opens a bundled help page instead of a blank
screen. Only `http://` and `https://` are accepted.

Sign-in is the same as the browser: GitHub/Google OAuth (cookie based, works in
the webview) or the access key. Notifications are the platform's own: the
webview cannot show web push, so the PWA remains the way to get alerts on a
phone; on a desktop the window is usually open anyway.

## Icons

`bun run desktop:icons` regenerates `desktop/icons/icon.ico` from the PWA 512px
PNG. The other sizes are copies of the same icon set the PWA uses.

## Why Tauri

The bundle is a few megabytes plus the OS webview, not a second Chromium. The
app needs no shell access, no filesystem plugin and no local server, so the
capability set is `core:default` and nothing else.
