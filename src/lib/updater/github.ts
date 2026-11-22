"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild — GitHub version source
// ═══════════════════════════════════════════════════════════
// Fetches `wb-version.json` from the GitHub repository and parses
// the version out of it. This is the ONLY network call the checker
// makes — every two minutes while calm, every minute in panic, every
// five minutes when delayed.
//
// Repository:
//   https://github.com/candreagabriel21-tech/weildbuild-browser
//
// We fetch the RAW file (not the API), so no GitHub token is needed
// and no rate limit applies. The raw host is jsdelivr-backed on a
// CDN, which is fast and cheap; if it ever 404s we fall back to the
// raw.githubusercontent.com host (and then to the GitHub UI HTML —
// not parsed, just used to detect "is the repo up at all").
//
// Timeouts:
//   - Connect + first byte:  2 minutes max (the spec's "server
//                            answered too late" threshold).
//   - The whole fetch never exceeds this — fetch + AbortController
//     enforces it.
//
// Failure modes are translated into UpdaterError so the caller can
// raise them in the UI at the right phase.

import { parseVersionFile } from "./version";
import { ERR_NO_INTERNET, ERR_SERVER_UNREACHABLE, ERR_SERVER_TIMEOUT, ERR_UPDATE_INFO_INVALID } from "./errors";

/** The GitHub repo the updater polls for wb-version.json. */
export const UPDATE_REPO = "candreagabriel21-tech/weildbuild-browser";

/**
 * The file the repo must contain. Lives at the repo root so the
 * maintainer can edit it from the GitHub web UI.
 */
export const VERSION_FILE = "wb-version.json";

/**
 * Mirrors we try, in order. jsdelivr first (CDN, fast), then the
 * raw.githubusercontent.com host (canonical). Both serve the same
 * bytes; we only need one of them to respond.
 */
const RAW_URLS: readonly string[] = [
  `https://cdn.jsdelivr.net/gh/${UPDATE_REPO}@main/${VERSION_FILE}`,
  `https://cdn.jsdelivr.net/gh/${UPDATE_REPO}@HEAD/${VERSION_FILE}`,
  `https://raw.githubusercontent.com/${UPDATE_REPO}/main/${VERSION_FILE}`,
];

/** Max time the whole fetch may take before we declare "too late". */
export const FETCH_TIMEOUT_MS = 120_000; // 2 minutes (spec)

export interface RemoteVersionInfo {
  /** The parsed version string, e.g. "1.1.1". */
  version: string;
  /** The raw text of the file (for debugging). */
  raw: string;
  /** Which mirror answered. */
  source: string;
  /** When we got it (epoch ms). */
  fetchedAt: number;
}

/**
 * Fetch and parse `wb-version.json` from GitHub. Throws UpdaterError
 * on any failure. Never throws synchronously — the caller can wrap
 * the await in a try/catch.
 */
export async function fetchRemoteVersion(signal?: AbortSignal): Promise<RemoteVersionInfo> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw ERR_NO_INTERNET();
  }

  // Combine the caller's signal with our own 2-minute timeout. The
  // spec is explicit: any GitHub operation that hasn't even started
  // after 2 minutes is "Server answered too late".
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  const onCallerAbort = () => ctrl.abort();
  if (signal) signal.addEventListener("abort", onCallerAbort);

  let lastErr: unknown = null;
  try {
    for (const url of RAW_URLS) {
      try {
        const res = await fetch(url, {
          cache: "no-store",
          redirect: "follow",
          signal: ctrl.signal,
          headers: { Accept: "text/plain, application/json, */*" },
        });
        if (!res.ok) {
          lastErr = new Error(`${url} → HTTP ${res.status}`);
          continue;
        }
        const text = await res.text();
        const version = parseVersionFile(text);
        return {
          version,
          raw: text,
          source: url,
          fetchedAt: Date.now(),
        };
      } catch (e) {
        // Network-level error (DNS, TLS, abort). Try the next mirror.
        lastErr = e;
        if (ctrl.signal.aborted && !(signal && signal.aborted)) {
          // Our OWN 2-minute timeout fired — this is "answered too late".
          throw ERR_SERVER_TIMEOUT();
        }
        continue;
      }
    }
    // All mirrors failed.
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      throw ERR_NO_INTERNET();
    }
    // Distinguish "we never reached anything" from "we reached it but
    // the file was unparseable". A 4xx from jsDelivr usually means the
    // repo path is wrong (treat as unreachable), a parse error after a
    // 200 means the file itself is malformed.
    const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
    if (/unparseable/i.test(msg)) throw ERR_UPDATE_INFO_INVALID(msg);
    throw ERR_SERVER_UNREACHABLE();
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onCallerAbort);
  }
}
