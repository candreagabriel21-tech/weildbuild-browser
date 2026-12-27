"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Update installer
// ═══════════════════════════════════════════════════════════
// The "backstage" of the install flow. Given a remote version
// manifest, it:
//
//   1. Estimates the update size (sum of changed file sizes).
//   2. Estimates the device's available storage.
//   3. Checks there is enough storage.
//   4. Fetches each changed file.
//   5. Installs each file (in a real desktop app this is the
//      Tauri updater; in a browser it's a mocked/simulated
//      install, since the browser can't replace its own served
//      files).
//
// Each step reports progress through a callback so the UI can show
// "Updating: foo.js" / "Installing: bar.js" with a blue progress
// bar. Each step pauses for at least 0.5s so the user actually sees
// it (per the spec).
//
// Errors are thrown DURING the step that failed (the spec: the
// "not enough storage" error appears while the storage check is
// happening, not after everything was done).

import {
  ERR_FETCH_FILES,
  ERR_FILES_NOT_FOUND,
  ERR_INSTALL_FILES,
  ERR_INVALID_DATA_TYPE,
  ERR_OPERATION_FAILED,
  ERR_SIZE_UNKNOWN,
  ERR_STORAGE_NOT_ENOUGH,
  ERR_STORAGE_UNKNOWN,
  UpdaterError,
  formatBytes,
  type UpdaterPhase,
} from "./errors";

// ─── Remote manifest (what the install is told to do) ─────────
// In the real Tauri flow, this comes from the GitHub Release's
// `latest.json`. In the web/mock flow, the updater store derives
// it from wb-version.json + the repo's file tree. Either way the
// installer only needs this shape.

export interface RemoteFile {
  /** Path relative to the repo root, e.g. "src/app/page.tsx". */
  path: string;
  /** Size of the file in bytes (used for the size estimate). */
  size: number;
  /** URL to fetch the file contents from. */
  url: string;
  /** Optional MIME/type hint for the install step. */
  type?: string;
}

export interface UpdateManifest {
  /** Version this manifest installs. */
  version: string;
  /** Files that changed (or are new) since the user's current version. */
  files: RemoteFile[];
}

// ─── Progress reporting ──────────────────────────────────────

export type StepKind =
  | "estimate_size"
  | "estimate_storage"
  | "storage_check"
  | "fetch" // Updating: <file>
  | "install"; // Installing: <file>

export interface InstallProgress {
  /** Which phase we're in. */
  phase: UpdaterPhase;
  /** Friendly line for the card, e.g. "Updating: src/app/page.tsx". */
  label: string;
  /** 0..1 overall progress across the whole install. */
  progress: number;
  /** The step we're on (for the bar's paused-when-error state). */
  step: StepKind;
  /** Optional byte counts (used by the size/storage steps). */
  bytes?: { have: number; need: number };
  /** The file currently being worked on (for fetch/install steps). */
  file?: string;
}

export type ProgressCb = (p: InstallProgress) => void;

// ─── Tauri bridge (the desktop-only real installer) ──────────

interface TauriUpdater {
  downloadAndInstall: (manifest: UpdateManifest, onProgress: ProgressCb) => Promise<void>;
  restart: () => Promise<void>;
}

let tauriUpdater: TauriUpdater | null = null;

/**
 * Plug in a real installer (used by the Tauri desktop build). When
 * set, `runInstall` defers to it instead of the mock flow. The web
 * build never calls this, so the mock stays in place.
 */
export function setTauriUpdater(u: TauriUpdater | null): void {
  tauriUpdater = u;
}

/** True if a real (Tauri) installer is plugged in. */
export function hasRealInstaller(): boolean {
  return tauriUpdater !== null;
}

// ─── Helpers ─────────────────────────────────────────────────

/** At least this long for each visible step (spec requirement). */
const MIN_STEP_MS = 500;

async function hold(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Available storage estimate. Uses navigator.storage.estimate() when
 * available (Chrome / Edge / Safari 17+); falls back to a generous
 * constant otherwise (the mock flow doesn't actually write files, so
 * the number is informational only).
 */
async function estimateStorage(): Promise<number> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (est && typeof est.quota === "number" && typeof est.usage === "number") {
        // Available ≈ quota − usage, but never below 1 MB so a tight
        // sandbox doesn't show "0 B free" and look broken.
        return Math.max(1_000_000, est.quota - est.usage);
      }
    }
  } catch {
    // fall through to the default
  }
  // 4 GB is a safe "yes, plenty" default for the mock flow.
  return 4 * 1024 * 1024 * 1024;
}

// ─── The mock installer (web / sandbox / dev) ────────────────

