/**
 * verify-pass25-camera-popper.ts - behavioural proof that the pass-25
 * camera occlusion (Roblox Popper.lua, ported to
 * src/lib/game-engine/camera-popper.ts) fixes the owner's two reports and
 * honors every part state.
 *
 *   1. "Walking up a wedge/inclined object gives the camera a heart
 *      attack" - the popper raycasts the wedge's REAL triangular prism,
 *      so the air above the slope is air: a character ascending a ramp
 *      gets ZERO retraction at every step (scenario 2), where the old
 *      full-box treatment collided with geometry that does not exist.
 *
 *   2. "Looking through walls is a simple gesture away at the edges" -
 *      the popper sweeps the near-plane RECT (4 corner rays) from the
 *      subject to the camera, so a wall crossing the frame edge near the
 *      lens is a HARD limit and the camera pops in front of it (scenario
 *      4); walls poking the mid-distance frame edge without hiding the
 *      subject are soft and correctly NOT applied (no yank - the Roblox
 *      behaviour the owner asked to copy).
 *
 *   3. "Objects have states like size, rotation and so much more" -
 *      exact raycasts per shape (block/wedge/sphere-ellipsoid/cylinder)
 *      with FULL Euler rotation (scenario 7 + fuzz vs an independent
 *      three.js Object3D ground truth), plus the occluder state filters
 *      live in the collision cache (canCollide / transparency /
 *      cameraCanLookThrough - asserted by the source-invariant script
 *      scripts/verify-pass25.ts).
 *
 * Also verified: the classic wall pop, hard-vs-soft classification,
 * soft→hard promotion (camera passed through an obstruction last frame),
 * dead-reckoning (walking out from behind a wall end does not yank),
 * first person, boxed-in collapse, and a randomized fuzz of the exact
 * interval math + the hard-limit guarantee.
 *
 * Run:  npx tsx scripts/verify-pass25-camera-popper.ts   (from platform/)
 */
import * as THREE from 'three';
import {
  CameraPopper, makePopperPart, rayPartInterval, lastRayHit, pointInPart,
  POPPER_NEAR_Z,
} from '../src/lib/game-engine/camera-popper';
import type { PopperPart, PopperShape, BodyScale } from '../src/lib/game-engine/camera-popper';

// Test scaffolding
let pass = 0, fail = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failures.push(`${name}${detail ? ` - ${detail}` : ''}`); console.log(`  ✗ ${name}${detail ? ` - ${detail}` : ''}`); }
}
const near = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;

// Ground truth: independent of the implementation under test
// Points/rays are transformed into part-local space through three.js's
// FULL matrix pipeline (Object3D + updateMatrixWorld + worldToLocal),
// then classified against the shape's analytic solid.

interface GTSpec {
  px: number; py: number; pz: number;
  hw: number; hh: number; hd: number;
  rx: number; ry: number; rz: number; // Euler DEGREES
  shape: PopperShape;
}
const _gtObj = new THREE.Object3D();
function gtInside(spec: GTSpec, x: number, y: number, z: number): boolean {
  _gtObj.position.set(spec.px, spec.py, spec.pz);
  _gtObj.rotation.set(spec.rx * Math.PI / 180, spec.ry * Math.PI / 180, spec.rz * Math.PI / 180, 'XYZ');
  _gtObj.updateMatrixWorld(true);
  const v = _gtObj.worldToLocal(new THREE.Vector3(x, y, z));
  const lx = v.x, ly = v.y, lz = v.z;
  const { hw, hh, hd, shape } = spec;
  if (shape === 'sphere') {
    return (lx * lx) / (hw * hw) + (ly * ly) / (hh * hh) + (lz * lz) / (hd * hd) <= 1;
  }
  if (shape === 'cylinder') {
    if (Math.abs(ly) > hh) return false;
    return (lx * lx) / (hw * hw) + (lz * lz) / (hd * hd) <= 1;
  }
  if (shape === 'wedge') {
    if (lx < -hw || lx > hw) return false;
    if (ly < -hh) return false;
    if (lz > hd) return false;
    return hd * ly - hh * lz <= 0;
  }
  return Math.abs(lx) <= hw && Math.abs(ly) <= hh && Math.abs(lz) <= hd;
}

/** Dense-sampled entry/exit of a ray vs one part (ground truth). */
function gtRayInterval(spec: GTSpec, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number) {
  const step = 0.002;
  let enter = -1;
  for (let t = 0; t <= maxT; t += step) {
    if (gtInside(spec, ox + dx * t, oy + dy * t, oz + dz * t)) { enter = t; break; }
  }
  if (enter < 0) return null;
  let exit = enter;
  let t = enter + step;
  for (; t <= maxT; t += step) {
    if (gtInside(spec, ox + dx * t, oy + dy * t, oz + dz * t)) exit = t;
    else break;
  }
  // still inside at maxT: extend the probe past it - the implementation
  // returns the TRUE (unclamped) exit because the hard/soft classification
  // compares it against the target plane beyond maxT.
  if (exit >= maxT - step) {
    for (t = maxT + step; t <= maxT + 30; t += step) {
      if (gtInside(spec, ox + dx * t, oy + dy * t, oz + dz * t)) exit = t;
      else break;
    }
  }
  return { enter, exit };
}

