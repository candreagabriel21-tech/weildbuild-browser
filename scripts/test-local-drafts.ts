// Roundtrip test for the on-device private drafts (v2.0).
// Runs the real local-drafts module (IndexedDB via fake-indexeddb, the
// real studio store) in plain Node:
//   save (PLAIN v2.0 storage) -> list -> load (1:1 restore) -> rename
//   -> delete -> pointer, PLUS the v1.x legacy path (encrypted .wbworld
//   draft from an older install still loads) and corrupt handling.
// Usage: npx tsx scripts/test-local-drafts.ts

import assert from "node:assert";

// Node has no IndexedDB - install the in-memory implementation BEFORE the
// module under test opens the database.
import "fake-indexeddb/auto";

// Node has no localStorage either - a tiny in-memory shim for the
// current-draft pointer (the module try/catches every access, this just
// makes the pointer actually persist during the test).
(globalThis as any).localStorage = {
  _m: new Map<string, string>(),
  getItem(k: string) { return this._m.has(k) ? this._m.get(k)! : null; },
  setItem(k: string, v: string) { this._m.set(k, String(v)); },
  removeItem(k: string) { this._m.delete(k); },
  clear() { this._m.clear(); },
};

let listLocalDrafts: typeof import("../src/lib/local-drafts").listLocalDrafts;
let saveLocalDraft: typeof import("../src/lib/local-drafts").saveLocalDraft;
let loadLocalDraft: typeof import("../src/lib/local-drafts").loadLocalDraft;
let deleteLocalDraft: typeof import("../src/lib/local-drafts").deleteLocalDraft;
let renameLocalDraft: typeof import("../src/lib/local-drafts").renameLocalDraft;
let getCurrentDraftId: typeof import("../src/lib/local-drafts").getCurrentDraftId;
// (setCurrentDraftId unused in assertions; import kept minimal)
let useStudioStore: typeof import("../src/lib/studio-store").useStudioStore;

