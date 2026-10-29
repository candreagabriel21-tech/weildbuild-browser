// ═══════════════════════════════════════════════════════════════════
// WeildScript — parser (v1.0): written text → WeildCodeRule[]
// ═══════════════════════════════════════════════════════════════════
// The language is indentation based, like Python:
//
//   when clicked:                  ← a rule starts with a trigger line
//     change color to "#ff0000"    ← its actions are indented deeper
//     repeat 3 times:              ← repeat/tell open a nested block
//       move by 1, 0, 0
//     print "Done!"
//
//   every 5 seconds:               ← the next rule
//     release smoke
//
// Rules:
//   • a trigger line starts at the left edge and ends with ":"
//   • actions are indented 2+ spaces deeper than their parent line
//   • "# comment" lines are ignored; "# name: Foo" names the next rule
//   • "off" in front of a trigger or action disables it
//   • text goes in quotes ("red"), numbers don't (5), variables are
//     written by name (score)
//   • bad lines produce an error for that line; everything else still
//     parses (the editor shows the errors before you apply)

import { WeildCodeAction, WeildCodeRule } from '../weildcode-types';
import { newId } from '../blockly/wb-compile';
import { fillParamDefaults, numValue, WsDiagnostic, WsParseResult } from './ws-shared';
import { TRIGGER_SYNTAX, TRIGGER_DEFS_BY_TYPE, TriggerSyntaxEntry } from './ws-triggers';
import { ACTION_SYNTAX, ACTION_DEFS_BY_TYPE, ActionSyntaxEntry } from './ws-actions';

export interface WsIdHints {
  /** Rule ids in emit order (reused by position → stable diffs). */
  ruleIds?: string[];
  /** Action ids in emit order (document order). */
  actionIds?: string[];
}

// ─── Line preprocessing ───

/** Cut a "# comment" (quotes aware). */
function stripComment(line: string): string {
  let inQ: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQ) {
      if (c === inQ) inQ = null;
    } else if (c === '"' || c === "'") {
      inQ = c;
    } else if (c === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

interface SigLine {
  n: number;        // 1-based line number
  indent: number;   // leading spaces (tab = 2 spaces)
  text: string;     // trimmed, comment-free, trailing colon allowed
}

function preprocess(code: string): { sig: SigLine[]; nameComments: Map<number, string> } {
  const sig: SigLine[] = [];
  const nameComments = new Map<number, string>(); // sig index → rule name
  const lines = code.split(/\r?\n/);
  let pendingName: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const n = i + 1;
    const raw = lines[i];
    const noComment = stripComment(raw); // leading whitespace INTACT
    const trimmed = noComment.trim();

    if (trimmed === '') {
      // Comment-only line: "# name: Foo" names the next rule.
      const nameMatch = /^#\s*name\s*:\s*(.+)$/i.exec(raw.trim());
      if (nameMatch) pendingName = nameMatch[1].trim();
      continue; // blank lines never close blocks
    }

    // Indent: tabs count as 2 spaces.
    let indent = 0;
    for (const ch of noComment) {
      if (ch === ' ') indent += 1;
      else if (ch === '\t') indent += 2;
      else break;
    }

    if (pendingName !== null) {
      nameComments.set(sig.length, pendingName);
      pendingName = null;
    }
    sig.push({ n, indent, text: trimmed });
  }
  return { sig, nameComments };
}

/** Strip ONE optional trailing colon ("when time is 16:45:" keeps the inner one). */
function stripTrailingColon(text: string): string {
  return text.endsWith(':') ? text.slice(0, -1).trim() : text;
}

/** Pull a trailing "checked every N seconds" clause off a trigger line. */
function stripCheckEvery(text: string): { text: string; check: string | null } {
  const m = /^(.*?)\s+checked every (.+?) seconds?$/i.exec(text);
  if (!m) return { text, check: null };
  return { text: m[1].trim(), check: m[2] };
}

// ─── Trigger matching ───

interface TriggerMatch {
  entry: TriggerSyntaxEntry;
  provided: Record<string, any>;
}

function matchTriggerLine(text: string): { match: TriggerMatch } | { error: string } {
  const { text: body, check } = stripCheckEvery(text);
  for (const entry of TRIGGER_SYNTAX) {
    for (const pat of entry.patterns) {
      const m = pat.re.exec(body);
      if (!m) continue;
      const groups: Record<string, string> = {};
      if (m.groups) for (const [k, v] of Object.entries(m.groups)) if (v !== undefined) groups[k] = v;
      let provided = pat.map(groups);
      if (typeof provided === 'string') return { error: provided };
      const err = findSentinel(provided);
      if (err) return { error: err };
      // Attach the "checked every" clause when the trigger supports it.
      const def = TRIGGER_DEFS_BY_TYPE.get(entry.type);
      if (check && def?.params.some((p) => p.key === 'checkInterval')) {
        const v = numValue(check);
        if (typeof v === 'string') return { error: v };
        provided = { ...provided, checkInterval: v };
      }
      return { match: { entry, provided } };
    }
  }
  return { error: `I don't know a trigger like "${body}". Triggers look like: when clicked: or every 2 seconds:` };
}

// ─── Action matching ───

