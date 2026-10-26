'use client';

// ═══════════════════════════════════════════════════════════════════
// WeildBuild Block Code Editor (v2.0)
// ═══════════════════════════════════════════════════════════════════
// The drag-and-drop block coding popup: a sidebar (collapsible, with a
// search bar) listing every block in categories, and a big canvas where
// builders snap them together. Two flavors share one editor:
//   - OBJECT code (from the Properties panel): "when this object is..."
//     event hats + actions for that part
//   - GAME code (from the File tab): game-wide events - player joins,
//     leaves, says something in chat, timers, game start
//
// Changes save automatically (debounced) into the studio store:
// part.blockCode or gameCode. Opening a part that still carries legacy
// WeildCode rules converts them to blocks automatically, so every old
// game becomes block-editable.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as Blockly from 'blockly';
// Registers the standard math/logic/text block definitions.
import * as LibraryBlocks from 'blockly/blocks';
import { X, Search, PanelLeftClose, PanelLeft, Trash2, Check, Code2 } from 'lucide-react';
import { useStudioStore, isPart, StudioPart } from '@/lib/studio-store';
import { wbBlocklyDefs, wbToolbox, type WbScope } from '@/lib/blockcode/blocks';
import { convertLegacyRules, parseBlockCode, type LegacyRule } from '@/lib/blockcode/convert-legacy';
import type { WbState } from '@/lib/blockcode/interpreter';

void LibraryBlocks; // imported for its side-effect block registrations

// ─── One-time global block + theme setup ───
let defsInstalled = false;
let wbTheme: Blockly.Theme | null = null;

function ensureSetup() {
  if (!defsInstalled) {
    Blockly.defineBlocksWithJsonArray(wbBlocklyDefs());
    defsInstalled = true;
  }
  if (!wbTheme) {
    wbTheme = Blockly.Theme.defineTheme('wb_dark', {
      name: 'wb_dark',
      base: Blockly.Themes.Classic,
      componentStyles: {
        workspaceBackgroundColour: '#141c2e',
        toolboxBackgroundColour: '#1e293b',
        toolboxForegroundColour: '#cbd5e1',
        flyoutBackgroundColour: '#0f172a',
        flyoutForegroundColour: '#e2e8f0',
        flyoutOpacity: 1,
        scrollbarColour: '#334155',
        insertionMarkerColour: '#94a3b8',
        insertionMarkerOpacity: 0.5,
        markerColour: '#64748b',
        cursorColour: '#facc15',
      },
      fontStyle: { family: 'Inter, system-ui, sans-serif', weight: '400', size: 11 },
    });
  }
}

