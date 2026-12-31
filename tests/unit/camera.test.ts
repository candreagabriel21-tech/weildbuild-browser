// WeildBuild browser, unit tests: cameras (third-person follow + studio orbit).
// Run: npm test

import assert from "node:assert/strict";
import test, { before } from "node:test";
import { EditorCamera, orbitOffset } from "../../src/engine/camera/EditorCamera";
import { LOOK_HEIGHT, ThirdPersonCamera, shortestAngle, type Occluder } from "../../src/engine/camera/ThirdPersonCamera";
import { PhysicsWorld, initPhysics } from "../../src/engine/physics/PhysicsWorld";
import { normalizePart } from "../../src/engine/world/normalize";

// The occlusion tests run against a real physics world, so the WASM engine is initialised first.
before(async () => {
  await initPhysics();
});

const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: expected ${b} ±${tol}, got ${a}`);

/** A world with one wall between the camera spot and the player. */
function walledWorld(): PhysicsWorld {
  const pw = new PhysicsWorld({ gravity: -35, collisionsEnabled: true, waterForce: 8, waterDirection: { x: 0, y: 1, z: 0 } });
  pw.addPart(normalizePart({ id: "floor", type: "Block", position: { x: 0, y: -0.5, z: 0 }, size: { x: 100, y: 1, z: 100 } }, "floor")!);
  pw.addPart(normalizePart({ id: "wall", type: "Block", position: { x: 0, y: 5, z: 6 }, size: { x: 20, y: 10, z: 1 } }, "wall")!);
  return pw;
}

test("third-person: the camera sits behind and above the player and follows smoothly", () => {
  const cam = new ThirdPersonCamera({ distance: 12, yaw: 0, pitch: 0.4 });
  const pose = cam.update(1 / 60, { x: 0, y: 0, z: 0 });
  near(pose.position.z, 12 * Math.cos(0.4), 1e-9, "behind (+z)");
  assert.ok(pose.position.y > LOOK_HEIGHT, "above the look point");
  near(pose.lookAt.y, LOOK_HEIGHT, 1e-9, "looks at the head");
  // Walking away: the anchor lags a little but converges.
  let last = pose;
  for (let i = 0; i < 120; i++) last = cam.update(1 / 60, { x: 30, y: 0, z: 0 });
  near(last.lookAt.x, 30, 0.01, "caught up with the player");
  near(last.position.x, 30, 0.01, "camera moved along");
});

test("third-person: orbit and zoom behave and clamp", () => {
  const cam = new ThirdPersonCamera({ yaw: 0, pitch: 0 });
  cam.orbit(100, 0);
  assert.ok(cam.yaw < 0, "mouse right turns the view right");
  cam.orbit(0, 100000);
  assert.ok(cam.pitch <= 1.35 && cam.pitch > 1.3, `pitch clamped above (${cam.pitch})`);
  cam.orbit(0, -1000000);
  assert.ok(cam.pitch >= -0.85 && cam.pitch < -0.84, `pitch clamped below (${cam.pitch})`);
  cam.zoom(10000);
  assert.equal(cam.targetDistance, 48);
  cam.zoom(-100000);
  assert.equal(cam.targetDistance, 1.2);
  const still = new ThirdPersonCamera({ canOrbit: false, yaw: 0.5 });
  still.orbit(500, 500);
  assert.equal(still.yaw, 0.5, "the mouse cannot orbit when the world forbids it");
  const pose = still.update(1, { x: 0, y: 0, z: 0 }, Math.PI);
  assert.ok(Math.abs(shortestAngle(pose.yaw - Math.PI)) < 0.01, "the camera turns to behind the character instead");
});

test("third-person: a wall between camera and player pulls the camera in front of it", () => {
  const pw = walledWorld();
  const cam = new ThirdPersonCamera({ occluder: pw, distance: 14, yaw: 0, pitch: 0 });
  cam.snap({ x: 0, y: 0, z: 0 });
  // Looking from +z: the wall is 6 studs behind the head; the camera must be closer than that.
  assert.ok(cam.pose.position.z < 5.6, `camera pulled in (z=${cam.pose.position.z.toFixed(2)})`);
  assert.equal(cam.pose.occluded, true);
  near(cam.pose.position.z, 6 - 0.5 - 0.45, 0.05, "just in front of the wall");
  // Turn around: nothing in the way, the camera eases back out to the requested distance.
  cam.snap({ x: 0, y: 0, z: 0 });
  cam.yaw = Math.PI;
  let pose = cam.pose;
  for (let i = 0; i < 180; i++) pose = cam.update(1 / 60, { x: 0, y: 0, z: 0 });
  assert.equal(pose.occluded, false);
  near(pose.distance, 14, 0.05, "eased back out");
  near(pose.position.z, -14, 0.05, "now behind on the other side");
  pw.dispose();
});

test("third-person: looking through objects can be allowed by the world", () => {
  const pw = walledWorld();
  const cam = new ThirdPersonCamera({ occluder: pw, lookThroughObjects: false, distance: 14, yaw: 0, pitch: 0 });
  const pose = cam.update(1 / 60, { x: 0, y: 0, z: 0 });
  assert.equal(pose.occluded, false);
  near(pose.position.z, 14, 0.05, "the camera stays where the player put it");
  pw.dispose();
});

test("third-person: without an occluder nothing is ever occluded, and forward/right match the yaw", () => {
  const cam = new ThirdPersonCamera({ yaw: 0 });
  const pose = cam.update(1 / 60, { x: 1, y: 1, z: 1 });
  assert.equal(pose.occluded, false);
  const f = cam.forward();
  near(f.x, 0, 1e-9, "forward x");
  near(f.z, -1, 1e-9, "forward looks down -z");
  const r = cam.right();
  near(r.x, 1, 1e-9, "right is +x");
  cam.yaw = Math.PI / 2;
  near(cam.forward().x, -1, 1e-9, "turned: forward is -x");
  cam.snap({ x: 5, y: 5, z: 5 });
  near(cam.pose.lookAt.x, 5, 1e-9, "snap moves instantly");
});

test("third-person: shake decays and never moves the look point", () => {
  const cam = new ThirdPersonCamera();
  cam.update(0.1, { x: 0, y: 0, z: 0 });
  cam.shake(1);
  const shaken = cam.update(1 / 60, { x: 0, y: 0, z: 0 });
  assert.ok(Number.isFinite(shaken.position.x));
  for (let i = 0; i < 600; i++) cam.update(1 / 60, { x: 0, y: 0, z: 0 });
  const calm = cam.pose;
  near(calm.position.x, 0, 1e-6, "shake has decayed");
  near(calm.lookAt.y, LOOK_HEIGHT, 1e-9, "look point unchanged");
});

test("third-person: occlusion is live — a part added later is respected at once", () => {
  const pw = walledWorld();
  pw.remove("wall");
  const cam = new ThirdPersonCamera({ occluder: pw, distance: 14, yaw: 0, pitch: 0 });
  cam.snap({ x: 0, y: 0, z: 0 });
  assert.equal(cam.pose.occluded, false, "no wall yet");
  // A scripted part appears between the camera and the player.
  pw.addShape("barrier", "box", { x: 20, y: 10, z: 1 }, { position: { x: 0, y: 5, z: 6 }, rotation: { x: 0, y: 0, z: 0 } });
  const pose = cam.update(1 / 60, { x: 0, y: 0, z: 0 });
  assert.equal(pose.occluded, true, "the new part is seen immediately");
  pw.dispose();
});

test("editor camera: orbit, zoom and pan", () => {
  const cam = new EditorCamera({ yaw: 0, pitch: 0, distance: 100, target: { x: 0, y: 0, z: 0 } });
  let pose = cam.update(0);
  near(pose.position.z, 100, 1e-9, "starts 100 studs back");
  for (let i = 0; i < 4; i++) cam.zoom(-400);
  for (let i = 0; i < 120; i++) pose = cam.update(1 / 60);
  assert.ok(pose.distance < 30 && pose.distance >= 3, `zoomed in (${pose.distance.toFixed(1)})`);
  for (let i = 0; i < 40; i++) cam.zoom(400);
  for (let i = 0; i < 120; i++) pose = cam.update(1 / 60);
  near(pose.distance, 2500, 0.01, "zoom is capped");
  const cam2 = new EditorCamera({ yaw: 0, pitch: 0, distance: 50 });
  cam2.snap({ x: 0, y: 0, z: 0 }, 50);
  cam2.pan(100, 0, 1000); // drag right: the scene follows the mouse, so the target moves left
  for (let i = 0; i < 120; i++) pose = cam2.update(1 / 60);
  assert.ok(pose.lookAt.x < -0.5, `pan moved the target (${pose.lookAt.x.toFixed(2)})`);
});

test("editor camera: fly, focus, views", () => {
  const cam = new EditorCamera({ yaw: 0, pitch: 0, distance: 100 });
  for (let i = 0; i < 60; i++) {
    cam.move(1, 0, 0, 1 / 60);
    cam.update(1 / 60);
  }
  assert.ok(cam.target.z < -10, `W flies forward (z=${cam.target.z.toFixed(1)})`);
  cam.focus({ x: 10, y: 5, z: 10 }, 20);
  for (let i = 0; i < 180; i++) cam.update(1 / 60);
  near(cam.target.x, 10, 0.01, "focused x");
  near(cam.target.y, 5, 0.01, "focused y");
  near(cam.distance, 20, 0.01, "focus distance");
  cam.setView("top");
  let pose = cam.update(0);
  assert.ok(pose.position.y - pose.lookAt.y > 19 && Math.abs(pose.position.x - pose.lookAt.x) < 0.5, "top view looks straight down");
  cam.setView("front");
  pose = cam.update(0);
  near(pose.position.z - pose.lookAt.z, 20, 0.5, "front view");
  near(pose.position.y - pose.lookAt.y, 0, 0.5, "front view is level");
  cam.setView("right");
  pose = cam.update(0);
  near(pose.position.x - pose.lookAt.x, 20, 0.5, "right view");
  cam.setView("iso");
  pose = cam.update(0);
  near(Math.hypot(pose.position.x - pose.lookAt.x, pose.position.z - pose.lookAt.z), (pose.position.y - pose.lookAt.y) * Math.SQRT2, 0.5, "isometric looks along (1, 1, 1)");
  assert.deepEqual(orbitOffset(0, 0, 5), { x: 0, y: 0, z: 5 });
});

test("editor camera: nonsense inputs never produce NaN", () => {
  const cam = new EditorCamera({ yaw: NaN, pitch: Infinity, distance: -5, target: { x: NaN, y: Infinity, z: 1 } });
  assert.ok(Number.isFinite(cam.yaw) || cam.yaw === 0, "yaw sane");
  assert.ok(Number.isFinite(cam.pitch), "pitch sane");
  assert.ok(cam.distance >= 3, "distance sane");
  assert.deepEqual(cam.target, { x: 0, y: 0, z: 1 });
  cam.pan(NaN, NaN, 0);
  cam.move(NaN, NaN, NaN, NaN);
  cam.update(NaN);
  const pose = cam.pose;
  assert.ok(Number.isFinite(pose.position.x) && Number.isFinite(pose.position.y) && Number.isFinite(pose.position.z), "pose finite");
});

test("shortestAngle wraps", () => {
  near(shortestAngle(0), 0, 1e-9, "zero");
  near(shortestAngle(Math.PI * 2), 0, 1e-9, "full turn");
  near(shortestAngle(Math.PI * 1.5), -Math.PI / 2, 1e-9, "three quarters = minus quarter");
});

test("physics-backed occlusion uses the real world (smoke)", () => {
  const pw = walledWorld();
  const occluder: Occluder = { raycast: (o, d, m) => pw.raycast(o, d, m) };
  const cam = new ThirdPersonCamera({ occluder, distance: 14, yaw: 0, pitch: 0 });
  cam.snap({ x: 0, y: 0, z: 0 });
  assert.equal(cam.pose.occluded, true);
  assert.ok(cam.pose.position.z < 5.6);
  pw.dispose();
});
