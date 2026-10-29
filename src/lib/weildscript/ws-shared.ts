// ═══════════════════════════════════════════════════════════════════
// WeildScript — shared helpers (v1.0)
// ═══════════════════════════════════════════════════════════════════
// WeildScript is WeildBuild's WRITTEN language: you type rules as text
// instead of snapping blocks. It compiles to the exact same
// WeildCodeRule model the blocks editor, the WeildCode engine, the
// gamehost workers and .wbworld files already run, so anything you
// write runs everywhere with zero changes.

import {
  WbVarRef,
  WbExprRef,
  isWbVarRef,
  isWbExprRef,
} from '../blockly/wb-compile';
import type { WeildCodeRule, TriggerParam, ActionParam } from '../weildcode-types';

export type { WbVarRef, WbExprRef };
export { isWbVarRef, isWbExprRef };

// ─── Diagnostics ───

export interface WsDiagnostic {
  line: number;      // 1-based source line
  message: string;
}

export interface WsParseResult {
  rules: WeildCodeRule[];
  errors: WsDiagnostic[];
  warnings: string[];
}

// ─── Token values (mirror what the Blockly compiler produces) ───
//
// Number / text sockets in the block editor compile to:
//   • a plain number        -> 5
//   • a variable reference  -> { __wb_var: "score" }
//   • a raw expression      -> { __wb_expr: "score * 2" }
// The written language uses the same three shapes so a rule typed by
// hand is byte-identical to the same rule built with blocks.

const BARE_WORD = /^[A-Za-z_][A-Za-z0-9_]*$/;
const NUMERIC = /^-?\d+(?:\.\d+)?$/;

/** Safe-looking math expression? (guards the engine's evaluator) */
export function looksSafeExpr(s: string): boolean {
  return /^[A-Za-z0-9_+\-*/^()., ]{1,200}$/.test(s) && /[+\-*/^()]|\b(sqrt|abs|floor|ceil|round|sin|cos|tan|min|max|pow|PI|timeOfDay)\b/.test(s);
}

/** Unquote a "string" (or 'string'). Returns null when not quoted. */
export function unquote(s: string): string | null {
  const t = s.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"') && !t.slice(1, -1).includes('"')) return t.slice(1, -1);
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'") && !t.slice(1, -1).includes("'")) return t.slice(1, -1);
  return null;
}

/** A NUMBER socket: literal / variable name / expression. */
export function numValue(tok: string): number | WbVarRef | WbExprRef | string {
  const t = tok.trim();
  if (NUMERIC.test(t)) return Number(t);
  if (BARE_WORD.test(t)) return { __wb_var: t };
  if (looksSafeExpr(t)) return { __wb_expr: t };
  return `__WS_ERR__"${t}" is not a number, a variable name, or a math expression`;
}

/** A TEXT socket (blockly textInput parity): quoted text / variable / expression. */
export function strValue(tok: string): string | number | WbVarRef | WbExprRef | string {
  const t = tok.trim();
  const q = unquote(t);
  if (q !== null) return q;
  if (NUMERIC.test(t)) return t; // text blocks keep numeric text as strings
  if (BARE_WORD.test(t)) return { __wb_var: t };
  if (looksSafeExpr(t)) return { __wb_expr: t };
  return `__WS_ERR__cannot read "${t}" (put text in quotes, like "hello")`;
}

/** A set_variable VALUE (blockly compileValueBlock parity): number | string. */
export function valValue(tok: string): number | string | string {
  const t = tok.trim();
  const q = unquote(t);
  if (q !== null) return q;
  if (NUMERIC.test(t)) return Number(t);
  return t; // bare name (variable reference) or math expression
}

/** Split "x, y, z" into 3 trimmed axis tokens. null when not 3 parts. */
export function splitVec3(text: string): [string, string, string] | null {
  const parts = text.split(',').map((p) => p.trim()).filter((p) => p !== '');
  if (parts.length !== 3) return null;
  return [parts[0], parts[1], parts[2]];
}

/** Parse one axis token; a leading "+" marks a relative axis. */
export function axisValue(tok: string, allowRelative: boolean): { value: number | WbVarRef | WbExprRef; relative?: boolean } | string {
  const t = tok.trim();
  if (allowRelative && t.startsWith('+')) {
    const inner = numValue(t.slice(1));
    if (typeof inner === 'string') return inner;
    return { value: inner, relative: true };
  }
  const inner = numValue(t);
  if (typeof inner === 'string') return inner;
  return { value: inner };
}

// ─── Colors ───

