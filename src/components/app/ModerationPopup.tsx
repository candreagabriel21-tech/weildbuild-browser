"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Moderation pop-up (warnings & bans)
// ═══════════════════════════════════════════════════════════
// Full-screen pop-ups in the exact same style as the "no internet"
// pop-up (ServerConnectionPopup) - deliberately NOT toasts, so
// they can never be missed, on any screen, in any game.
//
//   • WARNING - amber pop-up with the warning text. The player
//     acknowledges it with "Understood" and keeps playing.
//   • BAN - red pop-up with the admin's reason. It has NO close
//     button and ignores clicks on the backdrop: it stays on the
//     screen until the ban is actually lifted. While it is up we
//     quietly re-check the public profile every 30s; the moment
//     the player is unbanned the pop-up closes by itself and the
//     login screen behind it is ready.
//
// Lives in the root layout so it works absolutely everywhere.

import { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { AlertTriangle, ShieldAlert, RefreshCw, ShieldCheck } from "lucide-react";
import { MODERATION_EVENT, ModerationDetail, checkBanStatus } from "@/lib/moderation";
import { holdWhileUpdating } from "@/lib/updater/popup-gate";

const UNBAN_POLL_MS = 30000;

/** v1.2.1: "8 Dec. 2026"-style date for the timed-ban card. */
function formatBanDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const months = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "Jun.", "Jul.", "Aug.", "Sep.", "Oct.", "Nov.", "Dec."];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** localStorage key remembering whose ban pop-up is showing - so the
 *  pop-up comes back on every reload until the ban is actually lifted
 *  ("doesn't leave the screen until it's removed"). Cleared on unban. */
const BANNED_KEY = "wb-banned-username";

function rememberBannedUser(username: string) {
  try { localStorage.setItem(BANNED_KEY, username); } catch {}
}
function forgetBannedUser() {
  try { localStorage.removeItem(BANNED_KEY); } catch {}
}
function getBannedUser(): string | null {
  try { return localStorage.getItem(BANNED_KEY); } catch { return null; }
}

export function ModerationPopup() {
  const [detail, setDetail] = useState<ModerationDetail | null>(null);
  const [polling, setPolling] = useState(false);
  const [unbanned, setUnbanned] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearPoll = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  // Anywhere in the app can fire a moderation pop-up
  useEffect(() => {
    const onModeration = (e: Event) => {
      const d = (e as CustomEvent<ModerationDetail>).detail;
      if (!d) return;
      const show = () => {
        setUnbanned(false);
        setDetail(d);
        // A ban pop-up must survive reloads - remember whose it is.
        if (d.kind === "banned") rememberBannedUser(d.username);
      };
      // An update pop-up on screen? Hold this one until it closes.
      if (holdWhileUpdating(show)) return;
      show();
    };
    window.addEventListener(MODERATION_EVENT, onModeration);
    return () => window.removeEventListener(MODERATION_EVENT, onModeration);
  }, []);

  // Boot: if a ban pop-up was showing before the reload (or the app was
  // closed on it), bring it straight back - unless the player has been
  // unbanned in the meantime, in which case clear the memory for good.
  useEffect(() => {
    const bannedUser = getBannedUser();
    if (!bannedUser) return;
    let cancelled = false;
    checkBanStatus(bannedUser).then((status) => {
      if (cancelled) return;
      if (status.banned) {
        setDetail({ kind: "banned", reason: status.reason, username: bannedUser });
      } else {
        forgetBannedUser();
      }
    }).catch(() => {/* network down - the login screen shows its own pop-up paths */});
    return () => { cancelled = true; };
  }, []);

  // The ban pop-up polls the public profile: it leaves the screen
  // ONLY when the ban has actually been lifted.
  useEffect(() => {
    clearPoll();
    if (!detail || detail.kind !== "banned") return;

    const runCheck = async () => {
      setPolling(true);
      try {
        const status = await checkBanStatus(detail.username);
        if (!status.banned) {
          clearPoll();
          forgetBannedUser();
          setUnbanned(true);
          // Give the player a moment to read "you've been unbanned",
          // then close the pop-up - the login screen is behind it.
          setTimeout(() => setDetail(null), 2500);
        }
      } finally {
        setPolling(false);
      }
    };

    pollRef.current = setInterval(runCheck, UNBAN_POLL_MS);
    return clearPoll;
  }, [detail, clearPoll]);

  const isBan = detail?.kind === "banned";

  return (
    <AnimatePresence>
      {detail && (
        <motion.div
          key="wb-moderation-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="wb-moderation-title"
        >
          <motion.div
            initial={{ scale: 0.92, y: 16, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            transition={{ type: "spring", stiffness: 300, damping: 26 }}
            className="max-w-md w-full bg-slate-900/95 border border-slate-700 rounded-2xl p-8 text-center shadow-2xl"
          >
            <div
              className={`w-16 h-16 mx-auto mb-4 rounded-full flex items-center justify-center ${
                isBan ? "bg-red-500/15 text-red-400" : "bg-amber-500/15 text-amber-400"
              }`}
            >
              {isBan ? <ShieldAlert className="w-8 h-8" /> : <AlertTriangle className="w-8 h-8" />}
            </div>

            <h1 id="wb-moderation-title" className="text-xl font-bold text-white mb-1">
              {isBan ? "Your account has been banned" : "You have received a warning"}
            </h1>

            {isBan ? (
              <>
                {/* v1.2.1: the ban CARD - permanent vs timed, per the
                    owner's spec ("Banned Permanently. Reason:" /
                    "Banned until 8 Dec. 2026. Reason:"). */}
                <p className="text-red-300 text-sm font-semibold mb-2">
                  {detail.until ? `Banned until ${formatBanDate(detail.until)}.` : "Banned Permanently."}
                </p>
                <p className="text-slate-400 text-sm leading-relaxed mb-2">Reason:</p>
                <p className="text-white text-sm font-medium leading-relaxed mb-6 bg-red-500/10 border border-red-500/30 rounded-xl px-4 py-3">
                  {detail.reason || "No reason given"}
                </p>
                {unbanned ? (
                  <div className="flex items-center justify-center gap-2 text-emerald-400 text-sm font-semibold">
                    <ShieldCheck className="w-4 h-4" />
                    You have been unbanned. Welcome back!
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    This pop-up stays until the ban is lifted. If you believe this is a
                    mistake, contact the WeildBuild team.
                  </p>
                )}
                {polling && !unbanned && (
                  <p className="text-[11px] text-slate-600 mt-1 flex items-center justify-center gap-1">
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    Checking for updates...
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="text-amber-300 text-sm font-semibold mb-2">
                  Warning from {detail.from || "the WeildBuild team"}
                </p>
                <p className="text-slate-400 text-sm leading-relaxed mb-2">
                  {detail.message || "You have received a warning. Please follow the WeildBuild rules."}
                </p>
                <p className="text-slate-500 text-xs leading-relaxed mb-6">
                  Further warnings may lead to a ban. Take a moment to re-read the rules.
                </p>
                <button
                  onClick={() => setDetail(null)}
                  className="px-6 py-2.5 bg-amber-600 hover:bg-amber-500 text-white font-semibold rounded-xl transition-colors"
                >
                  Understood
                </button>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
