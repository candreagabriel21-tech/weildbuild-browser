/**
 * verify-pass23-camera.ts — numerical proof that the pass-22 + pass-23
 * camera collision code behaves correctly. The occlusion functions are
 * extracted VERBATIM from StudioPlayViewport.tsx (string slice), written
 * to a temp module, imported and driven through the owner's reported
 * scenarios, so this tests the real shipping code, not a copy.
 *
 * Scenarios:
 *   1-11: the pass-22 set (simple wall, boxed in, bugged-beyond, low
 *         ceiling, rotated wall, mid-segment wall, no false retraction,
 *         close target, grazing wall, rayVsAABB origin-inside,
 *         see-through parts are air).
 *   12:   500-scenario randomized fuzz vs a dense-sampling ground truth.
 *   13:   pass 23 — pressed tight to a wall (initial sphere overlap, path
 *         separates): looking ALONG/away from the wall must NOT glue the
 *         camera to the character; looking INTO the wall must retract.
 *   14:   pass 23 — the final placement keeps every wall surface outside
 *         the render near plane (near=0.01): the validation uses
 *         CAM_NEAR_CLEARANCE (0.06), so a wall corner or an exit face can
 *         never sit inside the near plane and clip away (the
 *         "look through wall corners" bug).
 *   15:   pass 23 — walk-into-a-wall (anchor buried inside the wall while
 *         pressing forward): the camera must land NEAR-CLEAR (outside the
 *         wall, surface in front of the near plane), not inside it.
 *   16:   pass 23 — first person: the retract math (which the frame loop
 *         now applies in FP too) pulls an FP point that is inside a wall
 *         back in front of the wall face.
 *
 * Run:  npx tsx scripts/verify-pass23-camera.ts   (from platform/)
 */
