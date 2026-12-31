// WeildBuild engine, world editing.
// Every edit the studio can make, as a pure function: (world, arguments) -> new world. Nothing here
// touches React or the DOM, so the undo history is just a list of worlds (unchanged objects are shared,
// not copied) and every command is unit-tested without rendering anything.
// Moving or editing a group always means "every leaf part below it".

import { DEFAULT_PHYSICS, isPart, type Joint, type JointType, type MaterialType, type PartEffect, type PartType, type SerializedHeightmap, type StudioObject, type StudioPart, type StudioProjectState, type Vec3 } from "./types";
import { clone, descendantsOf, newId, normalizePart, normalizeWorld, repairTree } from "./normalize";
import { applyBrush, type BrushSettings } from "../terrain/brushes";
import { generateHeightmap, type TerrainGeneratorConfig, type TerrainHeightmap } from "../terrain/generator";
import { createWaterBody } from "../terrain/water";
import { createTree, type TreeVariant } from "../terrain/trees";

export type Tool = "select" | "move" | "rotate" | "scale";

export interface AddPartOptions {
  type?: PartType;
  position?: Vec3;
  size?: Vec3;
  color?: string;
  material?: MaterialType;
  anchored?: boolean;
  canCollide?: boolean;
  name?: string;
  parentId?: string | null;
}

/** Snap a coordinate to a grid (0 = no snapping). */
export function snap(value: number, grid: number): number {
  return grid > 0 ? Math.round(value / grid) * grid : value;
}

export function snapVec(v: Vec3, grid: number): Vec3 {
  return grid > 0 ? { x: snap(v.x, grid), y: snap(v.y, grid), z: snap(v.z, grid) } : v;
}

// ---- parts ------------------------------------------------------------------------------------------

export function addPart(world: StudioProjectState, options: AddPartOptions = {}): { world: StudioProjectState; id: string } {
  const type = options.type ?? "Block";
  const def = type === "Spawn" ? { color: "#28a745", anchored: true, canCollide: false } : { color: "#a3a3a3", anchored: true, canCollide: true };
  const id = newId("part");
  const part = normalizePart(
    {
      id,
      name: options.name ?? (type === "Block" ? "Part" : type),
      type,
      position: options.position ?? { x: 0, y: 0.5, z: 0 },
      size: options.size ?? { x: 4, y: 1, z: 4 },
      color: options.color ?? def.color,
      material: options.material ?? "Plastic",
      anchored: options.anchored ?? def.anchored,
      canCollide: options.canCollide ?? def.canCollide,
      parentId: options.parentId ?? null,
    },
    id
  )!;
  return { world: { ...world, objects: insertObject(world.objects, part) }, id };
}

/** Replace an object with a patched copy. Unknown ids are ignored. */
export function updateObject<T extends StudioObject>(world: StudioProjectState, id: string, patch: Partial<T>): StudioProjectState {
  let changed = false;
  const objects = world.objects.map((o) => {
    if (o.id !== id) return o;
    changed = true;
    return normalizeShallow({ ...clone(o), ...patch });
  });
  return changed ? { ...world, objects } : world;
}

export function updateObjects(world: StudioProjectState, ids: string[], patch: Partial<StudioPart>): StudioProjectState {
  let out = world;
  for (const id of new Set(ids)) out = updateObject(out, id, patch);
  return out;
}

/** Delete objects and everything below them, plus joints that referenced them. */
export function deleteObjects(world: StudioProjectState, ids: string[]): StudioProjectState {
  const gone = new Set<string>();
  for (const id of ids) for (const d of descendantsOf(world, id)) gone.add(d);
  if (gone.size === 0) return world;
  const objects = world.objects.filter((o) => !gone.has(o.id));
  const joints = world.joints.filter((j) => !gone.has(j.partAId) && !gone.has(j.partBId));
  return { ...world, objects, joints };
}

/** Every leaf part under the given ids (a selected group moves all its parts). */
export function leafIds(world: StudioProjectState, ids: string[]): string[] {
  const out: string[] = [];
  for (const id of ids) for (const d of descendantsOf(world, id)) {
    const o = world.objects.find((x) => x.id === d);
    if (o && isPart(o)) out.push(d);
  }
  return out;
}

