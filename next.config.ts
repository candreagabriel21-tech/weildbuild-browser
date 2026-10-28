import type { NextConfig } from "next";

// When building the desktop (Tauri) production bundle we export a static
// site into ./out - see scripts/build-desktop.mjs. The client is a pure
// static app: every API call goes to the official WeildBuild Main Server
// over HTTPS (src/lib/server-config.ts), so the export needs no tricks.
const isDesktopExport = process.env.NEXT_DESKTOP_EXPORT === "1";

const nextConfig: NextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // 1.0.1: `next dev` only accepts dev resources from localhost by default -
  // opening the dev server via http://127.0.0.1:<port> made Next block its
  // own HMR/dev chunks and the app never hydrated (stuck on the loading
  // spinner). Allow both spellings so either URL works. *.space-z.ai covers
  // the sandbox web-preview gateway (dev-only concern; ignored in prod).
  allowedDevOrigins: ["localhost", "127.0.0.1", "*.space-z.ai"],
  // WB_PREVIEW (sandbox web preview): proxy the REST API through the Next.js
  // server itself so the browser only ever talks to ONE origin — no CORS,
  // no hardcoded host. The realtime/game sockets go through the sandbox
  // gateway's ?XTransformPort query instead (see mapSocketUrl in
  // src/lib/server-config.ts). Unset (Vercel prod / normal dev) → no
  // rewrites, everything behaves exactly as before.
  ...(process.env.WB_PREVIEW === "1"
    ? {
        async rewrites() {
          return [
            // REST API (apiFetch → ${API_URL}/api/…, API_URL="" = same origin)
            { source: "/api/:path*", destination: "http://localhost:8000/api/:path*" },
            // health / version checks + the B2 asset proxy
            { source: "/health", destination: "http://localhost:8000/health" },
            { source: "/version", destination: "http://localhost:8000/version" },
            { source: "/storage/:path*", destination: "http://localhost:8000/storage/:path*" },
          ];
        },
      }
    : {}),
  ...(isDesktopExport
    ? {
        output: "export" as const,
        trailingSlash: true,
        images: { unoptimized: true },
      }
    : {}),
};

export default nextConfig;
