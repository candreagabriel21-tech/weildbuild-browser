use std::time::Duration;
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

// ═══════════════════════════════════════════════════════════════════
// WeildBuild desktop entry - window orchestration
//
// Startup flow:
//   1. A frameless 900x600 "splashscreen" window appears immediately.
//      It shows the text logo, a randomly-picked splash text and the
//      cube building animation (all self-contained HTML/CSS/JS).
//   2. The main 1280x800 window is created hidden and starts loading
//      the Next.js app in the background.
//   3. When the main window finishes loading, Rust emits `splash:close`
//      to the splashscreen. The splash finishes its minimum animation
//      time, fades out, and closes itself.
//   4. When the splashscreen is destroyed, the main window is revealed.
//
// Safety nets (so the user can never get stuck on the splash):
//   - If the splash doesn't close itself within 6s of `splash:close`,
//     Rust force-closes it.
//   - A 30s watchdog force-closes the splash even if the main window
//     never finished loading (e.g. dev server not reachable).
// ═══════════════════════════════════════════════════════════════════

/// Label of the splashscreen window.
const SPLASH_LABEL: &str = "splashscreen";
/// Label of the main app window.
const MAIN_LABEL: &str = "main";

/// Grace period after `splash:close` before force-closing the splash (ms).
const SPLASH_SELF_CLOSE_GRACE_MS: u64 = 6000;
/// Absolute watchdog: force-close the splash after this long (ms).
const SPLASH_WATCHDOG_MS: u64 = 30000;

// ═══════════════════════════════════════════════════════════════════
// v1.12: Tauri updater commands (called by src/lib/updater/installer.ts)
// ═══════════════════════════════════════════════════════════════════
// The JS-side installer plugs a real backend in via `setTauriUpdater`
// when running inside Tauri. These commands wrap the official
// tauri-plugin-updater: `updater_check` queries the endpoints configured
// in tauri.conf.json; `updater_install` downloads + verifies + installs;
// `updater_restart` relaunches the new binary.
//
// Until signing keys are configured (see UPDATER.md) the desktop build
// falls back to the mock installer so the whole UI flow is testable.

use tauri_plugin_updater::UpdaterExt;

/// Ask the configured endpoints whether a new version is available.
/// Returns the version string the endpoints advertise (or empty if
/// none). Errors are returned as a string so the JS side can show
/// the same UpdaterError UI it shows for the web fallback.
#[tauri::command]
async fn updater_check(app: tauri::AppHandle) -> Result<String, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    match updater.check().await {
        Ok(Some(update)) => Ok(update.version),
        Ok(None) => Ok(String::new()),
        Err(e) => Err(e.to_string()),
    }
}

/// Download + verify + install the update. Emits a `wb:install-progress`
/// event to every webview with `{ phase, label, progress, step }` so the
/// JS-side progress card mirrors what the updater is actually doing.
#[tauri::command]
async fn updater_install(app: tauri::AppHandle) -> Result<(), String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let update = updater
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no update available".to_string())?;

    let app_for_chunks = app.clone();
    let mut last_pct: f64 = 0.0;
    let mut downloaded: u64 = 0;
    let version_for_label = update.version.clone();
    // tauri-plugin-updater v2: on_chunk(chunk_size: usize, total: Option<u64>)
    let on_chunk = move |chunk_size: usize, total: Option<u64>| {
        downloaded = downloaded.saturating_add(chunk_size as u64);
        let pct = match total {
            Some(t) if t > 0 => (downloaded as f64 / t as f64).min(1.0),
            _ => 0.0, // total unknown — don't pretend to know the progress
        };
        // throttle: only emit when we moved by >= 1%
        if (pct - last_pct).abs() >= 0.01 || pct >= 1.0 {
            last_pct = pct;
            let _ = app_for_chunks.emit(
                "wb:install-progress",
                serde_json::json!({
                    "phase": "fetch",
                    "label": format!("Updating: {}", version_for_label),
                    "progress": pct,
                    "step": "fetch",
                }),
            );
        }
    };

    let app_for_finish = app.clone();
    let on_finish = move || {
        let _ = app_for_finish.emit(
            "wb:install-progress",
            serde_json::json!({
                "phase": "install",
                "label": "Installing…",
                "progress": 0.99,
                "step": "install",
            }),
        );
    };

    update
        .download_and_install(on_chunk, on_finish)
        .await
        .map_err(|e| e.to_string())?;

    let _ = app.emit(
        "wb:install-progress",
        serde_json::json!({
            "phase": "install",
            "label": "Install complete.",
            "progress": 1.0,
            "step": "install",
        }),
    );
    Ok(())
}

/// Relaunch the app so the freshly-installed binary takes over.
#[tauri::command]
async fn updater_restart(app: tauri::AppHandle) -> Result<(), String> {
    tauri_plugin_process::process_restart(&app)
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            updater_check,
            updater_install,
            updater_restart
        ])
        .setup(|app| {
            // ── 1. Splashscreen: frameless, centered, visible immediately ──
            WebviewWindowBuilder::new(
                app,
                SPLASH_LABEL,
                WebviewUrl::App("splashscreen.html".into()),
            )
            .title("WeildBuild")
            .inner_size(900.0, 600.0)
            .resizable(false)
            .decorations(false)
            .center()
            .build()?;

            // ── 2. Main window: hidden until the splashscreen is gone ──
            // 1.0: the app always opens as a normal WINDOWED window
            // (1280x800, resizable, never maximized/fullscreen - the user
            // explicitly asked for windowed, including when a game loads).
            let app_handle = app.handle().clone();
            WebviewWindowBuilder::new(app, MAIN_LABEL, WebviewUrl::App("/".into()))
                .title("WeildBuild")
                .inner_size(1280.0, 800.0)
                .min_inner_size(1024.0, 640.0)
                .maximized(false)
                .fullscreen(false)
                .visible(false)
                .on_page_load(move |_webview, payload| {
                    if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                        let app_handle = app_handle.clone();
                        std::thread::spawn(move || {
                            // Tell the splash it can wrap up (it still finishes
                            // its own minimum animation time first).
                            let _ = app_handle.emit_to(
                                tauri::EventTarget::labeled(SPLASH_LABEL),
                                "splash:close",
                                (),
                            );
                            // Safety net: force-close if the splash didn't react.
                            std::thread::sleep(Duration::from_millis(SPLASH_SELF_CLOSE_GRACE_MS));
                            if let Some(splash) = app_handle.get_webview_window(SPLASH_LABEL) {
                                let _ = splash.close();
                            }
                        });
                    }
                })
                .build()?;

            // ── 3. Global watchdog: never leave the user stuck on the splash ──
            let watchdog = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(SPLASH_WATCHDOG_MS));
                if let Some(splash) = watchdog.get_webview_window(SPLASH_LABEL) {
                    let _ = splash.close();
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            // ── 4. When the splashscreen is gone, reveal the main window ──
            if window.label() == SPLASH_LABEL {
                if matches!(event, WindowEvent::Destroyed) {
                    if let Some(main) = window.app_handle().get_webview_window(MAIN_LABEL) {
                        let _ = main.show();
                        let _ = main.set_focus();
                    }
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running WeildBuild");
}
