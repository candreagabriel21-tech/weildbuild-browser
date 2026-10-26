'use client';

// ═══════════════════════════════════════════════════════════════════
// WeildBuild — BLOCK EDITOR (v1.5, Blockly-style)
// ═══════════════════════════════════════════════════════════════════
// A pop-up card for building rules with DRAG-AND-DROP BLOCKS:
//
//   ┌──────────────┬───────────────────────────────────────┐
//   │ SEARCH       │  [When this is clicked]      ← trigger │
//   ├──────────────┤    [Change color] ▲ ▼ ✕     ← action  │
//   │ ▼ Triggers   │    [Play sound]                        │
//   │ ▼ Movement   │    ⋮ drop actions here                 │
//   │ ▼ Appearance │  [On timer]                            │
//   │ ▼ Physics    │    [Wait 2s]                           │
//   │ ▼ Body Movers│                                        │
//   │ ▼ Effects    │  (drop a trigger here to start a rule) │
//   │ ▼ Sound      │                                        │
//   │ ▼ Player     │                                        │
//   │ ▼ Math       │                                        │
//   │ ▼ Control    │                                        │
//   │ ▼ Parts      │                                        │
//   │ ▼ Messages   │                                        │
//   │ ▼ Custom     │                                        │
//   └──────────────┴───────────────────────────────────────┘
//
// • The sidebar is COLLAPSIBLE per category and SEARCHABLE.
// • Drag a TRIGGER onto the canvas to start a rule; drag ACTIONS onto a
//   rule stack to append them. Blocks edit their params inline.
// • OBJECT mode edits the selected part's rules; GAME mode edits the
//   game's own rules (player join/leave, chat) - the gamehost fires
//   them in multiplayer, the local engine in singleplayer.
// • CUSTOM RULES are saved block stacks (this device) you can drag into
//   any world - reusable compositions.
// • Every stack compiles to the SAME WeildCodeRule the LogicPanel and
//   the engine already use: no new runtime, full compatibility.
//
// Excluded on purpose (structure-destroying / legacy, per design):
//   remove_from_workspace, delete_part, visual_effect.

import { useStudioStore, isPart, StudioPart } from '@/lib/studio-store';
import {
  WeildCodeRule,
  WeildCodeAction,
  TriggerDefinition,
  ActionDefinition,
  TRIGGER_DEFINITIONS,
  ACTION_DEFINITIONS,
  createBlankRule,
} from '@/lib/weildcode-types';
import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  X, Search, ChevronDown, ChevronRight, Trash2, ArrowUp, ArrowDown,
  Zap, Plus, Hand, Clock, RefreshCw, Sun, Cloud, Box, Check, MousePointerClick,
  Move, RotateCcw, Maximize2, Palette, PaintBucket, Eye, Flame, Volume2,
  Repeat, Timer, MessageSquare, UserPlus, UserMinus, Globe, MapPin, Heart,
  Skull, Lightbulb, CloudRain, Wind, GitBranch, Split, Copy, Save, Laptop,
  Users, Layers, Sparkles, Play,
} from 'lucide-react';

