"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Session heartbeat
// ═══════════════════════════════════════════════════════════
// WHY: warnings, bans and kicked sessions used to surface only
// when the app happened to make its next API call - an idle
// player (or someone mid-game, where traffic is websocket-only)
// saw NOTHING until they refreshed. The realtime push (server
// v1.4.7+) covers online sockets, but sessions can also die
// quietly (admin clears them, password changed elsewhere, ticket
// expiry) with no push at all.
//
// WHAT: while logged in, every 20 seconds we
//   1. verify the session (GET /auth - cheap, no body),
//   2. refresh the notifications list,
// and react INSTANTLY (no refresh needed, works against OLD
// servers too):
//   • session invalid + account banned  -> ban pop-up + kick home
//     + clean logout (ModerationPopup keeps polling for unban)
//   • session invalid, not banned       -> "You've been signed
//     out" pop-up (SessionExpiredPopup) + kick home + logout
//   • new WARNING notification          -> warning pop-up (the
//     full-screen one - this is the old-server fallback path;
//     v1.4.7+ servers ALSO push it in realtime)
//   • new BANNED notification           -> ban pop-up + logout
//   • new unbanned / friend / DM etc.   -> tiny notification
//     pop-up + OS notification (NotificationPopup)
//
// The very first tick only LEARNS the existing notifications
// (no pop-ups for things that were already there).

import { useEffect, useRef } from "react";
import { apiFetch, loadSessionToken, useNotifications, type NotificationData } from "@/lib/store";
import { dispatchModeration, dispatchForceHome, checkBanStatus } from "@/lib/moderation";
import { dispatchSessionExpired } from "@/components/app/SessionExpiredPopup";
import { dispatchAppNotification } from "@/lib/notifications";

const HEARTBEAT_INTERVAL_MS = 20000;

export function useSessionHeartbeat(
  isLoggedIn: boolean,
  username: string | undefined,
  logout: () => Promise<void>,
) {
  const seenIds = useRef<Set<string> | null>(null);
  const busy = useRef(false);
  const dead = useRef(false);

  useEffect(() => {
    if (!isLoggedIn || !username) {
      seenIds.current = null;
      return;
    }

    dead.current = false;
    const markSeen = (notifs: NotificationData[]) => {
      if (seenIds.current === null) {
        // First observation: everything existing is "already seen" - the
        // pop-ups below are only for things that arrive FROM NOW ON.
        seenIds.current = new Set(notifs.map((n) => String(n.id)));
      } else {
        for (const n of notifs) seenIds.current.add(String(n.id));
      }
    };

    const handleNewNotification = (n: NotificationData) => {
      const from = typeof (n as any).from === "string" ? (n as any).from : undefined;
      const message = typeof n.message === "string" ? n.message : "";
      switch (n.type) {
        case "warning":
          // Old-server fallback for instant warnings: the notification the
          // admin action created IS the warning - raise the real pop-up.
          dispatchModeration({ kind: "warning", message, from, username });
          break;
        case "banned":
          // Session already deleted server-side; make sure the ban pop-up
          // (with reason) shows and the account is logged out cleanly.
          dispatchModeration({ kind: "banned", reason: message, username });
          dispatchForceHome();
          logout();
          break;
        case "unbanned":
          dispatchAppNotification({
            kind: "info",
            title: "Welcome back!",
            body: "Your ban was lifted - you can play again.",
            view: "notifications",
          });
          break;
        case "friend_request":
          dispatchAppNotification({
            kind: "friend_request",
            title: from ? `${from} wants to be your friend` : "New friend request",
            body: "Tap to open your friends list.",
            from,
            view: "friends",
          });
          break;
        case "friend_accepted":
          dispatchAppNotification({
            kind: "friend_accepted",
            title: from ? `You and ${from} are now friends` : "Friend request accepted",
            body: "Tap to open your friends list.",
            from,
            view: "friends",
          });
          break;
        default:
          dispatchAppNotification({
            kind: "info",
            title: "New notification",
            body: message,
            view: "notifications",
          });
      }
    };

    const tick = async () => {
      if (busy.current || dead.current) return;
      busy.current = true;
      try {
        // ─── 1. Session verification ───
        const authHeaders: Record<string, string> = {};
        const st = loadSessionToken();
        if (st) authHeaders["X-Session-Token"] = st;
        let sessionData: { authenticated?: boolean; username?: string } | null = null;
        try {
          sessionData = await apiFetch("/auth", { headers: authHeaders });
        } catch {
          // Network error / server asleep: the connection pop-up handles
          // outages; never log anyone out over a hiccup.
          sessionData = null;
        }

        if (sessionData && sessionData.authenticated === false) {
          // The server answered and said the session is gone. Why?
          const status = await checkBanStatus(username);
          if (status.banned) {
            dispatchModeration({ kind: "banned", reason: status.reason, username });
          } else {
            dispatchSessionExpired();
          }
          dispatchForceHome();
          await logout();
          return; // heartbeat effect tears down with isLoggedIn=false
        }

        // ─── 2. Notification refresh (also feeds the bell badge) ───
        if (sessionData && sessionData.authenticated) {
          try {
            const notifs: NotificationData[] = await apiFetch(
              `/notifications?username=${encodeURIComponent(username)}`,
            );
            const list = Array.isArray(notifs) ? notifs : [];
            if (seenIds.current === null) {
              markSeen(list);
            } else {
              const fresh = list.filter((n) => !seenIds.current!.has(String(n.id)));
              markSeen(list);
              // Newest first is the API order; show oldest of the fresh batch
              // first so a burst reads top-down in arrival order.
              for (const n of [...fresh].reverse()) handleNewNotification(n);
            }
            // Keep the store/badge in sync (same call the UI uses).
            useNotifications.getState().fetchNotifications(username);
          } catch {
            // Notification refresh is best-effort only.
          }
        }
      } finally {
        busy.current = false;
      }
    };

    // Run one tick shortly after login/boot, then on the interval.
    const first = setTimeout(tick, 4000);
    const interval = setInterval(tick, HEARTBEAT_INTERVAL_MS);

    return () => {
      dead.current = true;
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [isLoggedIn, username, logout]);
}
