// ═══════════════════════════════════════════════════════════
// WeildBuild - In-app notifications (messages & friends)
// ═══════════════════════════════════════════════════════════
// "Get notifications when someone messages you":
//   • A TINY pop-up appears anywhere in the app - including inside a
//     running game - when a DM, friend request or friend acceptance
//     arrives (NotificationPopup.tsx renders it).
//   • A REAL system notification (Windows/macOS/Android toast) fires at
//     the same time via the web Notification API. In the desktop exe
//     (Electron) and on the website this shows a native OS notification
//     even when the window is minimized. Permission is requested from
//     Settings (one tap) - or from the tiny pop-up itself the first
//     time a message arrives.
//
// Everything is driven by window events so any part of the app (socket
// handlers, the session heartbeat, future features) can raise a
// notification without React context.

// ─── Tiny pop-up event ───

export type NotifyKind = "dm" | "friend_request" | "friend_accepted" | "info";

export interface AppNotification {
  kind: NotifyKind;
  /** Short bold line, e.g. "New message from Ada". */
  title: string;
  /** One-line detail, e.g. the message preview. */
  body?: string;
  /** Who it is from (username) - used for the avatar chip. */
  from?: string;
  /** Where to go when the pop-up is clicked. */
  view?: "friends" | "notifications";
}

/** Window event carrying a notification to the tiny pop-up. */
export const WB_NOTIFY_EVENT = "wb:notify";

/** Raise the tiny in-app pop-up (and the system notification). */
export function dispatchAppNotification(n: AppNotification): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<AppNotification>(WB_NOTIFY_EVENT, { detail: n }));
}

// ─── System (web) notifications ───

export function webNotificationsSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export function webNotificationPermission(): NotificationPermission | "unsupported" {
  if (!webNotificationsSupported()) return "unsupported";
  return Notification.permission;
}

/**
 * Ask the browser for notification permission. MUST be called from a user
 * gesture (button click) - browsers ignore/deny prompts without one.
 * In the Electron desktop app the permission is already granted, so this
 * is a no-op that reports "granted".
 */
export function requestWebNotificationPermission(): Promise<NotificationPermission | "unsupported"> {
  if (!webNotificationsSupported()) return Promise.resolve("unsupported");
  if (Notification.permission !== "default") return Promise.resolve(Notification.permission);
  return Notification.requestPermission().catch(() => Notification.permission as NotificationPermission);
}

/**
 * Fire a native OS notification if the user allowed it. Tagged so the same
 * sender collapses into one OS notification instead of stacking.
 */
export function maybeShowWebNotification(title: string, body: string, tag: string): void {
  if (!webNotificationsSupported() || Notification.permission !== "granted") return;
  try {
    const n = new Notification(title, {
      body,
      tag,
      icon: "/logos/icon-192.png",
      silent: false,
    });
    // Focus our window when the user clicks the OS notification.
    n.onclick = () => {
      try { window.focus(); } catch {}
      n.close();
    };
  } catch {
    // Some platforms throw on the icon path or in certain contexts - never
    // let a notification failure break anything.
  }
}
