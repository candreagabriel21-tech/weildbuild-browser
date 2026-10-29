// ═══════════════════════════════════════════════════════════════════
// WeildScript — action syntax table (v1.0)
// ═══════════════════════════════════════════════════════════════════
// Every action, written. Entries are tried in order: actions with
// fixed keyword prefixes come first, and the generic set/change
// variable forms come LAST (they would otherwise swallow lines like
// "set the color to ..." or "change score to ...").
//
//   repeat 3 times:        ← container actions end with a colon
//     move by 1, 0, 0      ← their children are indented deeper
//
// `emit` renders the canonical written form of one action line.

import { ACTION_DEFINITIONS, ActionType } from '../weildcode-types';
import {
  numValue,
  strValue,
  valValue,
  parseColor,
  findOption,
  unquote,
  numToText,
  strToText,
  valToText,
  vecToText,
  splitVec3,
  axisValue,
  secondsWord,
  V3,
  QW,
  isWbVarRef,
} from './ws-shared';

export interface ActionPattern {
  /** Anchored, case-insensitive; matched WITHOUT any trailing colon. */
  re: RegExp;
  /** Named groups → provided params. A "__WS_ERR__..." string value = error. */
  map: (m: Record<string, string>) => Record<string, any> | string;
}

export interface ActionSyntaxEntry {
  type: ActionType;
  patterns: ActionPattern[];
  /** True when this action nests child actions (repeat / tell). */
  container?: boolean;
  emit: (params: Record<string, any>) => string;
  example: string;
}

// ─── Local helpers ───

/** Optional leading "the ". */
const T = String.raw`(?:the )?`;

function q(tok: string | undefined): string {
  if (tok === undefined) return '';
  return unquote(tok) ?? tok.trim();
}

function num(tok: string | undefined): any {
  return tok === undefined ? undefined : numValue(tok);
}

function txt(tok: string | undefined): any {
  return tok === undefined ? undefined : strValue(tok);
}

/** Vector param from "x, y, z" (plain vector3). */
function vec(tok: string | undefined): Record<string, any> | string {
  if (tok === undefined) return {};
  const parts = splitVec3(tok);
  if (!parts) return `__WS_ERR__write a position like 1, 2, 3 (three numbers, separated by commas)`;
  const out: Record<string, any> = {};
  const axes = ['x', 'y', 'z'] as const;
  for (let i = 0; i < 3; i++) {
    const v = axisValue(parts[i], false);
    if (typeof v === 'string') return v;
    out[axes[i]] = v.value;
  }
  return out;
}

/** Vector param from "x, y, z" (vector3_relative: + marks relative axes). */
function vecRel(tok: string | undefined, allRelative: boolean): Record<string, any> | string {
  if (tok === undefined) return {};
  const parts = splitVec3(tok);
  if (!parts) return `__WS_ERR__write a position like 1, 2, 3 (three numbers, separated by commas)`;
  // Key order matches the block compiler: x, y, z, then the relative flags.
  const out: Record<string, any> = {};
  const axes = ['x', 'y', 'z'] as const;
  const relKeys = ['relativeX', 'relativeY', 'relativeZ'] as const;
  const vals: any[] = [];
  const rels: boolean[] = [];
  for (let i = 0; i < 3; i++) {
    const v = axisValue(parts[i], true);
    if (typeof v === 'string') return v;
    vals.push(v.value);
    rels.push(allRelative ? true : v.relative === true);
  }
  for (let i = 0; i < 3; i++) out[axes[i]] = vals[i];
  for (let i = 0; i < 3; i++) out[relKeys[i]] = rels[i];
  return out;
}

/** Select param: find by value or label; friendly error when unknown. */
function opt(tok: string | undefined, options: { label: string; value: string }[] | undefined, what: string): any {
  if (tok === undefined) return undefined;
  const found = findOption(options, tok);
  if (found === null) {
    const list = (options ?? []).map((o) => o.label).join(', ');
    return `__WS_ERR__unknown ${what} "${q(tok)}". Pick one of: ${list}`;
  }
  return found;
}

function color(tok: string | undefined): any {
  if (tok === undefined) return undefined;
  const c = parseColor(tok);
  return c ?? `__WS_ERR__"${q(tok)}" is not a color. Write a hex color like "#ff0000", or a name like red, blue, green`;
}

