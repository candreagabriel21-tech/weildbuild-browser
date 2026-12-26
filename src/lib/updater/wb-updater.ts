"use client";

// ═══════════════════════════════════════════════════════════════════
// WeildBuild - self-updater engine (wb-version.json)
// ═══════════════════════════════════════════════════════════════════
// One singleton that owns every version check and every update.
//
// Check schedule (NEVER more than one check in flight at a time):
//   • once the moment the app is opened
//   • CALM    - every 2 minutes  (normal running state)
//   • PANIC   - every 1 minute   (the last check could not reach the
//                                file on GitHub - retry until it can)
//   • DELAYED - every 5 minutes  (the player pressed "Not Now"; the
//                                update popup is NOT shown again for
//                                the same version, checks continue)
//
// A failed check never stops the player: no splash blocking, no
// destructive action - just go to PANIC and keep retrying quietly.
//
// The remote file is wb-version.json at
//   https://github.com/candreagabriel21-tech/weildbuild-browser
// containing a single line, e.g.  version = "1.0.0"
// (a JSON {"version":"..."} body is accepted too).
//
// Comparison rules:
//   remote > local  -> "update available" flow (prompt, install...)
//   remote == local -> do nothing, continue as if nothing happened
//   remote < local  -> warning (the GitHub copy is OLDER than this app)
//
// The install pipeline streams per-step progress events that the
// UpdatePopup UI renders; each step is described in plain English and
// errors surface WHILE the failing step is running.
//
// Transports (how files are actually fetched & applied):
//   • web    - GitHub raw downloads into Cache Storage, activated by
//              the tiny /wb-sw.js service worker, restart = reload
//   • tauri  - the desktop shell's Rust commands (files on disk)
//   • bridge - the Android app's JavascriptInterface (files in app
//              storage) - same wizard UI everywhere

import { APP_VERSION } from "@/lib/server-config";
import {
  WbUpdateError,
  type WbUpdateErrorCode,
  formatBytes,
} from "./wb-errors";

// ─── GitHub sources ───
// v1.2.1 security fix: localStorage "wb-version-url" used to override the
// raw-file base for the whole update pipeline. Any script running in the
// origin could point every update download at an attacker's server (and the
// service worker then served those files for all same-origin GETs). The
// override is GONE - the constant below is the ONLY update source now.
export const WB_VERSION_REPO_RAW =
  "https://raw.githubusercontent.com/candreagabriel21-tech/weildbuild-browser/main";
const WB_VERSION_FILE = "wb-version.json";
const WB_FILES_FILE = "wb-files.json";

// ─── Check cadence (ms) ───
export const CALM_INTERVAL_MS = 2 * 60 * 1000;
export const PANIC_INTERVAL_MS = 1 * 60 * 1000;
export const DELAYED_INTERVAL_MS = 5 * 60 * 1000;
/** Anything on GitHub taking longer than this is "answered too late". */
const SERVER_TIMEOUT_MS = 2 * 60 * 1000;

// ─── Updater states ───
export type WbUpdateState = "calm" | "panic" | "delayed";

// ─── Events the UI (and anything else) listens to ───
export const WB_UPDATE_EVENTS = {
  status: "wb:update-status",
  available: "wb:update-available",
  warning: "wb:update-warning",
  progress: "wb:update-progress",
  error: "wb:update-error",
  success: "wb:update-success",
  popupOpen: "wb:update-popup-open",
  popupClosed: "wb:update-popup-closed",
} as const;

export interface WbUpdateAvailableDetail {
  remote: string;
  local: string;
  /** "startup" = seen when the app was opened; "runtime" = while running. */
  origin: "startup" | "runtime";
}

export interface WbUpdateProgressDetail {
  phase: "size" | "storage" | "check" | "download" | "install" | "done";
  /** Plain-English action line, e.g. "Updating: main.js". */
  action: string;
  /** 0..1 progress inside the current phase (download phase only). */
  ratio?: number;
}

export interface WbUpdateErrorDetail {
  code: WbUpdateErrorCode;
  reason: string;
}

