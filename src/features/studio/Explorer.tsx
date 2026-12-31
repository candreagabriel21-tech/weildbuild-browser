"use client";
// WeildBuild client, studio: Explorer.
// The world as a tree: groups expand, a click selects (Shift adds to the selection). Models show their
// children count; parts show their type letter and colour.

import { useMemo, useState } from "react";
import { isPart, type MaterialType, type PartType, type StudioObject, type StudioProjectState } from "@/engine/world/types";
import { useStudio } from "./studioStore";

const TYPE_LETTER: Record<PartType, string> = { Block: "B", Sphere: "S", Wedge: "W", Cylinder: "C", Spawn: "★", Button: "▣", Sign: "≡", Panel: "▤", Text: "T" };

export function Explorer() {
  const world = useStudio((s) => s.world);
  const selected = useStudio((s) => s.selected);
  const select = useStudio((s) => s.select);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const roots = useMemo(() => world.objects.filter((o) => !o.parentId), [world]);
  const childrenOf = useMemo(() => {
    const map = new Map<string, StudioObject[]>();
    for (const o of world.objects) if (o.parentId) map.set(o.parentId, [...(map.get(o.parentId) ?? []), o]);
    return map;
  }, [world]);

  const row = (o: StudioObject, depth: number) => {
    const part = isPart(o);
    const kids = childrenOf.get(o.id) ?? [];
    const isSelected = selected.includes(o.id);
    const expanded = open[o.id] ?? true;
    return (
      <div key={o.id}>
        <div
          className={`flex cursor-pointer items-center gap-1 rounded px-1 py-[2px] text-[12px] ${isSelected ? "wb-tree-active" : "hover:bg-black/10"}`}
          style={{ paddingLeft: 4 + depth * 14 }}
          onClick={(e) => select(e.shiftKey ? [...selected, o.id] : [o.id])}
        >
          <span
            className="inline-block w-[14px] text-center text-[10px]"
            style={{ color: part ? (o as { color: string }).color : "#8ab4f8" }}
            onClick={(e) => {
              if (!part && kids.length) {
                e.stopPropagation();
                setOpen((p) => ({ ...p, [o.id]: !expanded }));
              }
            }}
          >
            {!part && kids.length ? (expanded ? "▾" : "▸") : part ? TYPE_LETTER[(o as { type: PartType }).type] ?? "?" : "•"}
          </span>
          <span className="truncate">{o.name}</span>
          <span className="ml-auto text-[10px]" style={{ color: "var(--wb-text-muted)" }}>
            {part ? ((o as { material: MaterialType }).material) : `${kids.length}`}
          </span>
        </div>
        {!part && expanded && kids.map((k) => row(k, depth + 1))}
      </div>
    );
  };

  return (
    <div className="wb-card-2 flex h-full flex-col overflow-hidden" style={{ borderColor: "var(--wb-border-subtle)" }}>
      <div className="wb-editor-noselect flex items-center justify-between border-b px-2 py-1 text-[12px] font-bold" style={{ borderColor: "var(--wb-border-subtle)" }}>
        <span>Explorer</span>
        <span className="text-[10px] font-normal" style={{ color: "var(--wb-text-muted)" }}>
          {world.objects.length} objects · {selected.length} selected
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto py-1">
        {roots.length === 0 && <div className="px-2 text-[11px]" style={{ color: "var(--wb-text-muted)" }}>Empty world. Add a part from the Home tab.</div>}
        {roots.map((o) => row(o, 0))}
      </div>
    </div>
  );
}

export function worldStats(world: StudioProjectState): { parts: number; models: number; dynamic: number } {
  let parts = 0;
  let models = 0;
  let dynamic = 0;
  for (const o of world.objects) {
    if (isPart(o)) {
      parts += 1;
      if (!o.anchored) dynamic += 1;
    } else models += 1;
  }
  return { parts, models, dynamic };
}