/** A whole-word self reference in change_variable expressions. */
function selfRef(varName: string, expr: string): string {
  try {
    return expr.replace(new RegExp(`\\b${varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), 'variable');
  } catch {
    return expr;
  }
}

/** "variable" keyword → the variable's own name, for display. */
function unself(varName: string, expr: string): string {
  return String(expr ?? '').replace(/\bvariable\b/g, varName);
}

function defOf(type: ActionType) {
  return ACTION_DEFINITIONS.find((d) => d.type === type);
}

// ─── The table (ORDER MATTERS) ───

export const ACTION_SYNTAX: ActionSyntaxEntry[] = [

  // ═══ fixed-keyword actions (tried first) ═══

  // ── create_part ──
  {
    type: 'create_part',
    patterns: [{
      re: new RegExp(`^create (?:a |an )?(?<shape>block|sphere|wedge|cylinder)(?: "(?<name>[^"]*)")?(?: at (?<v>${V3}))?(?: color (?<c>${QW}))?$`, 'i'),
      map: (m) => ({
        partType: m.shape[0].toUpperCase() + m.shape.slice(1),
        partName: m.name ?? undefined,
        position: vec(m.v),
        color: color(m.c),
      }),
    }],
    emit: (p) => `create ${String(p.partType ?? 'Block').toLowerCase()} "${p.partName ?? 'NewPart'}" at ${vecToText(p.position)} color "${p.color ?? '#4ff7f5'}"`,
    example: 'create block "NewPart" at 0, 1, 0 color "#4ff7f5"',
  },

  // ── remove_from_workspace ──
  {
    type: 'remove_from_workspace',
    patterns: [{
      re: new RegExp(`^remove (?:this part|this|it|${T}(?<name>${QW})) from (?:the )?workspace$`, 'i'),
      map: (m) => (m.name
        ? { target: 'named', targetName: q(m.name) }
        : { target: 'self', targetName: '' }),
    }],
    emit: (p) => (p.target === 'named' ? `remove "${p.targetName}" from the workspace` : 'remove this from the workspace'),
    example: 'remove this from the workspace',
  },

  // ── delete_part ──
  {
    type: 'delete_part',
    patterns: [{
      re: new RegExp(`^delete (?:this part|this|it|${T}(?:part )?(?<name>${QW}))$`, 'i'),
      map: (m) => (m.name
        ? { target: 'named', targetName: q(m.name) }
        : { target: 'self', targetName: '' }),
    }],
    emit: (p) => (p.target === 'named' ? `delete "${p.targetName}"` : 'delete this'),
    example: 'delete this',
  },

  // ── move ──
  {
    type: 'move',
    patterns: [
      { re: /^move (?:this |it )?to (?<v>.+)$/i, map: (m) => ({ mode: 'absolute', position: vec(m.v) }) },
      { re: /^move (?:this |it )?by (?<v>.+)$/i, map: (m) => ({ mode: 'offset', position: vec(m.v) }) },
    ],
    emit: (p) => `move ${p.mode === 'absolute' ? 'to' : 'by'} ${vecToText(p.position)}`,
    example: 'move by 1, 0, 0',
  },

  // ── rotate ──
  {
    type: 'rotate',
    patterns: [{
      re: /^rotate (?:this |it )?(?:by |to )?(?<v>.+)$/i,
      map: (m) => ({ rotation: vec(m.v) }),
    }],
    emit: (p) => `rotate ${vecToText(p.rotation)}`,
    example: 'rotate 0, 90, 0',
  },

  // ── resize ──
  {
    type: 'resize',
    patterns: [
      { re: /^resize (?:this |it )?to (?<v>.+)$/i, map: (m) => ({ mode: 'absolute', size: vec(m.v) }) },
      { re: /^resize (?:this |it )?by (?<v>.+)$/i, map: (m) => ({ mode: 'offset', size: vec(m.v) }) },
      { re: /^resize (?:this |it )?\* (?<v>.+)$/i, map: (m) => ({ mode: 'multiply', size: vec(m.v) }) },
    ],
    emit: (p) => {
      const word = p.mode === 'absolute' ? 'to' : p.mode === 'multiply' ? '*' : 'by';
      return `resize ${word} ${vecToText(p.size)}`;
    },
    example: 'resize to 2, 2, 2',
  },

  // ── change_color ──
  {
    type: 'change_color',
    patterns: [{
      re: new RegExp(`^(?:change|set|make) ${T}(?:color|colour) (?:to |=)(?<c>${QW})$`, 'i'),
      map: (m) => ({ color: color(m.c) }),
    }],
    emit: (p) => `change color to "${p.color ?? '#ff0000'}"`,
    example: 'change color to "#ff0000"',
  },

  // ── change_material ──
  {
    type: 'change_material',
    patterns: [{
      re: new RegExp(`^(?:change|set|make) ${T}material (?:to |=)(?<m>${QW})$`, 'i'),
      map: (m) => ({ material: opt(m.m, defOf('change_material')?.params[0]?.options, 'material') }),
    }],
    emit: (p) => `change material to ${p.material ?? 'Plastic'}`,
    example: 'change material to Wood',
  },

  // ── change_transparency ──
  {
    type: 'change_transparency',
    patterns: [{
      re: new RegExp(`^(?:set|change) ${T}transparency (?:to |=)(?<n>.+)$`, 'i'),
      map: (m) => ({ transparency: num(m.n) }),
    }],
    emit: (p) => `set transparency to ${numToText(p.transparency)}`,
    example: 'set transparency to 0.5',
  },

  // ── apply_force ──
  {
    type: 'apply_force',
    patterns: [{
      re: /^apply (?:a )?force (?:of )?(?<v>.+)$/i,
      map: (m) => ({ force: vec(m.v) }),
    }],
    emit: (p) => `apply force ${vecToText(p.force)}`,
    example: 'apply force 0, 50, 0',
  },

  // ── apply_explosion (legacy name; "create explosion" phrasing) ──
  {
    type: 'apply_explosion',
    patterns: [{
      re: /^create (?:an )?explosion(?: radius (?<r>.+?))?(?: pressure (?<p>.+))?$/i,
      map: (m) => ({ radius: num(m.r), pressure: num(m.p) }),
    }],
    emit: (p) => `create explosion radius ${numToText(p.radius)} pressure ${numToText(p.pressure)}`,
    example: 'create explosion radius 8 pressure 500000',
  },

  // ── explode (new name) ──
  {
    type: 'explode',
    patterns: [{
      re: /^explode(?: radius (?<r>.+?))?(?: pressure (?<p>.+))?$/i,
      map: (m) => ({ radius: num(m.r), pressure: num(m.p) }),
    }],
    emit: (p) => `explode radius ${numToText(p.radius)} pressure ${numToText(p.pressure)}`,
    example: 'explode radius 8 pressure 500000',
  },

  // ── wait ──
  {
    type: 'wait',
    patterns: [{
      re: /^wait (?<n>.+?)(?: seconds?| s)?$/i,
      map: (m) => ({ seconds: num(m.n) }),
    }],
    emit: (p) => {
      const word = typeof p.seconds === 'number' && p.seconds === 1 ? 'second' : 'seconds';
      return `wait ${numToText(p.seconds)} ${word}`;
    },
    example: 'wait 2 seconds',
  },

  // ── play_sound ──
  {
    type: 'play_sound',
    patterns: [
      { re: new RegExp(`^play ${T}sound (?<s>${QW})(?: (?:at )?volume (?<v>.+))?$`, 'i'), map: (m) => ({ sound: opt(m.s, defOf('play_sound')?.params[0]?.options, 'sound'), volume: num(m.v) }) },
      { re: new RegExp(`^play (?<s>${QW})$`, 'i'), map: (m) => ({ sound: opt(m.s, defOf('play_sound')?.params[0]?.options, 'sound') }) },
    ],
    emit: (p) => `play sound ${p.sound ?? 'click'} volume ${numToText(p.volume)}`,
    example: 'play sound boom volume 0.5',
  },

  // ── visual_effect (legacy) ──
  {
    type: 'visual_effect',
    patterns: [{
      re: new RegExp(`^(?:visual effect|effect) (?<e>fire|smoke|light)(?: color (?<c>${QW}))?(?: size (?<s>.+))?$`, 'i'),
      map: (m) => ({ effectType: m.e[0].toUpperCase() + m.e.slice(1), color: color(m.c), size: num(m.s) }),
    }],
    emit: (p) => `visual effect ${String(p.effectType ?? 'Fire').toLowerCase()} color "${p.color ?? '#ff6600'}" size ${numToText(p.size)}`,
    example: 'visual effect fire color "#ff6600" size 3',
  },

  // ── go_on_fire ──
  {
    type: 'go_on_fire',
    patterns: [{
      re: new RegExp(`^(?:go on fire|catch fire|set (?:this |it )?on fire|catch on fire)(?: color (?<c>${QW}))?(?: size (?<s>.+))?$`, 'i'),
      map: (m) => ({ color: color(m.c), size: num(m.s) }),
    }],
    emit: (p) => `go on fire color "${p.color ?? '#ff6600'}" size ${numToText(p.size)}`,
    example: 'go on fire color "#ff6600" size 3',
  },

  // ── light_up ──
  {
    type: 'light_up',
    patterns: [{
      re: new RegExp(`^light (?:this |it )?up(?: color (?<c>${QW}))?(?: brightness (?<b>.+?))?(?: range (?<r>.+))?$`, 'i'),
      map: (m) => ({ color: color(m.c), brightness: num(m.b), range: num(m.r) }),
    }],
    emit: (p) => `light up color "${p.color ?? '#ffeb3b'}" brightness ${numToText(p.brightness)} range ${numToText(p.range)}`,
    example: 'light up color "#ffeb3b" brightness 2 range 10',
  },

  // ── release_smoke ──
  {
    type: 'release_smoke',
    patterns: [{
      re: new RegExp(`^release smoke(?: color (?<c>${QW}))?(?: size (?<s>.+?))?(?: opacity (?<o>.+))?$`, 'i'),
      map: (m) => ({ color: color(m.c), size: num(m.s), opacity: num(m.o) }),
    }],
    emit: (p) => `release smoke color "${p.color ?? '#666666'}" size ${numToText(p.size)} opacity ${numToText(p.opacity)}`,
    example: 'release smoke color "#666666" size 3 opacity 0.5',
  },

  // ── extinguish ──
  {
    type: 'extinguish',
    patterns: [{
      re: /^(?:extinguish|put out (?:the )?fire)(?: (?:over|in) (?<d>.+?) seconds?)?$/i,
      map: (m) => ({ fadeDuration: num(m.d) }),
    }],
    emit: (p) => {
      const d = typeof p.fadeDuration === 'number' ? p.fadeDuration : 1;
      return `extinguish over ${numToText(p.fadeDuration)} ${secondsWord(d)}`;
    },
    example: 'extinguish over 1 second',
  },

  // ── disable_light ──
  {
    type: 'disable_light',
    patterns: [{
      re: new RegExp(`^disable ${T}light(?: (?:over|in) (?<d>.+?) seconds?)?$`, 'i'),
      map: (m) => ({ fadeDuration: num(m.d) }),
    }],
    emit: (p) => {
      const d = typeof p.fadeDuration === 'number' ? p.fadeDuration : 1;
      return `disable light over ${numToText(p.fadeDuration)} ${secondsWord(d)}`;
    },
    example: 'disable light over 1 second',
  },

  // ── clear_smoke ──
  {
    type: 'clear_smoke',
    patterns: [{
      re: new RegExp(`^clear ${T}smoke(?: (?:over|in) (?<d>.+?) seconds?)?$`, 'i'),
      map: (m) => ({ fadeDuration: num(m.d) }),
    }],
    emit: (p) => {
      const d = typeof p.fadeDuration === 'number' ? p.fadeDuration : 1;
      return `clear smoke over ${numToText(p.fadeDuration)} ${secondsWord(d)}`;
    },
    example: 'clear smoke over 1 second',
  },

  // ── teleport_player_to_part (before plain teleport: it has a face word) ──
  {
    type: 'teleport_player_to_part',
    patterns: [{
      re: new RegExp(`^teleport ${T}player to (?<t>${QW}) (?<face>top|bottom|left|right|front|back|center)(?: offset (?<v>${V3}))?$`, 'i'),
      map: (m) => ({
        targetName: q(m.t),
        face: m.face,
        offset: vec(m.v),
      }),
    }],
    emit: (p) => `teleport player to "${p.targetName}" ${p.face ?? 'top'} offset ${vecToText(p.offset)}`,
    example: 'teleport player to "Door" top offset 0, 1, 0',
  },

  // ── teleport_player ──
  {
    type: 'teleport_player',
    patterns: [
      { re: new RegExp(`^teleport ${T}player to (?<v>.+)$`, 'i'), map: (m) => ({ position: vecRel(m.v, false) }) },
      { re: new RegExp(`^teleport ${T}player by (?<v>.+)$`, 'i'), map: (m) => ({ position: vecRel(m.v, true) }) },
    ],
    emit: (p) => `teleport player to ${vecToText(p.position, true)}`,
    example: 'teleport player to 10, 5, 0',
  },

  // ── modify_player_health ──
  {
    type: 'modify_player_health',
    patterns: [
      { re: new RegExp(`^damage ${T}player (?:by )?(?<n>.+)$`, 'i'), map: (m) => ({ health: negateHealth(num(m.n)), relative: true }) },
      { re: new RegExp(`^heal ${T}player by (?<n>.+)$`, 'i'), map: (m) => ({ health: num(m.n), relative: true }) },
      { re: new RegExp(`^give ${T}player (?<n>.+?) health$`, 'i'), map: (m) => ({ health: num(m.n), relative: true }) },
      { re: new RegExp(`^modify ${T}player(?:'s|s)? health by (?<n>.+)$`, 'i'), map: (m) => ({ health: num(m.n), relative: true }) },
      { re: new RegExp(`^modify ${T}player(?:'s|s)? health to (?<n>.+)$`, 'i'), map: (m) => ({ health: num(m.n), relative: false }) },
    ],
    emit: (p) => {
      const h = p.health;
      if (p.relative === false) return `modify player health to ${numToText(h)}`;
      if (typeof h === 'number' && isFinite(h)) {
        if (h < 0) return `damage player by ${Math.abs(h)}`;
        if (h > 0) return `heal player by ${h}`;
        return `modify player health by 0`;
      }
      return `modify player health by ${numToText(h)}`;
    },
    example: 'damage player by 10',
  },

  // ── kill_player ──
  {
    type: 'kill_player',
    patterns: [{ re: new RegExp(`^kill ${T}player$`, 'i'), map: () => ({}) }],
    emit: () => 'kill player',
    example: 'kill player',
  },

  // ── heal_player (full heal) ──
  {
    type: 'heal_player',
    patterns: [
      { re: new RegExp(`^heal ${T}player to full health$`, 'i'), map: () => ({}) },
      { re: new RegExp(`^fully heal ${T}player$`, 'i'), map: () => ({}) },
      { re: new RegExp(`^heal ${T}player fully$`, 'i'), map: () => ({}) },
    ],
    emit: () => 'heal player to full health',
    example: 'heal player to full health',
  },

  // ── repeat (container) ──
  {
    type: 'repeat',
    container: true,
    patterns: [{
      re: /^repeat (?<c>.+?) times?(?: with (?<d>.+?) seconds? between)?$/i,
      map: (m) => ({ count: num(m.c), delayBetween: num(m.d) }),
    }],
    emit: (p) => {
      let s = `repeat ${numToText(p.count)} times`;
      const d = typeof p.delayBetween === 'number' ? p.delayBetween : 0;
      if (d !== 0) s += ` with ${numToText(p.delayBetween)} ${secondsWord(d)} between`;
      return s;
    },
    example: 'repeat 3 times with 0.5 seconds between',
  },

  // ── repeat_every (container) ──
  {
    type: 'repeat_every',
    container: true,
    patterns: [{
      re: /^repeat every (?<n>.+?) seconds?(?: max (?<m>.+))?$/i,
      map: (m) => ({ intervalSeconds: num(m.n), maxRepeats: num(m.m) }),
    }],
    emit: (p) => {
      let s = `repeat every ${numToText(p.intervalSeconds)} seconds`;
      const m = typeof p.maxRepeats === 'number' ? p.maxRepeats : 0;
      if (m > 0) s += ` max ${numToText(p.maxRepeats)}`;
      return s;
    },
    example: 'repeat every 2 seconds max 5',
  },

  // ── tell_object (container) ──
  {
    type: 'tell_object',
    container: true,
    patterns: [{
      re: new RegExp(`^tell (?<t>${QW}) to$`, 'i'),
      map: (m) => ({ targetName: q(m.t) }),
    }],
    emit: (p) => `tell "${p.targetName}" to`,
    example: 'tell "Lever" to',
  },

  // ── print_message ──
  {
    type: 'print_message',
    patterns: [{
      re: new RegExp(
        `^print (?<m>${QW})` +
        `(?: at (?:the )?(?<pos>top|bottom))?` +
        `(?: color (?<c>${QW}))?` +
        `(?<style> bold italic| bold| italic)?` +
        `(?: size (?<sz>.+?))?` +
        `(?: background (?<bg>${QW}))?` +
        `(?: for (?<d>.+?) seconds?)?$`,
        'i',
      ),
      map: (m) => ({
        message: txt(m.m),
        position: m.pos,
        textColor: color(m.c),
        fontStyle: m.style ? m.style.trim().replace(/\s+/g, '-') : undefined,
        fontSize: num(m.sz),
        backgroundColor: color(m.bg),
        duration: num(m.d),
      }),
    }],
    emit: (p) => {
      let s = `print ${strToText(p.message)}`;
      if (p.position && p.position !== 'bottom') s += ` at the ${p.position}`;
      if (p.textColor && p.textColor !== '#ffffff') s += ` color "${p.textColor}"`;
      if (p.fontStyle && p.fontStyle !== 'normal') s += ` ${p.fontStyle.replace('-', ' ')}`;
      if (typeof p.fontSize === 'number' && p.fontSize !== 24) s += ` size ${numToText(p.fontSize)}`;
      if (p.backgroundColor && p.backgroundColor !== '#000000') s += ` background "${p.backgroundColor}"`;
      if (typeof p.duration === 'number' && p.duration !== 3) s += ` for ${numToText(p.duration)} ${secondsWord(p.duration)}`;
      return s;
    },
    example: 'print "Hello!" at the top bold size 24 for 3 seconds',
  },

  // ── show_name ──
  {
    type: 'show_name',
    patterns: [{
      re: new RegExp(
        `^show ${T}name (?<t>${QW})` +
        `(?: color (?<c>${QW}))?` +
        `(?: size (?<sz>.+?))?` +
        `(?<dur> forever| for (?<d>.+?) seconds?)?$`,
        'i',
      ),
      map: (m) => ({
        text: txt(m.t),
        color: color(m.c),
        fontSize: num(m.sz),
        duration: m.dur && /forever/i.test(m.dur) ? 0 : num(m.d),
      }),
    }],
    emit: (p) => {
      let s = `show name ${strToText(p.text)}`;
      if (p.color && p.color !== '#ffffff') s += ` color "${p.color}"`;
      if (typeof p.fontSize === 'number' && p.fontSize !== 16) s += ` size ${numToText(p.fontSize)}`;
      if (p.duration === 0) s += ' forever';
      else if (typeof p.duration === 'number' && p.duration !== 5) s += ` for ${numToText(p.duration)} ${secondsWord(p.duration)}`;
      return s;
    },
    example: 'show name "Hello" forever',
  },

  // ── create_copy ──
  {
    type: 'create_copy',
    patterns: [{
      re: new RegExp(`^copy (?:this part|this|it|${T}(?<src>${QW}))(?: as (?<n>${QW}))?(?: count (?<c>.+?))?(?: offset (?<v>${V3}))?$`, 'i'),
      map: (m) => ({
        target: m.src ? 'named' : 'self',
        targetName: m.src ? q(m.src) : '',
        copyName: m.n !== undefined ? q(m.n) : undefined,
        count: num(m.c),
        offset: vec(m.v),
      }),
    }],
    emit: (p) => {
      let s = p.target === 'named' ? `copy "${p.targetName}"` : 'copy this';
      if (p.copyName) s += ` as "${p.copyName}"`;
      if (typeof p.count === 'number' && p.count !== 1) s += ` count ${numToText(p.count)}`;
      const off = p.offset;
      if (off && (off.x !== 2 || off.y !== 0 || off.z !== 0)) s += ` offset ${vecToText(off)}`;
      return s;
    },
    example: 'copy this as "Copy" count 3 offset 2, 0, 0',
  },

  // ── add_rule ──
  {
    type: 'add_rule',
    patterns: [{
      re: new RegExp(`^add rule (?<trig>when clicked|when touched|when created|on timer) then (?<act>print message|move|change color|apply force|create explosion)(?: to (?<t>this|${QW}))?$`, 'i'),
      map: (m) => ({
        target: m.t && m.t !== 'this' ? 'named' : 'self',
        targetName: m.t && m.t !== 'this' ? q(m.t) : '',
        triggerType: ({
          'when clicked': 'when_clicked',
          'when touched': 'when_touched',
          'when created': 'when_created',
          'on timer': 'on_timer',
        } as Record<string, string>)[m.trig.toLowerCase()],
        actionType: ({
          'print message': 'print_message',
          'move': 'move',
          'change color': 'change_color',
          'apply force': 'apply_force',
          'create explosion': 'apply_explosion',
        } as Record<string, string>)[m.act.toLowerCase()],
      }),
    }],
    emit: (p) => {
      const trig: Record<string, string> = {
        when_clicked: 'when clicked', when_touched: 'when touched',
        when_created: 'when created', on_timer: 'on timer',
      };
      const act: Record<string, string> = {
        print_message: 'print message', move: 'move', change_color: 'change color',
        apply_force: 'apply force', apply_explosion: 'create explosion',
      };
      let s = `add rule ${trig[p.triggerType] ?? 'when clicked'} then ${act[p.actionType] ?? 'print message'}`;
      s += p.target === 'named' ? ` to "${p.targetName}"` : ' to this';
      return s;
    },
    example: 'add rule when clicked then print message to this',
  },

  // ── set_health ──
  {
    type: 'set_health',
    patterns: [{
      re: new RegExp(`^set ${T}player(?:'s|s)? health to (?<n>.+)$`, 'i'),
      map: (m) => ({ health: num(m.n) }),
    }],
    emit: (p) => `set player health to ${numToText(p.health)}`,
    example: 'set player health to 50',
  },

  // ── send_to_universe ──
  {
    type: 'send_to_universe',
    patterns: [{
      re: new RegExp(`^send ${T}player to ${T}universe (?<u>${QW})$`, 'i'),
      map: (m) => ({ universeId: opt(m.u, defOf('send_to_universe')?.params[0]?.options, 'universe') }),
    }],
    emit: (p) => {
      const opts = defOf('send_to_universe')?.params[0]?.options ?? [];
      const found = opts.find((o) => o.value === p.universeId);
      const label = found ? found.label : (p.universeId ? String(p.universeId) : (opts[0]?.label ?? ''));
      return `send player to universe "${label}"`;
    },
    example: 'send player to universe "Start (default)"',
  },

  // ── negate_part ──
  {
    type: 'negate_part',
    patterns: [{ re: /^negate (?:this part|this|it|the part)?$/i, map: () => ({}) }],
    emit: () => 'negate this',
    example: 'negate this',
  },

  // ── de_negate_part ──
  {
    type: 'de_negate_part',
    patterns: [{ re: /^(?:de-negate|un-negate|restore)(?: this part| this| it| the part)?$/i, map: () => ({}) }],
    emit: () => 'de-negate this',
    example: 'de-negate this',
  },

  // ── separate_part ──
  {
    type: 'separate_part',
    patterns: [{ re: /^separate (?:this part|this|it|the part)?$/i, map: () => ({}) }],
    emit: () => 'separate this',
    example: 'separate this',
  },

  // ── add_body_mover ──
  {
    type: 'add_body_mover',
    patterns: [
      {
        re: new RegExp(`^add (?:a )?body (?<mt>angular velocity|force|velocity|gyro|position|thrust) (?<v>${V3})(?<dis> disabled)?$`, 'i'),
        map: (m) => {
          const wordToType: Record<string, string> = {
            force: 'BodyForce', velocity: 'BodyVelocity', gyro: 'BodyGyro',
            position: 'BodyPosition', thrust: 'BodyThrust', 'angular velocity': 'BodyAngularVelocity',
          };
          return { moverType: wordToType[m.mt.toLowerCase()], ...spreadVec(m.v), enabled: m.dis ? false : undefined };
        },
      },
      {
        re: new RegExp(`^add (?:a )?body mover (?<mt>BodyForce|BodyVelocity|BodyGyro|BodyPosition|BodyThrust|BodyAngularVelocity) (?<v>${V3})(?<dis> disabled)?$`, 'i'),
        map: (m) => ({ moverType: m.mt, ...spreadVec(m.v), enabled: m.dis ? false : undefined }),
      },
    ],
    emit: (p) => {
      const type: Record<string, string> = {
        BodyForce: 'force', BodyVelocity: 'velocity', BodyGyro: 'gyro',
        BodyPosition: 'position', BodyThrust: 'thrust', BodyAngularVelocity: 'angular velocity',
      };
      let s = `add body ${type[p.moverType] ?? 'force'} ${numToText(p.x)}, ${numToText(p.y)}, ${numToText(p.z)}`;
      if (p.enabled === false) s += ' disabled';
      return s;
    },
    example: 'add body force 0, 10, 0',
  },

  // ── remove_body_mover ──
  {
    type: 'remove_body_mover',
    patterns: [{ re: /^remove (?:all |the )?body movers?$/i, map: () => ({}) }],
    emit: () => 'remove body movers',
    example: 'remove body movers',
  },

  // ═══ generic variable actions (tried LAST) ═══

  // ── set_variable ──
  {
    type: 'set_variable',
    patterns: [{
      re: /^set (?:(?<scope>object|global) |the )?(?<name>.+?) to (?<val>.+)$/i,
      map: (m) => ({ variableName: stripThe(m.name), value: valValue(m.val), scope: m.scope === 'object' ? 'object' : 'global' }),
    }],
    emit: (p) => `set ${p.scope === 'object' ? 'object ' : ''}${nameText(p.variableName)} to ${valToText(p.value)}`,
    example: 'set score to 10',
  },

  // ── change_variable ──
  {
    type: 'change_variable',
    patterns: [
      { re: /^multiply (?:(?<scope>object|global) |the )?(?<name>.+?) by (?<expr>.+)$/i, map: (m) => varParams(m, 'multiply') },
      { re: /^change (?:(?<scope>object|global) |the )?(?<name>.+?) by (?<expr>.+)$/i, map: (m) => varParams(m, 'add') },
      { re: /^change (?:(?<scope>object|global) |the )?(?<name>.+?) to (?<expr>.+)$/i, map: (m) => varParams(m, 'set') },
      { re: /^add (?<n>.+?) to (?<name>.+)$/i, map: (m) => ({ variableName: stripThe(m.name), expression: valExpr(m.n), mode: 'add', scope: 'global' }) },
      { re: /^(?:increase|grow) (?:(?<scope>object|global) |the )?(?<name>.+?) by (?<expr>.+)$/i, map: (m) => varParams(m, 'add') },
    ],
    emit: (p) => {
      const name = String(p.variableName ?? '');
      const expr = name === ''
        ? String(p.expression ?? 'variable + 1')
        : unself(name, String(p.expression ?? 'variable + 1'));
      const scope = p.scope === 'object' ? 'object ' : '';
      const shown = nameText(name);
      if (p.mode === 'multiply') return `multiply ${scope}${shown} by ${expr}`;
      if (p.mode === 'set') return `change ${scope}${shown} to ${expr}`;
      return `change ${scope}${shown} by ${expr}`;
    },
    example: 'change score by 1',
  },
];