// ─── App context (is the player busy?) ───
export interface WbAppContext {
  /** A game is running (full-screen player, including Test Play). */
  inGame: boolean;
  /** Inside the studio editor (WeildCreate / studio route). */
  inStudio: boolean;
}

let appContext: WbAppContext = { inGame: false, inStudio: false };

/** page.tsx (and the studio route) report where the player is. */
export function reportWbAppContext(ctx: Partial<WbAppContext>): void {
  appContext = { ...appContext, ...ctx };
  maybeRevealPendingUpdate();
}

export function getWbAppContext(): WbAppContext {
  return { ...appContext };
}

function playerIsBusy(): boolean {
  return appContext.inGame || appContext.inStudio;
}

// ─── Live version store (shown everywhere a version is displayed) ───

const INSTALLED_VERSION_KEY = "wb-installed-version";
const POSTPONED_VERSION_KEY = "wb-postponed-version";

type VersionListener = (version: string) => void;
const versionListeners = new Set<VersionListener>();
let liveVersion: string | null = null;

/** The version this installation currently runs (own + applied updates). */
export function getInstalledVersion(): string {
  if (liveVersion) return liveVersion;
  try {
    const stored = localStorage.getItem(INSTALLED_VERSION_KEY);
    if (stored && /^\d+\.\d+\.\d+$/.test(stored)) {
      liveVersion = stored;
      return liveVersion;
    }
  } catch {}
  liveVersion = APP_VERSION;
  return liveVersion;
}

function setInstalledVersion(version: string): void {
  liveVersion = version;
  try { localStorage.setItem(INSTALLED_VERSION_KEY, version); } catch {}
  versionListeners.forEach((fn) => { try { fn(version); } catch {} });
}

/** Subscribe to live version changes (returns an unsubscribe fn). */
export function subscribeInstalledVersion(fn: VersionListener): () => void {
  versionListeners.add(fn);
  return () => versionListeners.delete(fn);
}

// ─── Semver ───

/** Compare two x.y.z strings: -1 / 0 / 1 (non-numeric parts count as 0). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}

/** Parse wb-version.json content: `version = "1.0.0"` or JSON. */
export function parseVersionFile(raw: string): string | null {
  const trimmed = raw.trim();
  try {
    const json = JSON.parse(trimmed) as { version?: string };
    if (typeof json?.version === "string" && /^\d+\.\d+\.\d+$/.test(json.version)) {
      return json.version;
    }
  } catch {}
  const match = trimmed.match(/version\s*=\s*["']?(\d+\.\d+\.\d+)["']?/);
  return match ? match[1] : null;
}

// ─── Engine internals ───

interface WbFileEntry {
  path: string;
  size: number;
}

interface EngineData {
  state: WbUpdateState;
  timer: ReturnType<typeof setTimeout> | null;
  checking: boolean;
  remoteVersion: string | null;
  postponedVersion: string | null;
  warnedVersion: string | null;
  startupCheckDone: boolean;
  lastNetworkError: string | null;
}

const engine: EngineData = {
  state: "calm",
  timer: null,
  checking: false,
  remoteVersion: null,
  postponedVersion: null,
  warnedVersion: null,
  startupCheckDone: false,
  lastNetworkError: null,
};

let started = false;

function emit<T>(name: string, detail: T): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<T>(name, { detail }));
}

function setState(state: WbUpdateState): void {
  if (engine.state === state) return;
  engine.state = state;
  emit(WB_UPDATE_EVENTS.status, { state, error: engine.lastNetworkError });
  scheduleNextCheck();
}

function intervalForState(): number {
  switch (engine.state) {
    case "panic": return PANIC_INTERVAL_MS;
    case "delayed": return DELAYED_INTERVAL_MS;
    default: return CALM_INTERVAL_MS;
  }
}

function scheduleNextCheck(): void {
  if (engine.timer) clearTimeout(engine.timer);
  engine.timer = setTimeout(() => { void runCheck("runtime"); }, intervalForState());
}

