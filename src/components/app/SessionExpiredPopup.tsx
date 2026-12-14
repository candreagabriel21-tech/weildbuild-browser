"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Session expired / signed-out pop-up
// ═══════════════════════════════════════════════════════════
// The session heartbeat (page.tsx) notices WITHIN SECONDS when the
// server has invalidated the session - the account was banned, an
// admin cleared active sessions, the password was changed on
// another device, or the ticket simply expired. This pop-up
// explains what happened in the same visual family as the "no
// internet" pop-up (full-screen, impossible to miss), kicks the
// player out of any running game, and hands them back to the login
// screen. Bans get their OWN pop-up (ModerationPopup) with the
// reason - this one is only for non-ban sign-outs.

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { LogOut } from "lucide-react";
import { holdWhileUpdating } from "@/lib/updater/popup-gate";

/** Window event: the session was invalidated server-side. */
export const SESSION_EXPIRED_EVENT = "wb:session-expired";

/** Fire the session-expired pop-up from anywhere. */
export function dispatchSessionExpired(reason?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<string | undefined>(SESSION_EXPIRED_EVENT, { detail: reason }));
}

export function SessionExpiredPopup() {
  const [reason, setReason] = useState<string | null>(null);

  useEffect(() => {
    const onExpired = (e: Event) => {
      const detail = (e as CustomEvent<string | undefined>).detail;
      const reason = detail || "Your session ended (for example because the password was changed or the server signed you out).";
      // An update pop-up on screen? Hold this card until it closes.
      if (holdWhileUpdating(() => setReason(reason))) return;
      setReason(reason);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  return (
    <AnimatePresence>
      {reason && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
          data-testid="wb-session-expired-popup"
        >
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.9, opacity: 0 }}
            className="max-w-md w-full bg-slate-900 border border-slate-700 rounded-2xl p-8 text-center shadow-2xl"
          >
            <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-amber-500/15 flex items-center justify-center">
              <LogOut className="w-8 h-8 text-amber-400" />
            </div>
            <h1 className="text-2xl font-bold text-white mb-2">You&apos;ve been signed out</h1>
            <p className="text-slate-400 text-sm mb-1">{reason}</p>
            <p className="text-slate-500 text-xs mb-6">Just log in again to jump right back in.</p>
            <button
              className="px-6 py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-xl transition-colors"
              onClick={() => setReason(null)}
              data-testid="wb-session-expired-ok"
            >
              Back to login
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
