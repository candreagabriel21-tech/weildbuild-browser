// WeildBuild client, feature: studio store.
// The studio's single source of truth: the world being edited, the selection, the tool, the undo history,
// the console and the code-editor target. Every change goes through `commit()`, which is the ONLY place
// the undo history is written, so undo/redo can never get out of step with what is on screen.
// The actual edits are pure functions in engine/world/edit.ts; this file only sequences them.

import { create } from "zustand";
import { api } from "@/platform/api";
import { reportError } from "@/platform/errors";
import { local } from "@/platform/storage";
import type { GameDetail } from "@/features/lobby/gamesStore";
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
  removeTree,
  removeWater,
  rotateObjects,
  serializeObjects,
  setPartTransform,
  setScript,
  setTerrain,
  snap,
  ungroupObjects,
  updateEffect,
  updateJoint,
  updateObject,
  updatePhysics,
  updateSettings,
  updateWater,
  type AddPartOptions,
  type Tool,
} from "@/engine/world/edit";
import { createEmptyWorld, newId } from "@/engine/world/normalize";
import { buildPublishBody, parseDraft, serializeDraft, worldFromGame } from "@/engine/world/codec";
import { exportWbworld, importWbworld, downloadBlob } from "@/engine/world/wbworld";
import { AUTOSAVE_DRAFT_ID, deleteDraft, listDrafts, loadDraft, saveDraft, type DraftRecord } from "@/engine/world/drafts";
import { isPart, type JointType, type MaterialType, type PartEffect, type PartType, type StudioPart, type StudioProjectState } from "@/engine/world/types";
import type { BrushSettings } from "@/engine/terrain/brushes";
import type { TerrainGeneratorConfig } from "@/engine/terrain/generator";
import type { TreeVariant } from "@/engine/terrain/trees";

export type ConsoleKind = "info" | "warn" | "error" | "success" | "lua";
export interface ConsoleLine {
  id: string;
  kind: ConsoleKind;
  text: string;
  time: number;
}

export interface RibbonTab {
  id: "file" | "home" | "model" | "terrain" | "settings";
  label: string;
}

export interface PlacingOptions {
  type: PartType;
  material: MaterialType;
  color: string;
}

export interface CodeTarget {
  /** null = the game-wide script list. */
  partId: string | null;
  scriptId: string | null;
}

const HISTORY_LIMIT = 100;
const CONSOLE_LIMIT = 300;

export interface StudioState {
  world: StudioProjectState;
  name: string;
  description: string;
  /** The published game being edited, when there is one. */
  gameId: string | null;
  thumbnail: string | null;
  dirty: boolean;
  saving: "idle" | "saving" | "saved" | "error";
  past: StudioProjectState[];
  future: StudioProjectState[];
  selected: string[];
  hovered: string | null;
  tool: Tool;
  snapGrid: number;
  clipboard: string;
  placing: PlacingOptions | null;
  brush: BrushSettings;
  tab: RibbonTab["id"];
  panels: { explorer: boolean; properties: boolean; output: boolean; code: boolean };
  console: ConsoleLine[];
  codeTarget: CodeTarget | null;
  drafts: DraftRecord[];
  dialog: "none" | "publish" | "drafts" | "load" | "world" | "shortcuts";

  // ---- lifecycle ----
  newWorld(): void;
  loadPublished(id: string): Promise<boolean>;
  loadWorld(world: StudioProjectState, meta: { name: string; description: string; gameId: string | null; thumbnail?: string | null }): void;
  restoreAutosave(): Promise<void>;
  autosave(): Promise<void>;
  saveDraft(name?: string): Promise<DraftRecord | null>;
  refreshDrafts(): Promise<void>;
  openDraft(id: string): Promise<boolean>;
  deleteDraft(id: string): Promise<void>;
  publish(): Promise<GameDetail | null>;
  exportFile(): Promise<void>;
  importFile(file: File): Promise<boolean>;
  setMeta(patch: { name?: string; description?: string }): void;
  setThumbnail(dataUrl: string | null): void;
  setDialog(dialog: StudioState["dialog"]): void;

  // ---- editing ----
  commit(next: StudioProjectState): void;
  undo(): void;
  redo(): void;
  select(ids: string[]): void;
  hover(id: string | null): void;
  setTool(tool: Tool): void;
  setSnap(grid: number): void;
  setPlacing(options: PlacingOptions | null): void;
  setBrush(brush: BrushSettings): void;
  setTab(tab: RibbonTab["id"]): void;
  togglePanel(panel: keyof StudioState["panels"]): void;

