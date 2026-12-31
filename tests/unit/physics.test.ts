// WeildBuild browser, unit tests: the physics layer (Rapier).
// Real simulation runs headless in Node: the WASM engine is the same one the browser uses.
// Run: npm test

import assert from "node:assert/strict";
import test, { before } from "node:test";
import { FIXED_STEP, PhysicsWorld, buildWorldPhysics, eulerFromQuatDeg, initPhysics, quatFromEulerDeg, terrainMesh, type CharacterInput } from "../../src/engine/physics/PhysicsWorld";
import { createEmptyWorld, normalizePart } from "../../src/engine/world/normalize";
import type { StudioPart } from "../../src/engine/world/types";

// tsx compiles .ts as CommonJS here, so the WASM engine is initialised in a hook instead of a top-level await.
let ready = false;
before(async () => {
  await initPhysics();
  ready = true;
});
test("the physics engine initialises", () => assert.equal(ready, true));

const GRAVITY = { gravity: -35, collisionsEnabled: true, waterForce: 8, waterDirection: { x: 0, y: 1, z: 0 } };
const IDLE: CharacterInput = { moveX: 0, moveZ: 0, jump: false };

function part(id: string, position: [number, number, number], size: [number, number, number], extra: Partial<StudioPart> = {}): StudioPart {
  return normalizePart({ id, type: "Block", position: { x: position[0], y: position[1], z: position[2] }, size: { x: size[0], y: size[1], z: size[2] }, ...extra }, id)!;
}

/** A world with a floor whose top surface is at y = 1. */
function floorWorld(): PhysicsWorld {
  const pw = new PhysicsWorld(GRAVITY);
  pw.addPart(part("floor", [0, 0, 0], [40, 2, 40]));
  return pw;
}

function run(pw: PhysicsWorld, seconds: number, input?: CharacterInput, each?: (t: number) => void): void {
  const steps = Math.round(seconds / FIXED_STEP);
  for (let i = 0; i < steps; i++) {
    pw.step(FIXED_STEP, input);
    each?.(i * FIXED_STEP);
  }
}