/** Build a spec + PopperPart pair. */
function mkSpec(
  px: number, py: number, pz: number,
  sx: number, sy: number, sz: number,
  rx: number, ry: number, rz: number,
  shape: PopperShape,
): { spec: GTSpec; part: PopperPart } {
  return {
    spec: { px, py, pz, hw: sx / 2, hh: sy / 2, hd: sz / 2, rx, ry, rz, shape },
    part: makePopperPart(px, py, pz, sx, sy, sz, rx, ry, rz, shape, 'test'),
  };
}

// Deterministic RNG for the fuzz sections.
function mkRng(seed: number) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
}

const FOV = 50;
const ASPECT = 16 / 9;
const N = POPPER_NEAR_Z;
const DEFAULT_SCALE: BodyScale = { x: 1, y: 1, z: 1 };

/** Fresh popper with the previous camera transform set (for promotion). */
function popperWithPrevCam(px: number, py: number, pz: number, fwd: [number, number, number]) {
  const p = new CameraPopper();
  const f = new THREE.Vector3(...fwd).normalize();
  let rx = -f.z, ry = 0, rz = f.x;
  const rl = Math.hypot(rx, ry, rz);
  if (rl < 1e-6) { rx = 1; ry = 0; rz = 0; } else { rx /= rl; rz /= rl; }
  const ux = ry * f.z - rz * f.y, uy = rz * f.x - rx * f.z, uz = rx * f.y - ry * f.x;
  p.notifyCameraPlaced(px, py, pz, f.x, f.y, f.z, rx, ry, rz, ux, uy, uz);
  p.notifyLook(0, 0.5, 1000);
  return p;
}

/** The 4 corner-ray origins + direction, replicating compute()'s basis. */
function cornerRays(ax: number, ay: number, az: number, fzx: number, fzy: number, fzz: number, fovDeg: number, aspect: number) {
  const ffx = -fzx, ffy = -fzy, ffz = -fzz;
  let rx = -ffz, ry = 0, rz = ffx;
  const rl = Math.hypot(rx, ry, rz);
  if (rl < 1e-6) { rx = 1; ry = 0; rz = 0; } else { rx /= rl; rz /= rl; }
  const ux = ry * ffz - rz * ffy, uy = rz * ffx - rx * ffz, uz = rx * ffy - ry * ffx;
  const projY = 2 * Math.tan(fovDeg * Math.PI / 360);
  const projX = aspect * projY;
  const origins: Array<[number, number, number]> = [];
  for (let vx = 0; vx <= 1; vx++) {
    for (let vy = 0; vy <= 1; vy++) {
      const wx = (vx - 0.5) * projX, wy = (vy - 0.5) * projY;
      origins.push([
        ax + N * (rx * wx + ux * wy),
        ay + N * (ry * wx + uy * wy),
        az + N * (rz * wx + uz * wy),
      ]);
    }
  }
  return origins;
}

console.log('\n=== 0. Constants ===');
check('POPPER_NEAR_Z = 0.35 (the lens buffer, same budget as the old CAM_SPHERE_RADIUS)', N === 0.35);

