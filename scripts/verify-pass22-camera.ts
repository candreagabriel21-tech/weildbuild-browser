/**
 * verify-pass22-camera.ts — numerical proof that the pass-22 camera
 * collision fixes behave correctly. The occlusion functions are extracted
 * VERBATIM from StudioPlayViewport.tsx (string slice), written to a temp
 * module, imported and driven through the owner's reported scenarios, so
 * this tests the real shipping code, not a copy that could drift.
 *
 * Scenarios (the owner's bug reports + regressions):
 *   1. Simple wall between character and camera      → retract just in front of the wall
 *   2. Boxed in (walls on all sides)                 → camera pulls near the character and stays on
 *                                                       the character's side of every wall
 *   3. Camera bugged beyond a wall (spring overshoot) → pulled back along the segment
 *   4. Low ceiling over the chest                    → camera stays under the roof, clear of it
 *   5. Rotated wall (rotY 45°) grazing the segment    → retracts (pass 21 ignored rotY entirely)
 *   6. Wall only in the MIDDLE of the segment         → retracts (endpoint-only checks miss it)
 *   7. Standing on the floor / open room              → NO false retraction (the "fake reports")
 *   8. First-person / very close target               → respected, not pushed out
 *   9. Sphere thickness: wall grazing the segment by
 *      less than the sphere radius                   → retracts (zero-thickness rays missed it)
 *
 * Run:  npx tsx scripts/verify-pass22-camera.ts   (from platform/)
 */
