// WeildBuild - official server configuration
// The client always talks to the OFFICIAL WeildBuild platform
// servers - users cannot change this in-app (by design).
//
// The URLs are baked in at build time from the NEXT_PUBLIC_* environment
// variables. For local development against a local stack
// (`npm run local` in the server repository), set:
//   NEXT_PUBLIC_API_URL=http://localhost:8765
//   NEXT_PUBLIC_REALTIME_URL=http://localhost:8766
//
// The version lives in ONE place: package.json "version". APP_VERSION
// below reads it directly. To bump the version, change package.json ONLY.

import pkg from "../../package.json";

/** The Main Server - accounts, games, items, friends, everything.
 *  v6.2s: if NEXT_PUBLIC_API_URL is SET but empty (""), that means
 *  "same origin" (sandbox web preview proxies the API through Next.js
 *  rewrites), an UNSET var still falls back to the official server. */
export const API_URL = (
  process.env.NEXT_PUBLIC_API_URL !== undefined
    ? process.env.NEXT_PUBLIC_API_URL
    : "https://weildbuild-server.onrender.com"
).replace(/\/$/, "");

/** The Realtime server - presence and friend events.
 *  Same "set-but-empty = same origin" rule as API_URL above; the sandbox
 *  preview points this at the gateway query (/?XTransformPort=3003). */
export const REALTIME_URL = (
  process.env.NEXT_PUBLIC_REALTIME_URL !== undefined
    ? process.env.NEXT_PUBLIC_REALTIME_URL
    : "https://weildbuild-realtime.onrender.com"
).replace(/\/$/, "");

/**
 * Client version - compared against the Main Server's
 * /version endpoint on boot (minimum = forced update,
 * latest = "update available" nudge). Single source of truth:
 * package.json "version".
 */
export const APP_VERSION = pkg.version;

/** The version shown to users: the app version from package.json. */
export const APP_VERSION_DISPLAY = APP_VERSION;

/**
 * WB preview helper (sandbox web preview): the preview gateway exposes
 * ONE external origin, extra local services are addressed with the
 * ?XTransformPort=<port> query. The server side still stores absolute
 * localhost URLs (e.g. a game host's socketUrl), so the browser needs
 * them translated to same-origin gateway paths before io() connects.
 *
 * NEXT_PUBLIC_SOCKET_URL_MAP is a "from=to;from2=to2" list, e.g.:
 *   http://localhost:3004=/?XTransformPort=3004
 * Unset (production / normal dev) → every URL passes through untouched.
 */
const socketUrlMap: readonly [string, string][] = (process.env.NEXT_PUBLIC_SOCKET_URL_MAP || "")
  .split(";")
  .map((pair) => {
    const eq = pair.indexOf("="); // first "=" only, values contain "=" themselves
    return eq > 0 ? [pair.slice(0, eq).trim(), pair.slice(eq + 1).trim()] : null;
  })
  .filter((pair): pair is [string, string] => !!pair && pair[0].length > 0 && pair[1].length > 0);

export function mapSocketUrl(url: string): string {
  for (const [from, to] of socketUrlMap) {
    if (url === from || url.startsWith(from + "/")) {
      return to + url.slice(from.length);
    }
  }
  return url;
}
