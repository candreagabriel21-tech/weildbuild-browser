"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Server connection pop-up (v7.1 restyle)
// ═══════════════════════════════════════════════════════════
// Appears when the app cannot talk to the Main Server. Explains
// WHY in plain English (no internet, server asleep, server busy,
// server error), with a green Retry button and a red Continue
// button.
//
// v7.1 FIX: "Continue" now enters SILENT RETRY mode. The old
// popup re-appeared every 20 seconds on each failed auto-retry,
// which was unusable when the connection was actually down - you
// couldn't read anything in the lobby because the modal kept
// stealing focus. Now after Continue, auto-retry keeps running
// in the background; on success it silently clears and goes back
// to normal; on failure it stays quiet (no pop-up). Any new
// CONNECTION_FAILED_EVENT or `offline` event is also ignored
// while silent mode is active.

import { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  WifiOff,
  CloudOff,
  ServerCrash,
  Hourglass,
  Users,
  Zap,
  RefreshCw,
  AlertTriangle,
} from "lucide-react";
import { API_URL } from "@/lib/server-config";
import {
  type ConnectionIssue,
  OFFLINE_ISSUE,
  CONNECTION_FAILED_EVENT,
  checkMainServer,
} from "@/lib/connection";
import { dispatchForceHome } from "@/lib/moderation";
import { holdWhileUpdating } from "@/lib/updater/popup-gate";

const AUTO_RETRY_MS = 20000;

const ISSUE_ICONS: Record<ConnectionIssue["kind"], typeof WifiOff> = {
  offline: WifiOff,
  timeout: Hourglass,
  busy: Users,
  "rate-limited": Zap,
  "server-error": ServerCrash,
  unreachable: CloudOff,
};

const ISSUE_TAG_CLASS: Record<ConnectionIssue["kind"], string> = {
  offline: "wb-tag wb-tag-red",
  timeout: "wb-tag wb-tag-yellow",
  busy: "wb-tag wb-tag-yellow",
  "rate-limited": "wb-tag wb-tag-yellow",
  "server-error": "wb-tag wb-tag-red",
  unreachable: "wb-tag wb-tag-red",
};

