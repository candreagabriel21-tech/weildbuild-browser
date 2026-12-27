"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Updater error codes
// ═══════════════════════════════════════════════════════════
// Central registry of every error the auto-updater can surface to
// the UI. Errors are thrown *while the action that failed is
// running* (per the spec: a storage error appears during the
// storage check, not after everything was done).
//
// Codes are grouped into four families (matches the spec):
//   UPD-xxx  Update preparation
//   NET-xxx  Internet + server
//   FIL-xxx  File operations
//   SYS-xxx  Internal operations
//
// Each error carries:
//   - code    the human code (UPD-001)
//   - message the short message shown under the code in the
//             "Oh snap-" error card
//   - phase   which install step it belongs to (so the progress
//             bar in the card can be frozen at the right spot)
//
// Only the codes the updater actually throws are defined here -
// the spec's full table is representative; we add the ones we
// genuinely produce. See UPDATER.md for the full list and which
// conditions raise each one.

export type UpdaterPhase =
  | "prepare" // before any install action
  | "estimate_size" // Estimating update size
  | "estimate_storage" // Estimating available storage
  | "storage_check" // Checking if user has enough storage
  | "fetch" // Updating: <file>
  | "install"; // Installing: <file>

export interface UpdaterErrorInit {
  /** Stable code, e.g. "UPD-001". Never localized. */
  code: string;
  /** Short reason line shown in the "Oh snap-" card. */
  message: string;
  /** Which step the bar was on when the error fired. */
  phase: UpdaterPhase;
  /** Optional extra detail (failed file names, sizes). */
  detail?: string;
  /** Whether this error is recoverable by retrying. */
  retryable?: boolean;
}

/**
 * Thrown by the installer / checker and caught by the store, which
 * forwards it to the UI as the error state of the update card.
 */
export class UpdaterError extends Error {
  readonly code: string;
  readonly phase: UpdaterPhase;
  readonly detail?: string;
  readonly retryable: boolean;

  constructor(init: UpdaterErrorInit) {
    super(`[${init.code}] ${init.message}`);
    this.name = "UpdaterError";
    this.code = init.code;
    this.phase = init.phase;
    this.detail = init.detail;
    this.retryable = init.retryable ?? false;
    // Preserve the original stack on V8
    if (typeof (Error as any).captureStackTrace === "function") {
      (Error as any).captureStackTrace(this, UpdaterError);
    }
  }
}

// ─── 1. Update preparation ──────────────────────────────────

export const ERR_SIZE_UNKNOWN = (detail?: string) =>
  new UpdaterError({
    code: "UPD-001",
    message: "Couldn't check how big the update is.",
    phase: "estimate_size",
    detail,
    retryable: true,
  });

export const ERR_STORAGE_UNKNOWN = (detail?: string) =>
  new UpdaterError({
    code: "UPD-002",
    message: "Couldn't check available storage.",
    phase: "estimate_storage",
    detail,
    retryable: true,
  });

export const ERR_STORAGE_NOT_ENOUGH = (have: number, need: number) =>
  new UpdaterError({
    code: "UPD-003",
    message: "Not enough storage available.",
    phase: "storage_check",
    detail: `Need ${formatBytes(need)} but only ${formatBytes(have)} free.`,
    retryable: false,
  });

export const ERR_UPDATE_INFO = () =>
  new UpdaterError({
    code: "UPD-004",
    message: "Couldn't retrieve update information.",
    phase: "prepare",
    retryable: true,
  });

export const ERR_UPDATE_INFO_INVALID = (detail?: string) =>
  new UpdaterError({
    code: "UPD-005",
    message: "Invalid update information.",
    phase: "prepare",
    detail,
    retryable: false,
  });

// ─── 2. Internet and server ─────────────────────────────────

export const ERR_NO_INTERNET = () =>
  new UpdaterError({
    code: "NET-001",
    message: "No internet connection.",
    phase: "fetch",
    retryable: true,
  });

