"use client";
// WeildBuild client, studio: Output panel.
// Every studio message (edits, script output, errors, autosave status) appears here at once, newest last.
// Errors are never swallowed: whatever failed is on this panel with a red line.

import { useEffect, useRef } from "react";
import { Button } from "@/features/shared/ui";
import { useStudio, type ConsoleKind } from "./studioStore";

const COLOR: Record<ConsoleKind, string> = { info: "#c5cbd6", warn: "#ffd166", error: "#ff6b6b", success: "#7be495", lua: "#8ab4f8" };
const SAVING_LABEL = { idle: "", saving: "Autosaving…", saved: "All changes autosaved", error: "Autosave failed — your work is only in this tab" } as const;

export function OutputConsole() {
  const lines = useStudio((s) => s.console);
  const clear = useStudio((s) => s.clearConsole);
  const saving = useStudio((s) => s.saving);
  const dirty = useStudio((s) => s.dirty);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroll.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length]);
  return (
    <div className="wb-card-2 flex h-full flex-col overflow-hidden" style={{ borderColor: "var(--wb-border-subtle)" }}>
      <div className="flex items-center justify-between border-b px-2 py-1 text-[12px] font-bold" style={{ borderColor: "var(--wb-border-subtle)" }}>
        <span>Output <span className="font-normal" style={{ color: "var(--wb-text-muted)" }}>({lines.length})</span></span>
        <div className="flex items-center gap-2 text-[11px] font-normal" style={{ color: dirty ? "#ffd166" : "var(--wb-text-muted)" }}>
          <span>{dirty ? "Unsaved changes" : "Saved"} · {SAVING_LABEL[saving]}</span>
          <Button variant="ghost" className="wb-btn-sm" onClick={clear}>Clear</Button>
        </div>
      </div>
      <div ref={scroll} className="wb-console min-h-0 flex-1 overflow-auto py-1">
        {lines.length === 0 && <div className="px-2" style={{ color: "var(--wb-text-muted)" }}>Studio messages appear here.</div>}
        {lines.map((l) => (
          <div key={l.id} className="wb-console-line" style={{ color: COLOR[l.kind] }}>
            <span style={{ color: "var(--wb-text-muted)" }}>{new Date(l.time).toLocaleTimeString()}</span> {l.text}
          </div>
        ))}
      </div>
    </div>
  );
}
