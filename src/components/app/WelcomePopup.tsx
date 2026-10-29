"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Welcome popup (new accounts)
// ═══════════════════════════════════════════════════════════
// Shown ONCE, right after a brand new account is created. The
// register flow in the store flags it (sessionStorage), the app
// root consumes the flag and opens THIS screen: the default
// profile photo (every player shares the same one, so it ships
// with the app, zero server calls), the centered bold title, a
// personalized line with the new player's username, and a
// "Let's Play!" button that closes it. A copy of the same text
// also lands in the notification inbox (the welcome letter row).

import { useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Play } from "lucide-react";

export function WelcomePopup({ open, username, onClose }: { open: boolean; username: string; onClose: () => void }) {
  // Esc closes, exactly like the announcement letter.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[106] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-label="Welcome to WeildBuild"
        >
          <motion.div
            initial={{ scale: 0.92, y: 24, rotate: -0.5 }}
            animate={{ scale: 1, y: 0, rotate: 0 }}
            exit={{ scale: 0.92, y: 24, opacity: 0 }}
            transition={{ type: "spring", stiffness: 320, damping: 28 }}
            className="w-full max-w-md"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Same dark slate + indigo look as the announcement letter,
                so the two official "letters from WeildBuild" feel like family. */}
            <div className="rounded-xl shadow-2xl shadow-indigo-950/50 overflow-hidden border border-indigo-500/30 bg-slate-900/95 backdrop-blur-xl">
              <div className="px-6 pt-8 pb-6 flex flex-col items-center text-center">
                {/* The default profile photo. It lives in the app bundle
                    (public/avatars), so there is no server call and no
                    flicker: every player has this exact picture. */}
                <img
                  src="/avatars/default_avatar.png"
                  alt="Your profile photo"
                  width={96}
                  height={96}
                  className="w-24 h-24 rounded-2xl object-cover shadow-lg shadow-indigo-950/40 ring-2 ring-indigo-400/40"
                />
                <h2 className="text-2xl font-bold text-center mt-4 bg-gradient-to-r from-indigo-400 to-violet-400 bg-clip-text text-transparent">
                  Welcome to WeildBuild!
                </h2>
                <p className="text-[15px] leading-relaxed text-slate-300 mt-3">
                  Welcome to WeildBuild, <span className="text-white font-semibold">{username}</span>! Have fun playing!
                </p>
              </div>
              <div className="px-6 py-4 border-t border-indigo-500/20 flex items-center justify-center">
                <button
                  className="inline-flex items-center gap-1.5 px-6 py-2.5 rounded-lg text-sm font-semibold text-white shadow transition-transform hover:scale-[1.02] active:scale-[0.98] bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500"
                  onClick={onClose}
                  data-testid="wb-welcome-lets-play"
                >
                  <Play className="w-4 h-4" /> Let&apos;s Play!
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