import { readFileSync, writeFileSync, rmSync, mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(resolve(__dirname, '../src/components/studio/StudioPlayViewport.tsx'), 'utf8');

/** Slice the source from a start marker to the NEXT occurrence of a terminator. */
function extract(startMarker: string, endMarker: string, what: string): string {
  const s = src.indexOf(startMarker);
  if (s < 0) throw new Error(`start marker not found (${what})`);
  const e = src.indexOf(endMarker, s + startMarker.length);
  if (e < 0) throw new Error(`end marker not found (${what})`);
  return src.slice(s, e + endMarker.length);
}

/** Same, but the terminator itself is NOT part of the slice (for markers
 *  that open a construct we do not want, e.g. a doc comment). */
function extractBefore(startMarker: string, endMarker: string, what: string): string {
  const s = src.indexOf(startMarker);
  if (s < 0) throw new Error(`start marker not found (${what})`);
  const e = src.indexOf(endMarker, s + startMarker.length);
  if (e < 0) throw new Error(`end marker not found (${what})`);
  return src.slice(s, e);
}

// Both consts (margin, sphere radius) with everything between, verbatim.
const constants = extractBefore('const CAM_SURFACE_MARGIN', '/** pass 22: does the camera sphere', 'margin/radius consts');
const minDist = extract('const MIN_CAMERA_DIST', '\n', 'MIN_CAMERA_DIST');
const rayFn = extract('function rayVsAABB', '\n}', 'rayVsAABB');
const pointFn = extract('function pointInAnySolidPart', '\n}', 'pointInAnySolidPart');
const segFn = extract('function cameraSegmentClearDistance', '\n}', 'cameraSegmentClearDistance');
const retractFn = extract('function retractCameraToClearSegment', '\n}', 'retractCameraToClearSegment');

const modSrc = `
${constants}
${minDist}
type CollisionPart = {
  id?: string; px: number; py: number; pz: number;
  hw: number; hh: number; hd: number; rotY: number;
  shapeType: string; cameraSeeThrough?: boolean;
};
${rayFn}
${pointFn}
${segFn}
${retractFn}
export const CAM_SURFACE_MARGIN_ = CAM_SURFACE_MARGIN;
export const MIN_CAMERA_DIST_ = MIN_CAMERA_DIST;
export { rayVsAABB, pointInAnySolidPart, cameraSegmentClearDistance, retractCameraToClearSegment };
`;

const tmpDir = resolve(__dirname, '.tmp-pass22');
mkdirSync(tmpDir, { recursive: true });
const tmpFile = resolve(tmpDir, 'extracted.ts');
writeFileSync(tmpFile, modSrc);

// tsx registers a require hook for .ts, so a synchronous require works here
// (no top-level await - the package is CJS).
const req = createRequire(import.meta.url);
type Api = {
  rayVsAABB: (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number) => number | null;
  pointInAnySolidPart: (x: number, y: number, z: number, parts: any[]) => boolean;
  cameraSegmentClearDistance: (ox: number, oy: number, oz: number, ndx: number, ndy: number, ndz: number, maxDist: number, charX: number, charZ: number, feetY: number, parts: any[]) => number;
  retractCameraToClearSegment: (camX: number, camY: number, camZ: number, ox: number, oy: number, oz: number, charX: number, charZ: number, feetY: number, parts: any[]) => { x: number; y: number; z: number };
  CAM_SURFACE_MARGIN_: number;
  MIN_CAMERA_DIST_: number;
};
const api = req(tmpFile) as Api;

const { retractCameraToClearSegment, cameraSegmentClearDistance, pointInAnySolidPart, rayVsAABB, CAM_SURFACE_MARGIN_: MARGIN } = api;

/** Mirrors CollisionPart from StudioPlayViewport.tsx. */
type Part = {
  id?: string; px: number; py: number; pz: number;
  hw: number; hh: number; hd: number; rotY: number;
  shapeType: string; cameraSeeThrough?: boolean;
};

// ─── Test scaffolding ───
let pass = 0, fail = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failures.push(`${name}${detail ? ` — ${detail}` : ''}`); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}
function dist(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}
/** Is the sphere (center, r) overlapping ANY part? (ground-truth re-implementation) */
function sphereHits(center: { x: number; y: number; z: number }, r: number, parts: Part[], skipParts?: Set<unknown>) {
  for (const p of parts) {
    if (p.cameraSeeThrough) continue;
    if (skipParts?.has(p)) continue;
    const c = Math.cos(p.rotY), s = Math.sin(p.rotY);
    const dx = center.x - p.px, dy = center.y - p.py, dz = center.z - p.pz;
    const lx = dx * c - dz * s, ly = dy, lz = dx * s + dz * c;
    const cx = Math.max(-p.hw, Math.min(p.hw, lx));
    const cy = Math.max(-p.hh, Math.min(p.hh, ly));
    const cz = Math.max(-p.hd, Math.min(p.hd, lz));
    if ((lx - cx) ** 2 + (ly - cy) ** 2 + (lz - cz) ** 2 <= r * r) return true;
  }
  return false;
}
/** First contact of the swept sphere along dir, ground truth (dense sampling, 0.002 steps) */
function sweepGroundTruth(o: [number, number, number], nd: [number, number, number], maxDist: number, r: number, parts: Part[]) {
  const step = 0.002;
  for (let t = 0; t <= maxDist; t += step) {
    const p = { x: o[0] + nd[0] * t, y: o[1] + nd[1] * t, z: o[2] + nd[2] * t };
    if (sphereHits(p, r, parts)) return t;
  }
  return maxDist;
}

// The character: feet at y=0, hitbox ~5 studs tall, chest at 3.0.
const FEET: [number, number, number] = [0, 0, 0];
const CHEST: [number, number, number] = [0, 3.0, 0];
const mkPart = (over: Partial<Part>) => ({
  id: 'x', px: 0, py: 0, pz: 0, hw: 1, hh: 1, hd: 1, rotY: 0, shapeType: 'block', ...over,
} as Part);

console.log('\n=== 0. Constants sane ===');
check(`CAM_SURFACE_MARGIN present (${MARGIN})`, MARGIN === 0.3);

console.log('\n=== 1. Simple wall between character and camera ===');
{
  const wall = [mkPart({ px: 0, py: 3, pz: 8, hw: 4, hh: 4, hd: 0.5 })]; // wall 8 studs behind char
  const cam = { x: 0, y: 4, z: 12 };
  const out = retractCameraToClearSegment(cam.x, cam.y, cam.z, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], wall);
  // wall front face at z=7.5; sweep first contact ≈ 7.5 - 0.35 (sphere) = 7.15; minus margin 0.3 → ~6.85
  check('camera retracted in front of the wall', out.z < 7.5 - 0.3, `z=${out.z.toFixed(3)}`);
  check('camera did not teleport to the character', out.z > 2, `z=${out.z.toFixed(3)}`);
  check('retracted point sphere is clear of the wall (ground truth)', !sphereHits(out, 0.35, wall), `z=${out.z.toFixed(3)}`);
  // and it should NOT falsely report when the wall is far from the segment
}

