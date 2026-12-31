// WeildBuild browser, unit tests: script colliders (WeLua drawing ops -> solid physics shapes).
// Run: npm test

import assert from "node:assert/strict";
import test, { before } from "node:test";
import { ScriptColliders, quatFromEulerXYZ } from "../../src/engine/scripting/colliders";
import { PhysicsWorld, initPhysics } from "../../src/engine/physics/PhysicsWorld";
import type { Op } from "../../src/engine/scripting/protocol";
import { normalizePart } from "../../src/engine/world/normalize";

before(async () => {
  await initPhysics();
});

const GRAVITY = { gravity: -35, collisionsEnabled: true, waterForce: 8, waterDirection: { x: 0, y: 1, z: 0 } };
const DOWN = { x: 0, y: -1, z: 0 };
const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: expected ${b} ±${tol}, got ${a}`);

function setup() {
  const pw = new PhysicsWorld(GRAVITY);
  const sc = new ScriptColliders(pw);
  return { pw, sc };
}

const geo = (id: string, type: string, dims: number[]): Op => ["geo", id, type, ...dims, 0, 0] as Op;
const node = (id: string, geoId: string, extra: unknown[] = []): Op => ["node", id, "mesh", "", geoId, "m", ...extra] as Op;
const p = (id: string, x: number, y: number, z: number): Op => ["p", id, x, y, z] as Op;
const r = (id: string, x: number, y: number, z: number): Op => ["r", id, x, y, z] as Op;
const s = (id: string, x: number, y: number, z: number): Op => ["s", id, x, y, z] as Op;

test("a scripted box is solid, and moving, scaling and rotating it moves the collider", () => {
  const { pw, sc } = setup();
  sc.apply([geo("cube", "box", [4, 4, 4]), node("n1", "cube"), p("n1", 0, 10, 0)]);
  assert.equal(sc.count, 1);
  near(pw.raycast({ x: 0, y: 30, z: 0 }, DOWN, 50)!, 18, 0.01, "box top at y=12");
  sc.apply([p("n1", 5, 20, 5)]);
  assert.equal(pw.raycast({ x: 0, y: 30, z: 0 }, DOWN, 50), null, "gone from the old place");
  near(pw.raycast({ x: 5, y: 40, z: 5 }, DOWN, 60)!, 18, 0.01, "box top at y=22");
  sc.apply([s("n1", 1, 2, 1)]);
  near(pw.raycast({ x: 5, y: 40, z: 5 }, DOWN, 60)!, 16, 0.01, "doubled height: top at y=24");
  sc.apply([r("n1", 0, 0, Math.PI / 4)]);
  // A 4x8 box turned 45 degrees: its topmost corner is (2 + 4)/sqrt(2) above the centre,
  // one corner-width (4/sqrt(2) - 2/sqrt(2)) to the left of it.
  const corner = 6 / Math.SQRT2;
  const cornerX = (4 - 2) / Math.SQRT2;
  near(pw.raycast({ x: 5 - cornerX, y: 40, z: 5 }, DOWN, 60)!, 40 - (20 + corner), 0.02, "rotated box: topmost corner");
  near(pw.raycast({ x: 5, y: 40, z: 5 }, DOWN, 60)!, 40 - (20 + 4 / Math.SQRT2), 0.02, "rotated box: sloped edge above the centre");
  sc.clear();
  assert.equal(sc.count, 0);
  assert.equal(pw.raycast({ x: 5, y: 40, z: 5 }, DOWN, 60), null, "clear removes colliders");
  pw.dispose();
});

test("nodes marked solid=false, sprites, points and unknown geometry get no collider", () => {
  const { pw, sc } = setup();
  sc.apply([
    geo("cube", "box", [4, 4, 4]),
    ["node", "ghost", "mesh", "", "cube", "m", false] as Op,
    ["node", "deco", "mesh", "", "cube", "m", null] as Op,
    ["node", "sprite", "sprite", "", "cube", "m"] as Op,
    ["node", "lamp", "point", "", "", ""] as Op,
    ["node", "lost", "mesh", "", "nope", "m"] as Op,
  ]);
  assert.equal(sc.count, 1, "only the default-solid mesh (deco)");
  assert.equal(pw.has("ghost"), false);
  assert.equal(pw.has("deco"), true);
  assert.equal(pw.has("lost"), false, "unknown geometry");
  pw.dispose();
});

test("children follow their parents", () => {
  const { pw, sc } = setup();
  sc.apply([
    geo("cube", "box", [2, 2, 2]),
    ["node", "g", "group", "", "", ""] as Op,
    ["node", "child", "mesh", "g", "cube", "m"] as Op,
    p("child", 0, 5, 0),
  ]);
  near(pw.raycast({ x: 0, y: 20, z: 0 }, DOWN, 50)!, 14, 0.01, "child at (0, 5, 0)");
  sc.apply([p("g", 10, 0, 0), r("g", 0, Math.PI / 2, 0)]);
  // Rotated a quarter turn about y: the child (5 up) stays 5 up but moves to x=10.
  assert.equal(pw.raycast({ x: 0, y: 20, z: 0 }, DOWN, 50), null);
  near(pw.raycast({ x: 10, y: 20, z: 0 }, DOWN, 50)!, 14, 0.02, "child moved with the group");
  // A group scaled up doubles the child's size and its distance from the group.
  sc.apply([s("g", 2, 2, 2)]);
  near(pw.raycast({ x: 10, y: 30, z: 0 }, DOWN, 60)!, 18, 0.02, "child centre at 10, top at 12 (size 2 x scale 2)");
  // Deleting the group removes the child too.
  sc.apply([["del", "g"] as Op]);
  assert.equal(sc.count, 0);
  pw.dispose();
});

test("parent cycles are refused", () => {
  const { pw, sc } = setup();
  sc.apply([geo("cube", "box", [1, 1, 1]), ["node", "a", "group", "", "", ""] as Op, ["node", "b", "group", "a", "", ""] as Op, ["parent", "a", "b"] as Op]);
  near(pw.raycast({ x: 0, y: 5, z: 0 }, DOWN, 10) ?? -1, -1, 0, "no collider from groups");
  sc.apply([["node", "c", "mesh", "b", "cube", "m"] as Op, p("a", 3, 0, 0)]);
  near(pw.raycast({ x: 3, y: 5, z: 0 }, DOWN, 10)!, 4.5, 0.01, "c still sits under a -> b, not in a loop");
  pw.dispose();
});

test("tris geometry becomes an exact triangle mesh you can stand on", () => {
  const { pw, sc } = setup();
  const quad = [-10, 3, -10, -10, 3, 10, 10, 3, 10, -10, 3, -10, 10, 3, 10, 10, 3, -10];
  sc.apply([geo("floor", "tris", quad), node("f", "floor")]);
  pw.addShape("ball", "sphere", { x: 1.5, y: 1.5, z: 1.5 }, { position: { x: 1, y: 12, z: 1 }, rotation: { x: 0, y: 0, z: 0 } }, { dynamic: true, restitution: 0 });
  for (let i = 0; i < 180; i++) pw.step(1 / 60);
  near(pw.renderPosition("ball", 0.5)!.y, 3.75, 0.05, "ball rests on the scripted mesh");
  pw.dispose();
});

test("spheres and cylinders get analytic shapes; other kinds fall back to their bounds", () => {
  const { pw, sc } = setup();
  sc.apply([
    geo("ball", "sphere", [2, 16, 12]),
    geo("tube", "cyl", [1, 1, 6, 24, 1]),
    geo("rock", "dodeca", [3]),
    node("b", "ball"),
    ["node", "t", "mesh", "", "tube", "m"] as Op,
    ["node", "k", "mesh", "", "rock", "m"] as Op,
    p("t", 20, 0, 0),
    p("k", 40, 0, 0),
  ]);
  near(pw.raycast({ x: 0, y: 20, z: 0 }, DOWN, 50)!, 18, 0.01, "sphere top at y=2");
  near(pw.raycast({ x: 1.2, y: 20, z: 0 }, DOWN, 50)!, 20 - Math.sqrt(4 - 1.44), 0.02, "sphere flank");
  near(pw.raycast({ x: 20, y: 20, z: 0 }, DOWN, 50)!, 17, 0.01, "cylinder top at y=3");
  near(pw.raycast({ x: 40.9, y: 20, z: 0 }, DOWN, 50)!, 17, 0.01, "cylinder radius 1");
  near(pw.raycast({ x: 40, y: 20, z: 0 }, DOWN, 50)!, 17, 0.01, "dodecahedron approximated by its bounds");
  pw.dispose();
});

test("exact triangles from the page are used when supplied", () => {
  const pw = new PhysicsWorld(GRAVITY);
  const sc = new ScriptColliders(pw, {
    // A ramp rising from y=-1 at x=-1 to y=1 at x=1, two studs wide.
    trianglesOf: (id) => (id === "ramp" ? { positions: new Float32Array([-1, -1, -1, -1, -1, 1, 1, 1, -1, 1, 1, 1]), indices: new Uint32Array([0, 1, 3, 0, 3, 2]) } : null),
  });
  sc.apply([geo("ramp", "extrude", [2, 0, 0, 0, 2, 0, 2, 2]), node("w", "ramp")]);
  near(pw.raycast({ x: -0.5, y: 10, z: 0 }, DOWN, 50)!, 10.5, 0.01, "ramp surface at x=-0.5 is y=-0.5");
  near(pw.raycast({ x: 0.5, y: 10, z: 0 }, DOWN, 50)!, 9.5, 0.01, "ramp surface at x=0.5 is y=0.5");
  pw.dispose();
});

test("quatFromEulerXYZ matches three.js (XYZ order)", () => {
  const three = (x: number, y: number, z: number) => {
    const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2);
    const s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
    return { x: s1 * c2 * c3 + c1 * s2 * s3, y: c1 * s2 * c3 - s1 * c2 * s3, z: c1 * c2 * s3 + s1 * s2 * c3, w: c1 * c2 * c3 - s1 * s2 * s3 };
  };
  for (const [x, y, z] of [[0.3, -1.2, 0.7], [0, Math.PI / 2, 0], [1, 2, 3]]) {
    const a = quatFromEulerXYZ({ x, y, z });
    const b = three(x, y, z);
    near(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z, a.w - b.w), 0, 1e-12, `quat (${x}, ${y}, ${z})`);
  }
});

test("script colliders and world parts live in one physics world", () => {
  const pw = new PhysicsWorld(GRAVITY);
  pw.addPart(normalizePart({ id: "floor", type: "Block", position: { x: 0, y: -0.5, z: 0 }, size: { x: 100, y: 1, z: 100 } }, "floor")!);
  const sc = new ScriptColliders(pw);
  // A half-stud step: low enough for the character controller to walk up.
  sc.apply([geo("cube", "box", [4, 0.5, 4]), node("step", "cube"), p("step", 0, 0.25, 0)]);
  pw.createCharacter({ x: -4, y: 0, z: 0 });
  const idle = { moveX: 0, moveZ: 0, jump: false };
  for (let i = 0; i < 30; i++) pw.step(1 / 60, idle);
  // 0.6 s at 6 studs/s: from x=-4 to about x=-0.4, on the step.
  for (let i = 0; i < 36; i++) pw.step(1 / 60, { moveX: 6, moveZ: 0, jump: false });
  const st = pw.characterState!;
  assert.ok(st.position.x > -2 && st.position.x < 1.5, `on the step (x=${st.position.x.toFixed(2)})`);
  near(st.position.y, 0.5, 0.05, "standing on the scripted step");
  for (let i = 0; i < 60; i++) pw.step(1 / 60, { moveX: 6, moveZ: 0, jump: false });
  assert.ok(pw.characterState!.position.x > 3, "walked off the far side");
  near(pw.characterState!.position.y, 0, 0.05, "back on the floor");
  pw.dispose();
});
