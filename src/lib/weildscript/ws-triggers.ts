// ═══════════════════════════════════════════════════════════════════
// WeildScript — trigger syntax table (v1.0)
// ═══════════════════════════════════════════════════════════════════
// Every trigger, written. Patterns are tried top to bottom (specific
// phrasings first, generic "when <name> is <value>" last); the first
// match wins. `emit` renders the canonical written form, so a rule
// that round trips blocks → text → blocks comes back unchanged.

import { TRIGGER_DEFINITIONS, TriggerType } from '../weildcode-types';
import { numValue, strValue, unquote, numToText, isWbVarRef, isWbExprRef } from './ws-shared';

export interface TriggerPattern {
  /** Anchored, case-insensitive; matched WITHOUT the trailing colon. */
  re: RegExp;
  /** Named groups → provided params. A "__WS_ERR__..." string = error. */
  map: (m: Record<string, string>) => Record<string, any> | string;
}

export interface TriggerSyntaxEntry {
  type: TriggerType;
  patterns: TriggerPattern[];
  /** Canonical written form (no trailing colon). */
  emit: (params: Record<string, any>) => string;
  /** Example used by the cheat sheet and the test suite. */
  example: string;
}

// ─── Small mappers ───

function scopeOf(tok: string | undefined): string {
  return tok === 'object' ? 'object' : 'global';
}

/** "the score" → "score"; also unquotes '"score"'. */
function stripThe(name: string): string {
  const t = name.replace(/^the\s+/i, '').trim();
  return unquote(t) ?? t;
}

// numValue / strValue return a "__WS_ERR__..." string on bad input; the
// parser surfaces it as a friendly line error, so mappers pass through.

// ─── The table (ORDER MATTERS: specific → generic) ───

/** Variable name for display: empty names emit as "" so they round trip. */
function nameText(name: unknown): string {
  const s = String(name ?? '');
  return s === '' ? '""' : s;
}