async function mockInstall(manifest: UpdateManifest, onProgress: ProgressCb, signal?: AbortSignal): Promise<void> {
  const totalFiles = manifest.files.length;
  const totalBytes = manifest.files.reduce((s, f) => s + (f.size || 0), 0);

  // Abort helper - check at every step boundary so Cancel actually
  // stops the flow instead of letting it run to "Success!" (bug 6.1/6.2).
  const guardAbort = () => {
    if (signal?.aborted) throw ERR_OPERATION_FAILED("install");
  };

  // ── 1) Estimating update size ──
  onProgress({
    phase: "estimate_size",
    label: `Estimating update size: ${formatBytes(totalBytes)}`,
    progress: 0.0,
    step: "estimate_size",
    bytes: { have: 0, need: totalBytes },
  });
  guardAbort();
  await hold(MIN_STEP_MS);
  if (!Number.isFinite(totalBytes) || totalBytes < 0) throw ERR_SIZE_UNKNOWN();

  // ── 2) Estimating available storage ──
  onProgress({
    phase: "estimate_storage",
    label: `Estimating available user storage: ...`,
    progress: 0.08,
    step: "estimate_storage",
  });
  guardAbort();
  await hold(MIN_STEP_MS);
  let avail: number;
  try {
    avail = await estimateStorage();
  } catch {
    throw ERR_STORAGE_UNKNOWN();
  }
  onProgress({
    phase: "estimate_storage",
    label: `Estimating available user storage: ${formatBytes(avail)}`,
    progress: 0.12,
    step: "estimate_storage",
    bytes: { have: avail, need: totalBytes },
  });
  guardAbort();
  await hold(MIN_STEP_MS);

  // ── 3) Storage check ──
  onProgress({
    phase: "storage_check",
    label: `Checking if user has enough storage: ${formatBytes(avail)} / ${formatBytes(totalBytes)}`,
    progress: 0.18,
    step: "storage_check",
    bytes: { have: avail, need: totalBytes },
  });
  guardAbort();
  await hold(MIN_STEP_MS);
  if (avail < totalBytes) {
    throw ERR_STORAGE_NOT_ENOUGH(avail, totalBytes);
  }

  // ── 4) Updating (fetch) ──
  const failedFetch: string[] = [];
  const fetchSpan = 0.4; // 0.20 → 0.60
  for (let i = 0; i < totalFiles; i++) {
    const f = manifest.files[i];
    onProgress({
      phase: "fetch",
      label: `Updating: ${f.path}`,
      progress: 0.2 + (i / Math.max(1, totalFiles)) * fetchSpan,
      step: "fetch",
      file: f.path,
    });
    guardAbort();
    await hold(MIN_STEP_MS);
    // In the mock flow we don't actually download - we just verify
    // the file entry is sane. A real fetch happens inside the Tauri
    // installer; here we let it through.
    if (!f.path || typeof f.path !== "string") {
      throw ERR_INVALID_DATA_TYPE(String(f.path));
    }
    if (!f.url) {
      failedFetch.push(f.path);
    }
  }
  if (failedFetch.length) throw ERR_FETCH_FILES(failedFetch);

  // ── 5) Installing ──
  const failedInstall: string[] = [];
  const installSpan = 0.35; // 0.60 → 0.95
  for (let i = 0; i < totalFiles; i++) {
    const f = manifest.files[i];
    onProgress({
      phase: "install",
      label: `Installing: ${f.path}`,
      progress: 0.6 + (i / Math.max(1, totalFiles)) * installSpan,
      step: "install",
      file: f.path,
    });
    guardAbort();
    await hold(MIN_STEP_MS);
    // The mock "writes" successfully; a real installer would call
    // the OS file API here. We surface FIL-002 if a path looks bad.
    if (!f.path) failedInstall.push(f.path);
  }
  if (failedInstall.length) throw ERR_INSTALL_FILES(failedInstall);

  // ── Done ──
  onProgress({
    phase: "install",
    label: `Update ${manifest.version} complete.`,
    progress: 1.0,
    step: "install",
  });
  guardAbort();
  await hold(MIN_STEP_MS);
}

// ─── Public entry: runInstall ────────────────────────────────

/**
 * Run the full install. Reports progress via `onProgress` (each
 * step visible for ≥0.5s). Throws UpdaterError on the failing
 * step.
 *
 * If a Tauri updater is plugged in (desktop build), we delegate to
 * it; otherwise we run the mock installer so the whole UI flow is
 * exercised even without a desktop shell.
 */
export async function runInstall(
  manifest: UpdateManifest,
  onProgress: ProgressCb,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) throw ERR_OPERATION_FAILED("install");

  // NOTE: we do NOT register a throw-on-abort listener here. A throw
  // inside an event-listener callback is not caught by the surrounding
  // try (listeners run asynchronously, outside the try frame), so it
  // would surface as an unhandled global error and never reach the
  // store's catch. Instead, mockInstall polls signal.aborted at every
  // step boundary via guardAbort() (bug 6.1/6.2 fix).
  if (tauriUpdater) {
    await tauriUpdater.downloadAndInstall(manifest, onProgress);
  } else {
    await mockInstall(manifest, onProgress, signal);
  }
}

/**
 * Restart the app. In a browser this is `location.reload()`. In a
 * Tauri desktop app it asks the updater plugin to relaunch.
 */
export async function restartApp(): Promise<void> {
  if (tauriUpdater) {
    try {
      await tauriUpdater.restart();
      return;
    } catch {
      // Fall through to reload().
    }
  }
  if (typeof window !== "undefined") {
    // Bust the cache so the new build is actually served.
    window.location.reload();
  }
}

export { UpdaterError };
