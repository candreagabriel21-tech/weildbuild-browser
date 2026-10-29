'use client';

// ═══════════════════════════════════════════════════════════════════
// WeildBuild — CODE EDITOR dialog (v1.8, blocks + WeildScript text)
// ═══════════════════════════════════════════════════════════════════
// A pop-up card with TWO views over the SAME WeildCodeRule model:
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
//   ┌──────────────────────────────────────────────────────────┐
//   │ 1  when clicked:                       ← highlighted text  │
//   │ 2    change color to "#ff0000"         ← you type this    │
//   │ 3    play sound pop volume 0.5                            │
//   └──────────────────────────────────────────────────────────┘
//
// • BLOCKS view: the real Google Blockly workspace (as before).
// • TEXT view: WeildScript, WeildBuild's WRITTEN language. It
//   compiles to the same rules the whole platform runs, and the two
//   views switch without losing anything (ids included).
// • The current view is snapshotted into a DRAFT; the store is only
//   written when the dialog closes or you switch Object/Game mode —
//   switching views never touches it.
// • OBJECT mode edits the selected part's rules; GAME mode edits the
//   game's own rules (player join / leave / chat).
// • Old "advanced text" rules are upgraded to WeildScript on sight;
//   ones that cannot be converted are kept untouched.
// • Custom rules: right click a trigger block → Save as custom rule
//   (blocks view), or click a saved rule to insert it (text view).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Code, Search, X, Box, Users, Sparkles, Trash2, Save, AlertTriangle, Loader2,
  FileCode2, Blocks as BlocksIcon, BookOpen, CornerDownLeft,
} from 'lucide-react';
import { useStudioStore, isPart, StudioPart } from '@/lib/studio-store';
import {
  WeildCodeRule,
  TRIGGER_DEFINITIONS,
  parseAdvancedCode,
} from '@/lib/weildcode-types';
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
import {
  parseWeildScript,
  emitWeildScript,
  emitRuleSnippet,
  highlightWeildScript,
  WS_CHEATSHEET,
} from '@/lib/weildscript';
import type { WsDiagnostic } from '@/lib/weildscript';

// ─── Custom rule templates (device-local, same store as the old editor) ───

const CUSTOM_KEY = 'wb-block-templates';
const VIEW_KEY = 'wb-code-view';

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

/** ids in document order — the hint pool for stable text round trips. */
function collectIds(rules: WeildCodeRule[]): { ruleIds: string[]; actionIds: string[] } {
  const ruleIds: string[] = [];
  const actionIds: string[] = [];
  const walk = (actions: WeildCodeRule['actions']) => {
    for (const a of actions ?? []) {
      actionIds.push(a.id);
      if (a.children) walk(a.children);
    }
  };
  for (const r of rules) {
    ruleIds.push(r.id);
    walk(r.actions);
  }
  return { ruleIds, actionIds };
}

/** Old advanced-text rules become simple rules; unconvertible ones stay. */
function splitAdvanced(rules: WeildCodeRule[]): {
  editable: WeildCodeRule[];
  preserved: WeildCodeRule[];
  upgraded: number;
} {
  const editable: WeildCodeRule[] = [];
  const preserved: WeildCodeRule[] = [];
  let upgraded = 0;
  for (const r of rules) {
    if (r.mode === 'advanced' && r.advancedCode) {
      const parsed = parseAdvancedCode(r.advancedCode);
      if (parsed && TRIGGER_DEFINITIONS.some((d) => d.type === parsed.trigger.type)) {
        editable.push({
          ...r,
          mode: 'simple',
          advancedCode: undefined,
          trigger: parsed.trigger,
          actions: parsed.actions,
        });
        upgraded++;
        continue;
      }
    }
    if (r.mode === 'advanced') preserved.push(r);
    else editable.push(r);
  }
  return { editable, preserved, upgraded };
}

