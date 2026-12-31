// WeildBuild browser, unit tests: world editing commands (the studio's undo-able operations).
// Run: npm test

import assert from "node:assert/strict";
import test from "node:test";
import {
  addEffect,
  addJoint,
  addMover,
  addPart,
  addTree,
  addWater,
  deleteObjects,
  duplicateObjects,
  generateTerrain,
  groupObjects,
  jointsOf,
  leafIds,
  moveObjects,
  paintTerrain,
  parentObjects,
  pasteObjects,
  removeEffect,
  removeJoints,
  removeMover,
  removeScript,
  removeWater,
  rotateObjects,
  serializeObjects,
  setPartTransform,
  setScript,
  snap,
  ungroupObjects,
  updateObject,
  updatePhysics,
  updateSettings,
} from "../../src/engine/world/edit";
import { createEmptyWorld, normalizeWorld } from "../../src/engine/world/normalize";
import { isPart, type StudioPart } from "../../src/engine/world/types";

const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: expected ${b} ±${tol}, got ${a}`);
const byId = (world: ReturnType<typeof createEmptyWorld>, id: string) => world.objects.find((o) => o.id === id)!;
const part = (world: ReturnType<typeof createEmptyWorld>, id: string) => byId(world, id) as StudioPart;

test("addPart makes a valid part, selected by id, with sensible defaults per type", () => {
  const w0 = createEmptyWorld();
  const { world: w1, id } = addPart(w0, { position: { x: 1, y: 2, z: 3 } });
  const p = part(w1, id);
  assert.equal(p.type, "Block");
  assert.equal(p.anchored, true);
  assert.equal(p.canCollide, true);
  assert.deepEqual(p.position, { x: 1, y: 2, z: 3 });
  assert.deepEqual(p.size, { x: 4, y: 1, z: 4 });
  assert.equal(w0.objects.length, 2, "the original world is untouched (undo keeps it)");
  const s = addPart(w1, { type: "Spawn" });
  assert.equal(part(s.world, s.id).canCollide, false);
});

test("updateObject patches a copy and ignores unknown ids; setPartTransform snaps", () => {
  const w = createEmptyWorld();
  const w1 = updateObject<StudioPart>(w, "baseplate", { color: "#ff0000" });
  assert.equal(part(w1, "baseplate").color, "#ff0000");
  assert.equal(part(w, "baseplate").color, "#3d7a4a", "original unchanged");
  assert.equal(updateObject(w, "nope", { color: "#000000" }), w, "unknown id: same world returned");
  const w2 = setPartTransform(w, "baseplate", { position: { x: 1.2, y: 3.4, z: -0.6 }, rotation: { x: 0, y: 90.4, z: 0 }, size: { x: 10.3, y: 1, z: 1 } }, 1);
  const p = part(w2, "baseplate");
  assert.deepEqual(p.position, { x: 1, y: 3, z: -1 });
  assert.deepEqual(p.rotation, { x: 0, y: 90, z: 0 });
  assert.deepEqual(p.size, { x: 10, y: 1, z: 1 });
  assert.equal(snap(2.6, 0), 2.6, "no snapping when the grid is 0");
  assert.equal(snap(7.5, 2), 8);
});

test("deleting removes descendants and their joints", () => {
  let w = createEmptyWorld();
  const pa = addPart(w);
  w = pa.world;
  const pb = addPart(w);
  w = pb.world;
  const a = pa.id;
  const b = pb.id;
  const g = groupObjects(w, [a, b])!;
  w = g.world;
  w = addJoint(w, a, "baseplate", "Weld");
  const count = w.objects.length;
  w = deleteObjects(w, [g.id]);
  assert.equal(w.objects.length, count - 3, "the group and both parts are gone");
  assert.equal(w.joints.length, 0, "the joint to a deleted part is gone");
  assert.equal(jointsOf(w, ["baseplate"]).length, 0);
});

test("moving a group moves its leaf parts; leafIds resolves the tree", () => {
  let w = createEmptyWorld();
  const pa = addPart(w, { position: { x: 0, y: 0, z: 0 } });
  w = pa.world;
  const pb = addPart(w, { position: { x: 5, y: 0, z: 0 } });
  w = pb.world;
  const a = pa.id;
  const b = pb.id;
  const g = groupObjects(w, [a, b])!;
  w = g.world;
  assert.deepEqual(leafIds(w, [g.id]).sort(), [a, b].sort());
  w = moveObjects(w, [g.id], { x: 1, y: 2, z: 3 }, 1);
  assert.deepEqual(part(w, a).position, { x: 1, y: 2, z: 3 });
  assert.deepEqual(part(w, b).position, { x: 6, y: 2, z: 3 });
  assert.equal(byId(w, g.id).parentId, null);
  w = rotateObjects(w, [g.id], 90);
  assert.equal(part(w, a).rotation.y, 90);
});

test("duplicate remaps every id and keeps the tree", () => {
  let w = createEmptyWorld();
  const pa = addPart(w);
  w = pa.world;
  const pb = addPart(w);
  w = pb.world;
  const a = pa.id;
  const b = pb.id;
  const g = groupObjects(w, [a, b])!;
  w = g.world;
  const d = duplicateObjects(w, [g.id], { x: 10, y: 0, z: 0 });
  assert.equal(d.ids.length, 1);
  const copy = d.ids[0];
  assert.notEqual(copy, g.id);
  const copyModel = byId(d.world, copy);
  assert.equal(copyModel.children.length, 2);
  for (const c of copyModel.children) {
    assert.ok(![a, b].includes(c), "children have new ids");
    assert.equal(part(d.world, c).parentId, copy);
    assert.equal(part(d.world, c).position.x, 10);
  }
  // The original is untouched.
  assert.equal(part(d.world, a).position.x, 0);
});

test("copy and paste round-trip through the clipboard", () => {
  let w = createEmptyWorld();
  const first = addPart(w, { color: "#123456", name: "Keep" });
  w = first.world;
  const second = addPart(w);
  w = second.world;
  const g = groupObjects(w, [first.id, second.id])!;
  w = g.world;
  const text = serializeObjects(w, [g.id]);
  const pasted = pasteObjects(createEmptyWorld(), text, { x: 0, y: 5, z: 0 })!;
  assert.equal(pasted.ids.length, 1);
  const model = byId(pasted.world, pasted.ids[0]);
  assert.equal(model.children.length, 2);
  const kept = part(pasted.world, model.children[0]);
  assert.equal(kept.name, "Keep");
  assert.equal(kept.color, "#123456");
  assert.equal(kept.position.y, 5.5, "original 0.5 + paste offset 5");
  assert.equal(pasteObjects(w, "not json"), null);
  assert.equal(pasteObjects(w, '{"format":"other"}'), null);
});

test("groups can be created, nested, ungrouped and re-parented without cycles", () => {
  let w = createEmptyWorld();
  const pa = addPart(w);
  w = pa.world;
  const pb = addPart(w);
  w = pb.world;
  const a = pa.id;
  const b = pb.id;
  const g1 = groupObjects(w, [a, b])!;
  w = g1.world;
  const pc = addPart(w);
  const c = pc.id;
  w = pc.world;
  const g2 = groupObjects(w, [g1.id, c], "Outer")!;
  w = g2.world;
  assert.equal(byId(w, g1.id).parentId, g2.id);
  assert.equal(byId(w, g2.id).name, "Outer");
  // Putting Outer inside its own child is refused.
  const before = w;
  w = parentObjects(w, [g2.id], g1.id);
  assert.equal(w, before);
  w = ungroupObjects(w, [g2.id]);
  assert.equal(w.objects.some((o) => o.id === g2.id), false);
  assert.equal(byId(w, g1.id).parentId, null);
  assert.equal(byId(w, c).parentId, null);
  w = ungroupObjects(w, [g1.id]);
  assert.equal(w.objects.some((o) => !isPart(o)), false, "no models left");
  assert.deepEqual([a, b, c].map((id) => byId(w, id).parentId), [null, null, null]);
  assert.equal(groupObjects(w, ["missing"]), null);
  assert.equal(ungroupObjects(w, [a]), w, "ungrouping a part changes nothing");
});

test("joints, effects and movers attach to parts and can be edited and removed", () => {
  let w = createEmptyWorld();
  const pa = addPart(w);
  w = pa.world;
  const pb = addPart(w);
  w = pb.world;
  const a = pa.id;
  const b = pb.id;
  assert.equal(addJoint(w, a, a, "Weld"), w, "a part cannot be joined to itself");
  w = addJoint(w, a, b, "Motor");
  const j = w.joints[0];
  assert.equal(j.type, "Motor");
  assert.deepEqual(jointsOf(w, [a]).map((x) => x.id), [j.id]);
  assert.equal(jointsOf(w, ["baseplate"]).length, 0);
  w = removeJoints(w, [j.id]);
  assert.equal(w.joints.length, 0);
  w = addEffect(w, a, { type: "Smoke" });
  const fx = part(w, a).effects![0];
  assert.equal(fx.type, "Smoke");
  w = addEffect(w, a);
  assert.equal(part(w, a).effects!.length, 2);
  w = removeEffect(w, a, fx.id);
  assert.equal(part(w, a).effects!.length, 1);
  w = addMover(w, a, { type: "BodyVelocity", velocity: { x: 1, y: 0, z: 0 } });
  const m = part(w, a).bodyMovers[0];
  assert.equal(m.type, "BodyVelocity");
  assert.deepEqual(m.velocity, { x: 1, y: 0, z: 0 });
  w = removeMover(w, a, m.id);
  assert.equal(part(w, a).bodyMovers.length, 0);
});

test("settings, physics and scripts update immutably", () => {
  const w = createEmptyWorld();
  const w1 = updateSettings(w, { gravity: -60, maxPlayers: 4 });
  assert.equal(w1.worldSettings.gravity, -60);
  assert.equal(w1.worldSettings.maxPlayers, 4);
  assert.equal(w.worldSettings.gravity, -35);
  assert.equal(w1.worldSettings.baseplateSize, 512, "other settings kept");
  const w2 = updatePhysics(w, { waterForce: 20 });
  assert.equal(w2.physicsSettings.waterForce, 20);
  assert.equal(w2.physicsSettings.gravity, -35);
  let w3 = setScript(w, null, { name: "Game", code: "print(1)" });
  assert.equal(w3.gameWeluScripts!.length, 1);
  const sid = w3.gameWeluScripts![0].id;
  w3 = setScript(w3, null, { id: sid, name: "Game", code: "print(2)" });
  assert.equal(w3.gameWeluScripts!.length, 1);
  assert.equal(w3.gameWeluScripts![0].code, "print(2)");
  w3 = removeScript(w3, null, sid);
  assert.equal(w3.gameWeluScripts!.length, 0);
  let w4 = setScript(w, "baseplate", { name: "Part script", code: "x" });
  const ps = part(w4, "baseplate").weluScripts![0];
  w4 = removeScript(w4, "baseplate", ps.id);
  assert.deepEqual(part(w4, "baseplate").weluScripts ?? [], []);
  assert.equal(setScript(w, "missing", { name: "x", code: "" }), w);
});

test("terrain, water and trees can be added, painted and removed", () => {
  let w = createEmptyWorld();
  assert.equal(w.terrainHeightmap, null);
  w = generateTerrain(w, { preset: "Flat", width: 16, length: 16, amplitude: 0 });
  assert.ok(w.terrainHeightmap);
  assert.equal(w.terrainHeightmap!.heights.length, 256);
  assert.equal(w.terrainHeightmap!.heights.every((h) => h === 0), true, "flat terrain");
  assert.equal(w.terrainConfig.preset, "Flat");
  const plate = () => part(w, "baseplate").position.y + part(w, "baseplate").size.y / 2;
  near(plate(), -1, 1e-9, "flat terrain: the baseplate's top sits one stud under it");
  w = generateTerrain(w, { preset: "Nature", width: 16, length: 16, amplitude: 8 });
  const lowest = Math.min(...w.terrainHeightmap!.heights);
  near(plate(), lowest - 1, 1e-9, "hilly terrain: the baseplate follows the lowest point so no valley is buried");
  w = paintTerrain(w, 0, 0, { type: "raise", size: 4, strength: 1 });
  assert.equal(Math.max(...w.terrainHeightmap!.heights) > 0, true, "raised near the centre");
  const before = w.terrainHeightmap;
  w = paintTerrain(w, 0, 0, { type: "raise", size: 0, strength: 1 });
  assert.equal(w.terrainHeightmap, before, "a zero-size brush does nothing");
  w = addWater(w, { x: 0, y: 0, z: 20 });
  assert.equal(w.waterBodies.length, 1);
  assert.deepEqual(w.waterBodies[0].position, { x: 0, y: 0, z: 20 });
  w = removeWater(w, w.waterBodies[0].id);
  assert.equal(w.waterBodies.length, 0);
  w = addTree(w, { x: 1, y: 0, z: 1 }, "pine");
  assert.equal(w.treeInstances.length, 1);
  assert.equal(w.treeInstances[0].variant, "pine");
  // The world still normalizes cleanly with everything present.
  const round = normalizeWorld(JSON.parse(JSON.stringify(w)));
  assert.equal(round.treeInstances.length, 1);
  assert.equal(round.terrainHeightmap!.heights.length, 256);
});
