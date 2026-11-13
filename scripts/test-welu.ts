// WeLua interpreter test suite (run: npx tsx scripts/test-welu.ts)
// Covers the language core, the stdlib, Lua patterns, error handling,
// budget killing, and the generator-based suspend/resume (welu.wait-style).

import {
  LuaInterpreter, LuaTable, LuaError, FatalLuaError, setPrintSink,
} from '../src/lib/welu/lua-interpreter';
import { parseLua } from '../src/lib/welu/lua-parser';
import { checkLuaSyntax } from '../src/lib/welu/lua-parser';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function test(name: string, fn: () => void | Promise<void>): void {
  try {
    const r = fn();
    if (r instanceof Promise) throw new Error('async test not supported');
    passed++;
    // eslint-disable-next-line no-console
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    failures.push(`${name}: ${(e as Error).message}`);
    // eslint-disable-next-line no-console
    console.log(`  ✗ ${name}\n      ${(e as Error).message}`);
  }
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function eq(a: unknown, b: unknown, msg = ''): void {
  const norm = (x: unknown) => (typeof x === 'number' && Number.isInteger(x) ? String(x) : String(x));
  if (norm(a) !== norm(b)) throw new Error(`${msg} expected ${String(b)}, got ${String(a)}`);
}

/** Run Lua source to completion, returning the first value of `ret`. */
function lua(src: string): unknown {
  const ip = new LuaInterpreter({ sliceMs: 5000, maxSteps: 50_000_000 });
  ip.beginSlice();
  const chunk = parseLua(src);
  const gen = ip.runChunk(chunk);
  // no waits inside these tests; drive synchronously
  const r = gen.next();
  if (!r.done) throw new Error('test unexpectedly suspended');
  return r.value[0] ?? null;
}

/** Run Lua with a suspend-aware driver; returns final value + waits seen. */
function luaSuspend(src: string): { value: unknown; waits: number[] } {
  const ip = new LuaInterpreter({ sliceMs: 5000, maxSteps: 50_000_000 });
  const wait = { nativeGen: undefined as never };
  const waitFn = {
    nativeGen: function* (_ip: LuaInterpreter, args: unknown[]) {
      const secs = typeof args[0] === 'number' ? args[0] : 1;
      yield { type: 'wait', seconds: secs };
      return secs;
    },
  };
  ip.globals.set('suspend', waitFn as any);
  ip.beginSlice();
  const gen = ip.runChunk(parseLua(src));
  const waits: number[] = [];
  let r = gen.next();
  while (!r.done) {
    if (r.value?.type === 'wait') waits.push(r.value.seconds ?? 0);
    r = gen.next();
  }
  return { value: r.value[0] ?? null, waits };
}

// ─── syntax check API ───
test('checkLuaSyntax: ok program', () => {
  eq(checkLuaSyntax('local x = 1\nprint(x)'), null);
});
test('checkLuaSyntax: catches error with line', () => {
  const err = checkLuaSyntax('local x =\n  +');
  assert(err !== null, 'expected an error');
  assert((err as any).line >= 1, 'expected a line number');
});

// ─── values & operators ───
test('arithmetic + precedence', () => {
  eq(lua(`return 1 + 2 * 3`), 7);
  eq(lua(`return (1 + 2) * 3`), 9);
  eq(lua(`return 2 ^ 3 ^ 2`), 512); // right assoc
  eq(lua(`return 10 // 3`), 3);
  eq(lua(`return 10 % 3`), 1);
  eq(lua(`return -7 % 3`), 2); // Lua modulo follows divisor sign
  eq(lua(`return 0x10`), 16);
  eq(lua(`return 1e2`), 100);
});
test('string ops', () => {
  eq(lua(`return "a" .. "b" .. 3`), 'ab3');
  eq(lua(`return #"hello"`), 5);
  eq(lua(`return "10" + 5`), 15); // coercion
  eq(lua(`return "3" * "4"`), 12);
});
test('comparisons + logic', () => {
  eq(lua(`return 1 < 2 and 2 <= 2 and 3 > 2 and 3 >= 3`), true);
  eq(lua(`return nil == false`), false);
  eq(lua(`return 1 ~= 2`), true);
  eq(lua(`local a = nil or "d" return a`), 'd');
  eq(lua(`local a = false and x return tostring(a)`), 'false');
  eq(lua(`return "abc" < "abd"`), true);
});
test('bitwise', () => {
  eq(lua(`return 5 & 3`), 1);
  eq(lua(`return 5 | 3`), 7);
  eq(lua(`return 5 ~ 3`), 6);
  eq(lua(`return 1 << 4`), 16);
  eq(lua(`return ~0`), -1);
});
test('unary', () => {
  eq(lua(`return not nil`), true);
  eq(lua(`return -(-5)`), 5);
  eq(lua(`return #"abc"`), 3);
});

// ─── statements & control flow ───
test('locals + multiple assignment', () => {
  eq(lua(`local a, b = 1, 2 return a + b`), 3);
  eq(lua(`local a, b = 1 return b`), null);
  // a gets b's old value (nil), b gets a's old value (0), c pads to nil
  eq(lua(`local a, b, c = 0 a, b, c = b, a return tostring(a) .. tostring(b) .. tostring(c)`), 'nil0nil');
});
test('multiple assignment swap', () => {
  eq(lua(`local a, b = 1, 2 a, b = b, a return a * 10 + b`), 21);
});
test('if / elseif / else', () => {
  eq(lua(`local x = 5 if x > 10 then return 1 elseif x > 3 then return 2 else return 3 end`), 2);
  eq(lua(`local x = 1 if x > 10 then return 1 else return 3 end`), 3);
});
test('while + break', () => {
  eq(lua(`
    local i = 0 local sum = 0
    while true do
      i = i + 1
      if i > 10 then break end
      sum = sum + i
    end
    return sum
  `), 55);
});
test('repeat until (condition sees body locals)', () => {
  eq(lua(`
    local n = 0
    repeat
      local done2 = n >= 3
      n = n + 1
    until done2
    return n
  `), 4);
});
test('numeric for (incl. negative step)', () => {
  eq(lua(`local s = 0 for i = 1, 10 do s = s + i end return s`), 55);
  eq(lua(`local s = 0 for i = 10, 1, -2 do s = s + i end return s`), 30);
  eq(lua(`local s = '' for i = 1, 3 do s = s .. i end return s`), '123');
});
test('generic for with pairs (insertion order)', () => {
  eq(lua(`
    local t = {} t.x = 1 t[2] = 'two' t.y = 3
    local keys = {}
    for k, v in pairs(t) do keys[#keys + 1] = tostring(k) .. '=' .. tostring(v) end
    return table.concat(keys, ',')
  `), 'x=1,2=two,y=3');
});
test('generic for with ipairs', () => {
  eq(lua(`
    local t = {'a', 'b', 'c'}
    local out = ''
    for i, v in ipairs(t) do out = out .. i .. v end
    return out
  `), '1a2b3c');
});

// ─── functions ───
test('functions + closures + recursion', () => {
  eq(lua(`local function fact(n) if n <= 1 then return 1 end return n * fact(n - 1) end return fact(6)`), 720);
  eq(lua(`
    local function counter()
      local n = 0
      return function() n = n + 1 return n end
    end
    local c = counter()
    c() c()
    return c()
  `), 3);
});
test('multiple returns + varargs', () => {
  eq(lua(`local function f() return 1, 2, 3 end local a, b, c = f() return a + b * 10 + c * 100`), 321);
  eq(lua(`local function f(...) return select('#', ...) end return f(1, nil, 3)`), 3);
  eq(lua(`local function g(...) return ... end return (g(5, 6))`), 5); // parens truncate
  eq(lua(`local function f(a, ...) local b, c = ... return tostring(a) .. tostring(b) .. tostring(c) end return f(1, 2, 3)`), '123');
});
test('methods (colon syntax + self)', () => {
  eq(lua(`
    local acct = { balance = 100 }
    function acct:deposit(amount) self.balance = self.balance + amount end
    acct:deposit(50)
    return acct.balance
  `), 150);
});
test('table constructors', () => {
  eq(lua(`local t = {1, 2; 3, x = 10, [4] = 40} return t[1] + t[2] + t[3] + t.x + t[4]`), 56);
  eq(lua(`local t = {a = {b = {c = 'deep'}}} return t.a.b.c`), 'deep');
});
test('nested functions as values', () => {
  eq(lua(`
    local apply = function(f, v) return f(v) end
    return apply(function(x) return x * 2 end, 21)
  `), 42);
});

// ─── stdlib ───
test('math library', () => {
  eq(lua(`return math.floor(3.7) + math.ceil(3.2)`), 7);
  eq(lua(`return math.max(1, 7, 3) + math.min(4, 2)`), 9);
  eq(lua(`return math.abs(-5) * math.sqrt(16)`), 20);
  const r = lua(`local r = math.random(5, 5) return r`) as number;
  eq(r, 5);
});
test('string library basics', () => {
  eq(lua(`return string.upper("abc") .. string.lower("DEF")`), 'ABCdef');
  eq(lua(`return string.sub("hello world", 1, 5)`), 'hello');
  eq(lua(`return string.sub("hello", -3)`), 'llo');
  eq(lua(`return string.rep("ab", 3, '-')`), 'ab-ab-ab');
  eq(lua(`return string.reverse("abc")`), 'cba');
  eq(lua(`return string.len("abc") .. string.char(97, 98) .. string.byte('A')`), '3ab65');
});
test('string.format', () => {
  eq(lua(`return string.format("%d %s %.2f", 42, "hi", 3.14159)`), '42 hi 3.14');
  eq(lua(`return string.format("%05d", 42)`), '00042');
  eq(lua(`return string.format("%x", 255)`), 'ff');
  eq(lua(`return string.format("[%5s]", "ab")`), '[   ab]');
  eq(lua(`return string.format("%q", 'a"b')`), '"a\\"b"');
});
test('tostring/tonumber', () => {
  eq(lua(`return tostring(12) .. tostring(nil) .. tostring(true)`), '12niltrue');
  eq(lua(`return tonumber("42") + tonumber("0x1f")`), 73);
  eq(lua(`return tostring(tonumber("nope"))`), 'nil');
  eq(lua(`return tonumber("77", 8)`), 63);
});
test('type()', () => {
  eq(lua(`return type(nil) .. type(1) .. type("") .. type({}) .. type(print)`), 'nilnumberstringtablefunction');
});
test('table library', () => {
  eq(lua(`local t = {3, 1, 2} table.sort(t) return table.concat(t, ',')`), '1,2,3');
  eq(lua(`local t = {} table.insert(t, 'a') table.insert(t, 'b') table.insert(t, 1, 'z') return table.concat(t)`), 'zab');
  eq(lua(`local t = {1, 2, 3} table.remove(t) return table.concat(t, ',')`), '1,2');
  eq(lua(`local t = table.pack(table.unpack({7, 8})) return t[1]`), 7);
  eq(lua(`local t = table.pack(1, 2, 3) return t.n + #t`), 6);
  eq(lua(`local t = {5, 2, 9} table.sort(t, function(a, b) return a > b end) return table.concat(t, '')`), '952');
  eq(lua(`local t = table.pack(table.unpack({7, 8})) return t[1] + t[2]`), 15);
});
test('select()', () => {
  eq(lua(`return select('#', 1, 2, nil)`), 3);
  eq(lua(`return select(2, 'a', 'b', 'c')`), 'b');
});
test('pcall + error', () => {
  eq(lua(`local ok, err = pcall(function() error("boom") end) return tostring(ok) .. '|' .. err`), 'false|line 1: boom');
  eq(lua(`local ok, v = pcall(function() return 5 end) return tostring(ok) .. v`), 'true5');
  eq(lua(`local ok = pcall(function() local x = nil + 1 end) return tostring(ok)`), 'false');
  eq(lua(`return select(1, pcall(error, {code = 42})) == false`), true);
});
test('metatables: __index/__newindex tables', () => {
  eq(lua(`
    local base = { greet = function() return "hi" end }
    local t = setmetatable({}, { __index = base })
    return t.greet()
  `), 'hi');
  eq(lua(`
    local store = {}
    local t = setmetatable({}, { __index = store, __newindex = store })
    t.x = 5
    return tostring(rawget(t, 'x')) .. store.x
  `), 'nil5');
});
test('metatables: __index function', () => {
  eq(lua(`
    local t = setmetatable({}, { __index = function(t, k) return k .. '!' end })
    return t.hello
  `), 'hello!');
});
test('metatables: __tostring + __call', () => {
  eq(lua(`
    local t = setmetatable({}, { __tostring = function() return 'CUSTOM' end })
    return tostring(t)
  `), 'CUSTOM');
  eq(lua(`
    local t = setmetatable({}, { __call = function(self, a, b) return a + b end })
    return t(3, 4)
  `), 7);
});
test('string method call on string values', () => {
  eq(lua(`return ("abc"):upper()`), 'ABC');
  eq(lua(`local s = 'hello' return s:len()`), 5);
});
test('load()', () => {
  eq(lua(`local f = load('return 6 * 7') return f and f()`), 42);
  eq(lua(`return tostring(load('return +'))`), 'nil');
});
test('os.time/os.clock types', () => {
  eq(lua(`return type(os.time()) .. type(os.clock())`), 'numbernumber');
});

// ─── Lua patterns ───
test('string.find plain + pattern', () => {
  const r1 = lua(`local s, e = string.find("hello world", "o w") return s .. ',' .. e`);
  eq(r1, '5,7');
  const r2 = lua(`local s, e = string.find("hello world", "o w", 1, true) return s .. ',' .. e`);
  eq(r2, '5,7');
  const r3 = lua(`local s, e = string.find("key=value", "(%w+)=(%w+)") return s .. ',' .. e`);
  eq(r3, '1,9');
});
test('string.match captures', () => {
  eq(lua(`return string.match("key=value", "(%w+)=(%w+)")`), 'key');
  eq(lua(`local k, v = string.match("key=value", "(%w+)=(%w+)") return k .. ':' .. v`), 'key:value');
  eq(lua(`return string.match("2024-01-15", "(%d+)-(%d+)-(%d+)")`), '2024');
});
test('string.match classes and anchors', () => {
  eq(lua(`return string.match("hello 42 world", "%d+")`), '42');
  eq(lua(`return string.match("  padded  ", "^%s*(.-)%s*$")`), 'padded');
  eq(lua(`return string.match("abc", "^a")`), 'a');
  eq(lua(`return tostring(string.match("abc", "^b"))`), 'nil');
});
test('string.gsub replacements', () => {
  eq(lua(`return string.gsub("hello world", "o", "0")`), 'hell0 w0rld');
  const r = lua(`return select(2, string.gsub("aaa", "a", "b"))`);
  eq(r, 3);
  eq(lua(`return (string.gsub("hello world", "(%w+)", "<%1>"))`), '<hello> <world>');
  eq(lua(`return (string.gsub("abc", "b", function(c) return c:upper() end))`), 'aBc');
  eq(lua(`return (string.gsub("$name is $name", "%$(%w+)", {name = "X"}))`), 'X is X');
  eq(lua(`return (string.gsub("hello", "l*", "L"))`), 'LhLeLoL'); // verified against real Lua 5.4
  eq(lua(`return (string.gsub("abc", "x*", "-"))`), '-a-b-c-');
});
test('string.gmatch iteration', () => {
  eq(lua(`
    local words = {}
    for w in string.gmatch("the quick brown fox", "%a+") do words[#words + 1] = w end
    return #words .. words[2]
  `), '4quick');
});
test('character classes / sets / quantifiers', () => {
  eq(lua(`return string.match("a1b2c3", "%a%d%a%d%a%d")`), 'a1b2c3');
  eq(lua(`return string.match("[xy]z", "%[%a+%]")`), '[xy]');
  eq(lua(`return tostring(string.match("abc", "a[bcd]-d"))`), 'nil'); // - lazy fails
  eq(lua(`return string.match("abcccd", "a[bcd]-d")`), 'abcccd');
  eq(lua(`return string.match("abcccd", "a[bcd]*d")`), 'abcccd');
  eq(lua(`return string.match("x the", "%sthe")`), ' the');
});
test('string.find with init + captures return', () => {
  const r = lua(`local s, e, c1, c2 = string.find("k=v,x=y", "(%w+)=(%w+)") return s .. e .. c1 .. c2`);
  eq(r, '13kv');
});test('backreference %1', () => {
  eq(lua(`return (string.gsub("aa bb cc", "(%a)%1", "%1"))`), 'a b c');
});

// ─── generator suspend/resume (the welu.wait mechanism) ───
test('suspend propagates through calls and loops', () => {
  const { value, waits } = luaSuspend(`
    local total = 0
    for i = 1, 3 do
      local step = suspend(0.5)
      total = total + step
    end
    return total
  `);
  eq(value, 1.5);
  eq(waits.length, 3);
  eq(waits[0], 0.5);
});
test('suspend inside nested function + while', () => {
  const { value, waits } = luaSuspend(`
    local function work(n)
      local s = 0
      local i = 0
      while i < n do
        suspend(0.1)
        i = i + 1
        s = s + 1
      end
      return s
    end
    return work(4)
  `);
  eq(value, 4);
  eq(waits.length, 4);
});
test('suspend inside closures stored in tables', () => {
  const { value, waits } = luaSuspend(`
    local t = { run = function() suspend(0.25) return 'done' end }
    return t.run()
  `);
  eq(value, 'done');
  eq(waits.length, 1);
});

// ─── budget: infinite loops are killed ───
test('infinite loop is killed by the budget', () => {
  let killed = false;
  let message = '';
  try {
    const ip = new LuaInterpreter({ sliceMs: 50, maxSteps: 50_000_000 });
    ip.beginSlice();
    const gen = ip.runChunk(parseLua('while true do end'));
    gen.next();
  } catch (e) {
    killed = e instanceof FatalLuaError;
    message = (e as Error).message;
  }
  assert(killed, `expected FatalLuaError, got: ${message}`);
});

// ─── error objects ───
test('LuaError carries line + value', () => {
  try {
    lua('local x = nil\nreturn x.y');
    throw new Error('expected an error');
  } catch (e) {
    if (e instanceof LuaError) {
      assert(String(e.value).includes('attempt to index'), `unexpected message: ${String(e.value)}`);
      eq(e.line, 2);
    } else if ((e as Error).message.includes('expected an error')) {
      throw e;
    } else {
      throw new Error(`expected LuaError, got ${(e as Error).message}`);
    }
  }
});

test('print goes through the sink', () => {
  let seen = '';
  setPrintSink((line) => { seen = line; });
  lua(`print("hello", 42, true)`);
  setPrintSink(() => {});
  eq(seen, 'hello\t42\ttrue');
});

// ─── suspending contexts: welu.wait inside pcall / sort / gsub / metamethods ───

test('wait works inside pcall (result still captured)', () => {
  const { value, waits } = luaSuspend(`
    local ok, v = pcall(function()
      suspend(0.2)
      return 99
    end)
    return tostring(ok) .. ':' .. tostring(v)
  `);
  eq(value, 'true:99');
  eq(waits.length, 1);
  eq(waits[0], 0.2);
});
test('pcall still catches errors thrown after a wait', () => {
  const { value, waits } = luaSuspend(`
    local ok, err = pcall(function()
      suspend(0.1)
      error("late boom")
    end)
    return tostring(ok) .. '|' .. tostring(err)
  `);
  eq(String(value).startsWith('false|'), true);
  eq(waits.length, 1);
});
test('xpcall with a handler after a suspending failure', () => {
  const { value } = luaSuspend(`
    local ok, msg = xpcall(function()
      suspend(0.1)
      error("x")
    end, function(e) return "handled:" .. e:gsub("line %d+: ", "") end)
    return msg
  `);
  eq(String(value).startsWith('handled:x'), true);
});
test('wait works inside a table.sort comparator', () => {
  const { value, waits } = luaSuspend(`
    local t = {3, 1, 2}
    table.sort(t, function(a, b)
      suspend(0.05)
      return a < b
    end)
    return table.concat(t, ',')
  `);
  eq(value, '1,2,3');
  eq(waits.length >= 3, true);
});
test('wait works inside a gsub function replacement', () => {
  const { value, waits } = luaSuspend(`
    local out = (string.gsub("abc", "%a", function(c)
      suspend(0.05)
      return c:upper()
    end))
    return out
  `);
  eq(value, 'ABC');
  eq(waits.length, 3);
});
test('wait works inside __index / __newindex metamethods', () => {
  const { value, waits } = luaSuspend(`
    local store = {}
    local t = setmetatable({}, {
      __index = function(_, k)
        suspend(0.05)
        return k .. '!'
      end,
      __newindex = function(_, k, v)
        suspend(0.05)
        store[k] = v
      end,
    })
    t.x = 5
    return tostring(t.hello) .. '=' .. tostring(store.x)
  `);
  eq(value, 'hello!=5');
  eq(waits.length, 2);
});
test('metamethod __index chains through nested waits', () => {
  const { value } = luaSuspend(`
    local base = setmetatable({}, { __index = function(_, k)
      suspend(0.05)
      return k .. '-base'
    end })
    local t = setmetatable({}, { __index = base })
    return t.deep
  `);
  eq(value, 'deep-base');
});
test('gmatch over a suspending iterator body still works', () => {
  const { value, waits } = luaSuspend(`
    local n = 0
    for w in string.gmatch("a b c", "%a") do
      suspend(0.05)
      n = n + 1
    end
    return n
  `);
  eq(value, 3);
  eq(waits.length, 3);
});

// ─── misc correctness ───
test('scopes shadow correctly', () => {
  eq(lua(`
    local x = 1
    do local x = 2 end
    local function f() local y = x return y end
    x = 10
    return f()
  `), 10);
});
test('return in the middle of a block', () => {
  eq(lua(`do return 'early' end`), 'early');
  eq(lua(`for i = 1, 3 do if i == 2 then return i end end return 0`), 2);
});
test('goto is rejected with a clear error', () => {
  const err = checkLuaSyntax('goto skip ::skip::');
  assert(err !== null, 'goto should be rejected');
});
test('long strings + comments', () => {
  eq(lua('return [[line1\nline2]] ~= nil'), true);
  eq(lua(`--[==[ long
  comment ]==]
  return 1`), 1);
  eq(lua(`return [==[has ]] inside]==]`), 'has ]] inside');
});
test('table length border', () => {
  // Verified against real Lua 5.4: # is a border, not a contiguous count
  eq(lua(`local t = {} t[1] = 1 t[2] = 2 t[4] = 4 return #t`), 4);
  eq(lua(`local t = {} t[1] = 1 t[3] = 3 return #t`), 1);
  eq(lua(`local t = {} for i = 1, 5 do t[i] = i end return #t`), 5);
});
test('next/pairs after removal', () => {
  eq(lua(`
    local t = {a = 1, b = 2, c = 3}
    t.b = nil
    local n = 0
    for k in pairs(t) do n = n + 1 end
    return n
  `), 2);
});
test('LuaTable basic ops', () => {
  const t = new LuaTable();
  t.set('x', 5);
  t.set(1, 'one');
  eq(t.get('x'), 5);
  eq(t.length(), 1);
  t.set(1, null);
  eq(t.length(), 0);
});

// ─── summary ───
// eslint-disable-next-line no-console
console.log(`\nWeLua interpreter: ${passed} passed, ${failed} failed`);
if (failures.length > 0) {
  // eslint-disable-next-line no-console
  console.log('Failures:');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
process.exit(0);
