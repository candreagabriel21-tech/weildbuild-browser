// WeildBuild client, feature: authentication (store).
// Who is signed in, and the actions that change that. The server is asked on every boot;
// the cached user is only used to render something while that answer travels.

import { create } from "zustand";
import { api } from "@/platform/api";
import { AppError, usePlatform } from "@/platform/errors";
import { local } from "@/platform/storage";
import { realtime } from "@/platform/realtime";

export interface UserData {
  username: string;
  avatar: { skin?: string; face?: string | null; shirt?: string | null; left_leg?: string | null; right_leg?: string | null };
  webuy: number;
  items_owned: string[];
  friends: string[];
  friend_requests: string[];
  sent_requests: string[];
  blocked_users: string[];
  description: string;
  admin_role: "none" | "admin" | "top_admin";
  is_guest: boolean;
  banned: { is_banned: boolean; reason: string; until?: string };
  created: string;
  last_login: string;
  profile_visible: boolean;
  notify_friends: boolean;
  notify_purchases: boolean;
  notify_games: boolean;
  notify_toasts: boolean;
  visual_settings: Record<string, unknown>;
  language: string;
  user_key: string | null;
}

interface AuthReply {
  success: boolean;
  user: UserData;
  sessionToken: string;
}

export interface AuthState {
  user: UserData | null;
  /** True until the first session check of this page load answered. */
  ready: boolean;
  login(username: string, password: string): Promise<{ ok: true } | { ok: false; error: string; banned?: boolean; reason?: string }>;
  register(username: string, password: string): Promise<{ ok: true } | { ok: false; error: string }>;
  loginAsGuest(): Promise<{ ok: true } | { ok: false; error: string }>;
  logout(): Promise<void>;
  /** Ask the server who we are; updates or clears the session. */
  refresh(): Promise<void>;
  setUser(user: UserData): void;
  clear(): void;
}

function failure(e: unknown): { ok: false; error: string; banned?: boolean; reason?: string } {
  const app = e instanceof AppError ? e : new AppError(String(e), "client_error");
  return { ok: false, error: app.message, banned: app.isBanned || undefined, reason: typeof app.extra.reason === "string" ? app.extra.reason : undefined };
}

function applyReply(reply: AuthReply): UserData {
  api.setToken(reply.sessionToken);
  local.saveUser(reply.user);
  return reply.user;
}

export const useAuth = create<AuthState>((set, get) => ({
  user: null,
  ready: false,
  login: async (username, password) => {
    try {
      const r = await api.request<AuthReply>("/auth", { method: "POST", body: { action: "login", username: username.trim(), password }, token: null });
      set({ user: applyReply(r), ready: true });
      return { ok: true };
    } catch (e) {
      return failure(e);
    }
  },
  register: async (username, password) => {
    try {
      const r = await api.request<AuthReply>("/auth", { method: "POST", body: { action: "register", username: username.trim(), password }, token: null });
      set({ user: applyReply(r), ready: true });
      usePlatform.getState().openPopup("welcome", { username: r.user.username });
      return { ok: true };
    } catch (e) {
      return failure(e);
    }
  },
  loginAsGuest: async () => {
    try {
      const r = await api.request<AuthReply>("/auth", { method: "POST", body: { action: "guest", number: local.loadGuestNumber() || undefined }, token: null });
      local.saveGuestNumber(r.user.username.replace(/^Guest-/, ""));
      set({ user: applyReply(r), ready: true });
      return { ok: true };
    } catch (e) {
      return failure(e);
    }
  },
  logout: async () => {
    try {
      await api.request("/auth", { method: "POST", body: { action: "logout" } });
    } catch {
      // the ticket is dropped locally either way
    }
    get().clear();
  },
  refresh: async () => {
    const token = local.loadSessionToken();
    if (!token) {
      set({ user: null, ready: true });
      return;
    }
    try {
      const me = await api.request<{ authenticated: boolean; username: string | null }>("/auth", { token });
      if (!me.authenticated || !me.username) {
        get().clear();
        return;
      }
      const user = await api.request<UserData>(`/users?username=${encodeURIComponent(me.username)}`, { token });
      api.setToken(token);
      local.saveUser(user);
      set({ user, ready: true });
    } catch (e) {
      // Network trouble: keep the cached user so the UI still renders; the popup explains.
      if (!(e instanceof AppError && e.isNetwork)) get().clear();
      set({ user: local.loadUser<UserData>(), ready: true });
    }
  },
  setUser: (user) => {
    local.saveUser(user);
    set({ user });
  },
  clear: () => {
    api.setToken(null);
    local.clearUser();
    realtime.disconnect();
    set({ user: null, ready: true });
  },
}));

/** Connect the socket whenever a user is signed in; disconnect otherwise. Call once from the shell. */
export function bindRealtimeToAuth(): () => void {
  let last = "";
  const apply = (): void => {
    const user = useAuth.getState().user;
    const token = local.loadSessionToken();
    const key = user ? `${user.username}:${token}` : "";
    if (key === last) return;
    last = key;
    realtime.connect(token, user?.username ?? null);
  };
  apply();
  return useAuth.subscribe(apply);
}
