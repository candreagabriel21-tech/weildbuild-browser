// ═══════════════════════════════════════════════════════════════════
// WeildBuild — Code editor (Blockly) compiler round-trip test
// ═══════════════════════════════════════════════════════════════════
// Verifies the decompile → (mock Blockly workspace) → compile pipeline
// that the Code editor runs on open/close, WITHOUT a browser:
//
//   rules ──decompileRulesToXml──► Blockly XML
//        ──tiny XML parser──► mock block tree (same duck-typed API the
//          compiler uses: getTopBlocks / getNextBlock / getInputTargetBlock /
//          getFieldValue / type)
//        ──tagActionIds + rule ids──► compileWorkspace ──► rules
//
// The round trip must reproduce the SAME rules (ids included), and the
// block-built math/variable compilation must produce the exact engine
// expression strings the weildcode-engine evaluates.

import {
  decompileRulesToXml,
  compileWorkspace,
  compileRuleFromTriggerBlock,
  tagActionIds,
} from '../src/lib/blockly/wb-compile';
import { WeildCodeRule } from '../src/lib/weildcode-types';

// ─── Tiny XML parser for our machine-generated XML ───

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
    if (open[3] === '/') return node; // self-closing
    // children / text until closing tag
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
  /** Simulated real-Blockly field objects (variable models). */
  fieldObjects = new Map<string, any>();
  next: MockBlock | null = null;
  values = new Map<string, MockBlock | null>();
  statements = new Map<string, MockBlock | null>();
  x = 0;
  y = 0;
  wbRuleId?: string;
  wbActionId?: string;

  constructor(type: string) { this.type = type; }

  getFieldValue(name: string): string { return this.fields.get(name) ?? ''; }
  /** Real Blockly 13: getField returns the field object (with .variable). */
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
  // mimic CodeEditor: tag rule ids by order, action ids by walk
  tops.forEach((b, idx) => {
    if (ruleIds[idx] != null) b.wbRuleId = ruleIds[idx];
    const r = rules[idx];
    if (r && b.type.startsWith('wb_trigger_')) tagActionIds(b.getNextBlock(), r.actions || []);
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
  return JSON.stringify(a) === JSON.stringify(b);
}

// ─── Fixture rules ───

const rules: WeildCodeRule[] = [
  {
    id: 'rule_A',
    name: 'When this is clicked',
    trigger: { type: 'when_clicked', params: {} },
    actions: [
      { id: 'a1', type: 'change_color', params: { color: '#00ff00' }, enabled: true },
      { id: 'a2', type: 'play_sound', params: { sound: 'pop', volume: 0.7 }, enabled: true },
    ],
    mode: 'simple',
    enabled: true,
  },
  {
    id: 'rule_B',
    name: 'On timer',
    trigger: { type: 'on_timer', params: { intervalSeconds: 2, repeat: 'once' } },
    actions: [
      {
        id: 'a3', type: 'repeat', params: { count: 3, delayBetween: 0.5 }, enabled: true,
        children: [
          { id: 'a3c1', type: 'move', params: { mode: 'offset', position: { x: 1, y: 0, z: 0 } }, enabled: true },
        ],
      },
      {
        id: 'a4', type: 'tell_object', params: { targetName: 'Lever' }, enabled: true,
        children: [
          { id: 'a4c1', type: 'wait', params: { seconds: 1 }, enabled: true },
        ],
      },
    ],
    mode: 'simple',
    enabled: false,
  },
  {
    id: 'rule_C',
    name: 'When variable equals',
    trigger: { type: 'when_variable_equals', params: { variableName: 'score', value: '10', checkInterval: 0.5, scope: 'object' } },
    actions: [
      { id: 'a5', type: 'set_variable', params: { variableName: 'lives', value: 3, scope: 'global' }, enabled: true },
      { id: 'a6', type: 'change_variable', params: { variableName: 'score', expression: 'variable + 1', mode: 'add', scope: 'object' }, enabled: true },
    ],
    mode: 'simple',
    enabled: true,
  },
  {
    id: 'rule_D',
    name: 'Advanced text rule',
    trigger: { type: 'when_created', params: {} },
    actions: [],
    mode: 'advanced',
    advancedCode: 'when_created { print_message message="hi" }',
    enabled: true,
  },
];

// ─── Tests ───

console.log('1) Round trip: rules → blocks → rules (ids + params preserved)');
{
  const ws = workspaceFromRules(rules);
  const { rules: compiled, preservedRuleIds, warnings } = compileWorkspace(ws);
  check('no warnings', warnings.length === 0, warnings.join(' | '));
  check('3 compiled rules + 1 preserved advanced', compiled.length === 3 && preservedRuleIds.length === 1 && preservedRuleIds[0] === 'rule_D');
  const a = compiled.find((r) => r.id === 'rule_A')!;
  check('rule A id + enabled', a?.id === 'rule_A' && a.enabled === true);
  check('rule A actions + ids + params', jsonCmp(a.actions, rules[0].actions));
  const b = compiled.find((r) => r.id === 'rule_B')!;
  check('rule B disabled flag', b.enabled === false);
  check('rule B trigger params', jsonCmp(b.trigger.params, rules[1].trigger.params));
  check('rule B nested children', jsonCmp(b.actions, rules[1].actions));
  const c = compiled.find((r) => r.id === 'rule_C')!;
  check('rule C actions', jsonCmp(c.actions, rules[2].actions));
}

console.log('2) Variable blocks compile to engine actions');
{
  // set global variable lives to (text "3") under when_clicked
  const trig = new MockBlock('wb_trigger_when_clicked');
  trig.fields.set('p___enabled', 'TRUE');
  const set = new MockBlock('wb_var_set');
  set.fields.set('SCOPE', 'global');
  set.fields.set('VAR', 'lives');
  const text = new MockBlock('wb_text');
  text.fields.set('TEXT', '3');
  set.values.set('TO', text);
  trig.next = set;
  const rule = compileRuleFromTriggerBlock(trig)!;
  check('set_variable synthesized', rule.actions[0].type === 'set_variable');
  check('set params', jsonCmp(rule.actions[0].params, { variableName: 'lives', value: 3, scope: 'global' }), JSON.stringify(rule.actions[0].params));

  // change global variable score by (get score + 1), mode add
  const ch = new MockBlock('wb_var_change');
  ch.fields.set('SCOPE', 'global');
  ch.fields.set('VAR', 'score');
  ch.fields.set('MODE', 'add');
  const arith = new MockBlock('wb_math_arithmetic');
  arith.fields.set('OP', '+');
  const getScore = new MockBlock('wb_var_get');
  getScore.fields.set('SCOPE', 'global');
  getScore.fields.set('VAR', 'score');
  const one = new MockBlock('wb_math_number');
  one.fields.set('NUM', '1');
  arith.values.set('A', getScore);
  arith.values.set('B', one);
  ch.values.set('BY', arith);
  set.next = ch;
  const rule2 = compileRuleFromTriggerBlock(trig)!;
  const chAct = rule2.actions[1];
  check('change_variable synthesized', chAct.type === 'change_variable');
  check('self reference compiles to "variable"', chAct.params.expression === 'variable + 1', chAct.params.expression);
  check('mode + scope', chAct.params.mode === 'add' && chAct.params.scope === 'global');

  // other variable reference stays a name
  const getOther = new MockBlock('wb_var_get');
  getOther.fields.set('VAR', 'bonus');
  arith.values.set('A', getOther);
  const rule3 = compileRuleFromTriggerBlock(trig)!;
  check('other var stays a name', rule3.actions[1].params.expression === 'bonus + 1', rule3.actions[1].params.expression);

  // nested arithmetic gets parens, flat operands do not
  const nested = new MockBlock('wb_math_arithmetic');
  nested.fields.set('OP', '*');
  const inner = new MockBlock('wb_math_arithmetic');
  inner.fields.set('OP', '+');
  inner.values.set('A', one);
  inner.values.set('B', one);
  nested.values.set('A', inner);
  nested.values.set('B', one);
  ch.values.set('BY', nested);
  check('nested math keeps precedence parens', compileRuleFromTriggerBlock(trig)!.actions[1].params.expression === '(1 + 1) * 1');

  // power + division + functions
  arith.values.set('A', one);
  arith.fields.set('OP', '^');
  ch.values.set('BY', arith);
  check('power compiles to pow()', compileRuleFromTriggerBlock(trig)!.actions[1].params.expression === 'pow(1, 1)');
  const single = new MockBlock('wb_math_single');
  single.fields.set('FN', 'sqrt');
  single.values.set('A', one);
  ch.values.set('BY', single);
  check('sqrt compiles to sqrt()', compileRuleFromTriggerBlock(trig)!.actions[1].params.expression === 'sqrt(1)');
}

console.log('3) Round trip of variable rules (set/change through blocks)');
{
  const varRules: WeildCodeRule[] = [
    {
      id: 'rule_V',
      name: 'When this is created',
      trigger: { type: 'when_created', params: {} },
      actions: [
        { id: 'v1', type: 'set_variable', params: { variableName: 'greet', value: 'hello there', scope: 'global' }, enabled: true },
        { id: 'v2', type: 'change_variable', params: { variableName: 'score', expression: 'variable + 1', mode: 'add', scope: 'object' }, enabled: true },
        { id: 'v3', type: 'change_variable', params: { variableName: 'depth', expression: 'sqrt(variable * 2)', mode: 'set', scope: 'global' }, enabled: true },
      ],
      mode: 'simple',
      enabled: true,
    },
  ];
  const ws = workspaceFromRules(varRules);
  const { rules: compiled } = compileWorkspace(ws);
  check('variable rules round trip 1:1', jsonCmp(compiled, varRules), JSON.stringify(compiled, null, 1));
}

console.log('4) Special cases');
{
  // vector3 + boolean + select params (v1.7: number/text sockets are
  // VALUE INPUTS; the mock feeds them literal blocks like Blockly does)
  const ws = new MockWorkspace();
  const trig = new MockBlock('wb_trigger_when_touched');
  trig.fields.set('p___enabled', 'TRUE');
  trig.fields.set('p_filter', 'player');
  trig.y = 0;
  const mover = new MockBlock('wb_action_add_body_mover');
  mover.fields.set('p_moverType', 'BodyForce');
  mover.fields.set('p_enabled', 'TRUE');
  const num = (v: string) => {
    const b = new MockBlock('wb_math_number');
    b.fields.set('NUM', v);
    return b;
  };
  mover.values.set('p_x', num('0'));
  mover.values.set('p_y', num('10'));
  mover.values.set('p_z', num('0'));
  const rel = new MockBlock('wb_action_modify_player_health');
  rel.values.set('p_health', num('-10'));
  rel.fields.set('p_relative', 'TRUE');
  trig.next = mover;
  mover.next = rel;
  ws.blocks.push(trig);
  const { rules: compiled } = compileWorkspace(ws);
  const acts = compiled[0].actions;
  check('select param', acts[0].params.moverType === 'BodyForce');
  check('vector3 number params', jsonCmp(acts[0].params, { moverType: 'BodyForce', x: 0, y: 10, z: 0, enabled: true }));
  check('negative number param', acts[1].params.health === -10);
  check('boolean param', acts[1].params.relative === true);

  // teleport_player vector3_relative keeps its relative flags from defaults
  const tp = new MockBlock('wb_action_teleport_player');
  tp.values.set('p_position_x', num('5'));
  tp.values.set('p_position_y', num('0'));
  tp.values.set('p_position_z', num('-2'));
  rel.next = tp;
  const { rules: c2 } = compileWorkspace(ws);
  const tpParams = c2[0].actions[2].params;
  check('teleport keeps relative flags', tpParams.position.relativeX === false && tpParams.position.relativeY === false && tpParams.position.relativeZ === false);
  check('teleport xyz', tpParams.position.x === 5 && tpParams.position.y === 0 && tpParams.position.z === -2);

  // empty arithmetic operand defaults to 0 instead of crashing
  const ch = new MockBlock('wb_var_change');
  ch.fields.set('SCOPE', 'global');
  ch.fields.set('VAR', 'score');
  ch.fields.set('MODE', 'add');
  const ar = new MockBlock('wb_math_arithmetic');
  ar.fields.set('OP', '+');
  ar.values.set('A', null);
  ar.values.set('B', null);
  ch.values.set('BY', ar);
  tp.next = ch;
  const { rules: c3 } = compileWorkspace(ws);
  check('empty operands default to 0', c3[0].actions[3].params.expression === '0 + 0', c3[0].actions[3].params.expression);

  // XML escaping round trip
  const weird: WeildCodeRule[] = [{
    id: 'rule_W',
    name: 'When a player chats',
    trigger: { type: 'on_chat_message', params: { username: 'Alice & "Bob" <hi>', contains: "it's" } },
    actions: [{ id: 'w1', type: 'print_message', params: { message: 'a < b & c > "d"', position: 'top', textColor: '#ffffff', fontStyle: 'normal', fontSize: 24, backgroundColor: '#000000', duration: 3 }, enabled: true }],
    mode: 'simple',
    enabled: true,
  }];
  const ws2 = workspaceFromRules(weird);
  const { rules: c4 } = compileWorkspace(ws2);
  check('XML-escaped params round trip', jsonCmp(c4, weird), JSON.stringify(c4));
}

console.log('5) v1.7 value blocks in rule params (number + text sockets)');
{
  const ws = new MockWorkspace();
  const trig = new MockBlock('wb_trigger_when_clicked');
  trig.fields.set('p___enabled', 'TRUE');

  // wait seconds = arithmetic(2 + 3)          -> { __wb_expr: "2 + 3" }
  const waitB = new MockBlock('wb_action_wait');
  const arith = new MockBlock('wb_math_arithmetic');
  arith.fields.set('OP', '+');
  const two = new MockBlock('wb_math_number'); two.fields.set('NUM', '2');
  const three = new MockBlock('wb_math_number'); three.fields.set('NUM', '3');
  arith.values.set('A', two);
  arith.values.set('B', three);
  waitB.values.set('p_seconds', arith);

  // print message = get variable "score"      -> { __wb_var: "score" }
  const printB = new MockBlock('wb_action_print_message');
  printB.fields.set('p_position', 'bottom');
  printB.fields.set('p_textColor', '#ffffff');
  printB.fields.set('p_fontStyle', 'normal');
  printB.fields.set('p_backgroundColor', '#000000');
  const getScore = new MockBlock('wb_var_get');
  getScore.fields.set('VAR', 'score');
  printB.values.set('p_message', getScore);
  const fsNum = new MockBlock('wb_math_number'); fsNum.fields.set('NUM', '32');
  printB.values.set('p_fontSize', fsNum);

  // explode radius = plain number block        -> 12 (literal)
  const boom = new MockBlock('wb_action_explode');
  const rNum = new MockBlock('wb_math_number'); rNum.fields.set('NUM', '12');
  boom.values.set('p_radius', rNum);
  const pNum = new MockBlock('wb_math_number'); pNum.fields.set('NUM', '500000');
  boom.values.set('p_pressure', pNum);

  // text block plugged into a text socket      -> plain literal string
  const nameB = new MockBlock('wb_action_show_name');
  nameB.fields.set('p_color', '#ffff00');
  const txt = new MockBlock('wb_text'); txt.fields.set('TEXT', 'Goodbye');
  nameB.values.set('p_text', txt);
  const durNum = new MockBlock('wb_math_number'); durNum.fields.set('NUM', '4');
  nameB.values.set('p_duration', durNum);

  trig.next = waitB; waitB.next = printB; printB.next = boom; boom.next = nameB;
  ws.blocks.push(trig);
  const { rules: compiled, warnings } = compileWorkspace(ws);
  check('no warnings', warnings.length === 0, warnings.join(' | '));
  const a = compiled[0].actions;
  check('math expression param', jsonCmp(a[0].params.seconds, { __wb_expr: '2 + 3' }), JSON.stringify(a[0].params));
  check('variable reference param', jsonCmp(a[1].params.message, { __wb_var: 'score' }), JSON.stringify(a[1].params));
  check('plain number stays literal', a[1].params.fontSize === 32);
  check('literal radius + pressure', a[2].params.radius === 12 && a[2].params.pressure === 500000);
  check('text block -> literal string', a[3].params.text === 'Goodbye');

  // ── Round trip: tagged values decompile to blocks and back EXACTLY ──
  const ws2 = workspaceFromRules(compiled);
  const { rules: again } = compileWorkspace(ws2);
  check('value-block params round trip 1:1', jsonCmp(again, compiled), JSON.stringify(again, null, 1));

  // variableName params are variable dropdown FIELDS (plain strings)
  const trig2 = new MockBlock('wb_trigger_when_variable_equals');
  trig2.fields.set('p___enabled', 'TRUE');
  trig2.fields.set('p_variableName', 'lives');
  trig2.fields.set('p_scope', 'global');
  const valTxt = new MockBlock('wb_text'); valTxt.fields.set('TEXT', '3');
  trig2.values.set('p_value', valTxt);
  const ciNum = new MockBlock('wb_math_number'); ciNum.fields.set('NUM', '0.5');
  trig2.values.set('p_checkInterval', ciNum);
  ws.blocks = [trig2];
  const { rules: c2 } = compileWorkspace(ws);
  check('variableName stays a field', c2[0].trigger.params.variableName === 'lives');
  check('trigger text + number sockets', c2[0].trigger.params.value === '3' && c2[0].trigger.params.checkInterval === 0.5);

  // vector3 axis with a variable reference
  const mv = new MockBlock('wb_action_move');
  mv.fields.set('p_mode', 'offset');
  const getSpeed = new MockBlock('wb_var_get'); getSpeed.fields.set('VAR', 'step');
  const zero1 = new MockBlock('wb_math_number'); zero1.fields.set('NUM', '0');
  mv.values.set('p_position_x', getSpeed);
  mv.values.set('p_position_y', zero1);
  const one1 = new MockBlock('wb_math_number'); one1.fields.set('NUM', '0');
  mv.values.set('p_position_z', one1);
  trig2.next = mv;
  const { rules: c3 } = compileWorkspace(ws);
  const mvPos = c3[0].actions[0].params.position;
  check('vector3 axis accepts a variable ref', jsonCmp(mvPos.x, { __wb_var: 'step' }) && mvPos.y === 0 && mvPos.z === 0, JSON.stringify(mvPos));
}

console.log('6) v1.7.1 Blockly 13 semantics: variable fields carry IDs, names live on the model');
{
  const ws = new MockWorkspace();
  const trig = new MockBlock('wb_trigger_when_clicked');
  trig.fields.set('p___enabled', 'TRUE');

  // Real Blockly 13: getFieldValue('VAR') returns the variable ID; the
  // field object's .variable.name holds the NAME the user sees.
  const fakeId = 'A+S~`]@?fZ.z]SZ{16$1';
  const mkVarField = (name: string, id: string) => ({ variable: { name, getId: () => id }, getText: () => name });

  const set = new MockBlock('wb_var_set');
  set.fields.set('SCOPE', 'global');
  set.fields.set('VAR', fakeId); // what getFieldValue returns
  set.fieldObjects.set('VAR', mkVarField('lives', fakeId));
  const two = new MockBlock('wb_math_number'); two.fields.set('NUM', '3');
  set.values.set('TO', two);
  trig.next = set;

  const getScore = new MockBlock('wb_var_get');
  getScore.fields.set('VAR', 'id-xyz');
  getScore.fieldObjects.set('VAR', mkVarField('score', 'id-xyz'));

  const printB = new MockBlock('wb_action_print_message');
  printB.fields.set('p_position', 'bottom');
  printB.fields.set('p_textColor', '#ffffff');
  printB.fields.set('p_fontStyle', 'normal');
  printB.fields.set('p_backgroundColor', '#000000');
  printB.values.set('p_message', getScore);
  const fsNum = new MockBlock('wb_math_number'); fsNum.fields.set('NUM', '20');
  printB.values.set('p_fontSize', fsNum);
  const durNum = new MockBlock('wb_math_number'); durNum.fields.set('NUM', '2');
  printB.values.set('p_duration', durNum);
  set.next = printB;

  // variableName trigger param with the same semantics
  const trigVar = new MockBlock('wb_trigger_when_variable_equals');
  trigVar.fields.set('p___enabled', 'TRUE');
  trigVar.fields.set('p_variableName', 'id-abc');
  trigVar.fieldObjects.set('p_variableName', mkVarField('score', 'id-abc'));
  trigVar.fields.set('p_scope', 'global');
  const valTxt = new MockBlock('wb_text'); valTxt.fields.set('TEXT', '10');
  trigVar.values.set('p_value', valTxt);
  const ciNum = new MockBlock('wb_math_number'); ciNum.fields.set('NUM', '0.5');
  trigVar.values.set('p_checkInterval', ciNum);

  ws.blocks.push(trigVar);
  ws.blocks.push(trig);
  const { rules: compiled } = compileWorkspace(ws);
  const ruleVar = compiled.find((r) => r.trigger.type === 'when_variable_equals')!;
  check('trigger variableName reads the NAME', ruleVar.trigger.params.variableName === 'score', JSON.stringify(ruleVar.trigger.params));
  const ruleAct = compiled.find((r) => r.trigger.type === 'when_clicked')!;
  check('wb_var_set reads the NAME', ruleAct.actions[0].params.variableName === 'lives');
  check('value-block var ref reads the NAME', jsonCmp(ruleAct.actions[1].params.message, { __wb_var: 'score' }), JSON.stringify(ruleAct.actions[1].params));
  check('select params still work (position)', ruleAct.actions[1].params.position === 'bottom');

  // Decompile emits the NAME, and the mock (name-based) round trips it.
  const ws2 = workspaceFromRules(compiled);
  const { rules: again } = compileWorkspace(ws2);
  check('variable names survive the round trip', jsonCmp(again, compiled), JSON.stringify(again, null, 1));
}

// ─── Result ───

console.log('');
if (failures > 0) {
  console.log(`✗ code-editor round trip: ${failures} FAILED of ${checks}`);
  process.exit(1);
} else {
  console.log(`✓ code-editor round trip: ALL ${checks} PASS`);
}
