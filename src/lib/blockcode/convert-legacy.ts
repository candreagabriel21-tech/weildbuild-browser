// ═══════════════════════════════════════════════════════════════════
// WeildBuild Block Code - Legacy rule converter (v2.0)
// ═══════════════════════════════════════════════════════════════════
// Converts the old WeildCode trigger/action rules into block code, so
// every game built before block coding keeps working 1:1 and becomes
// editable in the new block editor. Pure module: the same file is
// used by the browser runtime AND the multiplayer server.

import type { WbBlock, WbState } from './interpreter';

// ─── Legacy shapes (structural copies of the old rule types) ───
export interface LegacyAction {
  id?: string;
  type: string;
  enabled?: boolean;
  params: Record<string, any>;
  children?: LegacyAction[];
}
export interface LegacyRule {
  id: string;
  name?: string;
  enabled?: boolean;
  trigger: { type: string; params: Record<string, any> };
  actions: LegacyAction[];
}

// ─── Small block-JSON builders ───
const BLK = (type: string, fields: Record<string, any> = {}, inputs: Record<string, any> = {}, x = 0, y = 0): WbBlock =>
  ({ type, x, y, ...(Object.keys(fields).length ? { fields } : {}), ...(Object.keys(inputs).length ? { inputs } : {}) });

const numShadow = (v: any, def = 0) => ({ shadow: { type: 'math_number', fields: { NUM: Number(v) || def } } });
const textShadow = (v: any) => ({ shadow: { type: 'text', fields: { TEXT: String(v ?? '') } } });
const substack = (blocks: WbBlock[]) => (blocks.length ? { block: blocks[0] } : {});

/** Chain a list of statement blocks: first.next = second, ... */
function chain(blocks: WbBlock[]): WbBlock | null {
  if (blocks.length === 0) return null;
  for (let i = 0; i < blocks.length - 1; i++) blocks[i].next = { block: blocks[i + 1] };
  return blocks[0];
}

const vec = (p: any, def: Record<string, number> = { x: 0, y: 0, z: 0 }) => ({
  X: numShadow(p?.x ?? def.x, def.x),
  Y: numShadow(p?.y ?? def.y, def.y),
  Z: numShadow(p?.z ?? def.z, def.z),
});

// ─── Trigger -> hat block ───
function triggerToHat(rule: LegacyRule, x: number, y: number): WbBlock | null {
  const T = rule.trigger.type;
  const P = rule.trigger.params || {};
  switch (T) {
    case 'when_created': return BLK('wb_obj_when_created', {}, {}, x, y);
    case 'when_clicked': return BLK('wb_obj_when_clicked', {}, {}, x, y);
    case 'when_touched': return BLK('wb_obj_when_touched', { TOUCH: P.filter || 'any' }, {}, x, y);
    case 'when_destroyed': return BLK('wb_obj_when_destroyed', {}, {}, x, y);
    case 'on_timer':
      return BLK('wb_obj_on_timer', { TIMER_MODE: P.repeat === 'once' ? 'once after' : 'every' }, { SECONDS: numShadow(P.intervalSeconds || 1, 1) }, x, y);
    case 'when_variable_equals': {
      const raw = P.value ?? 0;
      const isNum = typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '' && !isNaN(Number(raw)));
      return BLK('wb_obj_when_var_equals', { SCOPE: P.scope === 'object' ? 'object' : 'global', NAME: P.variableName || 'Score' }, { VALUE: isNum ? numShadow(Number(raw)) : textShadow(raw) }, x, y);
    }
    case 'when_variable_changes':
      return BLK('wb_obj_when_var_changes', { SCOPE: P.scope === 'object' ? 'object' : 'global', NAME: P.variableName || 'Score' }, {}, x, y);
    case 'when_weather_is':
      return BLK('wb_obj_when_weather_is', { WEATHER: P.weatherType || 'rain' }, {}, x, y);
    case 'when_time_is':
      if (P.timeMode === 'period') return BLK('wb_obj_when_time_period', { PERIOD: P.period || 'noon' }, {}, x, y);
      return BLK('wb_obj_when_time_exact', { TIME: P.timeValue || '12:00' }, {}, x, y);
    case 'when_coinflip':
      return BLK('wb_obj_when_coinflip', { REPEAT: P.repeat === 'once' ? 'once' : 'every' }, { CHANCE: numShadow(P.chancePercent ?? 50, 50) }, x, y);
    case 'when_condition':
      return BLK('wb_obj_when_condition', { CONDITION: P.condition || 'anchored' }, {}, x, y);
    case 'on_property_change':
      return BLK('wb_obj_when_property_changed', { PROPERTY: P.property || 'any' }, {}, x, y);
    default:
      return null;
  }
}

