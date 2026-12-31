// WeLua runtime: the interpreter, the script host + wb library, and the op validator.
// Run from the repo root:   node --import tsx --test tests/unit/scripting.test.ts
//
// Ported from the old repo's scripts/test-welu.ts (language core),
// scripts/welu2-test.js (scenes, attacks, validator) and
// scripts/welu2-sandbox-test.js (runaway scripts, sandbox, saving), plus the
// ScriptHost's own contract (input, ticks, errors, budget).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createScriptHost, ScriptError, ScriptHost, type ScriptHostOptions } from '../../src/engine/scripting/host';
import { validOp, type Op } from '../../src/engine/scripting/protocol';
import { LuaInterpreter, LuaTable } from '../../src/engine/scripting/lua/interpreter';
import { checkLuaSyntax, parseLua } from '../../src/engine/scripting/lua/parser';
import { tokenize } from '../../src/engine/scripting/lua/lexer';

const ROOT = join(import.meta.dirname, '..', '..');
const SCRIPTING = join(ROOT, 'src', 'engine', 'scripting');
const LIB_DIR = join(ROOT, 'public', 'welu2');

/** Module name -> Lua source for every library in public/welu2 (character.lua -> "character"). */
const libs: Record<string, string> = Object.fromEntries(
  readdirSync(LIB_DIR).filter((f) => f.endsWith('.lua')).map((f) => [f.slice(0, -4), readFileSync(join(LIB_DIR, f), 'utf8')]),
);

const near = (actual: unknown, expected: number) => typeof actual === 'number' && Math.abs(actual - expected) < 1e-9;

/** Run a Lua snippet (it may `return`) and hand back its first result as a JS value. */
function lua(src: string): unknown {
  const host = createScriptHost(`__ret = (function()\n${src}\nend)()`, libs);
  try {
    host.run();
    const v = host.interp.globals.get('__ret');
    return v instanceof LuaTable ? '[table]' : v;
  } finally {
    host.dispose();
  }
}

/** Run a snippet that calls host.wait(): tick until it returns its value. */
function luaWaiting(src: string, secondsPerTick = 0.1, maxTicks = 100): unknown {
  const host = createScriptHost(`__ret = (function()\n${src}\nend)()`, libs);
  try {
    host.run();
    for (let i = 0; i < maxTicks && !host.interp.globals.has('__ret'); i++) host.tick(secondsPerTick);
    assert.ok(host.interp.globals.has('__ret'), `the snippet never returned: ${src}`);
    const v = host.interp.globals.get('__ret');
    return v instanceof LuaTable ? '[table]' : v;
  } finally {
    host.dispose();
  }
}

/** A started host (the caller disposes it). */
function boot(source: string, options?: ScriptHostOptions): ScriptHost {
  const host = createScriptHost(source, libs, options);
  host.run();
  return host;
}

/** Is `e` the ScriptError described by `message`? For assert.throws. */
const scriptError = (message: (e: ScriptError) => boolean) => (e: unknown): boolean => e instanceof ScriptError && message(e);

/** Run a script that MUST fail (in run() or within `frames` ticks) and return its ScriptError. */
function failure(source: string, options?: ScriptHostOptions, frames = 10): ScriptError {
  const host = createScriptHost(source, libs, options);
  try {
    host.run();
    for (let i = 0; i < frames; i++) host.tick(1 / 60);
  } catch (e) {
    assert.ok(e instanceof ScriptError, `expected a ScriptError, got ${String(e)}`);
    assert.equal(host.error, e, 'host.error is the error that was thrown');
    host.drainLogs();
    assert.deepEqual(host.tick(1 / 60), [], 'a failed host draws nothing more');
    assert.deepEqual(host.drainLogs(), [], 'a failed host logs nothing more');
    return e;
  } finally {
    host.dispose();
  }
  throw new Error(`expected the script to fail: ${JSON.stringify(source)}`);
}

// ------------------------------------------------------------------------------------------------
// Language core (ported from scripts/test-welu.ts), run through the real host + wb library.

