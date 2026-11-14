// parse-check every WeLua script inside the generated TSF file
import * as fs from 'node:fs';
import { checkLuaSyntax } from '../src/lib/welu/lua-parser';
const data = JSON.parse(fs.readFileSync('/home/z/my-project/download/TowerSwordFight.weild.json', 'utf8'));
let n = 0, bad = 0;
for (const o of data.objects) {
  for (const s of o.weluScripts ?? []) {
    n++;
    const err = checkLuaSyntax(s.code);
    if (err) { bad++; console.log(`PARSE FAIL on ${o.name}/${s.name}: ${err.message}`); }
  }
}
console.log(bad === 0 ? `all ${n} WeLua scripts parse OK` : `${bad}/${n} scripts failed`);