console.log('\n=== 2. Boxed in (walls on every side) ===');
{
  const room = [
    mkPart({ px: 0, py: 3, pz: 8, hw: 10, hh: 5, hd: 0.5 }),   // back wall  z+8
    mkPart({ px: 0, py: 3, pz: -8, hw: 10, hh: 5, hd: 0.5 }),  // front wall z-8
    mkPart({ px: 8, py: 3, pz: 0, hw: 0.5, hh: 5, hd: 10 }),   // right wall x+8
    mkPart({ px: -8, py: 3, pz: 0, hw: 0.5, hh: 5, hd: 10 }),  // left wall  x-8
    mkPart({ px: 0, py: 8.5, pz: 0, hw: 10, hh: 0.5, hd: 10 }),// ceiling y+8.5
    mkPart({ px: 0, py: -0.5, pz: 0, hw: 10, hh: 0.5, hd: 10 }),// floor y-0.5 (top at 0 = feet)
  ];
  // Desired camera behind the character, pointing at the back wall.
  const cam = { x: 0, y: 4, z: 12 };
  const out = retractCameraToClearSegment(cam.x, cam.y, cam.z, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], room);
  const d = dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] });
  check('camera pulled close to the character (≤ ~7.2 from chest)', d <= 7.5, `d=${d.toFixed(3)} out.z=${out.z.toFixed(3)}`);
  check('camera on the character side of the back wall (z < 7.5)', out.z < 7.5, `z=${out.z.toFixed(3)}`);
  check('camera NOT through the back wall', out.z < 7.5 - 0.35, `z=${out.z.toFixed(3)}`);
  check('camera sphere clear of every wall (ground truth)', !sphereHits(out, 0.35, room), `out=(${out.x.toFixed(2)},${out.y.toFixed(2)},${out.z.toFixed(2)})`);
  check('camera never in front of the character (z ≥ 0)', out.z >= CHEST[2] - 0.01, `z=${out.z.toFixed(3)}`);
}

console.log('\n=== 3. Camera bugged beyond the wall (spring overshoot / teleport) ===');
{
  const wall = [mkPart({ px: 0, py: 3, pz: 8, hw: 4, hh: 4, hd: 0.5 })];
  // Camera ENDS UP 12 studs out - INSIDE/PAST the wall (the old far-face bug):
  const out = retractCameraToClearSegment(0, 4, 12, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], wall);
  check('pulled back to the character side (z < 7.5)', out.z < 7.5 - 0.3, `z=${out.z.toFixed(3)}`);
  check('still a usable distance (not snapped to the chest)', out.z > 2, `z=${out.z.toFixed(3)}`);
  check('result sphere clear (ground truth)', !sphereHits(out, 0.35, wall), `z=${out.z.toFixed(3)}`);
}

console.log('\n=== 4. Low ceiling just above the chest ===');
{
  // Roof passing 0.5 above the chest: sweep contact at ~0.725 (0.5 gap +
  // 0.35 radius along the 12° climb), so the camera settles at ≈0.42 out
  // - a shoulder-cam under the roof, which is exactly the intended
  // "safely go where it should go" for a tight shelter.
  const roof = [mkPart({ px: 0, py: 4.5, pz: 0, hw: 10, hh: 1.0, hd: 10 })]; // bottom at y=3.5
  const cam = { x: 0, y: 5.5, z: 12 }; // desired camera pokes through the roof
  const out = retractCameraToClearSegment(cam.x, cam.y, cam.z, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], roof);
  check('camera retracted under the roof', out.y <= 3.5 - 0.3, `y=${out.y.toFixed(3)}`);
  check('camera pulled to a shoulder distance (0.2 < z < 0.8)', out.z > 0.2 && out.z < 0.8, `z=${out.z.toFixed(3)}`);
  check('result sphere clear of the roof (ground truth)', !sphereHits(out, 0.35, roof), `out=(${out.x.toFixed(2)},${out.y.toFixed(2)},${out.z.toFixed(2)})`);
}