/** The block editor's quick-pick palette, as written words. */
export const WS_COLORS: Record<string, string> = {
  white: '#ffffff', black: '#000000', grey: '#999999', gray: '#999999',
  red: '#ff0000', orange: '#ff6600', amber: '#ffcc00', yellow: '#ffff00',
  green: '#37e62e', turquoise: '#00cccc', blue: '#4a90d9',
  'bright blue': '#3333ff', violet: '#6633ff', pink: '#ff99ff',
  brown: '#663333', aqua: '#4ff7f5', 'light yellow': '#ffeb3b',
  'light red': '#ff6666', 'dark grey': '#666666', 'dark gray': '#666666',
};

/** Parse a colour token (quoted "#hex", bare #hex, or a colour word). */
export function parseColor(tok: string): string | null {
  const t = tok.trim();
  const q = unquote(t) ?? t;
  if (/^#[0-9a-fA-F]{3,8}$/.test(q)) return q.toLowerCase();
  const named = WS_COLORS[q.toLowerCase()];
  if (named) return named;
  return null;
}

// ─── Select options (label or value, case-insensitive) ───

export function findOption(
  options: { label: string; value: string }[] | undefined,
  tok: string,
): string | null {
  const t = tok.trim();
  const q = unquote(t) ?? t;
  if (!options) return q || null;
  for (const o of options) {
    if (o.value === q) return o.value;
    if (o.label.toLowerCase() === q.toLowerCase()) return o.value;
  }
  return null;
}

// ─── Fill param defaults exactly like the blocks compiler does ───
//
// The blocks compiler always writes EVERY param of a definition into
// the rule (missing sockets fall back to the definition's default).
// The parser does the same so hand-typed rules are identical to
// block-built ones (clean diffs between the two views).

export function fillParamDefaults(
  params: Record<string, any>,
  provided: Record<string, any>,
  defs: (TriggerParam | ActionParam)[],
): void {
  for (const p of defs) {
    const v = provided[p.key];
    if (v !== undefined) {
      params[p.key] = v;
      continue;
    }
    if (p.type === 'number') params[p.key] = Number(p.default ?? 0);
    else if (p.type === 'boolean') params[p.key] = p.default === true;
    else if (p.type === 'vector3' || p.type === 'vector3_relative') {
      const base = (p.default && typeof p.default === 'object') ? p.default : {};
      params[p.key] = {
        x: Number(base.x ?? 0),
        y: Number(base.y ?? 0),
        z: Number(base.z ?? 0),
        ...(p.type === 'vector3_relative' ? {
          relativeX: base.relativeX === true,
          relativeY: base.relativeY === true,
          relativeZ: base.relativeZ === true,
        } : {}),
      };
    } else if (p.key === 'variableName') params[p.key] = String(p.default ?? '');
    else params[p.key] = String(p.default ?? '');
  }
}

// ─── Emit helpers (values → written text) ───

/** NUMBER value → text. */
export function numToText(v: unknown): string {
  if (isWbVarRef(v)) return v.__wb_var;
  if (isWbExprRef(v)) return v.__wb_expr;
  if (typeof v === 'number') return String(v);
  const s = String(v ?? '').trim();
  return s === '' ? '0' : s;
}

/** TEXT/STRING value → text (bare when it re-parses identically). */
export function strToText(v: unknown): string {
  if (isWbVarRef(v)) return v.__wb_var;
  if (isWbExprRef(v)) return v.__wb_expr;
  if (typeof v === 'number') return String(v);
  const s = String(v ?? '');
  if (NUMERIC.test(s)) return s; // numeric strings re-parse to themselves
  return s === '' ? '""' : `"${s}"`;
}

/** set_variable VALUE → text (number | string). */
export function valToText(v: unknown): string {
  if (typeof v === 'number') return String(v);
  const s = String(v ?? '').trim();
  if (s === '') return '""';
  if (BARE_WORD.test(s)) return s; // variable reference
  if (looksSafeExpr(s)) return s;  // math expression
  return `"${s}"`; // numeric strings get quoted so they stay strings
}

/** Vector {x,y,z} → "x, y, z" text (with + marks on relative axes). */
export function vecToText(v: any, relative = false): string {
  const ax = (axis: unknown, flag: boolean) => {
    const mark = flag ? '+' : '';
    return mark + numToText(axis);
  };
  return `${ax(v?.x, relative && v?.relativeX === true)}, ${ax(v?.y, relative && v?.relativeY === true)}, ${ax(v?.z, relative && v?.relativeZ === true)}`;
}

/** Pluralize "1 second" / "2.5 seconds". */
export function secondsWord(n: number): string {
  return n === 1 ? 'second' : 'seconds';
}

// ─── Shared regex fragments ───

/** Three comma-separated axis tokens (no commas inside an axis). */
export const V3 = String.raw`(?:[^,]+\s*,\s*){2}[^,]+?`;
/** A quoted string. */
export const Q = String.raw`"[^"]*"|'[^']*'`;
/** A quoted string or one bare word. */
export const QW = String.raw`"[^"]*"|'[^']*'|\S+`;
