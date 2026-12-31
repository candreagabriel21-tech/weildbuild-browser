// WeildBuild engine, world normalization.
// Turns anything a save file / publish / import might contain into a valid StudioProjectState:
// defaults for missing fields, clamps for out-of-range numbers, repaired parent/child links,
// and removal of anything dangerous (prototype keys, non-finite numbers, stale character parts).
// Pure: no React, no three.js. Tested in tests/unit/world.test.ts.

import {
  DEFAULT_PHYSICS,
  DEFAULT_WORLD_SETTINGS,
  isPart,
  MATERIALS,
  PART_TYPES,
  type MaterialType,
  type PartEffect,
  type PartType,
  type PhysicsSettings,
  type SerializedHeightmap,
  type StudioObject,
  type StudioPart,
  type StudioProjectState,
  type Vec3,
  type WorldSettings,
} from "./types";

export const PART_MIN_SIZE = 0.05;
export const PART_MAX_SIZE = 2048;
export const POSITION_LIMIT = 100_000;

const DEFAULT_TERRAIN_LAYERS = [
  { name: "Surface", color: "#4a7c3f", thickness: 1 },
  { name: "Dirt", color: "#8b7355", thickness: 3 },
  { name: "Stone", color: "#6e6e6e", thickness: 5 },
  { name: "Bedrock", color: "#3a3a3a", thickness: 4 },
];

const DEFAULT_TERRAIN_CONFIG = { seed: 42, width: 64, length: 64, cellSize: 2, baseHeight: 0, amplitude: 8, frequency: 0.05, octaves: 4, seaLevel: 1, preset: "Nature" as const };

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

export function finite(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function safeVec3(v: unknown, fallback: Vec3): Vec3 {
  if (!isRecord(v)) return { ...fallback };
  return {
    x: clamp(finite(v.x, fallback.x), -POSITION_LIMIT, POSITION_LIMIT),
    y: clamp(finite(v.y, fallback.y), -POSITION_LIMIT, POSITION_LIMIT),
    z: clamp(finite(v.z, fallback.z), -POSITION_LIMIT, POSITION_LIMIT),
  };
}

export function safeColor(v: unknown, fallback: string): string {
  return typeof v === "string" && /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(v) ? v : fallback;
}

/** Drop dangerous keys anywhere inside a plain JSON value. Returns a fresh copy. */
export function stripDangerous<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripDangerous(v)) as T;
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      out[k] = stripDangerous(v);
    }
    return out as T;
  }
  return value;
}

