'use client';

// ═══════════════════════════════════════════════════════════════════
// WeildBuild, CODE EDITOR (v7, built in-house, no Blockly)
// ═══════════════════════════════════════════════════════════════════
// The old editor embedded Google's Blockly ("Google's style", buggy,
// fought the platform's look). This one is OURS:
//
//   ┌────────────┬──────────────────────────────────────────────┐
//   │ SEARCH     │  ⚡ When this is clicked            (trigger) │
//   ├────────────┤     🔀 If player health < 50                  │
//   │ Events     │        Then: [Kill player ▾]…                 │
//   │ Control    │        Else: [Print message]…                 │
//   │ Motion     │     ⏱ Wait 1 s                                │
//   │ Looks      │  ⚡ On timer …                                 │
//   │ Properties │                                               │
//   │ Players    │  (drag blocks, snap, done)                    │
//   │ Variables  │                                               │
//   │ Custom     │                                               │
//   └────────────┴──────────────────────────────────────────────┘
//
// • Roblox-style vertical stacks: a rule = one trigger hat + a column of
//   action blocks. if/else, repeat and tell_object open nested columns.
// • It edits the WeildCodeRule JSON DIRECTLY, the exact model the
//   engine runs and projects save, so nothing is lost in a compile step
//   and old rules open unchanged (advanced text rules are kept as-is).
// • Drag & drop (HTML5) + ↑/↓/⧉/🗑 buttons on every block, so nothing
//   can get stuck.
// • Params render INLINE per type: numbers, text (with a {var} mode),
//   dropdowns, colors, xyz (with per-axis ±), target selectors and the
//   fully customizable IF operands (number / text / variable / player
//   stat / part property on either side).
// • Custom rules: save any rule as a template (this device, same store
//   key the old editor used) and drag it back any time.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Code, Search, X, Box, Users, Sparkles, Trash2, Save, Zap, Copy,
  ChevronUp, ChevronDown, Power, GripVertical, Braces,
} from 'lucide-react';
import { useStudioStore, isPart, StudioPart } from '@/lib/studio-store';
import {
  WeildCodeRule,
  WeildCodeAction,
  TriggerType,
  ActionType,
  TRIGGER_DEFINITIONS,
  ACTION_DEFINITIONS,
  OperandSpec,
} from '@/lib/weildcode-types';
import { WeluCodeEditor } from './WeluCodeEditor';
import {
  CATEGORIES,
  ACTION_CATEGORY,
  buildActionCatalog,
  buildTriggerCatalog,
  makeRule,
  makeAction,
  cloneRuleWithNewIds,
  newId,
  operandSummary,
  operandForSource,
  COLOR_SWATCHES,
  BUILTIN_TEXT_VARS,
  CustomTemplate,
  CUSTOM_TEMPLATES_KEY,
} from '@/lib/wb-block-editor';

// ─── Draft tree helpers ─────────────────────────────────────────────
// A container id names ONE action list: `${ruleId}:main` (the rule's
// actions), `${ruleId}:${actionId}:children` (repeat/if-then/...) or
// `${ruleId}:${actionId}:else` (if_condition's else column).

interface DragPayload {
  kind: 'new' | 'move' | 'template';
  actionType?: ActionType;
  triggerType?: TriggerType;
  templateId?: string;
  actionId?: string;
  fromContainer?: string;
}

function deepCloneRules(rules: WeildCodeRule[]): WeildCodeRule[] {
  return JSON.parse(JSON.stringify(rules));
}

function findActionById(actions: WeildCodeAction[], id: string): WeildCodeAction | null {
  for (const a of actions) {
    if (a.id === id) return a;
    if (a.children) { const f = findActionById(a.children, id); if (f) return f; }
    if (a.elseChildren) { const f = findActionById(a.elseChildren, id); if (f) return f; }
  }
  return null;
}

function getContainer(rule: WeildCodeRule, containerId: string): WeildCodeAction[] | null {
  if (containerId === `${rule.id}:main`) return rule.actions;
  const parts = containerId.split(':');
  if (parts.length !== 3) return null;
  const [, actionId, kind] = parts;
  const action = findActionById(rule.actions, actionId);
  if (!action) return null;
  if (kind === 'children') {
    if (!action.children) action.children = [];
    return action.children;
  }
  if (kind === 'else') {
    if (!action.elseChildren) action.elseChildren = [];
    return action.elseChildren;
  }
  return null;
}

function removeFromContainer(container: WeildCodeAction[], actionId: string): boolean {
  const i = container.findIndex((a) => a.id === actionId);
  if (i >= 0) { container.splice(i, 1); return true; }
  for (const a of container) {
    if (a.children && removeFromContainer(a.children, actionId)) return true;
    if (a.elseChildren && removeFromContainer(a.elseChildren, actionId)) return true;
  }
  return false;
}

/** The variables offered by the {var} picker: globals + this part's + built-ins. */
function variableNamesFor(part: StudioPart | null, includeBuiltins: boolean): string[] {
  const names = new Set<string>();
  const state = useStudioStore.getState();
  for (const n of Object.keys(state.globalVariables || {})) names.add(n);
  if (part?.objectVariables) for (const n of Object.keys(part.objectVariables)) names.add(n);
  const list = Array.from(names).sort();
  return includeBuiltins ? [...BUILTIN_TEXT_VARS, ...list] : list;
}

// ─── Small param widgets ────────────────────────────────────────────

const inputCls = 'h-6 bg-white/[0.06] border border-white/15 rounded px-1.5 text-[11px] text-white/90 focus:outline-none focus:border-white/40 min-w-0';
const labelCls = 'text-[9px] uppercase tracking-wide text-white/35 font-semibold';
const selectCls = `${inputCls} cursor-pointer [&>option]:bg-[#1a2236]`;

function NumParam({ value, onChange, fallback }: { value: any; onChange: (v: any) => void; fallback?: string }) {
  return (
    <input
      type="number"
      value={value ?? ''}
      placeholder={fallback ?? '0'}
      onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
      className={`${inputCls} w-16`}
    />
  );
}

function TextParam({ value, onChange, placeholder }: { value: any; onChange: (v: any) => void; placeholder?: string }) {
  return (
    <input
      value={value ?? ''}
      placeholder={placeholder ?? ''}
      onChange={(e) => onChange(e.target.value)}
      className={`${inputCls} w-32`}
    />
  );
}

function SelectParam({ value, onChange, options }: { value: any; onChange: (v: any) => void; options: { label: string; value: string }[] }) {
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value)} className={selectCls}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

function BoolParam({ value, onChange }: { value: any; onChange: (v: any) => void }) {
  const on = value !== false;
  return (
    <button
      type="button"
      onClick={() => onChange(!on)}
      className={`h-6 px-2 rounded text-[10px] font-bold border transition-colors ${on ? 'bg-emerald-500/25 text-emerald-300 border-emerald-400/40' : 'bg-white/5 text-white/40 border-white/15'}`}
    >
      {on ? 'ON' : 'OFF'}
    </button>
  );
}