// ─── Block icon resolver ───
function BlockIcon({ name, className = 'w-3.5 h-3.5' }: { name: string; className?: string }) {
  switch (name) {
    case 'Plus': return <Plus className={className} />;
    case 'MousePointerClick': return <MousePointerClick className={className} />;
    case 'Hand': return <Hand className={className} />;
    case 'Trash2': return <Trash2 className={className} />;
    case 'Clock': return <Clock className={className} />;
    case 'RefreshCw': return <RefreshCw className={className} />;
    case 'Sun': return <Sun className={className} />;
    case 'Cloud': return <Cloud className={className} />;
    case 'Variable': return <Box className={className} />;
    case 'Check': return <Check className={className} />;
    case 'Zap': return <Zap className={className} />;
    case 'UserPlus': return <UserPlus className={className} />;
    case 'UserMinus': return <UserMinus className={className} />;
    case 'MessageSquare': return <MessageSquare className={className} />;
    case 'Move': return <Move className={className} />;
    case 'RotateCcw': return <RotateCcw className={className} />;
    case 'Maximize2': return <Maximize2 className={className} />;
    case 'Palette': return <Palette className={className} />;
    case 'PaintBucket': return <PaintBucket className={className} />;
    case 'Eye': return <Eye className={className} />;
    case 'Flame': return <Flame className={className} />;
    case 'Volume2': return <Volume2 className={className} />;
    case 'Sparkles': return <Sparkles className={className} />;
    case 'Repeat': return <Repeat className={className} />;
    case 'Timer': return <Timer className={className} />;
    case 'Globe': return <Globe className={className} />;
    case 'MapPin': return <MapPin className={className} />;
    case 'Heart': return <Heart className={className} />;
    case 'Skull': return <Skull className={className} />;
    case 'Lightbulb': return <Lightbulb className={className} />;
    case 'CloudRain': return <CloudRain className={className} />;
    case 'Wind': return <Wind className={className} />;
    case 'GitBranch': return <GitBranch className={className} />;
    case 'Split': return <Split className={className} />;
    case 'Copy': return <Copy className={className} />;
    default: return <Zap className={className} />;
  }
}

// ─── Categories ───

interface BlockCategory {
  id: string;
  label: string;
  color: string;        // tailwind text color for the header
  triggers?: TriggerDefinition[];
  actions?: ActionDefinition[];
}

/** Actions that make sense on GAME rules (no part context). */
const GAME_SAFE_ACTIONS = new Set<string>([
  'print_message', 'play_sound', 'set_variable', 'change_variable',
  'teleport_player', 'modify_player_health', 'set_health', 'kill_player',
  'heal_player', 'send_to_universe', 'wait', 'repeat', 'repeat_every', 'tell_object',
]);

/** Structure-destroying / legacy actions that never appear as blocks. */
const EXCLUDED_ACTIONS = new Set<string>([
  'remove_from_workspace', // destroys structure (user decision)
  'delete_part',           // destroys structure (user decision)
  'visual_effect',         // legacy - superseded by go_on_fire etc.
]);

function buildCategories(mode: 'object' | 'game'): BlockCategory[] {
  const objectTriggers = TRIGGER_DEFINITIONS.filter((t) => !t.gameOnly);
  const gameTriggers = TRIGGER_DEFINITIONS.filter((t) => t.gameOnly);

  const actions = ACTION_DEFINITIONS.filter((a) => !EXCLUDED_ACTIONS.has(a.type));
  const pick = (...types: string[]) =>
    actions.filter((a) => types.includes(a.type) && (mode === 'object' || GAME_SAFE_ACTIONS.has(a.type)));

  const cats: BlockCategory[] = [];

  if (mode === 'object') {
    cats.push({ id: 'triggers', label: 'When things happen', color: 'text-amber-400', triggers: objectTriggers });
  }
  cats.push({ id: 'game-triggers', label: 'Game events', color: 'text-pink-400', triggers: gameTriggers });
  cats.push({ id: 'movement', label: 'Movement', color: 'text-blue-400', actions: pick('move', 'rotate', 'resize') });
  cats.push({ id: 'appearance', label: 'Appearance', color: 'text-purple-400', actions: pick('change_color', 'change_material', 'change_transparency', 'show_name') });
  cats.push({ id: 'physics', label: 'Physics & Forces', color: 'text-orange-400', actions: pick('apply_force', 'explode', 'apply_explosion') });
  cats.push({ id: 'movers', label: 'Body Movers', color: 'text-cyan-400', actions: pick('add_body_mover', 'remove_body_mover') });
  cats.push({ id: 'effects', label: 'Effects', color: 'text-red-400', actions: pick('go_on_fire', 'light_up', 'release_smoke', 'extinguish', 'disable_light', 'clear_smoke') });
  cats.push({ id: 'sound', label: 'Sound', color: 'text-emerald-400', actions: pick('play_sound') });
  cats.push({ id: 'player', label: 'Player', color: 'text-pink-400', actions: pick('teleport_player', 'teleport_player_to_part', 'modify_player_health', 'set_health', 'kill_player', 'heal_player', 'send_to_universe') });
  cats.push({ id: 'math', label: 'Math & Variables', color: 'text-indigo-400', actions: pick('set_variable', 'change_variable') });
  cats.push({ id: 'control', label: 'Control Flow', color: 'text-slate-300', actions: pick('wait', 'repeat', 'repeat_every', 'tell_object') });
  if (mode === 'object') {
    cats.push({ id: 'parts', label: 'Parts & Model', color: 'text-yellow-400', actions: pick('create_part', 'create_copy', 'negate_part', 'de_negate_part', 'separate_part', 'add_rule') });
  }
  cats.push({ id: 'messages', label: 'Messages', color: 'text-teal-400', actions: pick('print_message') });

  return cats.filter((c) => (c.triggers?.length ?? 0) + (c.actions?.length ?? 0) > 0);
}

