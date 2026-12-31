// WeildBuild browser, unit tests: world model + codec + .wbworld file format.
// Run: npm test

import assert from "node:assert/strict";
import test from "node:test";
import { buildPublishBody, parseDraft, serializeDraft, worldFromGame } from "../../src/engine/world/codec";
import { createEmptyWorld, descendantsOf, findSpawn, normalizePart, normalizeWorld, repairTree } from "../../src/engine/world/normalize";
import type { StudioPart } from "../../src/engine/world/types";
import { exportWbworld, importWbworld, isWbworld } from "../../src/engine/world/wbworld";

test("normalizeWorld fills every default and never throws on junk", () => {
  const w = normalizeWorld({ objects: "nope", worldSettings: { gravity: "x", maxPlayers: 999 } });
  assert.equal(w.objects.length, 0);
  assert.equal(w.worldSettings.gravity, -35);
  assert.equal(w.worldSettings.maxPlayers, 50);
  assert.equal(w.schemaVersion, 1);
  assert.ok(Array.isArray(w.joints));
  assert.equal(normalizeWorld(null).objects.length, 0);
  assert.equal(normalizeWorld(42).objects.length, 0);
});

test("normalizeWorld strips prototype pollution and non-finite numbers", () => {
  const w = normalizeWorld({
    objects: [{ id: "a", type: "Block", position: { x: NaN, y: Infinity, z: 1 }, size: { x: 4, y: 4, z: 4 }, __proto__: { polluted: true } }],
    globalVariables: { ok: 1, __proto__: 5, bad: {} },
  });
  assert.equal(w.objects.length, 1);
  const p = w.objects[0] as StudioPart;
  assert.equal(p.position.x, 0, "NaN falls back to 0");
  assert.equal(p.position.y, 0, "Infinity falls back to 0");
  assert.equal(p.position.z, 1);
  assert.deepEqual(w.globalVariables, { ok: 1 });
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test("normalizeWorld dedupes ids, repairs parent cycles and drops stale character parts", () => {
  const w = normalizeWorld({
    objects: [
      { id: "a", type: "Block", parentId: "b", children: ["b"] },
      { id: "a", type: "Block", parentId: "a" },
      { id: "b", name: "Group", parentId: "a", children: ["a"] },
      { id: "c", type: "Block", isCharacterPart: true },
      { id: "d", type: "Block", parentId: "missing" },
    ],
  });
  const ids = w.objects.map((o) => o.id);
  assert.deepEqual(ids, ["a", "a_2", "b", "d"]);
  assert.equal(w.objects[0].parentId, null, "a <-> b cycle is broken");
  assert.equal(w.objects[2].parentId, null);
  assert.equal(w.objects[3].parentId, null, "dangling parent removed");
});

test("normalizePart clamps sizes and forces screen UI to be non-colliding", () => {
  const p = normalizePart({ type: "Button", size: { x: -5, y: 1e9, z: 4 }, canCollide: true, anchored: false }, "x")!;
  assert.equal(p.type, "Button");
  assert.equal(p.isScreenUi, true);
  assert.equal(p.canCollide, false);
  assert.equal(p.anchored, true);
  assert.equal(p.size.x, 0.05);
  assert.equal(p.size.y, 2048);
  assert.equal(normalizePart("junk", "x"), null);
  assert.equal(normalizePart({ type: "Wobble" }, "x")!.type, "Block", "unknown part type falls back to Block");
  assert.equal(normalizePart({ type: "Block", material: "Unobtainium" }, "x")!.material, "Plastic");
});

test("repairTree keeps consistent links", () => {
  const objects = normalizeWorld({ objects: [{ id: "g", name: "G", children: ["p"] }, { id: "p", type: "Block", parentId: "g" }, { id: "q", type: "Block", parentId: "g", children: ["g"] }] }).objects;
  repairTree(objects);
  assert.deepEqual(objects[0].children, ["p", "q"]);
  assert.deepEqual(objects[2].children, []);
});

test("createEmptyWorld has a baseplate and a spawn; findSpawn prefers spawn parts", () => {
  const w = createEmptyWorld();
  assert.ok(w.objects.some((o) => o.id === "baseplate"));
  assert.equal(findSpawn(w).y > 0, true);
  const w2 = normalizeWorld({ objects: [{ id: "s", type: "Spawn", position: { x: 3, y: 10, z: -2 }, size: { x: 4, y: 2, z: 4 } }] });
  assert.deepEqual(findSpawn(w2), { x: 3, y: 11.1, z: -2 });
  const w3 = normalizeWorld({ objects: [], worldSettings: { spawnPointPosition: { x: 1, y: 2, z: 3 } } });
  assert.deepEqual(findSpawn(w3), { x: 1, y: 2, z: 3 });
});

test("descendantsOf walks the tree", () => {
  const w = normalizeWorld({ objects: [{ id: "g", name: "G" }, { id: "a", type: "Block", parentId: "g" }, { id: "b", type: "Block", parentId: "a" }, { id: "z", type: "Block" }] });
  assert.deepEqual(descendantsOf(w, "g").sort(), ["a", "b", "g"]);
  assert.deepEqual(descendantsOf(w, "z"), ["z"]);
});

test("publish body carries the spawn and caps the description", () => {
  const w = createEmptyWorld();
  w.worldSettings.maxPlayers = 12;
  const body = buildPublishBody(w, "  My Game  ", "x".repeat(300), null);
  assert.equal(body.name, "My Game");
  assert.equal(body.description.length, 200);
  assert.equal(body.max_players, 12);
  assert.equal(body.multiplayer, true);
  assert.equal(body.spawn_point.length, 3);
  assert.equal(body.thumbnail, undefined);
  assert.equal(buildPublishBody(w, "", "").name, "Untitled Game");
});

test("worldFromGame handles old and new game records", () => {
  const w = worldFromGame({ studioState: { objects: [{ id: "p", type: "Block" }] } });
  assert.equal(w.objects.length, 1);
  assert.equal(worldFromGame({}).objects.length, 0);
  assert.equal(worldFromGame({ studioState: "broken" }).objects.length, 0);
});

test("drafts round-trip and legacy JSON imports", () => {
  const w = createEmptyWorld();
  w.objects[0].name = "Renamed";
  const text = serializeDraft(w, { name: "Draft", description: "d" });
  const back = parseDraft(text)!;
  assert.equal(back.name, "Draft");
  assert.equal(back.world.objects[0].name, "Renamed");
  const legacy = parseDraft(JSON.stringify({ name: "Old", objects: [{ id: "q", type: "Sphere" }] }))!;
  assert.equal(legacy.name, "Old");
  assert.equal((legacy.world.objects[0] as StudioPart).type, "Sphere");
  assert.equal(parseDraft("{not json"), null);
  assert.equal(parseDraft('{"a":1}'), null);
});

test(".wbworld export/import round-trips and rejects damaged files", async () => {
  const w = createEmptyWorld();
  w.objects.push(normalizePart({ id: "s", type: "Sphere", position: { x: 1, y: 2, z: 3 } }, "s")!);
  const bytes = await exportWbworld(w, "File World", "desc", [0, 1, 0], "1.0.0-alpha");
  assert.equal(isWbworld(bytes), true);
  assert.equal(isWbworld(new Uint8Array(20)), false);
  const back = await importWbworld(bytes);
  assert.equal(back.name, "File World");
  assert.equal(back.exportedBy, "WeildBuild 1.0.0-alpha");
  assert.equal(back.studioState.objects.length, 3);
  assert.equal((back.studioState.objects[2] as StudioPart).type, "Sphere");
  const damaged = bytes.slice();
  damaged[damaged.length - 3] ^= 0xff;
  await assert.rejects(importWbworld(damaged), /damaged/);
  await assert.rejects(importWbworld(new Uint8Array(64)), /not a \.wbworld/);
});
