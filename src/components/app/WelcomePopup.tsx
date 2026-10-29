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
            {/* v2.0 RETRO: same chunky look as the announcement letter -
                white card, ink border, hard shadow, candy button. */}
            <div className="wb-card overflow-hidden">
              <div className="px-6 pt-8 pb-6 flex flex-col items-center text-center">
                {/* The default profile photo. It lives in the app bundle
                    (public/avatars), so there is no server call and no
                    flicker: every player has this exact picture. */}
                <img
                  src="/avatars/default_avatar.png"
                  alt="Your profile photo"
                  width={96}
                  height={96}
                  className="w-24 h-24 rounded-2xl object-cover border-[3px] border-[var(--wb-ink)] shadow-[0_3px_0_var(--wb-ink)]"
                />
                <h2 className="wb-title text-2xl text-center mt-4">
                  Welcome to <span className="text-[#5865f2]">WeildBuild</span>!
                </h2>
                <p className="text-[15px] leading-relaxed text-[var(--wb-text-secondary)] mt-3 font-semibold">
                  Welcome to WeildBuild, <span className="text-[var(--wb-text-primary)] font-extrabold">{username}</span>! Have fun playing!
                </p>
              </div>
              <div className="px-6 py-4 flex items-center justify-center">
                <button
                  className="wb-btn wb-btn-green inline-flex items-center gap-1.5 px-6 py-2.5 text-sm"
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