function ColorParam({ value, onChange }: { value: any; onChange: (v: any) => void }) {
  const v = typeof value === 'string' && value.startsWith('#') ? value : '#ffffff';
  return (
    <span className="inline-flex items-center gap-1">
      <input type="color" value={v} onChange={(e) => onChange(e.target.value)} className="h-6 w-8 rounded border border-white/15 bg-transparent cursor-pointer p-0.5" />
      <select value={COLOR_SWATCHES.some(([c]) => c === v) ? v : ''} onChange={(e) => e.target.value && onChange(e.target.value)} className={`${selectCls} w-24`}>
        <option value="">Custom…</option>
        {COLOR_SWATCHES.map(([c, l]) => <option key={c} value={c}>{l}</option>)}
      </select>
    </span>
  );
}

function Vec3Param({ value, onChange, relative }: { value: any; onChange: (v: any) => void; relative?: boolean }) {
  const v = value && typeof value === 'object' ? value : { x: 0, y: 0, z: 0 };
  const axis = (k: 'x' | 'y' | 'z') => (
    <span key={k} className="inline-flex items-center gap-0.5">
      {relative && (
        <button
          type="button"
          title={`${k}: relative (add to current) or absolute`}
          onClick={() => onChange({ ...v, [`relative${k.toUpperCase()}`]: !v[`relative${k.toUpperCase()}`] })}
          className={`w-4 h-4 rounded-sm text-[8px] font-black border ${v[`relative${k.toUpperCase()}`] ? 'bg-amber-500/40 text-amber-200 border-amber-400/50' : 'bg-white/5 text-white/30 border-white/15'}`}
        >
          ±
        </button>
      )}
      <input
        type="number"
        value={v[k] ?? 0}
        onChange={(e) => onChange({ ...v, [k]: e.target.value === '' ? 0 : Number(e.target.value) })}
        className={`${inputCls} w-14`}
        aria-label={k}
      />
    </span>
  );
  return <span className="inline-flex items-center gap-1.5">{axis('x')}{axis('y')}{axis('z')}</span>;
}

/** One IF operand: source dropdown + the fitting value control. */
function OperandParam({ value, onChange, part }: { value: any; onChange: (v: any) => void; part: StudioPart | null }) {
  const op: OperandSpec = value && typeof value === 'object' ? value : { source: 'number', value: '0' };
  return (
    <span className="inline-flex items-center gap-1 flex-wrap">
      <select
        value={op.source}
        onChange={(e) => onChange(operandForSource(op, e.target.value as OperandSpec['source']))}
        className={selectCls}
        title="Where this side of the comparison comes from"
      >
        <option value="number">Number…</option>
        <option value="text">Text…</option>
        <option value="variable">Variable…</option>
        <option value="player">Player…</option>
        <option value="part">Part property…</option>
      </select>
      {op.source === 'number' && (
        <input value={op.value ?? ''} onChange={(e) => onChange({ ...op, value: e.target.value })} className={`${inputCls} w-16`} placeholder="0" />
      )}
      {op.source === 'text' && (
        <input value={op.value ?? ''} onChange={(e) => onChange({ ...op, value: e.target.value })} className={`${inputCls} w-24`} placeholder="text" />
      )}
      {op.source === 'variable' && (
        <input
          value={op.value ?? ''}
          onChange={(e) => onChange({ ...op, value: e.target.value })}
          list="wb-var-list-if"
          className={`${inputCls} w-24`}
          placeholder="name"
        />
      )}
      {op.source === 'player' && (
        <select value={op.stat ?? 'health'} onChange={(e) => onChange({ ...op, stat: e.target.value as any })} className={selectCls}>
          <option value="health">health</option>
          <option value="maxHealth">max health</option>
          <option value="speed">speed</option>
          <option value="username">username</option>
        </select>
      )}
      {op.source === 'part' && (
        <span className="inline-flex items-center gap-1">
          <input
            value={op.value ?? ''}
            onChange={(e) => onChange({ ...op, value: e.target.value })}
            className={`${inputCls} w-20`}
            placeholder="this part"
            title="Part name (blank = this part)"
          />
          <span className="text-white/30 text-[10px]">&rsquo;s</span>
          <select value={op.prop ?? 'x'} onChange={(e) => onChange({ ...op, prop: e.target.value as any })} className={selectCls}>
            <option value="x">x</option>
            <option value="y">y</option>
            <option value="z">z</option>
            <option value="sizeX">size x</option>
            <option value="sizeY">size y</option>
            <option value="sizeZ">size z</option>
            <option value="anchored">anchored</option>
            <option value="canCollide">can collide</option>
            <option value="transparency">transparency</option>
            <option value="reflectance">reflectance</option>
            <option value="color">color</option>
            <option value="material">material</option>
            <option value="name">name</option>
            <option value="mass">mass</option>
          </select>
        </span>
      )}
      {/* datalist shared by variable operands */}
      <datalist id="wb-var-list-if">
        {variableNamesFor(part, false).map((n) => <option key={n} value={n} />)}
      </datalist>
    </span>
  );
}

/** A number/text param with a {var} mode: literal → variable → math expression. */
function ValueParam({ value, onChange, kind, part }: {
  value: any;
  onChange: (v: any) => void;
  kind: 'number' | 'string';
  part: StudioPart | null;
}) {
  const isVar = value && typeof value === 'object' && typeof value.__wb_var === 'string';
  const isExpr = value && typeof value === 'object' && typeof value.__wb_expr === 'string';
  const mode: 'lit' | 'var' | 'expr' = isVar ? 'var' : isExpr ? 'expr' : 'lit';

  return (
    <span className="inline-flex items-center gap-1">
      {mode === 'lit' && (kind === 'number'
        ? <NumParam value={value} onChange={onChange} />
        : <TextParam value={value} onChange={onChange} />)}
      {mode === 'var' && (
        <input
          value={value.__wb_var}
          onChange={(e) => onChange({ __wb_var: e.target.value })}
          list="wb-var-list-values"
          className={`${inputCls} w-24`}
          placeholder="variable"
          title="Which variable to read"
        />
      )}
      {mode === 'expr' && (
        <input
          value={value.__wb_expr}
          onChange={(e) => onChange({ __wb_expr: e.target.value })}
          className={`${inputCls} w-28 font-mono`}
          placeholder="a + b"
          title="A math expression (variables by name)"
        />
      )}
      <button
        type="button"
        title={mode === 'lit' ? 'Use a variable' : mode === 'var' ? 'Use a math expression' : 'Type a value'}
        onClick={() => {
          if (mode === 'lit') onChange({ __wb_var: '' });
          else if (mode === 'var') onChange({ __wb_expr: String(value.__wb_var ?? '') + ' + 1' });
          else onChange(kind === 'number' ? 0 : '');
        }}
        className={`h-5 w-5 grid place-items-center rounded border ${mode !== 'lit' ? 'bg-indigo-500/30 text-indigo-300 border-indigo-400/40' : 'bg-white/5 text-white/35 border-white/15 hover:text-white/70'}`}
      >
        <Braces className="w-3 h-3" />
      </button>
      <datalist id="wb-var-list-values">
        {variableNamesFor(part, kind === 'string').map((n) => <option key={n} value={n} />)}
      </datalist>
    </span>
  );
}