describe('WeLua language core', () => {
  const cases: [string, string, unknown][] = [
    // values & operators
    ['arithmetic + precedence', 'return 1 + 2 * 3', 7],
    ['parentheses', 'return (1 + 2) * 3', 9],
    ['^ is right-associative', 'return 2 ^ 3 ^ 2', 512],
    ['floor division', 'return 10 // 3', 3],
    ['modulo', 'return 10 % 3', 1],
    ['modulo follows the divisor sign', 'return -7 % 3', 2],
    ['hex literals', 'return 0x10', 16],
    ['exponents', 'return 1e2', 100],
    ['string concatenation', 'return "a" .. "b" .. 3', 'ab3'],
    ['length of a string', 'return #"hello"', 5],
    ['string -> number coercion', 'return "10" + 5', 15],
    ['coercion on both sides', 'return "3" * "4"', 12],
    ['comparisons chained with and', 'return 1 < 2 and 2 <= 2 and 3 > 2 and 3 >= 3', true],
    ['nil is not false', 'return nil == false', false],
    ['~=', 'return 1 ~= 2', true],
    ['or picks the default', 'local a = nil or "d" return a', 'd'],
    ['and short-circuits', 'local a = false and x return tostring(a)', 'false'],
    ['string comparison', 'return "abc" < "abd"', true],
    ['bitwise & | ~', 'return (5 & 3) .. (5 | 3) .. (5 ~ 3)', '176'],
    ['bitwise shift', 'return 1 << 4', 16],
    ['bitwise not', 'return ~0', -1],
    ['not nil', 'return not nil', true],
    ['unary minus', 'return -(-5)', 5],
    // control flow
    ['swap through multiple assignment', 'local a, b = 1, 2 a, b = b, a return a * 10 + b', 21],
    ['missing values become nil', 'local a, b = 1 return tostring(a) .. tostring(b)', '1nil'],
    ['if / elseif / else', 'local x = 5 if x > 10 then return 1 elseif x > 3 then return 2 else return 3 end', 2],
    ['while + break', 'local i, sum = 0, 0 while true do i = i + 1 if i > 10 then break end sum = sum + i end return sum', 55],
    ['repeat-until sees body locals', 'local n = 0 repeat local done = n >= 3 n = n + 1 until done return n', 4],
    ['numeric for', 'local s = 0 for i = 1, 10 do s = s + i end return s', 55],
    ['numeric for with a negative step', 'local s = 0 for i = 10, 1, -2 do s = s + i end return s', 30],
    ['generic for with pairs keeps insertion order', "local t = {} t.x = 1 t[2] = 'two' t.y = 3 local keys = {} for k, v in pairs(t) do keys[#keys + 1] = tostring(k) .. '=' .. tostring(v) end return table.concat(keys, ',')", 'x=1,2=two,y=3'],
    ['generic for with ipairs', "local t = {'a', 'b', 'c'} local out = '' for i, v in ipairs(t) do out = out .. i .. v end return out", '1a2b3c'],
    ['return in the middle of a block', "do return 'early' end", 'early'],
    ['return from inside a loop', 'for i = 1, 3 do if i == 2 then return i end end return 0', 2],
    ['scopes shadow correctly', 'local x = 1 do local x = 2 end local function f() local y = x return y end x = 10 return f()', 10],
    // functions
    ['recursion', 'local function fact(n) if n <= 1 then return 1 end return n * fact(n - 1) end return fact(6)', 720],
    ['closures keep their own state', 'local function counter() local n = 0 return function() n = n + 1 return n end end local c = counter() c() c() return c()', 3],
    ['multiple returns', 'local function f() return 1, 2, 3 end local a, b, c = f() return a + b * 10 + c * 100', 321],
    ['counting varargs', "local function f(...) return select('#', ...) end return f(1, nil, 3)", 3],
    ['parentheses truncate to one value', 'local function g(...) return ... end return (g(5, 6))', 5],
    ['forwarding varargs', 'local function f(a, ...) local b, c = ... return tostring(a) .. tostring(b) .. tostring(c) end return f(1, 2, 3)', '123'],
    ['methods with self', 'local acct = { balance = 100 } function acct:deposit(amount) self.balance = self.balance + amount end acct:deposit(50) return acct.balance', 150],
    ['functions as values', 'local apply = function(f, v) return f(v) end return apply(function(x) return x * 2 end, 21)', 42],
    // tables
    ['table constructors', 'local t = {1, 2; 3, x = 10, [4] = 40} return t[1] + t[2] + t[3] + t.x + t[4]', 56],
    ['nested tables', "local t = {a = {b = {c = 'deep'}}} return t.a.b.c", 'deep'],
    ['# is a border, not a count', 'local t = {} t[1] = 1 t[3] = 3 return #t', 1],
    ['pairs after a removal', 'local t = {a = 1, b = 2, c = 3} t.b = nil local n = 0 for k in pairs(t) do n = n + 1 end return n', 2],
    // standard library
    ['math library', 'return math.floor(3.7) + math.ceil(3.2) + math.max(1, 7, 3) + math.min(4, 2) + math.abs(-5) * math.sqrt(16)', 36],
    ['string library', 'return string.upper("abc") .. string.lower("DEF") .. string.sub("hello world", 1, 5) .. string.sub("hello", -3) .. string.rep("ab", 3, "-") .. string.reverse("abc")', 'ABCdefhellolloab-ab-abcba'],
    ['string.len / char / byte', "return string.len('abc') .. string.char(97, 98) .. string.byte('A')", '3ab65'],
    ['string.format', 'return string.format("%d %s %.2f %05d %x [%5s]", 42, "hi", 3.14159, 42, 255, "ab")', '42 hi 3.14 00042 ff [   ab]'],
    ['tostring / tonumber', 'return tostring(12) .. tostring(nil) .. tostring(true) .. "|" .. (tonumber("42") + tonumber("0x1f")) .. "|" .. tostring(tonumber("nope")) .. "|" .. tonumber("77", 8)', '12niltrue|73|nil|63'],
    ['type()', 'return type(nil) .. type(1) .. type("") .. type({}) .. type(print)', 'nilnumberstringtablefunction'],
    ['table.sort / insert / remove / concat', "local t = {3, 1, 2} table.sort(t) local s = table.concat(t, ',') table.insert(t, 'a') table.insert(t, 1, 'z') s = s .. '|' .. table.concat(t) table.remove(t) return s .. '|' .. table.concat(t, ',')", '1,2,3|z123a|z,1,2,3'],
    ['table.sort with a comparator', 'local t = {5, 2, 9} table.sort(t, function(a, b) return a > b end) return table.concat(t, "")', '952'],
    ['table.pack / unpack', 'local t = table.pack(table.unpack({7, 8})) local u = table.pack(1, 2, 3) return t[1] + t[2] + u.n + #u', 21],
    ['select()', "return select('#', 1, 2, nil) .. select(2, 'a', 'b', 'c')", '3b'],
    ['pcall catches error()', 'local ok, err = pcall(function() error("boom") end) return tostring(ok) .. "|" .. err:gsub("line %d+: ", "")', 'false|boom'],
    ['pcall passes results through', 'local ok, v = pcall(function() return 5 end) return tostring(ok) .. v', 'true5'],
    ['pcall catches runtime errors', 'local ok = pcall(function() local x = nil + 1 end) return tostring(ok)', 'false'],
    ['error() with a table value', 'return select(1, pcall(error, {code = 42})) == false', true],
    ['metatable __index (table)', 'local base = { greet = function() return "hi" end } local t = setmetatable({}, { __index = base }) return t.greet()', 'hi'],
    ['metatable __index / __newindex', "local store = {} local t = setmetatable({}, { __index = store, __newindex = store }) t.x = 5 return tostring(rawget(t, 'x')) .. store.x", 'nil5'],
    ['metatable __index (function)', "local t = setmetatable({}, { __index = function(t, k) return k .. '!' end }) return t.hello", 'hello!'],
    ['metatable __tostring / __call', "local a = tostring(setmetatable({}, { __tostring = function() return 'CUSTOM' end })) local c = setmetatable({}, { __call = function(self, a, b) return a + b end }) return a .. c(3, 4)", 'CUSTOM7'],
    ['string methods on values', "return ('abc'):upper() .. ('hello'):len()", 'ABC5'],
    ['os.time / os.clock', 'return type(os.time()) .. type(os.clock())', 'numbernumber'],
    // Lua patterns
    ['string.find with captures', 'local s, e = string.find("key=value", "(%w+)=(%w+)") return s .. "," .. e', '1,9'],
    ['string.find with the plain flag', 'local s, e = string.find("a.b", ".", 1, true) return s .. "," .. e', '2,2'],
    ['string.match captures', 'local k, v = string.match("key=value", "(%w+)=(%w+)") return k .. ":" .. v', 'key:value'],
    ['string.match classes and anchors', 'return string.match("hello 42 world", "%d+") .. "|" .. string.match("  padded  ", "^%s*(.-)%s*$") .. "|" .. tostring(string.match("abc", "^b"))', '42|padded|nil'],
    ['string.gsub with a string', 'return (string.gsub("hello world", "o", "0"))', 'hell0 w0rld'],
    ['string.gsub returns the count', 'return select(2, string.gsub("aaa", "a", "b"))', 3],
    ['string.gsub with captures', 'return (string.gsub("hello world", "(%w+)", "<%1>"))', '<hello> <world>'],
    ['string.gsub with a function', 'return (string.gsub("abc", "b", function(c) return c:upper() end))', 'aBc'],
    ['string.gsub with a table', 'return (string.gsub("$name is $name", "%$(%w+)", {name = "X"}))', 'X is X'],
    ["string.gsub empty matches (Lua 5.4's rule)", "return (string.gsub('hello', 'l*', 'L')) .. '|' .. (string.gsub('abc', 'x*', '-'))", 'LhLeLoL|-a-b-c-'],
    ['string.gmatch', 'local words = {} for w in string.gmatch("the quick brown fox", "%a+") do words[#words + 1] = w end return #words .. words[2]', '4quick'],
    ['backreference %1', 'return (string.gsub("aa bb cc", "(%a)%1", "%1"))', 'a b c'],
    ['long string with a bracket inside', 'return [==[has ]] inside]==]', 'has ]] inside'],
    ['long comment', '--[==[ long\ncomment ]==]\nreturn 1', 1],
  ];
  for (const [name, src, expected] of cases) it(name, () => assert.equal(lua(src), expected));

  // The suspend mechanism behind wb.wait, exercised directly through host.wait
  // (ported from test-welu.ts's suspend tests).
  const waiting: [string, string, unknown][] = [
    ['wait propagates through calls and loops', 'local total = 0 for i = 1, 3 do host.wait(0.5) total = total + 1 end return total', 3],
    ['wait inside a nested function + while', 'local function work(n) local s, i = 0, 0 while i < n do host.wait(0.1) i = i + 1 s = s + 1 end return s end return work(4)', 4],
    ['wait inside a closure stored in a table', "local t = { run = function() host.wait(0.25) return 'done' end } return t.run()", 'done'],
    ['wait inside pcall keeps the result', "local ok, v = pcall(function() host.wait(0.2) return 99 end) return tostring(ok) .. ':' .. tostring(v)", 'true:99'],
    ['pcall catches an error thrown after a wait', 'local ok, err = pcall(function() host.wait(0.1) error("late boom") end) return tostring(ok) .. "|" .. err:gsub("line %d+: ", "")', 'false|late boom'],
    ['xpcall handler after a suspending failure', 'local ok, msg = xpcall(function() host.wait(0.1) error("x") end, function(e) return "handled:" .. e:gsub("line %d+: ", "") end) return tostring(ok) .. "|" .. msg', 'false|handled:x'],
    ['wait inside a table.sort comparator', 'local t = {3, 1, 2} table.sort(t, function(a, b) host.wait(0.05) return a < b end) return table.concat(t, ",")', '1,2,3'],
    ['wait inside a gsub function replacement', 'return (string.gsub("abc", "%a", function(c) host.wait(0.05) return c:upper() end))', 'ABC'],
    ['wait inside __index / __newindex', "local store = {} local t = setmetatable({}, { __index = function(_, k) host.wait(0.05) return k .. '!' end, __newindex = function(_, k, v) host.wait(0.05) store[k] = v end }) t.x = 5 return tostring(t.hello) .. '=' .. tostring(store.x)", 'hello!=5'],
  ];
  for (const [name, src, expected] of waiting) it(name, () => assert.equal(luaWaiting(src), expected));

  it('LuaTable basic ops', () => {
    const t = new LuaTable();
    t.set('x', 5);
    t.set(1, 'one');
    assert.equal(t.get('x'), 5);
    assert.equal(t.length(), 1);
    t.set(1, null);
    assert.equal(t.length(), 0);
  });
});

