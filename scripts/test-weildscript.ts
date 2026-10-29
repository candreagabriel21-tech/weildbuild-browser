// ═══════════════════════════════════════════════════════════════════
// WeildBuild — WeildScript round-trip test
// ═══════════════════════════════════════════════════════════════════
// Verifies the WRITTEN language (src/lib/weildscript) against the same
// invariants the block editor is held to, WITHOUT a browser:
//
//   1. every trigger + action example parses to its own type
//   2. text → rules → text is stable (idempotent emit)
//   3. rules → text → rules is EXACT (params, defaults, nesting, off,
//      names — compared as JSON, ids included via hints)
//   4. rules → text → (Blockly XML → mock workspace → compile) — what
//      switching from Text view to Blocks view runs — is EXACT
//   5. expression/variable semantics match the block compiler
//      (self reference → "variable", tagged __wb_var / __wb_expr)
//   6. errors are reported per line and good lines still parse

import {
  parseWeildScript,
  emitWeildScript,
  WsIdHints,
} from '../src/lib/weildscript';
import {
  TRIGGER_SYNTAX,
} from '../src/lib/weildscript/ws-triggers';
import {
  ACTION_SYNTAX,
} from '../src/lib/weildscript/ws-actions';
import {
  WeildCodeRule,
  WeildCodeAction,
  ACTION_DEFINITIONS,
  TRIGGER_DEFINITIONS,
  ActionType,
  TriggerType,
  createBlankAction,
} from '../src/lib/weildcode-types';
import {
  decompileRulesToXml,
  compileWorkspace,
  tagActionIds,
} from '../src/lib/blockly/wb-compile';

// ─── Tiny XML parser (machine-generated XML only) ───

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseXml(src: string): XmlNode {
  let i = 0;
  const parseNode = (): XmlNode => {
    const open = /<(\w+)((?:\s+[\w-]+="[^"]*")*)\s*(\/?)>/.exec(src.slice(i))!;
    i += open[0].length;
    const node: XmlNode = { tag: open[1], attrs: {}, children: [], text: '' };
    const attrRe = /([\w-]+)="([^"]*)"/g;
    let m: RegExpExecArray | null;
    while ((m = attrRe.exec(open[2])) !== null) node.attrs[m[1]] = unescapeXml(m[2]);
    if (open[3] === '/') return node;
    while (i < src.length) {
      if (src[i] === '<') {
        if (src.startsWith('</', i)) {
          const close = /<\/(\w+)>/.exec(src.slice(i))!;
          i += close[0].length;
          return node;
        }
        node.children.push(parseNode());
      } else {
        const textEnd = src.indexOf('<', i);
        node.text += unescapeXml(src.slice(i, textEnd === -1 ? src.length : textEnd));
        i = textEnd === -1 ? src.length : textEnd;
      }
    }
    return node;
  };
  return parseNode();
}

// ─── Mock Blockly block (duck-typed to what wb-compile uses) ───

class MockBlock {
  type: string;
  fields = new Map<string, string>();
  fieldObjects = new Map<string, any>();
  next: MockBlock | null = null;
  values = new Map<string, MockBlock | null>();
  statements = new Map<string, MockBlock | null>();
  x = 0;
  y = 0;

  constructor(type: string) { this.type = type; }

  getFieldValue(name: string): string { return this.fields.get(name) ?? ''; }
  getField(name: string): any { return this.fieldObjects.get(name) ?? null; }
  getNextBlock(): MockBlock | null { return this.next; }
  getInputTargetBlock(name: string): MockBlock | null { return this.values.get(name) ?? this.statements.get(name) ?? null; }
}

function blockFromXml(node: XmlNode): MockBlock {
  const b = new MockBlock(node.attrs.type);
  for (const c of node.children) {
    if (c.tag === 'field') b.fields.set(c.attrs.name, c.text);
    else if (c.tag === 'next') b.next = blockFromXml(c.children[0]);
    else if (c.tag === 'value') b.values.set(c.attrs.name, c.children.length ? blockFromXml(c.children[0]) : null);
    else if (c.tag === 'statement') b.statements.set(c.attrs.name, c.children.length ? blockFromXml(c.children[0]) : null);
  }
  return b;
}

