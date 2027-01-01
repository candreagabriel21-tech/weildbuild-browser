/**
 * test-camera-push.ts - the camera while the character pushes a free crate.
 *
 * Drives the REAL physics (Rapier) and the REAL occlusion popper headless at
 * 60 Hz, exactly the way StudioPlayViewport's frame loop does, so the
 * "camera bugs when I push an unanchored box" report can be studied without a
 * screen: every frame records the popper distance and whether the chest (the
 * camera's subject) ended up inside the crate.
 *
 * Run:  npx tsx scripts/test-camera-push.ts [--verbose]
 */
import {
  PhysicsWorld, ensureRapierReady, GRAVITY, DEFAULT_CHARACTER_HITBOX_SIZE,
} from '../src/lib/game-engine/physics';
import { CameraPopper, makePopperPart, pointInPart, type PopperPart } from '../src/lib/game-engine/camera-popper';
import type { StudioPart, PhysicsSettings } from '../src/lib/studio-store';

const VERBOSE = process.argv.includes('--verbose');
const H = DEFAULT_CHARACTER_HITBOX_SIZE.y;
const FOV = 50, ASPECT = 16 / 9, DIST = 12;
const SCALE = { x: 1, y: 1, z: 1 };

const SETTINGS = (): PhysicsSettings => ({
  gravity: GRAVITY, collisionsEnabled: true, waterForce: 0, waterDirection: { x: 0, y: 0, z: 0 }, experimentalSolver: false,
});
function mkPart(over: Partial<StudioPart> & { id: string }): StudioPart {
  return {
    name: over.id, type: 'Block', position: { x: 0, y: 0, z: 0 }, size: { x: 1, y: 1, z: 1 }, rotation: { x: 0, y: 0, z: 0 },
    color: '#888888', material: 'Plastic', transparency: 0, reflectance: 0, anchored: false, canCollide: true, bodyMovers: [], ...over,
  } as StudioPart;
}
/** subject->camera unit vector for the rig's yaw/pitch (camera = subject - forward * d). */
function backDir(yaw: number, pitch: number): [number, number, number] {
  const fx = -Math.sin(yaw) * Math.cos(pitch), fy = Math.sin(pitch), fz = -Math.cos(yaw) * Math.cos(pitch);
  const l = Math.hypot(fx, fy, fz);
  return [-fx / l, -fy / l, -fz / l];
}

interface Scenario {
  name: string;
  crate: { pos: [number, number, number]; size: [number, number, number] };
  yaw?: number;        // camera yaw while walking (default 0: camera behind)
  pitch?: number;
  wall?: boolean;      // an anchored wall just ahead of the crate (it cannot move)
  walk?: number;       // seconds of walking (default 3)
  turn?: boolean;      // spin the camera while pushing
}

