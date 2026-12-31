// node scripts/welu2-test.js   (needs the "typescript" dev dependency)
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const root = path.join(__dirname, '..');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'welu2-'));
const tsc = fs.existsSync(path.join(root, 'node_modules/.bin/tsc')) ? path.join(root, 'node_modules/.bin/tsc') : 'tsc';
cp.execSync(`"${tsc}" --target es2022 --module commonjs --strict --skipLibCheck --lib es2022,dom --outDir "${out}" --rootDir "${root}/src/lib" "${root}/src/lib/welu2/machine.ts" "${root}/src/lib/welu2/sandbox.ts"`, { cwd: out, stdio: 'inherit' });
const { createMachine } = require(path.join(out, 'welu2/machine.js'));
const { validOp } = require(path.join(out, 'welu2/protocol.js'));
const dir = path.join(root, 'public/welu2');
const files = Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith('.lua')).map((f) => [f.slice(0, -4), fs.readFileSync(path.join(dir, f), 'utf8')]));
const input = { w: 1200, h: 800, px: 0, py: 0, down: false, keys: [], still: false };
let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!ok) failed++; };

for (const scene of ['notfound', 'panorama', 'loading']) {
  const m = createMachine(files);
  let t = performance.now();
  const first = m.start(scene, input);
  const boot = performance.now() - t;
  const logs = [...first.logs];
  let bad = first.ops.filter((o) => !validOp(o)), most = 0;
  t = performance.now();
  const frames = 1800;
  for (let i = 0; i < frames; i++) {
    const r = m.frame(1 / 60, input, []);
    logs.push(...r.logs);
    bad = bad.concat(r.ops.filter((o) => !validOp(o)));
    most = Math.max(most, r.ops.length);
  }
  const ms = (performance.now() - t) / frames;
  check(`${scene}: 30s of game time`, !logs.length && !bad.length, `(boot ${boot.toFixed(0)}ms, ${ms.toFixed(2)}ms/frame, ${first.ops.length} boot ops, peak ${most}/frame)`);
  logs.slice(0, 5).forEach((l) => console.log('   ', l));
  bad.slice(0, 3).forEach((o) => console.log('    bad op', JSON.stringify(o).slice(0, 200)));
}

const run = (code) => { const m = createMachine({ ...files, t: code }); const a = m.start('t', input); const b = m.frame(0.016, input, []); return { ops: [...a.ops, ...b.ops], logs: [...a.logs, ...b.logs].join(' | ') }; };
const attacks = {
  'string doubling bomb': 'local s="x" while true do s = s..s end',
  'table.concat bomb': 'local s=string.rep("x",900000) local t={s,s,s} local u=table.concat(t)',
  'rep separator bomb': 'local s=string.rep("", 1e9, string.rep("x",900000))',
  'huge unpack': 'local a = {table.unpack({}, 1, 1e9)}',
  'table flood': 'local t={} for i=1,1e9 do t[i]=i end',
  'infinite loop': 'while true do end',
  'pcall cannot swallow a kill': 'while true do pcall(function() while true do end end) end',
  'spawn loop cannot reset the budget': 'while true do host.spawn(function() end) end',
  'huge text to host': 'host.op("log", string.rep("x", 5000))',
  'endless recursion': 'local function f() return f() end f()',
  'op flood': 'while true do host.op("vis","a",true) end',
  'self-containing table': 'local t={} t[1]=t host.op("p",t,1,2,3)',
  'no module escape': 'use("../../etc/passwd")',
  'no prototype module': 'use("__proto__")',
};
for (const [name, code] of Object.entries(attacks)) { const r = run(code); check(name, /error:/.test(r.logs), '-> ' + r.logs.slice(0, 80)); }
for (const g of ['window', 'document', 'fetch', 'process', 'require', 'globalThis', 'load', 'io']) check(`no "${g}" global`, run(`print(tostring(${g}))`).logs === 'nil');
const hostile = [['hud', 'a', 'input', {}], ['hud', 'a', 'text', { html: '<img>' }], ['mat', 'a', { asset: '../x y' }], ['eval', 'alert(1)'], ['env', { constructor: 1 }], ['geo', 'g', '__proto__', [], 0, 0], ['p', 'n1', NaN, 0, 0]];
check('validator rejects hostile ops', hostile.every((o) => !validOp(o)));
fs.rmSync(out, { recursive: true, force: true });
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exit(failed ? 1 : 0);
