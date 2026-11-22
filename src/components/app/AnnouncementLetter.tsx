"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Announcement letter ("WeildBuild Update")
// ═══════════════════════════════════════════════════════════
// The full-screen reading view for announcements. A top-admin
// announcement arrives as a small toast card first; clicking it
// (or clicking the row in the notification inbox) opens THIS
// letter: the WeildBuild square logo, the "WeildBuild Update"
// heading, a small "From: (user) on (date)" line (date only -
// no time, players live in different time zones), the title in
// big text, the message, and two buttons (Got it! / Go to
// Inbox).
//
// Lives in the root layout so it opens on every screen, including
// inside a running game (z-index sits above the tiny toast cards
// but below the moderation/connection pop-ups: a warning or ban
// always wins the screen).

import { useCallback, useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Mail, X, Inbox } from "lucide-react";
import { WB_LETTER_EVENT, type LetterPayload, requestNavigation } from "@/lib/notifications";
// v1.12: the update pop-up gate. While the update card is open, this
// letter is deferred (the spec: when the update pop-up is shown,
// block any other in-app pop-up and delay it until the update pop-up
// closes). We hold the incoming letter in a ref and re-fire it on
// the gate-released event.
import { isUpdateGateHeld, onceGateReleased, GATE_RELEASED_EVENT } from "@/lib/updater/popup-gate";

export function AnnouncementLetter() {
  const [letter, setLetter] = useState<LetterPayload | null>(null);
  // v1.12: stash a letter that arrived while the update gate was held
  // so we can open it as soon as the gate releases.
  const [pending, setPending] = useState<LetterPayload | null>(null);

  useEffect(() => {
    const onLetter = (e: Event) => {
      const l = (e as CustomEvent<LetterPayload>).detail;
      if (!l) return;
      if (isUpdateGateHeld()) {
        // Update card is open: defer this letter until the gate drops.
        setPending(l);
      } else {
        setLetter(l);
      }
    };
    window.addEventListener(WB_LETTER_EVENT, onLetter);
    // When the gate releases, surface any letter we had to defer.
    const onGate = () => {
      setPending((p) => {
        if (p) setLetter(p);
        return null;
      });
    };
    window.addEventListener(GATE_RELEASED_EVENT, onGate);
    return () => {
      window.removeEventListener(WB_LETTER_EVENT, onLetter);
      window.removeEventListener(GATE_RELEASED_EVENT, onGate);
    };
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

  // Date only - no time. Players around the world live in different
  // time zones, so a clock time would only confuse ("that was 3am?").
  const formatDate = (iso?: string) => {
    try {
      return new Date(iso || Date.now()).toLocaleDateString(undefined, {
        year: "numeric", month: "long", day: "numeric",
      });
    } catch {
      return "";
    }
  };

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
            {/* The letter card - WeildBuild style (same dark slate +
                indigo look as the rest of the app, not old parchment) */}
            <div
              className="rounded-xl shadow-2xl shadow-indigo-950/50 overflow-hidden flex flex-col max-h-[85vh] border border-indigo-500/30 bg-slate-900/95 backdrop-blur-xl"
            >
              {/* Letter head: the WeildBuild square logo (the app icon),
                  the "WeildBuild Update" heading and the From line */}
              <div className="px-6 pt-6 pb-4 border-b border-indigo-500/20 relative">
                <button
                  className="absolute right-3 top-3 p-1.5 rounded-full text-slate-500 hover:text-white hover:bg-slate-800 transition-colors"
                  onClick={close}
                  aria-label="Close letter"
                >
                  <X className="w-4 h-4" />
                </button>
                <div className="flex flex-col items-center text-center pt-1">
                  {/* weildbuild_square_logo - the same square logo used
                      for the app icon, OS notifications and the PWA */}
                  <img
                    src="/logos/icon-512.png"
                    alt="WeildBuild"
                    width={56}
                    height={56}
                    className="w-14 h-14 rounded-2xl object-contain shadow-lg shadow-indigo-950/40 ring-1 ring-indigo-400/30"
                  />
                  {/* v1.9.3: the heading is the CATEGORY the admin picked
                      when sending (WeildBuild Update, Announcement, Notice,
                      Admin Message, Important Message, or custom text).
                      Older letters without one keep the classic label. */}
                  <h2 className="text-xl font-bold bg-gradient-to-r from-indigo-400 to-violet-400 bg-clip-text text-transparent mt-2.5">
                    {letter.category || "WeildBuild Update"}
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-1">
                    From: <span className="text-slate-400 font-medium">{letter.from}</span>
                    {formatDate(letter.timestamp) ? <> on {formatDate(letter.timestamp)}</> : null}
                  </p>
                </div>
              </div>

              {/* The subject in big text, then the message in full */}
              <div className="px-6 py-5 overflow-y-auto">
                <h3 className="text-2xl font-bold text-white leading-snug mb-3 break-words">
                  {letter.title}
                </h3>
                <p className="text-[15px] leading-relaxed text-slate-300 whitespace-pre-wrap break-words">
                  {letter.message}
                </p>
              </div>

              {/* Buttons */}
              <div className="px-6 py-4 border-t border-indigo-500/20 flex items-center justify-end gap-2">
                <button
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-600/50 transition-colors"
                  onClick={() => { close(); requestNavigation({ view: "notifications" }); }}
                >
                  <Inbox className="w-3.5 h-3.5" /> Go to Inbox
                </button>
                <button
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white shadow transition-transform hover:scale-[1.02] active:scale-[0.98] bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500"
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