describe('syntax', () => {
  it('checkLuaSyntax accepts a program and returns null', () => {
    assert.equal(checkLuaSyntax('local x = 1\nprint(x)'), null);
  });
  it('checkLuaSyntax reports the line', () => {
    const err = checkLuaSyntax('local x =\n  +');
    assert.ok(err);
    assert.equal(err.line, 2);
  });
  it('goto is rejected with a clear message', () => {
    assert.match(checkLuaSyntax('goto skip ::skip::')?.message ?? '', /goto.*not supported/);
  });
  it('tokens carry 1-based lines', () => {
    const tokens = tokenize('local a = 1\n-- c\nreturn a');
    assert.deepEqual(tokens.filter((t) => t.type === 'name').map((t) => [t.value, t.line]), [['a', 1], ['a', 3]]);
  });
  it('parseLua produces a chunk', () => {
    assert.equal(parseLua('return 1').body[0].kind, 'Return');
  });
});

// ------------------------------------------------------------------------------------------------
// ScriptHost + the wb library (public/welu2/wb.lua).

describe('ScriptHost: the wb library', () => {
  it('wb.box draws a solid mesh node, positioned and sized', () => {
    const host = boot('wb.box(nil, 2, 2, 2, "#ff5a4d", 0, 1, 0)');
    const ops = host.drain();
    assert.ok(ops.length > 0 && ops.every(validOp), 'every op passes the validator');
    const node = ops.find((o) => o[0] === 'node');
    assert.ok(node, 'a node op was emitted');
    const [, id, kind, parent, geo, mat, solid] = node;
    assert.deepEqual([kind, parent, solid], ['mesh', '', true]);
    assert.deepEqual(ops.find((o) => o[0] === 'geo'), ['geo', geo, 'box', [1, 1, 1], 0, 0]);
    assert.deepEqual(ops.find((o) => o[0] === 'mat'), ['mat', mat, { color: '#ff5a4d' }]);
    assert.deepEqual(ops.find((o) => o[0] === 'p'), ['p', id, 0, 1, 0]);
    assert.deepEqual(ops.find((o) => o[0] === 's'), ['s', id, 2, 2, 2]);
    assert.deepEqual(host.drain(), [], 'drain() clears the ops');
    host.dispose();
  });

  it('a node op may switch solid off explicitly; other values are rejected', () => {
    const host = boot('host.op("node", "ghost", "mesh", "", "", "", false) host.op("node", "on", "mesh", "", "", "", true) host.op("node", "default", "mesh", "", "", "", nil)');
    const nodes = host.drain().filter((o) => o[0] === 'node');
    assert.deepEqual(nodes.map((o) => [o[1], o[6]]), [['ghost', false], ['on', true], ['default', true]]);
    assert.equal(failure('host.op("node", "x", "mesh", "", "", "", "yes")').message, 'line 1: invalid drawing operation "node"');
    host.dispose();
  });

  it('tick() returns the frame ops and validates what the script draws', () => {
    const host = boot('wb.onUpdate(function() wb.camera(0, 5, 10, 0, 0, 0, 60) end)');
    const ops = host.tick(1 / 60);
    assert.deepEqual(ops, [['cam', 0, 5, 10, 0, 0, 0, 60, 0, 0]]);
    assert.deepEqual(host.drain(), [], 'tick() already drained them');
    host.dispose();
  });

  it('wb.onUpdate fires once per tick with dt and the script time', () => {
    const host = boot('n = 0 wb.onUpdate(function(dt, time) n = n + 1 last = dt .. "|" .. time end)');
    assert.equal(host.interp.globals.get('n'), 0, 'not before the first tick');
    for (let i = 0; i < 30; i++) host.tick(1 / 30);
    assert.equal(host.interp.globals.get('n'), 30);
    const [dt, time] = String(host.interp.globals.get('last')).split('|').map(Number);
    assert.equal(dt, 1 / 30);
    assert.ok(near(time, 1), `script time after 30 ticks of 1/30 is ${time}`);
    host.dispose();
  });

  it('with reduced motion the script time stands still and updates get dt = 0', () => {
    const host = createScriptHost('wb.onUpdate(function(dt) last = dt end)', libs);
    host.setInput({ w: 800, h: 600, px: 0, py: 0, down: false, keys: [], still: true });
    host.run();
    for (let i = 0; i < 30; i++) host.tick(1 / 30);
    assert.equal(host.interp.globals.get('last'), 0);
    assert.equal((host.interp.globals.get('wb') as LuaTable).get('time'), 0);
    host.dispose();
  });

  it('wb.wait pauses the script and resumes it after the given seconds', () => {
    const host = boot('wb.wait(0.5) print("resumed")');
    for (let i = 0; i < 29; i++) host.tick(1 / 60);
    assert.deepEqual(host.drainLogs(), [], 'still waiting at 0.483s');
    host.tick(1 / 60);
    assert.deepEqual(host.drainLogs(), ['resumed'], 'resumed on the 30th frame');
    assert.deepEqual(host.drainLogs(), [], 'drainLogs() clears the log');
    host.dispose();
  });

  it('tick(dt, now) takes the clock from the engine', () => {
    const host = boot('wb.wait(1) done = true');
    host.tick(0.5, 0.5);
    assert.equal(host.interp.globals.get('done'), null);
    host.tick(0.5, 1);
    assert.equal(host.interp.globals.get('done'), true);
    assert.equal(host.clock, 1);
    host.dispose();
  });

  it('wb.every repeats, wb.after runs once, wb.start is its own task that may wait', () => {
    const host = boot('ticks = 0 wb.every(0.1, function() ticks = ticks + 1 end)\nwb.after(0.2, function() after = wb.time end)\nwb.start(function() wb.wait(0.3) started = "task" end)');
    assert.equal(host.interp.globals.get('ticks'), 0, 'nothing runs before the first tick');
    for (let i = 0; i < 62; i++) host.tick(1 / 60);   // 1.033s
    assert.equal(host.interp.globals.get('ticks'), 10);
    assert.ok(near(host.interp.globals.get('after'), 0.2), 'the timer sees the wb.time it was set for');
    assert.equal(host.interp.globals.get('started'), 'task');
    host.dispose();
  });

  it('a loop that waits every round is a legal way to run forever', () => {
    const host = boot('rounds = 0 while true do wb.wait(0) rounds = rounds + 1 end');
    for (let i = 0; i < 25; i++) host.tick(1 / 60);
    assert.equal(host.error, null);
    assert.equal(host.interp.globals.get('rounds'), 25, 'once per tick');
    host.dispose();
  });

  it('too many waiting tasks are dropped with a log instead of growing forever', () => {
    const host = boot('for i = 1, 205 do wb.start(function() wb.wait(100) end) end');
    host.tick(1 / 60);
    assert.equal(host.error, null);
    assert.deepEqual(host.drainLogs(), Array(5).fill('too many waiting tasks - one was dropped'));
    host.dispose();
  });

  it('wb.on handlers run for matching events fed with emit()', () => {
    const host = boot('hits = 0 wb.on("click:play", function() hits = hits + 1 end) wb.on("key:jump", function() jumps = true end)');
    host.tick(1 / 60);
    assert.equal(host.interp.globals.get('hits'), 0, 'no event yet');
    host.emit({ type: 'click', id: 'shop' });
    host.tick(1 / 60);
    assert.equal(host.interp.globals.get('hits'), 0, 'another button');
    host.emit({ type: 'click', id: 'play' });
    host.emit({ type: 'key', id: 'jump' });
    host.tick(1 / 60);
    assert.equal(host.interp.globals.get('hits'), 1);
    assert.equal(host.interp.globals.get('jumps'), true);
    host.tick(1 / 60);
    assert.equal(host.interp.globals.get('hits'), 1, 'an event is delivered once');
    host.dispose();
  });

  it('setInput feeds wb.input (pointer, button, key set, viewport) and INPUT', () => {
    const host = createScriptHost([
      'wb.onUpdate(function()',
      '  seen = table.concat({ wb.input.px, wb.input.py, tostring(wb.input.down), tostring(wb.input.keys.a), wb.input.w .. "x" .. wb.input.h }, ",")',
      'end)',
      'viewport = INPUT.w .. "x" .. INPUT.h',
    ].join('\n'), libs);
    host.setInput({ w: 800, h: 600, px: 100, py: 200, down: true, keys: ['a', 'b'] });
    host.run();
    assert.equal(host.interp.globals.get('viewport'), '800x600');
    host.tick(1 / 60);
    assert.equal(host.interp.globals.get('seen'), '100,200,true,true,800x600');
    host.setInput({ w: 800, h: 600, px: 0, py: 0, down: false, keys: [] });
    host.tick(1 / 60);
    assert.equal(host.interp.globals.get('seen'), '0,0,false,nil,800x600');
    host.dispose();
  });

  it('print and host.log go to the log and to onLog', () => {
    const seen: string[] = [];
    const host = createScriptHost('print("score", 7, true) host.log("direct")', libs, { onLog: (m) => seen.push(m) });
    host.run();
    assert.deepEqual(host.drainLogs(), ['score 7 true', 'direct']);
    assert.deepEqual(seen, ['score 7 true', 'direct']);
    host.dispose();
  });

  it('use() loads a library from libs, once; wb is one of them', () => {
    const host = boot('character = use("character") same = character == use("character") map = use("clouds_map") kind = type(character) .. "/" .. type(map) sameWb = use("wb") == wb');
    assert.deepEqual(['same', 'kind', 'sameWb'].map((k) => host.interp.globals.get(k)), [true, 'table/string', true]);
    assert.equal((host.interp.globals.get('map') as string).length, 96 * 96);
    assert.equal((host.interp.globals.get('character') as LuaTable).has('new'), true);
    host.dispose();
  });

  it('a library draws through the same wb and may be any Lua chunk', () => {
    const host = createScriptHost('local mod = use("decor") mod.draw() counter = mod.bump() .. mod.bump()', {
      ...libs,
      decor: 'local wb = wb\nlocal n = 0\nreturn { draw = function() wb.box(nil, 1, 1, 1, "#00ff00", 0, 0, 0) end, bump = function() n = n + 1 return n end }',
    });
    host.run();
    const node = host.drain().find((o) => o[0] === 'node');
    assert.deepEqual([node?.[2], node?.[6], typeof node?.[1]], ['mesh', true, 'string']);
    assert.equal(host.interp.globals.get('counter'), '12');
    host.dispose();
  });

  it('unknown modules are a script error, including prototype and path tricks', () => {
    for (const name of ['nope', '__proto__', 'constructor', '../../etc/passwd', '']) {
      const err = failure(`use("${name}")`);
      assert.equal(err.kind, 'runtime');
      assert.equal(err.message, `line 1: no module named "${name}"`);
    }
  });

  it('a library that does not parse names the module and its line', () => {
    const host = createScriptHost('use("broken")', { ...libs, broken: 'local x =\n  +' });
    assert.throws(() => host.run(), scriptError((e) => e.line === 2 && e.message === "line 2: module \"broken\": unexpected symbol near '+'"));
    host.dispose();
  });
});

