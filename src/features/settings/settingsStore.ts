// WeildBuild client, feature: settings (store).
// Two kinds of settings: device-local visual preferences (theme, animations, nav position,
// volume, mobile controls) that apply immediately, and account settings (description,
// profile visibility, notification switches) that are saved to the server.

import { create } from "zustand";
import { api } from "@/platform/api";
import { AppError, reportError } from "@/platform/errors";
import { local } from "@/platform/storage";
import { useAuth, type UserData } from "@/features/auth/authStore";

export interface VisualSettings {
  dark_mode: boolean;
  ui_scale: number;
  animations: boolean;
  reduce_motion: boolean;
  sidebar_position: "left" | "right" | "top" | "bottom";
  volume: number; // 0..1
  mobile_controls: "joystick" | "dpad";
  look_sensitivity: number; // 0.2..3
  shadows: boolean;
  render_distance: number; // studs
  max_dpr: number;
  show_hp_bars: boolean;
}

export const DEFAULT_VISUAL: VisualSettings = {
  dark_mode: false,
  ui_scale: 1,
  animations: true,
  reduce_motion: false,
  sidebar_position: "top",
  volume: 0.7,
  mobile_controls: "joystick",
  look_sensitivity: 1,
  shadows: true,
  render_distance: 320,
  max_dpr: 2,
  show_hp_bars: true,
};

/** Apply visual settings to the document. Safe to call before React renders. */
export function applyVisualSettings(v: Partial<VisualSettings>): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (v.dark_mode === true) root.removeAttribute("data-theme");
  else if (v.dark_mode === false) root.setAttribute("data-theme", "light");
  if (typeof v.ui_scale === "number") root.style.setProperty("--wb-ui-scale", String(Math.min(2, Math.max(0.6, v.ui_scale))));
  if (typeof v.reduce_motion === "boolean") root.dataset.reduceMotion = v.reduce_motion ? "1" : "0";
}

interface SettingsState {
  visual: VisualSettings;
  saving: boolean;
  setVisual(patch: Partial<VisualSettings>): void;
  /** Save account settings (description, visibility, notification switches, avatar, visual_settings). */
  saveAccount(patch: Partial<Pick<UserData, "description" | "profile_visible" | "notify_friends" | "notify_games" | "notify_toasts" | "avatar" | "language" | "visual_settings">>): Promise<string | null>;
  changePassword(oldPassword: string, newPassword: string, endOtherSessions: boolean): Promise<string | null>;
}

export const useSettings = create<SettingsState>((set, get) => ({
  visual: { ...DEFAULT_VISUAL, ...local.loadVisual() },
  saving: false,
  setVisual: (patch) => {
    const visual = { ...get().visual, ...patch };
    set({ visual });
    local.saveVisual(visual);
    applyVisualSettings(visual);
  },
  saveAccount: async (patch) => {
    set({ saving: true });
    try {
      const r = await api.request<{ user: UserData }>("/users", { method: "PUT", body: patch });
      useAuth.getState().setUser(r.user);
      return null;
    } catch (e) {
      const msg = e instanceof AppError ? e.message : "Could not save your settings.";
      reportError("settings.saveAccount", e, "Could not save settings");
      return msg;
    } finally {
      set({ saving: false });
    }
  },
  changePassword: async (oldPassword, newPassword, endOtherSessions) => {
    try {
      const r = await api.request<{ sessionToken: string }>("/auth", { method: "POST", body: { action: "changePassword", oldPassword, newPassword, endOtherSessions } });
      api.setToken(r.sessionToken);
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : "Could not change the password.";
    }
  },
}));
