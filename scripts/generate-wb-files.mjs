#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════
// WeildBuild - update manifest generator
// ═══════════════════════════════════════════════════════════════════
// The updater downloads files from the GitHub repository. To know WHAT
// to download and how big the update is, the repo root carries
// wb-files.json - a tiny manifest: [{path, size}, ...].
//
// Run this after every production build you push to the repo:
//   npm run build:desktop        (static export lands in ./out)
//   node scripts/generate-wb-files.mjs
// → writes wb-files.json at the repo root, ready to commit together
//   with the bumped wb-version.json.
//
// Skips .git / node_modules / scripts / tests and the manifest itself.

import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";

const root = join(fileURLToPath(new URL("..", import.meta.url)));
const SKIP_DIRS = new Set([".git", "node_modules", "scripts", ".next", ".desktop-export-stash", "src-tauri"]);
const SKIP_FILES = new Set(["wb-files.json", "wb-version.json", "package-lock.json", "tsconfig.tsbuildinfo"]);
const SKIP_EXT = new Set([".md", ".ts", ".tsx", ".mts", ".mjs", ".cjs", ".log"]);

function walk(dir, base = "") {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    const st = statSync(full);
    if (st.isDirectory()) {
      if (SKIP_DIRS.has(name)) continue;
      out.push(...walk(full, rel));
    } else {
      if (SKIP_FILES.has(name) || SKIP_EXT.has((name.match(/\.[^.]+$/) || [""])[0])) continue;
      out.push({ path: rel, size: st.size });
    }
  }
  return out;
}

let sourceDir = root;
let files = [];
if (existsSync(join(root, "out"))) {
  // Production static export - the files users actually download.
  sourceDir = join(root, "out");
  for (const name of readdirSync(sourceDir)) {
    const full = join(sourceDir, name);
    const rel = name;
    const st = statSync(full);
    if (st.isDirectory()) {
      files.push(...walk(full, rel));
    } else if (!SKIP_FILES.has(name)) {
      files.push({ path: rel, size: st.size });
    }
  }
  console.log(`[wb-files] scanned ./out (${files.length} files)`);
} else {
  console.warn("[wb-files] ./out not found - run npm run build:desktop first");
  process.exit(1);
}

files.sort((a, b) => a.path.localeCompare(b.path));
const payload = {
  version: null,
  generated: new Date().toISOString(),
  files,
};
try {
  payload.version = JSON.parse(readFileSync(join(root, "package.json"), "utf-8")).version;
} catch {}
writeFileSync(join(root, "wb-files.json"), JSON.stringify(payload, null, 2) + "\n");
const total = files.reduce((s, f) => s + f.size, 0);
console.log(`[wb-files] wrote wb-files.json: ${files.length} files, ${total} bytes`);
