// Guard against the pass-14 build break: every embedded RAW JSON literal in
// the data files MUST parse cleanly (a trailing comma in buildToSurviveArena
// / towerSwordFightArena once crashed the Vercel prerender of "/").
// pass 15: the Baseplate is now a plain Plastic Block (the Wireframe material
// was removed - its shader injection broke the Vercel prerender).
// Run from platform/:  npx tsx scripts/test-arena-json.ts
import * as fs from 'node:fs';
import * as path from 'node:path';

const DATA_DIR = path.resolve(__dirname, '..', 'src', 'data');
const FILES = ['buildToSurviveArena.ts', 'towerSwordFightArena.ts'];

let failures = 0;
for (const f of FILES) {
  const full = path.join(DATA_DIR, f);
  const src = fs.readFileSync(full, 'utf8');
  const m = src.match(/const RAW\s*=\s*"([\s\S]*?)"\s*;/);
  if (!m) { console.log(`✗ ${f}: RAW literal not found`); failures++; continue; }
  // Decode the JS string escapes (the arena data uses only \").
  const raw = m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  try {
    const data = JSON.parse(raw);
    const objs = Array.isArray(data.objects) ? data.objects : [];
    // The pass-15 migration invariants: no isBaseplate anywhere, no part uses
    // the removed 'Wireframe' material, the Baseplate is a Plastic Block,
    // spawns are opaque.
    const flagged = objs.filter((o: any) => 'isBaseplate' in o);
    const wireframed = objs.filter((o: any) => o.material === 'Wireframe');
    const bp = objs.find((o: any) => o.name === 'Baseplate');
    const bpOk = bp && bp.type === 'Block' && bp.material === 'Plastic';
    const spawns = objs.filter((o: any) => o.isSpawnPoint);
    const spawnsOpaque = spawns.every((s: any) => Number(s.transparency) === 0);
    if (flagged.length === 0 && wireframed.length === 0 && bpOk && spawnsOpaque) {
      console.log(`✓ ${f}: JSON parses (${objs.length} objects), migration invariants hold`);
    } else {
      console.log(`✗ ${f}: parsed but invariants broken (flagged=${flagged.length}, wireframed=${wireframed.length}, bpOk=${!!bpOk}, spawnsOpaque=${spawnsOpaque})`);
      failures++;
    }
  } catch (e: any) {
    console.log(`✗ ${f}: JSON.parse failed: ${e.message}`);
    failures++;
  }
}

if (failures > 0) { console.log(`\n✗ ${failures} arena JSON check(s) FAILED`); process.exit(1); }
console.log('\n✓ arena JSON guard: ALL CHECKS PASS');