// ─── Table-local helpers (hoisted for the table above) ───

/** Variable name for display: empty names emit as "" so they round trip. */
function nameText(name: unknown): string {
  const s = String(name ?? '');
  return s === '' ? '""' : s;
}

function stripThe(name: string): string {
  const t = name.replace(/^the\s+/i, '').trim();
  return unquote(t) ?? t;
}

/** change_variable mapper: self references become the "variable" keyword. */
function varParams(m: Record<string, string>, mode: 'set' | 'add' | 'multiply'): Record<string, any> {
  const name = stripThe(m.name);
  const raw = m.expr.trim();
  return {
    variableName: name,
    expression: name === '' ? raw : selfRef(name, raw),
    mode,
    scope: m.scope === 'object' ? 'object' : 'global',
  };
}

/** "add N to var" keeps N as written (no self name to rewrite). */
function valExpr(tok: string): string {
  return tok.trim();
}

/** Spread "x, y, z" into the body-mover's flat x/y/z params. */
function spreadVec(tok: string | undefined): Record<string, any> {
  const v = vec(tok);
  if (typeof v === 'string') return { x: v, y: 0, z: 0 };
  return v;
}

/** Negate a health delta ("damage by N" stores health: -N). */
function negateHealth(v: any): any {
  if (typeof v === 'number') return -v;
  if (isWbVarRef(v)) return { __wb_expr: `-(${v.__wb_var})` };
  if (v && typeof v === 'object' && typeof v.__wb_expr === 'string') return { __wb_expr: `-(${v.__wb_expr})` };
  return v;
}

/** Look up a syntax entry by action type. */
export function actionSyntax(type: ActionType): ActionSyntaxEntry | undefined {
  return ACTION_SYNTAX.find((a) => a.type === type);
}

/** All action definitions keyed by type. */
export const ACTION_DEFS_BY_TYPE = new Map(ACTION_DEFINITIONS.map((d) => [d.type, d]));