  addPartAt(position: { x: number; y: number; z: number }, parentId?: string | null): string | null;
  deleteSelection(): void;
  duplicateSelection(): void;
  copySelection(): boolean;
  cutSelection(): void;
  paste(): void;
  groupSelection(): void;
  ungroupSelection(): void;
  setAnchor(anchored: boolean): void;
  setMaterial(material: MaterialType): void;
  setColor(color: string): void;
  transformPart(id: string, transform: Parameters<typeof setPartTransform>[2]): void;
  rotateSelection(degrees: number, axis?: "x" | "y" | "z"): void;
  nudge(dx: number, dy: number, dz: number): void;
  updatePart(id: string, patch: Partial<StudioPart>): void;
  jointSelection(type: JointType): void;
  removeJointsOfSelection(): void;
  addEffectToSelection(effect?: Partial<PartEffect>): void;
  updateEffectOf(partId: string, effectId: string, patch: Partial<PartEffect>): void;
  removeEffectOf(partId: string, effectId: string): void;
  addMoverTo(partId: string, mover: Parameters<typeof addMover>[2]): void;
  removeMoverOf(partId: string, moverId: string): void;
  updateJointOf(id: string, patch: Parameters<typeof updateJoint>[2]): void;
  setParent(childIds: string[], parentId: string | null): void;
  paintAt(x: number, z: number): void;
  generate(config: Partial<TerrainGeneratorConfig>): void;
  replaceTerrain(heightmap: Parameters<typeof setTerrain>[1]): void;
  removeTerrain(): void;
  insertWater(position: { x: number; y: number; z: number }): void;
  updateWaterBody(id: string, patch: Parameters<typeof updateWater>[2]): void;
  deleteWater(id: string): void;
  insertTree(position: { x: number; y: number; z: number }, variant?: TreeVariant): void;
  deleteTree(id: string): void;
  updateWorldSettings(patch: Parameters<typeof updateSettings>[1]): void;
  updateWorldPhysics(patch: Parameters<typeof updatePhysics>[1]): void;
  saveScript(target: CodeTarget, name: string, code: string, enabled: boolean): string;
  deleteScript(target: CodeTarget): void;
  openCode(target: CodeTarget | null): void;

  log(kind: ConsoleKind, text: string): void;
  clearConsole(): void;
}

function initialWorld(): StudioProjectState {
  const w = createEmptyWorld();
  return w;
}

