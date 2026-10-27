// Engine test for v1.5 features: game-level triggers (player join/leave,
// chat) and the new part actions (negate/de-negate/separate/body movers).
// Runs the REAL engine + store in plain Node.
// Usage: npx tsx scripts/test-game-rules.ts

import assert from "node:assert";

// localStorage shim (screen messages / templates don't need it, but the
// store import chain tolerates it; keep the pointer API functional).
(globalThis as any).localStorage = {
  _m: new Map<string, string>(),
  getItem(k: string) { return this._m.has(k) ? this._m.get(k)! : null; },
  setItem(k: string, v: string) { this._m.set(k, String(v)); },
  removeItem(k: string) { this._m.delete(k); },
  clear() { this._m.clear(); },
};

// The engine drives itself with requestAnimationFrame - polyfill FIRST.
(globalThis as any).requestAnimationFrame = (cb: any) => setTimeout(() => cb(Date.now()), 16) as any;
(globalThis as any).cancelAnimationFrame = (id: any) => clearTimeout(id);

let useStudioStore: typeof import("../src/lib/studio-store").useStudioStore;
let weildCodeEngine: typeof import("../src/lib/weildcode-engine").weildCodeEngine;
let createBlankRule: typeof import("../src/lib/weildcode-types").createBlankRule;

function ruleWith(trigger: any, actions: any[]): any {
  const r = createBlankRule("simple");
  r.trigger = trigger;
  r.actions = actions;
  return r;
}

function blankAction(type: string, params: Record<string, any> = {}): any {
  return { id: `a_${Math.random().toString(36).slice(2, 8)}`, type, params, enabled: true };
}

