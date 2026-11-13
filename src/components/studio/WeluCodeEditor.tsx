'use client';

// ═══════════════════════════════════════════════════════════════════
// WeluCodeEditor — the WeLua tab of the Code dialog (v7.5 restyle)
// ═══════════════════════════════════════════════════════════════════
// A real code editor for WeLua (Lua): a script list per object (or game
// scripts when nothing is selected), syntax HIGHLIGHTED editing with
// line numbers, live syntax checking (the actual WeLua parser), a
// pasteable API reference and examples — and a big friendly EXIT
// button, because "how do I leave" should never be a puzzle.
//
// Scripts are stored on the part (StudioPart.weluScripts) / the game
// (gameWeluScripts) and run in play mode via the WeLua runtime.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Braces, Plus, Trash2, Power, BookOpen, Sparkles, FileCode2, LogOut, Wand2, CircleCheck, CircleAlert } from 'lucide-react';
import { useStudioStore, isPart, StudioPart } from '@/lib/studio-store';
import { WeluScript, createWeluScript, WELU_API_REFERENCE, WELU_EXAMPLES } from '@/lib/welu/welu-types';
import { checkLuaSyntax } from '@/lib/welu/lua-parser';

// ─── Lua syntax highlighting (WeildBuild palette) ───
// One tokenizer pass: comments → strings → numbers → keywords → the
// welu world API + stdlib. Everything is HTML-escaped before wrapping.
const LUA_TOKEN_RE =
  /(--\[\[[\s\S]*?\]\]|--[^\n]*)|(\[\[[\s\S]*?\]\]|"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)|(\b\d+(?:\.\d+)?\b)|\b(and|break|do|else|elseif|end|false|for|function|goto|if|in|local|nil|not|or|repeat|return|then|true|until|while)\b|\b(welu|print|pairs|ipairs|tostring|tonumber|type|pcall|xpcall|select|next|unpack|math|table|string|os|self)\b/g;

const HL_CLASSES: Record<string, string> = {
  comment: 'text-white/45 italic',
  string: 'text-sky-300',
  number: 'text-violet-300',
  keyword: 'text-amber-300 font-semibold',
  api: 'text-lime-300 font-semibold',
};

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function highlightLua(code: string): string {
  let out = '';
  let last = 0;
  for (const m of code.matchAll(LUA_TOKEN_RE)) {
    const idx = m.index ?? 0;
    out += escapeHtml(code.slice(last, idx));
    const cls = m[1] ? HL_CLASSES.comment : m[2] ? HL_CLASSES.string : m[3] ? HL_CLASSES.number : m[4] ? HL_CLASSES.keyword : HL_CLASSES.api;
    out += `<span class="${cls}">${escapeHtml(m[0])}</span>`;
    last = idx + m[0].length;
  }
  out += escapeHtml(code.slice(last));
  return out;
}

// a playful colour per script (stable by id) for the script list dots
const SCRIPT_DOT = ['bg-lime-400', 'bg-sky-400', 'bg-pink-400', 'bg-amber-400', 'bg-violet-400'];
function scriptDotClass(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return SCRIPT_DOT[h % SCRIPT_DOT.length];
}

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
  const highlighted = useMemo(() => (active ? highlightLua(active.code) : ''), [active]);

  // scroll sync: gutter + highlight layer follow the textarea
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const syncScroll = useCallback(() => {
    if (taRef.current && preRef.current) {
      preRef.current.scrollTop = taRef.current.scrollTop;
      preRef.current.scrollLeft = taRef.current.scrollLeft;
    }
    if (taRef.current && gutterRef.current) gutterRef.current.scrollTop = taRef.current.scrollTop;
  }, []);
  // Tab inserts two spaces (a code editor that eats your Tab is no fun)
  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const ta = e.currentTarget;
      const { selectionStart: s, selectionEnd: en, value } = ta;
      const next = `${value.slice(0, s)}  ${value.slice(en)}`;
      patchActive({ code: next });
      requestAnimationFrame(() => { ta.selectionStart = ta.selectionEnd = s + 2; });
    }
  }, [patchActive]);

  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-[#0f1522]">
      {/* ── fun gradient header: identity + the big EXIT ── */}
      <div className="flex items-center gap-2.5 px-3 py-2 border-b border-white/10 bg-gradient-to-r from-[#141b2d] via-[#1b2a4a] to-[#141b2d] shrink-0">
        <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-lime-300 to-emerald-500 flex items-center justify-center shadow-[0_0_12px_rgba(163,230,53,0.35)] shrink-0">
          <Braces className="w-4 h-4 text-[#0f1522]" strokeWidth={2.75} />
        </div>
        <div className="min-w-0">
          <p className="text-[13px] font-bold text-white leading-none">
            WeLua <span className="text-lime-300">Studio</span>
          </p>
          <p className="text-[9px] text-white/70 mt-0.5 truncate">
            {isObjectMode ? <>scripts on <span className="text-indigo-300 font-semibold">{selectedPart!.name}</span></> : <>game scripts, they run for <span className="text-pink-300 font-semibold">every player</span></>}
          </p>
        </div>
        <div className="flex-1" />
        <button
          onClick={() => setShowApi((v) => !v)}
          className={`flex items-center gap-1 text-[10px] font-semibold px-2 py-1.5 rounded-lg border transition-all hover:brightness-110 ${showApi ? 'bg-lime-500/20 text-lime-300 border-lime-500/40' : 'bg-white/5 text-white/60 border-white/10 hover:bg-white/10'}`}
          title="WeLua API reference"
        >
          <BookOpen className="w-3 h-3" /> API
        </button>
        <button
          onClick={addScript}
          className="flex items-center gap-1 text-[10px] font-semibold px-2 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25 transition-all hover:brightness-110"
          title="New script"
        >
          <Plus className="w-3 h-3" /> New
        </button>
        {/* THE EXIT BUTTON — applies your scripts and leaves the editor */}
        <button
          onClick={onClose}
          className="flex items-center gap-1.5 text-[11px] font-extrabold px-3 py-1.5 rounded-lg bg-gradient-to-b from-[#ffe08a] to-[#ffc93c] text-[#241e63] border-2 border-[#0f1522] shadow-[0_2px_0_rgba(0,0,0,0.35)] hover:brightness-110 active:translate-y-[1px] active:shadow-none transition-all"
          title="Apply your scripts and leave the code editor (Esc also closes the dialog)"
        >
          <LogOut className="w-3.5 h-3.5" /> Exit
        </button>
      </div>

      <div className="flex-1 min-h-0 flex">
        {/* ── script list ── */}
        <div className="w-48 shrink-0 border-r border-white/10 bg-[#111827]/70 overflow-y-auto studio-panel">
          <div className="px-2 pt-2 pb-1 flex items-center gap-1">
            <p className="text-[9px] uppercase tracking-wider text-lime-400 font-bold flex-1">
              {isObjectMode ? 'On this part' : 'On the game'}
            </p>
          </div>
          {draft.length === 0 && (
            <p className="px-2 py-3 text-[10px] text-white/55 leading-relaxed">
              No scripts yet. Hit <span className="text-emerald-300 font-semibold">+ New</span> and write real Lua that runs in your game.
            </p>
          )}
          {draft.map((s) => (
            <div
              key={s.id}
              onClick={() => setActiveId(s.id)}
              className={`group flex items-center gap-1.5 mx-1 mb-1 px-2 py-1.5 rounded-lg border cursor-pointer text-[11px] transition-all ${
                s.id === activeId
                  ? 'border-lime-400/60 bg-gradient-to-r from-lime-500/20 to-emerald-500/10 text-lime-200 shadow-[inset_0_0_0_1px_rgba(163,230,53,0.15)]'
                  : 'border-white/10 bg-white/5 text-white/80 hover:bg-white/10 hover:border-white/20'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${scriptDotClass(s.id)} ${s.enabled ? '' : 'opacity-25'}`} />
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
            <p className="text-[9px] uppercase tracking-wider text-amber-400 font-bold mb-1 flex items-center gap-1"><Wand2 className="w-3 h-3" /> Examples (click to add)</p>
            {WELU_EXAMPLES.map((ex) => (
              <div
                key={ex.title}
                onClick={() => {
                  const script = { ...createWeluScript(ex.title), code: ex.code };
                  setDraft((d) => [...d, script]);
                  setActiveId(script.id);
                }}
                className="mb-1 px-2 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[10px] text-amber-200/80 hover:bg-amber-500/20 hover:border-amber-400/40 cursor-pointer transition-all"
                title={ex.code}
              >
                <Sparkles className="w-3 h-3 inline mr-1 -mt-0.5" />{ex.title}
              </div>
            ))}
          </div>
        </div>

        {/* ── editor ── */}
        <div className="flex-1 min-w-0 flex flex-col">
          {active ? (
            <>
              <div className="flex items-center gap-2 px-3 py-1.5 border-b border-white/10">
                <input
                  value={active.name}
                  onChange={(e) => patchActive({ name: e.target.value })}
                  className="flex-1 h-6 text-[11px] bg-white/5 border border-white/10 text-white px-2 rounded focus:outline-none focus:border-lime-400/50"
                />
                <span className="text-[10px] text-white/65">{active.code.split('\n').length} lines</span>
              </div>
              <div className="flex-1 min-h-0 flex">
                <div className="flex-1 min-w-0 flex overflow-hidden relative">
                  {/* line numbers */}
                  <div ref={gutterRef} className="w-10 shrink-0 overflow-hidden bg-black/40 py-2 text-right select-none border-r border-white/5">
                    {Array.from({ length: lineCount }).map((_, i) => (
                      <div key={i} className="text-[11px] leading-[1.5] font-mono text-white/45 pr-2">{i + 1}</div>
                    ))}
                  </div>
                  {/* highlight layer + transparent textarea (perfectly aligned) */}
                  <div className="relative flex-1 min-w-0">
                    <pre
                      ref={preRef}
                      aria-hidden
                      className="absolute inset-0 m-0 p-2 overflow-hidden font-mono text-[12px] leading-[1.5] whitespace-pre text-left pointer-events-none"
                      dangerouslySetInnerHTML={{ __html: `${highlighted}\n` }}
                    />
                    <textarea
                      ref={taRef}
                      value={active.code}
                      onChange={(e) => patchActive({ code: e.target.value })}
                      onScroll={syncScroll}
                      onKeyDown={handleKeyDown}
                      spellCheck={false}
                      className="absolute inset-0 p-2 bg-transparent text-transparent caret-lime-300 font-mono text-[12px] leading-[1.5] resize-none outline-none whitespace-pre overflow-auto studio-panel"
                    />
                  </div>
                </div>
                {showApi && (
                  <div className="w-60 shrink-0 border-l border-white/10 bg-[#111827]/70 overflow-y-auto studio-panel p-2">
                    {(['events', 'parts', 'player', 'items', 'world', 'util'] as const).map((group) => (
                      <div key={group} className="mb-2">
                        <p className="text-[9px] uppercase tracking-wider text-white/65 font-bold mb-1">{group}</p>
                        {WELU_API_REFERENCE.filter((e) => e.group === group).map((e) => (
                          <div key={e.signature} className="mb-1 px-1.5 py-1 rounded bg-white/5 text-[10px]">
                            <code className="text-lime-300 font-mono">{e.signature}</code>
                            <p className="text-white/70 leading-snug mt-0.5">{e.description}</p>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {/* status bar */}
              <div className={`flex items-center gap-1.5 px-3 py-1.5 border-t text-[10px] font-medium ${
                syntaxError ? 'border-red-500/30 bg-red-500/10 text-red-300' : 'border-lime-500/20 bg-gradient-to-r from-lime-500/10 to-emerald-500/5 text-lime-300'
              }`}>
                {syntaxError
                  ? <><CircleAlert className="w-3.5 h-3.5 shrink-0" /> Syntax error: {syntaxError.message}</>
                  : <><CircleCheck className="w-3.5 h-3.5 shrink-0" /> Syntax OK, runs when the game starts (Test Play / published)</>}
                <span className="ml-auto opacity-90 hidden sm:inline">welu.wait() pauses a script without freezing the game · Tab indents</span>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 text-white/30">
              <Braces className="w-8 h-8 text-lime-400/30" />
              <p className="text-xs text-white/55">{isObjectMode ? 'No script selected' : 'No game script selected'}</p>
              <button onClick={addScript} className="text-[11px] px-3 py-1.5 rounded-lg bg-gradient-to-b from-lime-300 to-emerald-400 text-[#0f1522] font-bold hover:brightness-110 transition-all">
                <Plus className="w-3 h-3 inline mr-1 -mt-0.5" /> New script
              </button>
            </div>
          )}
        </div>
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
