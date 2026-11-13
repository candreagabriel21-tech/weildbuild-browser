#!/usr/bin/env python3
"""Phase 1: make welu.wait() work inside pcall, xpcall, table.sort,
string.gsub (function replacements), pairs/__pairs and the __index /
__newindex / __call metamethod paths.

Approach: these stdlib entries become SUSPENDING natives (nativeGen) whose
generators forward yields to the host and thread resume values back; the
indexing metamethods gain generator versions (getIndexGen/setIndexGen)
used by the interpreter's expression/assignment paths."""
import sys

PATH = "/home/z/my-project/platform/extracted/WeildBuild/platform/src/lib/welu/lua-interpreter.ts"
src = open(PATH).read()
ok = []

def sub(old, new, label, count=1):
    global src
    n = src.count(old)
    if n != count:
        print(f"FAIL {label}: found {n}, expected {count}")
        sys.exit(1)
    src = src.replace(old, new, count)
    ok.append(label)

# ── 1. callValue: thread the host's resume value into EVERY nativeGen
#       next() (the old loop dropped it on the second iteration) ──
sub("""        for (;;) {
          let r: IteratorResult<YieldSignal, LuaValue | LuaValue[] | void>;
          try {
            r = gen.next();
          } catch (e) {
            throw this.wrapNativeError(e, line);
          }
          if (r.done) {
            if (r.value === undefined) return [];
            return Array.isArray(r.value) ? r.value : [r.value];
          }
          const resume = yield r.value;
          try {
            r = gen.next(resume);
          } catch (e) {
            throw this.wrapNativeError(e, line);
          }
          if (r.done) {
            if (r.value === undefined) return [];
            return Array.isArray(r.value) ? r.value : [r.value];
          }
        }""",
"""        let resumeIn: unknown = undefined;
        for (;;) {
          let r: IteratorResult<YieldSignal, LuaValue | LuaValue[] | void>;
          try {
            r = gen.next(resumeIn);
          } catch (e) {
            throw this.wrapNativeError(e, line);
          }
          if (r.done) {
            if (r.value === undefined) return [];
            return Array.isArray(r.value) ? r.value : [r.value];
          }
          resumeIn = yield r.value;
        }""",
"callValue nativeGen driver resume threading")

# ── 2. pcall / xpcall: suspending natives (wait works inside them) ──
sub("""  G.set('pcall', native((ip, args) => {
    const fn = arg(args, 0);
    if (!ip.isCallable(fn)) return [false, 'attempt to call a non-callable value'];
    try {
      const results = ip.syncCall(fn, args.slice(1));
      return [true, ...results];
    } catch (e) {
      if (e instanceof FatalLuaError) throw e;  // budget kills are final
      if (e instanceof LuaError) return [false, e.value];
      throw e;
    }
  }));
  G.set('xpcall', native((ip, args) => {
    const fn = arg(args, 0);
    const handler = arg(args, 1);
    if (!ip.isCallable(fn)) return [false, 'attempt to call a non-callable value'];
    try {
      const results = ip.syncCall(fn, args.slice(2));
      return [true, ...results];
    } catch (e) {
      if (e instanceof FatalLuaError) throw e;
      if (e instanceof LuaError) {
        const hres = ip.syncCall(handler, [e.value]);
        return [false, ...hres];
      }
      throw e;
    }
  }));""",
"""  // pcall/xpcall are SUSPENDING natives: a welu.wait() inside the
  // protected function simply suspends the whole thread and resumes
  // through it (the host scheduler drives the yield chain).
  G.set('pcall', { nativeGen: function* (ip: LuaInterpreter, args: LuaValue[]): Generator<YieldSignal, LuaValue | LuaValue[] | void, unknown> {
    const fn = arg(args, 0);
    if (!ip.isCallable(fn)) return [false, 'attempt to call a non-callable value'];
    const gen = ip.startCall(fn, args.slice(1));
    try {
      let resumeIn: unknown = undefined;
      for (;;) {
        const r = gen.next(resumeIn);
        if (r.done) return [true, ...r.value];
        resumeIn = yield r.value; // wait() inside pcall: forward the suspend
      }
    } catch (e) {
      if (e instanceof FatalLuaError) throw e;  // budget kills are final
      if (e instanceof LuaError) return [false, e.value];
      throw e;
    }
  } } as LuaFunction);
  G.set('xpcall', { nativeGen: function* (ip: LuaInterpreter, args: LuaValue[]): Generator<YieldSignal, LuaValue | LuaValue[] | void, unknown> {
    const fn = arg(args, 0);
    const handler = arg(args, 1);
    if (!ip.isCallable(fn)) return [false, 'attempt to call a non-callable value'];
    const gen = ip.startCall(fn, args.slice(2));
    try {
      let resumeIn: unknown = undefined;
      for (;;) {
        const r = gen.next(resumeIn);
        if (r.done) return [true, ...r.value];
        resumeIn = yield r.value;
      }
    } catch (e) {
      if (e instanceof FatalLuaError) throw e;
      if (e instanceof LuaError) {
        const hres = yield* ip.callValue(handler, [e.value]);
        return [false, ...hres];
      }
      throw e;
    }
  } } as LuaFunction);""",
"pcall/xpcall suspending natives")