console.log('\n=== 1. Exact shape + full-rotation raycasts (vs three.js ground truth) ===');
{
  const rnd = mkRng(1234);
  let pointMismatch = 0, rayBad = 0, intervals = 0;
  for (let i = 0; i < 400; i++) {
    const shapes: PopperShape[] = ['block', 'sphere', 'cylinder', 'wedge'];
    const { spec, part } = mkSpec(
      rnd() * 20 - 10, rnd() * 12 - 2, rnd() * 20 - 10,
      0.6 + rnd() * 3.5, 0.6 + rnd() * 3.5, 0.6 + rnd() * 3.5,
      rnd() * 360 - 180, rnd() * 360 - 180, rnd() * 360 - 180,
      shapes[Math.floor(rnd() * 4)],
    );
    // point classification
    for (let k = 0; k < 8; k++) {
      const x = spec.px + (rnd() * 2 - 1) * (spec.hw + 0.4);
      const y = spec.py + (rnd() * 2 - 1) * (spec.hh + 0.4);
      const z = spec.pz + (rnd() * 2 - 1) * (spec.hd + 0.4);
      if (pointInPart(part, x, y, z) !== gtInside(spec, x, y, z)) pointMismatch++;
    }
    // ray intervals
    let dx = rnd() * 2 - 1, dy = rnd() * 2 - 1, dz = rnd() * 2 - 1;
    const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
    const ox = spec.px + (rnd() * 2 - 1) * 5, oy = spec.py + (rnd() * 2 - 1) * 5, oz = spec.pz + (rnd() * 2 - 1) * 5;
    const maxT = 4 + rnd() * 14;
    const got = rayPartInterval(part, ox, oy, oz, dx, dy, dz, maxT);
    const gt = gtRayInterval(spec, ox, oy, oz, dx, dy, dz, maxT);
    if (got) {
      intervals++;
      const { enter, exit } = lastRayHit();
      if (!gt) { rayBad++; continue; }
      // enter < 0 means the ray ORIGIN is inside the solid (the caller
      // applies popper's hit-at-origin semantics); the dense GT can only
      // sample from t=0, so compare the clamped value.
      if (!near(Math.max(enter, 0), gt.enter, 0.02) || !near(exit, gt.exit, 0.02)) rayBad++;
      // Midpoint/edge probes only for intervals with real length - a
      // hairline graze has its midpoint within a float-noise of the
      // boundary, which the dense GT cannot adjudicate.
      if (Math.min(exit, maxT) - Math.max(enter, 0) > 0.05) {
        const mid = (Math.max(enter, 0) + Math.min(exit, maxT)) / 2;
        if (!gtInside(spec, ox + dx * mid, oy + dy * mid, oz + dz * mid)) rayBad++;
        if (enter > 0.05 && gtInside(spec, ox + dx * (enter - 0.05), oy + dy * (enter - 0.05), oz + dz * (enter - 0.05))) rayBad++;
        if (gtInside(spec, ox + dx * (exit + 0.05), oy + dy * (exit + 0.05), oz + dz * (exit + 0.05))) rayBad++;
      }
    } else if (gt) {
      rayBad++;
    }
  }
  check('400 parts × random full-Euler rotations: point classification matches ground truth', pointMismatch === 0, `${pointMismatch} mismatches`);
  check(`ray intervals match dense-sampled ground truth (±0.02, ${intervals} hits)`, rayBad === 0, `${rayBad} bad`);
}
{
  // The two states the OLD code could not see: a point in the box corner
  // region that is OUTSIDE the real sphere / cylinder surface.
  const sph = mkSpec(0.9, 3, 6, 4, 4, 4, 0, 0, 0, 'sphere');
  check('sphere: box-corner point (2.0, 4.8, 6) is AIR (old code: solid)', !pointInPart(sph.part, 2.0, 4.8, 6) && gtInside(sph.spec, 2.0, 4.8, 6) === false);
  check('sphere: surface point (2.0, 3, 6) is solid', pointInPart(sph.part, 2.0, 3, 6));
  const cyl = mkSpec(0, 3, 6, 4, 6, 4, 0, 0, 0, 'cylinder');
  check('cylinder: box-corner point (1.9, 3, 7.5) is AIR (old code: solid)', !pointInPart(cyl.part, 1.9, 3, 7.5));
  check('cylinder: axis point (0, 3, 7.5) is solid', pointInPart(cyl.part, 0, 3, 7.5));
  const wed = mkSpec(0, 2, 0, 8, 4, 8, 0, 0, 0, 'wedge');
  check('wedge: point above the slope (0, 3.5, -2) is AIR (old code: solid - THE heart-attack bug)', !pointInPart(wed.part, 0, 3.5, -2));
  check('wedge: point under the slope (0, 0.5, 3) is solid', pointInPart(wed.part, 0, 0.5, 3));
  const rot = mkSpec(0, 3, 6, 8, 0.5, 4, -35, 20, 10, 'block');
  check('X-rotated slab: classification honors the tilt (spot check vs GT)', pointInPart(rot.part, 0, 3, 6) === gtInside(rot.spec, 0, 3, 6));
}

