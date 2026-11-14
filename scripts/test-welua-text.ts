// ═══════════════════════════════════════════════════════════════════════
// WeLua round-trip test (WEBUILD MERGE)
// ═══════════════════════════════════════════════════════════════════════
// The WeLua text editor serializes WeildCodeRule[] to text and parses the
// text back. This test pins the round-trip: serialize → parse must
// reproduce the trigger, the actions (including nested repeat/if children)
// and must reject garbage with helpful errors instead of applying it.

import { WeildCodeRule, createBlankAction } from '../src/lib/weildcode-types';
import { rulesToWeLuaText, parseWeLuaText, splitRuleBlocks } from '../src/lib/weildcode-types';

let failed = 0;
function check(name: string, cond: boolean) {
  if (cond) {
    console.log(`  PASS  ${name}`);
  } else {
    console.error(`  FAIL  ${name}`);
    failed++;
  }
}

function makeRule(partial: Partial<WeildCodeRule>): WeildCodeRule {
  return {
    id: 'rule_test_1',
    name: 'Test Rule',
    trigger: { type: 'when_touched', params: {} },
    actions: [],
    mode: 'simple',
    enabled: true,
    ...partial,
  };
}

console.log('\n=== WeLua text editor round-trip ===\n');

// 1. simple rule round-trip
{
  const rule = makeRule({
    trigger: { type: 'when_touched', params: {} },
    actions: [{ ...createBlankAction('move'), params: { distance: 5, direction: 'forward' } }],
  });
  const text = rulesToWeLuaText([rule]);
  check('serialize contains the trigger', text.includes('when_touched {'));
  check('serialize contains the action', text.includes('move'));
  const { rules, errors } = parseWeLuaText(text, [rule]);
  check('no parse errors', errors.length === 0);
  check('one rule back', rules.length === 1);
  check('trigger preserved', rules[0]?.trigger.type === 'when_touched');
  check('action type preserved', rules[0]?.actions[0]?.type === 'move');
  check('mode is advanced', rules[0]?.mode === 'advanced');
}

// 2. trigger params round-trip
{
  const rule = makeRule({
    trigger: { type: 'on_timer', params: { interval: 2 } },
    actions: [{ ...createBlankAction('print_message'), params: { message: 'hello' } }],
  });
  const { rules, errors } = parseWeLuaText(rulesToWeLuaText([rule]), [rule]);
  check('timer params parse (no errors)', errors.length === 0);
  check('timer interval survives', String(rules[0]?.trigger.params.interval) === '2');
  check('print message survives', rules[0]?.actions[0]?.params.message === 'hello');
}

// 3. multiple rules survive
{
  const a = makeRule({ id: 'r1', trigger: { type: 'when_created', params: {} } });
  const b = makeRule({ id: 'r2', trigger: { type: 'on_player_join', params: {} } });
  const { rules, errors } = parseWeLuaText(rulesToWeLuaText([a, b]), [a, b]);
  check('two rules back-to-back parse', errors.length === 0 && rules.length === 2);
  check('ids preserved for in-place update', rules[0]?.id === 'r1' && rules[1]?.id === 'r2');
}

// 4. nested repeat children survive (brace-depth splitting)
{
  const child = createBlankAction('print_message');
  child.params = { text: 'loop' };
  const rep = createBlankAction('repeat');
  rep.params = { count: 3 };
  rep.children = [child];
  const rule = makeRule({ trigger: { type: 'when_clicked', params: {} }, actions: [rep] });
  const text = rulesToWeLuaText([rule]);
  const blocks = splitRuleBlocks(text);
  check('nested braces stay in ONE block', blocks.length === 1);
  const { rules, errors } = parseWeLuaText(text, [rule]);
  check('nested repeat parses', errors.length === 0 && rules.length === 1);
  check('repeat children survive', (rules[0]?.actions[0]?.children || []).length === 1);
}

// 5. comments and blank lines between rules are tolerated
{
  const text = [
    '// my first rule',
    'when_touched {',
    '  move distance="5"',
    '}',
    '',
    '// another rule',
    'when_clicked {',
    '  print_message message="hi"',
    '}',
    '',
  ].join('\n');
  const { rules, errors } = parseWeLuaText(text, []);
  check('comments/blank lines tolerated', errors.length === 0 && rules.length === 2);
}

// 6. garbage is rejected with an error, not applied
{
  const { rules, errors } = parseWeLuaText('not_a_trigger { move }', []);
  check('unknown trigger rejected', rules.length === 0 && errors.length === 1);
  const { rules: r2, errors: e2 } = parseWeLuaText('when_touched { not_an_action distance="5" }', []);
  check('unknown action rejected', r2.length === 0 && e2.length === 1);
}

// 7. empty script = no rules (clears the list, like the old editor's diff)
{
  const existing = [makeRule({})];
  const { rules, errors } = parseWeLuaText('', existing);
  check('empty script parses to zero rules', errors.length === 0 && rules.length === 0);
}

console.log('');
if (failed > 0) {
  console.error(`=== WeLua test: ${failed} FAILURE(S) ===`);
  process.exit(1);
} else {
  console.log('=== WeLua test: all green ===');
}