async function main() {
  // Dynamic imports INSIDE main (top-level await is not available in CJS).
  ({
    listLocalDrafts, saveLocalDraft, loadLocalDraft, deleteLocalDraft,
    renameLocalDraft, getCurrentDraftId,
  } = await import("../src/lib/local-drafts"));
  ({ useStudioStore } = await import("../src/lib/studio-store"));

  // ── 1. Empty start ──
  assert.deepEqual(await listLocalDrafts(), [], "no drafts initially");
  assert.equal(getCurrentDraftId(), null, "no current draft pointer");

  // ── 2. Build a small world in the live store, save it as a draft ──
  useStudioStore.getState().loadProject({
    objects: [
      { id: 'p1', name: 'Block', type: 'Block',
        position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 45, z: 0 },
        size: { x: 4, y: 1, z: 2 }, color: '#4ff7f5', material: 'Neon',
        transparency: 0.2, reflectance: 0, anchored: false, canCollide: true,
        friction: 0.5, elasticity: 0.2, density: 1,
        children: [], parentId: null, bodyMovers: [], effects: [], rules: [] } as any,
    ],
  });
  const meta1 = await saveLocalDraft({ name: 'Sky Islands', description: 'a draft' });
  assert.ok(meta1.id, "save returns an id");
  assert.equal(meta1.name, 'Sky Islands');
  assert.equal(meta1.objectCount, 1);
  assert.ok(meta1.bytesLen > 100, "the draft carries the world data");
  assert.equal(getCurrentDraftId(), meta1.id, "pointer follows the saved draft");

  // The stored record is PLAIN JSON (v2.0): studioState object present,
  // no encrypted blob.
  const db = (globalThis as any).indexedDB;
  const rawDb: IDBDatabase = await new Promise((resolve) => {
    const req = db.open('weildbuild-drafts');
    req.onsuccess = () => resolve(req.result);
  });
  const record: any = await new Promise((resolve) => {
    const tx = rawDb.transaction('drafts', 'readonly');
    const req = tx.objectStore('drafts').get(meta1.id);
    req.onsuccess = () => resolve(req.result);
  });
  assert.ok(record.studioState && typeof record.studioState === 'object', "v2.0 stores a plain studioState object");
  assert.ok(Array.isArray(record.studioState.objects), "plain objects array present");
  assert.equal(record.world_b64, undefined, "no legacy encrypted blob on fresh saves");
  assert.ok(record.studioState.objects.some((o: any) => o.name === 'Block'), "plain data carries the object names");

  // ── 3. Mutate the store, then load the draft back (1:1 restore) ──
  useStudioStore.getState().loadProject({ objects: [] });
  assert.equal(useStudioStore.getState().objects.size, 0, "store emptied");
  const loaded = await loadLocalDraft(meta1.id);
  assert.equal(loaded.name, 'Sky Islands');
  const objects = useStudioStore.getState().objects;
  // v1.3 (CharacterRoot removed): restoreStudioState no longer auto-adds a
  // CharacterRoot marker - exactly the saved parts come back.
  assert.ok(objects.size >= 1, "draft restored the object");
  assert.ok(objects.has('p1'), "the saved part is present");
  const part = objects.get('p1') as any;
  assert.ok(part, "same part id");
  assert.equal(part.position.x, 1);
  assert.equal(part.rotation.y, 45);
  assert.equal(part.material, 'Neon');
  assert.equal(part.transparency, 0.2);
  assert.equal(getCurrentDraftId(), meta1.id, "pointer restored");

  // ── 4. A second draft; list is newest-first ──
  const meta2 = await saveLocalDraft({ name: 'Obby' });
  const list = await listLocalDrafts();
  assert.equal(list.length, 2, "two drafts");
  assert.equal(list[0].id, meta2.id, "newest first");
  assert.notEqual(meta1.id, meta2.id, "distinct ids");
  assert.equal(getCurrentDraftId(), meta2.id, "pointer follows the latest save");

  // ── 5. Update draft 1 in place (same id, new content) ──
  useStudioStore.getState().loadProject({
    objects: [
      { id: 'a', name: 'A', type: 'Block', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, size: { x: 1, y: 1, z: 1 }, color: '#fff', material: 'Plastic', transparency: 0, reflectance: 0, anchored: true, canCollide: true, friction: 0.5, elasticity: 0.2, density: 1, children: [], parentId: null, bodyMovers: [], effects: [], rules: [] } as any,
      { id: 'b', name: 'B', type: 'Sphere', position: { x: 2, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, size: { x: 1, y: 1, z: 1 }, color: '#fff', material: 'Plastic', transparency: 0, reflectance: 0, anchored: true, canCollide: true, friction: 0.5, elasticity: 0.2, density: 1, children: [], parentId: null, bodyMovers: [], effects: [], rules: [] } as any,
    ],
  });
  const updated = await saveLocalDraft({ id: meta1.id, name: 'Sky Islands v2' });
  assert.equal(updated.id, meta1.id, "update keeps the id");
  assert.equal(updated.objectCount, 2, "update replaces the world");
  const list2 = await listLocalDrafts();
  assert.equal(list2.length, 2, "still exactly two drafts (no duplicate)");
  assert.equal(list2.find((d) => d.id === meta1.id)?.name, 'Sky Islands v2', "renamed content saved");

  // ── 6. Rename via the dedicated API ──
  const renamed = await renameLocalDraft(meta2.id, 'Tower of Hell');
  assert.equal(renamed?.name, 'Tower of Hell');

  // ── 7. Delete ──
  await deleteLocalDraft(meta1.id);
  const list3 = await listLocalDrafts();
  assert.equal(list3.length, 1, "one draft left");
  assert.ok(!list3.some((d) => d.id === meta1.id), "deleted draft gone");
  await assert.rejects(() => loadLocalDraft(meta1.id), /gone/i, "loading a deleted draft fails cleanly");

  // ── 8. Corrupted draft fails safely (no throw past the API) ──
  await new Promise<void>((resolve) => {
    const tx = rawDb.transaction('drafts', 'readwrite');
    tx.objectStore('drafts').put({ ...list3[0], id: 'corrupt', studioState: { objects: 'not-an-array' } });
    tx.oncomplete = () => resolve();
  });
  await assert.rejects(() => loadLocalDraft('corrupt'), /loadable/i, "corrupt draft rejected with a clean message");

  // ── 9. v1.x legacy draft (encrypted .wbworld blob) still loads ──
  const { buildWbworldPayload, encryptWbworld, bytesToBase64 } = await import("../src/lib/wbworld");
  const payload = buildWbworldPayload('Legacy Draft', '');
  const legacyB64 = bytesToBase64(await encryptWbworld(payload));
  await new Promise<void>((resolve) => {
    const tx = rawDb.transaction('drafts', 'readwrite');
    tx.objectStore('drafts').put({
      id: 'legacy1', name: 'Legacy Draft', description: '', createdAt: 1, updatedAt: 1,
      objectCount: payload.studioState.objects.length, bytesLen: legacyB64.length, world_b64: legacyB64,
    });
    tx.oncomplete = () => resolve();
  });
  useStudioStore.getState().loadProject({ objects: [] });
  const legacy = await loadLocalDraft('legacy1');
  assert.equal(legacy.name, 'Legacy Draft', "legacy encrypted draft loads");
  assert.ok(useStudioStore.getState().objects.size >= 1, "legacy draft restored its objects");

  // Saving the legacy draft again upgrades it to plain v2.0 storage.
  const upgraded = await saveLocalDraft({ id: 'legacy1', name: 'Legacy Draft' });
  const rec2: any = await new Promise((resolve) => {
    const tx = rawDb.transaction('drafts', 'readonly');
    const req = tx.objectStore('drafts').get('legacy1');
    req.onsuccess = () => resolve(req.result);
  });
  assert.equal(upgraded.id, 'legacy1', "upgrade keeps the id");
  assert.ok(rec2.studioState && !rec2.world_b64, "re-save upgrades the record to plain storage");

  // A corrupt legacy blob still fails cleanly.
  await new Promise<void>((resolve) => {
    const tx = rawDb.transaction('drafts', 'readwrite');
    tx.objectStore('drafts').put({ id: 'corruptlegacy', name: 'x', description: '', createdAt: 1, updatedAt: 1, objectCount: 0, bytesLen: 10, world_b64: 'V0JXRAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
    tx.oncomplete = () => resolve();
  });
  await assert.rejects(() => loadLocalDraft('corruptlegacy'), /corrupt/i, "corrupt legacy blob rejected cleanly");

  console.log("✓ local drafts: save / plain-at-rest / restore / list / update / rename / delete / legacy-encrypted / corrupt-handling ALL PASS");
}

main().catch((e) => {
  console.error("✗ local drafts test failed:", e);
  process.exit(1);
});