# ── 3. pairs: __pairs may suspend too ──
sub("""  G.set('pairs', native((ip, args) => {
    const t = arg(args, 0);
    if (t instanceof LuaTable) {
      const meta = t.metatable ? t.metatable.get("__pairs") : null;
      if (meta !== null && ip.isCallable(meta)) {
        return ip.syncCall(meta, [t]);
      }
    }
    return [G.get('next')!, t, null];
  }));""",
"""  G.set('pairs', { nativeGen: function* (ip: LuaInterpreter, args: LuaValue[]): Generator<YieldSignal, LuaValue[] | void, unknown> {
    const t = arg(args, 0);
    if (t instanceof LuaTable) {
      const meta = t.metatable ? t.metatable.get('__pairs') : null;
      if (meta !== null && ip.isCallable(meta)) {
        return yield* ip.callValue(meta, [t]);
      }
    }
    return [G.get('next')!, t, null];
  } } as LuaFunction);""",
"pairs __pairs suspending")

# ── 4. table.sort: suspending comparator (merge sort over generators) ──
sub("""  table.set('sort', native((ip, args) => {
    const t = argTable(ip, args, 0);
    const cmp = args.length > 1 ? args[1] : null;
    const n = t.length();
    const arr: LuaValue[] = [];
    for (let i = 1; i <= n; i++) arr.push(t.get(i));
    const less = (a: LuaValue, b: LuaValue): boolean => {
      if (cmp !== null) {
        return ip.truthy(ip.syncCall(cmp, [a, b])[0] ?? null);
      }
      if (typeof a === 'number' && typeof b === 'number') return a < b;
      if (typeof a === 'string' && typeof b === 'string') return a < b;
      throw new LuaError('attempt to compare two incomparable values');
    };
    // merge sort (stable — Lua's table.sort isn't, but stable is friendlier)
    const mergeSort = (lo: number, hi: number): void => {
      if (hi - lo < 2) return;
      const mid = (lo + hi) >> 1;
      mergeSort(lo, mid);
      mergeSort(mid, hi);
      const merged: LuaValue[] = [];
      let a = lo, b = mid;
      while (a < mid && b < hi) merged.push(less(arr[b], arr[a]) ? arr[b++] : arr[a++]);
      while (a < mid) merged.push(arr[a++]);
      while (b < hi) merged.push(arr[b++]);
      for (let k = 0; k < merged.length; k++) arr[lo + k] = merged[k];
    };
    mergeSort(0, arr.length);
    for (let i = 0; i < arr.length; i++) t.set(i + 1, arr[i]);
    return [];
  }));""",
"""  // sort is a SUSPENDING native: a comparator that calls welu.wait()
  // simply pauses the whole thread between comparisons.
  table.set('sort', { nativeGen: function* (ip: LuaInterpreter, args: LuaValue[]): Generator<YieldSignal, LuaValue[] | void, unknown> {
    const t = argTable(ip, args, 0);
    const cmp = args.length > 1 ? args[1] : null;
    const n = t.length();
    const arr: LuaValue[] = [];
    for (let i = 1; i <= n; i++) arr.push(t.get(i));
    const less = function* (a: LuaValue, b: LuaValue): Generator<YieldSignal, boolean, unknown> {
      if (cmp !== null) {
        const r = yield* ip.callValue(cmp, [a, b]);
        return ip.truthy(r[0] ?? null);
      }
      if (typeof a === 'number' && typeof b === 'number') return a < b;
      if (typeof a === 'string' && typeof b === 'string') return a < b;
      throw new LuaError('attempt to compare two incomparable values');
    };
    // merge sort (stable — Lua's table.sort isn't, but stable is friendlier)
    const merged: LuaValue[] = new Array(arr.length);
    const mergeSort = function* (lo: number, hi: number): Generator<YieldSignal, void, unknown> {
      if (hi - lo < 2) return;
      const mid = (lo + hi) >> 1;
      yield* mergeSort(lo, mid);
      yield* mergeSort(mid, hi);
      let a = lo, b = mid, k = lo;
      while (a < mid && b < hi) {
        if (yield* less(arr[b], arr[a])) merged[k++] = arr[b++];
        else merged[k++] = arr[a++];
      }
      while (a < mid) merged[k++] = arr[a++];
      while (b < hi) merged[k++] = arr[b++];
      for (let x = lo; x < hi; x++) arr[x] = merged[x];
    };
    yield* mergeSort(0, arr.length);
    for (let i = 0; i < arr.length; i++) t.set(i + 1, arr[i]);
    return [];
  } } as LuaFunction);""",
"table.sort suspending comparator")