export function BlockCodeEditor({
  scope,
  partId,
  onClose,
}: {
  scope: WbScope;
  /** Required for object scope; ignored for game scope. */
  partId?: string;
  onClose: () => void;
}) {
  const divRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<Blockly.WorkspaceSvg | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [search, setSearch] = useState('');
  const [showSidebar, setShowSidebar] = useState(true);
  const [saved, setSaved] = useState(true);
  const setGameCode = useStudioStore((s) => s.setGameCode);
  const setPartBlockCode = useStudioStore((s) => s.setPartBlockCode);
  const addConsoleMessage = useStudioStore((s) => s.addConsoleMessage);

  const part = useStudioStore((s) => (partId ? s.objects.get(partId) : undefined));
  const partName = part && isPart(part) ? part.name : '';
  const title = scope === 'game' ? 'Game Code' : `Code: ${partName || 'Object'}`;

  // ── Initial code to load: saved block code, or converted legacy rules ──
  const initialState = useMemo<WbState | null>(() => {
    if (scope === 'game') return parseBlockCode(useStudioStore.getState().gameCode);
    const p = partId ? useStudioStore.getState().objects.get(partId) : undefined;
    if (!p || !isPart(p)) return null;
    const savedCode = parseBlockCode(p.blockCode);
    if (savedCode) return savedCode;
    // v2.0: auto-convert legacy WeildCode rules the first time this part
    // opens in the block editor (kept in memory until the user saves).
    if ((p.rules || []).length > 0) {
      return convertLegacyRules(p.rules as unknown as LegacyRule[]);
    }
    return null;
     
  }, [scope, partId]);

  // ── Persistence ──
  const persist = useCallback((state: WbState) => {
    const code = JSON.stringify(state);
    if (scope === 'game') {
      setGameCode(code);
    } else if (partId) {
      // Saving block code retires the legacy rules on this part: block code
      // becomes the single source of truth from here on.
      setPartBlockCode(partId, code);
    }
    setSaved(true);
  }, [scope, partId, setGameCode, setPartBlockCode]);

  const scheduleSave = useCallback(() => {
    setSaved(false);
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      const ws = wsRef.current;
      if (!ws) return;
      try {
        persist(Blockly.serialization.workspaces.save(ws) as unknown as WbState);
      } catch { /* never let saving break editing */ }
    }, 500);
  }, [persist]);

  // ── (Re)build the workspace whenever the sidebar toggles ──
  useEffect(() => {
    const container = divRef.current;
    if (!container) return;
    ensureSetup();

    const ws = Blockly.inject(container, {
      toolbox: showSidebar ? wbToolbox(scope, search) : undefined,
      theme: wbTheme!,
      renderer: 'zelos',
      grid: { spacing: 28, length: 3, colour: '#1e293b', snap: true },
      zoom: { controls: true, wheel: true, startScale: 0.9, pinch: true, maxScale: 2.2, minScale: 0.3, scaleSpeed: 1.15 },
      move: { scrollbars: true, drag: true, wheel: true },
      trashcan: true,
      sounds: false,
    });
    wsRef.current = ws;

    if (initialState) {
      try {
        Blockly.serialization.workspaces.load(initialState as any, ws);
      } catch (e) {
        addConsoleMessage('warn', `Could not restore block code: ${e instanceof Error ? e.message : 'unknown error'}`);
      }
    }

    const listener = (e: Blockly.Events.Abstract) => {
      if ((e as any).isUiEvent) return;
      scheduleSave();
    };
    ws.addChangeListener(listener);

    return () => {
      ws.removeChangeListener(listener);
      try { ws.dispose(); } catch { /* ignore */ }
      wsRef.current = null;
    };
     
  }, [showSidebar, scope]);

  // ── Live search: swap the toolbox as the query changes ──
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || !showSidebar) return;
    try {
      ws.updateToolbox(wbToolbox(scope, search));
    } catch { /* ignore toolbox hiccups mid-type */ }
  }, [search, scope, showSidebar]);

  // ── Flush pending saves on close ──
  const handleClose = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    const ws = wsRef.current;
    if (ws) {
      try {
        persist(Blockly.serialization.workspaces.save(ws) as unknown as WbState);
      } catch { /* ignore */ }
    }
    onClose();
  }, [onClose, persist]);

  // ── Block the studio's global Escape handler while the editor is open ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        handleClose();
      }
    };
    // Capture phase beats the studio shortcuts listener.
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [handleClose]);

  const handleClear = useCallback(() => {
    const ws = wsRef.current;
    if (!ws) return;
    ws.clear();
    scheduleSave();
  }, [scheduleSave]);

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70"
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="w-[94vw] h-[92vh] max-w-[1500px] bg-[#1e293b] border border-white/10 rounded-xl shadow-2xl flex flex-col overflow-hidden select-none">
        {/* Top bar */}
        <div className="flex items-center gap-3 px-4 py-2.5 border-b border-white/10 bg-[#16203200]">
          <Code2 className="w-4 h-4 text-indigo-400" />
          <span className="text-sm font-semibold text-white/90">{title}</span>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-300">
            {scope === 'game' ? 'runs for the whole game' : 'runs on this object'}
          </span>
          <div className="flex-1" />
          <span className={`text-[10px] transition-opacity ${saved ? 'opacity-0' : 'opacity-100 text-amber-400'}`}>
            Saving...
          </span>
          <button
            onClick={handleClear}
            className="flex items-center gap-1.5 text-[10px] px-2 py-1.5 rounded bg-white/5 hover:bg-red-500/10 text-white/50 hover:text-red-400 border border-white/10 transition-colors"
            title="Clear the canvas (Ctrl+Z inside the canvas undoes)"
          >
            <Trash2 className="w-3 h-3" /> Clear
          </button>
          <button
            onClick={handleClose}
            className="flex items-center gap-1.5 text-[10px] px-3 py-1.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/25 font-semibold transition-colors"
          >
            <Check className="w-3 h-3" /> Done
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 flex min-h-0">
          {showSidebar && (
            <div className="w-56 shrink-0 border-r border-white/10 bg-[#1e293b] flex flex-col">
              <div className="p-2 border-b border-white/10">
                <div className="relative">
                  <Search className="w-3 h-3 absolute left-2 top-1/2 -translate-y-1/2 text-white/30 pointer-events-none" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search blocks..."
                    className="w-full h-7 text-[11px] bg-white/5 border border-white/10 text-white placeholder:text-white/30 pl-7 pr-2 rounded focus:border-indigo-500/40 outline-none"
                  />
                </div>
              </div>
              {/* The Blockly toolbox renders into this area */}
              <div className="flex-1 text-white/40 text-[10px] px-3 pt-3 leading-relaxed pointer-events-none">
                {search.trim() ? '' : (
                  <>
                    Drag blocks from the sidebar into the canvas.
                    Snap an event hat on top, then stack actions under it.
                    Search covers every block name.
                  </>
                )}
              </div>
            </div>
          )}
          <div className="flex-1 relative min-w-0">
            <div ref={divRef} className="absolute inset-0" />
            <button
              onClick={() => setShowSidebar(!showSidebar)}
              className="absolute left-1 top-1 z-10 p-1.5 rounded bg-black/30 hover:bg-black/50 text-white/60 border border-white/10"
              title={showSidebar ? 'Hide the blocks sidebar' : 'Show the blocks sidebar'}
            >
              {showSidebar ? <PanelLeftClose className="w-3.5 h-3.5" /> : <PanelLeft className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
