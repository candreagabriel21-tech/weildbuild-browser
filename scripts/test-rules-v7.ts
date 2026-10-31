// ═══════════════════════════════════════════════════════════════════
// WeildBuild — v7 rules engine test (the full command audit)
// ═══════════════════════════════════════════════════════════════════
// Covers everything the v7 code editor + engine added, and the four
// "commands skip" bugs that were found in the old engine:
//
//   NEW   if/else with fully customizable operands (numbers, text,
//         variables, player stats, part properties)
//   NEW   modify_property (anchored / canCollide / transparency / ...)
//   NEW   $(variable) interpolation in any text (+ $(username), $(health),
//         $(speed), $(maxHealth))
//   NEW   set_player_speed / set_spawn_point / respawn_player
//   NEW   target selectors: this player / all players / named player
//   NEW   on_player_damaged + on_player_died triggers
//   NEW   "relative to another part" for move / create_part / teleport
//   FIX   a wait nested inside repeat children resumed at the wrong level
//         (actions after it silently skipped)
//   FIX   repeat_every re-ran the WHOLE rule every interval (and ignored
//         maxRepeats on part rules)
//   FIX   game-level on_timer rules were never scheduled (never fired)
//
// Usage: npx tsx scripts/test-rules-v7.ts

import assert from 'node:assert';

// localStorage shim (the store import chain tolerates it).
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

let useStudioStore: typeof import('../src/lib/studio-store').useStudioStore;
let weildCodeEngine: typeof import('../src/lib/weildcode-engine').weildCodeEngine;
let createBlankRule: typeof import('../src/lib/weildcode-types').createBlankRule;

function ruleWith(trigger: any, actions: any[]): any {
  const r = createBlankRule('simple');
  r.trigger = trigger;
  r.actions = actions;
  return r;
}

