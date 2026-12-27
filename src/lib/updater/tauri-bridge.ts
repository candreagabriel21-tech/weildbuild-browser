"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Tauri updater bridge
// ═══════════════════════════════════════════════════════════
// When the app is running inside the Tauri desktop shell, this
// module plugs the Rust-side `updater_*` commands (see
// src-tauri/src/lib.rs) into the installer's `setTauriUpdater`
// hook. The web build never imports this - it's lazy-loaded
// from the updater store only when `window.__TAURI__` is
// present, so the SSR / web bundle stays clean.
//
// The bridge subscribes to the Rust `wb:install-progress` event
// and forwards each payload to the installer's ProgressCb, so
// the UI shows what the real updater is doing (downloading bytes,
// installing) instead of the mock's synthetic steps.

import { setTauriUpdater, type UpdateManifest, type ProgressCb } from "./installer";

let plugged = false;

/**
 * Detect the Tauri shell and wire the real updater in. Safe to call
 * multiple times - only the first call has an effect.
 */
export async function plugTauriUpdater(): Promise<void> {
  if (plugged) return;
  if (typeof window === "undefined") return;
  const w = window as any;
  // The Tauri v2 global is `window.__TAURI__` (withGlobalTauri: true in
  // tauri.conf.json). The `invoke` and `event.listen` functions live on it.
  if (!w.__TAURI__) return;

  try {
    const invoke = w.__TAURI__.core?.invoke ?? w.__TAURI__.invoke;
    const listen = w.__TAURI__.event?.listen ?? w.__TAURI__.listen;

    if (typeof invoke !== "function") return;

    let progressCb: ProgressCb | null = null;
    if (typeof listen === "function") {
      // Forward Rust progress events to whoever called runInstall.
      void listen("wb:install-progress", (e: any) => {
        if (progressCb && e?.payload) {
          progressCb({
            phase: e.payload.phase,
            label: e.payload.label,
            progress: e.payload.progress,
            step: e.payload.step,
          });
        }
      });
    }

    setTauriUpdater({
      downloadAndInstall: async (_manifest: UpdateManifest, onProgress: ProgressCb) => {
        // The Rust side reads endpoints from tauri.conf.json; the
        // manifest we receive here is the JS-side one (used only for
        // the mock flow). We forward progress events to onProgress.
        progressCb = onProgress;
        try {
          await invoke("updater_install");
        } finally {
          progressCb = null;
        }
      },
      restart: async () => {
        await invoke("updater_restart");
      },
    });
    plugged = true;
  } catch {
    // Tauri not available - silently fall back to the mock installer.
  }
}
