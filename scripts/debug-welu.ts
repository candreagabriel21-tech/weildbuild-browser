// scratch: debug the remaining pattern failures
import { LuaInterpreter } from '../src/lib/welu/lua-interpreter';
import { parseLua } from '../src/lib/welu/lua-parser';

function lua(src: string): unknown {
  const ip = new LuaInterpreter({ sliceMs: 5000, maxSteps: 50_000_000 });
  ip.beginSlice();
  const gen = ip.runChunk(parseLua(src));
  const r = gen.next();
  if (!r.done) throw new Error('unexpected suspend');
  return r.value;
}

// eslint-disable-next-line no-console
console.log('find o w:', JSON.stringify(lua(`local s, e = string.find("hello world", "o w") return tostring(s) .. ',' .. tostring(e)`)));
// eslint-disable-next-line no-console
console.log('match o:', JSON.stringify(lua(`return string.match("hello world", "o")`)));
// eslint-disable-next-line no-console
console.log('find o:', JSON.stringify(lua(`local s, e = string.find("hello world", "o") return tostring(s) .. ',' .. tostring(e)`)));
// eslint-disable-next-line no-console
console.log('gsub o:', JSON.stringify(lua(`return (string.gsub("hello world", "o", "0"))`)));
// eslint-disable-next-line no-console
console.log('gsub oo:', JSON.stringify(lua(`return (string.gsub("hello", "l+", "L"))`)));
// eslint-disable-next-line no-console
console.log('gmatch words:', JSON.stringify(lua(`
  local n = 0
  for w in string.gmatch("the quick brown fox", "%a+") do n = n + 1 end
  return n
`)));
// eslint-disable-next-line no-console
console.log('gsub backref:', JSON.stringify(lua(`return (string.gsub("aa bb cc", "(%a)%1", "%1"))`)));
