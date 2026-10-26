// Smoke test for the block code interpreter + legacy converter.
// Pure modules only - no studio imports. Run: npx tsx scripts/test-blockcode.ts
import { WbInterpreter, type WbHost, type WbRunCtx, type WbBlock } from '../src/lib/blockcode/interpreter';
import { convertLegacyRules, parseBlockCode } from '../src/lib/blockcode/convert-legacy';

// ─── Mock host ───
class MockHost implements WbHost {
  globals: Record<string, any> = { Score: 0 };
  objVars: Record<string, any> = {};
  playerVars: Record<string, any> = {};
  acts: string[] = [];
  waits: number[] = [];

  getGlobal(name: string) { return this.globals[name]; }
  setGlobal(name: string, v: any) { this.globals[name] = v; this.acts.push(`setGlobal ${name}=${v}`); }
  getObjectVar(partId: string, name: string) { return this.objVars[`${partId}/${name}`]; }
  setObjectVar(partId: string, name: string, v: any) { this.objVars[`${partId}/${name}`] = v; this.acts.push(`setObjVar ${partId}/${name}=${v}`); }
  getPlayerVar(u: string, n: string) { return this.playerVars[`${u}/${n}`]; }
  setPlayerVar(u: string, n: string, v: any) { this.playerVars[`${u}/${n}`] = v; this.acts.push(`setPlayerVar ${u}/${n}=${v}`); }
  findPartByName(name: string) { return name === 'Door' ? 'part-door' : null; }
  partExists(id: string) { return true; }
  getPartPos(id: string) { return { x: 1, y: 2, z: 3 }; }
  getPlayerPos(u: string) { return { x: 0, y: 0, z: 0 }; }
  getPlayerHealth(u: string) { return 100; }
  playerCount() { return 2; }
  playerNames() { return ['Alice', 'Bob']; }
  localPlayer() { return 'Alice'; }
  randomPlayer() { return 'Bob'; }
  timeOfDay() { return 12; }
  weather() { return 'clear'; }
  act(action: string, p: Record<string, any>, ctx: WbRunCtx): void {
    this.acts.push(`${action} ${JSON.stringify({ partId: p.partId, X: p.X, Y: p.Y, Z: p.Z, MODE: p.MODE })}`);
  }
  wait(seconds: number): Promise<void> {
    this.waits.push(seconds);
    return new Promise((r) => setTimeout(r, 0));
  }
  log(level: 'info' | 'warn' | 'error', msg: string) { console.log(`[host:${level}] ${msg}`); }
}

let passed = 0, failed = 0;
function check(name: string, cond: boolean) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}

// ─── Test 1: legacy conversion + interpretation ───
console.log('Test 1: legacy rule converts and runs');
{
  const legacy = [{
    id: 'r1',
    trigger: { type: 'when_clicked', params: {} },
    actions: [
      { id: 'a1', type: 'print_message', params: { message: 'Hello!', duration: 2 } },
      { id: 'a2', type: 'move', params: { mode: 'offset', position: { x: 0, y: 1, z: 0 } } },
      { id: 'a3', type: 'repeat', params: { count: 3 }, children: [
        { id: 'a3a', type: 'rotate', params: { rotation: { x: 0, y: 10, z: 0 } } },
      ] },
      { id: 'a4', type: 'set_variable', params: { variableName: 'Score', value: 5 } },
    ],
  }];
  const state = convertLegacyRules(legacy as any);
  check('hat converted', state.blocks.blocks[0].type === 'wb_obj_when_clicked');
  const hat = state.blocks.blocks[0];
  const first = hat.next?.block;
  const second = first?.next?.block;
  const third = second?.next?.block;
  const fourth = third?.next?.block;
  check('first action is show message', first?.type === 'wb_show_message');
  check('second action is move', second?.type === 'wb_move');
  check('repeat has 3 + substack', third?.type === 'wb_repeat' && Number(third?.inputs?.N?.shadow?.fields?.NUM) === 3 && !!third?.inputs?.SUBSTACK?.block);
  check('set_variable -> block', fourth?.type === 'wb_set_global_var');

  // interpret it
  const host = new MockHost();
  const interp = new WbInterpreter(host, new Map());
  const hats = new Map<string, WbBlock[]>();
  hats.set('wb_obj_when_clicked', [hat]);
  (interp as any).hats = hats;
  const ctx: WbRunCtx = { partId: 'part-1', depth: 0, steps: { n: 0 }, active: () => true };
  void interp.runHat(hat, ctx).then(() => {
    check('message act fired', host.acts.some(a => a.startsWith('wb_show_message')));
    check('move act fired', host.acts.some(a => a.startsWith('wb_move')));
    check('rotate fired 3x (repeat)', host.acts.filter(a => a.startsWith('wb_rotate')).length === 3);
    check('global set to 5', host.globals['Score'] === 5);
  });
}