/** Renders one action/trigger param by its definition. */
function ParamEditor({ def, value, onChange, part }: {
  def: { key: string; label: string; type: string; options?: { label: string; value: string }[]; default?: any };
  value: any;
  onChange: (v: any) => void;
  part: StudioPart | null;
}) {
  // The player-target name input only shows when a username is targeted.
  if (def.key === 'playerName') return null;
  return (
    <label className="inline-flex items-center gap-1.5">
      <span className={labelCls}>{def.label}</span>
      {def.type === 'number' && <ValueParam value={value} onChange={onChange} kind="number" part={part} />}
      {def.type === 'string' && <ValueParam value={value} onChange={onChange} kind="string" part={part} />}
      {def.type === 'select' && <SelectParam value={value ?? def.default} onChange={onChange} options={def.options ?? []} />}
      {def.type === 'boolean' && <BoolParam value={value ?? def.default} onChange={onChange} />}
      {def.type === 'color' && <ColorParam value={value ?? def.default} onChange={onChange} />}
      {def.type === 'vector3' && <Vec3Param value={value ?? def.default} onChange={onChange} />}
      {def.type === 'vector3_relative' && <Vec3Param value={value ?? def.default} onChange={onChange} relative />}
      {def.type === 'operand' && <OperandParam value={value ?? def.default} onChange={onChange} part={part} />}
    </label>
  );
}

// ─── The dialog ─────────────────────────────────────────────────────

