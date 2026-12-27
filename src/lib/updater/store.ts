"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Updater store (Zustand)
// ═══════════════════════════════════════════════════════════
// The brain of the auto-update system. Holds:
//
//   • the live version (APP_VERSION_DISPLAY reads from here so the
//     splash, Settings and studio status bar always show the right
//     one - replaces the old hardcoded "1.0.0" artifact);
//   • the last-known remote version + when we last saw it;
//   • the current scheduler state (calm / panic / delayed);
//   • the pop-up state machine
//       idle → pendingPrompt → prompt → installing → success / error
//     (the pop-up is what the user actually sees);
//   • whether we're in a context where the prompt may NOT show
//     (inside a game or the studio editor).
//
// The store also owns the scheduler lifecycle: the React layer
// calls `bootUpdater()` ONCE on first paint, and `stopUpdater()`
// never needs to be called (the scheduler self-stops if the page
// unmounts via the cleanup the React layer registers).

import { create } from "zustand";
import { fetchRemoteVersion, type RemoteVersionInfo } from "./github";
import { compareVersions } from "./version";
import { startScheduler, type SchedulerState, type SchedulerHandle } from "./scheduler";
import {
  runInstall,
  restartApp,
  type UpdateManifest,
  type InstallProgress,
  type ProgressCb,
  UpdaterError,
} from "./installer";
import { acquireUpdateGate, isUpdateGateHeld } from "./popup-gate";

// ─── Public types ────────────────────────────────────────────

/** Where the pop-up is right now in its lifecycle. */
export type PopupStage =
  | "idle" // nothing showing
  | "pendingPrompt" // new version detected, waiting for a non-distracting moment
  | "prompt" // the "Update Available" card is open
  | "installing" // the "Installing..." card is open (with a progress bar)
  | "success" // the "Success!" card is open
  | "error"; // the "Oh snap-" card is open

/** What triggered the current prompt (drives which buttons it shows). */
export type PromptContext = "in-app" | "launch";

/** Why the prompt is currently held back (debug only). */
export type HoldReason = "game" | "studio" | null;

export interface ErrorState {
  code: string;
  message: string;
  detail?: string;
  phase: string;
}

export interface UpdaterState {
  // ── live version (read by APP_VERSION_DISPLAY) ──
  liveVersion: string;

  // ── remote version + last contact ──
  remoteVersion: string | null;
  lastCheckAt: number | null;
  lastCheckOk: boolean;
  /** Versions the user has already dismissed with "Not Now". A newer
   *  version than the most recent dismissal re-prompts. */
  dismissedVersions: string[];
  /** The latest version we KNOW exists upstream (cached across panics). */
  knownLatestVersion: string | null;

  // ── scheduler ──
  schedulerState: SchedulerState;
  /** True when a check is currently running (UI hint, not blocking). */
  checking: boolean;

  // ── pop-up ──
  popupStage: PopupStage;
  popupContext: PromptContext;
  popupVersion: string;
  holdReason: HoldReason;
  progress: InstallProgress | null;
  installError: ErrorState | null;
  /** When the install was started (used to render the bar deterministically). */
  installStartedAt: number | null;

  // ── context the React layer feeds us ──
  /** True when the user is in a running game session. */
  inGame: boolean;
  /** True when the user is in the studio editor. */
  inStudio: boolean;
  /** True once on app open (drives launch-context prompt vs in-app prompt). */
  isLaunch: boolean;

  // ── actions ──
  boot: (localVersion: string, opts?: { launch?: boolean }) => void;
  setContext: (ctx: { inGame?: boolean; inStudio?: boolean }) => void;
  setLaunchDone: () => void;
  checkNow: () => Promise<void>;
  showPrompt: () => void;
  dismissPrompt: () => void; // "Not Now" → delayed state
  startInstall: (manifest: UpdateManifest) => Promise<void>;
  cancelInstall: () => void;
  retryInstall: (manifest: UpdateManifest) => Promise<void>;
  restartNow: () => Promise<void>;
  closeSuccess: () => void;
  closeError: () => void;
}

// ─── Singleton scheduler handle (kept outside the store so it
// survives store re-creations and isn't serialized). ───────────
let scheduler: SchedulerHandle | null = null;
let bootLocalVersion = "";
let installAbort: AbortController | null = null;

