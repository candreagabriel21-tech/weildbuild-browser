"use client";
// WeildBuild client, studio: Code editor.
// Edits one WeLua script (on a part or for the whole game). "Check" runs the script on the real interpreter
// for one second of game time and reports every error with its Lua line in the Output panel, so a broken
// script is caught before it reaches a player.

import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Toggle } from "@/features/shared/ui";
import { createScriptHost, ScriptError } from "@/engine/scripting/host";
import { useStudio } from "./studioStore";

let wbLibPromise: Promise<string> | null = null;
function wbLibrary(): Promise<string> {
  if (!wbLibPromise) wbLibPromise = fetch("/welu2/wb.lua").then((r) => (r.ok ? r.text() : Promise.reject(new Error("Could not load the WeLua library (welu2/wb.lua)."))));
  return wbLibPromise;
}

export function CodeEditor() {
  const target = useStudio((s) => s.codeTarget);
  const world = useStudio((s) => s.world);
  const openCode = useStudio((s) => s.openCode);
  const saveScript = useStudio((s) => s.saveScript);
  const deleteScript = useStudio((s) => s.deleteScript);
  const log = useStudio((s) => s.log);
  const [code, setCode] = useState("");
  const [name, setName] = useState("Script");
  const [enabled, setEnabled] = useState(true);
  const [checking, setChecking] = useState(false);
  const [savedCode, setSavedCode] = useState("");
  const textarea = useRef<HTMLTextAreaElement>(null);

  const script = useMemo(() => {
    if (!target) return null;
    const list = target.partId === null ? world.gameWeluScripts ?? [] : (world.objects.find((o) => o.id === target.partId) as { weluScripts?: typeof world.gameWeluScripts } | undefined)?.weluScripts ?? [];
    return target.scriptId ? list.find((s) => s.id === target.scriptId) ?? null : null;
  }, [world, target]);

  // Load the script's text whenever a different script is opened; keep unsaved typing otherwise.
  useEffect(() => {
    if (!target) return;
    setCode(script?.code ?? "");
    setName(script?.name ?? "Script");
    setEnabled(script?.enabled ?? true);
    setSavedCode(script?.code ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.partId, target?.scriptId, script?.id]);

  if (!target) return null;
  const dirtyCode = code !== savedCode;
  const unsavedName = script ? name !== script.name : name !== "Script";

  const save = () => {
    const id = saveScript(target, name.trim() || "Script", code, enabled);
    setSavedCode(code);
    log("success", `Script "${name}" saved.`);
    openCode({ partId: target.partId, scriptId: id });
  };

  const check = async () => {
    setChecking(true);
    let host: ReturnType<typeof createScriptHost> | null = null;
    try {
      const lib = await wbLibrary();
      host = createScriptHost(code, { wb: lib }, { onLog: (m) => log("lua", m) });
      host.run();
      let ops = 0;
      for (let i = 0; i < 60; i++) ops += host.tick(1 / 60, (i + 1) * (1000 / 60)).length;
      log("success", `Script ran for 1 second without errors (${ops} drawing operations).`);
    } catch (e) {
      if (e instanceof ScriptError) log("error", `Script error: ${e.message}`);
      else log("error", `Script error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      host?.dispose();
      setChecking(false);
    }
  };

  return (
    <div className="wb-card-2 flex h-full flex-col overflow-hidden" style={{ borderColor: "var(--wb-border-subtle)" }}>
      <div className="flex items-center gap-2 border-b px-2 py-1 text-[12px]" style={{ borderColor: "var(--wb-border-subtle)" }}>
        <span className="font-bold">Code</span>
        <span className="text-[11px]" style={{ color: "var(--wb-text-muted)" }}>{target.partId === null ? "Game script" : `Part ${target.partId}`}</span>
        <input className="wb-input w-[160px] px-1 py-[2px] text-[12px]" value={name} onChange={(e) => setName(e.target.value)} placeholder="Script name" />
        <label className="flex items-center gap-1 text-[11px]"><span>Enabled</span><Toggle checked={enabled} onChange={setEnabled} /></label>
        <div className="ml-auto flex items-center gap-1">
          {(dirtyCode || unsavedName) && <span className="text-[11px]" style={{ color: "#ffd166" }}>unsaved</span>}
          <Button variant="gray" className="wb-btn-sm" onClick={check} disabled={checking || dirtyCode} title={dirtyCode ? "Save first, then check" : "Run the script for one second and report errors"}>{checking ? "Checking…" : "Check"}</Button>
          <Button variant="blue" className="wb-btn-sm" onClick={save} disabled={!dirtyCode && !unsavedName}>Save</Button>
          {script && <Button variant="red" className="wb-btn-sm" onClick={() => { deleteScript(target); log("info", `Script "${script.name}" removed.`); }}>Delete</Button>}
          <Button variant="ghost" className="wb-btn-sm" onClick={() => openCode(null)}>Close</Button>
        </div>
      </div>
      <textarea
        ref={textarea}
        className="wb-code min-h-0 flex-1 resize-none p-2 outline-none"
        spellCheck={false}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === "s") {
            e.preventDefault();
            save();
          }
          if (e.key === "Tab") {
            e.preventDefault();
            const el = e.currentTarget;
            el.setRangeText("  ", el.selectionStart, el.selectionEnd, "end");
            setCode(el.value);
          }
        }}
        placeholder={"-- WeLua script (wb.box parent, width, height, depth, colour, x, y, z)\nwb.box(nil, 6, 2, 6, \"#4a86e8\", 0, 8, 0)\nwb.every(0.5, function() print(\"tick\") end)"}
      />
      <div className="px-2 py-[3px] text-[10px]" style={{ color: "var(--wb-text-muted)", borderTop: "1px solid var(--wb-border-subtle)" }}>
        Ctrl+S saves · Tab inserts two spaces · Check runs the script with the WeLua library and shows errors in Output
      </div>
    </div>
  );
}
