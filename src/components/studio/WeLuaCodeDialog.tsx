'use client';

// ═══════════════════════════════════════════════════════════════════════
// WeLua - the WeildBuild code editor (WEBUILD MERGE)
// ═══════════════════════════════════════════════════════════════════════
// Replaces the old drag-and-drop block editor. The studio keeps the
// WeildCode rule engine - rules are just authored as TEXT here, using the
// advanced WeildCode syntax that already ships in weildcode-types.ts:
//
//   when_touched { move distance="5" }
//   on_timer interval="2" { color color="#ff0000" }
//
// One trigger block per rule, blank lines between rules. The text is
// parsed back into WeildCodeRule JSON with parseAdvancedCode(), so the
// engine, save format, play mode and multiplayer are all unchanged.
// The dialog is styled exactly like the WeBuild HTML (Tk toplevel window:
// gray chrome, sunken textarea, tkbtn buttons).

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useStudioStore, isPart } from '@/lib/studio-store';
import {
  WeildCodeRule,
  TRIGGER_DEFINITIONS,
  ACTION_DEFINITIONS,
  ruleToAdvancedCode,
  parseAdvancedCode,
} from '@/lib/weildcode-types';

function deepCloneRules(rules: WeildCodeRule[]): WeildCodeRule[] {
  return JSON.parse(JSON.stringify(rules));
}

/** Serialize rules to WeLua text: one trigger block per rule. */
/** Exported for scripts/test-welua.ts. */
export function serializeRules(rules: WeildCodeRule[]): string {
  return rules.map((r) => ruleToAdvancedCode(r)).join('\n');
}

interface RuleBlock {
  block: string;
  startLine: number;
}

/**
 * Split a WeLua script into trigger blocks. A new block starts at a line
 * beginning with a trigger keyword (when_* / on_*); blocks end when the
 * brace depth returns to zero. Blank lines and stray comments between
 * blocks are fine.
 */
/** Exported for scripts/test-welua.ts. */
export function splitRuleBlocks(code: string): RuleBlock[] {
  const lines = code.split('\n');
  const blocks: RuleBlock[] = [];
  let cur: string[] = [];
  let depth = 0;
  let startLine = 1;
  let started = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const isTriggerStart = /^(when_|on_)\w/.test(trimmed) && depth === 0;
    if (isTriggerStart) {
      if (started && cur.join('\n').trim()) blocks.push({ block: cur.join('\n'), startLine });
      cur = [];
      startLine = i + 1;
      started = true;
    }
    if (started) {
      cur.push(line);
      for (const ch of trimmed) {
        if (ch === '{') depth++;
        else if (ch === '}') depth = Math.max(0, depth - 1);
      }
      if (depth === 0 && trimmed.endsWith('}')) {
        if (cur.join('\n').trim()) blocks.push({ block: cur.join('\n'), startLine });
        cur = [];
        started = false;
      }
    }
  }
  if (started && cur.join('\n').trim()) blocks.push({ block: cur.join('\n'), startLine });
  return blocks;
}

/**
 * Parse WeLua text back into WeildCodeRule[]. Existing rules (same index)
 * keep their id/name/enabled so apply-in-place works.
 */
/** Exported for scripts/test-welua.ts. */
export function parseWeLua(
  text: string,
  existing: WeildCodeRule[],
): { rules: WeildCodeRule[]; errors: string[] } {
  const errors: string[] = [];
  const rules: WeildCodeRule[] = [];
  const blocks = splitRuleBlocks(text);
  // Track which lines belong to a rule block - anything else that is not
  // blank and not a comment is a mistake the user should hear about
  // instead of it being silently dropped.
  const consumed = new Set<number>();
  for (const b of blocks) {
    const lines = b.block.split('\n');
    for (let i = 0; i < lines.length; i++) consumed.add(b.startLine - 1 + i);
  }
  const allLines = text.split('\n');
  for (let i = 0; i < allLines.length; i++) {
    const t = allLines[i].trim();
    if (!t || t.startsWith('//')) continue;
    if (!consumed.has(i)) {
      errors.push(`Line ${i + 1}: this line is not inside a rule block (every rule starts with a when_* / on_* trigger).`);
    }
  }
  blocks.forEach((b, index) => {
    const firstWord = b.block.trim().split(/\s+/)[0] || '';
    if (!TRIGGER_DEFINITIONS.some((d) => d.type === firstWord)) {
      errors.push(`Line ${b.startLine}: "${firstWord}" is not a trigger keyword.`);
      return;
    }
    const parsed = parseAdvancedCode(b.block);
    if (!parsed) {
      errors.push(`Line ${b.startLine}: could not parse this rule block.`);
      return;
    }
    const old = existing[index];
    const rule: WeildCodeRule = {
      id: old?.id || `rule_${Date.now()}_${Math.random().toString(36).substring(2, 7)}_${index}`,
      name: old?.name || `Rule ${index + 1}`,
      trigger: parsed.trigger,
      actions: parsed.actions,
      mode: 'advanced',
      advancedCode: b.block.trim(),
      enabled: old?.enabled ?? true,
    };
    rules.push(rule);
  });
  return { rules, errors };
}