// ─── Helpers ─────────────────────────────────────────────────

function isDistracting(s: { inGame: boolean; inStudio: boolean }): boolean {
  return s.inGame || s.inStudio;
}

/** Build a manifest from a remote version (for the mock flow). */
function buildManifest(version: string): UpdateManifest {
  // The mock flow uses a synthetic file list so the install UI has
  // something to display ("Updating: index.html" etc.). A real Tauri
  // build replaces this with the GitHub Release's `latest.json`.
  const sample = [
    { path: "index.html", size: 32_000 },
    { path: "_next/static/chunk/main.js", size: 1_200_000 },
    { path: "_next/static/css/app.css", size: 80_000 },
    { path: "manifest.webmanifest", size: 1_500 },
  ];
  const repo = "candreagabriel21-tech/weildbuild-browser";
  return {
    version,
    files: sample.map((f) => ({
      ...f,
      url: `https://cdn.jsdelivr.net/gh/${repo}@v${version}/${f.path}`,
    })),
  };
}

// ─── Store ───────────────────────────────────────────────────

export const useUpdater = create<UpdaterState>((set, get) => ({
  liveVersion: "",
  remoteVersion: null,
  lastCheckAt: null,
  lastCheckOk: false,
  dismissedVersions: [],
  knownLatestVersion: null,
  schedulerState: "calm",
  checking: false,
  popupStage: "idle",
  popupContext: "in-app",
  popupVersion: "",
  holdReason: null,
  progress: null,
  installError: null,
  installStartedAt: null,
  inGame: false,
  inStudio: false,
  isLaunch: false,

  boot: (localVersion, opts) => {
    if (scheduler) return; // idempotent
    bootLocalVersion = localVersion;
    set({ liveVersion: localVersion, isLaunch: opts?.launch ?? false });
    // v1.12: in the Tauri desktop shell, plug the real updater plugin
    // in (so installs actually replace files). On the web this is a
    // no-op and the mock installer stays in place. The import is
    // dynamic so the web bundle doesn't pull Tauri's globals.
    if (typeof window !== "undefined") {
      void import("./tauri-bridge")
        .then(({ plugTauriUpdater }) => plugTauriUpdater())
        .catch(() => {});
    }
    scheduler = startScheduler(async (signal) => {
      await doCheck(set, get, signal);
    });
  },

  setContext: (ctx) => {
    const prev = { inGame: get().inGame, inStudio: get().inStudio };
    const next = { ...prev, ...ctx };
    set(next);
    // Re-evaluate a pending prompt: if we were holding because the
    // user was in a game/studio and now they aren't, fire the prompt.
    if (get().popupStage === "pendingPrompt" && !isDistracting(next)) {
      set({ popupStage: "prompt", holdReason: null });
      acquireUpdateGateForPopup();
    } else if (get().popupStage === "pendingPrompt" && isDistracting(next)) {
      set({ holdReason: next.inGame ? "game" : "studio" });
    }
  },

  setLaunchDone: () => {
    // After the first prompt (or after the launch-context prompt is
    // dismissed / installed), we're in normal in-app mode.
    if (get().isLaunch) set({ isLaunch: false });
  },

  checkNow: async () => {
    if (scheduler) await scheduler.checkNow();
    else {
      // Boot hasn't run yet - do a one-shot check directly.
      await doCheck(set, get, new AbortController().signal);
    }
  },

  showPrompt: () => {
    if (isUpdateGateHeld()) return; // another pop-up owns the screen
    set({ popupStage: "prompt", popupContext: get().isLaunch ? "launch" : "in-app" });
    acquireUpdateGateForPopup();
  },

  dismissPrompt: () => {
    const v = get().popupVersion;
    releaseUpdateGateForPopup();
    set((s) => ({
      popupStage: "idle",
      popupVersion: "",
      dismissedVersions: v ? [...s.dismissedVersions, v] : s.dismissedVersions,
    }));
    // User said "Not Now": enter Delayed (check every 5 min, no prompt).
    if (scheduler) scheduler.setState("delayed");
    set({ schedulerState: "delayed" });
    // After dismissal we're no longer in launch mode.
    set({ isLaunch: false });
  },

  startInstall: async (manifest) => {
    if (get().popupStage === "installing") return; // already installing
    installAbort = new AbortController();
    set({
      popupStage: "installing",
      progress: null,
      installError: null,
      installStartedAt: Date.now(),
    });
    const onProgress: ProgressCb = (p) => {
      set({ progress: p });
    };
    try {
      await runInstall(manifest, onProgress, installAbort.signal);
      set({ popupStage: "success", progress: null });
      playInstallSound(true);
      // Bump the live version so the splash/Settings/studio all show it.
      set({ liveVersion: manifest.version });
    } catch (e) {
      const err = toErrorState(e);
      set({ popupStage: "error", installError: err, progress: null });
      playInstallSound(false);
    } finally {
      installAbort = null;
    }
  },

  cancelInstall: () => {
    if (installAbort) installAbort.abort();
    installAbort = null;
    releaseUpdateGateForPopup();
    set({
      popupStage: "idle",
      progress: null,
      installError: null,
      installStartedAt: null,
      isLaunch: false,
    });
  },

  retryInstall: async (manifest) => {
    // Same as startInstall but from the error card (keep the gate).
    installAbort = new AbortController();
    set({
      popupStage: "installing",
      progress: null,
      installError: null,
      installStartedAt: Date.now(),
    });
    const onProgress: ProgressCb = (p) => set({ progress: p });
    try {
      await runInstall(manifest, onProgress, installAbort.signal);
      set({ popupStage: "success", progress: null });
      playInstallSound(true);
      set({ liveVersion: manifest.version });
    } catch (e) {
      const err = toErrorState(e);
      set({ popupStage: "error", installError: err, progress: null });
      playInstallSound(false);
    } finally {
      installAbort = null;
    }
  },

  restartNow: async () => {
    releaseUpdateGateForPopup();
    try {
      await restartApp();
    } catch {
      // The installer's restart() already falls back to reload().
    }
  },

  closeSuccess: () => {
    releaseUpdateGateForPopup();
    set({
      popupStage: "idle",
      progress: null,
      installError: null,
      installStartedAt: null,
      isLaunch: false,
    });
    // After a successful install the user clicked "Restart later" -
    // we stay calm (they're on the new version now, the next check
    // will confirm "same version" and do nothing).
    if (scheduler) scheduler.setState("calm");
    set({ schedulerState: "calm" });
  },

  closeError: () => {
    releaseUpdateGateForPopup();
    set({
      popupStage: "idle",
      progress: null,
      installError: null,
      installStartedAt: null,
      isLaunch: false,
    });
  },
}));

