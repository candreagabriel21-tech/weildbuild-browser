// ═══════════════════════════════════════════════════════════
// WeildBuild, version sync (v13.3)
// ═══════════════════════════════════════════════════════════
// ONE source of truth: package.json "version".
// This script stamps that version everywhere else it is needed:
//   1. public/splashscreen.html   (the "v13.x.x - desktop" label)
//   2. src-tauri/tauri.conf.json  (the app bundle version)
//   3. src-tauri/Cargo.toml       (the Rust crate version)
//   4. src-tauri/Cargo.lock       (crate lock entry)
//
// src/lib/server-config.ts imports APP_VERSION straight from
// package.json, so the app code needs no syncing at all.
//
// Runs automatically:
//   npm run dev            (predev)
//   npm run build          (prebuild)
//   npm run build:desktop  (prebuild:desktop)
// → covers every path, including `tauri dev` / `tauri build`
//   (they trigger these npm scripts via beforeDevCommand).
//
// To bump the version: change package.json "version" ONLY.

import { readFileSync, writeFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf-8"));
const version = pkg.version;
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`[sync-version] invalid version in package.json: ${version}`);
  process.exit(1);
}

let changes = 0;

// 1. splashscreen.html, the tiny version label shown at launch.
//    1.0 era: shows the friendly DISPLAY name ("1.0 PreRelease"), not the
//    raw semver (package.json keeps 1.0.0 for tauri.conf / Cargo / the
//    server's version gate). Also removes any em dash (v13.3 cleanup).
const DISPLAY_VERSION = "1.0.0";
const splashPath = join(root, "public", "splashscreen.html");
let splash = readFileSync(splashPath, "utf-8");
const splashNew = splash.replace(
  /<div class="version">[^<]*<\/div>/,
  `<div class="version">${DISPLAY_VERSION} - desktop</div>`
);
if (splashNew !== splash) {
  writeFileSync(splashPath, splashNew);
  changes++;
  console.log(`[sync-version] splashscreen.html -> ${DISPLAY_VERSION}`);
}

// 2. src-tauri/tauri.conf.json
const tauriPath = join(root, "src-tauri", "tauri.conf.json");
let tauri = readFileSync(tauriPath, "utf-8");
const tauriNew = tauri.replace(
  /("version"\s*:\s*")\d+\.\d+\.\d+(")/,
  `$1${version}$2`
);
if (tauriNew !== tauri) {
  writeFileSync(tauriPath, tauriNew);
  changes++;
  console.log(`[sync-version] tauri.conf.json -> ${version}`);
}

// 3. src-tauri/Cargo.toml
const cargoPath = join(root, "src-tauri", "Cargo.toml");
let cargo = readFileSync(cargoPath, "utf-8");
const cargoNew = cargo.replace(
  /^(\[package\]\s*\n\s*name\s*=\s*"weildbuild"\s*\n\s*version\s*=\s*")\d+\.\d+\.\d+(")/m,
  `$1${version}$2`
);
if (cargoNew !== cargo) {
  writeFileSync(cargoPath, cargoNew);
  changes++;
  console.log(`[sync-version] Cargo.toml -> ${version}`);
}

// 4. src-tauri/Cargo.lock (crate entry)
const lockPath = join(root, "src-tauri", "Cargo.lock");
try {
  let lock = readFileSync(lockPath, "utf-8");
  const lockNew = lock.replace(
    /(\[\[package\]\]\s*\n\s*name\s*=\s*"weildbuild"\s*\n\s*version\s*=\s*")\d+\.\d+\.\d+(")/,
    `$1${version}$2`
  );
  if (lockNew !== lock) {
    writeFileSync(lockPath, lockNew);
    changes++;
    console.log(`[sync-version] Cargo.lock -> ${version}`);
  }
} catch {
  /* no lockfile yet, cargo will create it */
}

// 5. public/wb-version.json (v1.12). The auto-updater polls this file on
//    GitHub to decide whether a new version is available. The maintainer
//    must commit + push this file (alongside a new GitHub Release) for
//    clients to see the update. Format is the spec's single-line form:
//
//        version = "1.2.3"
//
//    so the maintainer can edit it from the GitHub web UI without writing
//    strict JSON. The updater's parser also accepts JSON, so the file
//    can be flipped to JSON later without breaking anything.
const wbVerPath = join(root, "public", "wb-version.json");
const wbVerNew = `version = "${version}"\n`;
try {
  let prev = "";
  try { prev = readFileSync(wbVerPath, "utf-8"); } catch { /* first run */ }
  if (prev !== wbVerNew) {
    writeFileSync(wbVerPath, wbVerNew);
    changes++;
    console.log(`[sync-version] public/wb-version.json -> ${version}`);
  }
} catch (e) {
  console.error(`[sync-version] could not write public/wb-version.json: ${e.message}`);
}

console.log(
  changes > 0
    ? `[sync-version] synced ${changes} file(s) to v${version}`
    : `[sync-version] all files already at v${version}`
);
