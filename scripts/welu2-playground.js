// node scripts/welu2-playground.js  ->  welu2-playground.html (one file)
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const root = path.join(__dirname, '..');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'welu2p-'));
const tsc = fs.existsSync(path.join(root, 'node_modules/.bin/tsc')) ? path.join(root, 'node_modules/.bin/tsc') : 'tsc';
const entries = ['machine', 'sandbox', 'renderer'].map((n) => `"${root}/src/lib/welu2/${n}.ts"`).join(' ');
cp.execSync(`"${tsc}" --target es2022 --module commonjs --strict --skipLibCheck --lib es2022,dom --outDir "${out}" --rootDir "${root}/src/lib" ${entries}`, { cwd: out, stdio: 'inherit' });
const mods = ['welu/lua-lexer', 'welu/lua-parser', 'welu/lua-interpreter', 'welu2/protocol', 'welu2/machine', 'welu2/sandbox', 'welu2/renderer'];
// a plain string so the same source can also boot the worker
const bundle = `var M={},C={};` + mods.map((m) => `M[${JSON.stringify(m)}]=function(exports,require){${fs.readFileSync(path.join(out, m + '.js'), 'utf8')}\n};`).join('') +
  `function load(id){if(!C[id]){C[id]={};M[id](C[id],function(r){var p=id.split('/').slice(0,-1);r.split('/').forEach(function(s){if(s==='..')p.pop();else if(s!=='.')p.push(s)});return load(p.join('/'))})}return C[id]}`;
const dir = path.join(root, 'public/welu2');
const files = Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith('.lua')).map((f) => [f.slice(0, -4), fs.readFileSync(path.join(dir, f), 'utf8')]));
const pub = process.argv[2] || path.join(root, 'public'); // folder holding logos/ and items/
const uri = (p) => 'data:image/png;base64,' + fs.readFileSync(path.join(pub, p)).toString('base64');
const assets = { logo: uri('logos/text_logo_simple.png') };
for (const n of [1, 3, 8, 9, 11, 13, 20]) assets['face_' + n] = uri(`items/faces/FACE-${n}.png`);
const safe = (s) => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
const html = fs.readFileSync(path.join(__dirname, 'welu2-playground.template.html'), 'utf8')
  .replace('__BUNDLE__', () => safe(JSON.stringify(bundle)))
  .replace('__FILES__', () => safe(JSON.stringify(files)))
  .replace('__ASSETS__', () => JSON.stringify(assets));
fs.writeFileSync(path.join(root, 'welu2-playground.html'), html);
fs.rmSync(out, { recursive: true, force: true });
console.log('wrote welu2-playground.html', Math.round(html.length / 1024) + ' KB');