// ─── Custom rule templates (device-local, reusable stacks) ───

const CUSTOM_KEY = 'wb-block-templates';

interface CustomTemplate {
  id: string;
  name: string;
  rule: WeildCodeRule;
}

function loadTemplates(): CustomTemplate[] {
  try {
    const raw = localStorage.getItem(CUSTOM_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveTemplates(list: CustomTemplate[]): void {
  try {
    localStorage.setItem(CUSTOM_KEY, JSON.stringify(list.slice(-200)));
  } catch { /* storage full - templates stay for this session */ }
}

// ─── Drag payload ───

type DragPayload =
  | { kind: 'trigger'; type: string; gameOnly?: boolean }
  | { kind: 'action'; type: string }
  | { kind: 'custom'; id: string };

function readDrag(e: React.DragEvent): DragPayload | null {
  try {
    const raw = e.dataTransfer.getData('application/x-wb-block');
    return raw ? (JSON.parse(raw) as DragPayload) : null;
  } catch {
    return null;
  }
}

// ─── Param editors (inline, per block) ───

function ParamEditor({ def, value, onChange }: {
  def: { key: string; label: string; type: string; options?: { label: string; value: string }[]; default?: any };
  value: any;
  onChange: (v: any) => void;
}) {
  const inputCls = 'h-5 text-[10px] bg-white/10 border border-white/15 text-white px-1 rounded';

  switch (def.type) {
    case 'select':
      return (
        <select value={value ?? def.default ?? ''} onChange={(e) => onChange(e.target.value)}
          className={`${inputCls} max-w-[130px]`}>
          {(def.options || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    case 'number':
      return (
        <input type="number" value={value ?? def.default ?? 0} step="any"
          onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))}
          className={`${inputCls} w-16`} />
      );
    case 'boolean':
      return (
        <input type="checkbox" checked={value ?? def.default ?? false}
          onChange={(e) => onChange(e.target.checked)} className="accent-indigo-500" />
      );
    case 'color':
      return (
        <input type="color" value={value ?? def.default ?? '#4ff7f5'}
          onChange={(e) => onChange(e.target.value)} className="w-6 h-5 rounded border border-white/15 bg-transparent p-0" />
      );
    case 'vector3':
    case 'vector3_relative': {
      const v = value ?? def.default ?? { x: 0, y: 0, z: 0 };
      return (
        <span className="inline-flex gap-0.5">
          {(['x', 'y', 'z'] as const).map((axis) => (
            <input key={axis} type="number" step="any" value={v?.[axis] ?? 0}
              onChange={(e) => onChange({ ...v, [axis]: Number(e.target.value) || 0 })}
              className={`${inputCls} w-11`} title={axis.toUpperCase()} />
          ))}
        </span>
      );
    }
    default: // string
      return (
        <input value={value ?? def.default ?? ''} onChange={(e) => onChange(e.target.value)}
          className={`${inputCls} max-w-[150px]`} placeholder={def.label} />
      );
  }
}

// ─── The dialog ───

export function BlockEditorDialog({ onClose }: { onClose: () => void }) {
  const selectedIds = useStudioStore((s) => s.selectedIds);
  const objects = useStudioStore((s) => s.objects);
  const gameRules = useStudioStore((s) => s.gameRules);
  const addConsoleMessage = useStudioStore((s) => s.addConsoleMessage);

  const [mode, setMode] = useState<'object' | 'game'>(() => {
    const hasPart = selectedIds.some((id) => {
      const o = objects.get(id);
      return o && isPart(o);
    });
    return hasPart ? 'object' : 'game';
  });
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({ triggers: true, 'game-triggers': true, movement: true });
  // Lazy initializer: this dialog only renders after a user click (never
  // during SSR/hydration), and loadTemplates() degrades to [] when storage
  // is unavailable - so reading templates once during first render is safe
  // and avoids a mount effect.
  const [templates, setTemplates] = useState<CustomTemplate[]>(() => loadTemplates());
  const [dropTarget, setDropTarget] = useState<string | null>(null); // rule id being hovered
  const [saveName, setSaveName] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  const selectedPart: StudioPart | null = useMemo(() => {
    for (const id of selectedIds) {
      const o = objects.get(id);
      if (o && isPart(o)) return o;
    }
    return null;
  }, [selectedIds, objects]);

  // The rules being edited + mutation helpers (object vs game).
  const rules: WeildCodeRule[] = mode === 'object' ? (selectedPart?.rules || []) : gameRules;

  const mutate = useMemo(() => {
    const store = useStudioStore.getState();
    if (mode === 'object' && selectedPart) {
      const partId = selectedPart.id;
      return {
        addRule: (r: WeildCodeRule) => store.addRule(partId, r),
        updateRule: (ruleId: string, updates: Partial<WeildCodeRule>) => store.updateRule(partId, ruleId, updates),
        removeRule: (ruleId: string) => store.removeRule(partId, ruleId),
      };
    }
    return {
      addRule: (r: WeildCodeRule) => store.addGameRule(r),
      updateRule: (ruleId: string, updates: Partial<WeildCodeRule>) => store.updateGameRule(ruleId, updates),
      removeRule: (ruleId: string) => store.removeGameRule(ruleId),
    };
  }, [mode, selectedPart]);

  const categories = useMemo(() => buildCategories(mode), [mode]);

  // Search filtering
  const q = search.trim().toLowerCase();
  const visibleCats = useMemo(() => {
    if (!q) return categories;
    return categories
      .map((c) => ({
        ...c,
        triggers: (c.triggers || []).filter((t) => t.label.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)),
        actions: (c.actions || []).filter((a) => a.label.toLowerCase().includes(q) || a.description.toLowerCase().includes(q)),
      }))
      .filter((c) => (c.triggers?.length ?? 0) + (c.actions?.length ?? 0) > 0);
  }, [categories, q]);
  const visibleTemplates = useMemo(
    () => (q ? templates.filter((t) => t.name.toLowerCase().includes(q)) : templates),
    [templates, q],
  );

  // ── Drop handling ──
  const newAction = (type: string): WeildCodeAction => {
    const def = ACTION_DEFINITIONS.find((a) => a.type === type);
    const params: Record<string, any> = {};
    (def?.params || []).forEach((p) => { params[p.key] = p.default; });
    return { id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, type: type as any, params, enabled: true, ...(def?.hasChildren ? { children: [] } : {}) };
  };

  const handleCanvasDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDropTarget(null);
    const payload = readDrag(e);
    if (!payload) return;

    if (payload.kind === 'trigger') {
      const def = TRIGGER_DEFINITIONS.find((t) => t.type === payload.type);
      if (!def) return;
      if (mode === 'object' && def.gameOnly) {
        addConsoleMessage('warn', `"${def.label}" is a GAME rule - switch to Game rules mode to use it.`);
        return;
      }
      if (mode === 'game' && !def.gameOnly) {
        addConsoleMessage('warn', `"${def.label}" is an OBJECT rule - select a part to use it.`);
        return;
      }
      const rule = createBlankRule('simple');
      rule.name = def.label;
      rule.trigger = { type: def.type, params: {} };
      (def.params || []).forEach((p) => { rule.trigger.params[p.key] = p.default; });
      mutate.addRule(rule);
      addConsoleMessage('success', `Block rule created: ${def.label}`);
      requestAnimationFrame(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' }); });
      return;
    }

    if (payload.kind === 'custom') {
      const tpl = templates.find((t) => t.id === payload.id);
      if (!tpl) return;
      const def = TRIGGER_DEFINITIONS.find((t) => t.type === tpl.rule.trigger.type);
      if (mode === 'object' && def?.gameOnly) {
        addConsoleMessage('warn', `Custom rule "${tpl.name}" uses a GAME trigger - switch to Game rules mode.`);
        return;
      }
      if (mode === 'game' && !def?.gameOnly) {
        addConsoleMessage('warn', `Custom rule "${tpl.name}" uses an OBJECT trigger - select a part first.`);
        return;
      }
      mutate.addRule(JSON.parse(JSON.stringify(tpl.rule)));
      addConsoleMessage('success', `Custom rule "${tpl.name}" added.`);
      return;
    }

    // Action dropped on empty canvas: needs a rule (per current mode).
    if (rules.length === 0) {
      addConsoleMessage('warn', 'Drag a TRIGGER block first - actions attach to a rule.');
      return;
    }
    const target = rules[rules.length - 1];
    mutate.updateRule(target.id, { actions: [...target.actions, newAction(payload.type)] });
  };

  const handleRuleDrop = (e: React.DragEvent, rule: WeildCodeRule) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTarget(null);
    const payload = readDrag(e);
    if (!payload) return;
    if (payload.kind === 'action') {
      mutate.updateRule(rule.id, { actions: [...rule.actions, newAction(payload.type)] });
    }
  };

  const moveAction = (rule: WeildCodeRule, index: number, dir: -1 | 1) => {
    const actions = [...rule.actions];
    const j = index + dir;
    if (j < 0 || j >= actions.length) return;
    [actions[index], actions[j]] = [actions[j], actions[index]];
    mutate.updateRule(rule.id, { actions });
  };

  const updateActionParams = (rule: WeildCodeRule, actionId: string, params: Record<string, any>) => {
    mutate.updateRule(rule.id, {
      actions: rule.actions.map((a) => (a.id === actionId ? { ...a, params } : a)),
    });
  };

  const removeAction = (rule: WeildCodeRule, actionId: string) => {
    mutate.updateRule(rule.id, { actions: rule.actions.filter((a) => a.id !== actionId) });
  };

  const updateTriggerParams = (rule: WeildCodeRule, params: Record<string, any>) => {
    mutate.updateRule(rule.id, { trigger: { ...rule.trigger, params } });
  };

  const saveAsTemplate = (rule: WeildCodeRule) => {
    const name = (saveName || rule.name).trim() || rule.name;
    const tpl: CustomTemplate = {
      id: `tpl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name,
      rule: JSON.parse(JSON.stringify({ ...rule, id: `rule_${Date.now()}_t` })),
    };
    const next = [...templates, tpl];
    setTemplates(next);
    saveTemplates(next);
    setSaveName('');
    addConsoleMessage('success', `Saved custom rule "${name}" - drag it from the Custom category any time.`);
  };

  const deleteTemplate = (id: string) => {
    const next = templates.filter((t) => t.id !== id);
    setTemplates(next);
    saveTemplates(next);
  };

  // ── Sidebar item drag start ──
  const dragStart = (payload: DragPayload) => (e: React.DragEvent) => {
    e.dataTransfer.setData('application/x-wb-block', JSON.stringify(payload));
    e.dataTransfer.effectAllowed = 'copy';
  };

  const SidebarItem = ({ icon, label, color, payload }: { icon: string; label: string; color: string; payload: DragPayload }) => (
    <div
      draggable
      onDragStart={dragStart(payload)}
      className="flex items-center gap-1.5 px-2 py-1.5 rounded-md bg-white/[0.04] border border-white/5 hover:bg-white/10 hover:border-white/15 cursor-grab active:cursor-grabbing transition-colors select-none"
      title="Drag onto the canvas"
    >
      <BlockIcon name={icon} className={`w-3.5 h-3.5 ${color}`} />
      <span className="text-[11px] text-white/75 truncate">{label}</span>
    </div>
  );

  const triggerColor = 'text-amber-400';

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="bg-[#141b2d] border border-white/10 rounded-xl shadow-2xl w-full max-w-5xl h-[80vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-2.5 border-b border-white/10 bg-white/[0.02]">
          <Layers className="w-4 h-4 text-indigo-400" />
          <h3 className="text-sm font-semibold text-white/90">Block Editor</h3>
          {/* Mode toggle */}
          <div className="flex rounded-lg overflow-hidden border border-white/10 text-[10px]">
            <button
              onClick={() => setMode(selectedPart ? 'object' : 'game')}
              disabled={!selectedPart}
              className={`px-2.5 py-1 flex items-center gap-1.5 transition-colors disabled:opacity-40 ${mode === 'object' ? 'bg-indigo-500/30 text-indigo-300' : 'bg-white/5 text-white/50 hover:bg-white/10'}`}
              title={selectedPart ? `Rules on "${selectedPart.name}"` : 'Select a part to edit object rules'}
            >
              <Box className="w-3 h-3" /> Object{selectedPart ? `: ${selectedPart.name}` : ''}
            </button>
            <button
              onClick={() => setMode('game')}
              className={`px-2.5 py-1 flex items-center gap-1.5 transition-colors ${mode === 'game' ? 'bg-pink-500/30 text-pink-300' : 'bg-white/5 text-white/50 hover:bg-white/10'}`}
              title="Rules on the game itself (player join/leave, chat)"
            >
              <Users className="w-3 h-3" /> Game rules
            </button>
          </div>
          <div className="flex-1" />
          <div className="relative">
            <Search className="w-3 h-3 text-white/30 absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search blocks..."
              className="h-7 w-52 text-[11px] bg-white/5 border border-white/10 text-white pl-7 pr-2 rounded-md"
            />
          </div>
          <button onClick={onClose} className="text-white/40 hover:text-white"><X className="w-4 h-4" /></button>
        </div>

        <div className="flex-1 flex min-h-0">
          {/* Sidebar */}
          <div className="w-56 border-r border-white/10 flex flex-col bg-white/[0.01]">
            <div className="flex-1 overflow-y-auto studio-panel p-2 space-y-1">
              {visibleCats.map((cat) => {
                const isOpen = !!open[cat.id] || !!q;
                return (
                  <div key={cat.id}>
                    <button
                      onClick={() => setOpen((o) => ({ ...o, [cat.id]: !isOpen }))}
                      className="w-full flex items-center gap-1 px-1.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/40 hover:text-white/70"
                    >
                      {isOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                      <span className={cat.color}>{cat.label}</span>
                      <span className="ml-auto text-white/20 normal-case">{(cat.triggers?.length ?? 0) + (cat.actions?.length ?? 0)}</span>
                    </button>
                    {isOpen && (
                      <div className="space-y-1 pl-1 pb-1">
                        {cat.triggers?.map((t) => (
                          <SidebarItem key={t.type} icon={t.icon} label={t.label} color={triggerColor} payload={{ kind: 'trigger', type: t.type, gameOnly: t.gameOnly }} />
                        ))}
                        {cat.actions?.map((a) => (
                          <SidebarItem key={a.type} icon={a.icon} label={a.label} color={cat.color} payload={{ kind: 'action', type: a.type }} />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Custom rules category */}
              <div>
                <button
                  onClick={() => setOpen((o) => ({ ...o, custom: !o.custom }))}
                  className="w-full flex items-center gap-1 px-1.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/40 hover:text-white/70"
                >
                  {(open.custom || q) ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                  <span className="text-lime-400">Custom Rules</span>
                  <span className="ml-auto text-white/20 normal-case">{visibleTemplates.length}</span>
                </button>
                {(open.custom || q) && (
                  <div className="space-y-1 pl-1 pb-2">
                    {visibleTemplates.length === 0 && (
                      <p className="text-[9px] text-white/25 px-2 py-1 leading-relaxed">
                        Save a rule stack as a custom rule (the 💾 button on any canvas rule) and it appears here - drag it into any world.
                      </p>
                    )}
                    {visibleTemplates.map((t) => (
                      <div key={t.id} className="group flex items-center gap-1">
                        <div
                          draggable
                          onDragStart={dragStart({ kind: 'custom', id: t.id })}
                          className="flex-1 flex items-center gap-1.5 px-2 py-1.5 rounded-md bg-white/[0.04] border border-white/5 hover:bg-white/10 hover:border-white/15 cursor-grab active:cursor-grabbing transition-colors min-w-0"
                          title="Drag onto the canvas"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-lime-400 shrink-0" />
                          <span className="text-[11px] text-white/75 truncate">{t.name}</span>
                        </div>
                        <button onClick={() => deleteTemplate(t.id)} className="opacity-0 group-hover:opacity-100 text-white/30 hover:text-red-400 shrink-0" title="Delete template">
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Canvas */}
          <div className="flex-1 flex flex-col min-w-0">
            <div className="px-3 py-1.5 border-b border-white/5 flex items-center gap-2 text-[10px] text-white/40">
              <Play className="w-3 h-3" />
              {mode === 'object'
                ? `Rules on "${selectedPart?.name ?? 'no part'}" - drag a trigger block below to start a rule`
                : 'Game rules - they fire for every player (join, leave, chat)'}
              <span className="ml-auto">{rules.length} rule(s)</span>
            </div>
            <div
              ref={scrollRef}
              className="flex-1 overflow-y-auto studio-panel p-4 space-y-4"
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
              onDrop={handleCanvasDrop}
            >
              {mode === 'object' && !selectedPart && (
                <div className="text-center py-12">
                  <Box className="w-8 h-8 text-white/10 mx-auto mb-2" />
                  <p className="text-xs text-white/40">Select a part in the scene to edit its rules</p>
                  <p className="text-[10px] text-white/25 mt-1">or switch to Game rules</p>
                </div>
              )}
              {!(mode === 'object' && !selectedPart) && rules.length === 0 && (
                <div className="border-2 border-dashed border-white/10 rounded-xl py-14 text-center">
                  <Zap className="w-8 h-8 text-amber-400/30 mx-auto mb-2" />
                  <p className="text-xs text-white/50">Drag a TRIGGER block here to start a rule</p>
                  <p className="text-[10px] text-white/25 mt-1">then drag actions onto the rule to build its behavior</p>
                </div>
              )}
              {rules.map((rule) => {
                const trigDef = TRIGGER_DEFINITIONS.find((t) => t.type === rule.trigger.type);
                return (
                  <div
                    key={rule.id}
                    onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; setDropTarget(rule.id); }}
                    onDragLeave={() => setDropTarget((t) => (t === rule.id ? null : t))}
                    onDrop={(e) => handleRuleDrop(e, rule)}
                    className={`rounded-xl border transition-colors ${dropTarget === rule.id ? 'border-indigo-400/50 bg-indigo-500/5' : 'border-white/10 bg-white/[0.02]'}`}
                  >
                    {/* Trigger block */}
                    <div className="flex items-start gap-2 px-3 py-2 bg-amber-500/10 border-b border-amber-500/20 rounded-t-xl">
                      <BlockIcon name={trigDef?.icon || 'Zap'} className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-amber-200 truncate">{trigDef?.label || rule.trigger.type}</span>
                          <label className="flex items-center gap-1 ml-auto" title="Enable / disable this rule">
                            <input type="checkbox" checked={rule.enabled}
                              onChange={(e) => mutate.updateRule(rule.id, { enabled: e.target.checked })}
                              className="accent-amber-500" />
                            <span className="text-[9px] text-white/40">{rule.enabled ? 'on' : 'off'}</span>
                          </label>
                          <button onClick={() => saveAsTemplate(rule)} className="text-white/30 hover:text-lime-400" title="Save this stack as a custom rule">
                            <Save className="w-3.5 h-3.5" />
                          </button>
                          <button onClick={() => mutate.removeRule(rule.id)} className="text-white/30 hover:text-red-400" title="Delete rule">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {(trigDef?.params || []).length > 0 && (
                          <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1">
                            {(trigDef?.params || []).map((p) => (
                              <label key={p.key} className="flex items-center gap-1 text-[9px] text-white/40">
                                {p.label}
                                <ParamEditor def={p as any} value={rule.trigger.params?.[p.key]}
                                  onChange={(v) => updateTriggerParams(rule, { ...rule.trigger.params, [p.key]: v })} />
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Action blocks */}
                    <div className="px-3 py-2 space-y-1.5">
                      {rule.actions.length === 0 && (
                        <p className="text-[10px] text-white/25 py-1 text-center">drag action blocks onto this rule</p>
                      )}
                      {rule.actions.map((action, idx) => {
                        const def = ACTION_DEFINITIONS.find((a) => a.type === action.type);
                        return (
                          <div key={action.id} className="flex items-start gap-2 px-2.5 py-1.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20">
                            <BlockIcon name={def?.icon || 'Zap'} className="w-3.5 h-3.5 text-indigo-300 shrink-0 mt-0.5" />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[11px] text-indigo-200 truncate">{def?.label || action.type}</span>
                                <div className="ml-auto flex items-center gap-1 shrink-0">
                                  <button onClick={() => moveAction(rule, idx, -1)} disabled={idx === 0} className="text-white/30 hover:text-white/70 disabled:opacity-20" title="Move up">
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button onClick={() => moveAction(rule, idx, 1)} disabled={idx === rule.actions.length - 1} className="text-white/30 hover:text-white/70 disabled:opacity-20" title="Move down">
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                  <button onClick={() => removeAction(rule, action.id)} className="text-white/30 hover:text-red-400" title="Remove action">
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                              {(def?.params || []).length > 0 && (
                                <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1">
                                  {(def?.params || []).map((p) => (
                                    <label key={p.key} className="flex items-center gap-1 text-[9px] text-white/40">
                                      {p.label}
                                      <ParamEditor def={p as any} value={action.params?.[p.key]}
                                        onChange={(v) => updateActionParams(rule, action.id, { ...action.params, [p.key]: v })} />
                                    </label>
                                  ))}
                                </div>
                              )}
                              {action.children && action.children.length > 0 && (
                                <div className="ml-3 mt-1 pl-2 border-l border-indigo-400/20 space-y-1">
                                  {action.children.map((child) => {
                                    const cdef = ACTION_DEFINITIONS.find((a) => a.type === child.type);
                                    return (
                                      <div key={child.id} className="flex items-center gap-1.5 px-2 py-1 rounded bg-white/5">
                                        <BlockIcon name={cdef?.icon || 'Zap'} className="w-3 h-3 text-white/50" />
                                        <span className="text-[10px] text-white/60">{cdef?.label || child.type}</span>
                                      </div>
                                    );
                                  })}
                                  <p className="text-[9px] text-white/25 pl-1">(nested actions - edit them in the Logic panel)</p>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {/* Custom-rule name field */}
              {templates.length >= 0 && (
                <div className="flex items-center gap-2 pt-1">
                  <Laptop className="w-3 h-3 text-lime-400/60" />
                  <input
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    placeholder="Name for 'Save as custom rule' (optional)"
                    className="h-6 flex-1 max-w-[240px] text-[10px] bg-white/5 border border-white/10 text-white px-2 rounded"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
