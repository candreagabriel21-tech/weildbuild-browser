"use client";
// WeildBuild client, studio: Properties.
// Shows what is selected: a single part (transform, look, physics, effects, movers, joints, scripts),
// several parts (bulk edits), a group (name, contents), or nothing (the world's settings and physics).
// Every field commits one undo-able edit when you leave the field or press Enter.

import { useState, type ReactNode } from "react";
import { Button, Select, Toggle } from "@/features/shared/ui";
import { MATERIALS, isPart, type MaterialType, type PartEffect, type StudioPart } from "@/engine/world/types";
import { jointsOf, leafIds } from "@/engine/world/edit";
import { materialLabel } from "@/engine/world/materials";
import { useStudio } from "./studioStore";

export function Properties() {
  const world = useStudio((s) => s.world);
  const selected = useStudio((s) => s.selected);
  const parts = world.objects.filter((o): o is StudioPart => isPart(o) && selected.includes(o.id));
  const models = world.objects.filter((o) => !isPart(o) && selected.includes(o.id));

  let body: ReactNode;
  if (selected.length === 1 && parts.length === 1) body = <PartProperties part={parts[0]} />;
  else if (selected.length === 1 && models.length === 1) body = <GroupProperties id={models[0].id} />;
  else if (selected.length > 1) body = <MultiProperties ids={leafIds(world, selected)} />;
  else body = <WorldProperties />;

  return (
    <div className="wb-card-2 flex h-full flex-col overflow-hidden" style={{ borderColor: "var(--wb-border-subtle)" }}>
      <div className="wb-editor-noselect border-b px-2 py-1 text-[12px] font-bold" style={{ borderColor: "var(--wb-border-subtle)" }}>
        Properties {selected.length > 0 && <span style={{ color: "var(--wb-text-muted)" }}>({selected.length} selected)</span>}
      </div>
      <div className="wb-editor-noselect min-h-0 flex-1 overflow-auto p-2 text-[12px]">{body}</div>
    </div>
  );
}

function Section({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-3">
      <div className="mb-1 flex items-center justify-between text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--wb-text-muted)" }}>
        <span>{title}</span>
        {actions}
      </div>
      <div className="grid grid-cols-3 gap-1">{children}</div>
    </div>
  );
}

