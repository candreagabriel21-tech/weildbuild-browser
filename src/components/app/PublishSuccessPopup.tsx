'use client';

// ═══════════════════════════════════════════════════════════
// WeildBuild - "Nice one!" publish success pop-up (user request)
// ═══════════════════════════════════════════════════════════
// Shown the moment a game publishes successfully (new publish
// OR update). Renders as a full-screen overlay on top of the
// studio - no matter where the player currently is - with:
//   • "Nice one, <username>!"  (centered title)
//   • "Share it with your friends:" + the game link
//     <website>/play/<game-id>  + a one-tap Copy button.
//
// The studio dispatches the 'weildcreate-publish-success'
// window event from its publish flow; this component listens
// for it, so it works from every studio route (in-app Create
// tab, /studio and /create standalone).

import { useCallback, useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { PartyPopper, Copy, Check, X, Link2 } from "lucide-react";
import { playClickSound } from "@/lib/sounds";

interface PublishSuccessDetail {
  gameId: string;
  gameName?: string;
  username?: string;
}

const EVENT_NAME = 'weildcreate-publish-success';

export function PublishSuccessPopup() {
  const [info, setInfo] = useState<PublishSuccessDetail | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<PublishSuccessDetail>).detail;
      if (!detail || !detail.gameId) return;
      setCopied(false);
      setInfo(detail);
    };
    window.addEventListener(EVENT_NAME, handler);
    return () => window.removeEventListener(EVENT_NAME, handler);
  }, []);

  const close = useCallback(() => { playClickSound(); setInfo(null); }, []);

  const shareUrl = info ? `${window.location.origin}/play/${info.gameId}` : "";

  const copyLink = useCallback(async () => {
    playClickSound();
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked (HTTP / permission): select the text instead so
      // a manual Ctrl+C still works.
      const el = document.getElementById('wb-publish-share-url') as HTMLInputElement | null;
      el?.select();
    }
  }, [shareUrl]);

  return (
    <AnimatePresence>
      {info && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[400] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={close}
        >
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.9, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 28 }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-[380px] max-w-[92vw] rounded-2xl overflow-hidden"
            style={{ background: 'linear-gradient(180deg, #1c1747 0%, #14102f 100%)', border: '3px solid #1a1a1a', boxShadow: '0 8px 0 rgba(6,4,23,.85)' }}
            data-testid="wb-publish-success-popup"
          >
            {/* close X */}
            <button
              onClick={close}
              className="absolute top-2.5 right-2.5 w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-white/70 hover:text-white flex items-center justify-center transition-colors"
              aria-label="Close"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="px-6 pt-7 pb-6 text-center">
              {/* Centered title: "Nice one, <user>!" */}
              <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-gradient-to-br from-[#7be3a0] to-[#28a745] border-2 border-[#1a1a1a] flex items-center justify-center shadow-[0_3px_0_#1a1a1a]">
                <PartyPopper className="w-7 h-7 text-white" />
              </div>
              <h2 className="text-2xl font-extrabold text-white text-center" style={{ fontFamily: 'var(--font-display)' }}>
                Nice one, {info.username || 'builder'}!
              </h2>
              {info.gameName && (
                <p className="text-xs text-indigo-300/80 mt-1 font-semibold">"{info.gameName}" is live.</p>
              )}

              {/* Share line */}
              <p className="text-[11px] text-white/50 mt-5 mb-2 font-bold uppercase tracking-wide text-center">
                Share it with your friends:
              </p>
              <div className="flex items-center gap-2">
                <div className="flex-1 flex items-center gap-2 bg-black/40 border border-white/10 rounded-lg px-2.5 h-9 min-w-0">
                  <Link2 className="w-3.5 h-3.5 text-indigo-300/70 shrink-0" />
                  <input
                    id="wb-publish-share-url"
                    readOnly
                    value={shareUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 min-w-0 bg-transparent text-[11px] text-white/85 outline-none truncate"
                  />
                </div>
                <button
                  onClick={copyLink}
                  className="h-9 px-3 rounded-lg text-[11px] font-bold flex items-center gap-1.5 shrink-0 transition-all active:translate-y-0.5"
                  style={{ background: 'linear-gradient(180deg, #6ff09a 0%, #28a745 100%)', color: '#0c3a1e', border: '2px solid #1a1a1a', boxShadow: '0 2.5px 0 #1a1a1a' }}
                  title="Copy the game link"
                  data-testid="wb-publish-copy-link"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied!' : 'Copy'}
                </button>
              </div>
              <p className="text-[10px] text-white/35 mt-2 text-center">
                Anyone with this link can open the game&apos;s page and play it.
              </p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