export function moveObjects(world: StudioProjectState, ids: string[], delta: Vec3, grid = 0): StudioProjectState {
  const leaves = new Set(leafIds(world, ids));
  if (leaves.size === 0) return world;
  const objects = world.objects.map((o) => {
    if (!isPart(o) || !leaves.has(o.id)) return o;
    const position = snapVec({ x: o.position.x + delta.x, y: o.position.y + delta.y, z: o.position.z + delta.z }, grid);
    return { ...o, position };
  });
  return { ...world, objects };
}

/** Absolute transform for the selected leaf parts (used by the gizmo, which gives world positions). */
export function setPartTransform(world: StudioProjectState, id: string, transform: { position?: Vec3; rotation?: Vec3; size?: Vec3 }, grid = 0): StudioProjectState {
  return updateObject<StudioPart>(world, id, {
    ...(transform.position ? { position: snapVec(transform.position, grid) } : {}),
    ...(transform.rotation ? { rotation: { x: snap(transform.rotation.x, grid), y: snap(transform.rotation.y, grid), z: snap(transform.rotation.z, grid) } } : {}),
    ...(transform.size ? { size: { x: Math.max(0.05, snap(transform.size.x, grid)), y: Math.max(0.05, snap(transform.size.y, grid)), z: Math.max(0.05, snap(transform.size.z, grid)) } } : {}),
  });
}

export function rotateObjects(world: StudioProjectState, ids: string[], degrees: number, axis: "x" | "y" | "z" = "y"): StudioProjectState {
  const leaves = new Set(leafIds(world, ids));
  const objects = world.objects.map((o) => {
    if (!isPart(o) || !leaves.has(o.id)) return o;
    const rotation = { ...o.rotation };
    rotation[axis] = (rotation[axis] + degrees) % 360;
    return { ...o, rotation };
  });
  return { ...world, objects };
}

/** Deep-copy objects (and everything below them) with fresh ids, keeping the tree. Offset applies to leaf parts. */
export function cloneObjects(objects: StudioObject[], ids: string[], offset: Vec3 = { x: 0, y: 0, z: 0 }): { copies: StudioObject[]; ids: string[] } {
  const all = new Set<string>();
  for (const id of ids) for (const d of descendantsOf({ objects } as StudioProjectState, id)) all.add(d);
  if (all.size === 0) return { copies: [], ids: [] };
  const idMap = new Map<string, string>();
  for (const id of all) idMap.set(id, newId(objects.find((o) => o.id === id) && isPart(objects.find((o) => o.id === id)!) ? "part" : "model"));
  const copies = objects
    .filter((o) => all.has(o.id))
    .map((o) => {
      const c = clone(o);
      c.id = idMap.get(o.id)!;
      c.parentId = o.parentId && idMap.has(o.parentId) ? idMap.get(o.parentId)! : o.parentId;
      c.children = o.children.map((ch) => idMap.get(ch) ?? ch);
      if (isPart(c)) c.position = { x: c.position.x + offset.x, y: c.position.y + offset.y, z: c.position.z + offset.z };
      return c;
    });
  return { copies, ids: ids.map((id) => idMap.get(id)!) };
}

export function duplicateObjects(world: StudioProjectState, ids: string[], offset: Vec3 = { x: 0, y: 0, z: 0 }): { world: StudioProjectState; ids: string[] } {
  const { copies, ids: newIds } = cloneObjects(world.objects, ids, offset);
  if (copies.length === 0) return { world, ids: [] };
  return { world: { ...world, objects: [...world.objects, ...copies] }, ids: newIds };
}

/** Copy the selected objects as plain JSON (the clipboard). */
export function serializeObjects(world: StudioProjectState, ids: string[]): string {
  const all = new Set<string>();
  for (const id of ids) for (const d of descendantsOf(world, id)) all.add(d);
  return JSON.stringify({ format: "weildbuild-clipboard", version: 1, roots: ids, objects: world.objects.filter((o) => all.has(o.id)) });
}

