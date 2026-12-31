// WeildBuild client, feature: app shell (store).
// Which view is open (mirrored into the URL so refresh/back/forward work), which game is
// being edited or played, and the one-time boot sequence.

import { create } from "zustand";
import { applyVisualSettings, useSettings } from "@/features/settings/settingsStore";
import { useAuth, bindRealtimeToAuth } from "@/features/auth/authStore";
import { bindSocialToRealtime, useSocial } from "@/features/social/socialStore";
import { bindNotificationsToRealtime, useNotifications } from "@/features/notifications/notificationsStore";
import { useGames } from "@/features/lobby/gamesStore";
import { useAvatar } from "@/features/avatar/avatarStore";
import { realtime } from "@/platform/realtime";
import { APP_VERSION } from "@/platform/config";
import { versionBelow } from "@/platform/version";
import { usePlatform } from "@/platform/errors";
import { fetchJson } from "@/platform/api";

export type View = "lobby" | "avatar" | "create" | "social" | "notifications" | "settings" | "admin";

export const VIEWS: View[] = ["lobby", "avatar", "create", "social", "notifications", "settings"];

interface ShellState {
  view: View;
  /** Game being edited in the studio (null = new world). */
  editGameId: string | null;
  booted: boolean;
  versionGate: { latest: string; minimum: string; maintenance: boolean } | null;
  /** Set when the app must not be used: the server is in maintenance or this client is too old. */
  block: { title: string; message: string } | null;
  open(view: View): void;
  edit(gameId: string | null): void;
  boot(): Promise<void>;
  readUrl(): void;
}

function viewFromUrl(): { view: View; edit: string | null } {
  if (typeof window === "undefined") return { view: "lobby", edit: null };
  const p = new URLSearchParams(window.location.search);
  const v = p.get("view") as View | null;
  const edit = p.get("edit");
  const view = v && (VIEWS as string[]).includes(v) ? v : edit ? "create" : "lobby";
  return { view, edit };
}

export const useShell = create<ShellState>((set, get) => ({
  view: "lobby",
  editGameId: null,
  booted: false,
  versionGate: null,
  block: null,
  open: (view) => {
    set({ view });
    if (typeof window !== "undefined") {
      const p = new URLSearchParams(window.location.search);
      if (view === "lobby") p.delete("view");
      else p.set("view", view);
      if (view !== "create") p.delete("edit");
      window.history.replaceState(null, "", `${window.location.pathname}${p.toString() ? `?${p}` : ""}`);
    }
  },
  edit: (gameId) => {
    set({ editGameId: gameId, view: "create" });
    if (typeof window !== "undefined") {
      const p = new URLSearchParams(window.location.search);
      p.set("view", "create");
      if (gameId) p.set("edit", gameId);
      else p.delete("edit");
      window.history.replaceState(null, "", `${window.location.pathname}?${p}`);
    }
  },
  readUrl: () => {
    const { view, edit } = viewFromUrl();
    set({ view, editGameId: edit });
  },
  boot: async () => {
    if (get().booted || typeof window === "undefined") return;
    set({ booted: true });
    applyVisualSettings(useSettings.getState().visual);
    get().readUrl();
    window.addEventListener("popstate", () => get().readUrl());

    bindRealtimeToAuth();
    bindSocialToRealtime();
    bindNotificationsToRealtime();
    // Moderation / revocation pushes apply to whoever is signed in at that moment.
    realtime.on("moderation:warning", (p) => usePlatform.getState().openPopup("warning", p as Record<string, unknown>));
    realtime.on("moderation:banned", (p) => usePlatform.getState().openPopup("banned", p as Record<string, unknown>));
    realtime.on("auth:revoked", () => {
      useAuth.getState().clear();
      usePlatform.getState().openPopup("sessionExpired");
    });
    realtime.on("announcement:new", (p) => {
      const user = useAuth.getState().user;
      if (user && !user.notify_games) return;
      usePlatform.getState().openPopup("letter", p as Record<string, unknown>);
    });
    realtime.on("game:invite", () => void useNotifications.getState().load());

    await useAuth.getState().refresh();
    const user = useAuth.getState().user;
    if (user) {
      await Promise.all([useGames.getState().fetch(true), useNotifications.getState().load(), useSocial.getState().load(), useAvatar.getState().load()]);
    }
    // Version gate: a failure to reach /version never blocks the app, but a real answer is enforced.
    fetchJson<{ latest: string; minimum: string; maintenance: boolean }>("/version", 8000)
      .then((v) => {
        if (v.maintenance) set({ versionGate: v, block: { title: "WeildBuild is under maintenance", message: "The team is working on the servers. Please come back in a few minutes." } });
        else if (versionBelow(APP_VERSION, v.minimum)) set({ versionGate: v, block: { title: "Please update WeildBuild", message: `This copy (${APP_VERSION}) is older than the server requires (${v.minimum}). Reload the page to get the latest version.` } });
        else set({ versionGate: v, block: null });
      })
      .catch(() => undefined);
  },
}));