function run(sc: Scenario) {
  const world = new PhysicsWorld(SETTINGS());
  const statics: PopperPart[] = [];
  const addStatic = (p: StudioPart) => {
    world.addBody(p);
    if (p.canCollide) statics.push(makePopperPart(p.position.x, p.position.y, p.position.z, p.size.x, p.size.y, p.size.z, p.rotation.x, p.rotation.y, p.rotation.z, 'block', p.id));
  };
  addStatic(mkPart({ id: 'base', position: { x: 0, y: -0.5, z: 0 }, size: { x: 256, y: 1, z: 256 }, anchored: true }));
  addStatic(mkPart({ id: 'spawn', position: { x: 0, y: 0.5, z: 0 }, size: { x: 4, y: 1, z: 4 }, anchored: true, canCollide: false }));
  const crate = mkPart({ id: 'crate', position: { x: sc.crate.pos[0], y: sc.crate.pos[1], z: sc.crate.pos[2] }, size: { x: sc.crate.size[0], y: sc.crate.size[1], z: sc.crate.size[2] } });
  world.addBody(crate);
  if (sc.wall) addStatic(mkPart({ id: 'wall', position: { x: 0, y: 4, z: sc.crate.pos[2] - sc.crate.size[2] / 2 - 1.1 }, size: { x: 30, y: 8, z: 1 }, anchored: true }));

  const view = world.addCharacterBody({ x: 0, y: 0.01, z: 6 })!;
  for (let i = 0; i < 120; i++) world.step(1 / 60);
  world.setCharacterStanding(false);

  const popper = new CameraPopper();
  const yaw = sc.yaw ?? 0, pitch = sc.pitch ?? -0.5;
  let minD = DIST, insideFrames = 0, poppedFrames = 0, firstPopAt = -1;
  const log: string[] = [];
  const frames = Math.round((sc.walk ?? 3) * 60);
  let y = yaw;
  for (let f = 0; f < frames; f++) {
    // Walk along the camera's forward direction (the play controller's rule).
    const fx = -Math.sin(y), fz = -Math.cos(y);
    view.velocity.set(fx * 16, view.velocity.y, fz * 16);
    if (sc.turn) y += 1.2 / 60;
    world.step(1 / 60);

    const ip = view.interpolatedPosition;
    const feetY = ip.y - H / 2;
    const cx = ip.x, cy = feetY + H * 0.6, cz = ip.z;       // chest: the camera's subject
    const parts = statics.slice();
    const b = world.bodies.get('crate')!;
    const cratePart = makePopperPart(b.position.x, b.position.y, b.position.z, b.size.x, b.size.y, b.size.z, b.rotation.x, b.rotation.y, b.rotation.z, 'block', 'crate');
    parts.push(cratePart);
    const [dx, dy, dz] = backDir(y, pitch);
    const now = f * 1000 / 60;
    popper.notifyLook(y, pitch, now);
    const d = popper.compute(cx, cy, cz, dx, dy, dz, DIST, FOV, ASPECT, parts, view.velocity.x, view.velocity.y, view.velocity.z, SCALE);
    // the popper's promotion compares against last frame's camera transform
    const px = cx + dx * Math.max(0.15, d), py = cy + dy * Math.max(0.15, d), pz = cz + dz * Math.max(0.15, d);
    const rX = -fz, rZ = fx; // right = forward x up (forward is flat here)
    popper.notifyCameraPlaced(px, py, pz, fx, 0, fz, rX, 0, rZ, 0, 1, 0);

    const inside = pointInPart(cratePart, cx, cy, cz);
    if (inside) insideFrames++;
    if (d < DIST - 1e-6) { poppedFrames++; if (firstPopAt < 0) firstPopAt = f; }
    minD = Math.min(minD, d);
    if (VERBOSE && f % 15 === 0) log.push(`    f${f} char=(${ip.x.toFixed(2)},${feetY.toFixed(2)},${ip.z.toFixed(2)}) crate=(${b.position.x.toFixed(2)},${b.position.y.toFixed(2)},${b.position.z.toFixed(2)}) d=${d.toFixed(2)} inside=${inside}`);
  }
  if (VERBOSE) console.log(log.join('\n'));
  return { minD, poppedFrames, insideFrames, firstPopAt, frames };
}

async function main() {
  await ensureRapierReady();
  const scenarios: Scenario[] = [
    { name: 'small crate 1x1x1 ahead, camera behind', crate: { pos: [0, 0.5, -4], size: [1, 1, 1] } },
    { name: 'big crate 4x4x4 ahead, camera behind', crate: { pos: [0, 2, -6], size: [4, 4, 4] } },
    { name: 'tall crate 2x6x2 ahead, camera behind', crate: { pos: [0, 3, -6], size: [2, 6, 2] } },
    { name: 'flat crate 6x1x6 ahead (below the chest), camera behind', crate: { pos: [0, 0.5, -5], size: [6, 1, 6] } },
    { name: 'big crate ahead, camera at the side (yaw 90deg)', crate: { pos: [0, 2, -6], size: [4, 4, 4] }, yaw: Math.PI / 2 },
    { name: 'big crate ahead, camera looking from the front (yaw 180deg)', crate: { pos: [0, 2, -6], size: [4, 4, 4] }, yaw: Math.PI },
    { name: 'big crate ahead, camera looking up (pitch +0.6)', crate: { pos: [0, 2, -6], size: [4, 4, 4] }, pitch: 0.6 },
    { name: 'big crate ahead, camera looking steeply down (pitch -1.3)', crate: { pos: [0, 2, -6], size: [4, 4, 4] }, pitch: -1.3 },
    { name: 'big crate pinned against a wall, camera behind', crate: { pos: [0, 2, -6], size: [4, 4, 4] }, wall: true },
    { name: 'big crate ahead, turning the camera while pushing', crate: { pos: [0, 2, -6], size: [4, 4, 4] }, turn: true },
  ];
  for (const sc of scenarios) {
    const r = run(sc);
    const flag = r.poppedFrames > 0 ? '  <-- POPPED' : '';
    console.log(`${sc.name}: min distance ${r.minD.toFixed(2)}, popped frames ${r.poppedFrames}/${r.frames}${r.firstPopAt >= 0 ? ` (first at frame ${r.firstPopAt})` : ''}, chest inside crate ${r.insideFrames} frames${flag}`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