export function pasteObjects(world: StudioProjectState, text: string, offset: Vec3 = { x: 0, y: 0, z: 0 }): { world: StudioProjectState; ids: string[] } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const p = parsed as { format?: string; roots?: unknown; objects?: unknown };
  if (p.format !== "weildbuild-clipboard" || !Array.isArray(p.objects) || !Array.isArray(p.roots)) return null;
  // Rebuild the clipboard's objects through the normalizer so nothing unsafe can be pasted.
  const temp = normalizeWorld({ objects: p.objects }).objects;
  const known = new Set(temp.map((o) => o.id));
  const roots = p.roots.filter((r): r is string => typeof r === "string" && known.has(r));
  if (roots.length === 0) return null;
  const { copies, ids } = cloneObjects(temp, roots, offset);
  // Pasted top-level objects become roots in the new world.
  const objects = copies.map((o) => (roots.includes(o.id) || !copies.some((c) => c.id === o.parentId) ? { ...o, parentId: null } : o));
  return { world: { ...world, objects: [...world.objects, ...objects] }, ids };
}

// ---- groups -----------------------------------------------------------------------------------------

export function groupObjects(world: StudioProjectState, ids: string[], name = "Model"): { world: StudioProjectState; id: string } | null {
  const roots = ids.filter((id) => world.objects.some((o) => o.id === id));
  if (roots.length === 0) return null;
  const parentId = world.objects.find((o) => o.id === roots[0])?.parentId ?? null;
  const id = newId("model");
  const model: StudioObject = { id, name, children: [...roots], parentId };
  const objects = world.objects.map((o) => (roots.includes(o.id) ? { ...o, parentId: id } : o));
  return { world: { ...world, objects: [...objects, model] }, id };
}

export function ungroupObjects(world: StudioProjectState, ids: string[]): StudioProjectState {
  const models = world.objects.filter((o) => ids.includes(o.id) && !isPart(o));
  if (models.length === 0) return world;
  const gone = new Set(models.map((m) => m.id));
  const objects = world.objects.filter((o) => !gone.has(o.id)).map((o) => (o.parentId && gone.has(o.parentId) ? { ...o, parentId: models.find((m) => m.id === o.parentId)!.parentId } : o));
  return repairWorld({ ...world, objects });
}

export function parentObjects(world: StudioProjectState, childIds: string[], parentId: string | null): StudioProjectState {
  const target = parentId ? world.objects.find((o) => o.id === parentId) : undefined;
  if (parentId && (!target || isPart(target))) return world;
  if (parentId && childIds.some((c) => descendantsOf(world, c).includes(parentId))) return world;
  const objects = world.objects.map((o) => (childIds.includes(o.id) ? { ...o, parentId } : o));
  return repairWorld({ ...world, objects });
}

// ---- joints, effects, movers ----------------------------------------------------------------------

export function addJoint(world: StudioProjectState, a: string, b: string, type: JointType): StudioProjectState {
  if (a === b || !world.objects.some((o) => o.id === a) || !world.objects.some((o) => o.id === b)) return world;
  const joint: Joint = { id: newId("joint"), type, partAId: a, partBId: b, enabled: true, motorSpeed: 5, motorMaxTorque: 10, length: 5 };
  return { ...world, joints: [...world.joints, joint] };
}

export function updateJoint(world: StudioProjectState, id: string, patch: Partial<Joint>): StudioProjectState {
  const joints = world.joints.map((j) => (j.id === id ? { ...j, ...patch } : j));
  return { ...world, joints };
}

export function removeJoints(world: StudioProjectState, ids: string[]): StudioProjectState {
  const joints = world.joints.filter((j) => !ids.includes(j.id));
  return joints.length === world.joints.length ? world : { ...world, joints };
}

/** Every joint attached to any of the given parts. */
export function jointsOf(world: StudioProjectState, ids: string[]): Joint[] {
  const set = new Set(ids);
  return world.joints.filter((j) => set.has(j.partAId) || set.has(j.partBId));
}

export function addEffect(world: StudioProjectState, partId: string, effect: Partial<PartEffect> = {}): StudioProjectState {
  const fx: PartEffect = { id: newId("fx"), type: effect.type ?? "Fire", color: effect.color ?? "#ff7b00", size: effect.size ?? 1, enabled: effect.enabled ?? true };
  return updateObject<StudioPart>(world, partId, { effects: [...(world.objects.find((o) => o.id === partId) as StudioPart | undefined)?.effects ?? [], fx] });
}