describe('ScriptHost: errors', () => {
  it('a runtime error throws ScriptError with the Lua line', () => {
    const err = failure('local x = nil\nprint("hi")\nreturn x.y');
    assert.equal(err.kind, 'runtime');
    assert.equal(err.line, 3);
    assert.equal(err.message, 'line 3: attempt to index a nil value');
    assert.equal(err.value, 'attempt to index a nil value');
    assert.equal(err.name, 'ScriptError');
  });

  it('error() keeps its message and line', () => {
    const err = failure('local function check(n)\n  if n < 0 then error("negative") end\nend\ncheck(-1)');
    assert.equal(err.kind, 'runtime');
    assert.equal(err.line, 2);
    assert.equal(err.message, 'line 2: negative');
  });

  it('a syntax error is reported before anything runs', () => {
    const err = failure('print("never")\nlocal x =\n  +');
    assert.equal(err.kind, 'syntax');
    assert.equal(err.line, 3);
    assert.equal(err.message, "line 3: unexpected symbol near '+'");
  });

  it('an invalid drawing operation is a script error', () => {
    assert.match(failure('host.op("p", "n1", 0/0, 0, 0)').message, /^line 1: invalid drawing operation "p"$/);
    assert.match(failure('host.op("eval", "alert(1)")').message, /^line 1: invalid drawing operation "eval"$/);
    // the library draws it, so the line is wb.lua's; the op name tells the script what was wrong
    assert.match(failure('wb.box(nil, 2, 2, 2, "red", 0, 0, 0)').message, /invalid drawing operation "mat"$/);
    assert.match(failure('wb.box(nil, 0/0, 1, 1, "#ffffff")').message, /invalid drawing operation "s"$/);
  });

  it('an error in a callback surfaces from tick() and stops the host', () => {
    const host = boot('wb.onUpdate(function() if wb.time > 0.05 then error("late") end end)');
    assert.equal(host.error === null, true, 'the first frames are fine');
    assert.throws(() => { for (let i = 0; i < 10; i++) host.tick(1 / 60); }, scriptError((e) => e.message === 'line 1: late'));
    assert.equal(host.error?.message, 'line 1: late');
    assert.deepEqual(host.tick(1 / 60), []);
    host.dispose();
  });

  it('host.spawn needs a function', () => {
    assert.match(failure('host.spawn(1)').message, /function is required$/);
  });

  it('pcall can handle a failing host call', () => {
    assert.equal(lua('local ok, err = pcall(use, "nope") return tostring(ok) .. "|" .. err'), 'false|no module named "nope"');
    assert.equal(lua('local ok = pcall(host.op, "p", "n", 0/0, 0, 0) return tostring(ok)'), 'false');
  });
});

