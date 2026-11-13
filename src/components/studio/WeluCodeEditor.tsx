'use client';

// ═══════════════════════════════════════════════════════════════════
// WeluCodeEditor — the WeLua tab of the Code dialog
// ═══════════════════════════════════════════════════════════════════
// A real code editor for WeLua (Lua): a script list per object (or game
// scripts when nothing is selected), a monospace editor with line
// numbers, live syntax checking (the actual WeLua parser), a pasteable
// API reference and examples. Scripts are stored on the part
// (StudioPart.weluScripts) / the game (gameWeluScripts) and run in play
// mode via the WeLua runtime.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Braces, Plus, Trash2, Power, BookOpen, Sparkles, FileCode2 } from 'lucide-react';
import { useStudioStore, isPart, StudioPart } from '@/lib/studio-store';
import { WeluScript, createWeluScript, WELU_API_REFERENCE, WELU_EXAMPLES } from '@/lib/welu/welu-types';
import { checkLuaSyntax } from '@/lib/welu/lua-parser';

export function WeluCodeEditor({
  selectedPart,
  onClose,
}: {
  selectedPart: StudioPart | null;
  onClose: () => void;
}) {
  const objects = useStudioStore((s) => s.objects);
  const gameScripts = useStudioStore((s) => s.gameWeluScripts);
  const addConsoleMessage = useStudioStore((s) => s.addConsoleMessage);

  const isObjectMode = !!selectedPart;
  const storeScripts = useMemo(
    () => (isObjectMode ? (selectedPart!.weluScripts ?? []) : gameScripts),
    [isObjectMode, selectedPart, gameScripts],
  );

  // ── working copy (written back on close / play start) ──
  const [draft, setDraft] = useState<WeluScript[]>(() => JSON.parse(JSON.stringify(storeScripts)));
  const [activeId, setActiveId] = useState<string | null>(storeScripts[0]?.id ?? null);
  const [showApi, setShowApi] = useState(false);
  const draftRef = useRef(draft);
  const appliedRef = useRef(false);
  useEffect(() => { draftRef.current = draft; }, [draft]);

  const applyDraft = useCallback(() => {
    if (appliedRef.current) return;
    appliedRef.current = true;
    const store = useStudioStore.getState();
    const scripts = draftRef.current;
    if (isObjectMode && selectedPart) {
      const partId = selectedPart.id;
      const part = store.objects.get(partId);
      const existing = part && isPart(part) ? (part.weluScripts ?? []) : [];
      const keep = new Set(scripts.map((s) => s.id));
      for (const s of existing) if (!keep.has(s.id)) store.removeWeluScript(partId, s.id);
      for (const s of scripts) {
        const old = existing.find((e) => e.id === s.id);
        if (old) {
          if (JSON.stringify(old) !== JSON.stringify(s)) store.updateWeluScript(partId, s.id, s);
        } else {
          store.addWeluScript(partId, s);
        }
      }
    } else {
      const existing = store.gameWeluScripts;
      const keep = new Set(scripts.map((s) => s.id));
      for (const s of existing) if (!keep.has(s.id)) store.removeGameWeluScript(s.id);
      for (const s of scripts) {
        const old = existing.find((e) => e.id === s.id);
        if (old) {
          if (JSON.stringify(old) !== JSON.stringify(s)) store.updateGameWeluScript(s.id, s);
        } else {
          store.addGameWeluScript(s);
        }
      }
    }
    if (scripts.length > 0) addConsoleMessage('success', `[WeLua] Applied ${scripts.length} script(s).`);
  }, [isObjectMode, selectedPart, addConsoleMessage]);

  // flush before Test Play (mirrors the block editor's fix)
  useEffect(() => {
    const unsub = useStudioStore.subscribe((s, prev) => {
      const starting =
        (!prev.playState.isPlaying && s.playState.isPlaying) ||
        (!prev.simulationState.isSimulating && s.simulationState.isSimulating);
      if (starting) {
        appliedRef.current = false;
        try { applyDraft(); } catch { /* never block play */ }
      }
    });
    return () => unsub();
  }, [applyDraft]);

  // write back when the dialog closes
  useEffect(() => {
    return () => { try { applyDraft(); } catch { /* ignore */ } };
  }, [applyDraft]);

  const active = draft.find((s) => s.id === activeId) ?? null;

  const addScript = useCallback(() => {
    const script = createWeluScript(isObjectMode ? `${selectedPart!.name} script` : 'Game script');
    setDraft((d) => [...d, script]);
    setActiveId(script.id);
  }, [isObjectMode, selectedPart]);

  const patchActive = useCallback((updates: Partial<WeluScript>) => {
    setDraft((d) => d.map((s) => (s.id === activeId ? { ...s, ...updates } : s)));
  }, [activeId]);

  const deleteScript = useCallback((id: string) => {
    setDraft((d) => d.filter((s) => s.id !== id));
    if (activeId === id) setActiveId(null);
  }, [activeId]);

  // live syntax check (the REAL parser)
  const syntaxError = useMemo(
    () => (active && active.code.trim() ? checkLuaSyntax(active.code) : null),
    [active],
  );

  const lineCount = active ? Math.max(1, active.code.split('\n').length) : 1;

  return (
    <div className="absolute inset-0 z-10 flex bg-[#0f1522]">
      {/* script list */}
      <div className="w-48 shrink-0 border-r border-white/10 bg-[#111827]/70 overflow-y-auto studio-panel">
        <div className="px-2 pt-2 pb-1 flex items-center gap-1">
          <p className="text-[9px] uppercase tracking-wider text-lime-400/70 font-bold flex-1">
            {isObjectMode ? `Scripts on ${selectedPart!.name}` : 'Game scripts'}
          </p>
          <button onClick={addScript} className="text-lime-400 hover:text-lime-300" title="New script">
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
        {draft.length === 0 && (
          <p className="px-2 py-3 text-[10px] text-white/30 leading-relaxed">
            No scripts yet. Click <span className="text-lime-300">+</span> to write real Lua that runs in your game.
          </p>
        )}
        {draft.map((s) => (
          <div
            key={s.id}
            onClick={() => setActiveId(s.id)}
            className={`group flex items-center gap-1 mx-1 mb-1 px-2 py-1.5 rounded-md border-l-4 cursor-pointer text-[11px] ${
              s.id === activeId
                ? 'border-lime-400/70 bg-lime-500/15 text-lime-300'
                : 'border-white/10 bg-white/5 text-white/60 hover:bg-white/10'
            }`}
          >
            <FileCode2 className="w-3 h-3 shrink-0 opacity-70" />
            <span className="flex-1 truncate font-semibold">{s.name}</span>
            <button
              onClick={(e) => { e.stopPropagation(); patchActiveFor(setDraft, s.id, { enabled: !s.enabled }); }}
              className={`shrink-0 ${s.enabled ? 'text-emerald-400' : 'text-white/25'} hover:text-emerald-300`}
              title={s.enabled ? 'Enabled (click to disable)' : 'Disabled (click to enable)'}
            >
              <Power className="w-3 h-3" />
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); deleteScript(s.id); }}
              className="shrink-0 text-white/25 hover:text-red-400 opacity-0 group-hover:opacity-100"
              title="Delete script"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        ))}

        {/* examples */}
        <div className="mt-3 px-2 pt-2 border-t border-white/5">
          <p className="text-[9px] uppercase tracking-wider text-amber-400/70 font-bold mb-1">Examples (click to insert)</p>
          {WELU_EXAMPLES.map((ex) => (
            <div
              key={ex.title}
              onClick={() => {
                const script = { ...createWeluScript(ex.title), code: ex.code };
                setDraft((d) => [...d, script]);
                setActiveId(script.id);
              }}
              className="mb-1 px-2 py-1.5 rounded bg-amber-500/10 border border-amber-500/20 text-[10px] text-amber-200/80 hover:bg-amber-500/20 cursor-pointer"
              title={ex.code}
            >
              <Sparkles className="w-3 h-3 inline mr-1 -mt-0.5" />{ex.title}
            </div>
          ))}
        </div>
      </div>

      {/* editor */}
      <div className="flex-1 min-w-0 flex flex-col">
        {active ? (
          <>
            <div className="flex items-center gap-2 px-3 py-1.5 border-b border-white/10">
              <Braces className="w-3.5 h-3.5 text-lime-400" />
              <input
                value={active.name}
                onChange={(e) => patchActive({ name: e.target.value })}
                className="flex-1 h-6 text-[11px] bg-white/5 border border-white/10 text-white px-2 rounded focus:outline-none focus:border-lime-400/40"
              />
              <button
                onClick={() => setShowApi((v) => !v)}
                className={`flex items-center gap-1 text-[10px] px-2 py-1 rounded border ${
                  showApi ? 'bg-lime-500/20 text-lime-300 border-lime-500/30' : 'bg-white/5 text-white/60 border-white/10 hover:bg-white/10'
                }`}
                title="WeLua API reference"
              >
                <BookOpen className="w-3 h-3" /> API
              </button>
              <span className="text-[10px] text-white/40">{active.code.split('\n').length} lines</span>
            </div>
            <div className="flex-1 min-h-0 flex">
              <div className="flex-1 min-w-0 flex overflow-hidden">
                {/* line numbers */}
                <div className="w-10 shrink-0 overflow-hidden bg-black/30 py-2 text-right select-none">
                  {Array.from({ length: lineCount }).map((_, i) => (
                    <div key={i} className="text-[11px] leading-[1.5] font-mono text-white/25 pr-2">{i + 1}</div>
                  ))}
                </div>
                <textarea
                  value={active.code}
                  onChange={(e) => patchActive({ code: e.target.value })}
                  spellCheck={false}
                  className="flex-1 h-full bg-transparent text-[12px] leading-[1.5] font-mono text-white/90 p-2 resize-none focus:outline-none studio-panel"
                />
              </div>
              {showApi && (
                <div className="w-60 shrink-0 border-l border-white/10 bg-[#111827]/70 overflow-y-auto studio-panel p-2">
                  {(['events', 'parts', 'player', 'items', 'world', 'util'] as const).map((group) => (
                    <div key={group} className="mb-2">
                      <p className="text-[9px] uppercase tracking-wider text-white/40 font-bold mb-1">{group}</p>
                      {WELU_API_REFERENCE.filter((e) => e.group === group).map((e) => (
                        <div key={e.signature} className="mb-1 px-1.5 py-1 rounded bg-white/5 text-[10px]">
                          <code className="text-lime-300 font-mono">{e.signature}</code>
                          <p className="text-white/45 leading-snug mt-0.5">{e.description}</p>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
            {/* status bar */}
            <div className={`px-3 py-1.5 border-t text-[10px] ${
              syntaxError ? 'border-red-500/30 bg-red-500/10 text-red-300' : 'border-white/10 bg-white/[0.02] text-white/40'
            }`}>
              {syntaxError
                ? `✗ Syntax error — ${syntaxError.message}`
                : '✓ Syntax OK — scripts run when the game starts (Test Play / published game)'}
              <span className="ml-2 opacity-60">welu.wait() pauses a script without freezing the game.</span>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 text-white/30">
            <Braces className="w-8 h-8 text-lime-400/30" />
            <p className="text-xs">{isObjectMode ? 'No script selected' : 'No game script selected'}</p>
            <button onClick={addScript} className="text-[11px] px-3 py-1.5 rounded bg-lime-500/15 text-lime-300 border border-lime-500/25 hover:bg-lime-500/25">
              <Plus className="w-3 h-3 inline mr-1 -mt-0.5" /> New script
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Toggle a script's enabled flag without switching the active one. */
function patchActiveFor(
  setDraft: React.Dispatch<React.SetStateAction<WeluScript[]>>,
  id: string,
  updates: Partial<WeluScript>,
): void {
  setDraft((d) => d.map((s) => (s.id === id ? { ...s, ...updates } : s)));
}