console.log('\n=== 2. THE WEDGE WALK-UP (report: "camera has a heart attack") ===');
{
  // A ramp: wedge (8×4×8) at (0,2,0), slope rising toward +Z from y=0 at
  // z=-4 to y=4 at z=+4. The character walks up it; the chest rides 1.2
  // above the slope surface; the camera follows 12 studs behind
  // (down-slope). The old code treated the wedge as a full box - the
  // chest→camera segment ran through the "box" above the slope and the
  // camera retracted violently at every step. The popper raycasts the
  // real prism: the air above the slope is air.
  const wed = mkSpec(0, 2, 0, 8, 4, 8, 0, 0, 0, 'wedge');
  const parts = [wed.part];
  const fakeBox = mkSpec(0, 2, 0, 8, 4, 8, 0, 0, 0, 'block');
  let worst = 0;
  let oldBoxCollides = false;
  for (let az = -3; az <= 3.0001; az += 0.5) {
    const chestY = az + 4 + 1.2; // slope surface y = z + 4, chest 1.2 above
    const p = new CameraPopper();
    const d = p.compute(0, chestY, az, 0, 0, -1, 12, FOV, ASPECT, parts, 0, 0, 0, DEFAULT_SCALE);
    worst = Math.max(worst, Math.abs(d - 12));
    // regression documentation: the OLD full-box treatment collided with
    // the air above the slope on the low half of the ramp (chest below
    // the box top, the down-slope segment running through the box).
    if (az <= -1.2 && pointInPart(fakeBox.part, 0, chestY, az - 0.5)) oldBoxCollides = true;
  }
  check('sanity: the OLD full-box treatment DID collide above the slope (the bug this replaces)', oldBoxCollides);
  check('walking up the ramp (z=-3..3, camera behind): ZERO retraction at every step', worst < 1e-9, `worst |dist-12|=${worst}`);
  // Standing ON the ramp at z=0 (chest 1.2 above the surface, y=3.2),
  // camera direction UP-slope (+Z): the first true obstruction is the
  // slope surface itself. Bottom corner rays ride at y = 3.2-0.163 =
  // 3.037 (local 1.037); the slope plane z = 2·(y-2) puts their entry at
  // world z = 2.074 → soft limit = 2.074-0.35 ≈ 1.724 (soft, stationary
  // subject, every probe crosses the slope → applied). The old box-only
  // code had no way to place this correctly.
  const pUp = new CameraPopper();
  const dUp = pUp.compute(0, 3.2, 0, 0, 0, 1, 12, FOV, ASPECT, parts, 0, 0, 0, DEFAULT_SCALE);
  check('up-slope view: held just short of the SLOPE surface (≈1.72)', near(dUp, 1.724, 0.03), `d=${dUp.toFixed(3)}`);
  // Behind the tall face (anchor at z=8, camera looking back at -Z):
  // every corner ray enters the tall face (z=4, spans y 0..4) at
  // distance 4 → ≈3.65.
  const p2 = new CameraPopper();
  const d2 = p2.compute(0, 3.2, 8, 0, 0, -1, 12, FOV, ASPECT, parts, 0, 0, 0, DEFAULT_SCALE);
  check('wedge tall face occludes (camera pulled to ≈4-0.35=3.65)', near(d2, 3.65, 0.03), `d=${d2.toFixed(3)}`);
}

console.log('\n=== 3. The classic wall pop (subject-camera wall) ===');
{
  const wall = mkSpec(0, 3, 4.5, 16, 6, 1, 0, 0, 0, 'block'); // z∈[4,5]
  const parts = [wall.part];
  const p = new CameraPopper();
  const d = p.compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, parts, 0, 0, 0, DEFAULT_SCALE);
  check('wall between subject and camera: dist ≈ 4-0.35 = 3.65 (soft, applied)', near(d, 3.65, 0.03), `d=${d.toFixed(3)}`);
  check('camera lands in FRONT of the wall face (z<4)', d < 4);
  const p30 = new CameraPopper();
  const d30 = p30.compute(0, 3, 0, 0, 0, 1, 30, FOV, ASPECT, parts, 0, 0, 0, DEFAULT_SCALE);
  check('zoomed out (30): still held at the wall (≈3.65)', near(d30, 3.65, 0.03), `d=${d30.toFixed(3)}`);
  const pH = new CameraPopper();
  const dH = pH.compute(0, 3, 0, 0, 0, 1, 4.5, FOV, ASPECT, parts, 0, 0, 0, DEFAULT_SCALE);
  check('hard variant (targetDist 4.5, wall exit 5 > 4.5+0.35): ≈3.65 unconditionally', near(dH, 3.65, 0.03), `d=${dH.toFixed(3)}`);
}

console.log('\n=== 4. Edges (report: "looking through walls at the edges") ===');
{
  // A wall crossing ONLY the right side of the near-plane box, and
  // reaching past the camera: the right corner rays hit it with
  // tExit > dist+N → HARD. The old center-line sweep never looked at the
  // frame edges.
  const wall = mkSpec(0.25, 3, 10, 0.1, 6, 9, 0, 0, 0, 'block'); // x∈[0.2,0.3], z∈[5.5,14.5]
  const parts = [wall.part];
  const p = new CameraPopper();
  const d = p.compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, parts, 0, 0, 0, DEFAULT_SCALE);
  // right corner rays at x=+0.35·aspect·tan(25°)=0.290: entry z=5.5 → 5.5-0.35
  check('wall crossing the near-plane box edge: HARD pop to ≈5.15 (no see-through)', near(d, 5.15, 0.03), `d=${d.toFixed(3)}`);
  // A wall entirely OUTSIDE the swept box (x≥0.45): no limit. Its depth
  // stays ≥0.45 from the lens - frame-edge clipping Roblox accepts, but
  // never inside the near plane.
  const far = mkSpec(0.5, 3, 10, 0.1, 6, 9, 0, 0, 0, 'block'); // x∈[0.45,0.55]
  const p2 = new CameraPopper();
  const d2 = p2.compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, [far.part], 0, 0, 0, DEFAULT_SCALE);
  check('wall outside the near-plane box (x≥0.45): no retraction (Roblox edge behavior)', near(d2, 12, 1e-9), `d=${d2.toFixed(3)}`);
  // Mid-distance frame-edge poke that does NOT hide the subject: SOFT,
  // and the left body probe sees past it → NOT applied (no yank).
  const poke = mkSpec(4.1, 3, 5.5, 7.8, 6, 1, 0, 0, 0, 'block'); // x∈[0.2,8], z∈[5,6]
  const p3 = new CameraPopper();
  const d3 = p3.compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, [poke.part], 0, 0, 0, DEFAULT_SCALE);
  check('transient mid-frame edge poke (subject visible): soft NOT applied, dist stays 12', near(d3, 12, 1e-9), `d=${d3.toFixed(3)}`);
}