describe('ScriptHost: budget (nothing can hang)', () => {
  it('an infinite loop at load is stopped by the step limit', () => {
    const err = failure('print("start")\nwhile true do end', { bootSteps: 100_000 });
    assert.equal(err.kind, 'fatal');
    assert.equal(err.line, 2);
    assert.equal(err.message, 'line 2: WeLua script halted: step budget exceeded.');
  });

  it('the default per-tick cap is 2,000,000 steps', { timeout: 10_000 }, () => {
    const host = createScriptHost('wb.onUpdate(function()\n  while true do end\nend)', libs, { tickMs: 60_000 });   // the clock cannot be what stops it
    host.run();
    const t0 = performance.now();
    assert.throws(() => host.tick(1 / 60), scriptError((e) => e.kind === 'fatal' && e.line === 2 && /step budget exceeded/.test(e.message)));
    assert.ok(performance.now() - t0 < 5000, 'stopped promptly');
    host.dispose();
  });

  it('an infinite loop in a callback is stopped by the tick time budget', { timeout: 10_000 }, () => {
    const host = createScriptHost('wb.onUpdate(function() while true do end end)', libs);
    host.run();
    const t0 = performance.now();
    assert.throws(() => host.tick(1 / 60), scriptError((e) => e.kind === 'fatal' && /ran too long|step budget/.test(e.message)));
    assert.ok(performance.now() - t0 < 2000, 'stopped within a moment of the 100ms budget');
    host.dispose();
  });

  it('the wall-clock budget stops a script even without a step cap', () => {
    const host = createScriptHost('while true do end', libs, { bootSteps: Number.MAX_SAFE_INTEGER });
    const t0 = performance.now();
    assert.throws(() => host.run(0.1), scriptError((e) => e.kind === 'fatal' && /ran too long/.test(e.message)));
    assert.ok(performance.now() - t0 < 2000, 'stopped shortly after the 0.1s budget');
    host.dispose();
  });

  it('pcall cannot swallow the budget kill', () => {
    const err = failure('while true do pcall(function() while true do end end) end', { bootSteps: 100_000 });
    assert.equal(err.kind, 'fatal');
    assert.match(err.message, /step budget exceeded/);
  });

  it('a spawn loop cannot reset the budget', () => {
    const err = failure('while true do host.spawn(function() end) end');
    assert.equal(err.kind, 'runtime');
    assert.match(err.message, /too many tasks started at once/);
  });
});