export function newId(prefix = "p"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizePart(raw: unknown, idFallback: string): StudioPart | null {
  if (!isRecord(raw)) return null;
  const type = (PART_TYPES as string[]).includes(String(raw.type)) ? (raw.type as PartType) : "Block";
  const isUi = (["Button", "Sign", "Panel", "Text"] as string[]).includes(type);
  const size = safeVec3(raw.size, { x: 4, y: 1, z: 4 });
  const sz = (n: number) => clamp(n, PART_MIN_SIZE, PART_MAX_SIZE);
  const material = (MATERIALS as string[]).includes(String(raw.material)) ? (raw.material as MaterialType) : "Plastic";
  const rect = isRecord(raw.screenRect) ? raw.screenRect : null;
  const part: StudioPart = {
    id: typeof raw.id === "string" && raw.id.length > 0 && raw.id.length <= 80 ? raw.id : idFallback,
    name: typeof raw.name === "string" ? raw.name.slice(0, 60) : "Part",
    type,
    ...(typeof raw.label === "string" ? { label: raw.label.slice(0, 200) } : {}),
    ...(isUi ? { isScreenUi: true, screenRect: { x: finite(rect?.x, 0.5), y: finite(rect?.y, 0.5), w: finite(rect?.w, 0.2), h: finite(rect?.h, 0.08) }, uiLayer: finite(raw.uiLayer, 1), screenRotation: finite(raw.screenRotation, 0) } : {}),
    position: safeVec3(raw.position, { x: 0, y: 0, z: 0 }),
    size: { x: sz(size.x), y: sz(size.y), z: sz(size.z) },
    rotation: { x: finite(raw.rotation && isRecord(raw.rotation) ? raw.rotation.x : 0), y: finite(raw.rotation && isRecord(raw.rotation) ? raw.rotation.y : 0), z: finite(raw.rotation && isRecord(raw.rotation) ? raw.rotation.z : 0) },
    color: safeColor(raw.color, type === "Spawn" ? "#28a745" : "#a3a3a3"),
    material,
    transparency: clamp(finite(raw.transparency, 0), 0, 1),
    reflectance: clamp(finite(raw.reflectance, 0), 0, 1),
    anchored: raw.anchored !== false,
    canCollide: isUi ? false : raw.canCollide !== false,
    friction: clamp(finite(raw.friction, 0.5), 0, 2),
    elasticity: clamp(finite(raw.elasticity, 0.1), 0, 1),
    density: clamp(finite(raw.density, 1), 0.01, 100),
    children: Array.isArray(raw.children) ? raw.children.filter((c): c is string => typeof c === "string") : [],
    parentId: typeof raw.parentId === "string" ? raw.parentId : null,
    bodyMovers: Array.isArray(raw.bodyMovers) ? raw.bodyMovers.filter(isRecord).map((m) => ({ ...m, id: typeof m.id === "string" ? m.id : newId("mover") })) as StudioPart["bodyMovers"] : [],
    ...(Array.isArray(raw.effects) && raw.effects.length
      ? { effects: raw.effects.filter(isRecord).map((e) => ({ id: typeof e.id === "string" ? e.id : newId("fx"), type: (["Fire", "Smoke", "Light"] as string[]).includes(String(e.type)) ? (e.type as PartEffect["type"]) : "Fire", color: safeColor(e.color, "#ff7b00"), size: clamp(finite(e.size, 1), 0, 50), enabled: e.enabled !== false })) as PartEffect[] }
      : {}),
    isSpawnPoint: type === "Spawn" ? true : raw.isSpawnPoint === true,
    ...(raw.cameraCanLookThrough === true ? { cameraCanLookThrough: true } : {}),
    ...(raw.canSelectViewport === true ? { canSelectViewport: true } : {}),
    showInWorld: true,
    ...(isRecord(raw.objectVariables) ? { objectVariables: raw.objectVariables as Record<string, number | string> } : {}),
    ...(Array.isArray(raw.weluScripts) ? { weluScripts: raw.weluScripts.filter(isRecord).map((s) => ({ id: typeof s.id === "string" ? s.id : newId("script"), name: typeof s.name === "string" ? s.name : "Script", code: typeof s.code === "string" ? s.code : "", enabled: s.enabled !== false })) as StudioPart["weluScripts"] } : {}),
    ...(Array.isArray(raw.rules) ? { rules: raw.rules as unknown[] } : {}),
  };
  if (isUi) {
    part.anchored = true;
    part.canCollide = false;
  }
  return part;
}

export function normalizeModel(raw: unknown, idFallback: string): StudioModelLike | null {
  if (!isRecord(raw)) return null;
  return {
    id: typeof raw.id === "string" && raw.id.length > 0 ? raw.id : idFallback,
    name: typeof raw.name === "string" ? raw.name.slice(0, 60) : "Model",
    children: Array.isArray(raw.children) ? raw.children.filter((c): c is string => typeof c === "string") : [],
    parentId: typeof raw.parentId === "string" ? raw.parentId : null,
  };
}

interface StudioModelLike {
  id: string;
  name: string;
  children: string[];
  parentId: string | null;
}

/** Make every parent/child link consistent: orphans become roots, dangling child ids are removed. */
export function repairTree(objects: StudioObject[]): StudioObject[] {
  const byId = new Map(objects.map((o) => [o.id, o]));
  const parentOf = new Map<string, string | null>();
  for (const o of objects) {
    let p = o.parentId && byId.has(o.parentId) && o.parentId !== o.id ? o.parentId : null;
    // cycle guard: walk up at most `objects.length` steps
    if (p) {
      const seen = new Set([o.id]);
      let cur: string | null = p;
      while (cur) {
        if (seen.has(cur)) {
          p = null;
          break;
        }
        seen.add(cur);
        cur = (byId.get(cur)?.parentId && byId.has(byId.get(cur)!.parentId!) ? byId.get(cur)!.parentId : null) ?? null;
      }
    }
    parentOf.set(o.id, p);
  }
  // children lists are derived from the repaired parents, so the two can never disagree.
  const childrenOf = new Map<string, string[]>();
  for (const o of objects) {
    o.parentId = parentOf.get(o.id) ?? null;
    childrenOf.set(o.id, o.children.filter((c) => byId.has(c) && parentOf.get(c) === o.id));
  }
  for (const o of objects) {
    const p = o.parentId;
    if (!p) continue;
    const list = childrenOf.get(p)!;
    if (!list.includes(o.id)) list.push(o.id);
  }
  for (const o of objects) o.children = childrenOf.get(o.id)!;
  return objects;
}

export function normalizeSettings(raw: unknown): WorldSettings {
  const r = isRecord(raw) ? raw : {};
  const d = DEFAULT_WORLD_SETTINGS;
  return {
    skyColorTop: safeColor(r.skyColorTop, d.skyColorTop),
    skyColorBottom: safeColor(r.skyColorBottom, d.skyColorBottom),
    ambientLightIntensity: clamp(finite(r.ambientLightIntensity, d.ambientLightIntensity), 0, 3),
    baseplateSize: clamp(finite(r.baseplateSize, d.baseplateSize), 16, 4096),
    gravity: clamp(finite(r.gravity, d.gravity), -500, 0),
    maxPlayers: clamp(Math.floor(finite(r.maxPlayers, d.maxPlayers)), 1, 50),
    spawnPointPosition: safeVec3(r.spawnPointPosition, d.spawnPointPosition),
    sunEnabled: r.sunEnabled !== false,
    sunColor: safeColor(r.sunColor, d.sunColor),
    sunSize: clamp(finite(r.sunSize, d.sunSize), 0.2, 5),
    moonEnabled: r.moonEnabled !== false,
    moonColor: safeColor(r.moonColor, d.moonColor),
    moonSize: clamp(finite(r.moonSize, d.moonSize), 0.2, 5),
    cloudsEnabled: r.cloudsEnabled !== false,
    cloudColor: safeColor(r.cloudColor, d.cloudColor),
    cloudDensity: clamp(finite(r.cloudDensity, d.cloudDensity), 0, 1),
    cloudSpeed: clamp(finite(r.cloudSpeed, d.cloudSpeed), 0, 5),
    windDirection: clamp(finite(r.windDirection, d.windDirection), 0, 360),
    starsEnabled: r.starsEnabled !== false,
    starCount: clamp(Math.floor(finite(r.starCount, d.starCount)), 0, 2000),
    dayNightEnabled: r.dayNightEnabled === true,
    timeOfDay: clamp(finite(r.timeOfDay, d.timeOfDay), 0, 24),
    dayLength: clamp(finite(r.dayLength, d.dayLength), 30, 3600),
    weatherType: r.weatherType === "rain" || r.weatherType === "snow" ? r.weatherType : "clear",
    weatherIntensity: clamp(finite(r.weatherIntensity, d.weatherIntensity), 0, 1),
    cameraFollowCharacter: r.cameraFollowCharacter !== false,
    cameraCharacterLookLock: r.cameraCharacterLookLock === true,
    cameraCanOrbit: r.cameraCanOrbit !== false,
    cameraCanLookThroughObjects: r.cameraCanLookThroughObjects !== false,
  };
}

function normalizeHeightmap(raw: unknown): SerializedHeightmap | null {
  if (!isRecord(raw) || !Array.isArray(raw.heights)) return null;
  const width = Math.max(2, Math.min(1024, Math.floor(finite(raw.width, 64))));
  const length = Math.max(2, Math.min(1024, Math.floor(finite(raw.length, 64))));
  const expected = width * length;
  const heights = raw.heights.slice(0, expected).map((h) => clamp(finite(h, 0), -500, 500));
  while (heights.length < expected) heights.push(0);
  const paintColors = Array.isArray(raw.paintColors)
    ? (raw.paintColors.filter((p) => Array.isArray(p) && p.length === 2 && Number.isInteger(p[0]) && typeof p[1] === "string") as [number, string][])
    : undefined;
  return { width, length, cellSize: clamp(finite(raw.cellSize, 2), 0.25, 64), seed: finite(raw.seed, 42), heights, ...(paintColors && paintColors.length ? { paintColors } : {}) };
}

/** Build a valid world from anything. Never throws. */
export function normalizeWorld(input: unknown): StudioProjectState {
  const r = stripDangerous(isRecord(input) ? input : {});
  const rawObjects = Array.isArray(r.objects) ? r.objects : [];

  const objects: StudioObject[] = [];
  let n = 0;
  for (const o of rawObjects) {
    if (!isRecord(o)) continue;
    n += 1;
    // Stale character parts (the avatar is rendered from the profile, not stored in the world).
    if (o.isCharacterPart === true) continue;
    const isModel = !("type" in o) || typeof o.type !== "string";
    const obj = isModel ? normalizeModel(o, `model_${n}`) : normalizePart(o, `part_${n}`);
    if (obj) objects.push(obj as StudioObject);
  }
  // Deduplicate ids (a save with two identical ids would corrupt the Map).
  const seen = new Set<string>();
  for (const o of objects) {
    if (seen.has(o.id)) {
      let k = 2;
      while (seen.has(`${o.id}_${k}`)) k += 1;
      o.id = `${o.id}_${k}`;
    }
    seen.add(o.id);
  }
  repairTree(objects);

  const joints = (Array.isArray(r.joints) ? r.joints : []).filter(isRecord).map((j, i) => ({
    id: typeof j.id === "string" ? j.id : `joint_${i}`,
    type: (["Weld", "Motor", "Snap", "Glue", "Rotate", "Hinge", "Rope"] as string[]).includes(String(j.type)) ? j.type : "Weld",
    partAId: String(j.partAId ?? ""),
    partBId: String(j.partBId ?? ""),
    enabled: j.enabled !== false,
    motorSpeed: finite(j.motorSpeed, 5),
    motorMaxTorque: finite(j.motorMaxTorque, 10),
    length: finite(j.length, finite(j.motorMaxTorque, 5)),
  })) as StudioProjectState["joints"];

  const physicsRaw = isRecord(r.physicsSettings) ? r.physicsSettings : {};
  const physics: PhysicsSettings = {
    gravity: clamp(finite(physicsRaw.gravity, DEFAULT_PHYSICS.gravity), -500, 0),
    collisionsEnabled: physicsRaw.collisionsEnabled !== false,
    waterForce: clamp(finite(physicsRaw.waterForce, DEFAULT_PHYSICS.waterForce), 0, 100),
    waterDirection: safeVec3(physicsRaw.waterDirection, DEFAULT_PHYSICS.waterDirection),
  };

  const waterBodies = (Array.isArray(r.waterBodies) ? r.waterBodies : []).filter(isRecord).map((w, i) => ({
    id: typeof w.id === "string" ? w.id : `water_${i}`,
    name: typeof w.name === "string" ? w.name : `Water ${i + 1}`,
    position: safeVec3(w.position, { x: 0, y: 0, z: 0 }),
    size: safeVec3(w.size, { x: 20, y: 1, z: 20 }),
    color: safeColor(w.color, "#3b82f6"),
    transparency: clamp(finite(w.transparency, 0.4), 0, 1),
    flowDirection: safeVec3(w.flowDirection, { x: 0, y: 0, z: 0 }),
    currentStrength: clamp(finite(w.currentStrength, 0), 0, 50),
    waveAmplitude: clamp(finite(w.waveAmplitude, 0.2), 0, 5),
    enabled: w.enabled !== false,
  })) as StudioProjectState["waterBodies"];

  const treeInstances = (Array.isArray(r.treeInstances) ? r.treeInstances : []).filter(isRecord).map((t, i) => ({
    id: typeof t.id === "string" ? t.id : `tree_${i}`,
    position: safeVec3(t.position, { x: 0, y: 0, z: 0 }),
    variant: (["oak", "birch", "pine", "cactus"] as string[]).includes(String(t.variant)) ? t.variant : "oak",
    scale: clamp(finite(t.scale, 1), 0.2, 5),
    seed: finite(t.seed, i),
  })) as StudioProjectState["treeInstances"];

  const gv: Record<string, number | string | boolean> = {};
  if (isRecord(r.globalVariables)) {
    for (const [k, v] of Object.entries(r.globalVariables)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") gv[k] = v;
    }
  }

  const avatarRaw = isRecord(r.avatar) ? r.avatar : {};
  const avatar = {
    skin: typeof avatarRaw.skin === "string" ? avatarRaw.skin : "#f8ff6d",
    face: typeof avatarRaw.face === "string" ? avatarRaw.face : null,
    shirt: typeof avatarRaw.shirt === "string" ? avatarRaw.shirt : null,
    left_leg: typeof avatarRaw.left_leg === "string" ? avatarRaw.left_leg : null,
    right_leg: typeof avatarRaw.right_leg === "string" ? avatarRaw.right_leg : null,
  };

  const gameMode = r.gameMode === "build-to-survive" || r.gameMode === "tower-sword-fight" ? r.gameMode : null;

  return {
    objects,
    joints,
    worldSettings: normalizeSettings(r.worldSettings),
    physicsSettings: physics,
    terrainHeightmap: normalizeHeightmap(r.terrainHeightmap),
    terrainConfig: { ...DEFAULT_TERRAIN_CONFIG, ...(isRecord(r.terrainConfig) ? r.terrainConfig : {}) } as StudioProjectState["terrainConfig"],
    waterBodies,
    treeInstances,
    terrainLayers: Array.isArray(r.terrainLayers) && r.terrainLayers.length ? (r.terrainLayers as StudioProjectState["terrainLayers"]) : DEFAULT_TERRAIN_LAYERS,
    terrainColor: safeColor(r.terrainColor, "#4a7c3f"),
    waterColor: safeColor(r.waterColor, "#3b82f6"),
    globalVariables: gv,
    globalTimers: (Array.isArray(r.globalTimers) ? r.globalTimers : []).filter(isRecord) as StudioProjectState["globalTimers"],
    gameRules: Array.isArray(r.gameRules) ? (r.gameRules as unknown[]) : undefined,
    gameWeluScripts: Array.isArray(r.gameWeluScripts)
      ? r.gameWeluScripts.filter(isRecord).map((s, i) => ({ id: typeof s.id === "string" ? s.id : `game_script_${i}`, name: typeof s.name === "string" ? s.name : `Script ${i + 1}`, code: typeof s.code === "string" ? s.code : "", enabled: s.enabled !== false }))
      : undefined,
    inventory: Array.isArray(r.inventory) ? (r.inventory as StudioProjectState["inventory"]) : undefined,
    hotbarItemIds: Array.isArray(r.hotbarItemIds) ? (r.hotbarItemIds as StudioProjectState["hotbarItemIds"]) : undefined,
    avatar,
    schemaVersion: 1,
    gameMode,
  };
}

/** A fresh world: a baseplate and a spawn point. */
export function createEmptyWorld(): StudioProjectState {
  return normalizeWorld({
    objects: [
      { id: "baseplate", name: "Baseplate", type: "Block", position: { x: 0, y: -0.5, z: 0 }, size: { x: 512, y: 1, z: 512 }, color: "#3d7a4a", material: "Grass", anchored: true, canCollide: true },
      { id: "spawn", name: "SpawnPoint", type: "Spawn", position: { x: 0, y: 0.5, z: 0 }, size: { x: 4, y: 1, z: 4 }, color: "#28a745", anchored: true, canCollide: false, transparency: 0 },
    ],
    worldSettings: { baseplateSize: 512 },
  });
}

/** Where a player starts: the first spawn part, else the configured point, else above the baseplate. */
export function findSpawn(world: StudioProjectState): Vec3 {
  for (const o of world.objects) {
    if (isPart(o) && o.isSpawnPoint && o.showInWorld !== false) {
      return { x: o.position.x, y: o.position.y + o.size.y / 2 + 0.1, z: o.position.z };
    }
  }
  const sp = world.worldSettings.spawnPointPosition;
  return { x: sp.x, y: sp.y, z: sp.z };
}

/** Leaf parts (not groups). */
export function leafParts(world: StudioProjectState): StudioPart[] {
  return world.objects.filter(isPart);
}

/** Ids of a part and everything below it. */
export function descendantsOf(world: StudioProjectState, id: string): string[] {
  const out: string[] = [];
  const childrenOf = new Map<string, string[]>();
  for (const o of world.objects) {
    if (o.parentId) childrenOf.set(o.parentId, [...(childrenOf.get(o.parentId) || []), o.id]);
  }
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    out.push(cur);
    for (const c of childrenOf.get(cur) || []) stack.push(c);
  }
  return out;
}

export function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}