console.log('\n=== 5. Rotated wall (rotY 45°) crossing the segment ===');
{
  // A long wall rotated 45° around Y, passing near the segment. Pass 21's
  // AABB test used the UNrotated extents, so a 45° wall was massively
  // over-conservative on its diagonal and never exact.
  const rot = Math.PI / 4;
  const wall = [mkPart({ px: 3, py: 3, pz: 3, hw: 6, hh: 4, hd: 0.5, rotY: rot })];
  const cam = { x: 0, y: 3.5, z: 12 };
  const nd = [0, 0.5 / 12.08, 12 / 12.08]; // approx normalized toward the cam
  const len = Math.hypot(cam.x, cam.y - 3, cam.z);
  const ndx = 0, ndy = (cam.y - 3) / len, ndz = cam.z / len;
  const gt = sweepGroundTruth(CHEST, [ndx, ndy, ndz], len, 0.35, wall);
  const got = cameraSegmentClearDistance(CHEST[0], CHEST[1], CHEST[2], ndx, ndy, ndz, len, FEET[0], FEET[2], FEET[1], wall);
  check('sphere sweep finds the rotated wall (ground truth says it hits)', gt < len, `gt=${gt.toFixed(3)}`);
  check('reported contact matches ground truth (±0.05)', Math.abs(got - gt) <= 0.05, `got=${got.toFixed(3)} gt=${gt.toFixed(3)}`);
  const out = retractCameraToClearSegment(cam.x, cam.y, cam.z, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], wall);
  check('camera retracted by the rotated wall', dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] }) < len - 1, `d=${dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] }).toFixed(3)}`);
  check('result sphere clear (ground truth)', !sphereHits(out, 0.35, wall), `out=(${out.x.toFixed(2)},${out.y.toFixed(2)},${out.z.toFixed(2)})`);
}

console.log('\n=== 6. Wall only in the MIDDLE of the segment (both endpoints clear) ===');
{
  // A thin wall slice from z=4..5.4 that the ray enters and exits before the
  // endpoint. A naive endpoint-only check reports clear; the real camera is
  // INSIDE the wall at z≈4.7. (Also the classic "camera beyond the wall".)
  const wall = [mkPart({ px: 0, py: 3, pz: 4.7, hw: 4, hh: 4, hd: 0.7 })]; // z 4.0..5.4
  const cam = { x: 0, y: 3, z: 12 };
  const out = retractCameraToClearSegment(cam.x, cam.y, cam.z, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], wall);
  check('mid-segment wall retracts the camera (z < 4.0)', out.z < 4.0 - 0.3, `z=${out.z.toFixed(3)}`);
  check('result sphere clear (ground truth)', !sphereHits(out, 0.35, wall), `z=${out.z.toFixed(3)}`);
}

console.log('\n=== 7. Open room: NO false retraction (the "fake reports") ===');
{
  const floor = [mkPart({ px: 0, py: -0.5, pz: 0, hw: 50, hh: 0.5, hd: 50 })]; // top at y=0, under the feet
  for (const [camY, camZ] of [[2.0, 12], [1.0, 8], [0.4, 3]] as [number, number][]) {
    const cam = { x: 0, y: camY, z: camZ };
    const out = retractCameraToClearSegment(cam.x, cam.y, cam.z, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], floor);
    const len = Math.hypot(cam.x - CHEST[0], cam.y - CHEST[1], cam.z - CHEST[2]);
    const d = dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] });
    check(`no fake retraction (camY=${camY}, camZ=${camZ}): d≈len`, Math.abs(d - len) < 0.06, `d=${d.toFixed(3)} len=${len.toFixed(3)} out.y=${out.y.toFixed(3)}`);
  }
  // Also: a distant wall NEAR the floor plane must not count as "the floor"
  // (the stood-on skip only applies horizontally under the player).
  const distantWall = [mkPart({ px: 20, py: -0.5, pz: 0, hw: 0.5, hh: 0.5, hd: 50 })]; // top y=0, 20 studs to the side
  const seg = cameraSegmentClearDistance(CHEST[0], CHEST[1], CHEST[2], 0, 0, 1, 12, FEET[0], FEET[2], FEET[1], distantWall);
  check('distant low wall not skipped, not hit either (segment at y=3 misses it)', seg === 12, `clear=${seg}`);
}