export function updateEffect(world: StudioProjectState, partId: string, effectId: string, patch: Partial<PartEffect>): StudioProjectState {
  const part = world.objects.find((o) => o.id === partId);
  if (!part || !isPart(part)) return world;
  const effects = (part.effects ?? []).map((e) => (e.id === effectId ? { ...e, ...patch } : e));
  return updateObject<StudioPart>(world, partId, { effects });
}

export function removeEffect(world: StudioProjectState, partId: string, effectId: string): StudioProjectState {
  const part = world.objects.find((o) => o.id === partId);
  if (!part || !isPart(part)) return world;
  return updateObject<StudioPart>(world, partId, { effects: (part.effects ?? []).filter((e) => e.id !== effectId) });
}

export function addMover(world: StudioProjectState, partId: string, mover: { type: StudioPart["bodyMovers"][number]["type"]; velocity?: Vec3; force?: Vec3 }): StudioProjectState {
  const part = world.objects.find((o) => o.id === partId);
  if (!part || !isPart(part)) return world;
  const m = { id: newId("mover"), type: mover.type, enabled: true, ...(mover.velocity ? { velocity: mover.velocity } : {}), ...(mover.force ? { force: mover.force } : {}) };
  return updateObject<StudioPart>(world, partId, { bodyMovers: [...part.bodyMovers, m] });
}

export function removeMover(world: StudioProjectState, partId: string, moverId: string): StudioProjectState {
  const part = world.objects.find((o) => o.id === partId);
  if (!part || !isPart(part)) return world;
  return updateObject<StudioPart>(world, partId, { bodyMovers: part.bodyMovers.filter((m) => m.id !== moverId) });
}

// ---- settings ---------------------------------------------------------------------------------------

export function updateSettings(world: StudioProjectState, patch: Partial<StudioProjectState["worldSettings"]>): StudioProjectState {
  return { ...world, worldSettings: { ...world.worldSettings, ...patch } };
}

export function updatePhysics(world: StudioProjectState, patch: Partial<StudioProjectState["physicsSettings"]>): StudioProjectState {
  return { ...world, physicsSettings: { ...DEFAULT_PHYSICS, ...world.physicsSettings, ...patch } };
}

export function setScript(world: StudioProjectState, partId: string | null, script: { id?: string; name: string; code: string; enabled?: boolean }): StudioProjectState {
  if (partId === null) {
    const scripts = [...(world.gameWeluScripts ?? [])];
    const i = scripts.findIndex((s) => s.id === script.id);
    const entry = { id: script.id ?? newId("script"), name: script.name, code: script.code, enabled: script.enabled ?? true };
    if (i >= 0) scripts[i] = entry;
    else scripts.push(entry);
    return { ...world, gameWeluScripts: scripts };
  }
  const part = world.objects.find((o) => o.id === partId);
  if (!part || !isPart(part)) return world;
  const scripts = [...(part.weluScripts ?? [])];
  const i = scripts.findIndex((s) => s.id === script.id);
  const entry = { id: script.id ?? newId("script"), name: script.name, code: script.code, enabled: script.enabled ?? true };
  if (i >= 0) scripts[i] = entry;
  else scripts.push(entry);
  return updateObject<StudioPart>(world, partId, { weluScripts: scripts });
}

export function removeScript(world: StudioProjectState, partId: string | null, scriptId: string): StudioProjectState {
  if (partId === null) return { ...world, gameWeluScripts: (world.gameWeluScripts ?? []).filter((s) => s.id !== scriptId) };
  const part = world.objects.find((o) => o.id === partId);
  if (!part || !isPart(part)) return world;
  return updateObject<StudioPart>(world, partId, { weluScripts: (part.weluScripts ?? []).filter((s) => s.id !== scriptId) });
}

// ---- terrain, water, trees --------------------------------------------------------------------------

