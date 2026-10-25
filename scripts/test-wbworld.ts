// Roundtrip test for the .wbworld format (r12).
// Runs in plain Node (>=22, native TS strip): encrypt -> inspect header ->
// decrypt -> compare. Also exercises importWbworldPayload (needs the studio
// store, which is isomorphic zustand + plain TS - no DOM required at import).
//
// Usage: node --experimental-strip-types scripts/test-wbworld.ts

import assert from "node:assert";
import {
  encryptWbworld,
  decryptWbworld,
  importWbworldPayload,
  wbworldFileName,
  wbworldSizeInfo,
} from "../src/lib/wbworld.ts";

async function main() {
  // 1. Header layout
  const small = { format: "wbworld", version: 1, name: "T", studioState: { objects: [], joints: [], worldSettings: {}, physicsSettings: {} } };
  const bytes = await encryptWbworld(small);
  assert.ok(bytes instanceof Uint8Array, "encrypt returns bytes");
  assert.equal(String.fromCharCode(...bytes.slice(0, 5)), "WBWD1", "magic");
  assert.equal(bytes[5], 1, "version 1");
  assert.equal(bytes[6] & 1, 1, "compressed flag");
  assert.ok(bytes.length > 7 + 12 + 16, "iv + tag present");

  // 2. Tampered header must fail to decrypt (AAD binds it)
  const tampered = bytes.slice();
  tampered[6] = 0; // claim "not compressed" - wrong AAD -> GCM must reject
  await assert.rejects(() => decryptWbworld(tampered), /corrupted|not exported/i, "tampered header rejected");

  // 3. Roundtrip with a real-ish payload
  const payload = {
    format: "wbworld" as const,
    version: 1 as const,
    name: "Roundtrip World",
    description: "made by scripts/test-wbworld.ts",
    multiplayer: true,
    max_players: 10,
    spawn_point: [1, 2, 3] as [number, number, number],
    studioState: {
      objects: [
        { id: "p1", name: "Part", type: "Block", position: { x: 1, y: 2, z: 3 }, size: { x: 4, y: 1, z: 4 }, rotation: { x: 0, y: 0, z: 0 }, color: "#4a90d9", material: "Plastic" },
        { id: "p2", name: "Ball", type: "Sphere", position: { x: 0, y: 5, z: 0 }, size: { x: 2, y: 2, z: 2 }, rotation: { x: 0, y: 0, z: 0 }, color: "#ff0000", material: "Neon" },
      ],
      joints: [],
      worldSettings: { skyColorTop: "#6699cc", skyColorBottom: "#aaccee", baseplateSize: 50, maxPlayers: 10 },
      physicsSettings: { gravity: -35 },
      globalVariables: { score: 0 },
      globalTimers: [],
      terrainHeightmap: null,
      terrainConfig: {} as any,
      waterBodies: [],
      treeInstances: [],
      terrainLayers: [],
      terrainColor: "#3d6666",
      waterColor: "#4a90d9",
      avatar: { skin: "#f8ff6d", face: null, shirt: null, left_leg: null, right_leg: null },
      schemaVersion: 1 as const,
    },
    exportedAt: new Date().toISOString(),
    exportedBy: "test",
  };

  const sealed = await encryptWbworld(payload);
  const opened = await decryptWbworld(sealed);
  assert.equal(opened.name, "Roundtrip World");
  assert.equal(opened.studioState.objects.length, 2);
  assert.deepEqual(opened.spawn_point, [1, 2, 3]);
  assert.deepEqual(opened.studioState.worldSettings, payload.studioState.worldSettings);
  assert.deepEqual(opened.studioState.physicsSettings, payload.studioState.physicsSettings);
  assert.equal(String.fromCharCode(...sealed.slice(0, 5)), "WBWD1");

  // A second decrypt of the same file must be deterministic (same key)
  const opened2 = await decryptWbworld(sealed);
  assert.deepEqual(opened2, opened, "deterministic decrypt");

  // 4. importWbworldPayload actually loads it into the studio store
  const meta = importWbworldPayload(opened);
  assert.equal(meta.name, "Roundtrip World");

  // 5. Bad file (random bytes) -> friendly error
  const junk = new Uint8Array(64).fill(7);
  await assert.rejects(() => decryptWbworld(junk), /missing the "WBWD1" header/i, "junk rejected");

  // 6. Filenames + size info
  assert.equal(wbworldFileName("Sky Islands v2!!"), "Sky-Islands-v2.wbworld");
  assert.equal(wbworldFileName("   "), "my-world.wbworld");
  console.log("size info:", wbworldSizeInfo(sealed, payload));

  console.log("✓ .wbworld roundtrip: encrypt/decrypt/tamper/import all OK");
}

main().catch((e) => {
  console.error("✗ wbworld test FAILED:", e);
  process.exit(1);
});
