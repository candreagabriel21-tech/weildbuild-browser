// WeLua script host: runs ONE script on the pure interpreter (./lua) with the
// `wb` standard library (public/welu2/wb.lua). Pure logic - no DOM, no React,
// no network - so the same file serves the page, a Web Worker and the tests.
//
// Scripts never touch the game. They emit plain-data ops (each one is checked
// by `validOp` before the engine sees it) and they only learn what the host
// feeds them (`setInput`, `emit`). The engine's loop is:
//
//   const host = createScriptHost(source, libs);   // libs.wb = public/welu2/wb.lua
//   host.run();                                    // loads wb.lua, then the script
//   host.setInput({ w, h, px, py, down, keys });   // every frame
//   const ops = host.tick(dt);                     // every frame -> renderer / physics
//   host.dispose();                                // when the game stops
//
// Nothing here can hang: every run() / tick() has a step cap AND a wall-clock
// cap, tasks are queued (never run inside their caller, so a spawn loop cannot
// reset the budget) and every failure surfaces as a typed ScriptError that
// carries the Lua line. After a failure the host is dead: later calls do nothing.

import { LuaSyntaxError } from './lua/lexer';
import { FatalLuaError, LuaError, LuaInterpreter, LuaTable, LuaValue, YieldSignal } from './lua/interpreter';
import { parseLua } from './lua/parser';
import { GameEvent, Input, LIMITS, Op, validOp, Value } from './protocol';

const MAX_THREADS = 200;   // parked in host.wait() at the same time
const MAX_QUEUE = 600;     // tasks started in one run() / tick()
const MAX_LOGS = 50;       // kept until drainLogs()
const MAX_EVENTS = 20;     // queued between ticks
const MAX_SAVED = 64;
const SAVE_KEY = /^[A-Za-z0-9_.-]{1,40}$/;
// Adding 1/60 thirty times gives 0.49999999999999994: without this, wb.wait(0.5)
// would resume one frame late. Far below any real frame, so it cannot fire early.
const WAKE_EPSILON = 1e-9;

/** Bootstrap run before the script: the globals a script expects on top of `host`. */
const PRELUDE = `
wb = host.use("wb")
use = host.use
wb.save = host.save
wb.load = host.load
`;

export type ScriptErrorKind = 'syntax' | 'runtime' | 'fatal';

/** Why a script stopped. `line` is the 1-based Lua line (0 when unknown). */
export class ScriptError extends Error {
  readonly kind: ScriptErrorKind;
  readonly line: number;
  /** What `error()` was given, for runtime errors (text, number or a table). */
  readonly value: LuaValue;
  constructor(kind: ScriptErrorKind, message: string, line = 0, value: LuaValue = null) {
    // error() already prefixes "line N:" - never print it twice.
    super(line > 0 && !/^line \d+: /.test(message) ? `line ${line}: ${message}` : message);
    this.name = 'ScriptError';
    this.kind = kind;
    this.line = line;
    this.value = value;
  }
}

function toScriptError(e: unknown, ip: LuaInterpreter): ScriptError {
  if (e instanceof ScriptError) return e;
  if (e instanceof LuaSyntaxError) return new ScriptError('syntax', e.message.replace(/ \(line \d+\)$/, ''), e.line);
  if (e instanceof LuaError) return new ScriptError('runtime', ip.toString(e.value), e.line || ip.currentLine, e.value);
  if (e instanceof FatalLuaError) return new ScriptError('fatal', e.message, ip.currentLine);
  // e.g. the JS stack overflow of an endless Lua recursion
  return new ScriptError('fatal', String((e as Error)?.message ?? e), ip.currentLine);
}

export interface ScriptHostOptions {
  /** Step cap for one tick() (default 2,000,000 - about 50x the busiest shipped scene's frame). */
  maxSteps?: number;
  /** Step cap for one run() (default 30,000,000): loading a scene is far bigger than a frame. */
  bootSteps?: number;
  /** Wall-clock cap for one tick(), in ms (default 100). */
  tickMs?: number;
  /** Receives everything the script prints or logs. */
  onLog?: (message: string) => void;
}

/** What the engine feeds a script each frame. `still` = reduced motion. */
export type ScriptInput = Omit<Input, 'still'> & { still?: boolean };

interface Thread { gen: Generator<YieldSignal, LuaValue[], unknown>; wake: number }
interface Task { fn: LuaValue; args: LuaValue[] }

export class ScriptHost {
  readonly interp: LuaInterpreter;

