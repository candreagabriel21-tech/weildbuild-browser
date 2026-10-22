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
const keyDir = path.join(root, "src", "app", "[key]");
const stashDir = path.join(root, ".desktop-export-stash");

function moveIfExists(from, to) {
  if (fs.existsSync(from)) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    return true;
  }
  return false;
}

let stashed = false;
try {
  stashed = moveIfExists(keyDir, path.join(stashDir, "key"));
  if (stashed) console.log("[desktop] set aside src/app/[key] (share-link pages - web only)");

  console.log("[desktop] running next build (static export)...");
  execSync("npx next build", {
    stdio: "inherit",
    env: { ...process.env, NEXT_DESKTOP_EXPORT: "1" },
    cwd: root,
  });
} finally {
  // Always restore, even if the build failed
  if (stashed) {
    moveIfExists(path.join(stashDir, "key"), keyDir);
    fs.rmSync(stashDir, { recursive: true, force: true });
    console.log("[desktop] restored src/app/[key]");
  }
}

console.log("[desktop] static export complete -> ./out");