interface ActionMatch {
  entry: ActionSyntaxEntry;
  provided: Record<string, any>;
}

function matchActionLine(text: string): { match: ActionMatch } | { error: string } {
  for (const entry of ACTION_SYNTAX) {
    for (const pat of entry.patterns) {
      const m = pat.re.exec(text);
      if (!m) continue;
      const groups: Record<string, string> = {};
      if (m.groups) for (const [k, v] of Object.entries(m.groups)) if (v !== undefined) groups[k] = v;
      const provided = pat.map(groups);
      if (typeof provided === 'string') return { error: provided };
      const err = findSentinel(provided);
      if (err) return { error: err };
      return { match: { entry, provided } };
    }
  }
  return { error: `I don't know an action like "${text}". Open the cheat sheet for the list.` };
}

/** Find a "__WS_ERR__..." value anywhere in a params record. */
function findSentinel(params: Record<string, any>): string | null {
  for (const v of Object.values(params)) {
    if (typeof v === 'string' && v.startsWith('__WS_ERR__')) return v.slice('__WS_ERR__'.length);
    if (v && typeof v === 'object' && typeof (v as any).__ws_err === 'string') return (v as any).__ws_err;
  }
  return null;
}

/** Drop empty-object placeholders (from optional vectors) so defaults fill in. */
function dropEmptyObjects(params: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0) continue;
    out[k] = v;
  }
  return out;
}

// ─── The parser ───

export function parseWeildScript(code: string, hints?: WsIdHints): WsParseResult {
  const errors: WsDiagnostic[] = [];
  const warnings: string[] = [];
  const rules: WeildCodeRule[] = [];

  const ruleIdPool = [...(hints?.ruleIds ?? [])];
  const actionIdPool = [...(hints?.actionIds ?? [])];
  const nextActionId = () => actionIdPool.shift() ?? newId('act');
  const nextRuleId = () => ruleIdPool.shift() ?? newId('rule');

  const { sig, nameComments } = preprocess(code);

  interface Frame {
    indent: number;
    actions: WeildCodeAction[];
  }
  let stack: Frame[] = [];
  // After a broken trigger line, its (indented) action lines are the
  // body of a rule that does not exist yet — skip them quietly instead
  // of erroring on every single one. Fix the trigger line and they come
  // back on the next parse.
  let deadIndent: number | null = null;

  const startRule = (line: SigLine, sigIdx: number): void => {
    const body = stripTrailingColon(line.text);
    const off = /^off\s+/i.exec(body);
    const text = off ? body.slice(off[0].length) : body;
    const disabled = !!off;

    const res = matchTriggerLine(text);
    if ('error' in res) {
      errors.push({ line: line.n, message: res.error });
      stack = [];
      deadIndent = line.indent;
      return;
    }
    const { entry, provided } = res.match;
    const def = TRIGGER_DEFS_BY_TYPE.get(entry.type)!;
    const params: Record<string, any> = {};
    fillParamDefaults(params, dropEmptyObjects(provided), def.params);

    const rule: WeildCodeRule = {
      id: nextRuleId(),
      name: nameComments.get(sigIdx) ?? def.label,
      trigger: { type: entry.type, params },
      actions: [],
      mode: 'simple',
      enabled: !disabled,
    };
    rules.push(rule);
    stack = [{ indent: line.indent, actions: rule.actions }];
  };

  const pushAction = (line: SigLine): void => {
    const body = stripTrailingColon(line.text);
    const offM = /^off\s+/i.exec(body);
    const text = offM ? body.slice(offM[0].length) : body;

    const res = matchActionLine(text);
    if ('error' in res) {
      errors.push({ line: line.n, message: res.error });
      return;
    }
    const { entry, provided } = res.match;
    const def = ACTION_DEFS_BY_TYPE.get(entry.type)!;
    const params: Record<string, any> = {};
    fillParamDefaults(params, dropEmptyObjects(provided), def.params);

    // Key order matches the block compiler exactly (id, type, params,
    // enabled, then children appended) so view switches diff cleanly.
    const action: WeildCodeAction = {
      id: nextActionId(),
      type: entry.type,
      params,
      enabled: !offM,
    };
    stack[stack.length - 1].actions.push(action);
    if (entry.container) {
      action.children = [];
      stack.push({ indent: line.indent, actions: action.children });
    }
  };

  for (let si = 0; si < sig.length; si++) {
    const line = sig[si];
    if (stack.length === 0) {
      // Body lines of a broken rule: skip quietly (fix the trigger,
      // they come back on the next parse).
      if (deadIndent !== null) {
        if (line.indent > deadIndent) continue;
        deadIndent = null;
      }
      if (line.indent > 0) {
        errors.push({
          line: line.n,
          message: 'Rules start at the left edge. Remove the indent, or put this line inside a rule.',
        });
        deadIndent = line.indent;
        continue;
      }
      startRule(line, si);
      continue;
    }

    // Close nested blocks when the line moves back out.
    while (stack.length > 1 && stack[stack.length - 1].indent >= line.indent) {
      stack.pop();
    }

    if (line.indent <= stack[0].indent) {
      // Back at (or left of) the trigger's level: a new rule.
      startRule(line, si);
    } else {
      pushAction(line);
    }
  }

  return { rules, errors, warnings };
}