/** fetch with the 2-minute "server answered too late" ceiling. */
async function fetchWithTimeout(url: string): Promise<Response> {
  const controller = new AbortController();
  const abort = setTimeout(() => controller.abort(), SERVER_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: controller.signal, cache: "no-store" });
  } finally {
    clearTimeout(abort);
  }
}

function mapFetchError(err: unknown): WbUpdateError {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return new WbUpdateError("NET-001");
  }
  if (err instanceof WbUpdateError) return err;
  if (err instanceof DOMException && err.name === "AbortError") {
    return new WbUpdateError("NET-003");
  }
  return new WbUpdateError("NET-002");
}

async function readRemoteVersion(): Promise<string> {
  let res: Response;
  try {
    res = await fetchWithTimeout(`${WB_VERSION_REPO_RAW}/${WB_VERSION_FILE}`);
  } catch (err) {
    throw mapFetchError(err);
  }
  if (res.status === 404) {
    throw new WbUpdateError("FIL-002", { files: [WB_VERSION_FILE] });
  }
  if (!res.ok) {
    throw new WbUpdateError("NET-002", { detail: `HTTP ${res.status}` });
  }
  const raw = await res.text();
  const version = parseVersionFile(raw);
  if (!version) {
    throw new WbUpdateError("UPD-005");
  }
  return version;
}

function updateFileUrl(path: string): string {
  return `${WB_VERSION_REPO_RAW}/${path}`;
}

/**
 * v1.2.1 security fix: an update-manifest path is only safe when it is a
 * relative path inside the app directory - no leading slash, no drive
 * letters, no backslashes, no "." / ".." segments, no URL scheme. Without
 * this a hostile manifest could stage " ../../index.html" (web cache) or,
 * via the mobile/desktop bridges, write anywhere on disk.
 */
function isSafeUpdatePath(path: string): boolean {
  if (path.length === 0 || path.length > 512) return false;
  if (path.includes("\\")) return false;
  if (path.includes(":")) return false; // drive letters + "https://"
  if (path.startsWith("/")) return false;
  if (path.split("/").some((seg) => seg === "" || seg === "." || seg === "..")) return false;
  return true;
}

/** Decide what a fresh remote version means, and act on it. */
function handleRemoteVersion(remote: string, origin: "startup" | "runtime"): void {
  engine.remoteVersion = remote;
  engine.lastNetworkError = null;
  const local = getInstalledVersion();
  const cmp = compareVersions(remote, local);
  if (cmp === 0) {
    // Same version - continue as if nothing happened.
    if (engine.state === "panic") setState("calm");
    return;
  }
  if (cmp < 0) {
    // GitHub is OLDER than this app - warning (once per session/version).
    if (engine.warnedVersion !== remote) {
      engine.warnedVersion = remote;
      emit(WB_UPDATE_EVENTS.warning, { remote, local });
    }
    if (engine.state === "panic") setState("calm");
    return;
  }
  // New version available.
  if (engine.state === "panic") setState("calm");
  if (engine.state === "delayed" && engine.postponedVersion === remote) {
    return; // player already said "Not Now" to this exact version
  }
  if (playerIsBusy()) {
    // Inside a game or the studio editor - hold the prompt until the
    // player is somewhere it does not bother them (maybeRevealPendingUpdate).
    return;
  }
  emit(WB_UPDATE_EVENTS.available, { remote, local, origin });
}

/** Called whenever the app context changes: reveal a held prompt. */
function maybeRevealPendingUpdate(): void {
  if (playerIsBusy()) return;
  const remote = engine.remoteVersion;
  if (!remote) return;
  if (compareVersions(remote, getInstalledVersion()) <= 0) return;
  if (engine.state === "delayed" && engine.postponedVersion === remote) return;
  emit(WB_UPDATE_EVENTS.available, { remote, local: getInstalledVersion(), origin: "runtime" });
}

