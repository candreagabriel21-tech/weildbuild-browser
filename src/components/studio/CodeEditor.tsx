'use client';

// ═══════════════════════════════════════════════════════════════════
// WeildBuild — CODE EDITOR dialog (v1.6, real Google Blockly)
// ═══════════════════════════════════════════════════════════════════
// A pop-up card hosting a genuine Blockly workspace:
//
//   ┌────────────┬────────────────────────────────────────────┐
//   │ SEARCH     │  [When this is clicked] on ☑   ← trigger   │
//   ├────────────┤     [Change color]                         │
//   │ ▼ Events   │     [Play sound]                           │
//   │ ▼ Movement │  [On timer]                                │
//   │ ▼ Math     │     [change global variable score by 1]    │
//   │ ▼ Variables│                                            │
//   │ ▼ Custom   │  (drag blocks from the left, snap, done)   │
//   └────────────┴────────────────────────────────────────────┘
//
// • The toolbox (collapsible categories + flyout) and the search bar
//   cover triggers, actions, math, variables and custom rules.
// • Variables (globals + object variables) are created and used with
//   blocks. The old Globals / Vars / Object Variables panels are gone.
// • OBJECT mode edits the selected part's rules; GAME mode edits the
//   game's own rules (player join / leave / chat).
// • The workspace COMPILES to the same WeildCodeRule model the whole
//   platform runs, and applies it when the dialog closes (or when you
//   switch mode). Advanced text rules appear as placeholder blocks and
//   are kept untouched.
// • Custom rules: right click a trigger block → Save as custom rule.
//   Templates live on this device only (localStorage), same store the
//   previous editor used.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Code, Search, X, Box, Users, Sparkles, Trash2, Save, AlertTriangle, Loader2 } from 'lucide-react';
import { useStudioStore, isPart, StudioPart } from '@/lib/studio-store';
import { WeildCodeRule } from '@/lib/weildcode-types';
import {
  defineWbBlocks,
  setCustomRuleSaveHandler,
  TRIGGER_PREFIX,
} from '@/lib/blockly/wb-blocks';
import {
  compileWorkspace,
  compileRuleFromTriggerBlock,
  decompileRulesToXml,
  tagActionIds,
  newId,
} from '@/lib/blockly/wb-compile';
import { buildToolboxXml, CustomTemplate } from '@/lib/blockly/wb-toolbox';

// ─── Custom rule templates (device-local, same store as the old editor) ───

const CUSTOM_KEY = 'wb-block-templates';

/** Module-level guard: the colour field registers once per page load. */
let colourFieldRegistered = false;

