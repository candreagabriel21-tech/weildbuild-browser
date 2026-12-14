#!/usr/bin/env node
/**
 * build-desktop.mjs - static export for the Tauri production build.
 *
 * The client is a PURE static app now (roadmap 3.5): every API call
 * goes to the official WeildBuild Main Server over HTTPS (see
 * src/lib/server-config.ts). Two folders still can't survive a
 * static export and are set aside for the desktop build only:
 *
 *   • src/app/[key] - share-link pages (weildbuild.vercel.app/USER-xxx).
 *     They render any item/user key on demand, which needs a server.
 *     The desktop app never routes to them (it uses in-app modals),
 *     so the export simply skips them. The WEB build keeps them.
 *
 * Runs the export with NEXT_DESKTOP_EXPORT=1 (see next.config.ts),
 * which turns on `output: "export"` → static files land in ./out.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.cwd());
// Web-only dynamic routes: they render any id on demand, which needs a
// server. The desktop app never routes to them (it uses in-app modals),
// so the export sets them aside the same way it does src/app/[key].
const WEB_ONLY_ROUTES = [
  { src: path.join(root, "src", "app", "[key]"), dest: "key", label: "src/app/[key]" },
  { src: path.join(root, "src", "app", "game", "[id]"), dest: "game-id", label: "src/app/game/[id]" },
  { src: path.join(root, "src", "app", "play", "[id]"), dest: "play-id", label: "src/app/play/[id]" },
];
const stashDir = path.join(root, ".desktop-export-stash");

function moveIfExists(from, to) {
  if (fs.existsSync(from)) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    return true;
  }
  return false;
}

const stashedRoutes = [];
try {
  for (const route of WEB_ONLY_ROUTES) {
    if (moveIfExists(route.src, path.join(stashDir, route.dest))) {
      stashedRoutes.push(route);
      console.log(`[desktop] set aside ${route.label} (web only)`);
    }
  }

  console.log("[desktop] running next build (static export)...");
  execSync("npx next build", {
    stdio: "inherit",
    env: { ...process.env, NEXT_DESKTOP_EXPORT: "1" },
    cwd: root,
  });
} finally {
  // Always restore, even if the build failed
  for (const route of stashedRoutes.reverse()) {
    moveIfExists(path.join(stashDir, route.dest), route.src);
  }
  if (stashedRoutes.length > 0) {
    fs.rmSync(stashDir, { recursive: true, force: true });
    console.log("[desktop] restored web-only routes");
  }
}

console.log("[desktop] static export complete -> ./out");