async function main() {
  ({ useStudioStore } = await import("../src/lib/studio-store"));
  ({ weildCodeEngine } = await import("../src/lib/weildcode-engine"));
  ({ createBlankRule } = await import("../src/lib/weildcode-types"));

  // ── Setup: one part + game rules ──
  useStudioStore.getState().loadProject({
    objects: [
      { id: 'brick', name: 'Brick', type: 'Block',
        position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
        size: { x: 4, y: 2, z: 2 }, color: '#4ff7f5', material: 'Plastic',
        transparency: 0, reflectance: 0, anchored: true, canCollide: true,
        friction: 0.5, elasticity: 0.2, density: 1,
        children: [], parentId: null, bodyMovers: [], effects: [],
        rules: [] } as any,
    ],
  });

  const joinAll = ruleWith({ type: 'on_player_join', params: {} }, [
    blankAction('print_message', { message: 'WELCOME' }),
  ]);
  const joinAliceOnly = ruleWith({ type: 'on_player_join', params: { username: 'Alice' } }, [
    blankAction('print_message', { message: 'ALICE IS HERE' }),
  ]);
  const chatHello = ruleWith({ type: 'on_chat_message', params: { contains: 'hello' } }, [
    blankAction('print_message', { message: 'SOMEONE SAID HI' }),
  ]);
  const leaveRule = ruleWith({ type: 'on_player_leave', params: {} }, [
    blankAction('print_message', { message: 'BYE' }),
  ]);

  useStudioStore.setState({ gameRules: [joinAll, joinAliceOnly, chatHello, leaveRule] });

  weildCodeEngine.start();

  // Clear when_created noise (screenMessages from other triggers if any).
  useStudioStore.getState().clearScreenMessages();

  // ── 1. Player join: unfiltered rule fires, filtered rule only for Alice ──
  weildCodeEngine.handlePlayerJoined('Bob');
  let msgs = useStudioStore.getState().screenMessages.map((m: any) => m.message);
  assert.ok(msgs.includes('WELCOME'), `unfiltered join rule fired (got ${msgs})`);
  assert.ok(!msgs.includes('ALICE IS HERE'), `username filter blocked Bob (got ${msgs})`);

  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.handlePlayerJoined('Alice');
  msgs = useStudioStore.getState().screenMessages.map((m: any) => m.message);
  assert.ok(msgs.includes('WELCOME') && msgs.includes('ALICE IS HERE'), `both rules fired for Alice (got ${msgs})`);
  console.log('✓ on_player_join: unfiltered + username filter');

  // ── 2. Chat: contains filter ──
  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.handleChatMessage('Bob', 'well hello there');
  msgs = useStudioStore.getState().screenMessages.map((m: any) => m.message);
  assert.ok(msgs.includes('SOMEONE SAID HI'), `contains filter matched (got ${msgs})`);

  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.handleChatMessage('Bob', 'goodbye');
  msgs = useStudioStore.getState().screenMessages.map((m: any) => m.message);
  assert.ok(!msgs.includes('SOMEONE SAID HI'), `contains filter rejected non-match (got ${msgs})`);
  console.log('✓ on_chat_message: contains filter (match + reject)');

  // ── 3. Player leave ──
  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.handlePlayerLeft('Alice');
  msgs = useStudioStore.getState().screenMessages.map((m: any) => m.message);
  assert.ok(msgs.includes('BYE'), `leave rule fired (got ${msgs})`);
  console.log('✓ on_player_leave');

  // ── 4. New part actions: negate / de-negate / separate / body movers ──
  const part = () => useStudioStore.getState().objects.get('brick') as any;

  weildCodeEngine.fireTrigger('brick', 'when_clicked'); // no rules on the part yet - no-op
  useStudioStore.getState().updateObject('brick', {
    rules: [
      ruleWith({ type: 'when_clicked', params: {} }, [
        blankAction('negate_part', {}),
        blankAction('add_body_mover', { moverType: 'BodyForce', x: 0, y: 12, z: 0, enabled: true }),
      ]),
    ] } as any);

  weildCodeEngine.handleClick('brick');
  assert.ok(part().negated === true, 'negate_part ran');
  assert.equal(part().canCollide, false, 'negated part stopped colliding');
  assert.equal(part().bodyMovers.length, 1, 'add_body_mover attached a mover');
  assert.equal(part().bodyMovers[0].type, 'BodyForce', 'mover type is BodyForce');
  assert.deepEqual(part().bodyMovers[0].force, { x: 0, y: 12, z: 0 }, 'mover force vector');
  console.log('✓ negate_part + add_body_mover');

  // De-negate + remove movers on a second click
  useStudioStore.getState().updateObject('brick', {
    rules: [
      ruleWith({ type: 'when_clicked', params: {} }, [
        blankAction('de_negate_part', {}),
        blankAction('remove_body_mover', {}),
      ]),
    ] } as any);
  weildCodeEngine.handleClick('brick');
  assert.ok(part().negated === false, 'de_negate_part restored the part');
  assert.equal(part().canCollide, true, 'collisions restored');
  assert.equal(part().bodyMovers.length, 0, 'remove_body_mover cleared movers');
  console.log('✓ de_negate_part + remove_body_mover');

  // Separate: 2 parts from 1, sizes halved along X (longest)
  useStudioStore.getState().updateObject('brick', {
    rules: [ruleWith({ type: 'when_clicked', params: {} }, [blankAction('separate_part', {})])] } as any);
  weildCodeEngine.handleClick('brick');
  const objects = useStudioStore.getState().objects;
  const bricks = Array.from(objects.values()).filter((o: any) => o.name.startsWith('Brick'));
  assert.equal(bricks.length, 2, `separate_part made 2 parts (got ${bricks.length})`);
  assert.ok(bricks.every((b: any) => Math.abs(b.size.x - 2) < 0.001), 'halved along X');
  assert.equal((bricks[0] as any).type, 'Block', 'shape preserved');
  console.log('✓ separate_part');

  // ── 5. set_health (part + game paths) ──
  useStudioStore.getState().updateObject('brick', {
    rules: [ruleWith({ type: 'when_clicked', params: {} }, [blankAction('set_health', { health: 42 })])] } as any);
  weildCodeEngine.handleClick('brick');
  assert.equal(useStudioStore.getState().playState.characterHealth, 42, 'set_health ran');
  console.log('✓ set_health');

  // ── 6. Game-rule wait: fires after the delay (engine rAF polyfill not
  //    present here - the engine self-drives via rAF; Node lacks it, so
  //    this test verifies the pendingWait registration only). ──
  useStudioStore.getState().clearScreenMessages();
  useStudioStore.setState({
    gameRules: [ruleWith({ type: 'on_player_join', params: {} }, [
      blankAction('wait', { seconds: 0.05 }),
      blankAction('print_message', { message: 'DELAYED' }),
    ])],
  });
  weildCodeEngine.handlePlayerJoined('Bob');
  msgs = useStudioStore.getState().screenMessages.map((m: any) => m.message);
  assert.ok(!msgs.includes('DELAYED'), 'wait delays the rest of the stack');
  await new Promise((r) => setTimeout(r, 400));
  msgs = useStudioStore.getState().screenMessages.map((m: any) => m.message);
  assert.ok(msgs.includes('DELAYED'), `wait resumed and printed (got ${msgs})`);
  console.log('✓ game-rule wait + resume');

  // ── 9. v1.6 set_variable VALUE resolution (block editor) ──
  // A value can be a number, a VARIABLE NAME reference, or a block-built
  // math expression. Plain text stays text.
  weildCodeEngine.stop();
  useStudioStore.setState({ gameRules: [], globalVariables: { score: 41, name: 'Bob' } });
  useStudioStore.getState().clearScreenMessages();

  const setVar = (name: string, value: any, scope = 'global') =>
    ruleWith({ type: 'on_player_join', params: {} }, [
      blankAction('set_variable', { variableName: name, value, scope }),
    ]);
  useStudioStore.setState({ gameRules: [setVar('points', 7), setVar('copy', 'score'), setVar('calc', 'score + 1'), setVar('label', 'hello')] });

  weildCodeEngine.start();
  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.handlePlayerJoined('Bob');
  let g = { ...useStudioStore.getState().globalVariables };
  assert.ok(g.points === 7, `number value (got ${JSON.stringify(g.points)})`);
  assert.ok(g.copy === 41, `variable-name reference copies the value (got ${JSON.stringify(g.copy)})`);
  assert.ok(g.calc === 42, `math expression evaluates (got ${JSON.stringify(g.calc)})`);
  assert.ok(g.label === 'hello', `plain text stays text (got ${JSON.stringify(g.label)})`);
  console.log('✓ set_variable values: number, variable reference, math expression, text');

  // change_variable with a variable NAME in the expression (block-built shape)
  useStudioStore.setState({ gameRules: [ruleWith({ type: 'on_player_join', params: {} }, [
    blankAction('change_variable', { variableName: 'total', expression: 'score + 1', mode: 'set', scope: 'global' }),
  ])] });
  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.handlePlayerJoined('Bob');
  g = { ...useStudioStore.getState().globalVariables };
  assert.ok(g.total === 42, `change_variable resolves names in expressions (got ${JSON.stringify(g.total)})`);
  console.log('✓ change_variable resolves variable names in expressions');

  weildCodeEngine.stop();

  // ── 10. v1.7 value-block params on ANY action (tagged objects) ──
  // Compiled block values: {__wb_var} references, {__wb_expr} expressions.
  // Object variables on the acting part win over globals of the same name.
  useStudioStore.setState({ globalVariables: { score: 10, speed: 3 } as any });
  useStudioStore.getState().updateObject('brick', {
    objectVariables: { speed: 5 },
    rules: [ruleWith({ type: 'when_clicked', params: {} }, [
      // move by x = {__wb_var: speed} (object var 5 wins over global 3)
      blankAction('move', { mode: 'offset', position: { x: { __wb_var: 'speed' }, y: 0, z: 0 } }),
      // message = {__wb_var: score} + duration = {__wb_expr: "1 + 2"}
      blankAction('print_message', { message: { __wb_var: 'score' }, position: 'bottom', textColor: '#ffffff', fontStyle: 'normal', fontSize: 24, backgroundColor: '#000000', duration: { __wb_expr: '1 + 2' } }),
      // unknown variable reads as 0 (never throws)
      blankAction('change_transparency', { transparency: { __wb_var: 'missing' } }),
    ])] } as any);
  const before = { ...((useStudioStore.getState().objects.get('brick') as any).position) };
  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.start();
  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.handleClick('brick');
  const after = { ...((useStudioStore.getState().objects.get('brick') as any).position) };
  assert.ok(after.x - before.x === 5, `vector axis resolves the OBJECT variable first (got ${after.x - before.x})`);
  msgs = useStudioStore.getState().screenMessages.map((m: any) => m.message);
  assert.ok(msgs.includes('10'), `text param resolves a variable reference (got ${msgs})`);
  const printed = useStudioStore.getState().screenMessages[0];
  assert.ok(printed && printed.duration === 3, `number param evaluates an expression (got ${printed && printed.duration})`);
  assert.equal((useStudioStore.getState().objects.get('brick') as any).transparency, 0, 'unknown variable degrades to 0, clamped');
  console.log('✓ value-block params: variable refs + expressions on any action');

  // set_variable with a TAGGED value (compiled from blocks)
  useStudioStore.setState({ gameRules: [ruleWith({ type: 'on_player_join', params: {} }, [
    blankAction('set_variable', { variableName: 'sum', value: { __wb_expr: 'score + 2' }, scope: 'global' }),
    blankAction('set_variable', { variableName: 'mirror', value: { __wb_var: 'score' }, scope: 'global' }),
  ])] });
  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.handlePlayerJoined('Bob');
  g = { ...useStudioStore.getState().globalVariables };
  assert.ok(g.sum === 12 && g.mirror === 10, `tagged set_variable values (got ${JSON.stringify(g)})`);
  console.log('✓ set_variable: tagged {__wb_expr} + {__wb_var} values');

  // ── 11. v1.7 performance guards ──
  // a) repeat is capped (1..1000): a 1e9 count completes instantly.
  useStudioStore.setState({ gameRules: [] });
  useStudioStore.getState().updateObject('brick', {
    rules: [ruleWith({ type: 'when_clicked', params: {} }, [
      blankAction('repeat', { count: 1e9, children: [] }),
      blankAction('print_message', { message: 'DONE', position: 'bottom', textColor: '#ffffff', fontStyle: 'normal', fontSize: 24, backgroundColor: '#000000', duration: 1 }),
    ])] } as any);
  const t0 = Date.now();
  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.handleClick('brick');
  const elapsed = Date.now() - t0;
  msgs = useStudioStore.getState().screenMessages.map((m: any) => m.message);
  assert.ok(msgs.includes('DONE'), `capped repeat still completes the stack (got ${msgs})`);
  assert.ok(elapsed < 500, `repeat 1e9 capped: finished in ${elapsed}ms`);
  console.log('✓ perf: repeat count is capped');

  // b) when_touched debounce: 100 rapid touches fire the rule ~once.
  let touchCount = 0;
  useStudioStore.getState().updateObject('brick', {
    rules: [ruleWith({ type: 'when_touched', params: { filter: 'any' } }, [
      blankAction('change_variable', { variableName: 'touchCount', expression: 'variable + 1', mode: 'add', scope: 'global' }),
    ])] } as any);
  useStudioStore.setState({ globalVariables: { touchCount: 0 } as any });
  useStudioStore.getState().clearScreenMessages();
  for (let i = 0; i < 100; i++) weildCodeEngine.handleTouch('brick', 'player');
  touchCount = useStudioStore.getState().globalVariables.touchCount as number;
  assert.ok(touchCount >= 1 && touchCount <= 5, `100 same-moment touches fired ${touchCount} time(s), not 100`);
  console.log('✓ perf: when_touched debounced');

  // c) repeat_every does not re-fire children when already running.
  useStudioStore.setState({ globalVariables: { boots: 0 } as any });
  const repEvery = blankAction('repeat_every', { intervalSeconds: 5, maxRepeats: 0 });
  repEvery.children = [
    blankAction('change_variable', { variableName: 'boots', expression: 'variable + 1', mode: 'add', scope: 'global' }),
  ];
  useStudioStore.getState().updateObject('brick', {
    rules: [ruleWith({ type: 'when_clicked', params: {} }, [repEvery])] } as any);
  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.handleClick('brick'); // first fire: children run once
  weildCodeEngine.handleClick('brick'); // re-trigger while running: NO re-fire
  weildCodeEngine.handleClick('brick');
  const boots = useStudioStore.getState().globalVariables.boots as number;
  assert.equal(boots, 1, `running repeat_every is refreshed, not re-fired (got ${boots})`);
  console.log('✓ perf: repeat_every re-trigger refreshes the timer only');

  // d) tiny timer intervals are clamped to 0.1s (the value is stored >= 0.1).
  const timerRule = ruleWith({ type: 'on_timer', params: { intervalSeconds: 0.001, repeat: 'every' } }, [
    blankAction('change_variable', { variableName: 'ticks', expression: 'variable + 1', mode: 'add', scope: 'global' }),
  ]);
  useStudioStore.setState({ globalVariables: { ticks: 0 } as any });
  useStudioStore.getState().updateObject('brick', { rules: [timerRule] } as any);
  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.fireTrigger('brick', 'on_timer'); // boots the timer via setupTimer
  await new Promise((r) => setTimeout(r, 300));
  const ticks = useStudioStore.getState().globalVariables.ticks as number;
  assert.ok(ticks <= 6, `0.001s timer clamped to ~0.1s (${ticks} fires in 300ms)`);
  console.log('✓ perf: on_timer interval clamped');

  // e) body movers are capped per part (16).
  useStudioStore.getState().updateObject('brick', {
    rules: [ruleWith({ type: 'when_clicked', params: {} }, [
      blankAction('add_body_mover', { moverType: 'BodyForce', x: 1, y: 1, z: 1, enabled: true }),
    ])] } as any);
  for (let i = 0; i < 30; i++) weildCodeEngine.handleClick('brick');
  const moverCount = ((useStudioStore.getState().objects.get('brick') as any).bodyMovers || []).length;
  assert.equal(moverCount, 16, `body movers capped at 16 (got ${moverCount})`);
  console.log('✓ perf: body movers capped per part');

  // f) screen messages are capped (8 concurrent).
  useStudioStore.getState().updateObject('brick', {
    rules: [ruleWith({ type: 'when_clicked', params: {} }, [
      blankAction('print_message', { message: 'SPAM', position: 'bottom', textColor: '#ffffff', fontStyle: 'normal', fontSize: 24, backgroundColor: '#000000', duration: 10 }),
    ])] } as any);
  useStudioStore.getState().clearScreenMessages();
  for (let i = 0; i < 25; i++) weildCodeEngine.handleClick('brick');
  const onScreen = useStudioStore.getState().screenMessages.length;
  assert.equal(onScreen, 8, `screen messages capped at 8 (got ${onScreen})`);
  console.log('✓ perf: screen messages capped');

  weildCodeEngine.stop();
  console.log('\n✓ game rules + new part actions: ALL PASS');
}

main().catch((e) => {
  console.error('✗ game rules test failed:', e);
  process.exit(1);
});
