// WeildBuild client, configuration.
// ONE place that knows where the server is and which version this is.

export const APP_VERSION = "1.0.0-alpha";

function stripSlash(s: string): string {
  return s.replace(/\/+$/, "");
}

/** The API base URL: NEXT_PUBLIC_API_URL (build time) or the live server. */
export const API_URL: string = stripSlash(process.env.NEXT_PUBLIC_API_URL || "https://weildbuild-server.onrender.com");

/** Realtime socket URL: the same server (one process serves API + sockets). */
export const REALTIME_URL: string = stripSlash(process.env.NEXT_PUBLIC_REALTIME_URL || API_URL);

export const BRAND = {
  name: "WeildBuild",
  tagline: "Build Anything, Be Anything.",
  description: "Create, shape, edit. Your world, your rules... literally.",
  about: "WeildBuild™ is a platform where users can create, share, and explore worlds with no limits.",
  copyright: "© 2026 WeildBuild™ Team. All Rights Reserved.",
  discord: "https://discord.gg/9FU338GYcJ",
  currency: "WeBuy",
};

export function storageUrl(bucket: string, key: string): string {
  return `${API_URL}/api/storage/download?bucket=${encodeURIComponent(bucket)}&key=${encodeURIComponent(key)}`;
}