  private readonly source: string;
  private readonly libs: Record<string, string>;
  private readonly limits: { sliceMs: number; maxSteps: number };
  private readonly maxSteps: number;
  private readonly bootSteps: number;
  private readonly tickMs: number;
  private readonly onLog?: (message: string) => void;
  private readonly modules = new Map<string, LuaValue>();
  private readonly saved = new Map<string, string | number | boolean>();

  private logs: string[] = [];
  private ops: Op[] = [];
  private threads: Thread[] = [];
  private queue: Task[] = [];
  private events: GameEvent[] = [];
  private input: Required<ScriptInput> = { w: 1280, h: 720, px: 0, py: 0, down: false, keys: [], still: false };
  private frame: LuaValue = null;   // Lua's __frame(dt, input, events), defined by wb.lua
  private time = 0;
  private numbers = 0;              // numeric values converted for ops in this run()/tick()
  private started = false;
  private disposed = false;
  private failure: ScriptError | null = null;

  /**
   * @param interp an interpreter used only for this script (its globals become the script's)
   * @param source  the script's Lua source
   * @param libs    module name -> Lua source. Must contain `wb` (public/welu2/wb.lua);
   *                the other entries are what `use("name")` can load.
   */
  constructor(interp: LuaInterpreter, source: string, libs: Record<string, string>, options: ScriptHostOptions = {}) {
    if (typeof libs.wb !== 'string') throw new Error('ScriptHost: libs.wb (the source of public/welu2/wb.lua) is required');
    this.interp = interp;
    this.source = source;
    this.libs = libs;
    this.limits = interp as unknown as { sliceMs: number; maxSteps: number };
    this.maxSteps = options.maxSteps ?? 2_000_000;
    this.bootSteps = options.bootSteps ?? 30_000_000;
    this.tickMs = options.tickMs ?? 100;
    this.onLog = options.onLog;
    interp.globals.set('load', null);   // no compiling strings: defence in depth
    this.installHost();
  }

  /** The failure that stopped this script, if any. */
  get error(): ScriptError | null { return this.failure; }
  /** The script's clock in seconds: what host.wait() is measured against. */
  get clock(): number { return this.time; }

  /**
   * Load wb.lua, run the script once and run what it spawned. Throws ScriptError.
   * Bounded by `secondsBudget` of wall-clock and by `bootSteps` interpreter steps.
   */
  run(secondsBudget = 5): void {
    if (this.started || this.disposed || this.failure) return;
    this.started = true;
    try {
      this.arm(secondsBudget * 1000, this.bootSteps);
      this.interp.globals.set('INPUT', LuaInterpreter.tableFrom({ w: this.input.w, h: this.input.h, still: this.input.still }));
      this.start(this.interp.runChunk(parseLua(PRELUDE)));
      // The script is its own chunk, so its line numbers are its own.
      this.start(this.interp.runChunk(parseLua(this.source)));
      this.flush();
      this.frame = this.interp.globals.get('__frame');
    } catch (e) {
      this.failure = toScriptError(e, this.interp);
      this.threads = [];
      this.queue = [];
      throw this.failure;
    }
  }

  /** Replace what the script sees in wb.input (copy the arrays: the host keeps its own). */
  setInput(input: ScriptInput): void {
    this.input = { w: input.w, h: input.h, px: input.px, py: input.py, down: !!input.down, keys: [...input.keys], still: !!input.still };
  }

  /** Queue a HUD / key event; wb.on("<type>:<id>", fn) handlers run on the next tick. */
  emit(event: GameEvent): void {
    if (this.events.length < MAX_EVENTS) this.events.push({ type: event.type, id: event.id });
  }

  /**
   * One frame: run Lua's __frame (wb.input, wb.time, the wb.onUpdate / wb.on
   * handlers), resume what host.wait() parked for this moment (wb.wait,
   * wb.every, wb.after, wb.start), then run what they spawned. Returns this
   * frame's ops and clears them. Throws ScriptError when the script fails.
   * @param dt  seconds since the last tick (passed to wb.onUpdate)
   * @param now the engine's clock in seconds; omit it and the host adds dt to its own
   */
  tick(dt: number, now?: number): Op[] {
    if (!this.started || this.disposed || this.failure) return [];
    const step = Number.isFinite(dt) ? dt : 0;
    this.time = Number.isFinite(now) ? now as number : this.time + step;
    try {
      this.arm(this.tickMs, this.maxSteps);
      // Lua's frame first (wb.input, wb.time, wb.onUpdate / wb.on handlers), so that
      // whatever a timer resumes below sees the same wb.time its wait was measured on.
      if (this.frame !== null) {
        const events = new LuaTable();
        this.events.splice(0).forEach((e, i) => events.set(i + 1, LuaInterpreter.tableFrom({ type: e.type, id: e.id })));
        this.queue.push({ fn: this.frame, args: [step, this.luaInput(), events] });
        this.flush();
      }
      const due = this.threads.filter((t) => t.wake <= this.time + WAKE_EPSILON);
      this.threads = this.threads.filter((t) => t.wake > this.time + WAKE_EPSILON);
      due.forEach((t) => this.resume(t));
      this.flush();
    } catch (e) {
      this.failure = toScriptError(e, this.interp);
      this.threads = [];
      this.queue = [];
      throw this.failure;
    }
    return this.drain();
  }

