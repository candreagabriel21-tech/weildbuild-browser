"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Tiny notification pop-up (messages & friends)
// ═══════════════════════════════════════════════════════════
// A SMALL pop-up (deliberately not a full-screen one and not a
// toast) that appears for a few seconds whenever a notification
// arrives - new DMs, friend requests, friend acceptances,
// WeildBuild Update letters - no matter where you are, INCLUDING
// inside a running game. It:
//
//   • stacks up to 3 cards in the top-right corner
//   • auto-dismisses after 5 seconds (each card on its own timer)
//   • closes instantly on click (and REALLY takes you there now:
//     DM cards open that exact conversation - even leaving a
//     running game - and announcement cards open the letter)
//   • fires the matching SYSTEM notification (OS-level toast) at
//     the same time, so minimized/unfocused windows still notify;
//     clicking the OS notification goes there too
//   • offers a one-tap "Turn on desktop notifications" the first
//     time a message arrives while the browser permission is still
//     undecided (the desktop exe already has it built in)
//
// Lives in the root layout so it works on every screen. The z-index
// sits BELOW the moderation/connection pop-ups (z-[110]) on purpose:
// a warning/ban always wins the screen.

import { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Bell, BellRing, MessageCircle, UserPlus, Heart, Info, X, Mail, Gamepad2 } from "lucide-react";
import {
  WB_NOTIFY_EVENT,
  type AppNotification,
  maybeShowWebNotification,
  requestNavigation,
  webNotificationsSupported,
  requestWebNotificationPermission,
} from "@/lib/notifications";
import { playCue } from "@/lib/sounds";
// v1.12: update pop-up gate. Cards that arrive while the update card
// is open are queued and replayed when the gate releases.
import { isUpdateGateHeld, GATE_RELEASED_EVENT } from "@/lib/updater/popup-gate";

const VISIBLE_MS = 5000;
const MAX_STACK = 3;

const KIND_ICON = {
  dm: MessageCircle,
  friend_request: UserPlus,
  friend_accepted: Heart,
  info: Info,
  announcement: Mail,
  game_invite: Gamepad2,
} as const;

const KIND_COLOR = {
  dm: "bg-indigo-500/15 text-indigo-300",
  friend_request: "bg-violet-500/15 text-violet-300",
  friend_accepted: "bg-pink-500/15 text-pink-300",
  info: "bg-slate-500/15 text-slate-300",
  announcement: "bg-amber-500/15 text-amber-300",
  game_invite: "bg-green-500/15 text-green-300",
} as const;

interface Card extends AppNotification {
  key: number;
}

let nextKey = 1;

