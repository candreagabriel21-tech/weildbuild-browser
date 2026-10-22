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
  // spinner). Allow both spellings so either URL works.
  allowedDevOrigins: ["localhost", "127.0.0.1"],
  ...(isDesktopExport
    ? {
        output: "export" as const,
        trailingSlash: true,
        images: { unoptimized: true },
      }
    : {}),
};

export default nextConfig;