describe('attacks (ported from welu2-test.js)', () => {
  const attacks: [string, string, RegExp][] = [
    ['string doubling bomb', 'local s="x" while true do s = s..s end', /too large/],
    ['table.concat bomb', 'local s=string.rep("x",900000) local t={s,s,s} local u=table.concat(t)', /too large/],
    ['rep separator bomb', 'local s=string.rep("", 1e9, string.rep("x",900000))', /too large/],
    ['huge unpack', 'local a = {table.unpack({}, 1, 1e9)}', /too many results/],
    ['table flood', 'local t={} for i=1,1e9 do t[i]=i end', /too large/],
    ['endless recursion', 'local function f() return f() end f()', /call stack/i],
    ['op flood', 'while true do host.op("vis","a",true) end', /too many drawing operations/],
    ['huge text to host', 'host.op("log", string.rep("x", 5000))', /text too long/],
    ['self-containing table', 'local t={} t[1]=t host.op("p",t,1,2,3)', /cannot be drawn/],
  ];
  for (const [name, code, expected] of attacks) {
    it(`stopped: ${name}`, { timeout: 10_000 }, () => {
      const t0 = performance.now();
      const err = failure(code);
      assert.match(err.message, expected);
      assert.ok(performance.now() - t0 < 5000, `took ${(performance.now() - t0).toFixed(0)}ms`);
    });
  }
});

