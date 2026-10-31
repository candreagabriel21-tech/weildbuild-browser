// ═══════════════════════════════════════════════════════════════════
// WeildBuild — Code editor (v7, in-house) catalog + factories test
// ═══════════════════════════════════════════════════════════════════
// The old suite tested the Blockly decompile→compile round trip. The new
// editor edits WeildCodeRule JSON directly, so the guarantees changed:
//
//   1. CATALOG COVERAGE — every trigger and every action in the language
//      has a palette home. Nothing can be "skipped" by the editor again
//      (the user's "some commands skip" report).
//   2. FACTORIES — makeRule/makeAction produce complete, engine-ready
//      params (defaults for every definition param, children/else columns
//      where the definition has them).
//   3. TEMPLATES — cloneRuleWithNewIds deep-clones with fresh ids.
//   4. OPERANDS — the customizable IF operand helpers.
//
// Usage: npx tsx scripts/test-code-editor.ts

import assert from 'node:assert';

import {
  TRIGGER_DEFINITIONS,
  ACTION_DEFINITIONS,
  WeildCodeAction,
} from '../src/lib/weildcode-types';
import {
  CATEGORIES,
  ACTION_CATEGORY,
  buildActionCatalog,
  buildTriggerCatalog,
  makeRule,
  makeAction,
  cloneRuleWithNewIds,
  operandForSource,
  operandSummary,
} from '../src/lib/wb-block-editor';

