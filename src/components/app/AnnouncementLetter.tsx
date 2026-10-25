"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Announcement letter (WeildBuild Updates & more)
// ═══════════════════════════════════════════════════════════
// The full-screen reading view for letters. A top-admin
// announcement arrives as a small toast card first; clicking it
// (or clicking the row in the notification inbox) opens THIS
// letter: the entire message on a sheet of stationery with the
// kind eyebrow, the title, the date, who sent it, and two
// buttons (Got it! / Go to Inbox).
//
// r12:
//   • KINDS: the eyebrow line is the letter's kind — "WeildBuild
//     Update" (default), "Announcement", "Admin Message",
//     "Message", or any custom kind the top admin wrote.
//   • WELCOME LETTERS (kind "Welcome Letter") render in PINK —
//     every new account gets one automatically.
//
// Lives in the root layout so it opens on every screen, including
// inside a running game (z-index sits above the tiny toast cards
// but below the moderation/connection pop-ups: a warning or ban
// always wins the screen).

import { useCallback, useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Mail, X, Inbox, Stamp, PartyPopper } from "lucide-react";
import { WB_LETTER_EVENT, type LetterPayload, requestNavigation } from "@/lib/notifications";

/** Amber stationery — the classic WeildBuild Update look. */
const AMBER_THEME = {
  border: "border-amber-900/20",
  paper: "linear-gradient(160deg, #fdf6e3 0%, #f7edd4 55%, #f2e5c6 100%)",
  divider: "border-amber-900/15",
  eyebrow: "text-amber-800/70",
  meta: "text-stone-600/80",
  seal: "radial-gradient(circle at 35% 30%, #d9534f, #8f2b28)",
  sealIcon: "text-amber-100/90",
  gotItBg: "linear-gradient(160deg, #b45309, #92400e)",
  gotItText: "text-amber-50",
};

/** Pink stationery — the automatic Welcome Letter. */
const PINK_THEME = {
  border: "border-pink-900/20",
  paper: "linear-gradient(160deg, #fff5f8 0%, #fde8f0 55%, #fbd9e7 100%)",
  divider: "border-pink-900/15",
  eyebrow: "text-pink-700/80",
  meta: "text-stone-600/80",
  seal: "radial-gradient(circle at 35% 30%, #f472b6, #be185d)",
  sealIcon: "text-pink-50",
  gotItBg: "linear-gradient(160deg, #db2777, #be185d)",
  gotItText: "text-pink-50",
};

export function AnnouncementLetter() {
  const [letter, setLetter] = useState<LetterPayload | null>(null);

  useEffect(() => {
    const onLetter = (e: Event) => {
      const l = (e as CustomEvent<LetterPayload>).detail;
      if (l) setLetter(l);
    };
    window.addEventListener(WB_LETTER_EVENT, onLetter);
    return () => window.removeEventListener(WB_LETTER_EVENT, onLetter);
  }, []);

  const close = useCallback(() => setLetter(null), []);

  // Esc closes the letter (it never closes anything else - the studio's
  // own Esc handling is untouched because this component only listens
  // while a letter is actually open).
  useEffect(() => {
    if (!letter) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [letter, close]);

  const formatDate = (iso?: string) => {
    try {
      return new Date(iso || Date.now()).toLocaleString(undefined, {
        year: "numeric", month: "long", day: "numeric",
        hour: "numeric", minute: "2-digit",
      });
    } catch {
      return "";
    }
  };

  // r12: pick the stationery. Welcome Letters are pink; everything else
  // keeps the classic amber look.
  const isWelcome = (letter?.kind || "") === "Welcome Letter";
  const theme = isWelcome ? PINK_THEME : AMBER_THEME;
  const kindLabel = letter?.kind || "WeildBuild Update";

  return (
    <AnimatePresence>
      {letter && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[105] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={close}
          role="dialog"
          aria-modal="true"
          aria-label={letter.title}
        >
          <motion.div
            initial={{ scale: 0.92, y: 24, rotate: -0.5 }}
            animate={{ scale: 1, y: 0, rotate: 0 }}
            exit={{ scale: 0.92, y: 24, opacity: 0 }}
            transition={{ type: "spring", stiffness: 320, damping: 28 }}
            className="w-full max-w-lg max-h-[85vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* The sheet of stationery */}
            <div
              className={`rounded-xl shadow-2xl shadow-black/50 overflow-hidden flex flex-col max-h-[85vh] border ${theme.border}`}
              style={{
                background: theme.paper,
                fontFamily: "Georgia, 'Times New Roman', serif",
              }}
            >
              {/* Letter head: wax-seal look + eyebrow + title */}
              <div className={`px-6 pt-6 pb-4 border-b ${theme.divider}`} style={{ borderBottomStyle: "dashed" }}>
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 shadow-inner"
                    style={{ background: theme.seal }}>
                    {isWelcome
                      ? <PartyPopper className={`w-5 h-5 ${theme.sealIcon}`} />
                      : <Stamp className={`w-5 h-5 ${theme.sealIcon}`} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className={`text-[10px] font-bold uppercase tracking-[0.22em] ${theme.eyebrow}`}>
                      {kindLabel}
                    </p>
                    <h2 className="text-xl font-bold text-stone-900 leading-snug mt-0.5 break-words">
                      {letter.title}
                    </h2>
                    <p className={`text-[11px] ${theme.meta} mt-1`}>
                      From {letter.from} &middot; {formatDate(letter.timestamp)}
                    </p>
                  </div>
                  <button
                    className="p-1 -m-1 rounded-full text-stone-500 hover:text-stone-800 hover:bg-stone-800/10 transition-colors shrink-0"
                    onClick={close}
                    aria-label="Close letter"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* The message, in full */}
              <div className="px-6 py-5 overflow-y-auto">
                <p className="text-[15px] leading-relaxed text-stone-800 whitespace-pre-wrap break-words">
                  {letter.message}
                </p>
              </div>

              {/* Buttons */}
              <div className={`px-6 py-4 border-t ${theme.divider} flex items-center justify-end gap-2`} style={{ borderTopStyle: "dashed" }}>
                <button
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-stone-700 hover:text-stone-900 hover:bg-stone-900/5 border border-stone-700/20 transition-colors"
                  onClick={() => { close(); requestNavigation({ view: "notifications" }); }}
                >
                  <Inbox className="w-3.5 h-3.5" /> Go to Inbox
                </button>
                <button
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold shadow transition-transform hover:scale-[1.02] active:scale-[0.98] ${theme.gotItText}`}
                  style={{ background: theme.gotItBg }}
                  onClick={close}
                  data-testid="wb-letter-got-it"
                >
                  <Mail className="w-3.5 h-3.5" /> Got it!
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