// ─── Action -> statement block ───
interface ConvertOut { blocks: WbBlock[]; synthRules: WbBlock[] }  // synthRules: extra top-level define hats
let synthCounter = 0;

function actionToBlock(a: LegacyAction, x: number, y: number, out: ConvertOut): WbBlock | null {
  const P = a.params || {};
  const childBlocks: WbBlock[] = [];
  (a.children || []).forEach((c) => {
    const b = actionToBlock(c, x, y + 40, out);
    if (b) childBlocks.push(b);
  });
  switch (a.type) {
    case 'create_part':
      return BLK('wb_create_part', { SHAPE: P.partType || 'Block', NAME: P.partName || 'NewPart', COLOR: P.color || '#4ff7f5' }, vec(P.position, { x: 0, y: 1, z: 0 }), x, y);
    case 'delete_part':
    case 'remove_from_workspace': // v2.0: permanent removal retires to the safe session delete
      return BLK('wb_delete_part', { TARGET: P.target === 'named' ? 'named' : 'self', NAME: P.targetName || '' }, {}, x, y);
    case 'move':
      return BLK('wb_move', { TARGET: 'self', MODE: P.mode === 'absolute' ? 'absolute' : 'offset' }, vec(P.position, { x: 0, y: 1, z: 0 }), x, y);
    case 'rotate':
      return BLK('wb_rotate', { TARGET: 'self' }, vec(P.rotation, { x: 0, y: 90, z: 0 }), x, y);
    case 'resize': {
      const mode = P.mode === 'absolute' ? 'absolute' : P.mode === 'multiply' ? 'multiply' : 'offset';
      return BLK('wb_resize', { TARGET: 'self', MODE: mode }, vec(P.size, { x: 1, y: 1, z: 1 }), x, y);
    }
    case 'change_color': return BLK('wb_set_color', { TARGET: 'self', COLOR: P.color || '#ff0000' }, {}, x, y);
    case 'change_material': return BLK('wb_set_material', { TARGET: 'self', MATERIAL: P.material || 'Plastic' }, {}, x, y);
    case 'change_transparency': return BLK('wb_set_transparency', { TARGET: 'self' }, { N: numShadow(P.transparency ?? 0.5, 0.5) }, x, y);
    case 'apply_force': return BLK('wb_apply_force', { TARGET: 'self' }, vec(P.force, { x: 0, y: 50, z: 0 }), x, y);
    case 'apply_explosion':
    case 'explode': {
      const r = P.radius || 8;
      const power = r <= 8 ? 'small' : r <= 14 ? 'medium' : r <= 22 ? 'large' : 'huge';
      return BLK('wb_explode', { TARGET: 'self', POWER: power }, {}, x, y);
    }
    case 'play_sound': return BLK('wb_play_sound', { SOUND: P.sound || 'click' }, { VOL: numShadow(P.volume ?? 0.6, 0.6) }, x, y);
    case 'visual_effect': {
      const effType = String(P.effectType || 'Fire');
      const eff = effType === 'Light' ? 'Light' : effType === 'Smoke' ? 'Smoke' : 'Fire';
      return BLK('wb_add_effect', { EFFECT: eff, TARGET: 'self', COLOR: P.color || (eff === 'Light' ? '#ffeb3b' : eff === 'Smoke' ? '#666666' : '#ff6600') }, { SIZE: numShadow(P.size || 3, 3) }, x, y);
    }
    case 'go_on_fire': return BLK('wb_add_effect', { EFFECT: 'Fire', TARGET: 'self', COLOR: P.color || '#ff6600' }, { SIZE: numShadow(P.size || 3, 3) }, x, y);
    case 'light_up': {
      const range = P.range ?? 10;
      return BLK('wb_add_effect', { EFFECT: 'Light', TARGET: 'self', COLOR: P.color || '#ffeb3b' }, { SIZE: numShadow(range / 3, 3) }, x, y);
    }
    case 'release_smoke': return BLK('wb_add_effect', { EFFECT: 'Smoke', TARGET: 'self', COLOR: P.color || '#666666' }, { SIZE: numShadow(P.size || 3, 3) }, x, y);
    case 'extinguish': return BLK('wb_remove_effect', { EFFECT: 'Fire', TARGET: 'self' }, { FADE: numShadow(P.fadeDuration ?? 1, 1) }, x, y);
    case 'disable_light': return BLK('wb_remove_effect', { EFFECT: 'Light', TARGET: 'self' }, { FADE: numShadow(P.fadeDuration ?? 1, 1) }, x, y);
    case 'clear_smoke': return BLK('wb_remove_effect', { EFFECT: 'Smoke', TARGET: 'self' }, { FADE: numShadow(P.fadeDuration ?? 1, 1) }, x, y);
    case 'wait': return BLK('wb_wait', {}, { T: numShadow(P.seconds || 1, 1) }, x, y);
    case 'teleport_player': return BLK('wb_teleport_player', { PTARGET: 'triggering' }, vec(P.position, { x: 0, y: 5, z: 0 }), x, y);
    case 'teleport_player_to_part':
      return BLK('wb_teleport_player_to_object', { PTARGET: 'triggering', TARGET: 'named', NAME: P.targetName || '', FACE: P.face || 'top' }, {}, x, y);
    case 'modify_player_health':
      return BLK('wb_set_player_health', { MODE: P.relative !== false ? 'add' : 'set', PTARGET: 'triggering' }, { N: numShadow(P.health ?? 0) }, x, y);
    case 'kill_player': return BLK('wb_kill_player', { PTARGET: 'triggering' }, {}, x, y);
    case 'heal_player': return BLK('wb_heal_player', { PTARGET: 'triggering' }, {}, x, y);
    case 'repeat': {
      const b = BLK('wb_repeat', {}, { N: numShadow(P.count || 3, 3) }, x, y);
      b.inputs = { N: numShadow(P.count || 3, 3), SUBSTACK: substack(childBlocks) };
      return b;
    }
    case 'repeat_every': {
      const b = BLK('wb_repeat_every', {}, { SECONDS: numShadow(P.intervalSeconds || 2, 2), SUBSTACK: substack(childBlocks) }, x, y);
      return b;
    }
    case 'tell_object': {
      // The old action carried its behavior inline; block code routes through
      // a named custom rule. Synthesize one and reference it.
      synthCounter++;
      const ruleName = `legacy tell ${synthCounter}`;
      const defineHat = BLK('wb_rule_define', { NAME: ruleName }, {}, x + 460, y);
      const body = chain(childBlocks);
      if (body) defineHat.next = { block: body };
      out.synthRules.push(defineHat);
      return BLK('wb_tell_object', { NAME: P.targetName || '', RULE: ruleName }, {}, x, y);
    }
    case 'print_message':
      return BLK('wb_show_message', { PTARGET: 'everyone' }, { TEXT: textShadow(P.message || 'Hello, world!'), DUR: numShadow(P.duration ?? 3, 3) }, x, y);
    case 'show_name':
      return BLK('wb_show_name', { TARGET: 'self' }, { TEXT: textShadow(String(P.text || 'Hello').substring(0, 12)), DUR: numShadow(P.duration ?? 5, 5) }, x, y);
    case 'create_copy':
      return BLK('wb_create_copy', { TARGET: P.target === 'named' ? 'named' : 'self', NAME: P.targetName || '' }, { COUNT: numShadow(Math.min(P.count || 1, 20), 1), ...vec(P.offset, { x: 2, y: 0, z: 0 }) }, x, y);
    case 'set_variable': {
      const raw = P.value ?? 0;
      const isNum = typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '' && !isNaN(Number(raw)));
      if (P.scope === 'object') {
        return BLK('wb_set_object_var', { NAME: P.variableName || 'Health', TARGET: 'self' }, { VALUE: isNum ? numShadow(Number(raw)) : textShadow(raw) }, x, y);
      }
      return BLK('wb_set_global_var', { NAME: P.variableName || 'Score' }, { VALUE: isNum ? numShadow(Number(raw)) : textShadow(raw) }, x, y);
    }
    case 'change_variable': {
      const expr = String(P.expression || '');
      const add = expr.match(/^\s*variable\s*\+\s*(\d+(\.\d+)?)\s*$/);
      const sub = expr.match(/^\s*variable\s*-\s*(\d+(\.\d+)?)\s*$/);
      const mul = expr.match(/^\s*variable\s*\*\s*(\d+(\.\d+)?)\s*$/);
      const div = expr.match(/^\s*variable\s*\/\s*(\d+(\.\d+)?)\s*$/);
      const lit = expr.match(/^\s*(-?\d+(\.\d+)?)\s*$/);
      const N = (m: RegExpMatchArray) => Number(m[1]);
      let mode = 'add', delta: number | null = null, isSet = false, setVal = 0;
      if (add) delta = N(add);
      else if (sub) { mode = 'subtract'; delta = N(sub); }
      else if (mul) { mode = 'multiply'; delta = N(mul); }
      else if (div && Number(div[1]) !== 0) { mode = 'multiply'; delta = 1 / Number(div[1]); }
      else if (lit) { isSet = true; setVal = N(lit); }
      else { delta = 0; } // unrecognized expression: safe no-op change
      if (P.scope === 'object') {
        if (isSet) return BLK('wb_set_object_var', { NAME: P.variableName || 'Health', TARGET: 'self' }, { VALUE: numShadow(setVal) }, x, y);
        return BLK('wb_change_object_var', { MODE: mode, NAME: P.variableName || 'Health', TARGET: 'self' }, { N: numShadow(delta) }, x, y);
      }
      if (isSet) return BLK('wb_set_global_var', { NAME: P.variableName || 'Score' }, { VALUE: numShadow(setVal) }, x, y);
      return BLK('wb_change_global_var', { MODE: mode, NAME: P.variableName || 'Score' }, { N: numShadow(delta) }, x, y);
    }
    // send_to_universe and add_rule are intentionally not converted:
    // universe hops were editor-only and add_rule is replaced by custom rules.
    default:
      return null;
  }
}