function loadTemplates(): CustomTemplate[] {
  try {
    const raw = localStorage.getItem(CUSTOM_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistTemplates(list: CustomTemplate[]): void {
  try {
    localStorage.setItem(CUSTOM_KEY, JSON.stringify(list.slice(-200)));
  } catch { /* storage full: templates stay for this session */ }
}

// ─── The dialog ───

export function CodeEditorDialog({ onClose }: { onClose: () => void }) {
  const selectedIds = useStudioStore((s) => s.selectedIds);
  const objects = useStudioStore((s) => s.objects);
  const gameRules = useStudioStore((s) => s.gameRules);
  const addConsoleMessage = useStudioStore((s) => s.addConsoleMessage);

  const selectedPart: StudioPart | null = useMemo(() => {
    for (const id of selectedIds) {
      const o = objects.get(id);
      if (o && isPart(o)) return o;
    }
    return null;
  }, [selectedIds, objects]);

  const [mode, setMode] = useState<'object' | 'game'>(() => (selectedPart ? 'object' : 'game'));
  const [search, setSearch] = useState('');
  const [showCustom, setShowCustom] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // Lazy initializer: this dialog only renders after a user click (never
  // during SSR/hydration) and loadTemplates() degrades to [] safely.
  const [templates, setTemplates] = useState<CustomTemplate[]>(() => loadTemplates());

  const divRef = useRef<HTMLDivElement>(null);
  const blocklyRef = useRef<any>(null);
  const workspaceRef = useRef<any>(null);
  const dirtyRef = useRef(false);
  const appliedRef = useRef(false);
  const applyRef = useRef<() => void>(() => {});
  const partIdRef = useRef<string | null>(selectedPart?.id ?? null);
  const saveNameRef = useRef('');
  const templatesRef = useRef(templates);

  // Keep mirrors current (refs are written from effects, never during render).
  // Declared BEFORE the boot effect so it always sees fresh values.
  useEffect(() => { saveNameRef.current = saveName; }, [saveName]);
  useEffect(() => { templatesRef.current = templates; }, [templates]);

  // ── Compile the workspace and write the rules back to the store ──
  const applyWorkspace = useCallback(() => {
    const ws = workspaceRef.current;
    if (!ws || appliedRef.current) return;
    appliedRef.current = true;
    if (!dirtyRef.current) return; // untouched: nothing to write

    const { rules, preservedRuleIds, warnings } = compileWorkspace(ws);
    for (const w of warnings) addConsoleMessage('warn', `[Code] ${w}`);

    const store = useStudioStore.getState();
    const keep = new Set<string>([...rules.map((r) => r.id), ...preservedRuleIds]);
    let changed = 0;

    if (mode === 'object') {
      const partId = partIdRef.current;
      if (!partId) return;
      const part = store.objects.get(partId);
      const existing = part && isPart(part) ? (part.rules || []) : [];
      for (const r of existing) {
        if (!keep.has(r.id)) { store.removeRule(partId, r.id); changed++; }
      }
      for (const r of rules) {
        const old = existing.find((e) => e.id === r.id);
        if (old) {
          if (JSON.stringify(old) !== JSON.stringify(r)) { store.updateRule(partId, r.id, r); changed++; }
        } else {
          store.addRule(partId, r); changed++;
        }
      }
    } else {
      const existing = store.gameRules;
      for (const r of existing) {
        if (!keep.has(r.id)) { store.removeGameRule(r.id); changed++; }
      }
      for (const r of rules) {
        const old = existing.find((e) => e.id === r.id);
        if (old) {
          if (JSON.stringify(old) !== JSON.stringify(r)) { store.updateGameRule(r.id, r); changed++; }
        } else {
          store.addGameRule(r); changed++;
        }
      }
    }

    if (changed > 0) {
      const kept = preservedRuleIds.length ? `, ${preservedRuleIds.length} advanced rule(s) kept` : '';
      addConsoleMessage('success', `[Code] Applied ${rules.length} rule(s)${kept}.`);
    }
  }, [mode, addConsoleMessage]);

  useEffect(() => { applyRef.current = applyWorkspace; }, [applyWorkspace]);

  // ── Boot the Blockly workspace (per mode) ──
  useEffect(() => {
    let disposed = false;
    let ws: any = null;

    (async () => {
      let Blockly: any;
      try {
        Blockly = await import('blockly');
      } catch {
        if (!disposed) setFailed(true);
        return;
      }
      // v1.7 FIX: Blockly 13 dropped FieldColour from the main bundle, and
      // the @blockly/field-colour plugin registers into a DIFFERENT
      // module instance ("blockly/core" vs "blockly"). Register a compact
      // dropdown-based colour picker HERE, on the same Blockly instance
      // the editor uses, so every colour parameter works again.
      try {
        if (Blockly.fieldRegistry && !colourFieldRegistered) {
          const COLOURS: [string, string][] = [
            ['#ffffff', 'White'], ['#000000', 'Black'], ['#999999', 'Grey'],
            ['#ff0000', 'Red'], ['#ff6600', 'Orange'], ['#ffcc00', 'Amber'],
            ['#ffff00', 'Yellow'], ['#37e62e', 'Green'], ['#00cccc', 'Turquoise'],
            ['#4a90d9', 'Blue'], ['#3333ff', 'Bright Blue'], ['#6633ff', 'Violet'],
            ['#ff99ff', 'Pink'], ['#663333', 'Brown'], ['#4ff7f5', 'Aqua'],
            ['#ffeb3b', 'Light Yellow'], ['#ff6666', 'Light Red'], ['#666666', 'Dark Grey'],
          ];
          class WbFieldColour extends Blockly.FieldDropdown {
            constructor(value?: string) {
              // FieldDropdown's 2nd ctor arg is a VALIDATOR, so the value
              // is applied after construction.
              super(COLOURS as any);
              if (typeof value === 'string' && value !== '') {
                try { this.setValue(value); } catch { /* keep default */ }
              }
            }
            static fromJson(opts: { colour?: string }) {
              return new WbFieldColour(opts.colour);
            }
            // Accept ANY colour string: custom colours from older rules
            // keep working even when they are not in the quick-pick list.
            doClassValidation_(v: unknown): string | null {
              return typeof v === 'string' && v !== '' ? v : null;
            }
          }
          Blockly.fieldRegistry.register('field_colour', WbFieldColour);
          colourFieldRegistered = true;
        }
      } catch (e) {
        // TEMP DEBUG (remove before shipping)
        console.error('[wb-colour-field] registration failed:', e);
        /* colour params degrade to skipped fields */
      }
      if (disposed || !divRef.current) return;

      defineWbBlocks(Blockly);
      blocklyRef.current = Blockly;

      // Dark theme to match the studio
      let theme;
      try {
        theme = Blockly.Theme.defineTheme('wbDark', {
          base: Blockly.Themes.Classic,
          componentStyles: {
            workspaceBackgroundColour: '#1a2236',
            toolboxBackgroundColour: '#141b2d',
            flyoutBackgroundColour: '#1a2440',
            flyoutOpacity: 1,
            scrollbarColour: '#3a4a6a',
            scrollbarOpacity: 0.6,
            insertionMarkerColour: '#7c6ff0',
            insertionMarkerOpacity: 0.4,
            cursorColour: '#7c6ff0',
            selectedGlowColour: '#7c6ff0',
          },
          fontStyle: { family: 'Inter, ui-sans-serif, system-ui', size: 11 },
        });
      } catch {
        theme = Blockly.Theme.getTheme('wbDark'); // already registered (fast refresh)
      }

      const store = useStudioStore.getState();
      ws = Blockly.inject(divRef.current, {
        toolbox: Blockly.utils.xml.textToDom(buildToolboxXml(mode, '', templatesRef.current)),
        theme,
        renderer: 'zelos',
        grid: { spacing: 26, length: 3, colour: '#2b3550', snap: true },
        zoom: { controls: true, wheel: false, startScale: 0.85, minScale: 0.5, maxScale: 1.6 },
        move: { scrollbars: true, drag: true, wheel: true },
        trashcan: true,
        sounds: false,
      });
      workspaceRef.current = ws;
      appliedRef.current = false;
      dirtyRef.current = false;

      // "Create variable..." button in the Variables category
      ws.registerButtonCallback('wbCreateVariable', (button: any) => {
        Blockly.Variables.createVariableButtonHandler(button.getTargetWorkspace());
      });

      // Seed the variable list from the store (globals + this part's vars)
      try {
        for (const name of Object.keys(store.globalVariables)) ws.createVariable(name);
        if (mode === 'object' && partIdRef.current) {
          const part = store.objects.get(partIdRef.current);
          if (part && isPart(part) && part.objectVariables) {
            for (const name of Object.keys(part.objectVariables)) ws.createVariable(name);
          }
        }
      } catch { /* non-fatal */ }

      // Load the rules
      const rules: WeildCodeRule[] = mode === 'object' && partIdRef.current
        ? ((store.objects.get(partIdRef.current) as any)?.rules ?? [])
        : store.gameRules;
      const { xml, ruleIds } = decompileRulesToXml(rules);
      try {
        Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(xml), ws);
        const tops: any[] = ws.getTopBlocks(true);
        tops.forEach((b, i) => {
          if (ruleIds[i] != null) (b as any).wbRuleId = ruleIds[i];
          const r = rules[i];
          if (r && (b.type || '').startsWith(TRIGGER_PREFIX)) tagActionIds(b.getNextBlock(), r.actions || []);
        });
      } catch (e) {
        addConsoleMessage('warn', '[Code] Some rules could not be shown as blocks. They were not changed.');
      }

      // Dirty tracking AFTER the load
      ws.addChangeListener(() => { dirtyRef.current = true; });

      if (!disposed) setReady(true);
    })();

    return () => {
      disposed = true;
      try { applyRef.current(); } catch { /* keep the dialog closable no matter what */ }
      try { ws?.dispose(); } catch { /* already gone */ }
      workspaceRef.current = null;
    };
  }, [mode]);

  // ── Save-a-custom-rule handler for the trigger context menu ──
  useEffect(() => {
    setCustomRuleSaveHandler((block: any) => {
      const rule = compileRuleFromTriggerBlock(block);
      if (!rule) {
        addConsoleMessage('warn', '[Code] Pick a trigger block stack to save it as a custom rule.');
        return;
      }
      const name = (saveNameRef.current || rule.name).trim() || rule.name;
      const tpl: CustomTemplate = {
        id: newId('tpl'),
        name,
        rule: JSON.parse(JSON.stringify(rule)) as WeildCodeRule,
      };
      const next = [...templatesRef.current, tpl];
      setTemplates(next);
      persistTemplates(next);
      setSaveName('');
      addConsoleMessage('success', `[Code] Custom rule "${name}" saved. Drag it from the Custom Rules category any time.`);
    });
    return () => setCustomRuleSaveHandler(() => {});
  }, [addConsoleMessage]);

  // ── Toolbox refresh: search + templates ──
  useEffect(() => {
    const ws = workspaceRef.current;
    const Blockly = blocklyRef.current;
    if (!ws || !Blockly || !ready) return;
    try {
      ws.updateToolbox(Blockly.utils.xml.textToDom(buildToolboxXml(mode, search, templates)));
    } catch { /* toolbox refresh is best-effort */ }
  }, [search, templates, mode, ready]);

  // ── Close handlers ──
  const close = useCallback(() => {
    try { applyRef.current(); } catch { /* ignore */ }
    onClose();
  }, [onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  const switchMode = (m: 'object' | 'game') => {
    if (m === mode) return;
    if (m === 'object' && !selectedPart) return;
    try { applyRef.current(); } catch { /* ignore */ }
    setReady(false);
    setFailed(false);
    setMode(m);
  };

  const saveSelectedStack = () => {
    const Blockly = blocklyRef.current;
    const ws = workspaceRef.current;
    if (!Blockly || !ws) return;
    const sel = (Blockly.common?.getSelected?.() ?? null) as any;
    const root = sel?.getRootBlock ? sel.getRootBlock() : null;
    if (!root || !(root.type || '').startsWith(TRIGGER_PREFIX)) {
      addConsoleMessage('warn', '[Code] Click a trigger block first (it selects the whole stack), then save it.');
      return;
    }
    const rule = compileRuleFromTriggerBlock(root);
    if (!rule) return;
    const name = (saveName || rule.name).trim() || rule.name;
    const tpl: CustomTemplate = { id: newId('tpl'), name, rule: JSON.parse(JSON.stringify(rule)) };
    const next = [...templates, tpl];
    setTemplates(next);
    persistTemplates(next);
    setSaveName('');
    addConsoleMessage('success', `[Code] Custom rule "${name}" saved. Find it in the Custom Rules category.`);
  };

  const deleteTemplate = (id: string) => {
    const next = templates.filter((t) => t.id !== id);
    setTemplates(next);
    persistTemplates(next);
  };

  const ruleCount = mode === 'object' ? (selectedPart?.rules?.length ?? 0) : gameRules.length;

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="bg-[#141b2d] border border-white/10 rounded-xl shadow-2xl w-full max-w-6xl h-[85vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-2.5 border-b border-white/10 bg-white/[0.02]">
          <Code className="w-4 h-4 text-indigo-400" />
          <h3 className="text-sm font-semibold text-white/90">Code</h3>

          {/* Mode toggle */}
          <div className="flex rounded-lg overflow-hidden border border-white/10 text-[10px]">
            <button
              onClick={() => switchMode('object')}
              disabled={!selectedPart}
              className={`px-2.5 py-1 flex items-center gap-1.5 transition-colors disabled:opacity-40 ${mode === 'object' ? 'bg-indigo-500/30 text-indigo-300' : 'bg-white/5 text-white/50 hover:bg-white/10'}`}
              title={selectedPart ? `Rules on "${selectedPart.name}"` : 'Select a part to edit object rules'}
            >
              <Box className="w-3 h-3" /> Object{selectedPart ? `: ${selectedPart.name}` : ''}
            </button>
            <button
              onClick={() => switchMode('game')}
              className={`px-2.5 py-1 flex items-center gap-1.5 transition-colors ${mode === 'game' ? 'bg-pink-500/30 text-pink-300' : 'bg-white/5 text-white/50 hover:bg-white/10'}`}
              title="Rules on the game itself (player join, player leave, chat)"
            >
              <Users className="w-3 h-3" /> Game rules
            </button>
          </div>

          <div className="flex-1" />

          {/* Search */}
          <div className="relative">
            <Search className="w-3 h-3 text-white/30 absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search blocks..."
              className="h-7 w-52 text-[11px] bg-white/5 border border-white/10 text-white pl-7 pr-2 rounded-md focus:outline-none focus:border-indigo-400/40"
            />
          </div>

          {/* Custom rules manager */}
          <div className="relative">
            <button
              onClick={() => setShowCustom((s) => !s)}
              className={`flex items-center gap-1 text-[10px] px-2 py-1 rounded border transition-colors ${showCustom ? 'bg-lime-500/20 text-lime-300 border-lime-500/30' : 'bg-white/5 text-white/60 border-white/10 hover:bg-white/10'}`}
              title="Save a stack as a custom rule, or delete saved ones"
            >
              <Sparkles className="w-3 h-3" /> Custom rules ({templates.length})
            </button>
            {showCustom && (
              <div className="absolute right-0 top-8 z-10 w-72 p-3 rounded-lg bg-[#1a2236] border border-white/10 shadow-xl space-y-2">
                <p className="text-[10px] text-white/50 leading-relaxed">
                  Right click a trigger block and pick <span className="text-lime-300">Save as custom rule</span> (or click a stack, then the button below). Saved rules appear in the Custom Rules category.
                </p>
                <div className="flex gap-1">
                  <input
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    placeholder="Name (optional)"
                    className="flex-1 h-6 text-[10px] bg-white/5 border border-white/10 text-white px-2 rounded"
                  />
                  <button onClick={saveSelectedStack} className="flex items-center gap-1 text-[10px] px-2 py-1 rounded bg-lime-500/15 hover:bg-lime-500/25 text-lime-300 border border-lime-500/20">
                    <Save className="w-3 h-3" /> Save
                  </button>
                </div>
                <div className="max-h-40 overflow-y-auto studio-panel space-y-1">
                  {templates.length === 0 && <p className="text-[10px] text-white/25 py-1">No custom rules yet.</p>}
                  {templates.map((t) => (
                    <div key={t.id} className="flex items-center gap-1.5 px-2 py-1 bg-white/5 rounded">
                      <Sparkles className="w-3 h-3 text-lime-400/70 shrink-0" />
                      <span className="text-[10px] text-white/70 flex-1 truncate">{t.name}</span>
                      <button onClick={() => deleteTemplate(t.id)} className="text-white/30 hover:text-red-400" title="Delete custom rule">
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <button onClick={close} className="text-white/40 hover:text-white" title="Close (applies your blocks)">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Context bar */}
        <div className="px-3 py-1.5 border-b border-white/5 flex items-center gap-2 text-[10px] text-white/40">
          {mode === 'object'
            ? <>Editing rules on <span className="text-indigo-300">{selectedPart?.name ?? 'no part'}</span></>
            : <>Editing <span className="text-pink-300">game rules</span>. They fire for every player (join, leave, chat).</>}
          <span className="ml-auto">Drag blocks from the left. Changes apply when you close the editor.</span>
          <span>{ruleCount} rule(s)</span>
        </div>

        {/* Blockly workspace */}
        <div className="flex-1 min-h-0 relative">
          <div ref={divRef} className="absolute inset-0" />
          {!ready && !failed && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#1a2236]">
              <div className="flex items-center gap-2 text-white/50 text-xs">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading the block editor...
              </div>
            </div>
          )}
          {failed && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#1a2236]">
              <div className="flex items-center gap-2 text-amber-300 text-xs">
                <AlertTriangle className="w-4 h-4" /> The block editor could not load. Check your connection and reload.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
