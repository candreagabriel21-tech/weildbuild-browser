// WeildBuild client, local storage.
// Session ticket, cached user and device settings live in localStorage. Every read is
// defensive (a damaged value never crashes the app) and every write is wrapped.

import type { VisualSettings } from "@/features/settings/settingsStore";

const KEYS = {
  session: "weildbuild_session",
  user: "weildbuild_user",
  visual: "wb-visual-settings-v2",
  editor: "wb-editor-settings-v1",
  sidebar: "wb-sidebar-position",
  guestNumber: "wb-guest-number",
  desktopNotifications: "wb-desktop-notifications",
} as const;

function read<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function readText(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeText(key: string, text: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, text);
  } catch {
    // storage blocked: the session lasts only for this tab
  }
}

function write(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked: the app keeps working, nothing persists
  }
}

function remove(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export const local = {
  // session ticket
  loadSessionToken(): string | null {
    const t = readText(KEYS.session);
    return t && t.startsWith("eyJ") ? t : null;
  },
  saveSessionToken(token: string): void {
    // Stored as plain text: loadSessionToken reads it raw and checks it looks like a JWT.
    writeText(KEYS.session, token);
  },
  clearSessionToken(): void {
    remove(KEYS.session);
  },

  // cached user (so the lobby can render before the first network answer)
  loadUser<T>(): T | null {
    return read<T | null>(KEYS.user, null);
  },
  saveUser(user: unknown): void {
    write(KEYS.user, user);
  },
  clearUser(): void {
    remove(KEYS.user);
  },

  // device settings
  loadVisual(): Partial<VisualSettings> {
    return read(KEYS.visual, {});
  },
  saveVisual(v: VisualSettings): void {
    write(KEYS.visual, v);
  },
  loadSidebar(): string {
    return readText(KEYS.sidebar) || "top";
  },
  saveSidebar(pos: string): void {
    write(KEYS.sidebar, pos);
  },
  loadEditor<T>(fallback: T): T {
    return read(KEYS.editor, fallback);
  },
  saveEditor(v: unknown): void {
    write(KEYS.editor, v);
  },
  loadGuestNumber(): string | null {
    return readText(KEYS.guestNumber);
  },
  saveGuestNumber(n: string): void {
    write(KEYS.guestNumber, n);
  },
  loadDesktopNotifications(): boolean {
    return read(KEYS.desktopNotifications, false);
  },
  saveDesktopNotifications(on: boolean): void {
    write(KEYS.desktopNotifications, on);
  },
};