describe('sandbox (ported from welu2-sandbox-test.js)', () => {
  it('no way out of the game', () => {
    const host = boot('print(tostring(fetch), tostring(require), tostring(process), tostring(window), tostring(load == nil))');
    assert.deepEqual(host.drainLogs(), ['nil nil nil nil true']);
    host.dispose();
  });

  it('no browser, Node, io or compile globals at all', () => {
    const host = boot('local out = {} for _, name in ipairs({"window", "document", "fetch", "process", "require", "globalThis", "load", "io", "dofile"}) do out[#out + 1] = tostring(_G[name]) end print(table.concat(out, " "))');
    assert.deepEqual(host.drainLogs(), ['nil nil nil nil nil nil nil nil nil']);
    host.dispose();
  });

  it('saving persists between runs', () => {
    const first = boot('wb.save("coins", (wb.load("coins") or 0) + 5)');
    const second = createScriptHost('wb.save("coins", (wb.load("coins") or 0) + 5) host.save("total", wb.load("coins"))', libs);
    second.importSave(first.exportSave());
    second.run();
    assert.deepEqual(second.exportSave(), { coins: 10, total: 10 });
    first.dispose();
    second.dispose();
  });

  it('save keeps text, numbers and booleans; nil deletes; load of nothing is nil', () => {
    const host = boot('wb.save("a", 1) wb.save("b", "text") wb.save("c", true) wb.save("a", nil) missing = wb.load("nothing")');
    assert.deepEqual(host.exportSave(), { b: 'text', c: true });
    assert.equal(host.interp.globals.get('missing'), null);
    host.dispose();
  });

  it('save names and values are checked', () => {
    assert.match(failure('wb.save("../x", 1)').message, /save names use letters/);
    assert.match(failure('wb.save("t", {})').message, /only text, numbers and true\/false/);
    assert.match(failure('wb.save("t", 0/0)').message, /only text, numbers and true\/false/);
    assert.match(failure('wb.save("t", string.rep("x", 4001))').message, /saved text is too long/);
    assert.match(failure('for i = 1, 65 do wb.save("k" .. i, i) end').message, /at most 64 values/);
  });

  it('importSave ignores bad entries', () => {
    const host = boot('');
    host.importSave({ ok: 1, bad: null, nan: NaN, obj: {}, 'bad key!': 1, [ 'x'.repeat(41)]: 1 });
    assert.deepEqual(host.exportSave(), { ok: 1 });
    host.dispose();
  });
});

describe('the op validator (protocol.ts)', () => {
  it('accepts every op the library can emit, with and without solid', () => {
    const fine: unknown[] = [
      ['node', 'n1', 'mesh', '', 'g1', 'm1'], ['node', 'n1', 'mesh', '', 'g1', 'm1', true], ['node', 'n1', 'mesh', '', 'g1', 'm1', false], ['node', 'n1', 'mesh', '', 'g1', 'm1', null],
      ['node', 'root', 'group', '', '', ''], ['node', 'glow', 'point', '', '', '', false], ['node', 'star', 'sprite', '', '', 't1', true],
      ['geo', 'g1', 'box', [1, 1, 1], 0, 0], ['geo', 'g2', 'tris', [0, 0, 0, 1, 0, 0, 0, 1, 0], 0, 0],
      ['mat', 'm1', { color: '#ff5a4d' }], ['mat', 'm2', { color: '#fff', rough: 0.2, metal: 1, opacity: 0.5, flat: true, fog: false, tex: '', asset: 'coin' }],
      ['tex', 't1', 64, 2, [['fill', '#000000'], ['rect', 0, 0, 8, 8, '#ffffff'], ['circle', 4, 4, 2, '#ff0000'], ['vgrad', '#ffffff', 0, '#000000', 1], ['radial', '#fff', '#000', '#fff']]],
      ['p', 'n1', 0, 1, 0], ['r', 'n1', 0, 0, 0], ['s', 'n1', 2, 2, 2], ['vis', 'n1', false], ['del', 'n1'], ['parent', 'n1', ''], ['parent', 'n1', 'root'],
      ['opacity', 'n1', 0.5], ['light', 'n1', 0], ['tint', 'n1', '#ffb347'], ['blend', 'n1', true],
      ['cam', 0, 5, 10, 0, 0, 0, 60, 0, 0], ['env', { sky: '#000000', fogNear: 50, sun: 0.4, shadowRes: 1024 }],
      ['hud', 'score', 'text', { x: 0.1, y: 0.1, text: 'Score: 0' }], ['hud', 'play', 'button', { text: 'Play', visible: true }], ['hud', 'go', 'image', { asset: 'logo' }],
      ['hudset', 'score', 'text', 'Score: 1'], ['hudset', 'play', 'visible', false], ['hudclear'],
    ];
    for (const op of fine) assert.ok(validOp(op), `should accept ${JSON.stringify(op)}`);
  });

  it('rejects hostile and malformed ops', () => {
    const hostile: unknown[] = [
      ['hud', 'a', 'input', {}], ['hud', 'a', 'text', { html: '<img>' }], ['mat', 'a', { asset: '../x y' }], ['eval', 'alert(1)'], ['env', { constructor: 1 }],
      ['geo', 'g', '__proto__', [], 0, 0], ['p', 'n1', NaN, 0, 0], ['p', 'n1', Infinity, 0, 0], ['node', 'bad id!', 'mesh', '', '', ''],
      ['node', 'n1', 'mesh', '', '', '', 'yes'], ['node', 'n1', 'mesh', '', '', '', 1], ['node', 'n1', 'mesh', '', '', '', true, 'extra'], ['node', 'n1', 'mesh', '', '', '', ''],
      ['node', 'n1', 'script', '', '', ''], ['cam', 0, 5, 10, 0, 0, 0, 60, 0], ['reset'], 'node', [], ['mat', 'a', { color: 'red' }], ['geo', 'g', 'box', [1, 1], 0, 0],
      ['hudset', 'a', 'html', '<b>'], ['hud', 'a', 'input', { text: 'x' }], ['tex', 't', 0, 1, []], ['tex', 't', 8, 1, [['script', 1]]],
    ];
    for (const op of hostile) assert.equal(validOp(op), false, `should reject ${JSON.stringify(op)}`);
  });
});

