"use client";
// WeildBuild client, studio: Ribbon.
// The editor's command bar: File, Home, Model, Terrain, Settings. Every button is one store action, so each
// command is undo-able (or opens a dialog) and never fails silently.

import { useState } from "react";
import { Button } from "@/features/shared/ui";
import { MATERIALS, type MaterialType, type PartType } from "@/engine/world/types";
import { materialLabel } from "@/engine/world/materials";
import { BRUSH_LABELS, type BrushType } from "@/engine/terrain/brushes";
import { useShell } from "@/features/shell/shellStore";
import { useStudio } from "./studioStore";

export const RIBBON_TABS = [
  { id: "file", label: "File" },
  { id: "home", label: "Home" },
  { id: "model", label: "Model" },
  { id: "terrain", label: "Terrain" },
  { id: "settings", label: "Settings" },
] as const;

export function StudioRibbon() {
  const tab = useStudio((s) => s.tab);
  const setTab = useStudio((s) => s.setTab);
  return (
    <div className="wb-ribbon">
      <div className="flex">
        {RIBBON_TABS.map((t) => (
          <button key={t.id} className={`wb-ribbon-tab ${tab === t.id ? "wb-active" : ""}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="wb-ribbon-group ml-2 flex-1 flex-wrap">
        {tab === "file" && <FileTab />}
        {tab === "home" && <HomeTab />}
        {tab === "model" && <ModelTab />}
        {tab === "terrain" && <TerrainTab />}
        {tab === "settings" && <SettingsTab />}
      </div>
    </div>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-[2px]">{children}</div>
      <div className="wb-ribbon-label">{label}</div>
    </div>
  );
}

function FileTab() {
  const s = useStudio();
  return (
    <>
      <Group label="World">
        <Button variant="gray" className="wb-btn-sm" onClick={() => { if (!s.dirty || confirm("Start a new world? Unsaved changes in this tab will be lost (the autosave is replaced).")) s.newWorld(); }}>New</Button>
        <Button variant="gray" className="wb-btn-sm" onClick={() => void s.saveDraft()}>Save Draft</Button>
        <Button variant="gray" className="wb-btn-sm" onClick={() => { void s.refreshDrafts(); s.setDialog("drafts"); }}>My Drafts</Button>
      </Group>
      <Group label="Published">
        <Button variant="green" className="wb-btn-sm" onClick={() => s.setDialog("publish")} disabled={s.saving === "saving"}>{s.gameId ? "Update" : "Publish"}</Button>
        <Button variant="gray" className="wb-btn-sm" onClick={() => s.setDialog("load")}>Load Published…</Button>
        <Button variant="gray" className="wb-btn-sm" onClick={() => void s.exportFile()}>Export</Button>
        <Button variant="gray" className="wb-btn-sm" onClick={() => void (async () => { const f = await pickFile(".json,.wbworld"); if (f) await s.importFile(f); })()}>Import</Button>
      </Group>
      <Group label="Navigate">
        <Button variant="ghost" className="wb-btn-sm" onClick={() => useShell.getState().open("lobby")}>Back to Lobby</Button>
      </Group>
    </>
  );
}

function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

function HomeTab() {
  const s = useStudio();
  const [type, setType] = useState<PartType>("Block");
  const [material, setMaterial] = useState<MaterialType>("Plastic");
  const [color, setColor] = useState("#a3a3a3");
  const placing = !!s.placing;
  return (
    <>
      <Group label="History">
        <Button variant="ghost" className="wb-btn-sm" onClick={s.undo} disabled={s.past.length === 0} title="Ctrl+Z">↶ Undo</Button>
        <Button variant="ghost" className="wb-btn-sm" onClick={s.redo} disabled={s.future.length === 0} title="Ctrl+Y">↷ Redo</Button>
      </Group>
      <Group label="Tools">
        {(["select", "move", "rotate", "scale"] as const).map((t) => (
          <button key={t} className={`wb-tool-btn ${s.tool === t && !placing ? "wb-active" : ""}`} onClick={() => s.setTool(t)} title={`${t[0].toUpperCase()}${t.slice(1)} (1-4)`}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </Group>
      <Group label="Insert part">
        <select className="wb-input wb-btn-sm" value={type} onChange={(e) => setType(e.target.value as PartType)}>
          {(["Block", "Sphere", "Wedge", "Cylinder", "Spawn", "Button", "Sign", "Panel", "Text"] as PartType[]).map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select className="wb-input wb-btn-sm" value={material} onChange={(e) => setMaterial(e.target.value as MaterialType)}>
          {MATERIALS.map((m) => <option key={m} value={m}>{materialLabel(m)}</option>)}
        </select>
        <input type="color" className="wb-input h-[22px] w-[30px] p-0" value={color} onChange={(e) => setColor(e.target.value)} title="Part colour" />
        <Button variant="blue" className="wb-btn-sm" onClick={() => s.setPlacing(placing ? null : { type, material, color })} title="Click a face or the ground to place. Esc cancels.">
          {placing ? "Placing… (Esc)" : "Place"}
        </Button>
      </Group>
      <Group label="Clipboard">
        <Button variant="ghost" className="wb-btn-sm" onClick={() => s.copySelection()} disabled={s.selected.length === 0} title="Ctrl+C">Copy</Button>
        <Button variant="ghost" className="wb-btn-sm" onClick={() => s.cutSelection()} disabled={s.selected.length === 0} title="Ctrl+X">Cut</Button>
        <Button variant="ghost" className="wb-btn-sm" onClick={() => s.paste()} disabled={!s.clipboard} title="Ctrl+V">Paste</Button>
        <Button variant="ghost" className="wb-btn-sm" onClick={() => s.duplicateSelection()} disabled={s.selected.length === 0} title="Ctrl+D">Duplicate</Button>
        <Button variant="red" className="wb-btn-sm" onClick={() => s.deleteSelection()} disabled={s.selected.length === 0} title="Delete">Delete</Button>
      </Group>
      <Group label="Organise">
        <Button variant="ghost" className="wb-btn-sm" onClick={() => s.groupSelection()} disabled={s.selected.length < 2} title="Ctrl+G">Group</Button>
        <Button variant="ghost" className="wb-btn-sm" onClick={() => s.ungroupSelection()} disabled={s.selected.length === 0} title="Ctrl+Shift+G">Ungroup</Button>
        <Button variant="ghost" className="wb-btn-sm" onClick={() => s.setAnchor(!allAnchored(s.world.objects, s.selected))} disabled={s.selected.length === 0} title="Anchored parts stay where they are; others fall when the game runs">
          {allAnchored(s.world.objects, s.selected) ? "Unanchor" : "Anchor"}
        </Button>
      </Group>
    </>
  );
}

function allAnchored(objects: { id: string; anchored?: boolean }[], ids: string[]): boolean {
  const parts = objects.filter((o) => ids.includes(o.id) && typeof o.anchored === "boolean");
  return parts.length > 0 && parts.every((o) => o.anchored);
}

function ModelTab() {
  const s = useStudio();
  return (
    <>
      <Group label="Join selected parts">
        <Button variant="gray" className="wb-btn-sm" onClick={() => s.jointSelection("Weld")} disabled={s.selected.length < 2} title="Select two parts first">Weld</Button>
        <Button variant="gray" className="wb-btn-sm" onClick={() => s.jointSelection("Motor")} disabled={s.selected.length < 2}>Motor</Button>
        <Button variant="gray" className="wb-btn-sm" onClick={() => s.jointSelection("Rope")} disabled={s.selected.length < 2}>Rope</Button>
        <Button variant="gray" className="wb-btn-sm" onClick={() => s.jointSelection("Hinge")} disabled={s.selected.length < 2}>Hinge</Button>
      </Group>
      <Group label="Effects">
        <Button variant="gray" className="wb-btn-sm" onClick={() => s.addEffectToSelection({ type: "Fire" })} disabled={s.selected.length === 0}>🔥 Fire</Button>
        <Button variant="gray" className="wb-btn-sm" onClick={() => s.addEffectToSelection({ type: "Smoke" })} disabled={s.selected.length === 0}>💨 Smoke</Button>
        <Button variant="gray" className="wb-btn-sm" onClick={() => s.addEffectToSelection({ type: "Light" })} disabled={s.selected.length === 0}>💡 Light</Button>
      </Group>
      <Group label="Movers (dynamic parts)">
        <Button variant="gray" className="wb-btn-sm" onClick={() => { for (const id of s.selected) s.addMoverTo(id, { type: "BodyVelocity", velocity: { x: 0, y: 5, z: 0 } }); }} disabled={s.selected.length === 0}>Velocity</Button>
        <Button variant="gray" className="wb-btn-sm" onClick={() => { for (const id of s.selected) s.addMoverTo(id, { type: "BodyForce", force: { x: 0, y: 50, z: 0 } }); }} disabled={s.selected.length === 0}>Force</Button>
        <Button variant="gray" className="wb-btn-sm" onClick={() => { for (const id of s.selected) s.addMoverTo(id, { type: "BodyAngularVelocity" }); }} disabled={s.selected.length === 0}>Spin</Button>
      </Group>
      <Group label="Insert">
        <Button variant="green" className="wb-btn-sm" onClick={() => s.setPlacing({ type: "Spawn", material: "Plastic", color: "#28a745" })}>Spawn point</Button>
      </Group>
      <Group label="Scripts">
        <Button variant="gray" className="wb-btn-sm" onClick={() => s.openCode({ partId: s.selected.length === 1 ? s.selected[0] : null, scriptId: null })} title={s.selected.length === 1 ? "Add a script to the selected part" : "Add a game script"}>+ Script</Button>
        <Button variant="gray" className="wb-btn-sm" onClick={() => s.openCode({ partId: null, scriptId: null })}>Game scripts</Button>
      </Group>
    </>
  );
}

function TerrainTab() {
  const s = useStudio();
  const [preset, setPreset] = useState<"Nature" | "Mountain" | "Island" | "Field" | "Flat">("Nature");
  const [size, setSize] = useState(64);
  const [amplitude, setAmplitude] = useState(8);
  const [tree, setTree] = useState<"oak" | "birch" | "pine" | "cactus">("oak");
  return (
    <>
      <Group label="Generate">
        <select className="wb-input wb-btn-sm" value={preset} onChange={(e) => setPreset(e.target.value as typeof preset)}>
          {(["Nature", "Mountain", "Island", "Field", "Flat"] as const).map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <select className="wb-input wb-btn-sm" value={size} onChange={(e) => setSize(Number(e.target.value))} title="Grid size (cells per side)">
          {[32, 64, 128, 256].map((n) => <option key={n} value={n}>{n}×{n}</option>)}
        </select>
        <input type="number" className="wb-input wb-btn-sm w-[56px]" value={amplitude} step={1} onChange={(e) => setAmplitude(Number(e.target.value) || 0)} title="Height amplitude" />
        <Button variant="green" className="wb-btn-sm" onClick={() => s.generate({ preset, width: size, length: size, amplitude })}>Generate</Button>
        <Button variant="gray" className="wb-btn-sm" onClick={() => s.removeTerrain()} disabled={!s.world.terrainHeightmap}>Remove</Button>
      </Group>
      <Group label={`Brush: drag on the terrain (${s.tab === "terrain" ? "active" : "open the Terrain tab"})`}>
        <select className="wb-input wb-btn-sm" value={s.brush.type} onChange={(e) => s.setBrush({ ...s.brush, type: e.target.value as BrushType })}>
          {(Object.keys(BRUSH_LABELS) as BrushType[]).map((b) => <option key={b} value={b}>{BRUSH_LABELS[b]}</option>)}
        </select>
        <label className="flex items-center gap-1 text-[11px]">Size<input type="number" className="wb-input wb-btn-sm w-[52px]" value={s.brush.size} min={1} onChange={(e) => s.setBrush({ ...s.brush, size: Math.max(1, Number(e.target.value) || 1) })} /></label>
        <label className="flex items-center gap-1 text-[11px]">Strength<input type="number" className="wb-input wb-btn-sm w-[52px]" value={s.brush.strength} min={0.05} max={1} step={0.05} onChange={(e) => s.setBrush({ ...s.brush, strength: Math.min(1, Math.max(0.05, Number(e.target.value) || 0.4)) })} /></label>
      </Group>
      <Group label="Scenery">
        <Button variant="cyan" className="wb-btn-sm" onClick={() => s.insertWater({ x: 0, y: 0, z: 0 })}>+ Water</Button>
        <select className="wb-input wb-btn-sm" value={tree} onChange={(e) => setTree(e.target.value as typeof tree)}>
          <option value="oak">Oak</option>
          <option value="birch">Birch</option>
          <option value="pine">Pine</option>
          <option value="cactus">Cactus</option>
        </select>
        <Button variant="green" className="wb-btn-sm" onClick={() => s.insertTree({ x: 0, y: 0, z: 0 }, tree)}>+ Tree</Button>
      </Group>
    </>
  );
}

function SettingsTab() {
  const s = useStudio();
  const snapOptions = [0, 0.5, 1, 2, 4];
  return (
    <>
      <Group label="Snap grid (studs)">
        {snapOptions.map((n) => (
          <button key={n} className={`wb-tool-btn ${s.snapGrid === n ? "wb-active" : ""}`} onClick={() => s.setSnap(n)}>{n === 0 ? "Off" : n}</button>
        ))}
      </Group>
      <Group label="Panels">
        <Button variant="ghost" className="wb-btn-sm" onClick={() => s.togglePanel("explorer")}>{s.panels.explorer ? "Hide" : "Show"} Explorer</Button>
        <Button variant="ghost" className="wb-btn-sm" onClick={() => s.togglePanel("properties")}>{s.panels.properties ? "Hide" : "Show"} Properties</Button>
        <Button variant="ghost" className="wb-btn-sm" onClick={() => s.togglePanel("output")}>{s.panels.output ? "Hide" : "Show"} Output</Button>
      </Group>
      <Group label="World">
        <Button variant="gray" className="wb-btn-sm" onClick={() => s.setDialog("world")}>World settings…</Button>
        <Button variant="gray" className="wb-btn-sm" onClick={() => s.setDialog("shortcuts")}>Shortcuts…</Button>
      </Group>
    </>
  );
}
