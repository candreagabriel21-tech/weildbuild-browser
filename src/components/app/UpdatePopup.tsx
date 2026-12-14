"use client";

// ═══════════════════════════════════════════════════════════════════
// WeildBuild - update wizard pop-up
// ═══════════════════════════════════════════════════════════════════
// The in-app card for EVERYTHING update related:
//   • "Update Available" prompt (green Install now / red Not Now -
//     Not Now only exists when the pop-up appeared while the app was
//     already open; at startup there is only Install now)
//   • the install wizard (Estimating size -> storage -> check ->
//     Updating: file -> Installing) with the blue single-line
//     progress bar (XP-inspired, solid line, no blocks)
//   • "Success!" / error cards
//   • the version warning (GitHub copy older than this app)
//
// While ANY of these is on screen the pop-up gate holds every other
// in-app pop-up and releases them when this card closes.
// The engine (wb-updater.ts) starts here too - this component lives
// in the root layout, so exactly one check loop exists per app.

import { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Download, RefreshCw, AlertTriangle, CheckCircle2, PartyPopper } from "lucide-react";
import {
  startWbUpdater,
  postponeUpdate,
  runUpdateInstall,
  WB_UPDATE_EVENTS,
  type WbUpdateAvailableDetail,
  type WbUpdateProgressDetail,
  type WbUpdateErrorDetail,
} from "@/lib/updater/wb-updater";
import { setUpdatePopupActive } from "@/lib/updater/popup-gate";
import { playSound } from "@/lib/sounds";

type WizardView =
  | { kind: "hidden" }
  | { kind: "prompt"; remote: string; local: string; origin: "startup" | "runtime" }
  | { kind: "installing"; action: string; ratio: number | null }
  | { kind: "success"; version: string; origin: "startup" | "runtime" }
  | { kind: "error"; code: string; reason: string; origin: "startup" | "runtime" }
  | { kind: "warning"; remote: string; local: string };