export const useStudio = create<StudioState>((set, get) => ({
  world: initialWorld(),
  name: "Untitled Game",
  description: "",
  gameId: null,
  thumbnail: null,
  dirty: false,
  saving: "idle",
  past: [],
  future: [],
  selected: [],
  hovered: null,
  tool: "select",
  snapGrid: 1,
  clipboard: "",
  placing: null,
  brush: { type: "raise", size: 6, strength: 0.4 },
  tab: "home",
  panels: { explorer: true, properties: true, output: true, code: false },
  console: [],
  codeTarget: null,
  drafts: [],
  dialog: "none",

  // ---- lifecycle ----

  newWorld: () => {
    const w = initialWorld();
    set({ world: w, name: "Untitled Game", description: "", gameId: null, thumbnail: null, dirty: false, past: [], future: [], selected: [], placing: null, codeTarget: null });
    get().log("info", "New world created.");
    void get().autosave();
  },

  loadPublished: async (id) => {
    try {
      const game = await api.request<GameDetail>(`/games?id=${encodeURIComponent(id)}`);
      const world = worldFromGame(game as unknown as Record<string, unknown>);
      get().loadWorld(world, { name: game.name, description: game.description, gameId: id, thumbnail: game.thumbnail ?? null });
      return true;
    } catch (e) {
      reportError("studio.load", e, "Could not load this game for editing");
      return false;
    }
  },

  loadWorld: (world, meta) =>
    set({
      world,
      name: meta.name,
      description: meta.description,
      gameId: meta.gameId,
      thumbnail: meta.thumbnail ?? null,
      dirty: false,
      past: [],
      future: [],
      selected: [],
      placing: null,
      codeTarget: null,
      saving: "idle",
    }),

  restoreAutosave: async () => {
    try {
      const draft = await loadDraft(AUTOSAVE_DRAFT_ID);
      if (!draft) return;
      const parsed = parseDraft(draft.text);
      if (!parsed) return;
      get().loadWorld(parsed.world, { name: parsed.name, description: parsed.description, gameId: null });
      set({ dirty: true });
      get().log("info", "Restored your unsaved work from the last session.");
    } catch (e) {
      reportError("studio.autosave.load", e, "Could not restore your last session");
    }
  },

  autosave: async () => {
    const { world, name, description } = get();
    try {
      await saveDraft(AUTOSAVE_DRAFT_ID, name, description, serializeDraft(world, { name, description }));
      set({ saving: "saved" });
    } catch (e) {
      set({ saving: "error" });
      reportError("studio.autosave.save", e, "Could not autosave (your work is still in this tab)");
    }
  },

  saveDraft: async (name) => {
    const { world, description } = get();
    const title = name ?? get().name;
    const id = newId("draft");
    try {
      const record = await saveDraft(id, title, description, serializeDraft(world, { name: title, description }));
      set({ name: title, drafts: [record, ...get().drafts.filter((d) => d.id !== id)] });
      get().log("success", `Draft "${record.name}" saved.`);
      return record;
    } catch (e) {
      reportError("studio.draft.save", e, "Could not save the draft");
      return null;
    }
  },

  refreshDrafts: async () => {
    try {
      set({ drafts: await listDrafts() });
    } catch (e) {
      reportError("studio.drafts.list", e, "Could not list drafts");
    }
  },

  openDraft: async (id) => {
    try {
      const draft = await loadDraft(id);
      if (!draft) {
        get().log("error", "That draft no longer exists.");
        return false;
      }
      const parsed = parseDraft(draft.text);
      if (!parsed) {
        get().log("error", "That draft could not be read.");
        return false;
      }
      get().loadWorld(parsed.world, { name: parsed.name, description: parsed.description, gameId: null });
      set({ dialog: "none" });
      get().log("success", `Opened draft "${draft.name}".`);
      return true;
    } catch (e) {
      reportError("studio.draft.open", e, "Could not open the draft");
      return false;
    }
  },

  deleteDraft: async (id) => {
    try {
      await deleteDraft(id);
      set({ drafts: get().drafts.filter((d) => d.id !== id) });
    } catch (e) {
      reportError("studio.draft.delete", e, "Could not delete the draft");
    }
  },

  publish: async () => {
    const { world, name, description, gameId, thumbnail } = get();
    set({ saving: "saving" });
    try {
      const body = buildPublishBody(world, name, description, thumbnail);
      const game = gameId
        ? await api.request<GameDetail>(`/games/${encodeURIComponent(gameId)}`, { method: "PUT", body })
        : await api.request<GameDetail>("/games", { method: "POST", body });
      set({ gameId: game.id, name: game.name, description: game.description, dirty: false, saving: "idle", dialog: "none" });
      get().log("success", `"${game.name}" published. ${gameId ? "Updated." : "It is now in the lobby."}`);
      local.saveEditor({ lastPublished: game.id });
      return game;
    } catch (e) {
      set({ saving: "error" });
      reportError("studio.publish", e, "Could not publish");
      return null;
    }
  },

  exportFile: async () => {
    const { world, name, description } = get();
    try {
      const bytes = await exportWbworld(world, name, description, [0, 0, 0], "1.0.0-alpha");
      downloadBlob(bytes, `${name.replace(/[^\w\- ]+/g, "").trim() || "world"}.wbworld`);
      get().log("success", "World exported as a .wbworld file.");
    } catch (e) {
      reportError("studio.export", e, "Could not export the world");
    }
  },

  importFile: async (file) => {
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      let name = file.name.replace(/\.[^.]+$/, "");
      let description = "";
      let world: StudioProjectState;
      if (file.name.endsWith(".wbworld")) {
        const payload = await importWbworld(buf);
        world = payload.studioState;
        name = payload.name;
        description = payload.description;
      } else {
        const parsed = parseDraft(new TextDecoder().decode(buf));
        if (!parsed) throw new Error("This file is not a WeildBuild world.");
        world = parsed.world;
        name = parsed.name;
        description = parsed.description;
      }
      get().loadWorld(world, { name, description, gameId: null });
      set({ dirty: true });
      get().log("success", `Imported "${name}".`);
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not import this file.";
      get().log("error", message);
      reportError("studio.import", e, message);
      return false;
    }
  },

  setMeta: (patch) => set({ name: patch.name ?? get().name, description: patch.description ?? get().description, dirty: patch.name !== undefined || patch.description !== undefined ? true : get().dirty }),
  setThumbnail: (dataUrl) => set({ thumbnail: dataUrl }),
  setDialog: (dialog) => set({ dialog }),

  // ---- editing ----

  commit: (next) => {
    const { world } = get();
    if (next === world) return;
    const stillThere = new Set(next.objects.map((o) => o.id));
    set((s) => ({
      world: next,
      dirty: true,
      past: [...s.past.slice(-(HISTORY_LIMIT - 1)), world],
      future: [],
      selected: s.selected.filter((id) => stillThere.has(id)),
      codeTarget: s.codeTarget && s.codeTarget.partId && !stillThere.has(s.codeTarget.partId) ? null : s.codeTarget,
    }));
  },

  undo: () => {
    const { past, future, world } = get();
    const previous = past[past.length - 1];
    if (!previous) return;
    const stillThere = new Set(previous.objects.map((o) => o.id));
    set({ world: previous, past: past.slice(0, -1), future: [world, ...future], dirty: true, selected: get().selected.filter((id) => stillThere.has(id)) });
    get().log("info", "Undone.");
  },

  redo: () => {
    const { past, future, world } = get();
    const next = future[0];
    if (!next) return;
    const stillThere = new Set(next.objects.map((o) => o.id));
    set({ world: next, future: future.slice(1), past: [...past, world], dirty: true, selected: get().selected.filter((id) => stillThere.has(id)) });
    get().log("info", "Redone.");
  },

  select: (ids) => set({ selected: [...new Set(ids)] }),
  hover: (id) => set({ hovered: id }),
  setTool: (tool) => set({ tool, placing: null }),
  setSnap: (grid) => set({ snapGrid: Math.max(0, grid) }),
  setPlacing: (options) => set({ placing: options, tool: options ? "select" : get().tool }),
  setBrush: (brush) => set({ brush }),
  setTab: (tab) => set({ tab }),
  togglePanel: (panel) => set((s) => ({ panels: { ...s.panels, [panel]: !s.panels[panel] } })),

  addPartAt: (position, parentId = null) => {
    const placing = get().placing;
    const grid = get().snapGrid;
    const snapped = { x: snap(position.x, grid), y: snap(position.y, grid), z: snap(position.z, grid) };
    const options: AddPartOptions = placing
      ? { type: placing.type, material: placing.material, color: placing.color, position: { x: snapped.x, y: snapped.y + 0.5, z: snapped.z }, parentId }
      : { position: { x: snapped.x, y: snapped.y + 0.5, z: snapped.z }, parentId };
    const { world, id } = addPart(get().world, options);
    get().commit(world);
    set({ selected: [id] });
    get().log("info", `Added ${options.type ?? "part"} "${id}".`);
    return id;
  },

  deleteSelection: () => {
    const { selected } = get();
    if (selected.length === 0) return;
    get().commit(deleteObjects(get().world, selected));
    set({ selected: [] });
  },

  duplicateSelection: () => {
    const { selected, snapGrid } = get();
    if (selected.length === 0) return;
    const d = duplicateObjects(get().world, selected, { x: snapGrid || 2, y: 0, z: snapGrid || 2 });
    if (d.ids.length === 0) return;
    get().commit(d.world);
    set({ selected: d.ids });
  },

  copySelection: () => {
    const { selected } = get();
    if (selected.length === 0) return false;
    const text = serializeObjects(get().world, selected);
    set({ clipboard: text });
    try {
      void navigator.clipboard?.writeText(text);
    } catch {
      // The in-app clipboard still works when the system clipboard is blocked.
    }
    get().log("info", `Copied ${selected.length} object${selected.length === 1 ? "" : "s"}.`);
    return true;
  },

  cutSelection: () => {
    if (!get().copySelection()) return;
    get().deleteSelection();
  },

  paste: () => {
    const { clipboard, snapGrid } = get();
    const result = pasteObjects(get().world, clipboard, { x: snapGrid || 2, y: 0, z: snapGrid || 2 });
    if (!result) {
      get().log("warn", "Nothing to paste.");
      return;
    }
    get().commit(result.world);
    set({ selected: result.ids });
  },

  groupSelection: () => {
    const { selected } = get();
    const g = groupObjects(get().world, selected);
    if (!g) return;
    get().commit(g.world);
    set({ selected: [g.id] });
  },

  ungroupSelection: () => {
    const { selected } = get();
    const inside = selected.flatMap((id) => (get().world.objects.find((o) => o.id === id) && !isPart(get().world.objects.find((o) => o.id === id)) ? (get().world.objects.find((o) => o.id === id) as { children: string[] }).children : []));
    get().commit(ungroupObjects(get().world, selected));
    set({ selected: inside });
  },

  setAnchor: (anchored) => {
    get().commit(updatePartIds(get().world, get().selected, { anchored }));
  },

  setMaterial: (material) => get().commit(updatePartIds(get().world, get().selected, { material })),
  setColor: (color) => get().commit(updatePartIds(get().world, get().selected, { color })),

  transformPart: (id, transform) => get().commit(setPartTransform(get().world, id, transform, get().snapGrid)),
  rotateSelection: (degrees, axis = "y") => get().commit(rotateObjects(get().world, get().selected, degrees, axis)),

  nudge: (dx, dy, dz) => {
    const { selected, snapGrid } = get();
    if (selected.length === 0) return;
    get().commit(moveObjects(get().world, selected, { x: dx * (snapGrid || 1), y: dy * (snapGrid || 1), z: dz * (snapGrid || 1) }));
  },

  updatePart: (id, patch) => get().commit(updateObject(get().world, id, patch)),

  jointSelection: (type) => {
    const leaves = leafIds(get().world, get().selected);
    if (leaves.length < 2) {
      get().log("warn", "Select two parts to join them.");
      return;
    }
    get().commit(addJoint(get().world, leaves[0], leaves[1], type));
    get().log("success", `Joined "${leaves[0]}" and "${leaves[1]}" with a ${type}.`);
  },

  removeJointsOfSelection: () => {
    const joints = jointsOf(get().world, leafIds(get().world, get().selected));
    if (joints.length === 0) {
      get().log("warn", "The selection has no joints.");
      return;
    }
    get().commit(removeJoints(get().world, joints.map((j) => j.id)));
  },

  addEffectToSelection: (effect) => {
    let world = get().world;
    for (const id of leafIds(world, get().selected)) world = addEffect(world, id, effect);
    get().commit(world);
  },

  updateEffectOf: (partId, effectId, patch) => get().commit(updateEffect(get().world, partId, effectId, patch)),
  removeEffectOf: (partId, effectId) => get().commit(removeEffect(get().world, partId, effectId)),
  addMoverTo: (partId, mover) => get().commit(addMover(get().world, partId, mover)),
  removeMoverOf: (partId, moverId) => get().commit(removeMover(get().world, partId, moverId)),
  updateJointOf: (id, patch) => get().commit(updateJoint(get().world, id, patch)),
  setParent: (childIds, parentId) => get().commit(parentObjects(get().world, childIds, parentId)),

  paintAt: (x, z) => get().commit(paintTerrain(get().world, x, z, get().brush)),
  generate: (config) => get().commit(generateTerrain(get().world, config)),
  replaceTerrain: (heightmap) => get().commit(setTerrain(get().world, heightmap)),
  removeTerrain: () => get().commit({ ...get().world, terrainHeightmap: null }),
  insertWater: (position) => get().commit(addWater(get().world, position)),
  updateWaterBody: (id, patch) => get().commit(updateWater(get().world, id, patch)),
  deleteWater: (id) => get().commit(removeWater(get().world, id)),
  insertTree: (position, variant) => get().commit(addTree(get().world, position, variant ?? "oak")),
  deleteTree: (id) => get().commit(removeTree(get().world, id)),
  updateWorldSettings: (patch) => get().commit(updateSettings(get().world, patch)),
  updateWorldPhysics: (patch) => get().commit(updatePhysics(get().world, patch)),

  saveScript: (target, name, code, enabled) => {
    const scriptId = target.scriptId ?? newId("script");
    get().commit(setScript(get().world, target.partId, { id: scriptId, name, code, enabled }));
    set({ codeTarget: { partId: target.partId, scriptId } });
    return scriptId;
  },

  deleteScript: (target) => {
    if (!target.scriptId) return;
    get().commit(removeScript(get().world, target.partId, target.scriptId));
    set({ codeTarget: target.partId === get().codeTarget?.partId ? null : get().codeTarget });
  },

  openCode: (target) => set({ codeTarget: target, panels: target ? { ...get().panels, code: true } : { ...get().panels, code: false } }),

  log: (kind, text) =>
    set((s) => ({ console: [...s.console.slice(-(CONSOLE_LIMIT - 1)), { id: newId("log"), kind, text, time: Date.now() }] })),
  clearConsole: () => set({ console: [] }),
}));

function updatePartIds(world: StudioProjectState, ids: string[], patch: Partial<StudioPart>): StudioProjectState {
  const leaves = leafIds(world, ids);
  let out = world;
  for (const id of leaves) out = updateObject<StudioPart>(out, id, patch);
  return out;
}