// ─── Internal: the periodic check ────────────────────────────

async function doCheck(
  set: (fn: Partial<UpdaterState> | ((s: UpdaterState) => Partial<UpdaterState>)) => void,
  get: () => UpdaterState,
  signal: AbortSignal,
): Promise<void> {
  set({ checking: true, schedulerState: scheduler?.state ?? get().schedulerState });
  let info: RemoteVersionInfo;
  try {
    info = await fetchRemoteVersion(signal);
  } catch (e) {
    set({
      checking: false,
      lastCheckAt: Date.now(),
      lastCheckOk: false,
      schedulerState: scheduler?.state ?? get().schedulerState,
    });
    // The scheduler enters panic on its own; we just record the miss.
    // We do NOT auto-open the error pop-up for a check failure - only
    // the *install* flow surfaces errors. A check failure is a
    // transient network blip the user shouldn't be bothered by.
    throw e;
  }

  const remote = info.version;
  const local = bootLocalVersion || get().liveVersion;
  const cmp = compareVersions(local, remote);

  // Decide whether to prompt. We only prompt when:
  //   - remote > local
  //   - the user hasn't already dismissed THIS version
  //   - we're not already showing a pop-up
  // If the user is in a game/studio, the prompt goes into "pending"
  // and fires when they leave.
  const dismissed = get().dismissedVersions;
  const wasDelayed = get().schedulerState === "delayed";
  const isDismissed = dismissed.includes(remote);

  // Scheduler cadence on a successful check (bug 6.4 fix):
  //  - delayed AND the remote version is one the user already
  //    dismissed -> stay delayed (they already said no to it).
  //  - delayed BUT the remote version is NEWER than the dismissed
  //    one (so isDismissed is false) -> return to calm and prompt
  //    (per UPDATER.md section 2: "DELAYED + a NEWER version than
  //    the one they dismissed -> back to CALM, prompt fires").
  //  - otherwise (not delayed) -> calm.
  const nextCadence: SchedulerState =
    wasDelayed && isDismissed ? "delayed" : "calm";
  if (scheduler) scheduler.setState(nextCadence);
  set({
    checking: false,
    remoteVersion: remote,
    knownLatestVersion: remote,
    lastCheckAt: Date.now(),
    lastCheckOk: true,
    schedulerState: scheduler?.state ?? (wasDelayed ? "delayed" : "calm"),
  });

  if (cmp < 0 && !isDismissed && get().popupStage === "idle") {
    // New version! Decide whether to show now or hold.
    queuePrompt(set, get, remote, get().isLaunch ? "launch" : "in-app");
  } else if (cmp > 0) {
    // Local is AHEAD of remote - the user is running a newer build
    // than the public repo has. This is the "version is lower than
    // what WeildBuild has" warning case. We surface it as a tiny
    // toast-like warning, NOT a full pop-up, so it doesn't disrupt
    // gameplay. Implemented as a `pendingPrompt`-style flag the
    // Settings page can render; not promoted to a modal here.
    set({ remoteVersion: remote });
  }
  // cmp === 0: same version, do nothing (per spec).
}