console.log('\n=== 5. Soft→hard promotion (camera passed through it) ===');
{
  const poke = mkSpec(4.1, 3, 5.5, 7.8, 6, 1, 0, 0, 0, 'block'); // x∈[0.2,8], z∈[5,6]
  const parts = [poke.part];
  // Camera already OUTSIDE at 12 (did not cross): soft not promoted, and
  // the left probe vetoes → dist stays 12.
  const pStay = popperWithPrevCam(0, 3, 12, [0, 0, -1]);
  const dStay = pStay.compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, parts, 0, 0, 0, DEFAULT_SCALE);
  check('same poke, camera already beyond it: no promotion, dist 12', near(dStay, 12, 1e-9), `d=${dStay.toFixed(3)}`);
  // Camera just zoomed OUT from 3 → 12 (crossed the wall between frames):
  // the right-corner segment lastPos↔target crosses the wall → promoted
  // to HARD → the camera snaps in front of it, never resting inside.
  const pCross = popperWithPrevCam(0, 3, 3, [0, 0, -1]);
  const dCross = pCross.compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, parts, 0, 0, 0, DEFAULT_SCALE);
  check('camera passed through the soft wall: promoted → dist ≈ 5-0.35 = 4.65', near(dCross, 4.65, 0.03), `d=${dCross.toFixed(3)}`);
}

console.log('\n=== 6. Dead reckoning (walking out from behind a wall end) ===');
{
  const wall = mkSpec(0, 3, 4.5, 4, 6, 1, 0, 0, 0, 'block'); // x∈[-2,2], z∈[4,5]
  const parts = [wall.part];
  const pStat = new CameraPopper();
  const dStat = pStat.compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, parts, 0, 0, 0, DEFAULT_SCALE);
  check('stationary behind the wall: soft applied, ≈3.65', near(dStat, 3.65, 0.03), `d=${dStat.toFixed(3)}`);
  const pMove = new CameraPopper();
  const dMove = pMove.compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, parts, 16, 0, 0, DEFAULT_SCALE);
  check('sprinting out from behind the wall end (16 u/s): transient → NOT applied, dist 12', near(dMove, 12, 1e-9), `d=${dMove.toFixed(3)}`);
  const pWalk = new CameraPopper();
  const dWalk = pWalk.compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, parts, 10.8, 0, 0, DEFAULT_SCALE);
  check('walk speed (10.8 u/s): also predicted transient → dist 12', near(dWalk, 12, 1e-9), `d=${dWalk.toFixed(3)}`);
}