export function UpdatePopup() {
  const [view, setView] = useState<WizardView>({ kind: "hidden" });
  const viewRef = useRef<WizardView>(view);
  viewRef.current = view;
  const busyRef = useRef(false);
  // Where the current session started from: the prompt seen when the
  // app was already open (runtime) or when it was launched (startup).
  // Decides whether "Not Now" / "Restart later" exist.
  const originRef = useRef<"startup" | "runtime">("runtime");

  useEffect(() => {
    startWbUpdater();

    const onAvailable = (e: Event) => {
      const d = (e as CustomEvent<WbUpdateAvailableDetail>).detail;
      if (!d) return;
      // Dedupe: the engine re-emits when the player leaves a game/studio.
      const cur = viewRef.current;
      if (cur.kind === "prompt" && cur.remote === d.remote) return;
      if (cur.kind === "installing" || busyRef.current) return;
      originRef.current = d.origin;
      setView({ kind: "prompt", remote: d.remote, local: d.local, origin: d.origin });
      try { playSound("install_prompt", 0.5); } catch {}
    };
    const onProgress = (e: Event) => {
      const d = (e as CustomEvent<WbUpdateProgressDetail>).detail;
      if (!d) return;
      setView((v) =>
        v.kind === "installing"
          ? { kind: "installing", action: d.action, ratio: d.ratio ?? null }
          : v,
      );
    };
    const onError = (e: Event) => {
      const d = (e as CustomEvent<WbUpdateErrorDetail>).detail;
      if (!d) return;
      setView({ kind: "error", code: d.code, reason: d.reason, origin: originRef.current });
      try { playSound("install_error", 0.5); } catch {}
    };
    const onSuccess = (e: Event) => {
      const version = (e as CustomEvent<string>).detail;
      setView({ kind: "success", version, origin: originRef.current });
      try { playSound("install_success", 0.5); } catch {}
    };
    const onWarning = (e: Event) => {
      const d = (e as CustomEvent<{ remote: string; local: string }>).detail;
      if (!d) return;
      const cur = viewRef.current;
      if (cur.kind !== "hidden") return;
      setView({ kind: "warning", remote: d.remote, local: d.local });
    };

    window.addEventListener(WB_UPDATE_EVENTS.available, onAvailable);
    window.addEventListener(WB_UPDATE_EVENTS.progress, onProgress);
    window.addEventListener(WB_UPDATE_EVENTS.error, onError);
    window.addEventListener(WB_UPDATE_EVENTS.success, onSuccess);
    window.addEventListener(WB_UPDATE_EVENTS.warning, onWarning);
    return () => {
      window.removeEventListener(WB_UPDATE_EVENTS.available, onAvailable);
      window.removeEventListener(WB_UPDATE_EVENTS.progress, onProgress);
      window.removeEventListener(WB_UPDATE_EVENTS.error, onError);
      window.removeEventListener(WB_UPDATE_EVENTS.success, onSuccess);
      window.removeEventListener(WB_UPDATE_EVENTS.warning, onWarning);
    };
  }, []);

  // The gate: other pop-ups wait while any update card is on screen.
  useEffect(() => {
    setUpdatePopupActive(view.kind !== "hidden");
    if (view.kind !== "hidden") {
      emitPopupOpen();
    } else {
      emitPopupClosed();
    }
  }, [view]);

  const emitPopupOpen = useCallback(() => {
    window.dispatchEvent(new CustomEvent(WB_UPDATE_EVENTS.popupOpen));
  }, []);
  const emitPopupClosed = useCallback(() => {
    window.dispatchEvent(new CustomEvent(WB_UPDATE_EVENTS.popupClosed));
  }, []);

  const install = useCallback((remote: string, origin: "startup" | "runtime") => {
    originRef.current = origin;
    busyRef.current = true;
    setView({ kind: "installing", action: "Preparing...", ratio: null });
    void runUpdateInstall(remote, {
      progress: (d) => window.dispatchEvent(new CustomEvent(WB_UPDATE_EVENTS.progress, { detail: d })),
      error: (d) => {
        busyRef.current = false;
        window.dispatchEvent(new CustomEvent(WB_UPDATE_EVENTS.error, { detail: d }));
      },
      success: (v) => {
        busyRef.current = false;
        window.dispatchEvent(new CustomEvent(WB_UPDATE_EVENTS.success, { detail: v }));
      },
    }).catch(() => {});
  }, []);

  const close = useCallback(() => setView({ kind: "hidden" }), []);

  return (
    <AnimatePresence>
      {view.kind !== "hidden" && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          data-testid="wb-update-popup"
          role="alertdialog"
          aria-modal="true"
        >
          <motion.div
            initial={{ scale: 0.92, y: 16, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            transition={{ type: "spring", stiffness: 300, damping: 26 }}
            className="wb-card w-full max-w-md p-6 text-center"
          >
            {/* ── Update available ── */}
            {view.kind === "prompt" && (
              <>
                <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-[var(--wb-card-2)] border-[2.5px] border-[var(--wb-ink)] flex items-center justify-center shadow-[0_3px_0_var(--wb-ink)]">
                  <Download className="w-8 h-8 text-[#3aa757]" />
                </div>
                <h1 className="wb-title text-2xl mb-2">Update Available:</h1>
                <h2 className="text-xl font-bold mb-3" style={{ color: "var(--wb-text-secondary)" }}>
                  Version {view.remote}
                </h2>
                <p className="text-sm font-semibold mb-5" style={{ color: "var(--wb-text-secondary)" }}>
                  A new WeildBuild update is available to be installed! Click here to install it:
                </p>
                <div className="flex items-center gap-3">
                  <button
                    className="wb-btn wb-btn-green flex-1 h-11 inline-flex items-center justify-center gap-2"
                    onClick={() => install(view.remote, view.origin)}
                    data-testid="wb-update-install-btn"
                  >
                    <RefreshCw className="w-4 h-4" /> Install now
                  </button>
                  {view.origin === "runtime" && (
                    <button
                      className="wb-btn wb-btn-red flex-1 h-11 inline-flex items-center justify-center"
                      onClick={() => { postponeUpdate(view.remote); close(); }}
                      data-testid="wb-update-notnow-btn"
                    >
                      Not Now
                    </button>
                  )}
                </div>
              </>
            )}

            {/* ── Installing wizard ── */}
            {view.kind === "installing" && (
              <>
                <h1 className="wb-title text-2xl mb-4">Installing...</h1>
                <p
                  className="text-sm font-semibold mb-3 font-mono truncate"
                  style={{ color: "var(--wb-text-secondary)" }}
                  data-testid="wb-update-action"
                >
                  {view.action}
                </p>
                <div className="h-[10px] w-full rounded-full overflow-hidden mb-1" style={{ background: "var(--wb-card-2)", border: "1px solid var(--wb-ink)" }}>
                  <div
                    className="h-full rounded-full transition-[width] duration-300 ease-out"
                    style={{
                      width: view.ratio !== null ? `${Math.round(view.ratio * 100)}%` : "35%",
                      background: "linear-gradient(90deg, #1c75bc, #3b9de8)",
                      animation: view.ratio !== null ? undefined : "wb-update-indeterminate 1.4s ease-in-out infinite",
                    }}
                    data-testid="wb-update-bar"
                  />
                </div>
                <p className="text-[11px] mb-2" style={{ color: "var(--wb-text-muted)" }}>
                  {view.ratio !== null ? `${Math.round(view.ratio * 100)}%` : "\u00A0"}
                </p>
                <p className="text-xs font-semibold" style={{ color: "var(--wb-text-muted)" }}>
                  Don&apos;t close the app yet, please!
                </p>
              </>
            )}

            {/* ── Success ── */}
            {view.kind === "success" && (
              <>
                <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-[var(--wb-card-2)] border-[2.5px] border-[var(--wb-ink)] flex items-center justify-center shadow-[0_3px_0_var(--wb-ink)]">
                  <PartyPopper className="w-8 h-8 text-[#3aa757]" />
                </div>
                <h1 className="wb-title text-2xl mb-2">Success!</h1>
                <h2 className="text-lg font-bold mb-3" style={{ color: "var(--wb-text-secondary)" }}>
                  Update {view.version} complete.
                </h2>
                <p className="text-sm font-semibold mb-5" style={{ color: "var(--wb-text-secondary)" }}>
                  Now it&apos;s safe to restart or close the app.
                </p>
                <div className="flex items-center gap-3">
                  <button
                    className="wb-btn wb-btn-green flex-1 h-11 inline-flex items-center justify-center gap-2"
                    onClick={() => { window.location.reload(); }}
                    data-testid="wb-update-restart-btn"
                  >
                    <RefreshCw className="w-4 h-4" /> Restart
                  </button>
                  {view.origin === "runtime" && (
                    <button
                      className="wb-btn wb-btn-red flex-1 h-11 inline-flex items-center justify-center"
                      onClick={close}
                      data-testid="wb-update-restart-later-btn"
                    >
                      Restart later
                    </button>
                  )}
                </div>
              </>
            )}

            {/* ── Error ── */}
            {view.kind === "error" && (
              <>
                <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-[var(--wb-card-2)] border-[2.5px] border-[var(--wb-ink)] flex items-center justify-center shadow-[0_3px_0_var(--wb-ink)]">
                  <AlertTriangle className="w-8 h-8 text-[#ff5c5c]" />
                </div>
                <h1 className="wb-title text-2xl mb-2">Oh snap-</h1>
                <h2 className="text-base font-bold mb-3" style={{ color: "var(--wb-text-secondary)" }}>
                  The update was not installed. Error: {view.code}
                </h2>
                <p className="text-sm font-semibold mb-5" style={{ color: "var(--wb-text-secondary)" }} data-testid="wb-update-error-reason">
                  {view.reason}
                </p>
                <div className="flex items-center gap-3">
                  <button
                    className="wb-btn wb-btn-green flex-1 h-11 inline-flex items-center justify-center gap-2"
                    onClick={() => { window.location.reload(); }}
                    data-testid="wb-update-error-restart-btn"
                  >
                    <RefreshCw className="w-4 h-4" /> Restart
                  </button>
                  <button
                    className="wb-btn wb-btn-red flex-1 h-11 inline-flex items-center justify-center"
                    onClick={close}
                    data-testid="wb-update-error-cancel-btn"
                  >
                    Cancel
                  </button>
                </div>
              </>
            )}

            {/* ── Version warning (GitHub copy is older) ── */}
            {view.kind === "warning" && (
              <>
                <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-[var(--wb-card-2)] border-[2.5px] border-[var(--wb-ink)] flex items-center justify-center shadow-[0_3px_0_var(--wb-ink)]">
                  <CheckCircle2 className="w-8 h-8 text-[#f0ad4e]" />
                </div>
                <h1 className="wb-title text-2xl mb-2">Version Warning</h1>
                <p className="text-sm font-semibold mb-1" style={{ color: "var(--wb-text-secondary)" }}>
                  This app (version {view.local}) is NEWER than the version on the WeildBuild servers ({view.remote}).
                </p>
                <p className="text-xs mb-5" style={{ color: "var(--wb-text-muted)" }}>
                  No update will be installed. If this looks wrong, the app will keep checking on its normal schedule.
                </p>
                <button className="wb-btn wb-btn-green w-full h-11" onClick={close}>
                  Got it
                </button>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