function queuePrompt(
  set: (fn: Partial<UpdaterState> | ((s: UpdaterState) => Partial<UpdaterState>)) => void,
  get: () => UpdaterState,
  remote: string,
  ctx: PromptContext,
): void {
  if (get().popupStage !== "idle") return; // already showing something
  if (isUpdateGateHeld()) {
    // Some other pop-up has the screen. Wait for it to release, then
    // try again.
    return;
  }
  const distracting = isDistracting(get());
  if (distracting) {
    set({
      popupStage: "pendingPrompt",
      popupVersion: remote,
      popupContext: ctx,
      holdReason: get().inGame ? "game" : "studio",
    });
  } else {
    set({
      popupStage: "prompt",
      popupVersion: remote,
      popupContext: ctx,
      holdReason: null,
    });
    acquireUpdateGateForPopup();
  }
}

// ─── Internal: pop-up gate plumbing ──────────────────────────

let gateRelease: (() => void) | null = null;
function acquireUpdateGateForPopup(): void {
  if (gateRelease) return;
  gateRelease = acquireUpdateGate();
}
function releaseUpdateGateForPopup(): void {
  if (gateRelease) {
    gateRelease();
    gateRelease = null;
  }
}

// ─── Internal: error shaping + sounds ────────────────────────

function toErrorState(e: unknown): ErrorState {
  if (e instanceof UpdaterError) {
    return {
      code: e.code,
      message: e.message,
      detail: e.detail,
      phase: e.phase,
    };
  }
  if (e instanceof Error) {
    return { code: "SYS-003", message: "Unexpected internal error.", detail: e.message, phase: "prepare" };
  }
  return { code: "SYS-003", message: "Unexpected internal error.", phase: "prepare" };
}

function playInstallSound(success: boolean): void {
  if (typeof window === "undefined") return;
  // Loaded lazily so the updater module stays importable on the
  // server (no top-level import of the Web-Audio-only sounds lib).
  import("@/lib/sounds")
    .then(({ playSound }) => void playSound(success ? "install_success" : "install_error", 0.7))
    .catch(() => {});
}

// ─── Public helper: live version (for non-React consumers) ───

/**
 * Read the current live version without subscribing. Used by
 * `server-config.ts` to back `APP_VERSION_DISPLAY` so the splash
 * screen, Settings and the studio status bar all show the same
 * number, including the freshly-installed one before reload.
 */
export function getLiveVersion(): string {
  return useUpdater.getState().liveVersion;
}

// Re-exports for the React layer (types only - values come from
// the installer/scheduler/errors modules directly):
export type { UpdateManifest, InstallProgress };