console.log('\n=== 7. Rotated parts through compute() ===');
{
  // Expected value = min over the 4 corner rays of (GT entry - N), with
  // the soft limit applied (stationary subject, wall covers the probes).
  const expect = (specs: GTSpec[], ax: number, ay: number, az: number, fz: [number, number, number], dist: number) => {
    const origins = cornerRays(ax, ay, az, fz[0], fz[1], fz[2], FOV, ASPECT);
    const fl = Math.hypot(fz[0], fz[1], fz[2]);
    const dx = fz[0] / fl, dy = fz[1] / fl, dz = fz[2] / fl;
    let best = Infinity;
    for (const [ox, oy, oz] of origins) {
      const gt = gtRayInterval(specs[0], ox, oy, oz, dx, dy, dz, dist + N);
      if (gt) best = Math.min(best, gt.enter - N);
    }
    return best;
  };
  // 45° Y-rotated wall crossing the view axis.
  const rw = mkSpec(2.5, 3, 4.5, 10, 6, 1, 0, 45, 0, 'block');
  const parts = [rw.part];
  const p = new CameraPopper();
  const d = p.compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, parts, 0, 0, 0, DEFAULT_SCALE);
  const e = expect([rw.spec], 0, 3, 0, [0, 0, 1], 12);
  check(`rotY 45° wall: dist ≈ ${e.toFixed(2)} (GT min-corner)`, near(d, e, 0.05), `d=${d.toFixed(3)} expected=${e.toFixed(3)}`);
  check('rotY 45° wall actually retracts (entry < 12)', d < 11);
  // X-tilted slab - the rotation state the OLD code ignored entirely
  // (rotY-only): unrotated it misses the corner rays; tilted -35° it
  // dips into them.
  const tilt = mkSpec(0, 3.8, 6, 8, 0.5, 4, -35, 0, 0, 'block');
  const noTilt = mkSpec(0, 3.8, 6, 8, 0.5, 4, 0, 0, 0, 'block');
  const origins = cornerRays(0, 3, 0, 0, 0, 1, FOV, ASPECT);
  let noTiltHits = 0;
  for (const [ox, oy, oz] of origins) {
    if (gtRayInterval(noTilt.spec, ox, oy, oz, 0, 0, 1, 12 + N)) noTiltHits++;
  }
  check('sanity: the UNROTATED slab misses all 4 corner rays (only the tilt makes it block)', noTiltHits === 0, `${noTiltHits} hits`);
  const pT = new CameraPopper();
  const dT = pT.compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, [tilt.part], 0, 0, 0, DEFAULT_SCALE);
  const eT = expect([tilt.spec], 0, 3, 0, [0, 0, 1], 12);
  check(`X-tilted slab (rot.x=-35°): retracts to ≈ ${eT.toFixed(2)} (state the old code could not see)`, near(dT, eT, 0.05), `d=${dT.toFixed(3)} expected=${eT.toFixed(3)}`);
  // Sphere (ellipsoid) through compute.
  const sph = mkSpec(0.9, 3, 6, 4, 4, 4, 0, 0, 0, 'sphere');
  const pS = new CameraPopper();
  const dS = pS.compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, [sph.part], 0, 0, 0, DEFAULT_SCALE);
  const eS = expect([sph.spec], 0, 3, 0, [0, 0, 1], 12);
  check(`sphere occludes at its real surface (≈${eS.toFixed(2)}; hand math said 3.75)`, near(dS, eS, 0.05) && near(eS, 3.75, 0.05), `d=${dS.toFixed(3)} expected=${eS.toFixed(3)}`);
  // Cylinder through compute.
  const cyl = mkSpec(0, 3, 6, 4, 6, 4, 0, 0, 0, 'cylinder');
  const pC = new CameraPopper();
  const dC = pC.compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, [cyl.part], 0, 0, 0, DEFAULT_SCALE);
  const eC = expect([cyl.spec], 0, 3, 0, [0, 0, 1], 12);
  check(`cylinder occludes at its real surface (≈${eC.toFixed(2)}; hand math said 3.67)`, near(dC, eC, 0.05) && near(eC, 3.67, 0.05), `d=${dC.toFixed(3)} expected=${eC.toFixed(3)}`);
}

console.log('\n=== 8. First person (eye pressed into a wall) ===');
{
  const wall = mkSpec(0, 5, 3, 16, 10, 5, 0, 0, 0, 'block'); // z∈[0.5,5.5]
  const parts = [wall.part];
  // FP point: head ≈ chest+1.6, eye 0.3 forward: (0, 4.6, 0.55).
  const fx = 0, fy = 1.6, fz = 0.55;
  const fl = Math.hypot(fx, fy, fz);
  const p = new CameraPopper();
  const d = p.compute(0, 3, 0, fx / fl, fy / fl, fz / fl, fl, FOV, ASPECT, parts, 0, 0, 0, DEFAULT_SCALE);
  const camZ = (fz / fl) * d;
  check('FP eye inside the wall pulls back (dist < 1.4 of 1.69)', d < 1.4, `d=${d.toFixed(3)}`);
  check('FP camera ends IN FRONT of the wall face (z < 0.5 - no see-through)', camZ < 0.5, `camZ=${camZ.toFixed(3)}`);
  check('FP camera keeps a sane distance (dist > 0.4)', d > 0.4, `d=${d.toFixed(3)}`);
}

console.log('\n=== 9. Boxed in ===');
{
  const room = [
    mkSpec(0, 3, 2.75, 6, 7, 0.5, 0, 0, 0, 'block').part,   // z+ wall: z∈[2.5,3]
    mkSpec(0, 3, -2.75, 6, 7, 0.5, 0, 0, 0, 'block').part,  // z- wall
    mkSpec(2.75, 3, 0, 0.5, 7, 6, 0, 0, 0, 'block').part,   // x+ wall
    mkSpec(-2.75, 3, 0, 0.5, 7, 6, 0, 0, 0, 'block').part,  // x- wall
    mkSpec(0, 5.75, 0, 6, 0.5, 6, 0, 0, 0, 'block').part,   // ceiling
    mkSpec(0, -0.75, 0, 6, 0.5, 6, 0, 0, 0, 'block').part,  // floor
  ];
  const p = new CameraPopper();
  const d = p.compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, room, 0, 0, 0, DEFAULT_SCALE);
  check('boxed in: collapses to ≈2.5-0.35 = 2.15 (in front of the near wall)', near(d, 2.15, 0.03), `d=${d.toFixed(3)}`);
  check('boxed in: camera stays INSIDE the room (z < 2.5)', d < 2.5);
  check('boxed in: not glued into the chest (d > 1)', d > 1);
}