export const ERR_SERVER_UNREACHABLE = () =>
  new UpdaterError({
    code: "NET-002",
    message: "Unable to reach server.",
    phase: "fetch",
    retryable: true,
  });

export const ERR_SERVER_TIMEOUT = () =>
  new UpdaterError({
    code: "NET-003",
    message: "Server answered too late.",
    phase: "fetch",
    retryable: true,
  });

export const ERR_OPERATION_TIMEOUT = (opName: string) =>
  new UpdaterError({
    code: "SYS-002",
    message: `Couldn't complete operation (${opName}).`,
    phase: "prepare",
    detail: "Operation timed out.",
    retryable: true,
  });

// ─── 3. File operations ─────────────────────────────────────

export const ERR_FETCH_FILES = (files: string[]) =>
  new UpdaterError({
    code: "FIL-001",
    message: "Couldn't fetch file(s): " + truncateFileList(files) + ".",
    phase: "fetch",
    detail: files.join(", "),
    retryable: true,
  });

export const ERR_FILES_NOT_FOUND = (files: string[]) =>
  new UpdaterError({
    code: "FIL-002",
    message: "Files not found: " + truncateFileList(files) + ".",
    phase: "fetch",
    detail: files.join(", "),
    retryable: true,
  });

export const ERR_UPDATE_FILES = (files: string[]) =>
  new UpdaterError({
    code: "FIL-003",
    message: "Couldn't update file(s): " + truncateFileList(files) + ".",
    phase: "fetch",
    detail: files.join(", "),
    retryable: true,
  });

export const ERR_INSTALL_FILES = (files: string[]) =>
  new UpdaterError({
    code: "FIL-004",
    message: "Couldn't install file(s): " + truncateFileList(files) + ".",
    phase: "install",
    detail: files.join(", "),
    retryable: true,
  });

export const ERR_INVALID_DATA_TYPE = (file: string) =>
  new UpdaterError({
    code: "FIL-005",
    message: `Invalid data type for file: ${file}.`,
    phase: "install",
    detail: file,
    retryable: false,
  });

// ─── 4. Internal operations ──────────────────────────────────

export const ERR_OPERATION_FAILED = (opName: string) =>
  new UpdaterError({
    code: "SYS-001",
    message: `Couldn't complete operation (${opName}).`,
    phase: "prepare",
    retryable: true,
  });

export const ERR_INTERNAL = (detail?: string) =>
  new UpdaterError({
    code: "SYS-003",
    message: "Unexpected internal error.",
    phase: "prepare",
    detail,
    retryable: true,
  });

// ─── helpers ────────────────────────────────────────────────

/**
 * Truncate a file list to the spec format: up to two names (each
 * truncated to at most 5 characters), then "and N more" for the
 * rest. Examples:
 *   ["index.js"]
 *     -> "index.js"
 *   ["index.js","app.js"]
 *     -> "index.js, app.js"
 *   ["index.js","app.js","foo.js","bar.js"]
 *     -> "index.js, app.js and 2 more"
 *   ["verylongfilename.js"]
 *     -> "veryl... .js"
 */
export function truncateFileList(files: string[]): string {
  const MAX_NAME = 5;
  const shrink = (name: string): string => {
    if (name.length <= MAX_NAME) return name;
    // Keep the extension if there is one so the user still knows
    // roughly what kind of file it is.
    const dot = name.lastIndexOf(".");
    if (dot > 0 && name.length - dot <= MAX_NAME) {
      return name.slice(0, MAX_NAME - (name.length - dot) - 1) + "…" + name.slice(dot);
    }
    return name.slice(0, MAX_NAME) + "…";
  };
  const shown = files.slice(0, 2).map(shrink);
  const rest = files.length - shown.length;
  if (rest <= 0) return shown.join(", ");
  return shown.join(", ") + ` and ${rest} more`;
}

/** Format a byte count as a human-readable string (B/KB/MB/GB/TB/PB). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  // 0 decimals for the smallest unit, 1 otherwise (matches the
  // spec's "(b/kb/mb/gb)" style - short and approximate).
  return `${i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}