# ── 5. gsub: suspending function/table replacements ──
sub("  S.set('gsub', native((ip, args) => {",
    "  S.set('gsub', { nativeGen: function* (ip: LuaInterpreter, args: LuaValue[]): Generator<YieldSignal, LuaValue[] | void, unknown> {",
    "gsub nativeGen open")
sub("""      if (m && m.end > m.start) {
        // non-empty match: add the replacement, skip the span
        count++;
        out += computeGsubReplacement(ip, ms, m, s, repl);
        pos = m.end;
        lastMatchEnd = m.end;
      } else if (m && pos !== lastMatchEnd) {
        // empty match (not right after a non-empty one): add replacement,
        // then copy one source char to guarantee progress
        count++;
        out += computeGsubReplacement(ip, ms, m, s, repl);
        if (pos < s.length) { out += s[pos]; pos++; }
        else break;
      } else {
        // no match at pos, or an empty match to skip
        if (pos < s.length) { out += s[pos]; pos++; }
        else break;
      }
    }
    out += s.slice(Math.min(pos, s.length));
    return [out, count];
  }));
}""",
"""      if (m && m.end > m.start) {
        // non-empty match: add the replacement, skip the span
        count++;
        out += yield* computeGsubReplacement(ip, ms, m, s, repl);
        pos = m.end;
        lastMatchEnd = m.end;
      } else if (m && pos !== lastMatchEnd) {
        // empty match (not right after a non-empty one): add replacement,
        // then copy one source char to guarantee progress
        count++;
        out += yield* computeGsubReplacement(ip, ms, m, s, repl);
        if (pos < s.length) { out += s[pos]; pos++; }
        else break;
      } else {
        // no match at pos, or an empty match to skip
        if (pos < s.length) { out += s[pos]; pos++; }
        else break;
      }
    }
    out += s.slice(Math.min(pos, s.length));
    return [out, count];
  } } as LuaFunction);
}""",
"gsub nativeGen body")

sub("""/** The gsub replacement text for one match (string / table / function). */
function computeGsubReplacement(
  ip: LuaInterpreter,
  ms: MatchState,
  m: { start: number; end: number },
  s: string,
  repl: LuaValue,
): string {""",
"""/** The gsub replacement text for one match (string / table / function).
 *  A generator: function/table replacements go through the interpreter's
 *  call path, so THEY may suspend (welu.wait inside a gsub repl works). */
function* computeGsubReplacement(
  ip: LuaInterpreter,
  ms: MatchState,
  m: { start: number; end: number },
  s: string,
  repl: LuaValue,
): Generator<YieldSignal, string, unknown> {""",
"computeGsubReplacement generator head")
sub("""  if (repl instanceof LuaTable) {
    const v = repl.get(caps[0] ?? whole);
    return v === null || v === false ? whole : ip.toString(v);
  }
  if (ip.isCallable(repl)) {
    const v = ip.syncCall(repl, caps)[0] ?? null;
    return v === null || v === false ? whole : ip.toString(v);
  }
  throw new LuaError('bad argument #3 to gsub (string/function/table expected)');
}""",
"""  if (repl instanceof LuaTable) {
    // honour __index on the replacement table (it may be a function)
    const v = yield* ip.getIndexGen(repl, caps[0] ?? whole, 0);
    return v === null || v === false ? whole : ip.toString(v);
  }
  if (ip.isCallable(repl)) {
    const r = yield* ip.callValue(repl, caps);
    const v = r[0] ?? null;
    return v === null || v === false ? whole : ip.toString(v);
  }
  throw new LuaError('bad argument #3 to gsub (string/function/table expected)');
}""",
"computeGsubReplacement callable paths")

