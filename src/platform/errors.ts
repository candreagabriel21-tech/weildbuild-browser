// WeildBuild client, errors and the global error surface.
// Every failure in the app is an AppError (or becomes one). Nothing is swallowed: the
// platform store shows a toast at once, the console gets the details, and connection /
// session problems open the matching popup. window.onerror and unhandledrejection are wired
// here too, so even a rendering crash is visible instead of a frozen screen.

import { create } from "zustand";

export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly extra: Record<string, unknown>;

  constructor(message: string, code = "client_error", status = 0, extra: Record<string, unknown> = {}) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.extra = extra;
  }

  get isNetwork(): boolean {
    return this.code === "network_error";
  }

  get isSessionExpired(): boolean {
    return this.status === 401 && this.code !== "invalid_credentials";
  }

  get isBanned(): boolean {
    return this.code === "banned" || this.extra.banned === true;
  }

  get isOffline(): boolean {
    return this.code === "bridge_offline" || this.code === "network_error";
  }
}

export function toAppError(e: unknown, fallback = "Something went wrong. Please try again."): AppError {
  if (e instanceof AppError) return e;
  if (e instanceof Error) {
    if (/fetch|network|load failed/i.test(e.message)) return new AppError("Could not reach the WeildBuild server. Check your internet connection.", "network_error");
    return new AppError(e.message, "client_error");
  }
  return new AppError(typeof e === "string" ? e : fallback, "client_error");
}

export type ToastKind = "info" | "success" | "error" | "warning";

export interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  message?: string;
  /** Seconds before it disappears (errors stay longer). */
  duration: number;
}

export type PopupKind = "connection" | "sessionExpired" | "banned" | "welcome" | "letter" | "warning";

export interface PlatformState {
  toasts: Toast[];
  popup: PopupKind | null;
  popupData: Record<string, unknown>;
  /** True while the server cannot be reached (drives the connection popup + retries). */
  connection: "ok" | "checking" | "failed";
  /** Errors seen by the global handlers, newest first (shown in Settings > Diagnostics). */
  errorLog: Array<{ at: string; message: string; source: string }>;
  toast(kind: ToastKind, title: string, message?: string): void;
  dismissToast(id: number): void;
  openPopup(kind: PopupKind, data?: Record<string, unknown>): void;
  closePopup(): void;
  setConnection(state: "ok" | "checking" | "failed"): void;
  logError(source: string, error: unknown): void;
  clearErrorLog(): void;
}

let toastSeq = 1;

export const usePlatform = create<PlatformState>((set, get) => ({
  toasts: [],
  popup: null,
  popupData: {},
  connection: "ok",
  errorLog: [],
  toast: (kind, title, message) => {
    const id = toastSeq++;
    const t: Toast = { id, kind, title, message, duration: kind === "error" ? 7 : 4 };
    set((s) => ({ toasts: [...s.toasts.slice(-2), t] }));
    setTimeout(() => get().dismissToast(id), t.duration * 1000);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  openPopup: (kind, data) => set({ popup: kind, popupData: data || {} }),
  closePopup: () => set({ popup: null, popupData: {} }),
  setConnection: (connection) => set({ connection }),
  logError: (source, error) => {
    const message = error instanceof Error ? `${error.message}${error.stack ? `\n${error.stack.split("\n").slice(1, 4).join("\n")}` : ""}` : String(error);
    if (process.env.NODE_ENV !== "test") console.error(`[wb:${source}]`, error);
    set((s) => ({ errorLog: [{ at: new Date().toISOString(), message, source }, ...s.errorLog].slice(0, 50) }));
  },
  clearErrorLog: () => set({ errorLog: [] }),
}));

/** Report an error from anywhere: toast + log. Never throws. */
export function reportError(source: string, error: unknown, title = "Something went wrong"): void {
  const app = toAppError(error);
  usePlatform.getState().logError(source, app);
  if (app.isOffline) {
    usePlatform.getState().setConnection("failed");
    usePlatform.getState().openPopup("connection", { message: app.message });
    return;
  }
  if (app.isSessionExpired) {
    usePlatform.getState().openPopup("sessionExpired");
    return;
  }
  if (app.isBanned) {
    usePlatform.getState().openPopup("banned", { reason: app.extra.reason ?? app.message });
    return;
  }
  usePlatform.getState().toast("error", title, app.message);
}

let handlersInstalled = false;

/** Install window.onerror / unhandledrejection once (called from the app shell). */
export function installGlobalErrorHandlers(): void {
  if (handlersInstalled || typeof window === "undefined") return;
  handlersInstalled = true;
  window.addEventListener("error", (e) => {
    usePlatform.getState().logError("window.error", e.error || new Error(e.message));
    usePlatform.getState().toast("error", "Unexpected error", e.message);
  });
  window.addEventListener("unhandledrejection", (e) => {
    usePlatform.getState().logError("unhandledrejection", e.reason instanceof Error ? e.reason : new Error(String(e.reason)));
    const app = toAppError(e.reason);
    if (!app.isOffline && !app.isSessionExpired) usePlatform.getState().toast("error", "Unexpected error", app.message);
  });
  window.addEventListener("online", () => usePlatform.getState().setConnection("checking"));
  window.addEventListener("offline", () => {
    usePlatform.getState().setConnection("failed");
    usePlatform.getState().openPopup("connection", { message: "You are offline. Check your internet connection." });
  });
}