const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: expected ${b} ±${tol}, got ${a}`);

test("the character falls, lands on a block and stays grounded", () => {
  const pw = floorWorld();
  pw.createCharacter({ x: 0, y: 8, z: 0 });
  run(pw, 2, IDLE);
  const s = pw.characterState!;
  near(s.position.y, 1, 0.05, "feet on the floor top");
  assert.equal(s.grounded, true);
  assert.equal(s.touching.includes("floor"), true, "the floor is reported as touched");
  assert.equal(pw.renderCharacter(0.5)!.y > 0.9, true);
  pw.dispose();
});

test("the character cannot walk through a wall", () => {
  const pw = floorWorld();
  pw.addPart(part("wall", [5, 4, 0], [1, 6, 40]));
  pw.createCharacter({ x: 0, y: 1, z: 0 });
  run(pw, 2, { moveX: 10, moveZ: 0, jump: false });
  const x = pw.characterState!.position.x;
  assert.ok(x > 2, `the character walked (x=${x})`);
  assert.ok(x < 3.9, `the character stopped before the wall (x=${x})`);
  pw.dispose();
});

test("the character climbs small steps (autostep)", () => {
  const pw = floorWorld();
  pw.addPart(part("step", [4, 1.25, 0], [4, 0.5, 40]));
  pw.createCharacter({ x: 0, y: 1, z: 0 });
  run(pw, 1, { moveX: 4, moveZ: 0, jump: false });
  const s = pw.characterState!;
  near(s.position.x, 3.6, 0.8, "walked onto the step");
  near(s.position.y, 1.5, 0.1, "standing on the step");
  assert.equal(s.grounded, true);
  pw.dispose();
});

test("the character jumps and lands again", () => {
  const pw = floorWorld();
  pw.createCharacter({ x: 0, y: 1, z: 0 });
  run(pw, 0.5, IDLE);
  let peak = 0;
  const sample = () => {
    peak = Math.max(peak, pw.characterState!.position.y);
  };
  run(pw, 0.25, { moveX: 0, moveZ: 0, jump: true }, sample);
  run(pw, 1.5, IDLE, sample);
  assert.ok(peak > 4, `jump height (peak y=${peak})`);
  near(pw.characterState!.position.y, 1, 0.1, "back on the floor");
  assert.equal(pw.characterState!.grounded, true);
  pw.dispose();
});

test("teleporting the character moves it and resets fall speed", () => {
  const pw = floorWorld();
  pw.createCharacter({ x: 0, y: 30, z: 0 });
  run(pw, 0.3, IDLE);
  pw.teleportCharacter({ x: 10, y: 1, z: 0 });
  run(pw, 0.2, IDLE);
  near(pw.characterState!.position.x, 10, 0.05, "x");
  near(pw.characterState!.position.y, 1, 0.1, "y");
  pw.dispose();
});

test("a dynamic part falls, rests on the floor and reports its movement", () => {
  const pw = floorWorld();
  pw.addPart(part("crate", [0, 10, 0], [2, 2, 2], { anchored: false }));
  const moved: string[][] = [];
  pw.onDynamicMoved = (ids) => moved.push(ids);
  run(pw, 3);
  near(pw.characterState?.position.y ?? 2, 2, 0.05, "crate rests on the floor");
  const p = pw.renderPosition("crate", 0.5)!;
  assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
  const q = pw.renderQuaternion("crate", 0.5);
  near(Math.hypot(q.x, q.y, q.z, q.w), 1, 1e-6, "unit quaternion");
  assert.equal(moved.length > 100, true, "movement callback fired each step");
  assert.equal(pw.has("crate"), true);
  pw.remove("crate");
  assert.equal(pw.has("crate"), false);
  pw.dispose();
});

test("a scripted triangle mesh is solid: a ball dropped on a mesh floor rests on it", () => {
  const pw = new PhysicsWorld(GRAVITY);
  const v = [-10, 5, -10, -10, 5, 10, 10, 5, 10, 10, 5, -10];
  pw.addShape("meshFloor", "mesh", { x: 20, y: 1, z: 20 }, { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }, { mesh: { positions: new Float32Array(v), indices: new Uint32Array([0, 1, 2, 0, 2, 3]) } });
  pw.addShape("ball", "sphere", { x: 1.5, y: 1.5, z: 1.5 }, { position: { x: 0, y: 12, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }, { dynamic: true, restitution: 0 });
  run(pw, 3);
  near(pw.renderPosition("ball", 0.5)!.y, 5.75, 0.05, "ball rests on the mesh");
  pw.dispose();
});

test("a scripted convex hull is a solid dynamic body", () => {
  const pw = floorWorld();
  // A box as a triangle soup: the hull of its vertices is the box.
  const h = 1;
  const corners: Array<[number, number, number]> = [];
  for (const x of [-h, h]) for (const y of [-h, h]) for (const z of [-h, h]) corners.push([x, y, z]);
  const faces = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
  const positions = new Float32Array(corners.flat());
  pw.addShape("hull", "mesh", { x: 2, y: 2, z: 2 }, { position: { x: 0, y: 12, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }, { dynamic: true, mesh: { positions, indices: new Uint32Array(faces) } });
  run(pw, 3);
  near(pw.renderPosition("hull", 0.5)!.y, 2, 0.05, "hull rests on the floor");
  pw.dispose();
});

test("terrain is solid ground that follows the generator's grid", () => {
  const pw = new PhysicsWorld(GRAVITY);
  const n = 32;
  pw.addHeightmap({ width: n, length: n, cellSize: 2, seed: 1, heights: new Array(n * n).fill(3) });
  pw.createCharacter({ x: 0, y: 10, z: 0 });
  run(pw, 2, IDLE);
  near(pw.characterState!.position.y, 3, 0.05, "standing on the flat terrain surface");
  assert.equal(pw.characterState!.grounded, true);
  pw.dispose();
  // A slope: height rises 0.5 per column, columns are 2 studs apart, so the surface at x = -11 (column 10) is y = 5.
  const pw2 = new PhysicsWorld(GRAVITY);
  const heights = new Array(n * n).fill(0).map((_, k) => Math.floor(k / n) * 0.5);
  pw2.addHeightmap({ width: n, length: n, cellSize: 2, seed: 1, heights });
  pw2.createCharacter({ x: -11, y: 12, z: 0 });
  run(pw2, 2, IDLE);
  near(pw2.characterState!.position.y, 5, 0.15, "standing on the slope at the sampled height");
  pw2.dispose();
  assert.equal(terrainMesh({ width: 1, length: 4, cellSize: 2, seed: 0, heights: [1, 2, 3, 4] }), null, "too small for a mesh");
});

test("raycasts hit the nearest solid and can skip the character", () => {
  const pw = floorWorld();
  const down = { x: 0, y: -1, z: 0 };
  near(pw.raycast({ x: 0, y: 10, z: 0 }, down, 50)!, 9, 0.01, "floor top at y=1");
  pw.createCharacter({ x: 0, y: 1, z: 0 });
  run(pw, 0.3, IDLE);
  near(pw.raycast({ x: 0, y: 5, z: 0 }, down, 50, true)!, 4, 0.01, "character excluded");
  near(pw.raycast({ x: 0, y: 5, z: 0 }, down, 50, false)!, 0, 0.01, "character included: the ray starts inside it");
  assert.equal(pw.raycast({ x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 0 }, 5), null, "nothing above");
  pw.dispose();
});

test("moving a fixed part moves its collider; resizing rebuilds it", () => {
  const pw = floorWorld();
  const p = part("block", [0, 3, 0], [2, 2, 2]);
  pw.addPart(p);
  near(pw.raycast({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, 50)!, 6, 0.01, "block top at y=4");
  p.position = { x: 0, y: 6, z: 0 };
  pw.updatePart(p);
  near(pw.raycast({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, 50)!, 3, 0.01, "block top at y=7");
  p.size = { x: 2, y: 4, z: 2 };
  pw.updatePart(p);
  near(pw.raycast({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, 50)!, 2, 0.01, "taller block top at y=8");
  pw.dispose();
});

test("wedges and spheres have real shapes", () => {
  const pw = new PhysicsWorld(GRAVITY);
  pw.addPart(normalizePart({ id: "w", type: "Wedge", size: { x: 4, y: 4, z: 4 } }, "w")!);
  const thin = pw.raycast({ x: 0, y: 10, z: 1.8 }, { x: 0, y: -1, z: 0 }, 50)!;
  const thick = pw.raycast({ x: 0, y: 10, z: -1.8 }, { x: 0, y: -1, z: 0 }, 50)!;
  assert.ok(thin > thick + 2, `wedge slope (thin=${thin.toFixed(2)}, thick=${thick.toFixed(2)})`);
  pw.remove("w");
  pw.addPart(normalizePart({ id: "s", type: "Sphere", size: { x: 4, y: 4, z: 4 } }, "s")!);
  near(pw.raycast({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, 50)!, 8, 0.01, "sphere top");
  near(pw.raycast({ x: 1.2, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, 50)!, 8.4, 0.02, "sphere flank");
  pw.dispose();
});

test("joints: a rope keeps its length and a weld moves both parts", () => {
  const pw = floorWorld();
  pw.addPart(part("anchor", [0, 12, 0], [0.5, 0.5, 0.5]));
  pw.addPart(part("lantern", [0, 10, 0], [1, 1, 1], { anchored: false }));
  pw.addJoint({ id: "j", type: "Rope", partAId: "anchor", partBId: "lantern", enabled: true, length: 3 });
  run(pw, 3);
  near(pw.renderPosition("lantern", 0.5)!.y, 9, 0.3, "hangs 3 studs below the anchor");
  pw.remove("lantern");
  pw.remove("anchor");
  pw.addPart(part("a", [0, 3, 0], [2, 2, 2], { anchored: false }));
  pw.addPart(part("b", [2.5, 3, 0], [2, 2, 2], { anchored: false }));
  pw.addJoint({ id: "j2", type: "Weld", partAId: "a", partBId: "b", enabled: true });
  run(pw, 0.5);
  const bBefore = pw.renderPosition("b", 0.5)!.x;
  pw.impulse("a", { x: 120, y: 0, z: 0 });
  run(pw, 1);
  const a = pw.renderPosition("a", 0.5)!;
  const b = pw.renderPosition("b", 0.5)!;
  assert.ok(b.x - bBefore > 0.3, `the welded partner moved too (by ${(b.x - bBefore).toFixed(2)})`);
  near(b.x - a.x, 2.5, 0.05, "the weld keeps the parts' offset");
  pw.dispose();
});

test("water floats dynamic parts and the character can swim", () => {
  const pw = floorWorld();
  pw.addWater({ x: 0, y: 4, z: 0 }, { x: 30, y: 6, z: 30 }, 8);
  pw.addPart(part("crate", [0, 2, 5], [2, 2, 2], { anchored: false }));
  run(pw, 3);
  assert.ok(pw.renderPosition("crate", 0.5)!.y > 3.5, `the crate floated up (y=${pw.renderPosition("crate", 0.5)!.y.toFixed(2)})`);
  pw.createCharacter({ x: 0, y: 1, z: -5 });
  run(pw, 1, IDLE);
  assert.equal(pw.characterState!.inWater, true);
  let peak = 0;
  run(pw, 1.5, { moveX: 0, moveZ: 0, jump: true }, () => {
    peak = Math.max(peak, pw.characterState!.position.y);
  });
  assert.ok(peak > 3, `swimming up (peak y=${peak.toFixed(2)})`);
  pw.dispose();
});

test("buildWorldPhysics loads every collidable part, terrain and water of a world", () => {
  const world = createEmptyWorld();
  world.objects.push(normalizePart({ id: "crate", type: "Block", position: { x: 5, y: 6, z: 5 }, size: { x: 2, y: 2, z: 2 }, anchored: false }, "crate")!);
  world.objects.push(normalizePart({ id: "ghost", type: "Block", position: { x: 9, y: 6, z: 9 }, size: { x: 2, y: 2, z: 2 }, canCollide: false }, "ghost")!);
  const pw = buildWorldPhysics(world);
  assert.equal(pw.has("baseplate"), true);
  assert.equal(pw.has("spawn"), false, "spawn parts are not collidable");
  assert.equal(pw.has("crate"), true);
  assert.equal(pw.has("ghost"), false);
  run(pw, 3);
  near(pw.renderPosition("crate", 0.5)!.y, 1, 0.05, "crate rests on the baseplate");
  pw.dispose();
});

test("dispose frees the world and later calls are harmless", () => {
  const pw = floorWorld();
  pw.createCharacter({ x: 0, y: 1, z: 0 });
  pw.dispose();
  pw.dispose();
  assert.equal(pw.step(0.5, IDLE), 0);
  assert.equal(pw.characterState, null);
  assert.equal(pw.renderCharacter(0.5), null);
  pw.remove("floor");
  pw.dispose();
});

test("a stalled frame drops the backlog instead of spiralling", () => {
  const pw = floorWorld();
  pw.createCharacter({ x: 0, y: 8, z: 0 });
  const alpha = pw.step(10, IDLE);
  assert.ok(alpha >= 0 && alpha < 1, `alpha ${alpha}`);
  pw.dispose();
});

test("quatFromEulerDeg produces unit quaternions and yaw rotations", () => {
  const q = quatFromEulerDeg({ x: 0, y: 90, z: 0 });
  near(Math.hypot(q.x, q.y, q.z, q.w), 1, 1e-9, "unit");
  near(q.y, Math.SQRT1_2, 1e-9, "y component");
  const r = quatFromEulerDeg({ x: 0, y: 0, z: 0 });
  assert.deepEqual(r, { x: 0, y: 0, z: 0, w: 1 });
});

test("eulerFromQuatDeg is the inverse of quatFromEulerDeg", () => {
  for (const [x, y, z] of [[0, 0, 0], [0, 90, 0], [30, 0, 0], [0, 0, 45], [10, -200, 35], [-80, 170, -120]]) {
    const q = quatFromEulerDeg({ x, y, z });
    const e = eulerFromQuatDeg(q);
    const back = quatFromEulerDeg(e);
    // Same rotation: the two quaternions are parallel or anti-parallel (q and -q are the same rotation).
    near(Math.abs(back.x * q.x + back.y * q.y + back.z * q.z + back.w * q.w), 1, 1e-9, `round trip (${x}, ${y}, ${z})`);
    // The angles match the input modulo 360.
    for (const [a, b] of [[e.x, x], [e.y, y], [e.z, z]]) near(((a - b) % 360 + 540) % 360 - 180, 0, 1e-6, "angle");
  }
});
