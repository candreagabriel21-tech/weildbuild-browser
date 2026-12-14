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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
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
