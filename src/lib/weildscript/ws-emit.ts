// ═══════════════════════════════════════════════════════════════════
// WeildScript — emitter (v1.0): WeildCodeRule[] → written text
// ═══════════════════════════════════════════════════════════════════
// The mirror of the parser: renders rules in the canonical written
// form. It also returns the rule and action ids in the order they
// appear, so parsing the text back (parseWeildScript(code, hints))
// reuses the SAME ids — switching between the blocks and text views
// does not create spurious "changed" entries.

import { WeildCodeAction, WeildCodeRule } from '../weildcode-types';
import { triggerSyntax, TRIGGER_DEFS_BY_TYPE } from './ws-triggers';
import { actionSyntax, ACTION_DEFS_BY_TYPE } from './ws-actions';

export interface WsEmitResult {
  code: string;
  /** Rule ids in emit order (aligned with parsed rules by position). */
  ruleIds: string[];
  /** Action ids in document order (aligned with parsed actions). */
  actionIds: string[];
}

/** Emit every rule as one WeildScript document. */
export function emitWeildScript(rules: WeildCodeRule[]): WsEmitResult {
  const lines: string[] = [];
  const ruleIds: string[] = [];
  const actionIds: string[] = [];

  const emitActions = (actions: WeildCodeAction[] | undefined, depth: number): void => {
    for (const a of actions ?? []) {
      const entry = actionSyntax(a.type);
      if (!entry) continue; // unknown action: not representable (catalog is stable)
      const def = ACTION_DEFS_BY_TYPE.get(a.type)!;
      actionIds.push(a.id);
      const prefix = a.enabled === false ? 'off ' : '';
      lines.push('  '.repeat(depth) + prefix + entry.emit(a.params ?? {}));
      if (def.hasChildren && a.children && a.children.length > 0) {
        emitActions(a.children, depth + 1);
      }
    }
  };

  for (const rule of rules) {
    const entry = triggerSyntax(rule.trigger.type);
    if (!entry) continue; // unknown trigger: not representable
    const def = TRIGGER_DEFS_BY_TYPE.get(rule.trigger.type)!;
    if (rule.name && rule.name !== def.label) {
      lines.push(`# name: ${rule.name}`);
    }
    const prefix = rule.enabled === false ? 'off ' : '';
    lines.push(prefix + entry.emit(rule.trigger.params ?? {}) + ':');
    ruleIds.push(rule.id);
    emitActions(rule.actions, 1);
    lines.push(''); // blank line between rules
  }

  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  return { code: lines.join('\n'), ruleIds, actionIds };
}

/** Emit ONE rule (no trailing blank line) — used for inserting snippets. */
export function emitRuleSnippet(rule: WeildCodeRule): string {
  const single = emitWeildScript([rule]);
  return single.code;
}