export function NotificationPopup() {
  const [cards, setCards] = useState<Card[]>([]);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const timers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());
  // v1.12: notifications that arrived while the update pop-up gate
  // was held. Drained (in arrival order) when the gate releases.
  const pendingRef = useRef<Card[]>([]);

  useEffect(() => {
    if (webNotificationsSupported()) setPermission(Notification.permission);
  }, []);

  const dismiss = useCallback((key: number) => {
    const t = timers.current.get(key);
    if (t) { clearTimeout(t); timers.current.delete(key); }
    setCards((cs) => cs.filter((c) => c.key !== key));
  }, []);

  // Cleanup all timers on unmount
  useEffect(() => {
    const map = timers.current;
    return () => { map.forEach((t) => clearTimeout(t)); map.clear(); };
  }, []);

  // v1.12: helper that does what the old onNotify did for the visible
  // card stack + OS notification + chime. Used by both the live path
  // and the deferred-drain path. Declared before the effect that
  // uses it so the dependency order is obvious.
  const pushCard = useCallback((n: AppNotification) => {
    const card: Card = { ...n, key: nextKey++ };
    setCards((cs) => [...cs.slice(-(MAX_STACK - 1)), card]);
    const timer = setTimeout(() => dismiss(card.key), VISIBLE_MS);
    timers.current.set(card.key, timer);
    maybeShowWebNotification(
      n.title,
      n.body || "",
      `wb-${n.kind}-${n.from || ""}`,
      n.letter
        ? { view: "notifications", letter: n.letter }
        : n.joinGame
          ? { view: "lobby", joinGame: n.joinGame }
          : n.view
            ? { view: n.view, chatWith: n.chatWith }
            : undefined,
    );
    if (webNotificationsSupported()) setPermission(Notification.permission);
    try { playCue("chime", 0.2); } catch {}
  }, [dismiss]);

  useEffect(() => {
    const onNotify = (e: Event) => {
      const n = (e as CustomEvent<AppNotification>).detail;
      if (!n) return;

      // v1.12: if the update pop-up is open, hold this card in a
      // pending queue and re-fire it when the update pop-up closes
      // (per the spec: update pop-ups block any other in-app pop-up).
      if (isUpdateGateHeld()) {
        const held: Card = { ...n, key: nextKey++ };
        pendingRef.current.push(held);
        return;
      }
      pushCard(n);
    };
    window.addEventListener(WB_NOTIFY_EVENT, onNotify);
    // When the update gate releases, drain the pending cards in order.
    const onGate = () => {
      const held = pendingRef.current;
      pendingRef.current = [];
      for (const c of held) pushCard(c);
    };
    window.addEventListener(GATE_RELEASED_EVENT, onGate);
    return () => {
      window.removeEventListener(WB_NOTIFY_EVENT, onNotify);
      window.removeEventListener(GATE_RELEASED_EVENT, onGate);
    };
  }, [pushCard]);

  const enableDesktopNotifications = useCallback(async () => {
    const result = await requestWebNotificationPermission();
    setPermission(result);
  }, []);

  const onCardClick = useCallback((card: Card) => {
    // Announcement cards open the full letter; everything else navigates
    // to where it points (the app shell handles leaving a running game).
    if (card.letter) {
      requestNavigation({ view: "notifications", letter: card.letter });
    } else if (card.joinGame) {
      // (user request) clicking an invite joins the invited game.
      requestNavigation({ view: "lobby", joinGame: card.joinGame });
    } else if (card.view) {
      requestNavigation({ view: card.view, chatWith: card.chatWith });
    }
    dismiss(card.key);
  }, [dismiss]);

  const showPermissionNudge =
    permission === "default" && webNotificationsSupported();

  return (
    <div className="fixed top-3 right-3 z-[100] flex flex-col gap-2 items-end pointer-events-none select-none wb-notify-stack">
      <AnimatePresence>
        {cards.map((card) => {
          const Icon = KIND_ICON[card.kind] ?? Bell;
          const color = KIND_COLOR[card.kind] ?? "bg-slate-500/15 text-slate-300";
          return (
            <motion.div
              key={card.key}
              initial={{ opacity: 0, x: 40, scale: 0.95 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 40, scale: 0.95 }}
              transition={{ type: "spring", stiffness: 400, damping: 30 }}
              className={`pointer-events-auto cursor-pointer w-[280px] rounded-xl border backdrop-blur-md shadow-xl shadow-black/40 p-3 wb-notify-card ${
                card.kind === "announcement"
                  ? "border-amber-500/50 bg-amber-950/90"
                  : "border-slate-700/80 bg-slate-900/95"
              }`}
              onClick={() => onCardClick(card)}
              role="alert"
            >
              <div className="flex items-start gap-2.5">
                <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${color}`}>
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-white leading-tight truncate">{card.title}</p>
                  {card.body && <p className="text-xs text-slate-400 mt-0.5 line-clamp-2 leading-snug">{card.body}</p>}
                  {card.letter && <p className="text-[10px] text-amber-300/80 mt-1">Click to read the letter</p>}
                  {card.joinGame && (
                    <button
                      onClick={(e) => { e.stopPropagation(); onCardClick(card); }}
                      className="mt-2 inline-flex items-center gap-1.5 px-3 h-7 rounded-md text-[11px] font-bold text-white"
                      style={{ background: 'linear-gradient(180deg, #34d058 0%, #28a745 100%)', border: '1px solid #1e7e34' }}
                      data-testid="wb-invite-join-btn"
                    >
                      <Gamepad2 className="w-3.5 h-3.5" /> Join
                    </button>
                  )}
                </div>
                <button
                  className="text-slate-500 hover:text-slate-300 shrink-0 -mt-0.5 -mr-0.5 p-0.5"
                  onClick={(e) => { e.stopPropagation(); dismiss(card.key); }}
                  aria-label="Dismiss"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>

      {/* One-tap permission nudge: shows with the FIRST notification while
          the browser permission is still undecided. The desktop exe and any
          already-granted browser never see this. */}
      <AnimatePresence>
        {showPermissionNudge && cards.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            className="pointer-events-auto w-[280px] rounded-xl border border-indigo-500/40 bg-indigo-950/90 backdrop-blur-md shadow-lg p-2.5 flex items-center gap-2"
          >
            <BellRing className="w-4 h-4 text-indigo-300 shrink-0" />
            <button
              className="text-[11px] font-medium text-indigo-200 hover:text-white underline underline-offset-2 text-left"
              onClick={enableDesktopNotifications}
            >
              Turn on desktop notifications
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