console.log('\n=== 11. Pushing a free (unanchored) crate (report: "camera bugs when I push a box") ===');
{
  // The character faces -Z and shoves a crate ahead of it. With the camera
  // BEHIND (the normal view) the crate is nowhere near the line of sight:
  // no pop, whatever the player does.
  const ahead = mkSpec(0, 3, -2, 4, 4, 2, 0, 0, 0, 'block'); // z∈[-3,-1], touching the chest
  const pPush = new CameraPopper();
  for (let i = 0; i < 12; i++) pPush.notifyLook(0.1 * i, 0, 1000 + 100 * i); // turning while pushing
  const dPush = pPush.compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, [ahead.part], 0, 0, -16, DEFAULT_SCALE);
  check('crate pushed ahead, camera behind (even while turning): dist 12, no pop', near(dPush, 12, 1e-9), `d=${dPush.toFixed(3)}`);

  // The player turns the camera to the FRONT while still pushing: now the
  // crate is between the camera and the character and must pull the camera
  // in - that is ordinary occlusion, and the rig turns the full pop into
  // first person instead of a camera buried in the torso (test-camera-rig).
  const dFront = new CameraPopper().compute(0, 3, 0, 0, 0, -1, 12, FOV, ASPECT, [ahead.part], 0, 0, 0, DEFAULT_SCALE);
  // (the crate sits one stud ahead of the chest, so the camera stops just
  // short of it: 1.0 - POPPER_NEAR_Z. That is inside the rig's first-person
  // threshold, so the view becomes first person rather than torso-inside.)
  check('crate between camera and character: pops in to just before the crate', near(dFront, 1.0 - POPPER_NEAR_Z, 1e-9), `d=${dFront.toFixed(3)}`);

  // A free crate that comes to rest behind the character is the same.
  const behind = mkSpec(0, 3, 1.5, 4, 4, 2, 0, 0, 0, 'block'); // z∈[0.5, 2.5]
  const dBehind = new CameraPopper().compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, [behind.part], 0, 0, 0, DEFAULT_SCALE);
  check('crate resting right behind the character: full pop (persistent soft)', dBehind <= 0.15 + POPPER_NEAR_Z + 1e-9, `d=${dBehind.toFixed(3)}`);

  // MULTIPLAYER: the authority streams a pushed crate's transform back to the
  // pushing player, a moment behind. While the crate overlaps the character
  // (the ray starts inside it), a FREE crate must not pull the camera in -
  // that is the push, not something to look past. Static geometry in the
  // same place is a real collapse (the character is inside a wall).
  const overlapping = mkSpec(0, 3, 0.5, 4, 4, 3, 0, 0, 0, 'block'); // z∈[-1, 2]: contains the chest
  const dFreeOverlap = new CameraPopper().compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, [{ ...overlapping.part, dynamic: true }], 0, 0, 0, DEFAULT_SCALE);
  check('free crate overlapping the character (the push, streamed): camera stays, dist 12', near(dFreeOverlap, 12, 1e-9), `d=${dFreeOverlap.toFixed(3)}`);
  const dStaticOverlap = new CameraPopper().compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, [overlapping.part], 0, 0, 0, DEFAULT_SCALE);
  check('static geometry overlapping the character: still a full pop (first person)', dStaticOverlap <= 0.15 + POPPER_NEAR_Z + 1e-9, `d=${dStaticOverlap.toFixed(3)}`);
  // A free crate that does NOT contain the subject still occludes normally.
  const dFreeBetween = new CameraPopper().compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, [{ ...behind.part, dynamic: true }], 0, 0, 0, DEFAULT_SCALE);
  check('free crate resting between camera and character: still a full pop', dFreeBetween <= 0.15 + POPPER_NEAR_Z + 1e-9, `d=${dFreeBetween.toFixed(3)}`);

  // A crate only brushing the EDGE of the view while the character walks
  // on is transient: no yank (the anti-jitter machinery, free parts included).
  const edge = mkSpec(4.5, 3, 3, 1, 4, 1, 0, 0, 0, 'block');
  const dEdge = new CameraPopper().compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, [edge.part], 10, 0, 0, DEFAULT_SCALE);
  check('crate brushing the view edge: transient, dist 12', near(dEdge, 12, 1e-9), `d=${dEdge.toFixed(3)}`);
}