function NumberField({ label, value, step = 1, onCommit, min, max }: { label: string; value: number; step?: number; onCommit: (v: number) => void; min?: number; max?: number }) {
  const [text, setText] = useState(String(Math.round(value * 100) / 100));
  const [focused, setFocused] = useState(false);
  const shown = focused ? text : String(Math.round(value * 100) / 100);
  const commit = () => {
    const n = Number(text);
    if (Number.isFinite(n)) onCommit(min !== undefined && max !== undefined ? Math.min(max, Math.max(min, n)) : n);
    setFocused(false);
  };
  return (
    <label className="flex flex-col">
      <span className="text-[10px]" style={{ color: "var(--wb-text-muted)" }}>{label}</span>
      <input
        className="wb-input px-1 py-[2px] text-[12px]"
        type="number"
        step={step}
        value={shown}
        onFocus={() => {
          setFocused(true);
          setText(String(Math.round(value * 100) / 100));
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
    </label>
  );
}

function PartProperties({ part }: { part: StudioPart }) {
  const update = useStudio((s) => s.updatePart);
  const setColor = useStudio((s) => s.setColor);
  const openCode = useStudio((s) => s.openCode);
  const addEffect = useStudio((s) => s.addEffectToSelection);
  const removeEffect = useStudio((s) => s.removeEffectOf);
  const updateEffect = useStudio((s) => s.updateEffectOf);
  const addMover = useStudio((s) => s.addMoverTo);
  const removeMover = useStudio((s) => s.removeMoverOf);
  const world = useStudio((s) => s.world);
  const joints = jointsOf(world, [part.id]);
  const set = (patch: Partial<StudioPart>) => update(part.id, patch);
  return (
    <>
      <Section title="Part">
        <label className="col-span-3 flex flex-col">
          <span className="text-[10px]" style={{ color: "var(--wb-text-muted)" }}>Name</span>
          <input className="wb-input px-1 py-[2px] text-[12px]" defaultValue={part.name} key={`${part.id}:name:${part.name}`} onBlur={(e) => set({ name: e.target.value.slice(0, 60) || "Part" })} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
        </label>
        <div className="col-span-3 text-[11px]" style={{ color: "var(--wb-text-muted)" }}>
          Type: {part.type} · {part.anchored ? "Anchored" : "Dynamic"} · {part.canCollide ? "Collides" : "No collision"}
        </div>
      </Section>
      <Section title="Transform">
        <NumberField label="X" value={part.position.x} onCommit={(x) => set({ position: { ...part.position, x } })} />
        <NumberField label="Y" value={part.position.y} onCommit={(y) => set({ position: { ...part.position, y } })} />
        <NumberField label="Z" value={part.position.z} onCommit={(z) => set({ position: { ...part.position, z } })} />
        <NumberField label="Width" value={part.size.x} min={0.05} onCommit={(x) => set({ size: { ...part.size, x } })} />
        <NumberField label="Height" value={part.size.y} min={0.05} onCommit={(y) => set({ size: { ...part.size, y } })} />
        <NumberField label="Depth" value={part.size.z} min={0.05} onCommit={(z) => set({ size: { ...part.size, z } })} />
        <NumberField label="Rot X°" value={part.rotation.x} onCommit={(x) => set({ rotation: { ...part.rotation, x } })} />
        <NumberField label="Rot Y°" value={part.rotation.y} onCommit={(y) => set({ rotation: { ...part.rotation, y } })} />
        <NumberField label="Rot Z°" value={part.rotation.z} onCommit={(z) => set({ rotation: { ...part.rotation, z } })} />
      </Section>
      <Section title="Look">
        <label className="col-span-2 flex flex-col">
          <span className="text-[10px]" style={{ color: "var(--wb-text-muted)" }}>Material</span>
          <Select className="wb-input" value={part.material} onChange={(e) => set({ material: e.target.value as MaterialType })}>
            {MATERIALS.map((m) => <option key={m} value={m}>{materialLabel(m)}</option>)}
          </Select>
        </label>
        <label className="flex flex-col">
          <span className="text-[10px]" style={{ color: "var(--wb-text-muted)" }}>Colour</span>
          <input type="color" className="wb-input h-[26px] p-0" value={part.color} onChange={(e) => setColor(e.target.value)} />
        </label>
        <NumberField label="Transparency" value={part.transparency} step={0.1} min={0} max={1} onCommit={(v) => set({ transparency: v })} />
        <NumberField label="Reflectance" value={part.reflectance} step={0.1} min={0} max={1} onCommit={(v) => set({ reflectance: v })} />
        <label className="col-span-1 flex flex-col">
          <span className="text-[10px]" style={{ color: "var(--wb-text-muted)" }}>Label</span>
          <input className="wb-input px-1 py-[2px] text-[12px]" defaultValue={part.label ?? ""} key={`${part.id}:label:${part.label ?? ""}`} onBlur={(e) => set({ label: e.target.value.slice(0, 200) })} />
        </label>
      </Section>
      <Section title="Physics">
        <label className="col-span-3 flex items-center justify-between text-[12px]">
          <span>Anchored (does not fall)</span>
          <Toggle checked={part.anchored} onChange={(v) => set({ anchored: v })} />
        </label>
        <label className="col-span-3 flex items-center justify-between text-[12px]">
          <span>Can collide</span>
          <Toggle checked={part.canCollide} onChange={(v) => set({ canCollide: v })} />
        </label>
        <NumberField label="Friction" value={part.friction} step={0.05} min={0} max={2} onCommit={(v) => set({ friction: v })} />
        <NumberField label="Elasticity" value={part.elasticity} step={0.05} min={0} max={1} onCommit={(v) => set({ elasticity: v })} />
        <NumberField label="Density" value={part.density} step={0.1} min={0.01} max={100} onCommit={(v) => set({ density: v })} />
      </Section>
      <Section title="Effects" actions={<Button variant="gray" className="wb-btn-sm" onClick={() => addEffect({ type: "Fire" })}>+ Fire</Button>}>
        <div className="col-span-3 flex flex-col gap-1">
          {(part.effects ?? []).length === 0 && <span className="text-[11px]" style={{ color: "var(--wb-text-muted)" }}>No effects.</span>}
          {(part.effects ?? []).map((e: PartEffect) => (
            <div key={e.id} className="flex items-center gap-1 text-[11px]">
              <select className="wb-input px-1" value={e.type} onChange={(ev) => updateEffect(part.id, e.id, { type: ev.target.value as PartEffect["type"] })}>
                <option value="Fire">Fire</option>
                <option value="Smoke">Smoke</option>
                <option value="Light">Light</option>
              </select>
              <input type="color" className="wb-input h-[20px] w-[28px] p-0" value={e.color} onChange={(ev) => updateEffect(part.id, e.id, { color: ev.target.value })} />
              <input type="number" className="wb-input w-[48px] px-1" value={e.size} step={0.5} onChange={(ev) => updateEffect(part.id, e.id, { size: Number(ev.target.value) || 0 })} />
              <Toggle checked={e.enabled} onChange={(v) => updateEffect(part.id, e.id, { enabled: v })} />
              <button className="ml-auto text-[11px]" style={{ color: "#ff6b6b" }} onClick={() => removeEffect(part.id, e.id)}>remove</button>
            </div>
          ))}
          <div className="flex gap-1">
            <Button variant="gray" className="wb-btn-sm" onClick={() => addEffect({ type: "Smoke" })}>+ Smoke</Button>
            <Button variant="gray" className="wb-btn-sm" onClick={() => addEffect({ type: "Light" })}>+ Light</Button>
          </div>
        </div>
      </Section>
      <Section title="Movers" actions={<Button variant="gray" className="wb-btn-sm" onClick={() => addMover(part.id, { type: "BodyVelocity", velocity: { x: 0, y: 5, z: 0 } })}>+ Velocity</Button>}>
        <div className="col-span-3 flex flex-col gap-1">
          {part.bodyMovers.length === 0 && <span className="text-[11px]" style={{ color: "var(--wb-text-muted)" }}>No movers. Movers push dynamic parts while the game runs.</span>}
          {part.bodyMovers.map((m) => (
            <div key={m.id} className="flex items-center gap-1 text-[11px]">
              <span>{m.type}</span>
              <Toggle checked={m.enabled} onChange={(v) => update(part.id, { bodyMovers: part.bodyMovers.map((x) => (x.id === m.id ? { ...x, enabled: v } : x)) })} />
              <button className="ml-auto" style={{ color: "#ff6b6b" }} onClick={() => removeMover(part.id, m.id)}>remove</button>
            </div>
          ))}
          <div className="flex gap-1">
            <Button variant="gray" className="wb-btn-sm" onClick={() => addMover(part.id, { type: "BodyForce", force: { x: 0, y: 50, z: 0 } })}>+ Force</Button>
            <Button variant="gray" className="wb-btn-sm" onClick={() => addMover(part.id, { type: "BodyAngularVelocity" })}>+ Spin</Button>
          </div>
        </div>
      </Section>
      <Section title="Joints">
        <div className="col-span-3 flex flex-col gap-1">
          {joints.length === 0 && <span className="text-[11px]" style={{ color: "var(--wb-text-muted)" }}>No joints. Select two parts and use Model → Weld / Motor / Rope.</span>}
          {joints.map((j) => (
            <div key={j.id} className="flex items-center gap-1 text-[11px]">
              <span>{j.type}</span>
              <span style={{ color: "var(--wb-text-muted)" }}>with {j.partAId === part.id ? j.partBId : j.partAId}</span>
              <button className="ml-auto" style={{ color: "#ff6b6b" }} onClick={() => useStudio.getState().updateJointOf(j.id, { enabled: !j.enabled })}>{j.enabled ? "disable" : "enable"}</button>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Scripts" actions={<Button variant="gray" className="wb-btn-sm" onClick={() => openCode({ partId: part.id, scriptId: null })}>+ Script</Button>}>
        <div className="col-span-3 flex flex-col gap-1">
          {(part.weluScripts ?? []).length === 0 && <span className="text-[11px]" style={{ color: "var(--wb-text-muted)" }}>No scripts on this part.</span>}
          {(part.weluScripts ?? []).map((sc) => (
            <button key={sc.id} className="wb-btn wb-btn-gray wb-btn-sm text-left" onClick={() => openCode({ partId: part.id, scriptId: sc.id })}>
              ▸ {sc.name} {sc.enabled ? "" : "(disabled)"}
            </button>
          ))}
        </div>
      </Section>
    </>
  );
}

function GroupProperties({ id }: { id: string }) {
  const world = useStudio((s) => s.world);
  const update = useStudio((s) => s.updatePart);
  const ungroup = useStudio((s) => s.ungroupSelection);
  const model = world.objects.find((o) => o.id === id);
  if (!model) return null;
  const leaves = leafIds(world, [id]);
  return (
    <>
      <Section title="Group">
        <label className="col-span-3 flex flex-col">
          <span className="text-[10px]" style={{ color: "var(--wb-text-muted)" }}>Name</span>
          <input className="wb-input px-1 py-[2px] text-[12px]" defaultValue={model.name} key={`${id}:${model.name}`} onBlur={(e) => update(id, { name: e.target.value.slice(0, 60) || "Model" } as Partial<StudioPart>)} />
        </label>
        <div className="col-span-3 text-[11px]" style={{ color: "var(--wb-text-muted)" }}>{leaves.length} part{leaves.length === 1 ? "" : "s"} inside</div>
        <div className="col-span-3">
          <Button variant="gray" onClick={ungroup}>Ungroup</Button>
        </div>
      </Section>
      <MultiProperties ids={leaves} />
    </>
  );
}

function MultiProperties({ ids }: { ids: string[] }) {
  const setAnchor = useStudio((s) => s.setAnchor);
  const setMaterial = useStudio((s) => s.setMaterial);
  const setColor = useStudio((s) => s.setColor);
  const world = useStudio((s) => s.world);
  const first = world.objects.find((o) => o.id === ids[0]);
  const material = first && isPart(first) ? first.material : "Plastic";
  const color = first && isPart(first) ? first.color : "#a3a3a3";
  const allAnchored = ids.every((id) => {
    const o = world.objects.find((x) => x.id === id);
    return o && isPart(o) && o.anchored;
  });
  return (
    <>
      <Section title={`${ids.length} parts`}>
        <label className="col-span-3 flex items-center justify-between text-[12px]">
          <span>All anchored</span>
          <Toggle checked={allAnchored} onChange={setAnchor} />
        </label>
        <label className="col-span-2 flex flex-col">
          <span className="text-[10px]" style={{ color: "var(--wb-text-muted)" }}>Material</span>
          <Select className="wb-input" value={material} onChange={(e) => setMaterial(e.target.value as MaterialType)}>
            {MATERIALS.map((m) => <option key={m} value={m}>{materialLabel(m)}</option>)}
          </Select>
        </label>
        <label className="flex flex-col">
          <span className="text-[10px]" style={{ color: "var(--wb-text-muted)" }}>Colour</span>
          <input type="color" className="wb-input h-[26px] p-0" value={color} onChange={(e) => setColor(e.target.value)} />
        </label>
      </Section>
    </>
  );
}

function WorldProperties() {
  const world = useStudio((s) => s.world);
  const update = useStudio((s) => s.updateWorldSettings);
  const updatePhysics = useStudio((s) => s.updateWorldPhysics);
  const openCode = useStudio((s) => s.openCode);
  const w = world.worldSettings;
  const colorField = (label: string, key: keyof typeof w, value: string) => (
    <label className="flex flex-col">
      <span className="text-[10px]" style={{ color: "var(--wb-text-muted)" }}>{label}</span>
      <input type="color" className="wb-input h-[26px] p-0" value={value} onChange={(e) => update({ [key]: e.target.value } as Partial<typeof w>)} />
    </label>
  );
  return (
    <>
      <div className="mb-2 text-[11px]" style={{ color: "var(--wb-text-muted)" }}>Nothing selected: these are the world's settings. Select a part to edit it.</div>
      <Section title="World">
        <NumberField label="Gravity" value={w.gravity} onCommit={(v) => update({ gravity: Math.min(0, v) })} />
        <NumberField label="Max players" value={w.maxPlayers} min={1} max={50} onCommit={(v) => update({ maxPlayers: Math.round(v) })} />
        <NumberField label="Baseplate" value={w.baseplateSize} min={16} max={4096} onCommit={(v) => update({ baseplateSize: v })} />
        <NumberField label="Spawn X" value={w.spawnPointPosition.x} onCommit={(x) => update({ spawnPointPosition: { ...w.spawnPointPosition, x } })} />
        <NumberField label="Spawn Y" value={w.spawnPointPosition.y} onCommit={(y) => update({ spawnPointPosition: { ...w.spawnPointPosition, y } })} />
        <NumberField label="Spawn Z" value={w.spawnPointPosition.z} onCommit={(z) => update({ spawnPointPosition: { ...w.spawnPointPosition, z } })} />
      </Section>
      <Section title="Sky and light">
        {colorField("Sky top", "skyColorTop", w.skyColorTop)}
        {colorField("Sky bottom", "skyColorBottom", w.skyColorBottom)}
        {colorField("Sun", "sunColor", w.sunColor)}
        <NumberField label="Ambient" value={w.ambientLightIntensity} step={0.1} min={0} max={3} onCommit={(v) => update({ ambientLightIntensity: v })} />
        <label className="col-span-2 flex items-center justify-between text-[12px]"><span>Sun</span><Toggle checked={w.sunEnabled} onChange={(v) => update({ sunEnabled: v })} /></label>
        <label className="col-span-3 flex items-center justify-between text-[12px]"><span>Players can orbit the camera</span><Toggle checked={w.cameraCanOrbit} onChange={(v) => update({ cameraCanOrbit: v })} /></label>
        <label className="col-span-3 flex items-center justify-between text-[12px]"><span>Camera pulls in front of walls</span><Toggle checked={w.cameraCanLookThroughObjects} onChange={(v) => update({ cameraCanLookThroughObjects: v })} /></label>
        <label className="col-span-3 flex items-center justify-between text-[12px]"><span>Camera follows the character</span><Toggle checked={w.cameraFollowCharacter} onChange={(v) => update({ cameraFollowCharacter: v })} /></label>
      </Section>
      <Section title="Physics">
        <NumberField label="Water force" value={world.physicsSettings.waterForce} step={1} min={0} max={100} onCommit={(v) => updatePhysics({ waterForce: v })} />
        <label className="col-span-2 flex items-center justify-between text-[12px]"><span>Collisions enabled</span><Toggle checked={world.physicsSettings.collisionsEnabled} onChange={(v) => updatePhysics({ collisionsEnabled: v })} /></label>
      </Section>
      <Section title="Game scripts" actions={<Button variant="gray" className="wb-btn-sm" onClick={() => openCode({ partId: null, scriptId: null })}>+ Script</Button>}>
        <div className="col-span-3 flex flex-col gap-1">
          {(world.gameWeluScripts ?? []).length === 0 && <span className="text-[11px]" style={{ color: "var(--wb-text-muted)" }}>Game scripts run for everyone when the game starts.</span>}
          {(world.gameWeluScripts ?? []).map((sc) => (
            <button key={sc.id} className="wb-btn wb-btn-gray wb-btn-sm text-left" onClick={() => openCode({ partId: null, scriptId: sc.id })}>▸ {sc.name} {sc.enabled ? "" : "(disabled)"}</button>
          ))}
        </div>
      </Section>
    </>
  );
}