# ── 6. metamethod-aware indexing: generator versions + call sites ──
sub("""    if (target.kind === 'Index') {
      const obj = yield* this.evalExpr(target.obj, scope);
      const key = yield* this.evalExpr(target.key, scope);
      this.setIndex(obj, key, value, target.line);
      return;
    }""",
"""    if (target.kind === 'Index') {
      const obj = yield* this.evalExpr(target.obj, scope);
      const key = yield* this.evalExpr(target.key, scope);
      yield* this.setIndexGen(obj, key, value, target.line);
      return;
    }""",
"assign __newindex generator path")
sub("""      case 'Index': {
        const obj = yield* this.evalExpr(expr.obj, scope);
        const key = yield* this.evalExpr(expr.key, scope);
        return this.getIndex(obj, key, expr.line);
      }""",
"""      case 'Index': {
        const obj = yield* this.evalExpr(expr.obj, scope);
        const key = yield* this.evalExpr(expr.key, scope);
        return yield* this.getIndexGen(obj, key, expr.line);
      }""",
"evalExpr __index generator path")
sub("""    if (expr.kind === 'Method') {
      const self = yield* this.evalExpr(expr.obj, scope);
      fn = this.getIndex(self, expr.name, expr.line);
      args.push(self);
    } else {""",
"""    if (expr.kind === 'Method') {
      const self = yield* this.evalExpr(expr.obj, scope);
      fn = yield* this.getIndexGen(self, expr.name, expr.line);
      args.push(self);
    } else {""",
"method lookup __index generator path")

# add getIndexGen/setIndexGen next to the sync versions
sub("""  // ─── indexing with metatables ───

  getIndex(obj: LuaValue, key: LuaValue, line = 0): LuaValue {""",
"""  // ─── indexing with metatables ───
  // The generator versions (used by the interpreter's own paths) let an
  // __index/__newindex FUNCTION suspend — welu.wait inside a metamethod
  // works. The plain sync versions remain for TS-side callers that need
  // a value immediately (they error if the metamethod tries to wait).

  /** __index-aware read that can suspend (interpreter paths). */
  *getIndexGen(obj: LuaValue, key: LuaValue, line = 0): Generator<YieldSignal, LuaValue, unknown> {
    if (obj instanceof LuaTable) {
      const raw = obj.get(key);
      if (raw !== null) return raw;
      const meta = obj.metatable;
      if (meta) {
        const idx = meta.get('__index');
        if (idx !== null) {
          if (idx instanceof LuaTable) return yield* this.getIndexGen(idx, key, line);
          return (yield* this.callValue(idx, [obj, key], line))[0] ?? null;
        }
      }
      return null;
    }
    if (typeof obj === 'string') {
      // string indexing falls through to the string library
      return stringLib.get(key);
    }
    throw new LuaError(`attempt to index a ${this.typeOf(obj)} value`, line);
  }

  /** __newindex-aware write that can suspend (interpreter paths). */
  *setIndexGen(obj: LuaValue, key: LuaValue, value: LuaValue, line = 0): Generator<YieldSignal, void, unknown> {
    if (!(obj instanceof LuaTable)) {
      throw new LuaError(`attempt to index a ${this.typeOf(obj)} value`, line);
    }
    const meta = obj.metatable;
    if (meta) {
      const newIdx = meta.get('__newindex');
      if (newIdx !== null) {
        if (newIdx instanceof LuaTable) {
          yield* this.setIndexGen(newIdx, key, value, line);
          return;
        }
        yield* this.callValue(newIdx, [obj, key, value], line);
        return;
      }
    }
    obj.set(key, value);
  }

  getIndex(obj: LuaValue, key: LuaValue, line = 0): LuaValue {""",
"getIndexGen/setIndexGen added")

# syncCall message update (only __tostring + direct TS callers remain)
sub("""  /**
   * Drive a call to completion WITHOUT allowing suspends. Used by pcall,
   * metamethods, sort comparators and gsub replacements — a welu.wait()
   * inside those is a user error and is reported clearly.
   */
  syncCall(fn: LuaValue, args: LuaValue[], line = 0): LuaValue[] {
    const gen = this.callValue(fn, args, line);
    const r = gen.next();
    if (!r.done) {
      throw new LuaError('cannot use welu.wait() inside pcall, metamethods, table.sort or gsub (move the wait outside)');
    }
    return r.value;
  }""",
"""  /**
   * Drive a call to completion WITHOUT allowing suspends. pcall, sort,
   * gsub and the __index/__newindex paths all suspend properly now, so
   * this is only reached from direct TS callers (e.g. __tostring inside
   * tostring/print) — a welu.wait() there is reported clearly.
   */
  syncCall(fn: LuaValue, args: LuaValue[], line = 0): LuaValue[] {
    const gen = this.callValue(fn, args, line);
    const r = gen.next();
    if (!r.done) {
      throw new LuaError('cannot use welu.wait() inside __tostring or other direct native contexts (move the wait outside)');
    }
    return r.value;
  }""",
"syncCall message update")

open(PATH, "w").write(src)
print(f"ALL {len(ok)} patches applied:")
for label in ok:
    print(f"  OK {label}")