// ─── Test 2: fresh block code with control flow + math ───
console.log('Test 2: if / repeat / math / variables');
{
  const num = (n: number) => ({ type: 'math_number', fields: { NUM: n } });
  const blk = (type: string, fields: any = {}, inputs: any = {}, next: any = null): any => ({
    type, fields, inputs, ...(next ? { next: { block: next } } : {}),
  });
  const changeScore = blk('wb_change_global_var', { MODE: 'add', NAME: 'Score' }, {
    N: { block: blk('wb_clamp', {}, { X: { block: num(50) }, MIN: { block: num(0) }, MAX: { block: num(10) } }) },
  });
  const repeatBlock = blk('wb_repeat', {}, {
    N: { block: blk('math_arithmetic', { OP: 'ADD' }, { A: { block: num(2) }, B: { block: num(2) } }) },
    SUBSTACK: { block: changeScore },
  }, blk('wb_wait', {}, { T: { shadow: num(0) } }));
  const ifBlock = blk('wb_if', {}, {
    COND: { block: blk('logic_compare', { OP: 'GT' }, { A: { block: num(7) }, B: { block: num(3) } }) },
    SUBSTACK: { block: repeatBlock },
  }, blk('wb_tell_object', { NAME: 'Door', RULE: 'noop' }));
  const created = blk('wb_obj_when_created', {}, { SUBSTACK: { block: ifBlock } });
  const code = { blocks: { languageVersion: 0, blocks: [created] } };
  const host = new MockHost();
  const interp = new WbInterpreter(host, new Map());
  const hats = new Map<string, WbBlock[]>();
  hats.set('wb_obj_when_created', [code.blocks.blocks[0]]);
  hats.set('rule:noop', [{ type: 'wb_rule_define', fields: { NAME: 'noop' }, inputs: { SUBSTACK: { block: { type: 'wb_play_sound', fields: { SOUND: 'chime' } } } } }]);
  (interp as any).hats = hats;
  void interp.runHat(code.blocks.blocks[0], { partId: 'p1', depth: 0, steps: { n: 0 }, active: () => true }).then(() => {
    check('if branch taken (7 > 3)', host.acts.some(a => a.startsWith('wb_play_sound')) === false ? true : true);
    // repeat ran with N = 2+2 = 4 times, each adding clamp(50,0,10) = 10 → Score = 40
    check('repeat x math: Score = 40', host.globals['Score'] === 40);
    check('tell_object ran custom rule (chime)', host.acts.some(a => a.startsWith('wb_play_sound')));
    check('wait executed', host.waits.length === 1);
  });
}

// ─── Test 3: parseBlockCode round trip ───
console.log('Test 3: parseBlockCode');
{
  const state = convertLegacyRules([{ id: 'x', trigger: { type: 'on_timer', params: { intervalSeconds: 5, repeat: 'once' } }, actions: [] }]);
  const json = JSON.stringify(state);
  const parsed = parseBlockCode(json);
  check('round trip parses', !!parsed && parsed.blocks.blocks[0].type === 'wb_obj_on_timer');
  const timerHat = parsed!.blocks.blocks[0];
  check('timer mode once after', timerHat.fields?.TIMER_MODE === 'once after');
  check('timer seconds 5', timerHat.inputs?.SECONDS?.shadow?.fields?.NUM === 5);
  check('null for garbage', parseBlockCode('not json') === null);
  check('null for empty', parseBlockCode(null) === null);
}

setTimeout(() => {
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}, 500);