describe('the shipped scenes (ported from welu2-test.js)', () => {
  for (const scene of ['notfound', 'panorama', 'loading']) {
    it(`${scene}: 5 seconds of game time, every op valid, no errors`, { timeout: 30_000 }, () => {
      const host = createScriptHost(libs[scene], libs);
      host.setInput({ w: 1200, h: 800, px: 0, py: 0, down: false, keys: [] });
      host.run();
      host.emit({ type: 'click', id: 'home' });
      const ops = [...host.drain()];
      let peak = ops.length;
      for (let i = 0; i < 300; i++) {
        const frame = host.tick(1 / 60);
        peak = Math.max(peak, frame.length);
        ops.push(...frame);
      }
      assert.equal(host.error, null);
      assert.ok(ops.length > 0, 'the scene draws something');
      assert.ok(ops.every((o) => validOp(o)), 'every op passes the validator');
      assert.ok(ops.length < 300 * 30_000, 'stays far below the op limit');
      assert.ok(peak < 10_000, `ops in the busiest frame: ${peak}`);
      assert.deepEqual(host.drainLogs(), scene === 'notfound' ? ['home pressed'] : []);
      host.dispose();
    });
  }
});

describe('ScriptHost: lifecycle', () => {
  it('tick() before run() draws nothing', () => {
    const host = createScriptHost('wb.box(nil, 1, 1, 1, "#ffffff")', libs);
    assert.deepEqual(host.tick(1 / 60), []);
    host.run();
    assert.equal(host.drain().length, 5);
    host.dispose();
  });

  it('run() twice does not run the script twice', () => {
    const host = boot('n = (n or 0) + 1 wb.box(nil, 1, 1, 1, "#ffffff")');
    const first = host.drain().length;
    host.run();
    assert.equal(first, 5);
    assert.deepEqual(host.drain(), []);
    assert.equal(host.interp.globals.get('n'), 1);
    host.dispose();
  });

  it('dispose() drops the host table and everything pending', () => {
    const host = boot('wb.onUpdate(function() n = 1 end) wb.start(function() wb.wait(1) late = true end)');
    host.dispose();
    host.tick(0.5);
    host.tick(0.5, 1);
    assert.deepEqual(host.tick(1), []);
    assert.equal(host.interp.globals.get('n'), null);
    assert.equal(host.interp.globals.get('late'), null);
    assert.equal(host.interp.globals.get('host'), null);
  });

  it('accepts an interpreter built by the caller', () => {
    const host = new ScriptHost(new LuaInterpreter(), 'wb.box(nil, 1, 1, 1, "#ffffff")', libs);
    host.run();
    assert.equal(host.error, null);
    assert.equal(host.drain().length, 5);
    host.dispose();
  });

  it('a missing wb library is a host bug, not a script error', () => {
    assert.throws(() => createScriptHost('', {}), (e: unknown) => e instanceof Error && !(e instanceof ScriptError) && /libs\.wb/.test(e.message));
  });
});

describe('the runtime stays pure TypeScript', () => {
  it('the interpreter, parser and lexer import nothing but each other', () => {
    for (const file of ['lexer.ts', 'parser.ts', 'interpreter.ts']) {
      const source = readFileSync(join(SCRIPTING, 'lua', file), 'utf8');
      const imports = [...source.matchAll(/^\s*import\s[^;]*?from\s+'([^']+)'/gm)].map((m) => m[1]);
      assert.ok(imports.every((spec) => /^\.\/(lexer|parser|interpreter)$/.test(spec)), `${file} imports: ${imports.join(', ')}`);
    }
  });

  // The browser bundler folds `typeof window` to "always true", which then crashes inside a
  // worker: worker-safe code must not rely on it (a lesson from the old repo).
  it('worker-safe files never rely on typeof window', () => {
    for (const file of ['lua/lexer.ts', 'lua/parser.ts', 'lua/interpreter.ts', 'protocol.ts', 'host.ts']) {
      assert.doesNotMatch(readFileSync(join(SCRIPTING, file), 'utf8'), /\btypeof window\b/, file);
    }
  });

  it('ops carry only plain data the renderer can consume', () => {
    const host = boot('wb.hud.text("score", { x = 0.5, y = 0.9, text = "Score 0", color = "#ffffff" })');
    const op: Op = host.drain()[0];
    assert.deepEqual(op, ['hud', 'score', 'text', { x: 0.5, y: 0.9, text: 'Score 0', color: '#ffffff' }]);
    assert.deepEqual(JSON.parse(JSON.stringify(op)), op, 'round-trips through JSON (worker messages)');
    host.dispose();
  });
});