/** The single check body - guarded so only one runs at any time. */
async function runCheck(origin: "startup" | "runtime"): Promise<void> {
  if (engine.checking) return; // never more than one check
  engine.checking = true;
  if (engine.timer) { clearTimeout(engine.timer); engine.timer = null; }
  try {
    const remote = await readRemoteVersion();
    handleRemoteVersion(remote, origin);
  } catch (err) {
    const e = err instanceof WbUpdateError ? err : mapFetchError(err);
    engine.lastNetworkError = e.code;
    emit(WB_UPDATE_EVENTS.status, { state: "panic", error: e.code });
    // Failed check: never stop the player - switch to PANIC and retry.
    setState("panic");
    return;
  } finally {
    engine.checking = false;
    engine.startupCheckDone = true;
  }
  scheduleNextCheck();
}

/** Postpone the popup for this version (red "Not Now" button). */
export function postponeUpdate(version: string): void {
  engine.postponedVersion = version;
  try { localStorage.setItem(POSTPONED_VERSION_KEY, version); } catch {}
  setState("delayed");
}

export function getUpdaterState(): { state: WbUpdateState; remote: string | null; error: string | null } {
  return { state: engine.state, remote: engine.remoteVersion, error: engine.lastNetworkError };
}

/**
 * Start the engine. Runs ONE check immediately (when the app is
 * opened) and then keeps the schedule going. Idempotent.
 */
export function startWbUpdater(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  try { engine.postponedVersion = localStorage.getItem(POSTPONED_VERSION_KEY); } catch {}
  // If a previous session already applied an update marker, the live
  // version store already picked it up (getInstalledVersion).
  void runCheck("startup");
}

// ═══════════════════════════════════════════════════════════════════
// Install pipeline
// ═══════════════════════════════════════════════════════════════════

export interface WbUpdateTransport {
  readonly kind: "web" | "tauri" | "bridge";
  /** Fetch the file manifest (path + size for every app file). */
  listFiles(): Promise<WbFileEntry[]>;
  /** Download one file and hand its bytes to the transport. */
  fetchFile(path: string): Promise<ArrayBuffer>;
  /** Persist one downloaded file into the update staging area. */
  stageFile(path: string, data: ArrayBuffer): Promise<void>;
  /** Estimated bytes still available to this app. */
  availableStorage(): Promise<number>;
  /** Commit the staged update (may register SWs, swap files, ...). */
  commit(version: string, files: string[]): Promise<void>;
  /** Restart the app so the new version takes over. */
  restart(): void;
}

// ─── Web transport (Cache Storage + /wb-sw.js) ───

const UPDATE_CACHE_PREFIX = "wb-update-";
const META_CACHE = "wb-meta";

function getTauri(): { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } | null {
  if (typeof window === "undefined") return null;
  const t = (window as unknown as { __TAURI__?: { core?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } } }).__TAURI__;
  return t?.core?.invoke ? { invoke: t.core.invoke } : null;
}

function getBridge(): {
  estimateStorage: () => Promise<number>;
  stageFile: (path: string, base64: string) => Promise<unknown>;
  commitUpdate: (version: string) => Promise<unknown>;
} | null {
  if (typeof window === "undefined") return null;
  const b = (window as unknown as { WeildBuildMobile?: Record<string, (...a: unknown[]) => unknown> }).WeildBuildMobile;
  if (!b || typeof b.stageFile !== "function") return null;
  return {
    estimateStorage: async () => Number(await b.estimateStorage()),
    stageFile: async (path, data) => await b.stageFile(path, data),
    commitUpdate: async (v) => await b.commitUpdate(v),
  };
}

function pickTransport(): WbUpdateTransport {
  const bridge = getBridge();
  if (bridge) return new BridgeTransport(bridge);
  // Native (Rust) shells opt in explicitly by setting window.WB_NATIVE_UPDATER
  // before boot - that proves the wb_* commands really exist. Everyone else
  // (browsers, PWA, launcher-served desktop, Tauri) uses the web transport:
  // Cache Storage + /wb-sw.js work on every secure origin, including
  // http://127.0.0.1 (the launcher's local server) and https://tauri.localhost.
  const tauri = getTauri();
  const nativeOptIn = typeof window !== "undefined"
    && (window as unknown as { WB_NATIVE_UPDATER?: boolean }).WB_NATIVE_UPDATER === true;
  if (tauri && nativeOptIn) return new TauriTransport(tauri.invoke);
  return new WebTransport();
}