export function CodeEditorDialog({ onClose }: { onClose: () => void }) {
  const selectedIds = useStudioStore((s) => s.selectedIds);
  const objects = useStudioStore((s) => s.objects);
  const addConsoleMessage = useStudioStore((s) => s.addConsoleMessage);

  const selectedPart = useMemo(() => {
    for (const id of selectedIds) {
      const o = objects.get(id);
      if (o && isPart(o)) return o;
    }
    return null;
  }, [selectedIds, objects]);

  const [mode, setMode] = useState<'object' | 'game' | 'welu'>(() => (selectedPart ? 'object' : 'game'));
  const [search, setSearch] = useState('');
  const [showCustom, setShowCustom] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [templates, setTemplates] = useState<CustomTemplate[]>(() => {
    try {
      const raw = localStorage.getItem(CUSTOM_TEMPLATES_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  });

  // The working copy. Loaded on open / mode switch; written back on close.
  const [draft, setDraft] = useState<WeildCodeRule[]>([]);
  const [activeRuleId, setActiveRuleId] = useState<string | null>(null);
  const draftRef = useRef<WeildCodeRule[]>([]);
  const activeRuleIdRef = useRef<string | null>(null);
  const partIdRef = useRef<string | null>(selectedPart?.id ?? null);
  const appliedRef = useRef(false);
  const dragRef = useRef<DragPayload | null>(null);

  useEffect(() => { draftRef.current = draft; }, [draft]);
  useEffect(() => { activeRuleIdRef.current = activeRuleId; }, [activeRuleId]);

  // ── Load the draft for the current mode ──
  useEffect(() => {
    const store = useStudioStore.getState();
    const source: WeildCodeRule[] = mode === 'welu'
      ? []
      : mode === 'object' && partIdRef.current
        ? ((store.objects.get(partIdRef.current) as any)?.rules ?? [])
        : (store.gameRules ?? []);
    setDraft(deepCloneRules(source));
    setActiveRuleId(source.length > 0 ? source[source.length - 1].id : null);
    appliedRef.current = false;
  }, [mode]);

  // ── Write the draft back to the store (close / mode switch) ──
  const applyDraft = useCallback(() => {
    if (appliedRef.current) return;
    appliedRef.current = true;
    if (mode === 'welu') return; // the WeLua tab manages its own scripts
    const store = useStudioStore.getState();
    const rules = draftRef.current;
    if (mode === 'object') {
      const partId = partIdRef.current;
      if (!partId) return;
      const part = store.objects.get(partId);
      const existing = part && isPart(part) ? (part.rules || []) : [];
      const keep = new Set(rules.map((r) => r.id));
      for (const r of existing) if (!keep.has(r.id)) store.removeRule(partId, r.id);
      for (const r of rules) {
        const old = existing.find((e) => e.id === r.id);
        if (old) {
          if (JSON.stringify(old) !== JSON.stringify(r)) store.updateRule(partId, r.id, r);
        } else {
          store.addRule(partId, r);
        }
      }
    } else {
      const existing = store.gameRules;
      const keep = new Set(rules.map((r) => r.id));
      for (const r of existing) if (!keep.has(r.id)) store.removeGameRule(r.id);
      for (const r of rules) {
        const old = existing.find((e) => e.id === r.id);
        if (old) {
          if (JSON.stringify(old) !== JSON.stringify(r)) store.updateGameRule(r.id, r);
        } else {
          store.addGameRule(r);
        }
      }
    }
    if (rules.length > 0) addConsoleMessage('success', `[Code] Applied ${rules.length} rule(s).`);
  }, [mode, addConsoleMessage]);

  // v7.1 FIX: persist the draft BEFORE Test Play / Simulate starts. The
  // old CodeEditor only wrote the draft back to the store on close or
  // mode switch, so a user who edited a rule and immediately clicked
  // "Test Play" (without closing the panel) got the OLD rules in the
  // test, not the ones they just wrote. This effect watches the play /
  // simulate flags and pushes the draft into the store the instant they
  // flip to true, so the test always runs the latest edits.
  useEffect(() => {
    const unsub = useStudioStore.subscribe((s, prev) => {
      const starting =
        (!prev.playState.isPlaying && s.playState.isPlaying) ||
        (!prev.simulationState.isSimulating && s.simulationState.isSimulating);
      if (starting) {
        try {
          // Reset appliedRef so applyDraft actually runs (it no-ops if
          // already applied since the last load).
          appliedRef.current = false;
          applyDraft();
        } catch { /* never block the test play */ }
      }
    });
    return () => unsub();
  }, [applyDraft]);

  // ── Draft operations (each works on a fresh clone) ──
  const mutate = useCallback((fn: (rules: WeildCodeRule[]) => void) => {
    setDraft((prev) => {
      const next = deepCloneRules(prev);
      fn(next);
      return next;
    });
  }, []);

  const addRule = useCallback((rule: WeildCodeRule) => {
    mutate((rules) => { rules.push(rule); });
    setActiveRuleId(rule.id);
  }, [mutate]);

  const addTrigger = useCallback((type: TriggerType) => {
    addRule(makeRule(type));
  }, [addRule]);

  const addTemplate = useCallback((tpl: CustomTemplate) => {
    addRule(cloneRuleWithNewIds(tpl.rule));
  }, [addRule]);

  /** Append a new action to a container (default: active rule's main column). */
  const appendAction = useCallback((type: ActionType, containerId?: string) => {
    const action = makeAction(type);
    mutate((rules) => {
      const ruleId = containerId ? containerId.split(':')[0] : activeRuleIdRef.current;
      const rule = rules.find((r) => r.id === ruleId) ?? rules[rules.length - 1];
      if (!rule) return;
      const container = containerId ? getContainer(rule, containerId) : rule.actions;
      if (container) container.push(action);
      if (rule) setActiveRuleIdIfDifferent(rule.id);
    });
  }, [mutate]);

  const setActiveRuleIdIfDifferent = (id: string) => {
    if (activeRuleIdRef.current !== id) setActiveRuleId(id);
  };

  const updateParams = useCallback((ruleId: string, actionId: string, patch: Record<string, any>) => {
    mutate((rules) => {
      const rule = rules.find((r) => r.id === ruleId);
      if (!rule) return;
      const action = findActionById(rule.actions, actionId);
      if (action) action.params = { ...action.params, ...patch };
    });
  }, [mutate]);

  const updateTriggerParams = useCallback((ruleId: string, patch: Record<string, any>) => {
    mutate((rules) => {
      const rule = rules.find((r) => r.id === ruleId);
      if (rule) rule.trigger.params = { ...rule.trigger.params, ...patch };
    });
  }, [mutate]);

  const deleteAction = useCallback((ruleId: string, actionId: string) => {
    mutate((rules) => {
      const rule = rules.find((r) => r.id === ruleId);
      if (rule) removeFromContainer(rule.actions, actionId);
    });
  }, [mutate]);

  const duplicateAction = useCallback((ruleId: string, actionId: string) => {
    const cloneInto = (container: WeildCodeAction[]): boolean => {
      const i = container.findIndex((a) => a.id === actionId);
      if (i >= 0) {
        const copy: WeildCodeAction = { ...JSON.parse(JSON.stringify(container[i])), id: newId('act') };
        const reid = (a: WeildCodeAction) => { a.id = newId('act'); a.children?.forEach(reid); a.elseChildren?.forEach(reid); };
        reid(copy);
        container.splice(i + 1, 0, copy);
        return true;
      }
      for (const a of container) {
        if (a.children && cloneInto(a.children)) return true;
        if (a.elseChildren && cloneInto(a.elseChildren)) return true;
      }
      return false;
    };
    mutate((rules) => {
      const rule = rules.find((r) => r.id === ruleId);
      if (rule) cloneInto(rule.actions);
    });
  }, [mutate]);

  const toggleActionEnabled = useCallback((ruleId: string, actionId: string) => {
    const setEnabled = (container: WeildCodeAction[]): boolean => {
      for (const a of container) {
        if (a.id === actionId) { a.enabled = a.enabled === false; return true; }
        if (a.children && setEnabled(a.children)) return true;
        if (a.elseChildren && setEnabled(a.elseChildren)) return true;
      }
      return false;
    };
    mutate((rules) => {
      const rule = rules.find((r) => r.id === ruleId);
      if (rule) setEnabled(rule.actions);
    });
  }, [mutate]);

  /** Move an action one slot up/down inside its container. */
  const nudgeAction = useCallback((ruleId: string, containerId: string, index: number, dir: -1 | 1) => {
    mutate((rules) => {
      const rule = rules.find((r) => r.id === ruleId);
      if (!rule) return;
      const container = getContainer(rule, containerId);
      if (!container) return;
      const j = index + dir;
      if (j < 0 || j >= container.length) return;
      [container[index], container[j]] = [container[j], container[index]];
    });
  }, [mutate]);

  /** Drop handler for every slot: move an existing action or insert a new one. */
  const dropOnto = useCallback((containerId: string, index: number) => {
    const payload = dragRef.current;
    if (!payload) return;
    dragRef.current = null;
    if (payload.kind === 'new' && payload.actionType) {
      const action = makeAction(payload.actionType);
      mutate((rules) => {
        const rule = rules.find((r) => r.id === containerId.split(':')[0]);
        if (!rule) return;
        const container = getContainer(rule, containerId);
        if (container) container.splice(Math.min(index, container.length), 0, action);
      });
      return;
    }
    if (payload.kind === 'template' && payload.templateId) {
      const tpl = templates.find((t) => t.id === payload.templateId);
      if (!tpl) return;
      addTemplate(tpl); // templates are whole RULES - they land as a new rule
      return;
    }
    if (payload.kind === 'move' && payload.actionId && payload.fromContainer) {
      const actionId = payload.actionId;
      const fromContainer = payload.fromContainer;
      if (fromContainer === containerId) {
        // Same container: reorder.
        mutate((rules) => {
          const rule = rules.find((r) => r.id === containerId.split(':')[0]);
          if (!rule) return;
          const container = getContainer(rule, containerId);
          if (!container) return;
          const i = container.findIndex((a) => a.id === actionId);
          if (i < 0) return;
          const [moved] = container.splice(i, 1);
          container.splice(Math.min(index > i ? index - 1 : index, container.length), 0, moved);
        });
      } else {
        // Cross-container move (guard: never into itself/its own children).
        mutate((rules) => {
          const ruleId = containerId.split(':')[0];
          const rule = rules.find((r) => r.id === ruleId);
          if (!rule) return;
          if (containerId.includes(actionId)) return; // into its own subtree
          const action = findActionById(rule.actions, actionId);
          if (!action) return;
          const target = getContainer(rule, containerId);
          if (!target) return;
          // Remove from the old place (the found reference may shift once
          // removed - capture the subtree first).
          const copy: WeildCodeAction = JSON.parse(JSON.stringify(action));
          removeFromContainer(rule.actions, actionId);
          target.splice(Math.min(index, target.length), 0, copy);
        });
      }
    }
  }, [mutate, templates, addTemplate]);

  const deleteRule = useCallback((ruleId: string) => {
    mutate((rules) => {
      const i = rules.findIndex((r) => r.id === ruleId);
      if (i >= 0) rules.splice(i, 1);
    });
  }, [mutate]);

  const toggleRule = useCallback((ruleId: string) => {
    mutate((rules) => {
      const rule = rules.find((r) => r.id === ruleId);
      if (rule) rule.enabled = rule.enabled === false;
    });
  }, [mutate]);

  const renameRule = useCallback((ruleId: string, name: string) => {
    mutate((rules) => {
      const rule = rules.find((r) => r.id === ruleId);
      if (rule) rule.name = name;
    });
  }, [mutate]);

  // ── Custom templates ──
  const persistTemplates = (list: CustomTemplate[]) => {
    setTemplates(list);
    try { localStorage.setItem(CUSTOM_TEMPLATES_KEY, JSON.stringify(list.slice(-200))); } catch { /* storage full */ }
  };

  const saveActiveAsTemplate = useCallback(() => {
    const rules = draftRef.current;
    const rule = rules.find((r) => r.id === activeRuleIdRef.current) ?? rules[rules.length - 1];
    if (!rule) {
      addConsoleMessage('warn', '[Code] Pick a rule first (click one of its blocks), then save it.');
      return;
    }
    const name = (saveName || rule.name).trim() || rule.name;
    persistTemplates([...templates, { id: newId('tpl'), name, rule: JSON.parse(JSON.stringify(rule)) }]);
    setSaveName('');
    addConsoleMessage('success', `[Code] Custom rule "${name}" saved - find it in the Custom rules category.`);
  }, [saveName, templates, addConsoleMessage]);

  // ── Palette data ──
  const actionCatalog = useMemo(() => buildActionCatalog(), []);
  const triggerCatalog = useMemo(() => buildTriggerCatalog(), []);
  const q = search.trim().toLowerCase();
  const visibleActions = useMemo(() => {
    if (!q) return actionCatalog;
    return actionCatalog.filter((a) => a.type.toLowerCase().includes(q) || a.label.toLowerCase().includes(q) || a.description.toLowerCase().includes(q));
  }, [actionCatalog, q]);
  const visibleTriggers = useMemo(() => {
    const inMode = triggerCatalog.filter((t) =>
      mode === 'game' ? (t.category === 'game' || t.type === 'on_timer') : t.category === 'part');
    if (!q) return inMode;
    return inMode.filter((t) => t.type.toLowerCase().includes(q) || t.label.toLowerCase().includes(q) || t.description.toLowerCase().includes(q));
  }, [triggerCatalog, mode, q]);

  const actionsByCategory = useMemo(() => {
    const map = new Map<string, typeof visibleActions>();
    for (const entry of visibleActions) {
      const list = map.get(entry.category) ?? [];
      list.push(entry);
      map.set(entry.category, list);
    }
    return map;
  }, [visibleActions]);

  // ── Close handling ──
  const close = useCallback(() => {
    try { applyDraft(); } catch { /* keep the dialog closable no matter what */ }
    onClose();
  }, [applyDraft, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  const switchMode = (m: 'object' | 'game' | 'welu') => {
    if (m === mode) return;
    if (m === 'object' && !selectedPart) return;
    try { applyDraft(); } catch { /* ignore */ }
    partIdRef.current = m === 'object' ? selectedPart!.id : null;
    setMode(m);
  };

  const ruleCount = draft.length;
  const advancedCount = draft.filter((r) => r.mode === 'advanced').length;

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 p-2 sm:p-4">
      <div className="bg-[#141b2d] border border-white/10 rounded-xl shadow-2xl w-full max-w-6xl h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center gap-2 sm:gap-3 px-3 sm:px-4 py-2.5 border-b border-white/10 bg-white/[0.02] shrink-0">
          <Code className="w-4 h-4 text-indigo-400 shrink-0" />
          <h3 className="text-sm font-semibold text-white/90">Code</h3>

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
              title="Rules on the game itself (player join / leave / chat / damage / death)"
            >
              <Users className="w-3 h-3" /> Game rules
            </button>
            <button
              onClick={() => switchMode('welu')}
              className={`px-2.5 py-1 flex items-center gap-1.5 transition-colors ${mode === 'welu' ? 'bg-lime-500/30 text-lime-300' : 'bg-white/5 text-white/50 hover:bg-white/10'}`}
              title="WeLua — real Lua code that runs in your game"
            >
              <Braces className="w-3 h-3" /> WeLua
            </button>
          </div>

          <div className="flex-1" />

          <div className="relative">
            <Search className="w-3 h-3 text-white/30 absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search blocks..."
              className="h-7 w-36 sm:w-52 text-[11px] bg-white/5 border border-white/10 text-white pl-7 pr-2 rounded-md focus:outline-none focus:border-indigo-400/40"
            />
          </div>

          <div className="relative">
            <button
              onClick={() => setShowCustom((s) => !s)}
              className={`flex items-center gap-1 text-[10px] px-2 py-1 rounded border transition-colors ${showCustom ? 'bg-lime-500/20 text-lime-300 border-lime-500/30' : 'bg-white/5 text-white/60 border-white/10 hover:bg-white/10'}`}
              title="Save a rule as a custom rule, or delete saved ones"
            >
              <Sparkles className="w-3 h-3" /> Custom ({templates.length})
            </button>
            {showCustom && (
              <div className="absolute right-0 top-8 z-20 w-72 p-3 rounded-lg bg-[#1a2236] border border-white/10 shadow-xl space-y-2">
                <p className="text-[10px] text-white/50 leading-relaxed">
                  Click any block in a rule (it becomes the active rule), then save. Saved rules appear in the <span className="text-lime-300">Custom rules</span> palette category.
                </p>
                <div className="flex gap-1">
                  <input
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    placeholder="Name (optional)"
                    className="flex-1 h-6 text-[10px] bg-white/5 border border-white/10 text-white px-2 rounded"
                  />
                  <button onClick={saveActiveAsTemplate} className="flex items-center gap-1 text-[10px] px-2 py-1 rounded bg-lime-500/15 hover:bg-lime-500/25 text-lime-300 border border-lime-500/20">
                    <Save className="w-3 h-3" /> Save
                  </button>
                </div>
                <div className="max-h-40 overflow-y-auto studio-panel space-y-1">
                  {templates.length === 0 && <p className="text-[10px] text-white/25 py-1">No custom rules yet.</p>}
                  {templates.map((t) => (
                    <div key={t.id} className="flex items-center gap-1.5 px-2 py-1 bg-white/5 rounded">
                      <Sparkles className="w-3 h-3 text-lime-400/70 shrink-0" />
                      <span className="text-[10px] text-white/70 flex-1 truncate">{t.name}</span>
                      <button onClick={() => addTemplate(t)} className="text-[9px] text-white/40 hover:text-lime-300" title="Add this rule">add</button>
                      <button onClick={() => persistTemplates(templates.filter((x) => x.id !== t.id))} className="text-white/30 hover:text-red-400" title="Delete custom rule">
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
        <div className="px-3 py-1.5 border-b border-white/5 flex items-center gap-2 text-[10px] text-white/40 shrink-0">
          {mode === 'object'
            ? <>Editing rules on <span className="text-indigo-300">{selectedPart?.name ?? 'no part'}</span></>
            : <>Editing <span className="text-pink-300">game rules</span>. They run for every player (join, leave, chat, damage, death).</>}
          <span className="ml-auto hidden sm:inline">Drag blocks from the left, or click to add. Changes apply when you close.</span>
          <span>{ruleCount} rule(s){advancedCount > 0 ? ` · ${advancedCount} advanced kept as-is` : ''}</span>
        </div>

        {/* Body */}
        {mode === 'welu' && (
          <WeluCodeEditor selectedPart={selectedPart} onClose={close} />
        )}
        <div className="flex-1 min-h-0 flex">
          {/* Palette */}
          <div className="w-44 sm:w-52 shrink-0 border-r border-white/10 bg-[#111827]/60 overflow-y-auto studio-panel">
            <div className="px-2 pt-2 pb-1">
              <p className="text-[9px] uppercase tracking-wider text-amber-400/70 font-bold">Events, start a rule</p>
            </div>
            {visibleTriggers.map((t) => {
              const cat = CATEGORIES.events;
              return (
                <div
                  key={t.type}
                  onClick={() => addTrigger(t.type)}
                  title={`${t.description}\n(click = start a new rule)`}
                  className={`mx-2 mb-1 px-2 py-1.5 rounded-md border-l-4 ${cat.border} ${cat.chip} text-[11px] ${cat.text} font-semibold cursor-pointer hover:brightness-125 select-none`}
                >
                  <Zap className="w-3 h-3 inline mr-1 -mt-0.5" />{t.label}
                </div>
              );
            })}
            {(mode === 'game') && (
              <p className="mx-2 mt-1 mb-2 text-[9px] text-white/25 leading-relaxed">
                Game rules fire for every player. Object events (click/touch/timer) live on parts.
              </p>
            )}

            {Array.from(actionsByCategory.entries()).map(([catId, entries]) => {
              const cat = CATEGORIES[catId] ?? CATEGORIES.looks;
              return (
                <div key={catId} className="mt-2">
                  <div className="px-2 pt-1 pb-1">
                    <p className={`text-[9px] uppercase tracking-wider font-bold ${cat.text} opacity-70`}>{cat.label}</p>
                  </div>
                  {entries.map((entry) => (
                    <div
                      key={entry.type}
                      draggable
                      onDragStart={() => { dragRef.current = { kind: 'new', actionType: entry.type }; }}
                      onClick={() => appendAction(entry.type)}
                      title={`${entry.description}\n(click = add to the active rule)`}
                      className={`mx-2 mb-1 px-2 py-1 rounded border-l-4 ${cat.border} bg-white/[0.04] text-[11px] text-white/75 cursor-pointer hover:bg-white/[0.09] select-none truncate`}
                    >
                      {entry.label}
                    </div>
                  ))}
                </div>
              );
            })}

            {templates.length > 0 && (
              <div className="mt-2 pb-3">
                <div className="px-2 pt-1 pb-1">
                  <p className="text-[9px] uppercase tracking-wider font-bold text-lime-300 opacity-70">Custom rules</p>
                </div>
                {templates.map((t) => (
                  <div
                    key={t.id}
                    draggable
                    onDragStart={() => { dragRef.current = { kind: 'template', templateId: t.id }; }}
                    onClick={() => addTemplate(t)}
                    title="Add this saved rule"
                    className={`mx-2 mb-1 px-2 py-1 rounded border-l-4 ${CATEGORIES.custom.border} ${CATEGORIES.custom.chip} text-[11px] ${CATEGORIES.custom.text} cursor-pointer hover:brightness-125 select-none truncate`}
                  >
                    <Sparkles className="w-3 h-3 inline mr-1 -mt-0.5" />{t.name}
                  </div>
                ))}
              </div>
            )}
            <div className="h-4" />
          </div>

          {/* Canvas */}
          <div className="flex-1 min-w-0 overflow-y-auto studio-panel p-3 space-y-4"
            onClick={() => { /* click empty canvas: nothing */ }}
          >
            {draft.length === 0 && (
              <div className="text-center py-14 text-white/30 text-xs leading-relaxed">
                <Zap className="w-8 h-8 mx-auto mb-3 text-amber-400/40" />
                No rules yet. Click an <span className="text-amber-300">Event</span> on the left to start one,
                <br />then drop actions under it.
              </div>
            )}

            {draft.map((rule) => (
              <RuleCard
                key={rule.id}
                rule={rule}
                active={rule.id === activeRuleId}
                part={selectedPart}
                onActivate={() => setActiveRuleIdIfDifferent(rule.id)}
                onTriggerParam={(patch) => updateTriggerParams(rule.id, patch)}
                onDelete={() => deleteRule(rule.id)}
                onToggle={() => toggleRule(rule.id)}
                onRename={(name) => renameRule(rule.id, name)}
                updateParams={(actionId, patch) => updateParams(rule.id, actionId, patch)}
                deleteAction={(actionId) => deleteAction(rule.id, actionId)}
                duplicateAction={(actionId) => duplicateAction(rule.id, actionId)}
                toggleAction={(actionId) => toggleActionEnabled(rule.id, actionId)}
                nudge={(containerId, index, dir) => nudgeAction(rule.id, containerId, index, dir)}
                dropOnto={dropOnto}
                dragRef={dragRef}
                appendAction={appendAction}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── One rule: trigger hat + action stack ───────────────────────────

function RuleCard({ rule, active, part, onActivate, onTriggerParam, onDelete, onToggle, onRename,
  updateParams, deleteAction, duplicateAction, toggleAction, nudge, dropOnto, dragRef, appendAction }: {
  rule: WeildCodeRule;
  active: boolean;
  part: StudioPart | null;
  onActivate: () => void;
  onTriggerParam: (patch: Record<string, any>) => void;
  onDelete: () => void;
  onToggle: () => void;
  onRename: (name: string) => void;
  updateParams: (actionId: string, patch: Record<string, any>) => void;
  deleteAction: (actionId: string) => void;
  duplicateAction: (actionId: string) => void;
  toggleAction: (actionId: string) => void;
  nudge: (containerId: string, index: number, dir: -1 | 1) => void;
  dropOnto: (containerId: string, index: number) => void;
  dragRef: React.MutableRefObject<DragPayload | null>;
  appendAction: (type: ActionType, containerId?: string) => void;
}) {
  const triggerDef = TRIGGER_DEFINITIONS.find((d) => d.type === rule.trigger.type);
  const cat = CATEGORIES.events;

  // Advanced (text) rules are kept untouched - card only.
  if (rule.mode === 'advanced') {
    return (
      <div className={`rounded-lg border-2 border-dashed border-white/15 bg-white/[0.02] p-3 ${active ? 'ring-1 ring-indigo-400/40' : ''}`} onClick={onActivate}>
        <div className="flex items-center gap-2">
          <Code className="w-4 h-4 text-white/40" />
          <span className="text-[12px] text-white/70 font-semibold flex-1 truncate">{rule.name}</span>
          <span className="text-[9px] uppercase tracking-wide text-white/35 bg-white/5 px-1.5 py-0.5 rounded">advanced rule, kept as-is</span>
          <button onClick={(e) => { e.stopPropagation(); onToggle(); }} title={rule.enabled === false ? 'Enable rule' : 'Disable rule'}
            className={`p-1 rounded ${rule.enabled === false ? 'text-white/25' : 'text-emerald-400'} hover:bg-white/10`}>
            <Power className="w-3.5 h-3.5" />
          </button>
          <button onClick={(e) => { e.stopPropagation(); onDelete(); }} className="p-1 rounded text-white/35 hover:text-red-400 hover:bg-white/10" title="Delete rule">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
        <p className="text-[10px] text-white/30 mt-1.5 leading-relaxed">
          This rule was written in advanced text mode. It runs exactly as saved, switch it to blocks in the properties panel if you want to edit it here.
        </p>
      </div>
    );
  }

  return (
    <div className={`rounded-lg border bg-[#0f1524] transition-shadow ${active ? 'border-indigo-400/50 shadow-[0_0_0_1px_rgba(129,140,248,0.25)]' : 'border-white/10'}`} onClick={onActivate}>
      {/* Trigger hat */}
      <div className={`rounded-t-lg border-b ${cat.border} ${cat.chip} px-3 py-2 flex flex-wrap items-center gap-2`}>
        <Zap className={`w-4 h-4 ${cat.text} shrink-0`} />
        <input
          value={triggerDef?.label ?? rule.trigger.type}
          readOnly
          className="bg-transparent border-0 text-[12px] font-bold text-amber-200 focus:outline-none w-auto cursor-default"
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 flex-1">
          {(triggerDef?.params ?? []).map((p) => (
            <span key={p.key} className="inline-flex">
              <TriggerParamShim def={p} value={rule.trigger.params[p.key]} onChange={(v) => onTriggerParam({ [p.key]: v })} part={part} />
            </span>
          ))}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <input
            value={rule.name}
            onChange={(e) => onRename(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            className="h-6 w-28 bg-white/5 border border-white/10 rounded px-1.5 text-[10px] text-white/70 focus:outline-none focus:border-amber-400/40"
            title="Rule name (for your own notes)"
          />
          <button onClick={(e) => { e.stopPropagation(); onToggle(); }} title={rule.enabled === false ? 'Enable rule' : 'Disable rule'}
            className={`p-1 rounded ${rule.enabled === false ? 'text-white/25' : 'text-emerald-400'} hover:bg-white/10`}>
            <Power className="w-3.5 h-3.5" />
          </button>
          <button onClick={(e) => { e.stopPropagation(); onDelete(); }} className="p-1 rounded text-white/35 hover:text-red-400 hover:bg-white/10" title="Delete rule">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Action stack */}
      <div className={`p-2 sm:p-3 ${rule.enabled === false ? 'opacity-45' : ''}`}>
        {rule.actions.length === 0 && (
          <p className="text-[11px] text-white/30 px-1 py-2">
            Nothing happens yet, drag an action here (or click one on the left).
          </p>
        )}
        <ActionList
          ruleId={rule.id}
          containerId={`${rule.id}:main`}
          actions={rule.actions}
          part={part}
          updateParams={updateParams}
          deleteAction={deleteAction}
          duplicateAction={duplicateAction}
          toggleAction={toggleAction}
          nudge={nudge}
          dropOnto={dropOnto}
          dragRef={dragRef}
        />
      </div>
    </div>
  );
}

/** Trigger params render compactly (string/number/select/color/vector3). */
function TriggerParamShim({ def, value, onChange, part }: {
  def: any;
  value: any;
  onChange: (v: any) => void;
  part: StudioPart | null;
}) {
  return <ParamEditor def={def} value={value} onChange={onChange} part={part} />;
}

// ─── A container of actions + its drop slots ────────────────────────

function ActionList({ ruleId, containerId, actions, part, depth = 0, ...rest }: {
  ruleId: string;
  containerId: string;
  actions: WeildCodeAction[];
  part: StudioPart | null;
  depth?: number;
  updateParams: (actionId: string, patch: Record<string, any>) => void;
  deleteAction: (actionId: string) => void;
  duplicateAction: (actionId: string) => void;
  toggleAction: (actionId: string) => void;
  nudge: (containerId: string, index: number, dir: -1 | 1) => void;
  dropOnto: (containerId: string, index: number) => void;
  dragRef: React.MutableRefObject<DragPayload | null>;
}) {
  const { updateParams, deleteAction, duplicateAction, toggleAction, nudge, dropOnto, dragRef } = rest;
  return (
    <div className="min-w-0">
      {actions.map((action, i) => (
        <div key={action.id}>
          <DropSlot containerId={containerId} index={i} dropOnto={dropOnto} dragRef={dragRef} />
          <ActionBlockView
            ruleId={ruleId}
            containerId={containerId}
            index={i}
            action={action}
            part={part}
            depth={depth}
            updateParams={updateParams}
            deleteAction={deleteAction}
            duplicateAction={duplicateAction}
            toggleAction={toggleAction}
            nudge={nudge}
            dropOnto={dropOnto}
            dragRef={dragRef}
          />
        </div>
      ))}
      <DropSlot containerId={containerId} index={actions.length} dropOnto={dropOnto} dragRef={dragRef} alwaysShow={actions.length === 0} />
    </div>
  );
}

// ─── The drop slot between blocks ───────────────────────────────────

function DropSlot({ containerId, index, dropOnto, dragRef, alwaysShow }: {
  containerId: string;
  index: number;
  dropOnto: (containerId: string, index: number) => void;
  dragRef: React.MutableRefObject<DragPayload | null>;
  alwaysShow?: boolean;
}) {
  const [over, setOver] = useState(false);
  const [armed, setArmed] = useState(false);
  return (
    <div
      className={`relative transition-all ${alwaysShow ? 'h-7' : armed ? 'h-3' : 'h-1.5'}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); setArmed(true); }}
      onDragLeave={() => setOver(false)}
      onDragEnd={() => setArmed(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); setArmed(false); dropOnto(containerId, index); }}
      onDragEnter={() => setArmed(true)}
    >
      <div className={`absolute inset-x-0 top-1/2 -translate-y-1/2 rounded transition-all ${over ? 'h-1.5 bg-indigo-400' : armed ? 'h-0.5 bg-indigo-400/40' : 'h-0 bg-transparent'}`} />
      {alwaysShow && !armed && (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="text-[10px] text-white/25 border border-dashed border-white/15 rounded px-2 py-0.5 pointer-events-none">
            drop an action here
          </span>
        </div>
      )}
      {/* keep dragRef referenced so lint knows it is used by the parent flow */}
      <span className="hidden">{dragRef.current?.kind ?? ''}</span>
    </div>
  );
}

// ─── One action block ───────────────────────────────────────────────

function ActionBlockView({ ruleId, containerId, index, action, part, depth, updateParams, deleteAction,
  duplicateAction, toggleAction, nudge, dropOnto, dragRef }: {
  ruleId: string;
  containerId: string;
  index: number;
  action: WeildCodeAction;
  part: StudioPart | null;
  depth: number;
  updateParams: (actionId: string, patch: Record<string, any>) => void;
  deleteAction: (actionId: string) => void;
  duplicateAction: (actionId: string) => void;
  toggleAction: (actionId: string) => void;
  nudge: (containerId: string, index: number, dir: -1 | 1) => void;
  dropOnto: (containerId: string, index: number) => void;
  dragRef: React.MutableRefObject<DragPayload | null>;
}) {
  const def = ACTION_DEFINITIONS.find((d) => d.type === action.type);
  const cat = CATEGORIES[ACTION_CATEGORY[action.type]] ?? CATEGORIES.looks;

  // The if_condition block shows its comparison in the title line.
  const ifSummary = action.type === 'if_condition'
    ? `${operandSummary(action.params?.left)} ${action.params?.operator ?? '='} ${operandSummary(action.params?.right)}`
    : null;

  const childProps = {
    ruleId,
    part,
    updateParams,
    deleteAction,
    duplicateAction,
    toggleAction,
    nudge,
    dropOnto,
    dragRef,
  };

  return (
    <div
      draggable
      onDragStart={(e) => {
        dragRef.current = { kind: 'move', actionId: action.id, fromContainer: containerId };
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={() => { dragRef.current = null; }}
      className={`group relative rounded-md border border-white/10 border-l-4 ${cat.border} bg-white/[0.035] hover:bg-white/[0.06] ${action.enabled === false ? 'opacity-40' : ''} ${depth > 0 ? 'ml-1' : ''}`}
    >
      {/* Title line */}
      <div className="flex items-center gap-1.5 px-2 py-1.5">
        <GripVertical className="w-3.5 h-3.5 text-white/20 cursor-grab active:cursor-grabbing shrink-0" />
        <span className={`text-[11.5px] font-semibold ${cat.text} whitespace-nowrap`}>
          {def?.label ?? action.type}
        </span>
        {ifSummary && (
          <span className="text-[10.5px] text-white/55 font-mono truncate">{ifSummary}</span>
        )}
        {/* Player-name input right after a username target (compact position) */}
        {action.params?.target === 'username' && (
          <input
            value={action.params.playerName ?? ''}
            onChange={(e) => updateParams(action.id, { playerName: e.target.value })}
            onClick={(e) => e.stopPropagation()}
            placeholder="player name"
            className={`${inputCls} w-24 h-5`}
            title="Which player (exact username)"
          />
        )}
        <div className="flex-1" />
        <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
          <button onClick={() => nudge(containerId, index, -1)} className="p-0.5 rounded text-white/35 hover:text-white hover:bg-white/10" title="Move up">
            <ChevronUp className="w-3 h-3" />
          </button>
          <button onClick={() => nudge(containerId, index, 1)} className="p-0.5 rounded text-white/35 hover:text-white hover:bg-white/10" title="Move down">
            <ChevronDown className="w-3 h-3" />
          </button>
          <button onClick={() => duplicateAction(action.id)} className="p-0.5 rounded text-white/35 hover:text-white hover:bg-white/10" title="Duplicate">
            <Copy className="w-3 h-3" />
          </button>
          <button onClick={() => toggleAction(action.id)} className={`p-0.5 rounded ${action.enabled === false ? 'text-white/30 hover:text-emerald-400' : 'text-emerald-400/70 hover:text-emerald-300'} hover:bg-white/10`} title={action.enabled === false ? 'Enable action' : 'Disable action'}>
            <Power className="w-3 h-3" />
          </button>
          <button onClick={() => deleteAction(action.id)} className="p-0.5 rounded text-white/35 hover:text-red-400 hover:bg-white/10" title="Delete">
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Params */}
      {def && def.params.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-2 pb-1.5 pl-7">
          {def.params.map((p) => (
            <ParamEditor key={p.key} def={p as any} value={action.params?.[p.key]} onChange={(v) => updateParams(action.id, { [p.key]: v })} part={part} />
          ))}
        </div>
      )}

      {/* Nested columns: Then / Else / Do / Perform */}
      {def?.hasChildren && action.children && (
        <ChildColumn
          label={def.childLabel ?? 'Do'}
          containerId={`${ruleId}:${action.id}:children`}
          actions={action.children}
          {...childProps}
        />
      )}
      {def?.elseChildLabel && action.elseChildren && (
        <ChildColumn
          label={def.elseChildLabel}
          containerId={`${ruleId}:${action.id}:else`}
          actions={action.elseChildren}
          {...childProps}
        />
      )}
    </div>
  );
}

function ChildColumn({ label, containerId, actions, ...rest }: {
  label: string;
  containerId: string;
  actions: WeildCodeAction[];
  ruleId: string;
  part: StudioPart | null;
  updateParams: (actionId: string, patch: Record<string, any>) => void;
  deleteAction: (actionId: string) => void;
  duplicateAction: (actionId: string) => void;
  toggleAction: (actionId: string) => void;
  nudge: (containerId: string, index: number, dir: -1 | 1) => void;
  dropOnto: (containerId: string, index: number) => void;
  dragRef: React.MutableRefObject<DragPayload | null>;
}) {
  const { ruleId, part, updateParams, deleteAction, duplicateAction, toggleAction, nudge, dropOnto, dragRef } = rest;
  return (
    <div className="ml-6 mr-2 mb-2 pl-2 border-l-2 border-dashed border-white/15">
      <p className="text-[9px] uppercase tracking-wider text-white/35 font-bold px-1 pt-1">{label}</p>
      <ActionList
        ruleId={ruleId}
        containerId={containerId}
        actions={actions}
        part={part}
        depth={1}
        updateParams={updateParams}
        deleteAction={deleteAction}
        duplicateAction={duplicateAction}
        toggleAction={toggleAction}
        nudge={nudge}
        dropOnto={dropOnto}
        dragRef={dragRef}
      />
    </div>
  );
}