/** Read the store's rules for a mode (ignoring any in-progress draft). */
function storeRulesFor(mode: 'object' | 'game', partId: string | null): WeildCodeRule[] {
  const store = useStudioStore.getState();
  if (mode === 'object') {
    const part = partId ? store.objects.get(partId) : null;
    return part && isPart(part) ? (part.rules ?? []) : [];
  }
  return store.gameRules;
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
  const [view, setView] = useState<'blocks' | 'text'>(() =>
    (typeof localStorage !== 'undefined' && localStorage.getItem(VIEW_KEY) === 'text') ? 'text' : 'blocks');
  const [search, setSearch] = useState('');
  const [showCustom, setShowCustom] = useState(false);
  const [showSheet, setShowSheet] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  // Lazy initializer: this dialog only renders after a user click (never
  // during SSR/hydration) and loadTemplates() degrades to [] safely.
  const [templates, setTemplates] = useState<CustomTemplate[]>(() => loadTemplates());

  // ── WeildScript text state ──
  const [text, setText] = useState('');
  const [parseErrors, setParseErrors] = useState<WsDiagnostic[]>([]);
  const [textRuleCount, setTextRuleCount] = useState(0);

  const divRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const blocklyRef = useRef<any>(null);
  const workspaceRef = useRef<any>(null);
  const partIdRef = useRef<string | null>(selectedPart?.id ?? null);
  const saveNameRef = useRef('');
  const templatesRef = useRef(templates);

  /** The rules being edited in THIS mode segment (null = untouched). */
  const draftRef = useRef<WeildCodeRule[] | null>(null);
  /** Advanced rules neither view can show — re-applied untouched. */
  const preservedRef = useRef<WeildCodeRule[]>([]);
  /** Positional id pool so text round trips keep stable ids. */
  const idHintsRef = useRef<{ ruleIds: string[]; actionIds: string[] }>({ ruleIds: [], actionIds: [] });
  /** Apply-once guard (reset by each fresh Blockly boot). */
  const appliedRef = useRef(false);
  const applyRef = useRef<() => void>(() => {});

  // Keep mirrors current (refs are written from effects, never during render).
  useEffect(() => { saveNameRef.current = saveName; }, [saveName]);
  useEffect(() => { templatesRef.current = templates; }, [templates]);
  useEffect(() => {
    try { localStorage.setItem(VIEW_KEY, view); } catch { /* private mode */ }
  }, [view]);

  // ── Snapshot: pull the OPEN view's state into the draft ──
  // Blocks view compiles the live workspace; text view's debounced
  // parser already keeps the draft current. Never writes the store.
  const snapshotToDraft = useCallback(() => {
    const ws = workspaceRef.current;
    if (ws) {
      const { rules, preservedRuleIds, warnings } = compileWorkspace(ws);
      for (const w of warnings) addConsoleMessage('warn', `[Code] ${w}`);
      preservedRef.current = preservedRef.current.filter((r) => preservedRuleIds.includes(r.id));
      draftRef.current = rules;
      idHintsRef.current = collectIds(rules);
    }
  }, [addConsoleMessage]);

  // ── Apply: write the draft (＋ preserved rules) to the store ──
  const applyNow = useCallback(() => {
    if (appliedRef.current) return;
    appliedRef.current = true;
    const draft = draftRef.current;
    if (draft === null) return; // untouched: nothing to write

    const store = useStudioStore.getState();
    const all = [...draft, ...preservedRef.current];
    let changed = 0;

    if (mode === 'object') {
      const partId = partIdRef.current;
      if (!partId) return;
      const part = store.objects.get(partId);
      const existing = part && isPart(part) ? (part.rules || []) : [];
      const keep = new Set(all.map((r) => r.id));
      for (const r of existing) {
        if (!keep.has(r.id)) { store.removeRule(partId, r.id); changed++; }
      }
      for (const r of all) {
        const old = existing.find((e) => e.id === r.id);
        if (old) {
          if (JSON.stringify(old) !== JSON.stringify(r)) { store.updateRule(partId, r.id, r); changed++; }
        } else {
          store.addRule(partId, r); changed++;
        }
      }
    } else {
      const existing = store.gameRules;
      const keep = new Set(all.map((r) => r.id));
      for (const r of existing) {
        if (!keep.has(r.id)) { store.removeGameRule(r.id); changed++; }
      }
      for (const r of all) {
        const old = existing.find((e) => e.id === r.id);
        if (old) {
          if (JSON.stringify(old) !== JSON.stringify(r)) { store.updateGameRule(r.id, r); changed++; }
        } else {
          store.addGameRule(r); changed++;
        }
      }
    }

    if (changed > 0) {
      const kept = preservedRef.current.length ? `, ${preservedRef.current.length} advanced rule(s) kept` : '';
      addConsoleMessage('success', `[Code] Applied ${all.length} rule(s)${kept}.`);
    }
  }, [mode, addConsoleMessage]);

  useEffect(() => { applyRef.current = applyNow; }, [applyNow]);

  /** Unmount: snapshot whatever is open, then apply it. */
  useEffect(() => () => {
    try { snapshotToDraft(); } catch { /* keep the dialog closable */ }
    try { applyRef.current(); } catch { /* keep the dialog closable */ }
  }, [snapshotToDraft]);

  // ── Seed the text view from the current rules (fresh store read) ──
  const seedText = useCallback((m: 'object' | 'game') => {
    const source = draftRef.current ?? storeRulesFor(m, partIdRef.current);
    const { editable, preserved, upgraded } = splitAdvanced(source);
    if (draftRef.current === null) {
      preservedRef.current = preserved;
      draftRef.current = editable;
    }
    const emitted = emitWeildScript(editable);
    idHintsRef.current = { ruleIds: emitted.ruleIds, actionIds: emitted.actionIds };
    setText(emitted.code);
    setParseErrors([]);
    setTextRuleCount(editable.length);
    if (upgraded > 0) {
      addConsoleMessage('success', `[Code] Converted ${upgraded} advanced rule(s) to WeildScript.`);
    }
  }, [addConsoleMessage]);

  // ── Live parse while typing (debounced) ──
  useEffect(() => {
    if (view !== 'text') return;
    const t = setTimeout(() => {
      const res = parseWeildScript(text, idHintsRef.current);
      setParseErrors(res.errors);
      setTextRuleCount(res.rules.length);
      draftRef.current = res.rules;
      idHintsRef.current = collectIds(res.rules);
    }, 250);
    return () => clearTimeout(t);
  }, [text, view]);

  // ── Boot the Blockly workspace (blocks view only) ──
  useEffect(() => {
    if (view !== 'blocks') return;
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
      } catch {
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

      // Load the rules: the draft if the user already edited something
      // (e.g. switched Text → Blocks), otherwise fresh from the store.
      let rules = draftRef.current;
      if (rules === null) {
        const { editable, preserved, upgraded } = splitAdvanced(storeRulesFor(mode, partIdRef.current));
        preservedRef.current = preserved;
        rules = editable;
        if (upgraded > 0) {
          addConsoleMessage('success', `[Code] Converted ${upgraded} advanced rule(s) to blocks you can now edit.`);
        }
      }

      const { xml, ruleIds } = decompileRulesToXml(rules);
      try {
        Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(xml), ws);
        const tops: any[] = ws.getTopBlocks(true);
        tops.forEach((b, i) => {
          if (ruleIds[i] != null) (b as any).wbRuleId = ruleIds[i];
          const r = rules![i];
          if (r && (b.type || '').startsWith(TRIGGER_PREFIX)) tagActionIds(b.getNextBlock(), r.actions || []);
        });
      } catch {
        addConsoleMessage('warn', '[Code] Some rules could not be shown as blocks. They were not changed.');
      }

      if (!disposed) setReady(true);
    })();

    return () => {
      disposed = true;
      // Snapshot the workspace into the DRAFT so switching views (and a
      // later close) never loses an edit. The store is only written on
      // close / mode switch / unmount.
      try { snapshotToDraft(); } catch { /* keep the dialog closable */ }
      try { ws?.dispose(); } catch { /* already gone */ }
      workspaceRef.current = null;
      setReady(false);
    };
  }, [mode, view]);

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

  // ── Toolbox refresh: search + templates (blocks view) ──
  useEffect(() => {
    const ws = workspaceRef.current;
    const Blockly = blocklyRef.current;
    if (!ws || !Blockly || !ready || view !== 'blocks') return;
    try {
      ws.updateToolbox(Blockly.utils.xml.textToDom(buildToolboxXml(mode, search, templates)));
    } catch { /* toolbox refresh is best-effort */ }
  }, [search, templates, mode, ready, view]);

  // ── Close handlers ──
  const close = useCallback(() => {
    if (view === 'text' && parseErrors.length > 0 && !confirmClose) {
      setConfirmClose(true); // show the "errors will be skipped" banner
      return;
    }
    try { snapshotToDraft(); } catch { /* ignore */ }
    try { applyRef.current(); } catch { /* ignore */ }
    onClose();
  }, [onClose, view, parseErrors, confirmClose, snapshotToDraft]);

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
    try { snapshotToDraft(); } catch { /* ignore */ }
    try { applyRef.current(); } catch { /* ignore */ }
    draftRef.current = null;
    preservedRef.current = [];
    idHintsRef.current = { ruleIds: [], actionIds: [] };
    setFailed(false);
    setConfirmClose(false);
    setMode(m);
    if (view === 'text') seedText(m);
  };

  const switchView = (v: 'blocks' | 'text') => {
    if (v === view) return;
    setConfirmClose(false);
    if (v === 'text') {
      // Pull the live workspace into the draft, then write the text.
      try { snapshotToDraft(); } catch { /* ignore */ }
      seedText(mode);
    } else {
      // Leaving text: parse once more so the draft is current.
      const res = parseWeildScript(text, idHintsRef.current);
      draftRef.current = res.rules;
      if (res.errors.length > 0) {
        addConsoleMessage('warn', `[Code] ${res.errors.length} line(s) could not be read and were skipped.`);
      }
    }
    setView(v);
  };

  // ── Text editor helpers ──
  const errorLines = useMemo(() => new Set(parseErrors.map((e) => e.line)), [parseErrors]);
  const highlighted = useMemo(
    () => (view === 'text' ? highlightWeildScript(text, errorLines) : ''),
    [text, errorLines, view],
  );
  const lineCount = useMemo(() => text.split('\n').length, [text]);

  const syncScroll = useCallback(() => {
    const ta = taRef.current;
    if (!ta) return;
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop;
      preRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
  }, []);

  const onTextKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;
    const insert = (s: string) => {
      e.preventDefault();
      const before = ta.value.slice(0, ta.selectionStart);
      const after = ta.value.slice(ta.selectionEnd);
      const next = before + s + after;
      setText(next);
      requestAnimationFrame(() => {
        const pos = before.length + s.length;
        ta.setSelectionRange(pos, pos);
      });
    };
    if (e.key === 'Tab') {
      insert('  ');
      return;
    }
    if (e.key === 'Enter') {
      const before = ta.value.slice(0, ta.selectionStart);
      const lineStart = before.lastIndexOf('\n') + 1;
      const line = before.slice(lineStart);
      const indent = (line.match(/^[ \t]*/) ?? [''])[0];
      const opens = /:\s*$/.test(line) ? '  ' : '';
      insert('\n' + indent + opens);
      return;
    }
  }, []);

  /** Insert a custom-rule snippet at the cursor (text view). */
  const insertTemplate = (tpl: CustomTemplate) => {
    const ta = taRef.current;
    const snippet = emitRuleSnippet(tpl.rule);
    if (!ta) {
      setText(text + (text.endsWith('\n') || text === '' ? '' : '\n\n') + snippet + '\n');
      return;
    }
    const pos = ta.selectionStart ?? text.length;
    const before = text.slice(0, pos);
    const after = text.slice(pos);
    const lead = before === '' || before.endsWith('\n') ? '' : '\n';
    const block = lead + snippet + '\n';
    setText(before + block + after);
    requestAnimationFrame(() => {
      const p = (before + block).length;
      ta.setSelectionRange(p, p);
      ta.focus();
    });
    setShowCustom(false);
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

  const ruleCount = view === 'text' ? textRuleCount
    : mode === 'object' ? (selectedPart?.rules?.length ?? 0) : gameRules.length;

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="bg-[#141b2d] border border-white/10 rounded-xl shadow-2xl w-full max-w-6xl h-[85vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-2.5 border-b border-white/10 bg-white/[0.02]">
          <Code className="w-4 h-4 text-indigo-400" />
          <h3 className="text-sm font-semibold text-white/90">Code</h3>

          {/* Mode toggle (what am I editing) */}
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

          {/* View toggle (how am I editing it) */}
          <div className="flex rounded-lg overflow-hidden border border-white/10 text-[10px]">
            <button
              onClick={() => switchView('blocks')}
              className={`px-2.5 py-1 flex items-center gap-1.5 transition-colors ${view === 'blocks' ? 'bg-indigo-500/30 text-indigo-300' : 'bg-white/5 text-white/50 hover:bg-white/10'}`}
              title="Snap coding blocks together"
            >
              <BlocksIcon className="w-3 h-3" /> Blocks
            </button>
            <button
              onClick={() => switchView('text')}
              className={`px-2.5 py-1 flex items-center gap-1.5 transition-colors ${view === 'text' ? 'bg-emerald-500/25 text-emerald-300' : 'bg-white/5 text-white/50 hover:bg-white/10'}`}
              title="Write the rules as WeildScript text"
            >
              <FileCode2 className="w-3 h-3" /> Text
            </button>
          </div>

          <div className="flex-1" />

          {/* Search (blocks view) */}
          {view === 'blocks' && (
            <div className="relative">
              <Search className="w-3 h-3 text-white/30 absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search blocks..."
                className="h-7 w-52 text-[11px] bg-white/5 border border-white/10 text-white pl-7 pr-2 rounded-md focus:outline-none focus:border-indigo-400/40"
              />
            </div>
          )}

          {/* Cheat sheet (text view) */}
          {view === 'text' && (
            <button
              onClick={() => setShowSheet((s) => !s)}
              className={`flex items-center gap-1 text-[10px] px-2 py-1 rounded border transition-colors ${showSheet ? 'bg-amber-500/20 text-amber-300 border-amber-500/30' : 'bg-white/5 text-white/60 border-white/10 hover:bg-white/10'}`}
              title="Show the WeildScript cheat sheet"
            >
              <BookOpen className="w-3 h-3" /> Cheat sheet
            </button>
          )}

          {/* Custom rules manager */}
          <div className="relative">
            <button
              onClick={() => setShowCustom((s) => !s)}
              className={`flex items-center gap-1 text-[10px] px-2 py-1 rounded border transition-colors ${showCustom ? 'bg-lime-500/20 text-lime-300 border-lime-500/30' : 'bg-white/5 text-white/60 border-white/10 hover:bg-white/10'}`}
              title={view === 'text' ? 'Click a saved rule to insert it as text' : 'Save a stack as a custom rule, or delete saved ones'}
            >
              <Sparkles className="w-3 h-3" /> Custom rules ({templates.length})
            </button>
            {showCustom && (
              <div className="absolute right-0 top-8 z-10 w-72 p-3 rounded-lg bg-[#1a2236] border border-white/10 shadow-xl space-y-2">
                <p className="text-[10px] text-white/50 leading-relaxed">
                  {view === 'text'
                    ? 'Click a saved rule to insert it at the cursor.'
                    : <>Right click a trigger block and pick <span className="text-lime-300">Save as custom rule</span> (or click a stack, then the button below). Saved rules appear in the Custom Rules category.</>}
                </p>
                {view === 'blocks' && (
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
                )}
                <div className="max-h-40 overflow-y-auto studio-panel space-y-1">
                  {templates.length === 0 && <p className="text-[10px] text-white/25 py-1">No custom rules yet.</p>}
                  {templates.map((t) => (
                    <div key={t.id} className="flex items-center gap-1.5 px-2 py-1 bg-white/5 rounded">
                      <Sparkles className="w-3 h-3 text-lime-400/70 shrink-0" />
                      <button
                        className="text-[10px] text-white/70 flex-1 truncate text-left hover:text-lime-300"
                        title={view === 'text' ? 'Insert as WeildScript text' : 'Drag it from the Custom Rules category'}
                        onClick={() => { if (view === 'text') insertTemplate(t); }}
                      >
                        {t.name}
                      </button>
                      <button onClick={() => deleteTemplate(t.id)} className="text-white/30 hover:text-red-400" title="Delete custom rule">
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <button onClick={close} className="text-white/40 hover:text-white" title="Close (applies your rules)">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Context bar */}
        <div className="px-3 py-1.5 border-b border-white/5 flex items-center gap-2 text-[10px] text-white/40">
          {mode === 'object'
            ? <>Editing rules on <span className="text-indigo-300">{selectedPart?.name ?? 'no part'}</span></>
            : <>Editing <span className="text-pink-300">game rules</span>. They fire for every player (join, leave, chat).</>}
          <span className="ml-auto">
            {view === 'text'
              ? 'Type WeildScript. Changes apply when you close the editor.'
              : 'Drag blocks from the left. Changes apply when you close the editor.'}
          </span>
          <span className={view === 'text' && parseErrors.length > 0 ? 'text-red-400 font-semibold' : ''}>
            {view === 'text' && parseErrors.length > 0
              ? `${parseErrors.length} error${parseErrors.length === 1 ? '' : 's'}`
              : `${ruleCount} rule(s)`}
          </span>
        </div>

        {/* ═══ Editor body ═══ */}
        {view === 'text' ? (
          <div className="flex-1 min-h-0 flex">
            <div className="flex-1 min-w-0 flex flex-col">
              <div className="flex-1 min-h-0 flex bg-[#101828]">
                {/* Line numbers */}
                <div ref={gutterRef} className="ws-editor ws-gutter shrink-0 overflow-hidden py-3 pl-3 pr-2 border-r border-white/5 bg-black/20 select-none">
                  {Array.from({ length: lineCount }, (_, i) => (
                    <span key={i} className={`ws-ln ${errorLines.has(i + 1) ? 'ws-gutter-err' : ''}`}>{i + 1}</span>
                  ))}
                </div>
                {/* Highlight + textarea overlay */}
                <div className="relative flex-1 min-w-0">
                  <pre
                    ref={preRef}
                    aria-hidden
                    className="ws-editor absolute inset-0 m-0 overflow-hidden py-3 pl-3 pointer-events-none"
                    dangerouslySetInnerHTML={{ __html: highlighted + '\n' }}
                  />
                  <textarea
                    ref={taRef}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onScroll={syncScroll}
                    onKeyDown={onTextKeyDown}
                    spellCheck={false}
                    wrap="off"
                    placeholder={'when clicked:\n  change color to "#ff0000"\n  play sound pop volume 0.5'}
                    className="ws-editor absolute inset-0 w-full h-full resize-none bg-transparent text-transparent caret-amber-300 outline-none py-3 pl-3 selection:bg-indigo-500/30 placeholder:text-white/15"
                  />
                </div>
              </div>

              {/* Error panel */}
              {parseErrors.length > 0 && (
                <div className="shrink-0 max-h-36 overflow-y-auto studio-panel border-t border-red-500/20 bg-red-950/20 px-3 py-2 space-y-1">
                  {parseErrors.map((e, i) => (
                    <div key={i} className="flex items-start gap-2 text-[11px] leading-snug">
                      <span className="text-red-400 font-mono shrink-0">Line {e.line}</span>
                      <span className="text-red-200/80">{e.message}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Close-anyway confirm */}
              {confirmClose && (
                <div className="shrink-0 border-t border-amber-500/30 bg-amber-950/40 px-3 py-2.5 flex items-center gap-3">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <p className="text-[11px] text-amber-200/90 flex-1 leading-snug">
                    Your script has {parseErrors.length} line{parseErrors.length === 1 ? '' : 's'} it can&apos;t read.
                    Closing now applies the rules that DID parse and skips the rest.
                  </p>
                  <button onClick={() => setConfirmClose(false)} className="text-[11px] px-2.5 py-1.5 rounded-md bg-white/10 hover:bg-white/20 text-white/80 shrink-0">
                    <CornerDownLeft className="w-3 h-3 inline mr-1" />Keep editing
                  </button>
                  <button
                    onClick={() => {
                      setConfirmClose(false);
                      try { applyRef.current(); } catch { /* ignore */ }
                      onClose();
                    }}
                    className="text-[11px] px-2.5 py-1.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/30 shrink-0"
                  >
                    Close anyway
                  </button>
                </div>
              )}
            </div>

            {/* Cheat sheet */}
            {showSheet && (
              <aside className="w-80 shrink-0 border-l border-white/10 bg-[#10182a] flex flex-col min-h-0">
                <div className="px-3 py-2 border-b border-white/10 flex items-center gap-2">
                  <BookOpen className="w-3.5 h-3.5 text-amber-300" />
                  <span className="text-[11px] font-semibold text-white/80">WeildScript cheat sheet</span>
                  <button onClick={() => setShowSheet(false)} className="ml-auto text-white/40 hover:text-white" title="Hide">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto studio-panel p-3 space-y-4">
                  {WS_CHEATSHEET.map((section) => (
                    <div key={section.title}>
                      <h4 className="text-[10px] uppercase tracking-wide text-white/40 mb-1.5 font-semibold">{section.title}</h4>
                      <div className="space-y-1.5">
                        {section.items.map((item, i) => (
                          <div key={i} className="rounded-md bg-black/30 border border-white/5 p-2">
                            <pre className="ws-editor text-[11px] leading-[17px] whitespace-pre overflow-x-auto text-emerald-200/90">{item.code}</pre>
                            {item.note && <p className="text-[10px] text-white/40 mt-1 leading-snug">{item.note}</p>}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </aside>
            )}
          </div>
        ) : (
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
                <div className="flex flex-col items-center gap-3 text-center">
                  <div className="flex items-center gap-2 text-amber-300 text-xs">
                    <AlertTriangle className="w-4 h-4" /> The block editor could not load.
                  </div>
                  <button
                    onClick={() => switchView('text')}
                    className="text-[11px] px-3 py-1.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/30"
                  >
                    <FileCode2 className="w-3 h-3 inline mr-1" />Write it as text instead
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