class MockWorkspace {
  blocks: MockBlock[] = [];
  getTopBlocks(): MockBlock[] {
    return [...this.blocks].sort((a, b) => (a.y - b.y) || (a.x - b.x));
  }
}

function workspaceFromRules(rules: WeildCodeRule[]): MockWorkspace {
  const { xml, ruleIds } = decompileRulesToXml(rules);
  const root = parseXml(xml);
  const ws = new MockWorkspace();
  const tops = root.children.map(blockFromXml);
  tops.forEach((b, idx) => {
    if (ruleIds[idx] != null) (b as any).wbRuleId = ruleIds[idx];
    const r = rules[idx];
    if (r && (b.type || '').startsWith('wb_trigger_')) tagActionIds(b.getNextBlock(), r.actions || []);
  });
  ws.blocks = tops;
  return ws;
}

// ─── Test harness ───

let failures = 0;
let checks = 0;

function check(name: string, cond: boolean, extra?: string): void {
  checks++;
  if (cond) {
    console.log(`  ✓ ${name}`);
  } else {
    failures++;
    console.log(`  ✗ ${name}${extra ? ` :: ${extra}` : ''}`);
  }
}

function jsonCmp(a: unknown, b: unknown): boolean {
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/** Deep key-sort: semantic equality, independent of key order. */
function norm(x: any): any {
  if (Array.isArray(x)) return x.map((v) => (v === undefined ? null : norm(v)));
  if (x && typeof x === 'object') {
    const o: Record<string, any> = {};
    for (const k of Object.keys(x).sort()) {
      if (x[k] === undefined) continue; // absent === undefined-valued
      o[k] = norm(x[k]);
    }
    return o;
  }
  return x;
}

/** Blank-trigger helper: params filled like the block compiler does. */
function blankTriggerParams(type: TriggerType): Record<string, any> {
  const def = TRIGGER_DEFINITIONS.find((d) => d.type === type)!;
  const params: Record<string, any> = {};
  for (const p of def.params as any[]) {
    if (p.type === 'number') params[p.key] = Number(p.default ?? 0);
    else if (p.type === 'vector3' || p.type === 'vector3_relative') {
      const base = (p.default && typeof p.default === 'object') ? p.default : {};
      params[p.key] = {
        x: Number(base.x ?? 0), y: Number(base.y ?? 0), z: Number(base.z ?? 0),
        ...(p.type === 'vector3_relative' ? {
          relativeX: base.relativeX === true, relativeY: base.relativeY === true, relativeZ: base.relativeZ === true,
        } : {}),
      };
    } else params[p.key] = String(p.default ?? '');
  }
  return params;
}

function ruleWith(trigger: TriggerType, actions: WeildCodeAction[]): WeildCodeRule {
  return {
    id: `rule_${trigger}_${Math.random().toString(36).slice(2, 6)}`,
    name: TRIGGER_DEFINITIONS.find((d) => d.type === trigger)!.label,
    trigger: { type: trigger, params: blankTriggerParams(trigger) },
    actions,
    mode: 'simple',
    enabled: true,
  };
}

// ═══ 1) Every trigger + action example parses to its own type ═══

console.log('1) Syntax table examples parse to their own type');

{
  for (const entry of TRIGGER_SYNTAX) {
    const res = parseWeildScript(`${entry.example}:\n  wait 1 second`);
    const ok = res.errors.length === 0 && res.rules.length === 1 && res.rules[0].trigger.type === entry.type;
    check(`trigger "${entry.example}"`, ok, res.errors.map((e) => `L${e.line}: ${e.message}`).join(' | '));
  }
  for (const entry of ACTION_SYNTAX) {
    const res = parseWeildScript(`when clicked:\n  ${entry.example}${entry.container ? ':\n    wait 1 second' : ''}`);
    const act = res.rules[0]?.actions[0];
    const ok = res.errors.length === 0 && act?.type === entry.type;
    check(`action "${entry.example}"`, ok, res.errors.map((e) => `L${e.line}: ${e.message}`).join(' | ') || JSON.stringify(res.rules[0]?.actions.map((a) => a.type)));
  }
}

// ═══ 2) Written aliases map to the same rule model ═══

console.log('2) Friendly aliases produce identical rules');

{
  // ids are freshly generated per parse — compare everything BUT them.
  const noIds = (actions: any[]) => actions.map((a) => ({ ...a, id: '_' }));
  const alias = (a: string, b: string) => {
    const ra = parseWeildScript(`when created:\n  ${a}`);
    const rb = parseWeildScript(`when created:\n  ${b}`);
    const ok = ra.errors.length === 0 && rb.errors.length === 0
      && jsonCmp(noIds(ra.rules[0].actions), noIds(rb.rules[0].actions));
    check(`"${a}" == "${b}"`, ok, JSON.stringify(ra.rules[0]?.actions) + ' vs ' + JSON.stringify(rb.rules[0]?.actions) + ' :: ' + [...ra.errors, ...rb.errors].map((e) => e.message).join(' | '));
  };
  alias('wait 2 seconds', 'wait 2');
  alias('change color to red', 'change color to "#ff0000"');
  alias('set the color to blue', 'change the color to "#4a90d9"');
  alias('explode radius 8 pressure 100', 'explode radius 8 pressure 100');
  alias('kill the player', 'kill player');
  alias('damage player 10', 'damage player by 10');
  alias('increase score by 1', 'change score by 1');
  alias('add 5 to score', 'change score by 5');
  alias('move this to 1, 2, 3', 'move to 1, 2, 3');
  alias('print "hi" at the top', 'print "hi" at top');
  alias('heal player fully', 'heal player to full health');

  const trigAlias = (a: string, b: string) => {
    const ra = parseWeildScript(`${a}:\n  wait 1 second`);
    const rb = parseWeildScript(`${b}:\n  wait 1 second`);
    const ok = ra.errors.length === 0 && rb.errors.length === 0
      && jsonCmp(ra.rules[0].trigger, rb.rules[0].trigger);
    check(`"${a}:" == "${b}:"`, ok, JSON.stringify(ra.rules[0]?.trigger) + ' vs ' + JSON.stringify(rb.rules[0]?.trigger) + ' :: ' + [...ra.errors, ...rb.errors].map((e) => e.message).join(' | '));
  };
  trigAlias('when this is clicked', 'when clicked');
  trigAlias('on timer every 2 seconds', 'every 2 seconds');
  trigAlias('when a player joins', 'when player "" joins');
  trigAlias('when weather is raining', 'when weather is rain');
  trigAlias('when the score is 10', 'when score is 10');
}

// ═══ 3) change_variable / set_variable semantics ═══

console.log('3) Variable action semantics (block-compiler parity)');

{
  const one = (line: string): WeildCodeAction | null => {
    const res = parseWeildScript(`when created:\n  ${line}`);
    return res.errors.length === 1 ? null : res.rules[0]?.actions[0] ?? null;
  };

  const a1 = one('change score by 1')!;
  check('change by → mode add, plain delta', a1.params.expression === '1' && a1.params.mode === 'add', JSON.stringify(a1?.params));

  const a2 = one('change score to score * 2')!;
  check('change to → mode set, self → variable', a2.params.expression === 'variable * 2' && a2.params.mode === 'set', JSON.stringify(a2?.params));

  const a3 = one('multiply score by 3')!;
  check('multiply by → mode multiply', a3.params.expression === '3' && a3.params.mode === 'multiply', JSON.stringify(a3?.params));

  const a4 = one('change score by speed * 2')!;
  check('other variable stays by name', a4.params.expression === 'speed * 2' && a4.params.mode === 'add', JSON.stringify(a4?.params));

  const a5 = one('set score to 10')!;
  check('set to number', a5.params.value === 10 && a5.params.scope === 'global', JSON.stringify(a5?.params));

  const a6 = one('set object lives to "three"')!;
  check('set object scope + quoted string', a6.params.scope === 'object' && a6.params.value === 'three', JSON.stringify(a6?.params));

  const a7 = one('set score to speed')!;
  check('set to variable name (string)', a7.params.value === 'speed', JSON.stringify(a7?.params));

  const a8 = one('set score to speed + 1')!;
  check('set to expression (string)', a8.params.value === 'speed + 1', JSON.stringify(a8?.params));

  const a9 = one('change object score by 2')!;
  check('change with object scope', a9.params.scope === 'object' && a9.params.expression === '2', JSON.stringify(a9?.params));

  // stored expression with "variable" keyword round trips through the name
  const stored: WeildCodeAction = {
    id: 'x', type: 'change_variable',
    params: { variableName: 'score', expression: 'variable + 1', mode: 'add', scope: 'global' },
    children: undefined, enabled: true,
  };
  const emitted = emitWeildScript([ruleWith('when_clicked', [stored])]);
  const back = parseWeildScript(emitted.code, { ruleIds: emitted.ruleIds, actionIds: emitted.actionIds });
  check('stored "variable + 1" round trips exactly', jsonCmp(back.rules[0].actions[0], stored), JSON.stringify(back.rules[0]?.actions[0]));
}

// ═══ 4) Variable references and expressions in sockets ═══

console.log('4) Variable refs / math expressions in sockets');

{
  const res = parseWeildScript('every score seconds:\n  wait speed seconds\n  print score\n  move by step, 0, 0');
  const [wait, print, move] = res.rules[0].actions;
  check('trigger interval can be a variable', jsonCmp(res.rules[0].trigger.params.intervalSeconds, { __wb_var: 'score' }), JSON.stringify(res.rules[0].trigger.params));
  check('wait seconds can be a variable', jsonCmp(wait.params.seconds, { __wb_var: 'speed' }), JSON.stringify(wait.params));
  check('print message can be a variable', jsonCmp(print.params.message, { __wb_var: 'score' }), JSON.stringify(print.params));
  check('vector axis can be a variable', jsonCmp(move.params.position.x, { __wb_var: 'step' }), JSON.stringify(move.params));
}

// ═══ 5) teleport relative axes ═══

console.log('5) Per-axis relative teleports');

{
  const res = parseWeildScript('when clicked:\n  teleport player to 10, +5, 0\n  teleport player by 1, 2, 3');
  const [tp1, tp2] = res.rules[0].actions;
  check('+ marks a relative axis', tp1.params.position.y === 5 && tp1.params.position.relativeY === true
    && tp1.params.position.relativeX === false && tp1.params.position.relativeZ === false, JSON.stringify(tp1.params));
  check('"by" makes every axis relative', tp2.params.position.relativeX === true && tp2.params.position.relativeY === true && tp2.params.position.relativeZ === true, JSON.stringify(tp2.params));

  const stored: WeildCodeRule = {
    id: 'rule_tp', name: 'When this is clicked',
    trigger: { type: 'when_clicked', params: {} },
    actions: [{
      id: 'tp', type: 'teleport_player', enabled: true,
      params: { position: { x: 1, y: 2, z: 3, relativeX: false, relativeY: true, relativeZ: false } },
    }],
    mode: 'simple', enabled: true,
  };
  const emitted = emitWeildScript([stored]);
  check('emit marks relative axes with +', emitted.code.includes('teleport player to 1, +2, 3'), emitted.code);
  const back = parseWeildScript(emitted.code, { ruleIds: emitted.ruleIds, actionIds: emitted.actionIds });
  check('relative flags round trip', jsonCmp(back.rules[0].actions[0].params.position, stored.actions[0].params.position), JSON.stringify(back.rules[0]?.actions[0]?.params));
}

// ═══ 6) off / rule names / nesting / comments ═══

console.log('6) off flags, rule names, nesting, comments');

{
  const code = [
    '# name: My trap',
    'off when touched by players:',
    '  kill player',
    '',
    'when clicked:',
    '  repeat 2 times:',
    '    wait 0.5 seconds',
    '  off print "skipped"',
    '  tell "Lever" to:',
    '    move by 0, -1, 0',
  ].join('\n');
  const res = parseWeildScript(code);
  check('2 rules, no errors', res.rules.length === 2 && res.errors.length === 0, res.errors.map((e) => `L${e.line}: ${e.message}`).join(' | '));
  check('rule named from comment', res.rules[0].name === 'My trap', res.rules[0].name);
  check('trigger disabled by off', res.rules[0].enabled === false);
  check('action disabled by off', res.rules[1].actions[1].enabled === false);
  check('repeat has nested children', jsonCmp(res.rules[1].actions[0].children?.[0].type, 'wait'), JSON.stringify(res.rules[1].actions[0].children));
  check('tell has nested children', jsonCmp(res.rules[1].actions[2].children?.[0].type, 'move'), JSON.stringify(res.rules[1].actions[2].children));

  const emitted = emitWeildScript(res.rules);
  const back = parseWeildScript(emitted.code, { ruleIds: emitted.ruleIds, actionIds: emitted.actionIds });
  check('whole document round trips exactly', jsonCmp(back.rules, res.rules), JSON.stringify(back.rules, null, 1));
  check('emit is idempotent', emitWeildScript(back.rules).code === emitted.code, emitWeildScript(back.rules).code);
}

// ═══ 7) Full-catalog round trip: every action default, via JSON ═══

console.log('7) Every action type: rules → text → rules (JSON exact)');

{
  const skip = new Set<string>(['send_to_universe']); // '' normalizes to place_default (checked separately)
  for (const def of ACTION_DEFINITIONS) {
    if (skip.has(def.type)) continue;
    const action = createBlankAction(def.type);
    if (def.hasChildren) {
      action.children = [createBlankAction('wait')];
    }
    const rule = ruleWith('when_clicked', [action]);
    const emitted = emitWeildScript([rule]);
    const back = parseWeildScript(emitted.code, { ruleIds: emitted.ruleIds, actionIds: emitted.actionIds });
    const ok = back.errors.length === 0 && jsonCmp(back.rules[0].actions, rule.actions);
    check(`default ${def.type}`, ok,
      back.errors.map((e) => `L${e.line}: ${e.message}`).join(' | ') + ' || ' + emitted.code.replace(/\n/g, ' / ') + ' || ' + JSON.stringify(back.rules[0]?.actions));
  }

  // send_to_universe: '' and place_default both mean the default place
  const su = createBlankAction('send_to_universe');
  const suRule = ruleWith('when_clicked', [su]);
  const suEmitted = emitWeildScript([suRule]);
  const suBack = parseWeildScript(suEmitted.code);
  check('send_to_universe "" → place_default', suBack.rules[0].actions[0].params.universeId === 'place_default' && suBack.errors.length === 0, suEmitted.code);
}

// ═══ 8) Every trigger default round trip ═══

console.log('8) Every trigger type: rules → text → rules (JSON exact)');

{
  for (const def of TRIGGER_DEFINITIONS) {
    const rule = ruleWith(def.type, [createBlankAction('wait')]);
    const emitted = emitWeildScript([rule]);
    const back = parseWeildScript(emitted.code, { ruleIds: emitted.ruleIds, actionIds: emitted.actionIds });
    const ok = back.errors.length === 0 && jsonCmp(back.rules[0].trigger, rule.trigger);
    check(`default ${def.type}`, ok,
      back.errors.map((e) => `L${e.line}: ${e.message}`).join(' | ') + ' || ' + emitted.code.replace(/\n/g, ' / ') + ' || ' + JSON.stringify(back.rules[0]?.trigger));
  }
}

// ═══ 9) Blocks-view parity: text rules → Blockly → compiled rules ═══

console.log('9) Blocks view parity (switching Text → Blocks changes nothing)');

{
  const rules: WeildCodeRule[] = [
    ruleWith('when_touched', [
      createBlankAction('change_color'),
      createBlankAction('play_sound'),
      { ...createBlankAction('repeat'), children: [createBlankAction('move')] },
    ]),
    ruleWith('when_variable_equals', [
      { ...createBlankAction('set_variable'), params: { variableName: 'score', value: 10, scope: 'global' } },
      { ...createBlankAction('change_variable'), params: { variableName: 'lives', expression: 'variable - 1', mode: 'add', scope: 'object' } },
    ]),
    ruleWith('on_chat_message', [createBlankAction('print_message')]),
    ruleWith('on_timer', [createBlankAction('explode')]),
  ];
  const emitted = emitWeildScript(rules);
  const back = parseWeildScript(emitted.code, { ruleIds: emitted.ruleIds, actionIds: emitted.actionIds });
  check('text round trip first', jsonCmp(back.rules, rules), JSON.stringify(back.rules, null, 1));

  const ws = workspaceFromRules(back.rules);
  const compiled = compileWorkspace(ws);
  check('no compile warnings', compiled.warnings.length === 0, compiled.warnings.join(' | '));
  check('same rule count', compiled.rules.length === back.rules.length);
  check('rules survive the blocks view EXACTLY', jsonCmp(compiled.rules, back.rules), JSON.stringify(compiled.rules, null, 1) + '\nvs\n' + JSON.stringify(back.rules, null, 1));
}

// ═══ 10) Errors: per-line, resilient ═══

console.log('10) Errors are per-line and resilient');

{
  const res = parseWeildScript([
    'when clicked:',
    '  change color to "#ff0000"',
    '  frobnicate the widget',
    '  wait 1 second',
    'when blorped:',
    '  kill player',
    'set score to 5',
  ].join('\n'));

  check('1 good rule survives the broken ones', res.rules.length === 1, JSON.stringify(res.rules.map((r) => r.trigger.type)));
  check('valid actions survive', res.rules[0].actions.length === 2 && res.rules[0].actions[0].type === 'change_color' && res.rules[0].actions[1].type === 'wait', JSON.stringify(res.rules[0].actions.map((a) => a.type)));
  check('unknown action reported on its line', res.errors.some((e) => e.line === 3 && /frobnicate/.test(e.message)), JSON.stringify(res.errors));
  check('unknown trigger reported once (body skipped quietly)', res.errors.some((e) => e.line === 5 && /trigger/.test(e.message)) && !res.errors.some((e) => e.line === 6), JSON.stringify(res.errors));
  check('top-level action reported', res.errors.some((e) => e.line === 7 && /trigger/.test(e.message)), JSON.stringify(res.errors));

  const resValues = parseWeildScript([
    'when clicked:',
    '  change color to "notacolor"',
    'when created:',
    '  change material to Wood2',
    'when destroyed:',
    '  move to 1, 2',
  ].join('\n'));
  check('value errors keep their own rules', resValues.rules.length === 3, JSON.stringify(resValues.rules.map((r) => r.trigger.type)));
  check('bad color reported', resValues.errors.some((e) => e.line === 2 && /color/i.test(e.message)), JSON.stringify(resValues.errors));
  check('bad material reported', resValues.errors.some((e) => e.line === 4 && /Wood2/.test(e.message)), JSON.stringify(resValues.errors));
  check('short vector reported', resValues.errors.some((e) => e.line === 6 && /three numbers/.test(e.message)), JSON.stringify(resValues.errors));

  const res2 = parseWeildScript('  when clicked:\n    kill player');
  check('indented trigger gets a helpful error', res2.errors.length === 1 && /left edge|inside a rule/i.test(res2.errors[0].message), JSON.stringify(res2.errors));

  const res3 = parseWeildScript('when clicked:\n  wait 1 second');
  check('missing colon is tolerated (lenient)', res3.errors.length === 0 && res3.rules.length === 1, JSON.stringify(res3.errors));

  const res4 = parseWeildScript('when time is 16:45:\n  wait 1 second');
  check('inner colon times parse', res4.errors.length === 0 && res4.rules[0].trigger.type === 'when_time_is', JSON.stringify(res4.errors));

  const res5 = parseWeildScript('when clicked:\n  print "hash # inside"  # trailing comment');
  check('comments respect quotes', res5.errors.length === 0 && res5.rules[0].actions[0].params.message === 'hash # inside', JSON.stringify(res5.rules[0]?.actions));
}

// ═══ 11) Id hints: switching views keeps ids stable ═══

console.log('11) Id hints keep switching views churn-free');

{
  const rules: WeildCodeRule[] = [
    ruleWith('when_created', [createBlankAction('go_on_fire'), createBlankAction('wait')]),
    ruleWith('on_player_join', [createBlankAction('print_message')]),
  ];
  const e1 = emitWeildScript(rules);
  const p1 = parseWeildScript(e1.code, { ruleIds: e1.ruleIds, actionIds: e1.actionIds });
  check('rule ids preserved', jsonCmp(p1.rules.map((r) => r.id), rules.map((r) => r.id)), JSON.stringify(p1.rules.map((r) => r.id)));
  check('action ids preserved', jsonCmp(p1.rules.flatMap((r) => r.actions.map((a) => a.id)), rules.flatMap((r) => r.actions.map((a) => a.id))), JSON.stringify(p1.rules.flatMap((r) => r.actions.map((a) => a.id))));

  // a NEW rule in the text gets a fresh id; untouched rules keep theirs
  const code2 = e1.code + '\n\nwhen destroyed:\n  kill player\n';
  const p2 = parseWeildScript(code2, { ruleIds: e1.ruleIds, actionIds: e1.actionIds });
  check('old ids kept, new rule gets its own', p2.rules[0].id === rules[0].id && p2.rules[1].id === rules[1].id
    && p2.rules[2].id !== rules[0].id && p2.rules[2].id !== rules[1].id, JSON.stringify(p2.rules.map((r) => r.id)));
}

// ═══ 12) A realistic script, start to finish ═══

console.log('12) A realistic script');

{
  const code = `# name: Coin door
when touched by players:
  change object coins by 1
  print "Coins: " size 32
  play sound chime volume 0.7

when object coins is 10:
  teleport player to "ExitPad" top offset 0, 2, 0
  print "You win!" at the top bold for 5 seconds
  send player to universe "Start (default)"

every 3 seconds:
  release smoke color "#999999" size 4 opacity 0.4
  repeat 2 times with 0.25 seconds between:
    rotate 0, 15, 0

off after 30 seconds:
  extinguish over 2 seconds`;

  const res = parseWeildScript(code);
  check('parses clean', res.errors.length === 0 && res.rules.length === 4, res.errors.map((e) => `L${e.line}: ${e.message}`).join(' | '));
  check('rule name from comment', res.rules[0].name === 'Coin door', res.rules[0].name);
  check('change object var', res.rules[0].actions[0].params.scope === 'object' && res.rules[0].actions[0].params.expression === '1');
  check('trigger uses object scope', res.rules[1].trigger.params.scope === 'object' && res.rules[1].trigger.params.variableName === 'coins');
  check('last rule disabled', res.rules[3].enabled === false);

  const e1 = emitWeildScript(res.rules);
  const p1 = parseWeildScript(e1.code, { ruleIds: e1.ruleIds, actionIds: e1.actionIds });
  check('round trips exactly', jsonCmp(p1.rules, res.rules), JSON.stringify(p1.rules, null, 1));
  check('emit idempotent', emitWeildScript(p1.rules).code === e1.code, emitWeildScript(p1.rules).code);
}

// ─── Result ───

console.log('');
if (failures > 0) {
  console.log(`✗ weildscript: ${failures} FAILED of ${checks}`);
  process.exit(1);
} else {
  console.log(`✓ weildscript: ALL ${checks} PASS`);
}