export const TRIGGER_SYNTAX: TriggerSyntaxEntry[] = [
  // ── when_time_is ──
  {
    type: 'when_time_is',
    patterns: [
      { re: /^when (?:the )?time is (?<t>\d{1,2}:\d{2})$/i, map: (m) => ({ timeValue: m.t }) },
      { re: /^when (?:the )?time is (?<p>dawn|morning|noon|afternoon|dusk|evening|midnight)$/i, map: (m) => ({ timeMode: 'period', period: m.p }) },
    ],
    emit: (p) => (p.timeMode === 'period'
      ? `when time is ${p.period}`
      : `when time is ${p.timeValue}`),
    example: 'when time is 16:45',
  },

  // ── when_weather_is ──
  {
    type: 'when_weather_is',
    patterns: [{
      re: /^when (?:the )?weather is (?<w>clear|sunny|cloudy|rain|raining|snow|snowing)$/i,
      map: (m) => ({
        weatherType: ({ clear: 'clear', sunny: 'clear', cloudy: 'cloudy', rain: 'rain', raining: 'rain', snow: 'snow', snowing: 'snow' } as Record<string, string>)[m.w],
      }),
    }],
    emit: (p) => `when weather is ${p.weatherType}`,
    example: 'when weather is rain',
  },

  // ── on_property_change ──
  {
    type: 'on_property_change',
    patterns: [
      { re: /^when (?:any |the )?property changes$/i, map: () => ({ property: 'any' }) },
      { re: /^when (?:the |this )?(?<p>position|color|colour|size|transparency|material) changes$/i, map: (m) => ({ property: m.p === 'colour' ? 'color' : m.p }) },
    ],
    emit: (p) => (p.property === 'any' ? 'when property changes' : `when the ${p.property} changes`),
    example: 'when the color changes',
  },

  // ── on_player_join ──
  {
    type: 'on_player_join',
    patterns: [
      { re: /^when (?:a |any )?player joins$/i, map: () => ({ username: '' }) },
      { re: /^when player (?<u>"[^"]*"|\S+) joins$/i, map: (m) => ({ username: unquote(m.u) ?? m.u }) },
      { re: /^when (?<u>"[^"]*"|\S+) joins$/i, map: (m) => ({ username: unquote(m.u) ?? m.u }) },
    ],
    emit: (p) => (p.username ? `when "${p.username}" joins` : 'when a player joins'),
    example: 'when a player joins',
  },

  // ── on_player_leave ──
  {
    type: 'on_player_leave',
    patterns: [
      { re: /^when (?:a |any )?player leaves$/i, map: () => ({ username: '' }) },
      { re: /^when player (?<u>"[^"]*"|\S+) leaves$/i, map: (m) => ({ username: unquote(m.u) ?? m.u }) },
      { re: /^when (?<u>"[^"]*"|\S+) leaves$/i, map: (m) => ({ username: unquote(m.u) ?? m.u }) },
    ],
    emit: (p) => (p.username ? `when "${p.username}" leaves` : 'when a player leaves'),
    example: 'when a player leaves',
  },

  // ── on_chat_message ──
  {
    type: 'on_chat_message',
    patterns: [
      { re: /^when (?<u>"[^"]*"|\S+) chats containing (?<c>.+)$/i, map: (m) => ({ username: unquote(m.u) ?? m.u, contains: unquote(m.c) ?? m.c.trim() }) },
      { re: /^when (?<u>"[^"]*"|\S+) chats (?<c>"[^"]*"|'[^']*'|\S+)$/i, map: (m) => ({ username: unquote(m.u) ?? m.u, contains: unquote(m.c) ?? m.c }) },
      { re: /^when (?<u>"[^"]*"|\S+) chats$/i, map: (m) => ({ username: unquote(m.u) ?? m.u }) },
      { re: /^when (?:a |any )?player chats containing (?<c>.+)$/i, map: (m) => ({ contains: unquote(m.c) ?? m.c.trim() }) },
      { re: /^when (?:a |any )?player chats (?<c>"[^"]*"|'[^']*'|\S+)$/i, map: (m) => ({ contains: unquote(m.c) ?? m.c }) },
      { re: /^when (?:a |any )?player chats$/i, map: () => ({}) },
    ],
    emit: (p) => {
      const who = p.username ? `"${p.username}"` : 'a player';
      if (p.contains) return `when ${who} chats containing "${p.contains}"`;
      return `when ${who} chats`;
    },
    example: 'when a player chats containing "fire"',
  },

  // ── when_condition (specific checks first) ──
  {
    type: 'when_condition',
    patterns: [
      { re: /^when (?:this |it )?is anchored$/i, map: () => ({ condition: 'anchored' }) },
      { re: /^when (?:this |it )?can collide$/i, map: () => ({ condition: 'canCollide' }) },
      { re: /^when (?:this |it )?has an effect$/i, map: () => ({ condition: 'hasEffect' }) },
      { re: /^when (?:this |it )?has a body mover$/i, map: () => ({ condition: 'hasBodyMover' }) },
      { re: /^when (?:this |it )?is welded$/i, map: () => ({ condition: 'isWelded' }) },
      { re: /^when (?:this |it )?is roped$/i, map: () => ({ condition: 'isRoped' }) },
      {
        re: /^when (?:the )?shape is (?:a )?(?<s>block|sphere|cylinder|wedge)$/i,
        map: (m) => ({ condition: { block: 'shapeBlock', sphere: 'shapeSphere', cylinder: 'shapeCylinder', wedge: 'shapeWedge' }[m.s]! }),
      },
      {
        re: /^when property (?<p>size|rotation|color|colour|material|friction|elasticity|density|mass|transparency|reflectance|name) is (?<v>.+)$/i,
        map: (m) => ({ condition: 'propertyEquals', propertyName: m.p === 'colour' ? 'color' : m.p, propertyValue: (unquote(m.v) ?? m.v).trim() }),
      },
    ],
    emit: (p) => {
      const phrases: Record<string, string> = {
        anchored: 'when this is anchored',
        canCollide: 'when this can collide',
        hasEffect: 'when this has an effect',
        hasBodyMover: 'when this has a body mover',
        isWelded: 'when this is welded',
        isRoped: 'when this is roped',
        shapeBlock: 'when shape is block',
        shapeSphere: 'when shape is sphere',
        shapeCylinder: 'when shape is cylinder',
        shapeWedge: 'when shape is wedge',
      };
      if (p.condition === 'propertyEquals') return `when property ${p.propertyName} is ${p.propertyValue}`;
      return phrases[p.condition] ?? 'when this is anchored';
    },
    example: 'when this is anchored',
  },

  // ── when_touched ──
  {
    type: 'when_touched',
    patterns: [{
      re: /^when (?:this |it )?(?:is )?touched(?: by (?<f>players?|parts?|anything|any))?$/i,
      map: (m) => ({
        filter: m.f
          ? ({ players: 'player', player: 'player', parts: 'parts', part: 'parts', anything: 'any', any: 'any' } as Record<string, string>)[m.f]!
          : 'any',
      }),
    }],
    emit: (p) => (p.filter === 'player' ? 'when touched by players' : p.filter === 'parts' ? 'when touched by parts' : 'when touched'),
    example: 'when touched by players',
  },

  // ── when_created ──
  {
    type: 'when_created',
    patterns: [{ re: /^when (?:this |it )?(?:is |was )?created$/i, map: () => ({}) }],
    emit: () => 'when created',
    example: 'when created',
  },

  // ── when_clicked ──
  {
    type: 'when_clicked',
    patterns: [{ re: /^when (?:this |it )?(?:is )?clicked$/i, map: () => ({}) }],
    emit: () => 'when clicked',
    example: 'when clicked',
  },

  // ── when_destroyed ──
  {
    type: 'when_destroyed',
    patterns: [{ re: /^when (?:this |it )?(?:is |was )?destroyed$/i, map: () => ({}) }],
    emit: () => 'when destroyed',
    example: 'when destroyed',
  },

  // ── on_timer ──
  {
    type: 'on_timer',
    patterns: [
      { re: /^every (?<n>.+?) seconds?$/i, map: (m) => ({ intervalSeconds: numValue(m.n), repeat: 'every' }) },
      { re: /^after (?<n>.+?) seconds?$/i, map: (m) => ({ intervalSeconds: numValue(m.n), repeat: 'once' }) },
      { re: /^on (?:a )?timer every (?<n>.+?) seconds?$/i, map: (m) => ({ intervalSeconds: numValue(m.n), repeat: 'every' }) },
      { re: /^on (?:a )?timer after (?<n>.+?) seconds?$/i, map: (m) => ({ intervalSeconds: numValue(m.n), repeat: 'once' }) },
    ],
    emit: (p) => {
      const n = numText(p.intervalSeconds);
      const word = typeof p.intervalSeconds === 'number' && p.intervalSeconds === 1 ? 'second' : 'seconds';
      return p.repeat === 'once'
        ? `after ${n} ${word}`
        : `every ${n} ${word}`;
    },
    example: 'every 2 seconds',
  },

  // ── when_coinflip ──
  {
    type: 'when_coinflip',
    patterns: [
      { re: /^(?:with|at) (?<c>.+?)% chance(?<once> once)?$/i, map: (m) => ({ chancePercent: numValue(m.c), repeat: m.once ? 'once' : 'every' }) },
      { re: /^coin ?flip (?<c>.+?)%(?<once> once| every second)?$/i, map: (m) => ({ chancePercent: numValue(m.c), repeat: m.once && /once/i.test(m.once) ? 'once' : 'every' }) },
    ],
    emit: (p) => `with ${numText(p.chancePercent)}% chance${p.repeat === 'once' ? ' once' : ''}`,
    example: 'with 50% chance',
  },

  // ── when_variable_changes (before the equals form: "changes" ≠ "is") ──
  {
    type: 'when_variable_changes',
    patterns: [{
      re: /^when (?:(?<scope>object|global) |the )?(?<name>.+?) changes$/i,
      map: (m) => ({ variableName: stripThe(m.name), scope: scopeOf(m.scope) }),
    }],
    emit: (p) => `when ${p.scope === 'object' ? 'object ' : ''}${nameText(p.variableName)} changes`,
    example: 'when score changes',
  },

  // ── when_variable_equals (most generic "when X is Y" — LAST) ──
  {
    type: 'when_variable_equals',
    patterns: [{
      re: /^when (?:(?<scope>object|global) |the )?(?<name>.+?) (?:is|equals|equals to|is equal to) (?<val>.+)$/i,
      map: (m) => ({ variableName: stripThe(m.name), value: strValue(m.val), scope: scopeOf(m.scope) }),
    }],
    emit: (p) => {
      let s = `when ${p.scope === 'object' ? 'object ' : ''}${nameText(p.variableName)} is ${strText(p.value)}`;
      if (p.checkInterval !== undefined && p.checkInterval !== 0.5
        && (typeof p.checkInterval === 'number' || isWbVarRef(p.checkInterval) || isWbExprRef(p.checkInterval))) {
        const ci = numText(p.checkInterval);
        const word = p.checkInterval === 1 ? 'second' : 'seconds';
        s += ` checked every ${ci} ${word}`;
      }
      return s;
    },
    example: 'when score is 10',
  },
];

function numText(v: unknown): string {
  if (v !== null && typeof v === 'object' && typeof (v as any).__wb_var === 'string') return (v as any).__wb_var;
  if (v !== null && typeof v === 'object' && typeof (v as any).__wb_expr === 'string') return (v as any).__wb_expr;
  const n = Number(v);
  return isFinite(n) ? String(n) : String(v ?? 0);
}

function strText(v: unknown): string {
  if (v !== null && typeof v === 'object') return numText(v);
  const s = String(v ?? '');
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return s;
  return s === '' ? '""' : `"${s}"`;
}

/** Look up a syntax entry by trigger type. */
export function triggerSyntax(type: TriggerType): TriggerSyntaxEntry | undefined {
  return TRIGGER_SYNTAX.find((t) => t.type === type);
}

/** All trigger definitions keyed by type (for param default filling). */
export const TRIGGER_DEFS_BY_TYPE = new Map(TRIGGER_DEFINITIONS.map((d) => [d.type, d]));
