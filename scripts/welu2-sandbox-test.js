// node scripts/welu2-sandbox-test.js - the real host, gate and sandbox, in real worker threads
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), Module = require('module');
const { Worker } = require('worker_threads');
const root = path.join(__dirname, '..');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'welu2b-'));
const tsc = fs.existsSync(path.join(root, 'node_modules/.bin/tsc')) ? path.join(root, 'node_modules/.bin/tsc') : 'tsc';
const src = ['welu/welu-runtime', 'welu/sandbox/node-worker', 'welu/welu-types'].map((f) => `"${root}/src/lib/${f}.ts"`).join(' ');
// type errors from missing packages are expected here; the output is still emitted
try { cp.execSync(`"${tsc}" --target es2022 --module commonjs --skipLibCheck --lib es2022,dom --outDir "${out}" --rootDir "${root}/src/lib" ${src}`, { cwd: out, stdio: 'pipe' }); } catch {}
// only the browser factory uses import.meta; neutralise it for this CommonJS build
const host = path.join(out, 'welu/welu-runtime.js');
fs.writeFileSync(host, fs.readFileSync(host, 'utf8').replace('import.meta.url', "''"));

const objects = new Map(), messages = [], store = {
  objects, gameWeluScripts: [], playState: { characterPosition: { x: 0, y: 2, z: 0 }, characterHealth: 100, characterMaxHealth: 100, pendingRespawn: 0 },
  globalVariables: {}, physicsSettings: { gravity: -35 }, worldSettings: { timeOfDay: 12 },
  addConsoleMessage: (t, m) => messages.push(`${t}: ${m}`), addScreenMessage: (m) => messages.push('screen: ' + m.message),
  addObject: (o) => objects.set(o.id, o), updateObject: (id, p) => objects.set(id, { ...objects.get(id), ...p }),
  removeObject: (id) => objects.delete(id), setPlayState: (p) => Object.assign(store.playState, p),
  setGlobalVariable: (n, v) => { store.globalVariables[n] = v; },
};
const stubs = { 'studio-store': { useStudioStore: { getState: () => store } }, 'weildcode-engine': { weildCodeEngine: { queuePlayerEffect() {} } }, sounds: { playSound() {} } };
const load = Module._load;
Module._load = function (r, p, m) { const k = r.split('/').pop(); return stubs[k] ?? load.call(this, r, p, m); };
const saved = {};
global.localStorage = { getItem: (k) => saved[k] ?? null, setItem: (k, v) => { saved[k] = v; } };
const { weluRuntime } = require(path.join(out, 'welu/welu-runtime.js'));
weluRuntime.setSandboxFactory(() => {
  const w = new Worker(path.join(out, 'welu/sandbox/node-worker.js'), { env: {}, resourceLimits: { maxOldGenerationSizeMb: 128 } });
  return { post: (m) => w.postMessage(m), terminate: () => w.terminate(), onMessage: (h) => w.on('message', h), onError: (h) => w.on('error', h) };
});
const { createGate } = require(path.join(out, 'welu/sandbox/gate.js'));
let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${ok ? '' : extra}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const block = (id, x = 0) => ({ id, name: id, type: 'Block', position: { x, y: 1, z: 0 }, size: { x: 1, y: 1, z: 1 }, rotation: { x: 0, y: 0, z: 0 }, color: '#ffffff' });
async function run(code, ms = 900) {
  weluRuntime.stop(); messages.length = 0; objects.clear(); objects.set('floor', block('floor'));
  store.gameWeluScripts = [{ id: 's', name: 'main', enabled: true, code }];
  weluRuntime.start(); await sleep(ms);
  return messages.join(' | ');
}
(async () => {
  let log = await run('wb.onStart(function() print("hello") wb.wait(0.1) wb.find("floor").color = "#ff0000" wb.create({name="made", position={x=1,y=2,z=3}}) wb.setVar("score", 7) end)');
  check('script changes reach the game', objects.get('floor')?.color === '#ff0000' && [...objects.values()].some((o) => o.name === 'made') && store.globalVariables.score === 7 && /hello/.test(log), log);
  log = await run('wb.on("click:x", function() end) wb.onTick(function() local p = wb.find("floor").position if p.x > 4 then wb.setVar("saw", p.x) end end)', 400);
  objects.set('floor', { ...objects.get('floor'), position: { x: 9, y: 1, z: 0 } }); await sleep(300);
  check('sandbox sees game changes', store.globalVariables.saw === 9, log);
  await run('wb.onStart(function() wb.save("coins", (wb.load("coins") or 0) + 5) end)');
  await run('wb.onStart(function() wb.save("coins", (wb.load("coins") or 0) + 5) wb.setVar("coins", wb.load("coins")) end)');
  check('saving persists between runs', store.globalVariables.coins === 10, String(store.globalVariables.coins));
  await run('wb.onClick = nil wb.onStart(function() local p = wb.find("floor") wb.onTick(function() end) end)', 300);
  log = await run('while true do end', 6500);
  check('runaway script is stopped', /step budget|too long/.test(log), log);
  log = await run('local s = "x" while true do s = s .. s end');
  check('memory bomb is stopped', /too large/.test(log), log);
  log = await run('print(tostring(fetch), tostring(require), tostring(process), tostring(window), tostring(load == nil))');
  check('no way out of the game', /nil\s+nil\s+nil\s+nil/.test(log), log);
  weluRuntime.stop();
  const gate = createGate({ store: () => store, playerEffect() {}, sound() {}, inventory() {}, visual() {}, visualClear() {}, save() {} });
  objects.set('floor', block('floor'));
  const attacks = [
    ['updateObject', 'floor', { weluScripts: [{ code: 'x' }] }], ['updateObject', 'floor', { parentId: 'y' }], ['updateObject', 'floor', JSON.parse('{"__proto__":{"a":1}}')],
    ['addObject', { ...block('evil'), weluScripts: [{ code: 'new code' }] }], ['setPlayState', { isAdmin: true }], ['setWorldSettings', { publish: true }],
    ['eval', 'process.exit()'], ['save', '../../token', 'x'], ['visual', ['hud', 'a', 'input', {}]], ['createExplosion', { x: 0, y: 0, z: 0 }, 1e9, 1],
  ];
  check('gate refuses hostile messages', attacks.every((a) => gate(a) === false), attacks.filter((a) => gate(a)).map((a) => a[0]).join());
  // The browser bundler folds `typeof window` to "always true" in app builds,
  // so a guard written that way is silently deleted and crashes inside a
  // worker (every script failed with "window is not defined" until this was
  // caught in a live Test Play). Worker-side code must use hostWindow().
  const workerSources = ['welu/runtime-core', 'welu/sandbox/env', 'welu/sandbox/agent', 'welu/sandbox/web-worker', 'welu/bridges', 'welu/lua-interpreter', 'welu/lua-parser', 'welu2/studio', 'welu2/machine', 'welu2/protocol'];
  const trees = [path.join(root, 'src/lib'), path.join(root, '..', 'server', 'engine')];
  const offenders = [];
  for (const tree of trees) for (const f of workerSources) {
    const file = path.join(tree, f + '.ts');
    if (!fs.existsSync(file)) continue;
    let inBlock = false; // skip /* ... */ comments, keep the line numbers
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      let code = line;
      if (inBlock) { const end = code.indexOf('*/'); if (end < 0) return; code = code.slice(end + 2); inBlock = false; }
      const start = code.indexOf('/*');
      if (start >= 0) { const end = code.indexOf('*/', start + 2); if (end < 0) { inBlock = true; code = code.slice(0, start); } else code = code.slice(0, start) + code.slice(end + 2); }
      if (/\btypeof window\b/.test(code.replace(/\/\/.*$/, ''))) offenders.push(`${path.relative(root, file)}:${i + 1}`);
    });
  }
  check('worker code never relies on typeof window', offenders.length === 0, offenders.join());
  fs.rmSync(out, { recursive: true, force: true });
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
})();
