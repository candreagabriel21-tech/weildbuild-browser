"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Version parser + comparator
// ═══════════════════════════════════════════════════════════
// Parses the contents of `wb-version.json` and compares two
// versions the same way the existing version-gate code does
// (see src/app/page.tsx).
//
// The spec says wb-version.json contains a single line:
//
//     version = "1.0.0"   (this is a vague representation)
//
// That is NOT strict JSON, so we parse it flexibly. We also accept
// real JSON ({"version": "1.0.0"}) and a bare "1.0.0" string so the
// maintainer can flip the file format later without breaking the
// parser.

const VERSION_RE = /version\s*[:=]\s*"([0-9][0-9a-zA-Z.\-+]*)"/i;
const BARE_VERSION_RE = /"([0-9][0-9a-zA-Z.\-+]*)"/;

/**
 * Pull the version string out of `wb-version.json` text. Throws if
 * the file exists but does not contain a parseable version.
 */
export function parseVersionFile(text: string): string {
  if (!text || typeof text !== "string") {
    throw new Error("empty version file");
  }

  // 1) `version = "1.0.0"`  (the documented single-line format)
  let m = text.match(VERSION_RE);
  if (m) return cleanVersion(m[1]);

  // 2) Plain JSON: {"version": "1.0.0"}
  try {
    const j = JSON.parse(text);
    if (j && typeof j.version === "string") return cleanVersion(j.version);
  } catch {
    // not JSON - fall through to the bare-string fallback
  }

  // 3) Bare quoted version: "1.0.0"
  m = text.match(BARE_VERSION_RE);
  if (m) return cleanVersion(m[1]);

  // 4) Unquoted bare version, first token: 1.0.0
  const trimmed = text.trim().split(/\s+/)[0];
  if (/^\d+(\.\d+){0,3}/.test(trimmed)) return cleanVersion(trimmed);

  throw new Error(`unparseable version file: ${text.slice(0, 80)}`);
}

/** Strip a leading `v` and surrounding whitespace. */
function cleanVersion(v: string): string {
  return v.trim().replace(/^v/i, "");
}

/**
 * Compare two semver-ish strings (1.0.0, 1.2.3-beta, etc.).
 * Returns -1 if a < b, 0 if equal, 1 if a > b. Matches the
 * behaviour of the existing cmp() in page.tsx so the new updater
 * never disagrees with the old server-side version gate.
 *
 * Pre-release suffixes (-beta, -rc.1) are treated as LESS than the
 * same version without one (1.0.0-beta < 1.0.0), which is the
 * semver rule the rest of the app already follows.
 */
export function compareVersions(a: string, b: string): number {
  const pa = normalize(a);
  const pb = normalize(b);
  for (let i = 0; i < 4; i++) {
    const x = pa.nums[i] || 0;
    const y = pb.nums[i] || 0;
    if (x < y) return -1;
    if (x > y) return 1;
  }
  // Equal numeric parts: a version WITHOUT a pre-release tag is
  // greater than the same version WITH one (1.0.0 > 1.0.0-beta).
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  if (pa.pre && pb.pre) return pa.pre < pb.pre ? -1 : pa.pre > pb.pre ? 1 : 0;
  return 0;
}

function normalize(v: string): { nums: number[]; pre: string | null } {
  const clean = (v || "").trim().replace(/^v/i, "");
  const [numsPart, prePart] = clean.split("-");
  const nums = numsPart.split(".").map((n) => {
    const x = parseInt(n, 10);
    return Number.isFinite(x) ? x : 0;
  });
  return { nums, pre: prePart || null };
}
