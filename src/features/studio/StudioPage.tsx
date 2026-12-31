"use client";
// WeildBuild client, feature: studio.
// The editor page: ribbon, explorer, 3D viewport, properties, output and the code editor. Owns the
// keyboard shortcuts, autosaving, the "unsaved changes" guard and loading a published game for editing
// (?edit=<id>, see shellStore). Everything else is a store action or a pure engine function.

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Button } from "@/features/shared/ui";
import { useShell } from "@/features/shell/shellStore";
import { useGames } from "@/features/lobby/gamesStore";
import { useStudio } from "./studioStore";
import { StudioRibbon } from "./StudioRibbon";
import { Explorer, worldStats } from "./Explorer";
import { Properties } from "./Properties";
import { OutputConsole } from "./OutputConsole";
import { CodeEditor } from "./CodeEditor";
import { StudioDialogs } from "./StudioDialogs";
import type { ViewportApi } from "./Viewport";

// The viewport needs WebGL and the window; it is loaded on the client only.
const Viewport = dynamic(() => import("./Viewport").then((m) => ({ default: m.Viewport })), { ssr: false, loading: () => <div className="flex h-full items-center justify-center text-[12px]" style={{ color: "var(--wb-text-muted)" }}>Starting the 3D view…</div> });

const AUTOSAVE_MS = 30_000;

export function StudioPage() {
  const s = useStudio();
  const editGameId = useShell((st) => st.editGameId);
  const startTest = useGames((g) => g.startTest);
  const [viewport, setViewport] = useState<ViewportApi | null>(null);
  const [ready, setReady] = useState(false);
  const booted = useRef(false);
  const stats = worldStats(s.world);

  // Boot once: load the game named in the URL, or restore the autosave.
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void (async () => {
      if (editGameId) {
        const ok = await useStudio.getState().loadPublished(editGameId);
        if (!ok) useStudio.getState().log("warn", "Started a new world instead.");
      } else {
        await useStudio.getState().restoreAutosave();
      }
      setReady(true);
    })();
  }, [editGameId]);

  const onReady = useCallback((api: ViewportApi) => setViewport(api), []);

  // Autosave every 30 seconds while there are changes, and when the tab is closed.
  useEffect(() => {
    if (!ready) return;
    const timer = window.setInterval(() => {
      if (useStudio.getState().dirty) void useStudio.getState().autosave();
    }, AUTOSAVE_MS);
    const hide = () => {
      if (useStudio.getState().dirty) void useStudio.getState().autosave();
    };
    window.addEventListener("pagehide", hide);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", hide);
    };
  }, [ready]);

  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (useStudio.getState().dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, []);

  // Keyboard shortcuts (ignored while typing in a field).
  useEffect(() => {
    const isTyping = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
    };
    const onKey = (e: KeyboardEvent) => {
      const st = useStudio.getState();
      const ctrl = e.ctrlKey || e.metaKey;
      if (isTyping(e.target)) {
        if (ctrl && e.key.toLowerCase() === "s" && st.codeTarget) e.preventDefault();
        return;
      }
      const k = e.key.toLowerCase();
      if (ctrl && k === "z") { e.preventDefault(); if (e.shiftKey) st.redo(); else st.undo(); return; }
      if (ctrl && k === "y") { e.preventDefault(); st.redo(); return; }
      if (ctrl && k === "c") { e.preventDefault(); st.copySelection(); return; }
      if (ctrl && k === "x") { e.preventDefault(); st.cutSelection(); return; }
      if (ctrl && k === "v") { e.preventDefault(); st.paste(); return; }
      if (ctrl && k === "d") { e.preventDefault(); st.duplicateSelection(); return; }
      if (ctrl && k === "g") { e.preventDefault(); if (e.shiftKey) st.ungroupSelection(); else st.groupSelection(); return; }
      if (ctrl && k === "s") { e.preventDefault(); void st.saveDraft(); return; }
      if (ctrl) return;
      if (k === "delete" || k === "backspace") { e.preventDefault(); st.deleteSelection(); return; }
      if (k === "escape") { if (st.placing) st.setPlacing(null); else if (st.codeTarget) st.openCode(null); else st.select([]); return; }
      if (k === "1") st.setTool("select");
      if (k === "2") st.setTool("move");
      if (k === "3") st.setTool("rotate");
      if (k === "4") st.setTool("scale");
      if (k.startsWith("arrow") && st.selected.length) {
        e.preventDefault();
        const step = e.shiftKey ? 0 : 1;
        if (k === "arrowup") st.nudge(0, e.shiftKey ? 1 : 0, -step);
        if (k === "arrowdown") st.nudge(0, e.shiftKey ? -1 : 0, step);
        if (k === "arrowleft") st.nudge(-step, 0, 0);
        if (k === "arrowright") st.nudge(step, 0, 0);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const play = () => {
    if (s.dirty) void s.autosave();
    startTest(s.world);
  };

  return (
    <div className="wb-studio wb-editor-noselect flex h-screen min-h-[600px] flex-col overflow-hidden">
      <StudioRibbon />
      <div className="flex min-h-0 flex-1">
        {s.panels.explorer && (
          <div className="w-[220px] shrink-0 p-1">
            <Explorer />
          </div>
        )}
        <div className="relative min-w-0 flex-1 p-1">
          <div className="relative h-full overflow-hidden" style={{ border: "1px solid var(--wb-border-subtle)" }}>
            <Viewport onReady={onReady} />
            <div className="pointer-events-none absolute left-2 top-2 flex flex-col gap-[2px] text-[11px]" style={{ color: "#dfe6f2", textShadow: "0 1px 2px #000" }}>
              <span>
                {s.name} {s.dirty && <span style={{ color: "#ffd166" }}>· unsaved</span>} · {stats.parts} parts · {stats.models} groups · {stats.dynamic} dynamic
              </span>
              {s.placing && <span style={{ color: "#ffd166" }}>Click a face or the ground to place · Esc to stop</span>}
              {s.tab === "terrain" && s.world.terrainHeightmap && <span style={{ color: "#8ab4f8" }}>Drag on the terrain to sculpt</span>}
            </div>
            <div className="absolute right-2 top-2 flex gap-1">
              <Button variant="ghost" className="wb-btn-sm" onClick={() => viewport?.setView("iso")} title="Isometric view">Iso</Button>
              <Button variant="ghost" className="wb-btn-sm" onClick={() => viewport?.setView("top")} title="Top view">Top</Button>
              <Button variant="ghost" className="wb-btn-sm" onClick={() => viewport?.focusSelection()} title="Focus the selection (F)">Focus</Button>
              <Button variant="green" className="wb-btn-sm" onClick={play} title="Play this world now (no one else can join)">▶ Play</Button>
            </div>
          </div>
        </div>
        {s.panels.properties && (
          <div className="w-[280px] shrink-0 p-1">
            <Properties />
          </div>
        )}
      </div>
      {(s.panels.output || s.codeTarget) && (
        <div className="flex h-[200px] shrink-0 gap-1 px-1 pb-1">
          {s.panels.output && (
            <div className="min-w-0 flex-1">
              <OutputConsole />
            </div>
          )}
          {s.codeTarget && (
            <div className="min-w-0 flex-[2]">
              <CodeEditor />
            </div>
          )}
        </div>
      )}
      <StudioDialogs viewport={viewport} />
    </div>
  );
}
