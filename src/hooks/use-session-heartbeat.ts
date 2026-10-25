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
//
// v1.0 (this build):
//   • the user's notification SETTINGS now actually gate the
//     pop-ups: Friend Requests (notify_friends), WeildBuild
//     Updates (notify_games) and the master Toast Messages
//     switch (notify_toasts). Moderation warnings/bans always
//     show (safety); everything muted still lands in the inbox.
//   • "announcement" notifications (the top admin's WeildBuild
//     Update letters) raise the announcement toast; clicking it
//     opens the full letter.
//   • refreshNotificationsNow(): the socket handlers in
//     page.tsx call this instead of raising friend pop-ups
//     themselves - ONE dispatch path, so a friend request can
//     never double-pop (socket + heartbeat) again.

import { useEffect, useRef } from "react";
import { apiFetch, loadSessionToken, useAuth, useNotifications, type NotificationData, type UserData } from "@/lib/store";
import { dispatchModeration, dispatchForceHome, checkBanStatus } from "@/lib/moderation";
import { dispatchSessionExpired } from "@/components/app/SessionExpiredPopup";
import { dispatchAppNotification } from "@/lib/notifications";

const HEARTBEAT_INTERVAL_MS = 20000;

/** The user's pop-up preferences (defaults ON for older servers). */
interface NotifySettings {
  friends: boolean;
  updates: boolean;
  toasts: boolean;
}

function notifySettingsOf(user: UserData | null | undefined): NotifySettings {
  return {
    friends: user ? user.notify_friends !== false : true,
    updates: user ? user.notify_games !== false : true,
    toasts: user ? user.notify_toasts !== false : true,
  };
}

// ─── Module-level refresh hook (one dispatch path for pop-ups) ───
// The heartbeat effect owns the "seen notifications" set; the socket
// handlers in page.tsx need to feed fresh notifications through THE
// SAME path (or friend events would double-pop). The active effect
// registers its tick function here; refreshNotificationsNow() calls
// it (debounced) from anywhere.

let activeTick: (() => void) | null = null;
let pendingRefreshTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Pull the notification list RIGHT NOW (debounced ~300ms so a burst of
 * socket events = one fetch). Fresh rows raise their pop-ups through the
 * heartbeat's settings-aware dispatcher - the single dispatch path.
 */
export function refreshNotificationsNow(): void {
  if (typeof window === "undefined") return;
  if (pendingRefreshTimer) clearTimeout(pendingRefreshTimer);
  pendingRefreshTimer = setTimeout(() => {
    pendingRefreshTimer = null;
    try { activeTick?.(); } catch {}
  }, 300);
}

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
      activeTick = null;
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
      const title = typeof (n as any).title === "string" ? (n as any).title : "";
      // Live settings: what the user has toggled in Settings right now.
      const settings = notifySettingsOf(useAuth.getState().user);

      switch (n.type) {
        case "warning":
          // Old-server fallback for instant warnings: the notification the
          // admin action created IS the warning - raise the real pop-up.
          // (Moderation ALWAYS shows, regardless of notification settings.)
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
          if (!settings.toasts) break;
          dispatchAppNotification({
            kind: "info",
            title: "Welcome back!",
            body: "Your ban was lifted - you can play again.",
            view: "notifications",
          });
          break;
        case "friend_request":
          // Muted when Friend Requests is off OR Toast Messages (master) is
          // off. The request itself still sits in the inbox + friends list.
          if (!settings.friends || !settings.toasts) break;
          dispatchAppNotification({
            kind: "friend_request",
            title: from ? `${from} wants to be your friend` : "New friend request",
            body: "Tap to open your friends list.",
            from,
            view: "friends",
          });
          break;
        case "friend_accepted":
          if (!settings.friends || !settings.toasts) break;
          dispatchAppNotification({
            kind: "friend_accepted",
            title: from ? `You and ${from} are now friends` : "Friend request accepted",
            body: "Tap to open your friends list.",
            from,
            view: "friends",
          });
          break;
        case "welcome":
          // r12: the automatic pink Welcome Letter. It's personal (created
          // with the account), so it pops regardless of the notification
          // settings — a brand-new player shouldn't miss their greeting.
          dispatchAppNotification({
            kind: "welcome",
            title: title || "Welcome to WeildBuild!",
            body: "Tap to read your Welcome Letter.",
            from,
            letter: {
              title: title || "Welcome to WeildBuild!",
              message,
              from: from || "WeildBuild Team",
              kind: "Welcome Letter",
              timestamp: n.timestamp,
            },
          });
          break;
        case "announcement":
          // A WeildBuild Update letter. The pop-up respects the
          // WeildBuild Updates toggle (+ master toast switch); the letter
          // itself always stays available from the inbox.
          if (!settings.updates || !settings.toasts) break;
          dispatchAppNotification({
            kind: "announcement",
            title: title || "WeildBuild Update",
            body: "Tap to read the letter.",
            from,
            letter: {
              title: title || "WeildBuild Update",
              message,
              from: from || "WeildBuild Team",
              // r12: the kind (WeildBuild Update / Announcement / Admin
              // Message / Message / custom) becomes the letter's eyebrow.
              kind: (n as any).kind,
              timestamp: n.timestamp,
            },
          });
          break;
        case "admin_role":
          // You were promoted/demoted - always worth a pop-up. Also refresh
          // the user object so the Admin panel appears/disappears in the
          // sidebar WITHOUT a re-login.
          dispatchAppNotification({
            kind: "info",
            title: "Admin update",
            body: message,
            view: "notifications",
          });
          useAuth.getState().refreshUser().catch(() => {});
          break;
        default:
          if (!settings.toasts) break;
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

    // Expose the tick for refreshNotificationsNow() (single dispatch path).
    const tickFn = () => { void tick(); };
    activeTick = tickFn;

    // Run one tick shortly after login/boot, then on the interval.
    const first = setTimeout(tick, 4000);
    const interval = setInterval(tick, HEARTBEAT_INTERVAL_MS);

    return () => {
      dead.current = true;
      if (activeTick === tickFn) activeTick = null;
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [isLoggedIn, username, logout]);
}