console.log('\n=== 8. First-person-ish / very close target respected ===');
{
  const noParts: Part[] = [];
  const cam = { x: 0, y: 3.2, z: 0.4 }; // 0.45 from the chest
  const out = retractCameraToClearSegment(cam.x, cam.y, cam.z, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], noParts);
  const len = Math.hypot(cam.x - CHEST[0], cam.y - CHEST[1], cam.z - CHEST[2]);
  check('close target kept as-is', Math.abs(dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] }) - len) < 0.02, `d=${dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] }).toFixed(3)}`);
}

console.log('\n=== 9. Sphere thickness: grazing wall (misses the ray, clips the camera hull) ===');
{
  // Wall 0.2 to the side of the segment, running its WHOLE length: a
  // zero-thickness ray NEVER hits it, but a 0.35-radius sphere DOES at
  // every t. Pass 21 let the camera clip through such walls with its
  // edges. Note: this wall geometry is FORCED (no point on the segment is
  // > 0.35 from the wall), so the invariant here is "retracted + on the
  // near side", not "sphere fully clear".
  const wall = [mkPart({ px: 0.55, py: 3, pz: 6, hw: 0.5, hh: 4, hd: 6 })]; // x 0.05..1.05
  const rayOnly = rayVsAABB(CHEST[0], CHEST[1], CHEST[2], 0, 0, 1, -0.5 + 0.55, -1 + 3, 0, 1.05 + 0.55, 7, 12);
  const seg = cameraSegmentClearDistance(CHEST[0], CHEST[1], CHEST[2], 0, 0, 1, 12, FEET[0], FEET[2], FEET[1], wall);
  check('zero-thickness ray misses the grazing wall (control)', rayOnly === null, `ray=${rayOnly}`);
  check('sphere sweep CATCHES the grazing wall', seg < 12, `clear=${seg.toFixed(3)}`);
  const cam = { x: 0, y: 3, z: 12 };
  const out = retractCameraToClearSegment(cam.x, cam.y, cam.z, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], wall);
  check('camera retracted before the grazing wall (z < 6 − 0.65)', out.z < 6 - 0.65, `z=${out.z.toFixed(3)}`);
  check('camera center on the NEAR side of the wall face (x < 0.05)', out.x < 0.05, `x=${out.x.toFixed(3)}`);
  check('camera center not inside the wall (r→0 test)', !sphereHits(out, 0.001, wall), `out=(${out.x.toFixed(3)},${out.y.toFixed(3)},${out.z.toFixed(3)})`);
}

console.log('\n=== 10. rayVsAABB origin-inside fix (the core boxed-in defect) ===');
{
  // Ray STARTS inside the box: old code returned the FAR face - the exact
  // mechanism that expelled the camera through the wrong side of a wall and
  // made walls stop occluding (the "it lets you look through walls" bug).
  const t = rayVsAABB(0, 0, 0, 0, 0, 1, -1, -1, -1, 1, 1, 10); // origin inside, forward +z
  check('origin-inside returns 0 (contact at the origin), not the far face', t === 0, `t=${t}`);
  const t2 = rayVsAABB(0, 0, 0, 0, 0, -1, -1, -1, -5, -1, -1, 5); // box fully behind
  check('box entirely behind the origin → null', t2 === null, `t=${t2}`);
  const t3 = rayVsAABB(0, 0, 0, 0, 0, 1, -1, -1, 2, 1, 1, 2.5); // box ahead: x/y spans cover 0, z 2..2.5 → hit at 2
  check('normal forward hit still returns the near face', Math.abs((t3 ?? -1) - 2) < 1e-9, `t=${t3}`);
}