class WebTransport implements WbUpdateTransport {
  readonly kind = "web" as const;
  private cacheName = UPDATE_CACHE_PREFIX + "staging";

  async listFiles(): Promise<WbFileEntry[]> {
    let res: Response;
    try {
      res = await fetchWithTimeout(updateFileUrl(WB_FILES_FILE));
    } catch (err) {
      throw mapFetchError(err);
    }
    if (res.status === 404) throw new WbUpdateError("UPD-004");
    if (!res.ok) throw new WbUpdateError("UPD-004");
    let manifest: { files?: { path?: unknown; size?: unknown }[] };
    try {
      manifest = JSON.parse(await res.text());
    } catch {
      throw new WbUpdateError("UPD-005");
    }
    if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
      throw new WbUpdateError("UPD-005");
    }
    const files: WbFileEntry[] = [];
    for (const f of manifest.files) {
      if (typeof f.path !== "string" || f.path.length === 0) throw new WbUpdateError("UPD-005");
      // v1.2.1 security fix: a malicious manifest must never write outside
      // the app directory. Reject traversal, absolute paths, backslashes
      // and any ".." segment before the file is staged anywhere.
      if (!isSafeUpdatePath(f.path)) throw new WbUpdateError("UPD-005");
      files.push({ path: f.path, size: typeof f.size === "number" ? f.size : 0 });
    }
    return files;
  }

  async fetchFile(path: string): Promise<ArrayBuffer> {
    let res: Response;
    try {
      res = await fetchWithTimeout(updateFileUrl(path));
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        // Connection dropped mid-file or the ceiling fired.
        if (typeof navigator !== "undefined" && navigator.onLine === false) throw new WbUpdateError("NET-001");
        throw new WbUpdateError("NET-005");
      }
      throw mapFetchError(err);
    }
    if (res.status === 404) throw new WbUpdateError("FIL-002", { files: [path] });
    if (!res.ok) throw new WbUpdateError("FIL-001", { files: [path] });
    const data = await res.arrayBuffer();
    if (data.byteLength === 0) throw new WbUpdateError("FIL-005", { files: [path] });
    return data;
  }

  async stageFile(path: string, data: ArrayBuffer): Promise<void> {
    try {
      const cache = await caches.open(this.cacheName);
      await cache.put(new Request(`/${path}`), new Response(data.slice(0), {
        headers: { "content-type": contentTypeFor(path) },
      }));
    } catch {
      throw new WbUpdateError("FIL-007", { files: [path] });
    }
  }

  async availableStorage(): Promise<number> {
    try {
      if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
        return Number.POSITIVE_INFINITY; // unknown - assume it fits
      }
      const est = await navigator.storage.estimate();
      const usage = est.usage ?? 0;
      const quota = est.quota ?? 0;
      if (!quota) return Number.POSITIVE_INFINITY;
      return Math.max(0, quota - usage);
    } catch {
      throw new WbUpdateError("UPD-002");
    }
  }

  async commit(version: string, files: string[]): Promise<void> {
    // Rename staging -> wb-update-<version> and write the meta marker.
    try {
      const cache = await caches.open(this.cacheName);
      const meta = await caches.open(META_CACHE);
      await meta.put(
        "wb-active-update",
        new Response(JSON.stringify({ version, cacheName: this.cacheName, files, at: Date.now() })),
      );
      await cache.put("/wb-version.json", new Response(`version = "${version}"`));
      // Wake the service worker and tell it the active cache.
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.register("/wb-sw.js", { scope: "/" });
        await navigator.serviceWorker.ready;
        reg.active?.postMessage({ type: "wb-sw-activate", cacheName: this.cacheName, version });
      }
    } catch {
      throw new WbUpdateError("FIL-004");
    }
  }

  restart(): void {
    if (typeof window === "undefined") return;
    window.location.reload();
  }
}