export function paintTerrain(world: StudioProjectState, x: number, z: number, brush: BrushSettings): StudioProjectState {
  if (!world.terrainHeightmap) return world;
  const runtime = runtimeHeightmap(world.terrainHeightmap);
  const painted = applyBrush(runtime, x, z, brush);
  // A brush that changed nothing (zero size or strength) is not an edit: same world back, no undo entry.
  return painted === runtime ? world : { ...world, terrainHeightmap: serializeHeightmap(painted) };
}

/** Replace the terrain with a freshly generated one. */
export function generateTerrain(world: StudioProjectState, config: Partial<TerrainGeneratorConfig> = {}): StudioProjectState {
  const current = world.terrainConfig;
  return setTerrain({ ...world, terrainConfig: { ...current, ...config } }, generateHeightmap({ ...current, ...config }));
}

/**
 * Replace the terrain. A baseplate (a part named "Baseplate") is lowered so its top sits just under the
 * lowest terrain point: otherwise every valley would be hidden inside it.
 */
export function setTerrain(world: StudioProjectState, heightmap: TerrainHeightmap): StudioProjectState {
  let min = Infinity;
  for (const h of heightmap.heights) if (h < min) min = h;
  const objects = Number.isFinite(min)
    ? world.objects.map((o) => {
        if (!isPart(o) || o.name !== "Baseplate") return o;
        return { ...o, position: { ...o.position, y: min - 1 - o.size.y / 2 } };
      })
    : world.objects;
  return { ...world, objects, terrainHeightmap: serializeHeightmap(heightmap) };
}

/** Saved heights (plain arrays) -> the generator's working form (typed arrays, Map). */
export function runtimeHeightmap(hm: SerializedHeightmap): TerrainHeightmap {
  return {
    width: hm.width,
    length: hm.length,
    cellSize: hm.cellSize,
    seed: hm.seed,
    heights: Float32Array.from(hm.heights),
    ...(hm.paintColors?.length ? { paintColors: new Map(hm.paintColors) } : {}),
  };
}

export function serializeHeightmap(hm: TerrainHeightmap): SerializedHeightmap {
  const paintColors = hm.paintColors ? [...hm.paintColors.entries()] : undefined;
  return { width: hm.width, length: hm.length, cellSize: hm.cellSize, seed: hm.seed, heights: Array.from(hm.heights), ...(paintColors && paintColors.length ? { paintColors } : {}) };
}

export function addWater(world: StudioProjectState, position: Vec3): StudioProjectState {
  return { ...world, waterBodies: [...world.waterBodies, createWaterBody({ position })] };
}

export function updateWater(world: StudioProjectState, id: string, patch: Partial<StudioProjectState["waterBodies"][number]>): StudioProjectState {
  return { ...world, waterBodies: world.waterBodies.map((w) => (w.id === id ? { ...w, ...patch } : w)) };
}

export function removeWater(world: StudioProjectState, id: string): StudioProjectState {
  return { ...world, waterBodies: world.waterBodies.filter((w) => w.id !== id) };
}

export function addTree(world: StudioProjectState, position: Vec3, variant: TreeVariant = "oak"): StudioProjectState {
  return { ...world, treeInstances: [...world.treeInstances, createTree({ position, variant })] };
}

export function removeTree(world: StudioProjectState, id: string): StudioProjectState {
  return { ...world, treeInstances: world.treeInstances.filter((t) => t.id !== id) };
}

// ---- helpers ----------------------------------------------------------------------------------------

function insertObject(objects: StudioObject[], obj: StudioObject): StudioObject[] {
  const out = [...objects, obj];
  if (obj.parentId && out.some((o) => o.id === obj.parentId)) {
    const parent = out.find((o) => o.id === obj.parentId)!;
    parent.children = [...parent.children, obj.id];
  } else {
    obj.parentId = null;
  }
  return out;
}

/** Keep a patched part valid (sizes positive, colours sane) without re-running the whole normalizer. */
function normalizeShallow<T extends StudioObject>(o: T): T {
  if (!isPart(o)) return o;
  return normalizePart(o, o.id) as T;
}

function repairWorld(world: StudioProjectState): StudioProjectState {
  return { ...world, objects: repairTree(world.objects) };
}