console.log('\n=== 12. Dead reckoning follows the REAL turn direction (notifyLook yaw sign) ===');
{
  // The rig's yaw convention: forward = (-sin yaw, ., -cos yaw), so the
  // subject->camera direction is (sin yaw, ., cos yaw): as the yaw GROWS it
  // turns toward +X. The promotion test predicts the view over the next
  // 1.25 s from the look rates; predicting the opposite turn made a soft
  // obstruction look persistent exactly when the player was turning away,
  // and transient exactly when the player was turning along it.
  const turning = (yawStep: number) => {
    const p = new CameraPopper();
    for (let i = 0; i < 12; i++) p.notifyLook(yawStep * i, 0, 1000 + 100 * i);
    return p;
  };
  const far = 40;
  // A slab 1.5 studs behind the chest, running far to the RIGHT and ending
  // a stud left of centre. While the player turns left (+yaw, view swinging
  // toward +X) the slab stays in the view: persistent, soft applied.
  // (it reaches 1 stud left of centre so the body-scaled probe on that side
  // still sees it; a shorter slab is 'transient' for a different reason)
  const slab = mkSpec((-1 + far) / 2, 3, 1.5, 1 + far, 30, 0.2, 0, 0, 0, 'block');
  const dAlong = turning(0.1).compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, [slab.part], 0.01, 0, 0, DEFAULT_SCALE);
  check('turning along the obstruction: still blocked, soft applied', dAlong < 1.5, `d=${dAlong.toFixed(3)}`);
  // Turning the other way (-yaw) carries the view off its end at once.
  const dAway = turning(-0.1).compute(0, 3, 0, 0, 0, 1, 12, FOV, ASPECT, [slab.part], 0.01, 0, 0, DEFAULT_SCALE);
  check('turning off the end of the obstruction: transient, dist 12', near(dAway, 12, 1e-9), `d=${dAway.toFixed(3)}`);
}

console.log('\n=== 10. Randomized fuzz: the hard-limit guarantee ===');
{
  const rnd = mkRng(777);
  let violated = 0, negative = 0, overTarget = 0, noPartsOk = true;
  for (let i = 0; i < 250; i++) {
    let ax = rnd() * 16 - 8, ay = rnd() * 10, az = rnd() * 16 - 8;
    // random direction (some near-vertical to exercise the basis fallback)
    let fx = rnd() * 2 - 1, fy = rnd() * 2 - 1, fz = rnd() * 2 - 1;
    const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
    const dist = 3 + rnd() * 17;
    const shapes: PopperShape[] = ['block', 'sphere', 'cylinder', 'wedge'];
    const specs: GTSpec[] = [];
    const parts: PopperPart[] = [];
    const np = Math.floor(rnd() * 4);
    for (let k = 0; k < np; k++) {
      const { spec, part } = mkSpec(
        ax + fx * (dist * rnd()) + (rnd() * 2 - 1) * 5,
        ay + fy * (dist * rnd()) + (rnd() * 2 - 1) * 5,
        az + fz * (dist * rnd()) + (rnd() * 2 - 1) * 5,
        0.8 + rnd() * 4, 0.8 + rnd() * 4, 0.8 + rnd() * 4,
        rnd() * 360 - 180, rnd() * 360 - 180, rnd() * 360 - 180,
        shapes[Math.floor(rnd() * 4)],
      );
      // keep the anchor out of solids (deterministic testPromotion)
      if (!gtInside(spec, ax, ay, az)) { specs.push(spec); parts.push(part); }
    }
    const p = new CameraPopper();
    const d = p.compute(ax, ay, az, fx, fy, fz, dist, FOV, ASPECT, parts, 0, 0, 0, DEFAULT_SCALE);
    if (d > dist + 1e-6) overTarget++;
    if (d < -N - 1e-6) negative++;
    // The hard guarantee: no part classified hard (GT exit beyond the
    // target plane) crosses the near-plane buffer plane at the final
    // distance on ANY corner ray.
    const origins = cornerRays(ax, ay, az, fx, fy, fz, FOV, ASPECT);
    for (const [ox, oy, oz] of origins) {
      for (const spec of specs) {
        const gt = gtRayInterval(spec, ox, oy, oz, fx, fy, fz, dist + N);
        if (!gt) continue;
        // extend the exit probe past the target plane
        let exitT = gt.exit;
        for (let t = gt.exit + 0.002; t <= dist + N + 4; t += 0.002) {
          if (gtInside(spec, ox + fx * t, oy + fy * t, oz + fz * t)) exitT = t; else break;
        }
        if (exitT > dist + N && gt.enter < d + N - 0.03) {
          violated++;
          console.log(`    violation: part ${spec.shape} enter=${gt.enter.toFixed(2)} exit≈${exitT.toFixed(2)} d=${d.toFixed(2)} dist=${dist.toFixed(2)}`);
        }
      }
    }
  }
  // no-parts control
  const p0 = new CameraPopper();
  noPartsOk = p0.compute(0, 3, 0, 0.2, 0.1, 0.97, 12, FOV, ASPECT, [], 0, 0, 0, DEFAULT_SCALE) === 12;
  check('dist never exceeds the target distance', overTarget === 0, `${overTarget} cases`);
  check('dist never below -POPPER_NEAR_Z', negative === 0, `${negative} cases`);
  check('HARD guarantee: nothing crossing the target plane gets past the buffer plane (d+N)', violated === 0, `${violated} violations`);
  check('empty world: dist === targetDist exactly', noPartsOk);
}

console.log(`\n${'='.repeat(60)}\n${pass} passed, ${fail} failed`);
if (fail > 0) { console.log('FAILURES:\n' + failures.map(f => `  - ${f}`).join('\n')); }
process.exit(fail > 0 ? 1 : 0);