class TauriTransport implements WbUpdateTransport {
  readonly kind = "tauri" as const;
  constructor(private invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>) {}

  async listFiles(): Promise<WbFileEntry[]> {
    try {
      const files = (await this.invoke("wb_list_update_files")) as { path: string; size: number }[];
      if (!Array.isArray(files) || files.length === 0) throw new WbUpdateError("UPD-005");
      return files;
    } catch (err) {
      if (err instanceof WbUpdateError) throw err;
      throw new WbUpdateError("UPD-004");
    }
  }

  async fetchFile(path: string): Promise<ArrayBuffer> {
    const data = await this.invoke("wb_fetch_update_file", { path }) as number[];
    if (!Array.isArray(data) || data.length === 0) throw new WbUpdateError("FIL-002", { files: [path] });
    return new Uint8Array(data).buffer;
  }

  async stageFile(path: string, data: ArrayBuffer): Promise<void> {
    const ok = await this.invoke("wb_stage_update_file", {
      path,
      data: Array.from(new Uint8Array(data)),
    }) as boolean;
    if (!ok) throw new WbUpdateError("FIL-007", { files: [path] });
  }

  async availableStorage(): Promise<number> {
    const n = await this.invoke("wb_available_storage") as number;
    if (typeof n !== "number" || n < 0) throw new WbUpdateError("UPD-002");
    return n;
  }

  async commit(version: string, _files: string[]): Promise<void> {
    const ok = await this.invoke("wb_commit_update", { version }) as boolean;
    if (!ok) throw new WbUpdateError("FIL-004");
  }

  restart(): void {
    void this.invoke("wb_restart_app");
  }
}

class BridgeTransport implements WbUpdateTransport {
  readonly kind = "bridge" as const;
  constructor(private b: NonNullable<ReturnType<typeof getBridge>>) {}

  // The Android WebView can fetch GitHub raw files directly (CORS "*"),
  // so listing/downloading matches the web transport; only storage and
  // staging/committing go through the native bridge.
  async listFiles(): Promise<WbFileEntry[]> {
    return new WebTransport().listFiles();
  }

  async fetchFile(path: string): Promise<ArrayBuffer> {
    return new WebTransport().fetchFile(path);
  }

  async stageFile(path: string, data: ArrayBuffer): Promise<void> {
    let bin = "";
    const bytes = new Uint8Array(data);
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    const ok = await this.b.stageFile(path, btoa(bin));
    if (ok !== "ok") throw new WbUpdateError("FIL-007", { files: [path] });
  }

  async availableStorage(): Promise<number> {
    const n = await this.b.estimateStorage();
    if (!Number.isFinite(n) || n < 0) throw new WbUpdateError("UPD-002");
    return n;
  }

  async commit(version: string): Promise<void> {
    await this.b.commitUpdate(version);
  }

  restart(): void {
    if (typeof window === "undefined") return;
    window.location.reload();
  }
}

// ─── Content types for cached files ───

function contentTypeFor(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() || "";
  const map: Record<string, string> = {
    html: "text/html; charset=utf-8",
    js: "application/javascript",
    css: "text/css",
    json: "application/json",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    svg: "image/svg+xml",
    ico: "image/x-icon",
    webp: "image/webp",
    wasm: "application/wasm",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    m4a: "audio/mp4",
    webmanifest: "application/manifest+json",
    txt: "text/plain",
    md: "text/plain",
  };
  return map[ext] || "application/octet-stream";
}

// ─── The wizard-facing install runner ───

export interface InstallCallbacks {
  progress: (detail: WbUpdateProgressDetail) => void;
  error: (detail: WbUpdateErrorDetail) => void;
  success: (version: string) => void;
}

const MIN_STEP_MS = 500;

/** Every process stays on screen for at least 0.5s so users can read it. */
async function withMinStep<T>(fn: () => Promise<T>, startedAt: number): Promise<T> {
  const [result] = await Promise.all([
    fn(),
    new Promise((r) => setTimeout(r, Math.max(0, MIN_STEP_MS - (Date.now() - startedAt)))),
  ]);
  return result;
}

