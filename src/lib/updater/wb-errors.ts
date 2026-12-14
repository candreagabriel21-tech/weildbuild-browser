// ═══════════════════════════════════════════════════════════════════
// WeildBuild - updater error codes & plain-English reasons
// ═══════════════════════════════════════════════════════════════════
// Every failure the update wizard can hit is one of these codes. The
// wizard shows "Error: <code>" + the matching reason the moment the
// failing step runs (never after everything finished).
//
// Groups: UPD = update preparation, NET = internet & server,
// FIL = file operations, SYS = internal operations.

export type WbUpdateErrorCode =
  | "UPD-001" | "UPD-002" | "UPD-003" | "UPD-004" | "UPD-005"
  | "NET-001" | "NET-002" | "NET-003" | "NET-004" | "NET-005"
  | "FIL-001" | "FIL-002" | "FIL-003" | "FIL-004" | "FIL-005"
  | "FIL-006" | "FIL-007" | "FIL-008"
  | "SYS-001" | "SYS-002" | "SYS-003" | "SYS-004" | "SYS-005";

const ERROR_MESSAGES: Record<WbUpdateErrorCode, string> = {
  "UPD-001": "Couldn't check how big the update is.",
  "UPD-002": "Couldn't check available storage.",
  "UPD-003": "Not enough storage available.",
  "UPD-004": "Couldn't retrieve update information.",
  "UPD-005": "Invalid update information.",
  "NET-001": "No internet connection.",
  "NET-002": "Unable to reach server.",
  "NET-003": "Server answered too late.",
  "NET-004": "Server answered but operation couldn't start.",
  "NET-005": "Connection interrupted.",
  "FIL-001": "Couldn't fetch file(s): {FILES}",
  "FIL-002": "Files not found: {FILES}",
  "FIL-003": "Couldn't update file(s): {FILES}",
  "FIL-004": "Couldn't install file(s): {FILES}",
  "FIL-005": "Invalid data type for file: {FILE}",
  "FIL-006": "Couldn't read file: {FILE}",
  "FIL-007": "Couldn't write file: {FILE}",
  "FIL-008": "Couldn't replace file: {FILE}",
  "SYS-001": "Couldn't complete operation ({OP}).",
  "SYS-002": "Operation timed out.",
  "SYS-003": "Unexpected internal error.",
  "SYS-004": "Required permission missing.",
  "SYS-005": "Update process interrupted.",
};

export class WbUpdateError extends Error {
  readonly code: WbUpdateErrorCode;
  /** Failed file names (rendered as "ab…, cd… and N more"). */
  readonly files?: string[];
  /** Operation name for SYS-001 style messages. */
  readonly op?: string;

  constructor(code: WbUpdateErrorCode, opts?: { files?: string[]; op?: string; detail?: string }) {
    super(ERROR_MESSAGES[code] + (opts?.detail ? ` (${opts.detail})` : ""));
    this.name = "WbUpdateError";
    this.code = code;
    this.files = opts?.files;
    this.op = opts?.op;
  }

  /** The reason line shown in the wizard under the error code. */
  reason(): string {
    return renderReason(this.code, this.files, this.op);
  }
}

export function errorMessage(code: WbUpdateErrorCode): string {
  return ERROR_MESSAGES[code];
}

/**
 * Render the reason with the file-list shape the wizard promises:
 * two file names (each capped at 5 characters) + "... and N more".
 */
export function renderReason(code: WbUpdateErrorCode, files?: string[], op?: string): string {
  let msg = ERROR_MESSAGES[code];
  if (msg.includes("{FILES}")) {
    msg = msg.replace("{FILES}", formatFailedFiles(files || []));
  }
  if (msg.includes("{FILE}")) {
    msg = msg.replace("{FILE}", files && files.length > 0 ? capFileName(files[0]) : "?");
  }
  if (msg.includes("{OP}")) {
    msg = msg.replace("{OP}", op || "unknown operation");
  }
  return msg;
}

/** Hard cap for a file name displayed inside a reason line. */
const MAX_FILE_NAME_CHARS = 5;
/** How many failed file names are listed before "and N more". */
const MAX_SHOWN_FILES = 2;

export function capFileName(name: string): string {
  const base = name.split("/").pop() || name;
  if (base.length <= MAX_FILE_NAME_CHARS) return base;
  return base.slice(0, MAX_FILE_NAME_CHARS) + "…";
}

export function formatFailedFiles(files: string[]): string {
  if (files.length === 0) return "?";
  const shown = files.slice(0, MAX_SHOWN_FILES).map(capFileName);
  const rest = files.length - shown.length;
  if (rest > 0) return `${shown.join(", ")} ... and ${rest} more`;
  return shown.join(", ");
}

/** Human byte size: b / kb / mb / gb / tb / pb. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "?";
  const units = ["b", "kb", "mb", "gb", "tb", "pb"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const rounded = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unit]}`;
}
