'use client';

// ═══════════════════════════════════════════════════════════
// WeildBuild - "Nice one!" publish success pop-up (user request)
// ═══════════════════════════════════════════════════════════
// Shown the moment a game publishes successfully (new publish OR
// update). Rendered in the platform's popup style (the same dark
// #45494b card + #1a1a1a border + #f0ad4e title the in-game menu
// uses), NOT a custom palette.
//
//   • "Nice one, <username>!"  (centered title)
//   • "Share it with your friends:" + the game link
//     <website>/play/<game-id>  + a one-tap Copy button.

import { useCallback, useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Copy, Check, X, Link2 } from "lucide-react";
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
          className="fixed inset-0 z-[400] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          onClick={close}
        >
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.9, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 28 }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-[380px] max-w-[92vw] rounded-xl overflow-hidden"
            style={{ background: '#45494b', border: '2.5px solid #1a1a1a', borderRadius: 14, boxShadow: '0 5px 0 #1a1a1a' }}
            data-testid="wb-publish-success-popup"
          >
            {/* close X (same style as the in-game menu close affordance) */}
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
              <h2 className="text-2xl font-extrabold text-[#f0ad4e] text-center" style={{ fontFamily: 'var(--font-display)' }}>
                Nice one, {info.username || 'builder'}!
              </h2>
              {info.gameName && (
                <p className="text-xs text-[#f4f1ff]/80 mt-1 font-semibold">"{info.gameName}" is live.</p>
              )}

              {/* Share line */}
              <p className="text-[11px] text-[#f4f1ff]/60 mt-5 mb-2 font-bold uppercase tracking-wide text-center">
                Share it with your friends:
              </p>
              <div className="flex items-center gap-2">
                <div className="flex-1 flex items-center gap-2 bg-[#1a1a1a] border border-[#1a1a1a] rounded-lg px-2.5 h-9 min-w-0">
                  <Link2 className="w-3.5 h-3.5 text-[#6f9fe8] shrink-0" />
                  <input
                    id="wb-publish-share-url"
                    readOnly
                    value={shareUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 min-w-0 bg-transparent text-[11px] text-[#f4f1ff] outline-none truncate"
                  />
                </div>
                <button
                  onClick={copyLink}
                  className="h-9 px-3 rounded-lg text-[11px] font-bold flex items-center gap-1.5 shrink-0 transition-all active:translate-y-0.5"
                  style={{ background: 'linear-gradient(180deg, #6f9fe8 0%, #4a86e8 100%)', color: '#ffffff', border: '2px solid #1a1a1a', boxShadow: '0 2.5px 0 #1a1a1a' }}
                  title="Copy the game link"
                  data-testid="wb-publish-copy-link"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied!' : 'Copy'}
                </button>
              </div>
              <p className="text-[10px] text-[#f4f1ff]/40 mt-2 text-center">
                Anyone with this link can open the game&apos;s page and play it.
              </p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