console.log('\n=== 11. cameraSeeThrough parts are air to the camera ===');
{
  const seeThroughWall = [mkPart({ px: 0, py: 3, pz: 8, hw: 4, hh: 4, hd: 0.5, cameraSeeThrough: true })];
  const cam = { x: 0, y: 3, z: 12 };
  const out = retractCameraToClearSegment(cam.x, cam.y, cam.z, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], seeThroughWall);
  const len = Math.hypot(cam.x - CHEST[0], cam.y - CHEST[1], cam.z - CHEST[2]);
  check('see-through wall never retracts (d≈len)', Math.abs(dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] }) - len) < 0.02, `d=${dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] }).toFixed(3)}`);
}

console.log('\n=== 12. Randomized fuzz vs ground truth (500 sweeps + retracts) ===');
{
  let worstSweepErr = 0, unclearRetracts = 0, falseRetract = 0, sweepMismatchCount = 0, forcedBuried = 0;
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const fmtParts = (parts: Part[]) =>
    parts.map(p => `p(${p.px.toFixed(2)},${p.py.toFixed(2)},${p.pz.toFixed(2)})h(${p.hw.toFixed(2)},${p.hh.toFixed(2)},${p.hd.toFixed(2)})rot=${p.rotY.toFixed(3)}${p.cameraSeeThrough ? ' seeThrough' : ''}`).join(' | ');
  for (let i = 0; i < 500; i++) {
    // random anchor and direction
    const a: [number, number, number] = [rnd() * 20 - 10, rnd() * 10, rnd() * 20 - 10];
    let dx = rnd() * 2 - 1, dy = rnd() * 2 - 1, dz = rnd() * 2 - 1;
    const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
    const maxDist = 2 + rnd() * 14;
    // 0-4 random parts. Positions start FROM the anchor outward along the
    // segment (t from 0.5) and at least 0.5 clear of the anchor sphere in
    // the perpendicular plane - the character occupies the anchor, so
    // parts overlapping it are physically impossible in-game.
    const parts: Part[] = [];
    for (let p = 0, pn = Math.floor(rnd() * 5); p < pn; p++) {
      const t = 0.5 + rnd() * (maxDist - 0.5);
      // perpendicular offset: random direction, min 0.6+halfsize clear of
      // the anchor
      let ox2 = rnd() * 2 - 1, oy2 = rnd() * 2 - 1, oz2 = rnd() * 2 - 1;
      const ol = Math.hypot(ox2, oy2, oz2) || 1;
      ox2 /= ol; oy2 /= ol; oz2 /= ol;
      const off = 0.7 + rnd() * 6;
      const hw = 0.3 + rnd() * 3, hh = 0.3 + rnd() * 3, hd = 0.3 + rnd() * 3;
      parts.push(mkPart({
        px: a[0] + dx * t + ox2 * off,
        py: a[1] + dy * t + oy2 * off,
        pz: a[2] + dz * t + oz2 * off,
        hw, hh, hd,
        rotY: rnd() * Math.PI, cameraSeeThrough: rnd() < 0.15,
      }));
    }
    // random char/feet for the stood-on skip
    const feet: [number, number, number] = [a[0], 0, a[2]];
    const got = cameraSegmentClearDistance(a[0], a[1], a[2], dx, dy, dz, maxDist, feet[0], feet[2], feet[1], parts);
    const gt = sweepGroundTruth(a, [dx, dy, dz], maxDist, 0.35, parts);
    // A part that triggers the stood-on skip is invisible to the sweep by
    // design; exclude samples where any part is skippable.
    const skippable = parts.some(p => !p.cameraSeeThrough &&
      Math.abs(p.px - feet[0]) < p.hw + 0.75 && Math.abs(p.pz - feet[2]) < p.hd + 0.75 &&
      p.py + p.hh <= feet[1] + 0.35);
    if (!skippable) {
      // The implementation reports contacts with a floor of 0.15 (the
      // "camera may not extend past the body" guard): an anchor contact
      // (gt = 0) is DESIGNED to come back as 0.15.
      const expect = Math.max(0.15, gt);
      const err = Math.abs(got - expect);
      if (err > worstSweepErr) worstSweepErr = err;
      if (err > 0.06) {
        sweepMismatchCount++;
        console.log(`    sweep mismatch: got=${got.toFixed(3)} expect=${expect.toFixed(3)} (gt=${gt.toFixed(3)}) a=${a.map(v => v.toFixed(1))} d=${[dx, dy, dz].map(v => v.toFixed(2))} max=${maxDist.toFixed(1)}\n      ${fmtParts(parts)}`);
      }
    }
    // retract invariant: the camera CENTER never ends inside a solid, and
    // never FALSIFIES an obstruction. (The 0.35 view-margin sphere is NOT
    // the invariant - a wall running parallel to the whole segment keeps
    // every point on it within the margin by construction, exactly like
    // the player hugging a wall: the camera still sits at the near side.)
    // The ONE acceptable exception: the WHOLE segment is buried inside a
    // solid (anchor AND every point up to the desired distance) - then no
    // clear placement exists on the segment at all, and the camera stays
    // near the chest until the character walks out.
    const camPt = { x: a[0] + dx * maxDist, y: a[1] + dy * maxDist, z: a[2] + dz * maxDist };
    const out = retractCameraToClearSegment(camPt.x, camPt.y, camPt.z, a[0], a[1], a[2], feet[0], feet[2], feet[1], parts);
    if (!sphereHits(out, 0.001, parts)) { /* good */ }
    else {
      // verify the failure is geometrically forced: no clear spot anywhere
      // on the segment
      let anyClear = false;
      for (let d = 0.1; d <= maxDist && !anyClear; d += 0.1) {
        if (!sphereHits({ x: a[0] + dx * d, y: a[1] + dy * d, z: a[2] + dz * d }, 0.001, parts)) anyClear = true;
      }
      if (anyClear) {
        unclearRetracts++;
        console.log(`    unclear retract (segment had clear spots!): out=(${out.x.toFixed(2)},${out.y.toFixed(2)},${out.z.toFixed(2)}) a=${a.map(v => v.toFixed(1))} d=${[dx, dy, dz].map(v => v.toFixed(2))} max=${maxDist.toFixed(1)}\n      ${fmtParts(parts)}`);
      } else {
        forcedBuried++; // whole segment inside a solid - no valid placement exists
      }
    }
    // false-positive check: no obstruction anywhere (ground truth sweep
    // clear over full length, endpoint sphere clear) → distance unchanged
    const noneBlocked = sweepGroundTruth(a, [dx, dy, dz], maxDist + 0.36, 0.35, parts) >= maxDist + 0.35 &&
      !sphereHits(camPt, 0.35, parts) && !skippable;
    if (noneBlocked) {
      const dOut = dist(out, { x: a[0], y: a[1], z: a[2] });
      const dCam = dist(camPt, { x: a[0], y: a[1], z: a[2] });
      if (Math.abs(dOut - dCam) > 0.03) { falseRetract++; console.log(`    FALSE retract: moved from ${dCam.toFixed(2)} to ${dOut.toFixed(2)}\n      ${fmtParts(parts)}`); }
    }
  }
  check(`worst sweep error ≤ 0.06 (vs dense ground truth; ${sweepMismatchCount} mismatches)`, worstSweepErr <= 0.06, `worst=${worstSweepErr.toFixed(4)}`);
  check(`every retract center-clear or whole segment buried (forced=${forcedBuried})`, unclearRetracts === 0, `unclear=${unclearRetracts}`);
  check('no false retraction in unobstructed samples', falseRetract === 0, `false=${falseRetract}`);
}

console.log(`\n${'='.repeat(60)}\n${pass} passed, ${fail} failed`);
if (fail > 0) { console.log('FAILURES:\n' + failures.map(f => `  - ${f}`).join('\n')); }
try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
process.exit(fail > 0 ? 1 : 0);