function main() {
  // ── 1. Catalog coverage: every ACTION has a category + palette entry ──
  const catalog = buildActionCatalog();
  const catalogTypes = new Set(catalog.map((e) => e.type));
  for (const def of ACTION_DEFINITIONS) {
    assert.ok(catalogTypes.has(def.type), `action "${def.type}" is missing from the editor palette`);
    assert.ok(ACTION_CATEGORY[def.type], `action "${def.type}" has no category`);
    assert.ok(CATEGORIES[ACTION_CATEGORY[def.type]], `action "${def.type}" points at an unknown category`);
  }
  assert.strictEqual(catalog.length, ACTION_DEFINITIONS.length, 'catalog size matches definitions');
  console.log(`✓ catalog: all ${ACTION_DEFINITIONS.length} actions have a palette home`);

  // ── 1b. Every TRIGGER is in the trigger palette (part or game) ──
  const triggers = buildTriggerCatalog();
  const triggerTypes = new Set(triggers.map((t) => t.type));
  for (const def of TRIGGER_DEFINITIONS) {
    assert.ok(triggerTypes.has(def.type), `trigger "${def.type}" is missing from the trigger palette`);
  }
  assert.strictEqual(triggers.length, TRIGGER_DEFINITIONS.length);
  // gameOnly triggers must be flagged as game entries
  for (const def of TRIGGER_DEFINITIONS) {
    const entry = triggers.find((t) => t.type === def.type)!;
    assert.strictEqual(entry.category, def.gameOnly ? 'game' : 'part', `trigger "${def.type}" palette side`);
  }
  console.log(`✓ catalog: all ${TRIGGER_DEFINITIONS.length} triggers are on the palette (part/game sides correct)`);

  // ── 2. makeAction: full default params + child columns ──
  for (const def of ACTION_DEFINITIONS) {
    const action = makeAction(def.type);
    assert.strictEqual(action.type, def.type);
    assert.strictEqual(action.enabled, true, `"${def.type}" starts enabled`);
    for (const p of def.params) {
      assert.ok(p.key in action.params, `"${def.type}" is missing default param "${p.key}"`);
    }
    if (def.hasChildren) {
      assert.ok(Array.isArray(action.children), `"${def.type}" needs a children column`);
    }
    if (def.elseChildLabel) {
      assert.ok(Array.isArray(action.elseChildren), `"${def.type}" needs an else column`);
    }
  }
  console.log('✓ factories: every action builds with complete default params (+ Then/Else columns)');

  // ── 2b. makeRule: trigger defaults + fresh ids ──
  const rule = makeRule('on_timer');
  assert.ok(rule.id.startsWith('rule_'));
  assert.strictEqual(rule.trigger.type, 'on_timer');
  assert.strictEqual(rule.trigger.params.intervalSeconds, 1, 'on_timer default interval');
  assert.strictEqual(rule.trigger.params.repeat, 'every');
  const rule2 = makeRule('when_touched');
  assert.strictEqual(rule2.trigger.params.filter, 'any');
  assert.notStrictEqual(rule.id, rule2.id, 'rules get fresh ids');
  console.log('✓ factories: rules carry their trigger defaults + fresh ids');

  // ── 2c. The v7 additions specifically ──
  const ifAction = makeAction('if_condition');
  assert.ok(Array.isArray(ifAction.children), 'if_condition has a Then column');
  assert.ok(Array.isArray(ifAction.elseChildren), 'if_condition has an Else column');
  assert.strictEqual(ifAction.params.operator, '<');
  assert.strictEqual((ifAction.params.left as any).source, 'player');
  assert.strictEqual((ifAction.params.left as any).stat, 'health');
  const modify = makeAction('modify_property');
  assert.strictEqual(modify.params.property, 'anchored');
  assert.strictEqual(modify.params.boolValue, true);
  const speed = makeAction('set_player_speed');
  assert.strictEqual(speed.params.target, 'this');
  assert.strictEqual(speed.params.speed, 10.8);
  const spawn = makeAction('set_spawn_point');
  assert.strictEqual(spawn.params.at, 'position');
  const respawn = makeAction('respawn_player');
  assert.strictEqual(respawn.params.target, 'this');
  // Every player-targeting action carries the shared selector.
  for (const type of ['kill_player', 'heal_player', 'modify_player_health', 'set_health', 'teleport_player', 'teleport_player_to_part', 'print_message', 'set_player_speed', 'set_spawn_point', 'respawn_player'] as any) {
    const a = makeAction(type);
    assert.strictEqual(a.params.target, 'this', `${type} has the target selector`);
  }
  console.log('✓ factories: if/else, modify property, speed, spawn + all target selectors build correctly');

  // ── 3. cloneRuleWithNewIds: deep clone, fresh ids everywhere ──
  const original = makeRule('when_clicked');
  const inner: WeildCodeAction = makeAction('if_condition');
  inner.children!.push(makeAction('print_message'));
  original.actions.push(inner, makeAction('wait'));
  const clone = cloneRuleWithNewIds(original);
  assert.notStrictEqual(clone.id, original.id, 'rule id is fresh');
  assert.notStrictEqual(clone.actions[0].id, original.actions[0].id, 'action ids are fresh');
  assert.notStrictEqual(clone.actions[0].children![0].id, original.actions[0].children![0].id, 'nested action ids are fresh');
  assert.strictEqual(clone.actions[0].children![0].type, 'print_message', 'the subtree is preserved');
  assert.strictEqual(original.actions.length, 2, 'the original is untouched');
  console.log('✓ templates: custom-rule clones are complete with fresh ids');

  // ── 4. Operand helpers ──
  const fromNumber = operandForSource({ source: 'number', value: '7' }, 'player');
  assert.strictEqual(fromNumber.source, 'player');
  assert.strictEqual(fromNumber.stat, 'health');
  const fromPlayer = operandForSource({ source: 'player', stat: 'speed' }, 'variable');
  assert.strictEqual(fromPlayer.source, 'variable');
  assert.strictEqual(fromPlayer.value, '');
  assert.strictEqual(operandSummary({ source: 'player', stat: 'health' }), 'player health');
  assert.strictEqual(operandSummary({ source: 'number', value: '50' }), '50');
  assert.strictEqual(operandSummary({ source: 'part', value: 'Lava', prop: 'y' }), "Lava's y");
  console.log('✓ operands: source switching + summaries');

  console.log('\n✓ code editor catalog + factories: ALL PASS');
}

main();
