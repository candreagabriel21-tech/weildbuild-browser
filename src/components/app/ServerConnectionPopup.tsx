"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Server connection pop-up
// ═══════════════════════════════════════════════════════════
// Appears when the app cannot talk to the Main Server, and
// explains WHY in plain English (no internet, server asleep,
// server busy, server error). It retries automatically every
// 20 seconds and closes itself the moment the server answers.

import { useCallback, useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  WifiOff,
  CloudOff,
  ServerCrash,
  Hourglass,
  Users,
  Zap,
  RefreshCw,
} from "lucide-react";
import { API_URL } from "@/lib/server-config";
import {
  type ConnectionIssue,
  OFFLINE_ISSUE,
  CONNECTION_FAILED_EVENT,
  checkMainServer,
} from "@/lib/connection";
import { dispatchForceHome } from "@/lib/moderation";

const AUTO_RETRY_MS = 20000;

const ISSUE_ICONS: Record<ConnectionIssue["kind"], typeof WifiOff> = {
  offline: WifiOff,
  timeout: Hourglass,
  busy: Users,
  "rate-limited": Zap,
  "server-error": ServerCrash,
  unreachable: CloudOff,
};

const ISSUE_COLORS: Record<ConnectionIssue["kind"], string> = {
  offline: "bg-red-500/15 text-red-400",
  timeout: "bg-amber-500/15 text-amber-400",
  busy: "bg-amber-500/15 text-amber-400",
  "rate-limited": "bg-amber-500/15 text-amber-400",
  "server-error": "bg-red-500/15 text-red-400",
  unreachable: "bg-red-500/15 text-red-400",
};

export function ServerConnectionPopup() {
  const [issue, setIssue] = useState<ConnectionIssue | null>(null);
  const [checking, setChecking] = useState(false);

  // Ping the server; close the pop-up if it answers.
  const runCheck = useCallback(async () => {
    setChecking(true);
    try {
      const result = await checkMainServer();
      setIssue(result);
    } finally {
      setChecking(false);
    }
  }, []);

  // Any request in the app that failed to reach the server
  useEffect(() => {
    const onFailed = (e: Event) => {
      const detail = (e as CustomEvent<ConnectionIssue>).detail;
      if (detail) setIssue(detail);
    };
    window.addEventListener(CONNECTION_FAILED_EVENT, onFailed);
    return () => window.removeEventListener(CONNECTION_FAILED_EVENT, onFailed);
  }, []);

  // The browser itself going offline / coming back online
  useEffect(() => {
    const onOffline = () => setIssue(OFFLINE_ISSUE);
    const onOnline = () => runCheck();
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [runCheck]);

  // Auto-retry every 20 seconds while the pop-up is open
  useEffect(() => {
    if (!issue) return;
    const timer = setInterval(() => runCheck(), AUTO_RETRY_MS);
    return () => clearInterval(timer);
  }, [issue, runCheck]);

  // v1.4.7: the moment the pop-up appears, the player is kicked out of
  // any game and sent home - a game without a connection is unplayable
  // anyway, and the pop-up must never sit on top of a running game.
  // (page.tsx listens: real games go to the home page, Test Play drops
  // back into the studio so the work-in-progress survives.)
  useEffect(() => {
    if (issue) dispatchForceHome();
  }, [issue]);

  const Icon = issue ? ISSUE_ICONS[issue.kind] : CloudOff;
  const color = issue ? ISSUE_COLORS[issue.kind] : "";

  return (
    <AnimatePresence>
      {issue && (
        <motion.div
          key="wb-connection-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="wb-connection-title"
        >
          <motion.div
            initial={{ scale: 0.92, y: 16, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            transition={{ type: "spring", stiffness: 300, damping: 26 }}
            className="max-w-md w-full bg-slate-900/95 border border-slate-700 rounded-2xl p-8 text-center shadow-2xl"
          >
            <div
              className={`w-16 h-16 mx-auto mb-4 rounded-full flex items-center justify-center ${color}`}
            >
              <Icon className="w-8 h-8" />
            </div>

            <h1
              id="wb-connection-title"
              className="text-xl font-bold text-white mb-1"
            >
              Cannot connect to WeildBuild
            </h1>
            <p className="text-indigo-300 text-sm font-semibold mb-2">
              {issue.title}
            </p>
            <p className="text-slate-400 text-sm leading-relaxed mb-2">
              {issue.message}
            </p>
            {issue.hint && (
              <p className="text-slate-500 text-xs leading-relaxed mb-6">
                {issue.hint}
              </p>
            )}

            <div className="flex items-center justify-center gap-2 mb-5">
              <button
                onClick={runCheck}
                disabled={checking}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-semibold rounded-xl transition-colors"
              >
                <RefreshCw
                  className={`w-4 h-4 ${checking ? "animate-spin" : ""}`}
                />
                {checking ? "Checking..." : "Try again"}
              </button>
              <button
                onClick={() => setIssue(null)}
                className="px-4 py-2.5 text-slate-400 hover:text-slate-200 text-sm font-medium rounded-xl hover:bg-slate-800/70 transition-colors"
              >
                Continue anyway
              </button>
            </div>

            <p className="text-[11px] text-slate-600 leading-relaxed">
              Retrying automatically every 20 seconds. This pop-up closes by
              itself once the server answers.
            </p>
            <p className="text-[11px] text-slate-600 mt-1">
              Server:{" "}
              <span className="font-mono text-slate-500">{API_URL}</span>
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