  /** The ops drawn since the last drain (run() emits some too), then clear them. */
  drain(): Op[] {
    const ops = this.ops;
    this.ops = [];
    return ops;
  }

  /** What the script printed / logged since the last call, then clear them. */
  drainLogs(): string[] {
    const logs = this.logs;
    this.logs = [];
    return logs;
  }

  /** Everything the script saved with wb.save(): persist it with the game. */
  exportSave(): Record<string, string | number | boolean> { return Object.fromEntries(this.saved); }
  /** Restore saves (e.g. from the server). Bad entries are ignored. */
  importSave(data: Record<string, unknown>): void {
    for (const [k, v] of Object.entries(data)) {
      const ok = typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));
      if (ok && SAVE_KEY.test(k) && this.saved.size < MAX_SAVED) this.saved.set(k, v);
    }
  }

  /** Stop everything. The host cannot be used again. */
  dispose(): void {
    this.disposed = true;
    this.threads = [];
    this.queue = [];
    this.ops = [];
    this.events = [];
    this.frame = null;
    this.modules.clear();
    this.interp.globals.set('host', null);
  }

  // ---- scheduler -------------------------------------------------------------------------------

  /** A fresh budget for one run()/tick(), shared by everything that runs in it. */
  private arm(ms: number, maxSteps: number): void {
    this.limits.sliceMs = ms;
    this.limits.maxSteps = maxSteps;
    this.interp.beginSlice();
    this.numbers = 0;
  }

  private start(gen: Generator<YieldSignal, LuaValue[], unknown>): void {
    this.resume({ gen, wake: 0 });
  }

  /** Run a thread until it returns or parks in host.wait(); then park it. */
  private resume(t: Thread): void {
    let r: IteratorResult<YieldSignal, LuaValue[]>;
    try {
      r = t.gen.next();
    } catch (e) {
      throw toScriptError(e, this.interp);
    }
    if (r.done) return;
    t.wake = this.time + Math.max(0, Number(r.value?.seconds) || 0);
    if (this.threads.length < MAX_THREADS) this.threads.push(t);
    else this.log('too many waiting tasks - one was dropped');
  }

  /** Run the tasks that were started, in order. A task may queue more or park itself. */
  private flush(): void {
    for (let n = 0; this.queue.length && n < MAX_QUEUE; n++) {
      const next = this.queue.shift()!;
      this.resume({ gen: this.interp.startCall(next.fn, next.args), wake: 0 });
    }
    if (this.queue.length) {
      this.queue = [];
      this.log('frame overloaded - some tasks were skipped');
    }
  }

  private luaInput(): LuaTable {
    const i = this.input;
    const keys = new LuaTable();
    for (const k of i.keys.slice(0, 16)) keys.set(k, true);
    const input = LuaInterpreter.tableFrom({ w: i.w, h: i.h, px: i.px, py: i.py, down: i.down, still: i.still });
    input.set('keys', keys);
    return input;
  }

  private log(message: string): void {
    const line = message.slice(0, 300);
    if (this.logs.length < MAX_LOGS) this.logs.push(line);
    this.onLog?.(line);
  }

  // ---- the `host` table: everything the Lua libraries call ----------------------------------------

  private installHost(): void {
    const ip = this.interp;
    const host = new LuaTable();
    const def = (name: string, fn: (args: LuaValue[]) => LuaValue | void) =>
      host.set(name, { native: (_ip: LuaInterpreter, args: LuaValue[]) => fn(args) ?? null });
    const luaError = (message: string) => new LuaError(message, ip.currentLine);

    /** Lua -> plain data for an op, with depth and size limits (a cycle cannot hang it). */
    const plain = (v: LuaValue, depth = 0): Value => {
      if (v === null || typeof v === 'boolean') return v;
      if (typeof v === 'number') {
        if (++this.numbers > LIMITS.numbers * 2) throw luaError('too much drawing data in one frame');
        return v;
      }
      if (typeof v === 'string') {
        if (v.length > LIMITS.text) throw luaError('text too long to draw');
        return v;
      }
      if (!(v instanceof LuaTable) || depth > 3) throw luaError('this value cannot be drawn');
      const n = v.length();
      if (n > 0) {
        const list: Value[] = [];
        for (let i = 1; i <= n; i++) list.push(plain(v.get(i), depth + 1));
        return list;
      }
      const out: { [k: string]: Value } = {};
      for (const [k, val] of v.entries()) if (typeof k === 'string' && k !== '__proto__') out[k] = plain(val, depth + 1);
      return out;
    };

    def('op', (args) => {
      if (this.ops.length >= LIMITS.opsPerFrame) throw luaError('too many drawing operations in one frame');
      const op: unknown[] = args.map((a) => plain(a));
      // protocol.ts: `solid` on a node is optional and defaults to true. wb.lua never
      // passes it, so the default is applied here and every node op leaves with one.
      if (op[0] === 'node' && (op.length < 7 || op[6] === null)) op[6] = true;
      if (!validOp(op)) throw luaError(`invalid drawing operation "${String(args[0])}"`);
      this.ops.push(op);
    });
    // Tasks are queued, never run here: running them inside the caller would let a
    // spawn loop recurse and (with a per-task budget) live forever.
    def('spawn', ([fn, ...args]) => {
      if (!ip.isCallable(fn)) throw luaError('host.spawn: a function is required');
      if (this.queue.length >= MAX_QUEUE) throw luaError('too many tasks started at once');
      this.queue.push({ fn, args });
    });
    def('log', ([m]) => { this.log(ip.toString(m)); });
    host.set('wait', { nativeGen: function* (_ip: LuaInterpreter, [s]: LuaValue[]) {
      yield { type: 'wait' as const, seconds: typeof s === 'number' ? s : 0 };
    } });
    host.set('use', { nativeGen: (ip: LuaInterpreter, [name]: LuaValue[]) => this.useModule(ip, name) });

    const saveKey = (k: LuaValue) => {
      const key = ip.toString(k);
      if (!SAVE_KEY.test(key)) throw luaError('save names use letters, numbers, _ . -');
      return key;
    };
    def('save', ([k, v]) => {
      const key = saveKey(k);
      const ok = v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));
      if (!ok) throw luaError('only text, numbers and true/false can be saved');
      if (typeof v === 'string' && v.length > 4000) throw luaError('saved text is too long');
      if (v !== null && !this.saved.has(key) && this.saved.size >= MAX_SAVED) throw luaError(`a game can save at most ${MAX_SAVED} values`);
      if (v === null) this.saved.delete(key);
      else this.saved.set(key, v as string | number | boolean);
    });
    def('load', ([k]) => this.saved.get(saveKey(k)) ?? null);

    ip.globals.set('host', host);
  }

  /** `use("name")`: run a library's chunk once and cache what it returns. */
  private *useModule(ip: LuaInterpreter, name: LuaValue): Generator<YieldSignal, LuaValue, unknown> {
    const key = String(name);
    if (this.modules.has(key)) return this.modules.get(key)!;
    // hasOwnProperty: "constructor" / "__proto__" / "../../etc/passwd" are not modules
    if (!Object.prototype.hasOwnProperty.call(this.libs, key)) throw new LuaError(`no module named "${key}"`, ip.currentLine);
    this.modules.set(key, null);   // a module that loads itself gets nil, like require()
    let body;
    try {
      body = parseLua(this.libs[key]).body;
    } catch (e) {
      if (e instanceof LuaSyntaxError) throw new LuaError(`module "${key}": ${e.message.replace(/ \(line \d+\)$/, '')}`, e.line);
      throw e;
    }
    const out = yield* ip.startCall({ body: { params: [], isVararg: false, body, line: 0, name: key }, closure: null }, []);
    this.modules.set(key, out[0] ?? true);
    return this.modules.get(key)!;
  }
}

/** A host with its own interpreter, ready for run(). `libs.wb` must be the source of public/welu2/wb.lua. */
export function createScriptHost(source: string, libs: Record<string, string>, options: ScriptHostOptions = {}): ScriptHost {
  return new ScriptHost(new LuaInterpreter(), source, libs, options);
}