// ═══════════════════════════════════════════════════════════════════════
// The dialog
// ═══════════════════════════════════════════════════════════════════════

export function WeLuaCodeDialog({ onClose }: { onClose: () => void }) {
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

  // Object rules (selected part) or game rules - same two targets the old
  // editor had, switched with two Tk buttons.
  const [mode, setMode] = useState<'object' | 'game'>(() => (selectedPart ? 'object' : 'game'));
  const [showReference, setShowReference] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [applied, setApplied] = useState(false);

  const [text, setText] = useState('');
  const textRef = useRef('');
  const modeRef = useRef<'object' | 'game'>(mode);
  const partIdRef = useRef<string | null>(selectedPart?.id ?? null);
  const appliedRef = useRef(false);

  useEffect(() => { textRef.current = text; }, [text]);
  useEffect(() => { modeRef.current = mode; }, [mode]);

  // Load the script for the current mode
  useEffect(() => {
    const store = useStudioStore.getState();
    const source: WeildCodeRule[] = mode === 'object' && partIdRef.current
      ? ((store.objects.get(partIdRef.current) as any)?.rules ?? [])
      : (store.gameRules ?? []);
    setText(serializeRules(deepCloneRules(source)));
    setErrors([]);
    appliedRef.current = false;
    setApplied(false);
  }, [mode]);

  // Write the parsed rules back to the store (same diff as the old editor)
  const applyScript = useCallback(() => {
    const store = useStudioStore.getState();
    const existing: WeildCodeRule[] = modeRef.current === 'object' && partIdRef.current
      ? ((store.objects.get(partIdRef.current) as any)?.rules ?? [])
      : (store.gameRules ?? []);
    const { rules, errors: parseErrors } = parseWeLua(textRef.current, existing);
    if (parseErrors.length > 0) {
      setErrors(parseErrors);
      addConsoleMessage('error', `[WeLua] ${parseErrors.length} parse error(s) - nothing was applied.`);
      return false;
    }
    if (modeRef.current === 'object') {
      const partId = partIdRef.current;
      if (!partId) return false;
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
    addConsoleMessage('success', `[WeLua] Applied ${rules.length} rule(s).`);
    setErrors([]);
    setApplied(true);
    appliedRef.current = true;
    return true;
  }, [addConsoleMessage]);

  // Persist the script BEFORE Test Play / Simulate starts (same behavior
  // as the old editor - the test always runs the latest edits).
  useEffect(() => {
    const unsub = useStudioStore.subscribe((s, prev) => {
      const starting =
        (!prev.playState.isPlaying && s.playState.isPlaying) ||
        (!prev.simulationState.isSimulating && s.simulationState.isSimulating);
      if (starting) {
        try {
          appliedRef.current = false;
          applyScript();
        } catch { /* never block the test play */ }
      }
    });
    return () => unsub();
  }, [applyScript]);

  const targetLabel = mode === 'object'
    ? `Object: ${selectedPart?.name || 'no selection'}`
    : 'Game rules';

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.5)' }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      {/* Tk toplevel window */}
      <div
        className="flex flex-col"
        style={{
          width: 'min(960px, 96vw)',
          height: 'min(640px, 90vh)',
          background: 'var(--wb-bg-app, #f0f0f0)',
          border: '1px solid #4d4d4d',
          boxShadow: '7px 7px 18px rgba(0,0,0,0.5)',
        }}
      >
        {/* Title bar (toplevel-titlebar look) */}
        <div
          className="flex items-center shrink-0"
          style={{
            height: 26,
            background: 'var(--wb-bg-elevated, #dcdcdc)',
            color: 'var(--wb-text-primary, #222)',
            fontSize: 12,
            fontWeight: 'bold',
            padding: '0 8px',
            borderBottom: '1px solid #b5b5b5',
          }}
        >
          WeLua - {targetLabel}
          <button
            onClick={onClose}
            className="ml-auto flex items-center justify-center"
            style={{ width: 26, height: 20, color: 'var(--wb-text-secondary, #444)' }}
            title="Close"
            aria-label="Close WeLua"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Blue h-blue strip + mode buttons */}
        <div className="wb-hblue shrink-0" style={{ height: 44, fontSize: 17, justifyContent: 'space-between', padding: '0 12px' }}>
          <span>WeLua Script</span>
          <div style={{ display: 'flex', gap: 5 }}>
            <button
              className={`wb-btn ${mode === 'object' ? 'wb-btn-blue' : ''}`}
              style={{ fontWeight: mode === 'object' ? 'bold' : 'normal' }}
              onClick={() => { if (mode !== 'object') setMode('object'); }}
              disabled={!selectedPart}
              title={selectedPart ? 'Edit the selected object\'s rules' : 'Select a part in the viewport first'}
            >
              Object
            </button>
            <button
              className={`wb-btn ${mode === 'game' ? 'wb-btn-blue' : ''}`}
              style={{ fontWeight: mode === 'game' ? 'bold' : 'normal' }}
              onClick={() => { if (mode !== 'game') setMode('game'); }}
            >
              Game rules
            </button>
            <button className="wb-btn" onClick={() => setShowReference((v) => !v)}>
              {showReference ? 'Hide reference' : 'Reference'}
            </button>
          </div>
        </div>

        {/* Editor area */}
        <div className="flex flex-1 min-h-0">
          <textarea
            value={text}
            onChange={(e) => { setText(e.target.value); setApplied(false); }}
            spellCheck={false}
            className="flex-1 min-h-0 wb-selectable"
            style={{
              margin: 10,
              padding: 8,
              background: '#ffffff',
              color: '#1a1a1a',
              border: '2px solid',
              borderColor: '#7a7a7a #ffffff #ffffff #7a7a7a',
              fontFamily: '"Courier New", Courier, monospace',
              fontSize: 13,
              lineHeight: 1.45,
              resize: 'none',
              outline: 'none',
              whiteSpace: 'pre',
              overflow: 'auto',
            }}
            placeholder={'when_touched {\n  move distance="5"\n}'}
          />
          {showReference && (
            <div
              className="studio-panel shrink-0"
              style={{
                width: 260,
                margin: '10px 10px 10px 0',
                padding: 10,
                overflow: 'auto',
                background: 'var(--wb-card-bg, #ffffff)',
                border: '2px solid',
                borderColor: '#9a9a9a #ffffff #ffffff #9a9a9a',
                fontSize: 11,
                color: 'var(--wb-text-primary, #1a1a1a)',
              }}
            >
              <p style={{ fontWeight: 'bold', paddingBottom: 6 }}>Trigger keywords</p>
              {TRIGGER_DEFINITIONS.map((d) => (
                <div key={d.type} style={{ padding: '1px 0', fontFamily: '"Courier New", monospace' }}>
                  {d.type}
                </div>
              ))}
              <p style={{ fontWeight: 'bold', padding: '10px 0 6px' }}>Action keywords</p>
              {ACTION_DEFINITIONS.map((d) => (
                <div key={d.type} style={{ padding: '1px 0', fontFamily: '"Courier New", monospace' }}>
                  {d.type}
                </div>
              ))}
              <p style={{ fontWeight: 'bold', padding: '10px 0 6px' }}>Syntax</p>
              <pre style={{ fontFamily: '"Courier New", monospace', whiteSpace: 'pre-wrap', margin: 0 }}>
{`trigger key="value" {
  action key="value"
  if_condition cond="..." {
    action ...
  } else {
    action ...
  }
}`}
              </pre>
              <p style={{ paddingTop: 8, color: 'var(--wb-text-muted, #666)' }}>
                One block per rule. Blank lines between rules. Variables: $(name).
              </p>
            </div>
          )}
        </div>

        {/* Status + buttons */}
        <div className="shrink-0" style={{ padding: '0 10px 10px' }}>
          {errors.length > 0 ? (
            <div style={{ color: '#dc3545', fontSize: 12, fontWeight: 'bold', paddingBottom: 6, whiteSpace: 'pre-wrap' }}>
              {errors.slice(0, 5).join('\n')}
              {errors.length > 5 ? `\n...and ${errors.length - 5} more` : ''}
            </div>
          ) : applied ? (
            <div style={{ color: '#28a745', fontSize: 12, fontWeight: 'bold', paddingBottom: 6 }}>
              Applied.
            </div>
          ) : null}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="wb-btn wb-btn-green" style={{ minWidth: 74 }} onClick={applyScript}>
              Apply
            </button>
            <button className="wb-btn wb-btn-blue" style={{ minWidth: 74 }} onClick={() => { if (applyScript() || errors.length === 0) onClose(); }}>
              OK
            </button>
            <button className="wb-btn wb-btn-gray" style={{ minWidth: 74 }} onClick={onClose}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
