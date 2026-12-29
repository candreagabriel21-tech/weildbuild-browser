// Store-level tests for the v1.1 group/transform helpers:
//   computePartsBoundsCenter (the group pivot), transformPartsBulk (atomic
//   multi-part writes), recursive group clone + recursive group delete.
// Runs the real studio store in plain Node.
// Usage: npx tsx scripts/test-group-transforms.ts

import assert from "node:assert";

(globalThis as any).localStorage = {
  _m: new Map<string, string>(),
  getItem(k: string) { return this._m.has(k) ? this._m.get(k)! : null; },
  setItem(k: string, v: string) { this._m.set(k, String(v)); },
  removeItem(k: string) { this._m.delete(k); },
  clear() { this._m.clear(); },
};

let useStudioStore: typeof import("../src/lib/studio-store").useStudioStore;
let isPart: typeof import("../src/lib/studio-store").isPart;
let computePartsBoundsCenter: typeof import("../src/lib/studio-store").computePartsBoundsCenter;
let collectLeafPartIds: typeof import("../src/lib/studio-store").collectLeafPartIds;

function part(id: string, x: number, y: number, z: number, sx = 2, sy = 2, sz = 2): any {
  return {
    id, name: id, type: 'Block',
    position: { x, y, z }, rotation: { x: 0, y: 0, z: 0 }, size: { x: sx, y: sy, z: sz },
    color: '#4ff7f5', material: 'Plastic', transparency: 0, reflectance: 0,
    anchored: true, canCollide: true, friction: 0.5, elasticity: 0.2, density: 1,
    children: [], parentId: null, bodyMovers: [], effects: [], rules: [],
  };
}

async function main() {
  ({ useStudioStore, isPart, computePartsBoundsCenter, collectLeafPartIds } = await import("../src/lib/studio-store"));
  const store = useStudioStore.getState();

  // ── 1. computePartsBoundsCenter: AABB center, NOT average of centers ──
  // A 2x2x2 part at (0,0,0) spans [-1,1]; a 2x2x2 part at (10,0,0) spans [9,11].
  // Bounds: [-1,11] on X -> center 5. (Average of centers would also be 5 here,
  // so add an asymmetric size to tell them apart.)
  const parts = [part('a', 0, 0, 0, 2, 2, 2), part('b', 10, 0, 0, 4, 2, 2)];
  const pivot = computePartsBoundsCenter(parts as any);
  // X bounds: [-1, 12] -> 5.5 (average of centers would be 5)
  assert.ok(Math.abs(pivot.x - 5.5) < 1e-9, `AABB pivot x=5.5 (got ${pivot.x})`);
  assert.ok(Math.abs(pivot.y - 0) < 1e-9 && Math.abs(pivot.z - 0) < 1e-9, 'y/z centered');
  assert.deepEqual(computePartsBoundsCenter([]), { x: 0, y: 0, z: 0 }, 'empty -> origin');
  console.log('✓ computePartsBoundsCenter (AABB convention, not average)');

  // ── 2. transformPartsBulk: atomic, sanitized writes ──
  useStudioStore.getState().loadProject({ objects: [part('p1', 0, 0, 0), part('p2', 5, 0, 0)] });
  useStudioStore.getState().transformPartsBulk([
    { id: 'p1', position: { x: 1, y: 2, z: 3 }, rotation: { x: -90, y: 0, z: 0 }, size: { x: 4, y: 4, z: 4 } },
    { id: 'p2', position: { x: Number.NaN, y: 0, z: 0 } },           // NaN -> keeps previous
    { id: 'missing', position: { x: 9, y: 9, z: 9 } },               // unknown id -> ignored
  ]);
  const objects = useStudioStore.getState().objects;
  const p1 = objects.get('p1') as any;
  assert.deepEqual(p1.position, { x: 1, y: 2, z: 3 }, 'bulk position applied');
  assert.equal(p1.rotation.x, 270, 'negative rotation wrapped to [0,360)');
  assert.deepEqual(p1.size, { x: 4, y: 4, z: 4 }, 'bulk size applied');
  const p2 = objects.get('p2') as any;
  assert.deepEqual(p2.position, { x: 5, y: 0, z: 0 }, 'NaN position kept the previous value');
  assert.ok(!objects.has('missing'), 'unknown id ignored');
  console.log('✓ transformPartsBulk (atomic writes, rotation wrap, NaN guard)');

  // ── 3. Groups: recursive leaf collection + recursive clone + recursive delete ──
  useStudioStore.getState().loadProject({
    objects: [
      // Parts inside a model carry the model's id as parentId (that is how
      // the studio saves them); a part with parentId null is a loose part.
      { ...part('g1a', 0, 0, 0), parentId: 'inner' },
      { ...part('g1b', 3, 0, 0), parentId: 'outer' },
      { id: 'inner', name: 'Inner', children: ['g1a'], parentId: 'outer' },
      { id: 'outer', name: 'Outer', children: ['inner', 'g1b'], parentId: null },
    ],
  });
  // Nested: outer -> [inner -> [g1a], g1b]
  const leaves = collectLeafPartIds(useStudioStore.getState().objects, 'outer');
  assert.equal(leaves.length, 2, 'nested group leaves collected recursively');
  assert.ok(leaves.includes('g1a') && leaves.includes('g1b'), 'correct leaf ids');

  // Recursive clone of a nested group
  useStudioStore.getState().selectObject('outer');
  useStudioStore.getState().duplicateSelected();
  const afterClone = useStudioStore.getState().objects;
  // Copies are named "Outer 2" (nextObjectName: first free "base N" slot).
  // Accept the old "Outer (2)" style too, so the test does not depend on it.
  const clonedModels = Array.from(afterClone.values()).filter(
    (o: any) => o.id !== 'outer' && /^Outer\s*(?:\d+|\(\d+\))$/.test(o.name),
  );
  assert.equal(clonedModels.length, 1, 'nested group cloned as a new model');
  const clone = clonedModels[0] as any;
  assert.equal(clone.children.length, 2, 'clone has both children (nested model + part)');
  const clonedInner = afterClone.get(clone.children[0]) as any;
  assert.ok(clonedInner && clonedInner.children?.length === 1, 'the NESTED model was cloned too (not dropped)');
  assert.notEqual(clonedInner.id, 'inner', 'nested model has a NEW id');
  assert.equal(afterClone.get(clonedInner.children[0])?.parentId, clonedInner.id, 'grandchild reparented to the cloned inner');
  console.log('✓ recursive group clone (nested models preserved)');

  // Recursive delete: removing the ORIGINAL outer group clears all descendants
  useStudioStore.getState().removeObject('outer');
  const afterDelete = useStudioStore.getState().objects;
  assert.ok(!afterDelete.has('inner') && !afterDelete.has('g1a') && !afterDelete.has('g1b'), 'original tree fully deleted');
  assert.equal(afterDelete.get(clonedInner.children[0])?.parentId, clonedInner.id, 'the CLONE tree untouched');
  console.log('✓ recursive group delete (no orphans, clones untouched)');

  console.log('\n✓ group transforms: pivot math, bulk writes, clone/delete recursion ALL PASS');
}

main().catch((e) => {
  console.error('✗ group transform test failed:', e);
  process.exit(1);
});