export function ServerConnectionPopup() {
  const [issue, setIssue] = useState<ConnectionIssue | null>(null);
  const [checking, setChecking] = useState(false);
  // v7.1: when true, the popup stays closed and auto-retry runs
  // silently. Cleared the moment a check succeeds.
  const [silentMode, setSilentMode] = useState(false);
  const silentModeRef = useRef(false);
  useEffect(() => { silentModeRef.current = silentMode; }, [silentMode]);

  // Ping the server; close the pop-up if it answers.
  const runCheck = useCallback(async () => {
    setChecking(true);
    try {
      const result = await checkMainServer();
      if (result === null) {
        // Server answered - we're back online. Clear the issue and
        // exit silent mode regardless of which mode we were in.
        setIssue(null);
        setSilentMode(false);
      } else {
        // Check failed. In silent mode, keep the popup closed and
        // just remember the issue internally (so a future non-silent
        // trigger can show it). Not in silent mode? Show the popup.
        if (!silentModeRef.current) {
          // An update pop-up on screen? Hold the issue until it closes.
          if (holdWhileUpdating(() => setIssue(result))) return;
          setIssue(result);
        } else {
          // Silent mode: remember the latest issue but don't show.
          setIssue(null);
        }
      }
    } finally {
      setChecking(false);
    }
  }, []);

  // Any request in the app that failed to reach the server
  useEffect(() => {
    const onFailed = (e: Event) => {
      // v7.1: ignore failure events while in silent mode.
      if (silentModeRef.current) return;
      const detail = (e as CustomEvent<ConnectionIssue>).detail;
      if (!detail) return;
      // An update pop-up on screen? Hold until it closes.
      if (holdWhileUpdating(() => setIssue(detail))) return;
      setIssue(detail);
    };
    window.addEventListener(CONNECTION_FAILED_EVENT, onFailed);
    return () => window.removeEventListener(CONNECTION_FAILED_EVENT, onFailed);
  }, []);

  // The browser itself going offline / coming back online
  useEffect(() => {
    const onOffline = () => {
      // v7.1: ignore offline events while in silent mode.
      if (silentModeRef.current) return;
      if (holdWhileUpdating(() => setIssue(OFFLINE_ISSUE))) return;
      setIssue(OFFLINE_ISSUE);
    };
    const onOnline = () => runCheck();
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [runCheck]);

  // Auto-retry every 20 seconds. In silent mode this still runs
  // (so we reconnect the moment the server comes back), but the
  // popup stays closed on failure.
  useEffect(() => {
    const timer = setInterval(() => {
      // Always ping - the runCheck callback handles silent mode.
      void runCheck();
    }, AUTO_RETRY_MS);
    return () => clearInterval(timer);
  }, [runCheck]);

  // v1.4.7: the moment the pop-up appears, the player is kicked
  // out of any game and sent home - a game without a connection is
  // unplayable anyway, and the pop-up must never sit on top of a
  // running game. (page.tsx listens: real games go to the home
  // page, Test Play drops back into the studio so the work-in-
  // progress survives.) Silent mode skips this: the user already
  // chose to continue, so don't kick them out again.
  useEffect(() => {
    if (issue && !silentMode) dispatchForceHome();
  }, [issue, silentMode]);

  const handleRetry = useCallback(() => {
    // Manual retry: leave silent mode and check immediately. If the
    // check succeeds, the popup closes. If it fails, the popup
    // stays open (user-initiated, not silent).
    setSilentMode(false);
    void runCheck();
  }, [runCheck]);

  const handleContinue = useCallback(() => {
    // v7.1: enter silent mode. The popup closes immediately. Auto-
    // retry keeps running in the background; on success it clears
    // silent mode and we're back to normal. On failure, the popup
    // stays closed (no more "pops up again after a few seconds").
    setSilentMode(true);
    setIssue(null);
  }, []);

  const Icon = issue ? ISSUE_ICONS[issue.kind] : CloudOff;
  const tagClass = issue ? ISSUE_TAG_CLASS[issue.kind] : "wb-tag";

  return (
    <AnimatePresence>
      {issue && !silentMode && (
        <motion.div
          key="wb-connection-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-[#1a1a1a]/60 backdrop-blur-sm p-4"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="wb-connection-title"
        >
          <motion.div
            initial={{ scale: 0.92, y: 16, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            transition={{ type: "spring", stiffness: 300, damping: 26 }}
            className="wb-card w-full max-w-md p-6 text-center"
          >
            {/* Icon badge */}
            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-[var(--wb-card-2)] border-[2.5px] border-[var(--wb-ink)] flex items-center justify-center shadow-[0_3px_0_var(--wb-ink)]">
              <Icon className="w-8 h-8 text-[#ff5c5c]" />
            </div>

            {/* Header (always "No Internet Connection!" per spec) */}
            <h1
              id="wb-connection-title"
              className="wb-title text-2xl mb-2 flex items-center justify-center gap-2"
            >
              <AlertTriangle className="w-5 h-5 text-[#ff5c5c]" />
              No Internet Connection!
            </h1>

            {/* Reason: issue kind tag + title + message + hint */}
            <div className="mb-5 space-y-2">
              <span className={`${tagClass} inline-flex`}>
                {issue.title}
              </span>
              <p className="text-sm text-[var(--wb-text-secondary)] font-semibold leading-relaxed">
                {issue.message}
              </p>
              {issue.hint && (
                <p className="text-xs text-[var(--wb-text-muted)] leading-relaxed">
                  {issue.hint}
                </p>
              )}
            </div>

            {/* Action buttons: green Retry + red Continue */}
            <div className="flex items-center gap-3 mb-4">
              <button
                onClick={handleRetry}
                disabled={checking}
                className="wb-btn wb-btn-green flex-1 h-11 inline-flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 shrink-0 ${checking ? "animate-spin" : ""}`} />
                {checking ? "Checking..." : "Retry"}
              </button>
              <button
                onClick={handleContinue}
                className="wb-btn wb-btn-red flex-1 h-11 inline-flex items-center justify-center"
              >
                Continue
              </button>
            </div>

            <p className="text-[11px] text-[var(--wb-text-muted)] leading-relaxed">
              Retrying automatically every 20 seconds. Press{" "}
              <span className="font-bold">Continue</span> to keep using
              WeildBuild while we reconnect silently.
            </p>
            <p className="text-[11px] text-[var(--wb-text-muted)] mt-1">
              Server:{" "}
              <span className="font-mono">{API_URL}</span>
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
