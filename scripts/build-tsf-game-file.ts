// ═══════════════════════════════════════════════════════════════════
// build-tsf-game-file.ts — Tower Sword Fight as an importable studio file
// ═══════════════════════════════════════════════════════════════════
// Builds a StudioProjectState from the embedded TSF arena + the five TSF
// weapon models (as display groups on pedestals AND as player-inventory
// items with hotbar slots), then writes it as a plain .json project file
// (File > Import in the studio restores it 1:1).
//
// WHAT THIS FILE IS: the complete ARENA + weapons, importable/editable.
// WHAT IT IS NOT: the embedded game MODE (NPC AI, sword hit detection,
// bazooka rockets, grappling physics, HUD, music) — that lives in code
// behind the game DB's game_mode flag and cannot be expressed by studio
// tools. See README-TSF-game-file.md next to the output.
//
// Run: npx tsx scripts/build-tsf-game-file.ts

import * as fs from 'node:fs';
import { TOWER_SWORD_FIGHT_ARENA } from '../src/data/towerSwordFightArena';
import { TSF_ITEM_MODELS } from '../src/data/towerSwordFightItems';
import type { StudioPart, StudioObject, InventoryItemData } from '../src/lib/studio-store';
import type { StudioProjectState } from '../src/lib/studio-project';

const OUT = '/home/z/my-project/download/TowerSwordFight.weild.json';

const state = JSON.parse(JSON.stringify(TOWER_SWORD_FIGHT_ARENA)) as StudioProjectState;

// ── the four named spawns (the embedded mode respawns on these) ──
const SPAWN_NAMES = ['Blue_Spawn_Location', 'Red_Spawn_Location', 'Yellow_Spawn_Location', 'Green_Spawn_Location'];
const spawns = state.objects.filter(
  (o): o is StudioPart => 'type' in o && o.type === 'Spawn' && SPAWN_NAMES.includes(o.name),
);
if (spawns.length !== 4) {
  console.error(`expected 4 named spawns, found ${spawns.length} — aborting`);
  process.exit(1);
}
const center = spawns.reduce(
  (acc, s) => ({ x: acc.x + s.position.x / 4, y: acc.y + s.position.y / 4, z: acc.z + s.position.z / 4 }),
  { x: 0, y: 0, z: 0 },
);
console.log(`arena: ${state.objects.length} objects; center of spawns: (${center.x.toFixed(1)}, ${center.y.toFixed(1)}, ${center.z.toFixed(1)})`);

// ── weapon displays: 5 pedestals in a ring around the spawn center ──
const WEAPON_LABELS: Record<string, string> = { sword: 'Sword', bomb: 'Bomb', bazooka: 'Bazooka', staff: 'Staff', hook: 'Grappling Hook' };
const WEAPON_KEYS = ['sword', 'bomb', 'bazooka', 'staff', 'hook'] as const;

let seq = 0;
const nid = (p: string) => `${p}_tsf_${Date.now().toString(36)}_${seq++}`;

const inventory: InventoryItemData[] = [];
const hotbarItemIds: (string | null)[] = [null, null, null, null];

WEAPON_KEYS.forEach((key, i) => {
  const model = TSF_ITEM_MODELS[key];
  const angle = (i / WEAPON_KEYS.length) * Math.PI * 2;
  const R = 9;
  const px = center.x + Math.cos(angle) * R;
  const pz = center.z + Math.sin(angle) * R;
  const py = center.y; // ring sits at spawn level

  // pedestal (anchored block) + a UI Button label (v7.5 showcase)
  const pedestalId = nid('obj');
  const pedestal: StudioPart = {
    id: pedestalId, name: `${WEAPON_LABELS[key]} pedestal`, type: 'Block',
    position: { x: px, y: py + 0.25, z: pz }, size: { x: 2.4, y: 0.5, z: 2.4 },
    rotation: { x: 0, y: 0, z: 0 }, color: '#3b4a6b', material: 'Plastic',
    transparency: 0, reflectance: 0, anchored: true, canCollide: true,
    friction: 0.5, elasticity: 0.2, density: 1, children: [], parentId: null,
    bodyMovers: [], effects: [], isSpawnPoint: false,
  };
  const buttonId = nid('obj');
  const button: StudioPart = {
    id: buttonId, name: `${WEAPON_LABELS[key]} label`, type: 'Button',
    position: { x: px, y: py + 0.75, z: pz + 1.45 }, size: { x: 2.2, y: 0.8, z: 0.3 },
    rotation: { x: 0, y: 0, z: 0 }, color: '#ffc93c', material: 'Plastic',
    label: WEAPON_LABELS[key],
    transparency: 0, reflectance: 0, anchored: true, canCollide: false,
    friction: 0.5, elasticity: 0.2, density: 1, children: [], parentId: null,
    bodyMovers: [], effects: [], isSpawnPoint: false,
  };

  // the weapon itself: a group of the model's parts, floating over the
  // pedestal. Display scale: at least 2x so the models are visible (the
  // raw sword is 0.05 studs wide; TSF's held scale for it is also 2).
  const scale = Math.max(model.handScale ?? 1, 2);
  const groupId = nid('model');
  const group: StudioObject = { id: groupId, name: WEAPON_LABELS[key], children: [], parentId: null };
  const parts: StudioPart[] = model.parts.map((p) => ({
    id: nid('obj'), name: p.name, type: p.type,
    position: { x: px + p.pos[0] * scale, y: py + 1.6 + p.pos[1] * scale, z: pz + p.pos[2] * scale },
    size: { x: p.size[0] * scale, y: p.size[1] * scale, z: p.size[2] * scale },
    rotation: { x: p.rot[0], y: p.rot[1], z: p.rot[2] }, color: p.color,
    material: 'Plastic', transparency: 0, reflectance: 0,
    anchored: true, canCollide: false, friction: 0.5, elasticity: 0.2, density: 1,
    children: [], parentId: groupId, bodyMovers: [], effects: [], isSpawnPoint: false,
  }));
  group.children = parts.map((p) => p.id);

  state.objects.push(pedestal, button, group, ...parts);

  // inventory item = the serialized group subtree (v7.4 system: grab with
  // E in play mode, drop with Q, use = onClick rules/scripts)
  inventory.push({
    id: nid('inv'), name: WEAPON_LABELS[key], sourceType: 'group',
    objects: [group, ...parts], rootId: groupId, createdAt: Date.now(),
  });
});

// hotbar: slots 1-4 get sword, bomb, bazooka, staff (the hook is in the
// inventory — grab it with E; the bar has 4 slots and there are 5 tools)
hotbarItemIds[0] = inventory[0].id;
hotbarItemIds[1] = inventory[1].id;
hotbarItemIds[2] = inventory[2].id;
hotbarItemIds[3] = inventory[3].id;

state.inventory = inventory;
state.hotbarItemIds = hotbarItemIds;

fs.writeFileSync(OUT, JSON.stringify(state));
const kb = (fs.statSync(OUT).size / 1024).toFixed(1);
console.log(`✓ ${OUT} (${kb} KB)`);
console.log(`  + 5 weapon displays (pedestal + Button label + model group)`);
console.log(`  + ${inventory.length} inventory items; hotbar: Sword, Bomb, Bazooka, Staff`);
console.log(`  objects total: ${state.objects.length}`);