let installing = false;

/**
 * Run the full install pipeline for `version`. Errors are reported the
 * moment the failing step runs (never buffered until the end).
 */
export async function runUpdateInstall(version: string, cb: InstallCallbacks): Promise<void> {
  if (installing) return;
  installing = true;
  const transport = pickTransport();
  try {
    // ── 1. Estimating update size ──
    let t0 = Date.now();
    cb.progress({ phase: "size", action: "Estimating update size..." });
    let files: WbFileEntry[];
    try {
      files = await withMinStep(() => transport.listFiles(), t0);
    } catch (err) {
      const e = err instanceof WbUpdateError ? err : new WbUpdateError("UPD-001");
      throw e;
    }
    const totalSize = files.reduce((sum, f) => sum + (f.size || 0), 0);
    cb.progress({ phase: "size", action: `Estimating update size: ${formatBytes(totalSize)}` });
    await new Promise((r) => setTimeout(r, 1000));
    cb.progress({ phase: "size", action: `Estimating update size: ${formatBytes(totalSize)} Done.` });

    // ── 2. Estimating available user storage ──
    t0 = Date.now();
    cb.progress({ phase: "storage", action: "Estimating available user storage..." });
    let available: number;
    try {
      available = await withMinStep(() => transport.availableStorage(), t0);
    } catch (err) {
      throw err instanceof WbUpdateError ? err : new WbUpdateError("UPD-002");
    }
    cb.progress({ phase: "storage", action: `Estimating available user storage: ${formatBytes(available)}` });
    await new Promise((r) => setTimeout(r, 1000));
    cb.progress({ phase: "storage", action: `Estimating available user storage: ${formatBytes(available)} Done.` });

    // ── 3. Checking if the user has enough storage ──
    t0 = Date.now();
    cb.progress({ phase: "check", action: `Checking if user has enough storage: ${formatBytes(available)} / ${formatBytes(totalSize)}` });
    await new Promise((r) => setTimeout(r, Math.max(MIN_STEP_MS, 1000)));
    if (Number.isFinite(available) && available < totalSize) {
      // Surface the failure WHILE the storage check is on screen.
      throw new WbUpdateError("UPD-003");
    }
    cb.progress({ phase: "check", action: `Checking if user has enough storage: ${formatBytes(available)} / ${formatBytes(totalSize)} Done.` });
    await new Promise((r) => setTimeout(r, 1000));

    // ── 4. Updating: (file) - download every file ──
    for (let i = 0; i < files.length; i++) {
      t0 = Date.now();
      const f = files[i];
      cb.progress({
        phase: "download",
        action: `Updating: ${f.path}`,
        ratio: files.length > 0 ? i / files.length : 0,
      });
      let data: ArrayBuffer;
      try {
        data = await withMinStep(() => transport.fetchFile(f.path), t0);
        await transport.stageFile(f.path, data);
      } catch (err) {
        throw err instanceof WbUpdateError ? err : new WbUpdateError("FIL-001", { files: [f.path] });
      }
      cb.progress({
        phase: "download",
        action: `Updating: ${f.path}`,
        ratio: files.length > 0 ? (i + 1) / files.length : 1,
      });
    }

    // ── 5. Installing: (files) - commit ──
    t0 = Date.now();
    cb.progress({ phase: "install", action: "Installing: all updated files" });
    try {
      await withMinStep(() => transport.commit(version, files.map((f) => f.path)), t0);
    } catch (err) {
      throw err instanceof WbUpdateError ? err : new WbUpdateError("FIL-004");
    }
    cb.progress({ phase: "install", action: "Installing: all updated files Done.", ratio: 1 });

    // The installed version is now the new one (live display everywhere).
    setInstalledVersion(version);
    cb.success(version);
  } catch (err) {
    const e = err instanceof WbUpdateError ? err : new WbUpdateError("SYS-003");
    cb.error({ code: e.code, reason: e.reason() });
    throw err;
  } finally {
    installing = false;
  }
}