function blankAction(type: string, params: Record<string, any> = {}, extra: Record<string, any> = {}): any {
  return { id: `a_${Math.random().toString(36).slice(2, 9)}`, type, params, enabled: true, ...extra };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function messages(): string[] {
  return useStudioStore.getState().screenMessages.map((m: any) => m.message);
}

async function main() {
  ({ useStudioStore } = await import('../src/lib/studio-store'));
  ({ weildCodeEngine } = await import('../src/lib/weildcode-engine'));
  ({ createBlankRule } = await import('../src/lib/weildcode-types'));

  // ── Setup: two parts + clean player state ──
  useStudioStore.getState().loadProject({
    objects: [
      { id: 'brick', name: 'Brick', type: 'Block',
        position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
        size: { x: 4, y: 2, z: 2 }, color: '#4ff7f5', material: 'Plastic',
        transparency: 0, reflectance: 0, anchored: true, canCollide: true,
        friction: 0.5, elasticity: 0.2, density: 1,
        children: [], parentId: null, bodyMovers: [], effects: [],
        rules: [] } as any,
      { id: 'anchor', name: 'Anchor', type: 'Block',
        position: { x: 10, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
        size: { x: 4, y: 2, z: 4 }, color: '#ff0000', material: 'Plastic',
        transparency: 0, reflectance: 0, anchored: true, canCollide: true,
        friction: 0.5, elasticity: 0.2, density: 1,
        children: [], parentId: null, bodyMovers: [], effects: [],
        rules: [] } as any,
    ],
  } as any);
  useStudioStore.setState({ gameRules: [], globalVariables: { score: 12 } } as any);
  useStudioStore.getState().setPlayState({
    characterHealth: 100,
    characterMaxHealth: 100,
    characterSpeed: 0,
    spawnPointOverride: null,
    teleportPosition: null,
  } as any);
  weildCodeEngine.setLocalUsername('Alice');
  weildCodeEngine.start();

  const chatRule = (actions: any[]) => {
    const rule = ruleWith({ type: 'on_chat_message', params: {} }, actions);
    useStudioStore.setState({ gameRules: [rule] } as any);
    useStudioStore.getState().clearScreenMessages();
    weildCodeEngine.handleChatMessage('Alice', 'test');
    return rule;
  };
  const clickRule = (actions: any[]) => {
    const rule = ruleWith({ type: 'when_clicked', params: {} }, actions);
    useStudioStore.getState().updateObject('brick', { rules: [rule] } as any);
    useStudioStore.getState().clearScreenMessages();
    weildCodeEngine.handleClick('brick', 'Alice');
    return rule;
  };

  // ═══ 1. if / else with customizable operands ═════════════════════
  useStudioStore.getState().setPlayState({ characterHealth: 70 } as any);
  chatRule([
    blankAction('if_condition', {
      left: { source: 'player', stat: 'health' },
      operator: '<',
      right: { source: 'number', value: '50' },
    }, { children: [blankAction('print_message', { message: 'LOW' })], elseChildren: [blankAction('print_message', { message: 'OK' })] }),
  ]);
  assert.ok(messages().includes('OK'), `if/else picks the ELSE branch above the threshold (got ${messages()})`);

  useStudioStore.getState().setPlayState({ characterHealth: 30 } as any);
  chatRule([
    blankAction('if_condition', {
      left: { source: 'player', stat: 'health' },
      operator: '<',
      right: { source: 'number', value: '50' },
    }, { children: [blankAction('print_message', { message: 'LOW' })], elseChildren: [blankAction('print_message', { message: 'OK' })] }),
  ]);
  assert.ok(messages().includes('LOW'), 'if/else picks the THEN branch below the threshold');
  console.log('✓ if/else: then + else branches on player health');

  // Operand sources: variable, username, part property
  chatRule([
    blankAction('if_condition', {
      left: { source: 'variable', value: 'score' },
      operator: '>',
      right: { source: 'number', value: '10' },
    }, { children: [blankAction('print_message', { message: 'BIG' })] }),
    blankAction('if_condition', {
      left: { source: 'player', stat: 'username' },
      operator: '=',
      right: { source: 'text', value: 'Alice' },
    }, { children: [blankAction('print_message', { message: 'ME' })] }),
    blankAction('if_condition', {
      left: { source: 'part', value: 'Anchor', prop: 'x' },
      operator: '=',
      right: { source: 'number', value: '10' },
    }, { children: [blankAction('print_message', { message: 'ANCHOR_X' })] }),
  ]);
  const got = messages();
  assert.ok(got.includes('BIG'), `variable operand (got ${got})`);
  assert.ok(got.includes('ME'), `username operand (got ${got})`);
  assert.ok(got.includes('ANCHOR_X'), `part property operand (got ${got})`);
  console.log('✓ if/else operands: variables, player username, part properties');

  // ═══ 2. modify_property ═══════════════════════════════════════════
  clickRule([
    blankAction('modify_property', { property: 'anchored', boolValue: false }),
    blankAction('modify_property', { target: 'named', targetName: 'Anchor', property: 'canCollide', boolValue: false }),
    blankAction('modify_property', { property: 'transparency', numberValue: 0.5 }),
    blankAction('modify_property', { property: 'name', stringValue: 'Renamed' }),
  ]);
  const brick = useStudioStore.getState().objects.get('brick') as any;
  const anchor = useStudioStore.getState().objects.get('anchor') as any;
  assert.strictEqual(brick.anchored, false, 'anchored toggled off');
  assert.strictEqual(anchor.canCollide, false, 'named part canCollide off');
  assert.strictEqual(brick.transparency, 0.5, 'transparency set');
  assert.strictEqual(brick.name, 'Renamed', 'name set');
  // restore for later sections
  useStudioStore.getState().updateObject('brick', { anchored: true, transparency: 0, name: 'Brick' } as any);
  useStudioStore.getState().updateObject('anchor', { canCollide: true } as any);
  console.log('✓ modify_property: anchored / canCollide / transparency / name (self + named)');

  // ═══ 3. $(variable) interpolation in ANY text ════════════════════
  useStudioStore.getState().setPlayState({ characterHealth: 70 } as any);
  useStudioStore.getState().setGlobalVariable('variable1', 1);
  chatRule([
    blankAction('print_message', { message: 'Variable 1 = $(variable1), score is $(score), hp $(health), name $(username), max $(maxHealth), unknown $(nope)' }),
  ]);
  const interp = messages()[0] ?? '';
  assert.ok(interp.includes('Variable 1 = 1'), `$(variable) resolves in text (got "${interp}")`);
  assert.ok(interp.includes('score is 12'), '$(score) global variable');
  assert.ok(interp.includes('hp 70'), '$(health) built-in');
  assert.ok(interp.includes('name Alice'), '$(username) built-in');
  assert.ok(interp.includes('max 100'), '$(maxHealth) built-in');
  assert.ok(interp.includes('unknown $(nope)'), 'unknown names stay untouched');
  console.log('✓ $(name) interpolation: variables + built-ins + unknown-safe');

  // ═══ 4. Player speed / spawn point / respawn (solo) ═══════════════
  useStudioStore.getState().setPlayState({ characterSpeed: 0 } as any);
  chatRule([blankAction('set_player_speed', { target: 'this', speed: 15 })]);
  assert.strictEqual(useStudioStore.getState().playState.characterSpeed, 15, 'speed set');
  chatRule([blankAction('set_player_speed', { target: 'this', speed: 5, relative: true })]);
  assert.strictEqual(useStudioStore.getState().playState.characterSpeed, 20, 'relative speed adds');

  useStudioStore.getState().setPlayState({ spawnPointOverride: null } as any);
  chatRule([blankAction('set_spawn_point', { target: 'this', at: 'position', position: { x: 3, y: 4, z: 5 } })]);
  assert.deepStrictEqual(useStudioStore.getState().playState.spawnPointOverride, { x: 3, y: 4, z: 5 }, 'spawn point set');
  // spawn next to a part's top face: anchor is at y=0 with size y=2 → 0 + 1 + 1 = 2
  chatRule([blankAction('set_spawn_point', { target: 'this', at: 'part', partName: 'Anchor', face: 'top', offset: { x: 0, y: 0, z: 0 } })]);
  assert.deepStrictEqual(useStudioStore.getState().playState.spawnPointOverride, { x: 10, y: 2, z: 0 }, 'spawn on a part face');

  const beforeRespawn = useStudioStore.getState().playState.pendingRespawn;
  chatRule([blankAction('respawn_player', { target: 'this' })]);
  assert.strictEqual(useStudioStore.getState().playState.pendingRespawn, beforeRespawn + 1, 'respawn_player bumps the counter');
  console.log('✓ set_player_speed + set_spawn_point (position + part face) + respawn_player');

  // ═══ 5. Target selectors (solo: username must match the local player) ═══
  useStudioStore.getState().setPlayState({ characterHealth: 100 } as any);
  chatRule([blankAction('kill_player', { target: 'username', playerName: 'Bob' })]);
  assert.strictEqual(useStudioStore.getState().playState.characterHealth, 100, 'a rule for Bob does not kill Alice');
  chatRule([blankAction('modify_player_health', { target: 'username', playerName: 'Alice', health: -25, relative: true })]);
  assert.strictEqual(useStudioStore.getState().playState.characterHealth, 75, 'a rule for Alice hits Alice');
  chatRule([blankAction('heal_player', { target: 'all' })]);
  assert.strictEqual(useStudioStore.getState().playState.characterHealth, 100, "'all players' heals the local player too");
  console.log('✓ target selectors: this player / all players / named player');

  // ═══ 6. on_player_damaged + on_player_died triggers ═══════════════
  useStudioStore.getState().setPlayState({ characterHealth: 100 } as any);
  useStudioStore.setState({
    gameRules: [
      ruleWith({ type: 'on_player_damaged', params: {} }, [blankAction('print_message', { message: 'OUCH' })]),
      ruleWith({ type: 'on_player_died', params: {} }, [blankAction('print_message', { message: 'DIED' })]),
    ],
  } as any);
  useStudioStore.getState().clearScreenMessages();
  chatRule([]); // reset the chat rule away
  useStudioStore.setState({ gameRules: [
    ruleWith({ type: 'on_player_damaged', params: {} }, [blankAction('print_message', { message: 'OUCH' })]),
    ruleWith({ type: 'on_player_died', params: {} }, [blankAction('print_message', { message: 'DIED' })]),
  ] } as any);
  useStudioStore.getState().clearScreenMessages();
  useStudioStore.getState().setPlayState({ characterHealth: 100 } as any);
  // damage via a part rule (the classic lava brick)
  useStudioStore.getState().updateObject('brick', {
    rules: [ruleWith({ type: 'when_touched', params: { filter: 'player' } }, [
      blankAction('modify_player_health', { health: -60, relative: true }),
    ])],
  } as any);
  weildCodeEngine.handleTouch('brick', 'player', 'Alice');
  await sleep(30); // the damage event fires synchronously, but let the rAF settle
  assert.ok(messages().includes('OUCH'), `on_player_damaged fired (got ${messages()})`);
  assert.strictEqual(useStudioStore.getState().playState.characterHealth, 40, 'damage applied');
  assert.ok(!messages().includes('DIED'), 'no death yet');
  await sleep(150); // clear the 100 ms when_touched debounce before the second hit
  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.handleTouch('brick', 'player', 'Alice');
  await sleep(30);
  assert.ok(messages().includes('OUCH'), 'the second hit also damaged');
  assert.ok(messages().includes('DIED'), 'on_player_died fired when health hit 0');
  assert.strictEqual(useStudioStore.getState().playState.characterHealth, 0, 'the kill landed');
  // username filter: Bob's damage does not run Alice's filtered rule
  useStudioStore.setState({ gameRules: [
    ruleWith({ type: 'on_player_damaged', params: { username: 'Bob' } }, [blankAction('print_message', { message: 'BOB_OUCH' })]),
  ] } as any);
  useStudioStore.getState().clearScreenMessages();
  useStudioStore.getState().setPlayState({ characterHealth: 50 } as any);
  weildCodeEngine.handleTouch('brick', 'player', 'Alice');
  await sleep(30);
  assert.ok(!messages().includes('BOB_OUCH'), 'the username filter rejects other players');
  useStudioStore.getState().updateObject('brick', { rules: [] } as any);
  console.log('✓ on_player_damaged + on_player_died (+ username filter)');

  // ═══ 7. "Relative to another part" positioning ═══════════════════
  useStudioStore.getState().updateObject('brick', { position: { x: 0, y: 0, z: 0 } } as any);
  clickRule([blankAction('move', { mode: 'offset', position: { x: 2, y: 0, z: 0 }, relativeTo: 'named', relativeToName: 'Anchor' })]);
  assert.strictEqual((useStudioStore.getState().objects.get('brick') as any).position.x, 12, 'move relative to the Anchor part (10 + 2)');

  useStudioStore.getState().updateObject('brick', { position: { x: 0, y: 0, z: 0 } } as any);
  clickRule([blankAction('create_part', { partType: 'Block', partName: 'Spawned', position: { x: 5, y: 5, z: 5 }, relativeTo: 'world', color: '#ffffff' })]);
  const spawned = Array.from(useStudioStore.getState().objects.values()).find((o: any) => o.name === 'Spawned') as any;
  assert.ok(spawned, 'create_part made a part');
  assert.deepStrictEqual(
    { x: spawned.position.x, y: spawned.position.y, z: spawned.position.z },
    { x: 5, y: 5, z: 5 },
    'create_part relativeTo world uses absolute coordinates',
  );

  useStudioStore.getState().setPlayState({ characterPosition: { x: 0, y: 0, z: 0 }, teleportPosition: null } as any);
  clickRule([blankAction('teleport_player', { position: { x: 0, y: 1, z: 0 }, relativeTo: 'named', relativeToName: 'Anchor' })]);
  const tp = useStudioStore.getState().playState.teleportPosition as any;
  assert.deepStrictEqual({ x: tp.x, y: tp.y, z: tp.z }, { x: 10, y: 1, z: 0 }, 'teleport relative to a part');
  useStudioStore.getState().setPlayState({ teleportPosition: null } as any);
  console.log('✓ relative-to-part: move + create_part (world) + teleport');

  // ═══ 8. FIX: a wait nested inside repeat children resumes correctly ═══
  useStudioStore.getState().updateObject('brick', {
    rules: [ruleWith({ type: 'when_clicked', params: {} }, [
      blankAction('repeat', { count: 1, delayBetween: 0 }, {
        children: [
          blankAction('wait', { seconds: 0.05 }),
          blankAction('print_message', { message: 'AFTER_WAIT' }),
        ],
      }),
      blankAction('print_message', { message: 'AFTER_REPEAT' }),
    ])],
  } as any);
  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.handleClick('brick', 'Alice');
  await sleep(350);
  const w = messages();
  assert.strictEqual(w.filter((m) => m === 'AFTER_WAIT').length, 1, `the action after the nested wait ran (got ${w})`);
  assert.strictEqual(w.filter((m) => m === 'AFTER_REPEAT').length, 1, `the top-level action after the repeat ran exactly once (got ${w})`);
  console.log('✓ FIX: waits nested in repeat children no longer skip actions');

  // ═══ 9. FIX: repeat_every re-runs its CHILDREN only, and maxRepeats ═══
  useStudioStore.getState().updateObject('brick', {
    rules: [ruleWith({ type: 'when_clicked', params: {} }, [
      blankAction('print_message', { message: 'START' }),
      blankAction('repeat_every', { intervalSeconds: 0.15, maxRepeats: 2 }, {
        children: [blankAction('print_message', { message: 'TICK' })],
      }),
    ])],
  } as any);
  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.handleClick('brick', 'Alice');
  await sleep(800); // 2 timer fires at 0.15s + 0.30s, then it must STOP
  const t = messages();
  assert.strictEqual(t.filter((m) => m === 'START').length, 1, `the rule's other actions do not re-run (got ${t})`);
  const ticks = t.filter((m) => m === 'TICK').length;
  assert.ok(ticks >= 1 && ticks <= 3, `repeat_every ran its children (got ${ticks} ticks)`);
  await sleep(300); // maxRepeats reached: nothing more may fire
  const ticksAfter = messages().filter((m) => m === 'TICK').length;
  assert.strictEqual(ticksAfter, ticks, 'repeat_every STOPPED at maxRepeats');
  console.log(`✓ FIX: repeat_every re-runs only its children + honors maxRepeats (${ticks} ticks)`);

  // ═══ 10. FIX: game-level on_timer rules actually fire now ═════════
  weildCodeEngine.stop();
  useStudioStore.getState().updateObject('brick', { rules: [] } as any);
  useStudioStore.setState({
    gameRules: [ruleWith({ type: 'on_timer', params: { intervalSeconds: 0.1, repeat: 'every' } }, [
      blankAction('print_message', { message: 'GAME_TICK' }),
    ])],
  } as any);
  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.start(); // v7: start() schedules GAME on_timer rules
  await sleep(450);
  const gameTicks = messages().filter((m) => m === 'GAME_TICK').length;
  assert.ok(gameTicks >= 1, `game-level on_timer fired (got ${gameTicks} ticks)`);
  console.log(`✓ FIX: game-level on_timer rules fire (${gameTicks} ticks)`);

  // ═══ 11. Server mode: target routing + the new effects ═══════════
  weildCodeEngine.stop();
  useStudioStore.setState({ gameRules: [], netcode: { mode: 'server' } } as any);
  useStudioStore.setState({
    gameRules: [
      ruleWith({ type: 'on_chat_message', params: {} }, [
        blankAction('kill_player', { target: 'all' }),
        blankAction('set_player_speed', { target: 'username', playerName: 'Bob', speed: 25 }),
        blankAction('print_message', { target: 'this', message: 'SECRET', position: 'bottom', textColor: '#ffffff', fontStyle: 'normal', fontSize: 24, backgroundColor: '#000000', duration: 2 }),
        blankAction('modify_player_health', { health: -10, relative: true }),
      ]),
    ],
  } as any);
  weildCodeEngine.start();
  useStudioStore.getState().clearScreenMessages();
  weildCodeEngine.handleChatMessage('Alice', 'boom');
  const effects = weildCodeEngine.drainPlayerEffects();
  const kill = effects.find((e: any) => e.kind === 'kill');
  const speedE = effects.find((e: any) => e.kind === 'set_speed');
  const msgE = effects.find((e: any) => e.kind === 'message');
  const dmg = effects.find((e: any) => e.kind === 'damage');
  assert.ok(kill, 'kill effect queued');
  assert.strictEqual(kill?.target, 'all', "kill targets 'all players'");
  assert.strictEqual(kill?.username, undefined, "'all' never narrows to the actor");
  assert.ok(speedE, 'set_speed effect queued');
  assert.strictEqual(speedE?.target, 'username', 'set_speed targets a named player');
  assert.strictEqual(speedE?.targetName, 'Bob', 'the named player is Bob');
  assert.ok(msgE, 'a targeted print_message becomes a message effect');
  assert.strictEqual(msgE?.message?.message, 'SECRET', 'the message payload survives');
  assert.ok(dmg, 'damage effect queued');
  assert.strictEqual(dmg?.username, 'Alice', "the classic 'this player' routing still hits the actor");
  assert.ok(!messages().includes('SECRET'), 'targeted messages are NOT broadcast in server mode');
  weildCodeEngine.stop();
  useStudioStore.setState({ netcode: { mode: 'local' } } as any);
  console.log('✓ server mode: target routing + set_speed/message effects queue correctly');

  // ═══ 12. Player stats as values: $(speed) + speed operand ════════
  weildCodeEngine.start();
  useStudioStore.setState({ gameRules: [] } as any);
  useStudioStore.getState().setPlayState({ characterSpeed: 0, characterHealth: 80 } as any);
  chatRule([
    blankAction('if_condition', {
      left: { source: 'player', stat: 'speed' },
      operator: '=',
      right: { source: 'number', value: '10.8' },
    }, { children: [blankAction('print_message', { message: 'DEFAULT_SPEED' })] }),
    blankAction('print_message', { message: 'speed=$(speed) hp=$(health)' }),
  ]);
  const spd = messages();
  assert.ok(spd.includes('DEFAULT_SPEED'), 'the speed operand reads the 10.8 default');
  assert.ok(spd.some((m) => m.includes('speed=10.8')), `$(speed) reads the default (got ${spd})`);
  assert.ok(spd.some((m) => m.includes('hp=80')), `$(health) reads live health (got ${spd})`);
  weildCodeEngine.stop();
  console.log('✓ player stats as values: speed operand + $(speed)/$(health)');

  console.log('\n✓ v7 rules engine: ALL PASS');
  process.exit(0);
}

main().catch((e) => {
  console.error('✗ v7 rules engine test FAILED:', e);
  process.exit(1);
});