import { readFileSync, writeFileSync, rmSync, mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(resolve(__dirname, '../src/components/studio/StudioPlayViewport.tsx'), 'utf8');

function extractBefore(startMarker: string, endMarker: string, what: string): string {
  const s = src.indexOf(startMarker);
  if (s < 0) throw new Error(`start marker not found (${what})`);
  const e = src.indexOf(endMarker, s + startMarker.length);
  if (e < 0) throw new Error(`end marker not found (${what})`);
  return src.slice(s, e);
}
function extract(startMarker: string, endMarker: string, what: string): string {
  const s = src.indexOf(startMarker);
  if (s < 0) throw new Error(`start marker not found (${what})`);
  const e = src.indexOf(endMarker, s + startMarker.length);
  if (e < 0) throw new Error(`end marker not found (${what})`);
  return src.slice(s, e + endMarker.length);
}

// The margin/radius/near-clearance consts sit between CAM_SURFACE_MARGIN
// and the first doc comment; the point function follows.
const constants = extractBefore('const CAM_SURFACE_MARGIN', '/** pass 22: does the camera sphere', 'consts');
const rayFn = extract('function rayVsAABB', '\n}', 'rayVsAABB');
const pointFn = extract('function pointInAnySolidPart', '\n}', 'pointInAnySolidPart');
const segFn = extract('function cameraSegmentClearDistance', '\n}', 'cameraSegmentClearDistance');
const retractFn = extract('function retractCameraToClearSegment', '\n}', 'retractCameraToClearSegment');
const minDist = extract('const MIN_CAMERA_DIST', '\n', 'MIN_CAMERA_DIST');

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
export const CAM_SPHERE_RADIUS_ = CAM_SPHERE_RADIUS;
export const CAM_NEAR_CLEARANCE_ = CAM_NEAR_CLEARANCE;
export { rayVsAABB, pointInAnySolidPart, cameraSegmentClearDistance, retractCameraToClearSegment };
`;

const tmpDir = resolve(__dirname, '.tmp-pass23');
mkdirSync(tmpDir, { recursive: true });
const tmpFile = resolve(tmpDir, 'extracted.ts');
writeFileSync(tmpFile, modSrc);

const req = createRequire(import.meta.url);
type Api = {
  rayVsAABB: (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number) => number | null;
  pointInAnySolidPart: (x: number, y: number, z: number, parts: Part[], radius?: number) => boolean;
  cameraSegmentClearDistance: (ox: number, oy: number, oz: number, ndx: number, ndy: number, ndz: number, maxDist: number, charX: number, charZ: number, feetY: number, parts: Part[]) => number;
  retractCameraToClearSegment: (camX: number, camY: number, camZ: number, ox: number, oy: number, oz: number, charX: number, charZ: number, feetY: number, parts: Part[]) => { x: number; y: number; z: number };
  CAM_SURFACE_MARGIN_: number;
  CAM_SPHERE_RADIUS_: number;
  CAM_NEAR_CLEARANCE_: number;
};
const api = req(tmpFile) as Api;
const { retractCameraToClearSegment, cameraSegmentClearDistance, pointInAnySolidPart, rayVsAABB, CAM_SURFACE_MARGIN_: MARGIN, CAM_SPHERE_RADIUS_: SPHERE_R, CAM_NEAR_CLEARANCE_: NEAR_C } = api;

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
/** Sphere overlap vs parts (ground truth; rotY honored). */
function sphereHits(center: { x: number; y: number; z: number }, r: number, parts: Part[]) {
  for (const p of parts) {
    if (p.cameraSeeThrough) continue;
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
/** Dense-sampling first contact (ground truth for the sweep). */
function sweepGroundTruth(o: [number, number, number], nd: [number, number, number], maxDist: number, r: number, parts: Part[]) {
  const step = 0.002;
  for (let t = 0; t <= maxDist; t += step) {
    const p = { x: o[0] + nd[0] * t, y: o[1] + nd[1] * t, z: o[2] + nd[2] * t };
    if (sphereHits(p, r, parts)) return t;
  }
  return maxDist;
}

// The character: feet at y=0, hitbox ~5 studs, chest at 3.0.
const FEET: [number, number, number] = [0, 0, 0];
const CHEST: [number, number, number] = [0, 3.0, 0];
const mkPart = (over: Partial<Part>) => ({
  id: 'x', px: 0, py: 0, pz: 0, hw: 1, hh: 1, hd: 1, rotY: 0, shapeType: 'block', ...over,
} as Part);

console.log('\n=== 0. Constants sane ===');
check(`CAM_SURFACE_MARGIN = 0.3`, MARGIN === 0.3);
check(`CAM_SPHERE_RADIUS = 0.35`, SPHERE_R === 0.35);
check(`CAM_NEAR_CLEARANCE = 0.06 (pass 23; > near plane 0.01)`, NEAR_C === 0.06 && NEAR_C > 0.05);

console.log('\n=== 1. Simple wall between character and camera ===');
{
  const wall = [mkPart({ px: 0, py: 3, pz: 8, hw: 4, hh: 4, hd: 0.5 })];
  const out = retractCameraToClearSegment(0, 4, 12, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], wall);
  check('camera retracted in front of the wall', out.z < 7.5 - 0.3, `z=${out.z.toFixed(3)}`);
  check('camera did not teleport to the character', out.z > 2, `z=${out.z.toFixed(3)}`);
  check('retracted point near-clear of the wall', !sphereHits(out, NEAR_C, wall), `z=${out.z.toFixed(3)}`);
}

console.log('\n=== 2. Boxed in (walls on every side) ===');
{
  const room = [
    mkPart({ px: 0, py: 3, pz: 8, hw: 10, hh: 5, hd: 0.5 }),
    mkPart({ px: 0, py: 3, pz: -8, hw: 10, hh: 5, hd: 0.5 }),
    mkPart({ px: 8, py: 3, pz: 0, hw: 0.5, hh: 5, hd: 10 }),
    mkPart({ px: -8, py: 3, pz: 0, hw: 0.5, hh: 5, hd: 10 }),
    mkPart({ px: 0, py: 8.5, pz: 0, hw: 10, hh: 0.5, hd: 10 }),
    mkPart({ px: 0, py: -0.5, pz: 0, hw: 10, hh: 0.5, hd: 10 }),
  ];
  const out = retractCameraToClearSegment(0, 4, 12, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], room);
  const d = dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] });
  check('camera pulled close to the character (≤ ~7.2 from chest)', d <= 7.5, `d=${d.toFixed(3)} out.z=${out.z.toFixed(3)}`);
  check('camera on the character side of the back wall (z < 7.5)', out.z < 7.5, `z=${out.z.toFixed(3)}`);
  check('camera near-clear of every wall', !sphereHits(out, NEAR_C, room), `out=(${out.x.toFixed(2)},${out.y.toFixed(2)},${out.z.toFixed(2)})`);
  check('camera never in front of the character (z ≥ 0)', out.z >= CHEST[2] - 0.01, `z=${out.z.toFixed(3)}`);
}

console.log('\n=== 3. Camera bugged beyond the wall (spring overshoot) ===');
{
  const wall = [mkPart({ px: 0, py: 3, pz: 8, hw: 4, hh: 4, hd: 0.5 })];
  const out = retractCameraToClearSegment(0, 4, 12, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], wall);
  check('pulled back to the character side (z < 7.5)', out.z < 7.5 - 0.3, `z=${out.z.toFixed(3)}`);
  check('still a usable distance (not snapped to the chest)', out.z > 2, `z=${out.z.toFixed(3)}`);
  check('result near-clear', !sphereHits(out, NEAR_C, wall), `z=${out.z.toFixed(3)}`);
}

console.log('\n=== 4. Low ceiling just above the chest ===');
{
  const roof = [mkPart({ px: 0, py: 4.5, pz: 0, hw: 10, hh: 1.0, hd: 10 })];
  const out = retractCameraToClearSegment(0, 5.5, 12, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], roof);
  check('camera retracted under the roof', out.y <= 3.5 - 0.3, `y=${out.y.toFixed(3)}`);
  check('camera pulled to a shoulder distance (0.2 < z < 0.8)', out.z > 0.2 && out.z < 0.8, `z=${out.z.toFixed(3)}`);
  check('result near-clear of the roof', !sphereHits(out, NEAR_C, roof), `out=(${out.x.toFixed(2)},${out.y.toFixed(2)},${out.z.toFixed(2)})`);
}

console.log('\n=== 5. Rotated wall (rotY 45°) crossing the segment ===');
{
  const wall = [mkPart({ px: 3, py: 3, pz: 3, hw: 6, hh: 4, hd: 0.5, rotY: Math.PI / 4 })];
  const cam = { x: 0, y: 3.5, z: 12 };
  const len = Math.hypot(cam.x, cam.y - 3, cam.z);
  const ndx = 0, ndy = (cam.y - 3) / len, ndz = cam.z / len;
  const gt = sweepGroundTruth(CHEST, [ndx, ndy, ndz], len, 0.35, wall);
  const got = cameraSegmentClearDistance(CHEST[0], CHEST[1], CHEST[2], ndx, ndy, ndz, len, FEET[0], FEET[2], FEET[1], wall);
  check('sphere sweep finds the rotated wall', gt < len, `gt=${gt.toFixed(3)}`);
  check('reported contact matches ground truth (±0.05)', Math.abs(got - gt) <= 0.05, `got=${got.toFixed(3)} gt=${gt.toFixed(3)}`);
  const out = retractCameraToClearSegment(cam.x, cam.y, cam.z, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], wall);
  check('camera retracted by the rotated wall', dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] }) < len - 1, `d=${dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] }).toFixed(3)}`);
  check('result near-clear', !sphereHits(out, NEAR_C, wall), `out=(${out.x.toFixed(2)},${out.y.toFixed(2)},${out.z.toFixed(2)})`);
}

console.log('\n=== 6. Wall only in the MIDDLE of the segment ===');
{
  const wall = [mkPart({ px: 0, py: 3, pz: 4.7, hw: 4, hh: 4, hd: 0.7 })];
  const out = retractCameraToClearSegment(0, 3, 12, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], wall);
  check('mid-segment wall retracts the camera (z < 4.0)', out.z < 4.0 - 0.3, `z=${out.z.toFixed(3)}`);
  check('result near-clear', !sphereHits(out, NEAR_C, wall), `z=${out.z.toFixed(3)}`);
}

console.log('\n=== 7. Open room: NO false retraction ===');
{
  const floor = [mkPart({ px: 0, py: -0.5, pz: 0, hw: 50, hh: 0.5, hd: 50 })];
  for (const [camY, camZ] of [[2.0, 12], [1.0, 8], [0.4, 3]] as [number, number][]) {
    const cam = { x: 0, y: camY, z: camZ };
    const out = retractCameraToClearSegment(cam.x, cam.y, cam.z, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], floor);
    const len = Math.hypot(cam.x - CHEST[0], cam.y - CHEST[1], cam.z - CHEST[2]);
    const d = dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] });
    check(`no fake retraction (camY=${camY}, camZ=${camZ}): d≈len`, Math.abs(d - len) < 0.06, `d=${d.toFixed(3)} len=${len.toFixed(3)}`);
  }
}

console.log('\n=== 8. Very close target respected ===');
{
  const noParts: Part[] = [];
  const cam = { x: 0, y: 3.2, z: 0.4 };
  const out = retractCameraToClearSegment(cam.x, cam.y, cam.z, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], noParts);
  const len = Math.hypot(cam.x - CHEST[0], cam.y - CHEST[1], cam.z - CHEST[2]);
  check('close target kept as-is', Math.abs(dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] }) - len) < 0.02, `d=${dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] }).toFixed(3)}`);
}

console.log('\n=== 9. Sphere thickness: grazing wall ===');
{
  // A wall slab the segment passes at 0.05 to the side MID-SEGMENT: a
  // zero-thickness ray NEVER hits it, but a 0.35-radius sphere DOES (the
  // sweep finds a contact the ray found none of - the whole point of
  // Check B being a SphereCast). A wall running PARALLEL to the whole
  // segment (pass-22's geometry) is now deliberately NOT a contact - see
  // test 13: retracting for a wall the line never crosses is the gluing
  // the owner reported.
  const wall = [mkPart({ px: 0.55, py: 3, pz: 2.525, hw: 0.5, hh: 4, hd: 0.525 })]; // x 0.05..1.05, z 2..3.05
  const rayOnly = rayVsAABB(CHEST[0], CHEST[1], CHEST[2], 0, 0, 1, 0.05, -1, 2, 1.05, 7, 3.05);
  const seg = cameraSegmentClearDistance(CHEST[0], CHEST[1], CHEST[2], 0, 0, 1, 12, FEET[0], FEET[2], FEET[1], wall);
  check('zero-thickness ray misses the grazing wall (control)', rayOnly === null, `ray=${rayOnly}`);
  check('sphere sweep CATCHES the grazing wall (contact ≈ 1.65)', seg < 2.0, `clear=${seg.toFixed(3)}`);
  const out = retractCameraToClearSegment(0, 3, 12, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], wall);
  check('camera retracted before the grazing wall (z < 1.65)', out.z < 1.65, `z=${out.z.toFixed(3)}`);
  check('camera near-clear of the wall', !sphereHits(out, NEAR_C, wall), `out=(${out.x.toFixed(3)},${out.y.toFixed(3)},${out.z.toFixed(3)})`);
}

console.log('\n=== 10. rayVsAABB origin-inside fix ===');
{
  const t = rayVsAABB(0, 0, 0, 0, 0, 1, -1, -1, -1, 1, 1, 10);
  check('origin-inside returns 0, not the far face', t === 0, `t=${t}`);
  const t2 = rayVsAABB(0, 0, 0, 0, 0, -1, -1, -1, -5, -1, -1, 5);
  check('box entirely behind the origin → null', t2 === null, `t=${t2}`);
  const t3 = rayVsAABB(0, 0, 0, 0, 0, 1, -1, -1, 2, 1, 1, 2.5);
  check('normal forward hit still returns the near face', Math.abs((t3 ?? -1) - 2) < 1e-9, `t=${t3}`);
}

console.log('\n=== 11. cameraSeeThrough parts are air ===');
{
  const stWall = [mkPart({ px: 0, py: 3, pz: 8, hw: 4, hh: 4, hd: 0.5, cameraSeeThrough: true })];
  const cam = { x: 0, y: 3, z: 12 };
  const out = retractCameraToClearSegment(cam.x, cam.y, cam.z, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], stWall);
  const len = Math.hypot(cam.x - CHEST[0], cam.y - CHEST[1], cam.z - CHEST[2]);
  check('see-through wall never retracts (d≈len)', Math.abs(dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] }) - len) < 0.02, `d=${dist(out, { x: CHEST[0], y: CHEST[1], z: CHEST[2] }).toFixed(3)}`);
}

console.log('\n=== 12. Randomized fuzz vs ground truth (500 sweeps + retracts) ===');
{
  let worstSweepErr = 0, badRetracts = 0, falseRetract = 0, sweepMismatchCount = 0, forcedBuried = 0;
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const fmtParts = (parts: Part[]) =>
    parts.map(p => `p(${p.px.toFixed(2)},${p.py.toFixed(2)},${p.pz.toFixed(2)})h(${p.hw.toFixed(2)},${p.hh.toFixed(2)},${p.hd.toFixed(2)})rot=${p.rotY.toFixed(3)}${p.cameraSeeThrough ? ' seeThrough' : ''}`).join(' | ');
  /** Per-part ground truth for the pass-23 rule (dense sampling):
   *  - clean start (anchor sphere outside this part): contact = first
   *    sphere contact;
   *  - initial overlap: contact = center-entry t, or NO contact if the
   *    center path never enters within maxDist.
   *  Part-level contacts combined by min; no contact → maxDist. */
  const expectFor = (a: [number, number, number], nd: [number, number, number], maxDist: number, parts: Part[]): number => {
    let best = maxDist;
    for (const p of parts) {
      if (p.cameraSeeThrough) continue;
      // sphere path & center path contacts by dense sampling
      let sphereT = -1;
      for (let t = 0; t <= maxDist; t += 0.002) {
        if (sphereHits({ x: a[0] + nd[0] * t, y: a[1] + nd[1] * t, z: a[2] + nd[2] * t }, 0.35, [p])) { sphereT = t; break; }
      }
      if (sphereT < 0) continue; // sphere never touches this part
      const initiallyOverlapping = sphereT <= 0.004; // contact at t≈0 → initial overlap
      if (!initiallyOverlapping) {
        best = Math.min(best, Math.max(0.15, sphereT));
        continue;
      }
      // initial overlap: center-entry or nothing
      let centerT = -1;
      for (let t = 0; t <= maxDist; t += 0.002) {
        if (sphereHits({ x: a[0] + nd[0] * t, y: a[1] + nd[1] * t, z: a[2] + nd[2] * t }, 0.0001, [p])) { centerT = t; break; }
      }
      if (centerT >= 0) best = Math.min(best, Math.max(0.15, centerT));
      // else: separating/parallel - no contact from this part
    }
    return best;
  };
  for (let i = 0; i < 500; i++) {
    const a: [number, number, number] = [rnd() * 20 - 10, rnd() * 10, rnd() * 20 - 10];
    let dx = rnd() * 2 - 1, dy = rnd() * 2 - 1, dz = rnd() * 2 - 1;
    const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
    const maxDist = 2 + rnd() * 14;
    const parts: Part[] = [];
    for (let p = 0, pn = Math.floor(rnd() * 5); p < pn; p++) {
      const t = 0.5 + rnd() * (maxDist - 0.5);
      let ox2 = rnd() * 2 - 1, oy2 = rnd() * 2 - 1, oz2 = rnd() * 2 - 1;
      const ol = Math.hypot(ox2, oy2, oz2) || 1;
      ox2 /= ol; oy2 /= ol; oz2 /= ol;
      const off = 0.7 + rnd() * 6;
      parts.push(mkPart({
        px: a[0] + dx * t + ox2 * off,
        py: a[1] + dy * t + oy2 * off,
        pz: a[2] + dz * t + oz2 * off,
        hw: 0.3 + rnd() * 3, hh: 0.3 + rnd() * 3, hd: 0.3 + rnd() * 3,
        rotY: rnd() * Math.PI, cameraSeeThrough: rnd() < 0.15,
      }));
    }
    const feet: [number, number, number] = [a[0], 0, a[2]];
    const skippable = parts.some(p => !p.cameraSeeThrough &&
      Math.abs(p.px - feet[0]) < p.hw + 0.75 && Math.abs(p.pz - feet[2]) < p.hd + 0.75 &&
      p.py + p.hh <= feet[1] + 0.35);
    const got = cameraSegmentClearDistance(a[0], a[1], a[2], dx, dy, dz, maxDist, feet[0], feet[2], feet[1], parts);
    const expect = expectFor(a, [dx, dy, dz], maxDist, parts);
    if (!skippable) {
      const err = Math.abs(got - expect);
      if (err > worstSweepErr) worstSweepErr = err;
      if (err > 0.08) { sweepMismatchCount++; console.log(`    sweep mismatch: got=${got.toFixed(3)} expect=${expect.toFixed(3)}\n      a=${a.map(v => v.toFixed(1))} d=${[dx, dy, dz].map(v => v.toFixed(2))} max=${maxDist.toFixed(1)}\n      ${fmtParts(parts)}`); }
    }
    const camPt = { x: a[0] + dx * maxDist, y: a[1] + dy * maxDist, z: a[2] + dz * maxDist };
    const out = retractCameraToClearSegment(camPt.x, camPt.y, camPt.z, a[0], a[1], a[2], feet[0], feet[2], feet[1], parts);
    // invariant: near-clear, or center-clear-only (hairline), or forced.
    if (!sphereHits(out, NEAR_C, parts)) { /* good */ }
    else {
      let anyNearClear = false;
      let firstNear = -1;
      for (let d = 0.02; d <= maxDist; d += 0.1) {
        if (!sphereHits({ x: a[0] + dx * d, y: a[1] + dy * d, z: a[2] + dz * d }, NEAR_C, parts)) { anyNearClear = true; firstNear = d; break; }
      }
      const centerClear = !sphereHits(out, 0.001, parts);
      if (anyNearClear && !centerClear) { badRetracts++; console.log(`    unclear retract (near-clear at d=${firstNear?.toFixed(2)} of ${maxDist.toFixed(1)}): out=(${out.x.toFixed(2)},${out.y.toFixed(2)},${out.z.toFixed(2)})\n      a=${a.map(v => v.toFixed(2))} d=${[dx, dy, dz].map(v => v.toFixed(3))}\n      ${fmtParts(parts)}`); }
      else if (!centerClear) {
        // tier-3 fallback (safe=0.1, out center inside a part): acceptable
        // ONLY when no valid spot exists on the segment at all (whole
        // segment buried - the character is inside geometry; it clears on
        // walking out). Flag when a center-clear spot existed and was missed.
        let anyCenterClear = false;
        for (let d = 0.02; d <= maxDist; d += 0.1) {
          if (!sphereHits({ x: a[0] + dx * d, y: a[1] + dy * d, z: a[2] + dz * d }, 0.001, parts)) { anyCenterClear = true; break; }
        }
        if (anyCenterClear) { badRetracts++; console.log(`    missed center-clear spot: out=(${out.x.toFixed(2)},${out.y.toFixed(2)},${out.z.toFixed(2)})\n      a=${a.map(v => v.toFixed(2))} d=${[dx, dy, dz].map(v => v.toFixed(3))}\n      ${fmtParts(parts)}`); }
        else forcedBuried++;
      }
      else forcedBuried++;
    }
    const gtSphereFull = sweepGroundTruth(a, [dx, dy, dz], maxDist + 0.36, 0.35, parts);
    const noneBlocked = gtSphereFull >= maxDist + 0.35 &&
      !sphereHits(camPt, 0.35, parts) && !skippable;
    if (noneBlocked) {
      const dOut = dist(out, { x: a[0], y: a[1], z: a[2] });
      const dCam = dist(camPt, { x: a[0], y: a[1], z: a[2] });
      if (Math.abs(dOut - dCam) > 0.03) { falseRetract++; console.log(`    FALSE retract: ${dCam.toFixed(2)} → ${dOut.toFixed(2)}\n      ${fmtParts(parts)}`); }
    }
  }
  check(`worst sweep error ≤ 0.08 (${sweepMismatchCount} mismatches)`, worstSweepErr <= 0.08, `worst=${worstSweepErr.toFixed(4)}`);
  check('every retract near-clear / center-clear / forced', badRetracts === 0, `bad=${badRetracts}`);
  check('no false retraction in unobstructed samples', falseRetract === 0, `false=${falseRetract}`);
}

console.log('\n=== 13. pass 23: pressed tight to a wall (initial sphere overlap) ===');
{
  // The character capsule (radius ~0.24) presses against a wall face at
  // z=0.45 (wall from z=0.45). The chest anchor is at z=0; the 0.35 anchor
  // sphere overlaps the wall face (0.45 - 0.35 = 0.10 < 0.35) while the
  // anchor CENTER is outside the wall (0.45 away).
  const wall = [mkPart({ px: 0, py: 3, pz: 5, hw: 8, hh: 5, hd: 4.55 })]; // face at z=0.45
  // anchor chest (0,3,0): sphere (r=0.35) overlaps the face (gap 0.45-0.35=0.10<=r? 0.45>0.35 → NO overlap of CENTER+0.35... the sphere spans z∈[-0.35,0.35]; the wall face is at z=0.45 → NOT overlapping yet. Press harder: wall face at z=0.3 (pz=5, hd=4.7):
  const pressed = [mkPart({ px: 0, py: 3, pz: 5, hw: 8, hh: 5, hd: 4.7 })]; // face at z=0.30
  // Sphere at chest spans z∈[-0.35,0.35] vs face 0.30 → overlap 0.05: INITIAL
  // sphere overlap with center outside the wall (center z=0, 0.30 clear of face).
  // Looking ALONG the wall (parallel, e.g. +x): the path never enters, the
  // sphere separates from the face going sideways? Along +x the sphere stays
  // overlapping (the face is infinite in x within the wall's extent) - the
  // center path never enters (dMin > 0), so NO contact: camera may extend.
  const lookAlong = cameraSegmentClearDistance(CHEST[0], CHEST[1], CHEST[2], 1, 0, 0, 10, FEET[0], FEET[2], FEET[1], pressed);
  check('looking ALONG the pressed wall: no contact (camera may extend)', lookAlong >= 10, `clear=${lookAlong.toFixed(3)}`);
  // Full retract: desired camera 10 studs out along +x (parallel to wall) - must NOT glue to the character.
  const outParallel = retractCameraToClearSegment(10, 3, 0, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], pressed);
  check('retract along the wall: camera NOT glued to the character (d > 5)', dist(outParallel, { x: CHEST[0], y: CHEST[1], z: CHEST[2] }) > 5, `d=${dist(outParallel, { x: CHEST[0], y: CHEST[1], z: CHEST[2] }).toFixed(3)} out=(${outParallel.x.toFixed(2)},${outParallel.y.toFixed(2)},${outParallel.z.toFixed(2)})`);
  // Looking INTO the wall (+z): contact at the CENTER-ENTRY - the wall
  // face (z=0.30), not the old 0.15 floor. The camera then sits between
  // the anchor and the face.
  const intoWall = cameraSegmentClearDistance(CHEST[0], CHEST[1], CHEST[2], 0, 0, 1, 10, FEET[0], FEET[2], FEET[1], pressed);
  check('looking INTO the pressed wall: contact at the wall face (≈0.30 ±0.06)', Math.abs(intoWall - 0.30) <= 0.06, `clear=${intoWall.toFixed(3)}`);
  const outInto = retractCameraToClearSegment(0, 3.2, 10, CHEST[0], CHEST[1], CHEST[2], FEET[0], FEET[2], FEET[1], pressed);
  // expected: near-clear spot just in front of the face (0.30 face - 0.06 clearance + step)
  check('retract into the wall: lands in FRONT of the wall face (z < 0.30)', outInto.z < 0.30, `z=${outInto.z.toFixed(3)}`);
  check('retract into the wall: near-clear in front of the face', !sphereHits(outInto, NEAR_C, pressed), `z=${outInto.z.toFixed(3)}`);
  // And looking AWAY from the wall (-z): no contact at all.
  const away = cameraSegmentClearDistance(CHEST[0], CHEST[1], CHEST[2], 0, 0, -1, 10, FEET[0], FEET[2], FEET[1], pressed);
  check('looking AWAY from the pressed wall: no contact', away >= 10, `clear=${away.toFixed(3)}`);
}

console.log('\n=== 14. pass 23: near-plane clearance at a wall corner ===');
{
  // A wall corner: two walls meeting at 90°, the segment exits at a grazing
  // angle across the corner line. The old 0.001 validation could land the
  // camera with the wall surface within 0.01 of the camera position (inside
  // the near plane) - the wall clipped away: see-through at the corner.
  const corner = [
    mkPart({ px: 4, py: 3, pz: 4, hw: 4, hh: 5, hd: 0.5 }),   // wall A: z 3.5..4.5, x 0..8
    mkPart({ px: 4, py: 3, pz: 4, hw: 0.5, hh: 5, hd: 4 }),   // wall B: x 3.5..4.5, z 0..8
  ];
  // Anchor near the corner point (4, 3, 4) - the character stands just
  // inside the corner; camera looks out diagonally.
  const anchor: [number, number, number] = [3.3, 3, 3.3];
  const camPt = { x: 10, y: 4, z: 2 };
  const out = retractCameraToClearSegment(camPt.x, camPt.y, camPt.z, anchor[0], anchor[1], anchor[2], anchor[0], anchor[2], 0, corner);
  check('corner retract: camera CENTER not inside either wall', !sphereHits(out, 0.001, corner), `out=(${out.x.toFixed(3)},${out.y.toFixed(3)},${out.z.toFixed(3)})`);
  const nearD = Math.min(
    sphereHits(out, NEAR_C, corner) ? Infinity : 0,
  );
  void nearD;
  check('corner retract: every wall surface ≥ 0.06 outside the camera', !sphereHits(out, NEAR_C, corner), `out=(${out.x.toFixed(3)},${out.y.toFixed(3)},${out.z.toFixed(3)})`);
}

console.log('\n=== 15. pass 23: walking INTO a wall (pressed face-on, thin wall) ===');
{
  // The character walks into a wall face-on: the capsule (radius 0.24)
  // presses against the face; the chest anchor is 0.24 from it, with the
  // 0.35 anchor sphere overlapping the wall. The camera must land BETWEEN
  // the anchor and the wall face - near-clear of it, wall in front of the
  // lens - never inside the wall (backfaces culled → see-through), never
  // past the far face (character hidden behind the wall).
  const wall = [mkPart({ px: 0, py: 3, pz: 0.74, hw: 8, hh: 5, hd: 0.5 })]; // face at z=0.24, far face 1.24
  const anchor: [number, number, number] = [0, 3, 0]; // chest, 0.24 from the face
  // Desired camera 10 studs out on a slightly rising line (typical orbit):
  const out = retractCameraToClearSegment(0, 4, 10, anchor[0], anchor[1], anchor[2], anchor[0], anchor[2], 0, wall);
  check('walked-into wall: camera stays in front of the face (z < 0.24)', out.z < 0.24, `z=${out.z.toFixed(3)}`);
  check('walked-into wall: camera near-clear of the face (0.06+)', !sphereHits(out, NEAR_C, wall), `out=(${out.x.toFixed(3)},${out.y.toFixed(3)},${out.z.toFixed(3)})`);
  check('walked-into wall: camera NOT past the far face (z < 1.24 - it must not go through the wall)', out.z < 1.24 - 0.06, `z=${out.z.toFixed(3)}`);
  // And from the other side: desired camera BEHIND the character (looking
  // back over the shoulder, away from the wall): free extension.
  const outBack = retractCameraToClearSegment(0, 4, -10, anchor[0], anchor[1], anchor[2], anchor[0], anchor[2], 0, wall);
  check('looking away from the pressed wall: camera extends freely (d≈10)', Math.abs(dist(outBack, { x: 0, y: 3, z: 0 }) - Math.hypot(10, 1)) < 0.1, `d=${dist(outBack, { x: 0, y: 3, z: 0 }).toFixed(3)}`);
}

console.log('\n=== 16. pass 23: first person - FP point inside a wall pulls in front ===');
{
  // In FP the camera point is 0.3 in front of the head. Pressing face-on
  // into a wall (face at z=0.24 - just past the head sphere), the FP point
  // (0, headY, 0.3+) is INSIDE the wall. The same chest-anchored retract
  // (which the frame loop now applies in FP too) must pull it in front of
  // the face. Model the head at chest-height+1.6 with the wall face at
  // z=0.25; FP point at z=0.55 from the chest line.
  const wall = [mkPart({ px: 0, py: 5, pz: 5.25, hw: 8, hh: 5, hd: 5 })]; // face at z=0.25
  const fpAnchor: [number, number, number] = [0, 3, 0];
  // desired FP point: 0.3 in front of head (head ≈ chest+0.2 for this test
  // at height 4.8): point at (0, 4.8, 0.55) - inside the wall (face 0.25).
  const fpPoint = { x: 0, y: 4.6, z: 0.55 };
  const out = retractCameraToClearSegment(fpPoint.x, fpPoint.y, fpPoint.z, fpAnchor[0], fpAnchor[1], fpAnchor[2], fpAnchor[0], fpAnchor[2], 0, wall);
  check('FP point inside the wall pulled back in front of the face', out.z < 0.25, `z=${out.z.toFixed(3)}`);
  check('FP result near-clear of the wall face', !sphereHits(out, NEAR_C, wall), `out=(${out.x.toFixed(3)},${out.y.toFixed(3)},${out.z.toFixed(3)})`);
}

console.log(`\n${'='.repeat(60)}\n${pass} passed, ${fail} failed`);
if (fail > 0) { console.log('FAILURES:\n' + failures.map(f => `  - ${f}`).join('\n')); }
try { rmSync(tmpDir, { recursive: true, force: true }); } catch {}
process.exit(fail > 0 ? 1 : 0);
