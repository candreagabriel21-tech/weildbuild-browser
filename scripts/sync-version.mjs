// ═══════════════════════════════════════════════════════════
// WeildBuild, version sync (v1.11.1 fixed)
// ═══════════════════════════════════════════════════════════
// ONE source of truth: package.json "version".
// This script stamps that version everywhere it is needed:
//   1. public/splashscreen.html       (the version label)
//   2. src-tauri/tauri.conf.json      (the app bundle version)
//   3. src-tauri/Cargo.toml           (the Rust crate version)
//   4. src-tauri/Cargo.lock           (crate lock entry)
//   5. public/wb-version.json         (the file the web updater polls)
//   6. src-tauri/tauri-update.json    (the file the DESKTOP updater polls)
//
// FIX vs the shipped v1.11.1 copy:
//   - The splashscreen version used to be hardcoded to "1.0.0"
//     (DISPLAY_VERSION constant). It now uses the real pkg.version,
//     so the launch splash matches the rest of the app.
//   - tauri-update.json was never stamped. The Tauri updater plugin
//     polls THIS file (not wb-version.json) on desktop, so the
//     desktop updater never saw new versions. The version field is
//     now automated; the signature and url fields stay as
//     placeholders the maintainer fills per release.
//
// Runs automatically:
//   npm run dev            (predev)
//   npm run build          (prebuild)
//   npm run build:desktop  (prebuild:desktop)
// → covers every path, including `tauri dev` / `tauri build`.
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

// 1. splashscreen.html — the tiny version label shown at launch.
//    FIX: use the real `version`, not a hardcoded "1.0.0".
const splashPath = join(root, "public", "splashscreen.html");
let splash = readFileSync(splashPath, "utf-8");
const splashNew = splash.replace(
  /<div class="version">[^<]*<\/div>/,
  `<div class="version">${version} - desktop</div>`
);
if (splashNew !== splash) {
  writeFileSync(splashPath, splashNew);
  changes++;
  console.log(`[sync-version] splashscreen.html -> ${version}`);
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

// 5. public/wb-version.json (v1.12). The web auto-updater polls this
//    file on GitHub to decide whether a new version is available.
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

// 6. src-tauri/tauri-update.json (v1.11.1 fix). The DESKTOP Tauri
//    updater plugin polls the endpoints in tauri.conf.json, which
//    point at this file. Without stamping it here, the desktop
//    updater never sees a new version even after a release bump.
//    Only the top-level `version` field is automated; the per-platform
//    `signature` and `url` fields are edited per release by the
//    maintainer (they depend on the GitHub Release assets).
const updPath = join(root, "src-tauri", "tauri-update.json");
try {
  let upd = readFileSync(updPath, "utf-8");
  const updNew = upd.replace(
    /("version"\s*:\s*")\d+\.\d+\.\d+(")/,
    `$1${version}$2`
  );
  if (updNew !== upd) {
    writeFileSync(updPath, updNew);
    changes++;
    console.log(`[sync-version] src-tauri/tauri-update.json -> ${version}`);
  }
} catch (e) {
  console.error(`[sync-version] could not write src-tauri/tauri-update.json: ${e.message}`);
}

console.log(
  changes > 0
    ? `[sync-version] synced ${changes} file(s) to v${version}`
    : `[sync-version] all files already at v${version}`
);
