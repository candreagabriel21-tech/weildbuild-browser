// WeildBuild client, feature: notifications (inbox store).
// Letters, friend requests, invites and moderation notices. The server pushes
// `notifications:changed` whenever something lands; the unread badge updates at once.

import { create } from "zustand";
import { api } from "@/platform/api";
import { reportError } from "@/platform/errors";
import { realtime } from "@/platform/realtime";
import { useAuth } from "@/features/auth/authStore";

export interface Notification {
  id: string;
  type: "welcome" | "friend_request" | "friend_accept" | "game_invite" | "announcement" | "moderation" | string;
  title: string;
  category: string;
  message: string;
  game_id: string;
  instance_id: string;
  from_user: string;
  read: boolean;
  timestamp: string;
}

interface NotificationsState {
  items: Notification[];
  unread: number;
  loaded: boolean;
  load(): Promise<void>;
  markRead(): Promise<void>;
  setAll(items: Notification[]): void;
}

export const useNotifications = create<NotificationsState>((set) => ({
  items: [],
  unread: 0,
  loaded: false,
  load: async () => {
    const user = useAuth.getState().user;
    if (!user || user.is_guest) {
      set({ items: [], unread: 0, loaded: true });
      return;
    }
    try {
      const r = await api.request<{ notifications: Notification[]; unread: number }>("/notifications");
      set({ items: r.notifications, unread: r.unread, loaded: true });
    } catch (e) {
      reportError("notifications.load", e, "Could not load notifications");
    }
  },
  markRead: async () => {
    // Guests have no notifications, and there is nothing to do when nothing is unread.
    const user = useAuth.getState().user;
    if (!user || user.is_guest || useNotifications.getState().unread === 0) return;
    set((s) => ({ items: s.items.map((n) => ({ ...n, read: true })), unread: 0 }));
    try {
      await api.request("/notifications", { method: "POST", body: { action: "markRead" } });
    } catch (e) {
      reportError("notifications.markRead", e, "Could not mark notifications as read");
    }
  },
  setAll: (items) => set({ items, unread: items.filter((n) => !n.read).length, loaded: true }),
}));

export function bindNotificationsToRealtime(): () => void {
  const off = realtime.on("notifications:changed", () => {
    void useNotifications.getState().load();
  });
  return off;
}