// ─── Convert all rules of one part into a workspace state ───
export function convertLegacyRules(rules: LegacyRule[]): WbState {
  const out: ConvertOut = { blocks: [], synthRules: [] };
  let i = 0;
  for (const rule of rules) {
    if (rule.enabled === false) continue;
    const x = 20 + (i % 4) * 460;
    const y = 20 + Math.floor(i / 4) * 260;
    const hat = triggerToHat(rule, x, y);
    if (!hat) continue;
    const stmts: WbBlock[] = [];
    for (const a of rule.actions || []) {
      if (a && a.enabled !== false) {
        const b = actionToBlock(a, x + 60, y + 80, out);
        if (b) stmts.push(b);
      }
    }
    const first = chain(stmts);
    if (first) hat.next = { block: first };
    out.blocks.push(hat);
    i++;
  }
  out.blocks.push(...out.synthRules);
  return { blocks: { languageVersion: 0, blocks: out.blocks } };
}

/** Parse a stored blockCode string; returns null when empty/corrupt. */
export function parseBlockCode(code: string | null | undefined): WbState | null {
  if (!code) return null;
  try {
    const parsed = JSON.parse(code);
    if (parsed && parsed.blocks && Array.isArray(parsed.blocks.blocks)) return parsed as WbState;
    // Tolerate a raw serialized state without the {v, ws} wrapper.
    if (parsed && Array.isArray((parsed as any).blocks)) return parsed as WbState;
  } catch { /* fall through */ }
  return null;
}
