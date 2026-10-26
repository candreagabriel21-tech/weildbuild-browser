// ═══════════════════════════════════════════════════════════════════
// WeildBuild Block Code - Interpreter (v2.0)
// ═══════════════════════════════════════════════════════════════════
// A pure, dependency-free tree-walking interpreter for serialized
// Blockly workspaces. The SAME file runs in two places:
//   1. the browser (singleplayer games, studio Test Play)
//   2. the game host server (multiplayer authority)
// so rules behave IDENTICALLY everywhere. It never executes generated
// code - it walks the block JSON - which is what makes untrusted game
// code safe to run server-side: only whitelisted operations exist,
// loops are iteration-guarded, and every run has a step budget.
//
// Blockly's serialized JSON shape (serialization.workspaces.save):
//   { blocks: { languageVersion, blocks: [ { type, fields: {F: v},
//     inputs: { NAME: { block? shadow? } }, next: { block } } ] } }

export type WbValue = number | string | boolean;

/** A serialized block object (loosely typed - it comes from JSON). */
export interface WbBlock {
  type: string;
  id?: string;
  x?: number;
  y?: number;
  fields?: Record<string, any>;
  inputs?: Record<string, { block?: WbBlock; shadow?: WbBlock }>;
  next?: { block?: WbBlock };
}

export interface WbState {
  blocks: { languageVersion: number; blocks: WbBlock[] };
}

// ─── Run context (per event fire; shared by nested calls) ───
export interface WbRunCtx {
  partId?: string;            // object scope part; undefined in game scope
  triggeringPlayer?: string;  // username of the player who caused the event
  chatMessage?: string;
  depth: number;              // custom-rule recursion depth
  steps: { n: number };        // shared step budget (mutation)
  active: () => boolean;      // false once the run was cancelled (stop)
}

// ─── Host: everything environment-specific lives behind this ───
export interface WbHost {
  // variables
  getGlobal(name: string): WbValue | undefined;
  setGlobal(name: string, v: WbValue): void;
  getObjectVar(partId: string, name: string): WbValue | undefined;
  setObjectVar(partId: string, name: string, v: WbValue): void;
  getPlayerVar(username: string, name: string): WbValue | undefined;
  setPlayerVar(username: string, name: string, v: WbValue): void;
  // lookups
  findPartByName(name: string): string | null;
  partExists(partId: string): boolean;
  getPartPos(partId: string): { x: number; y: number; z: number };
  getPlayerPos(username: string): { x: number; y: number; z: number };
  getPlayerHealth(username: string): number;
  playerCount(): number;
  playerNames(): string[];
  localPlayer(): string;             // the player running this runtime
  randomPlayer(): string | null;
  timeOfDay(): number;
  weather(): string;
  // actions (fire and forget)
  act(action: string, p: Record<string, any>, ctx: WbRunCtx): void;
  // delay (resolves later; the runtime cancels stale runs via ctx.active)
  wait(seconds: number): Promise<void>;
  log(level: 'info' | 'warn' | 'error', msg: string): void;
}

// ─── Limits (generous but finite) ───
const MAX_STEPS_PER_RUN = 100_000;
const MAX_LOOP_ITER = 10_000;
const MAX_RULE_DEPTH = 20;

class WbAbort extends Error {}

// ─── Interpreter ───
export class WbInterpreter {
  constructor(
    private host: WbHost,
    /** hats by type: 'when_clicked' -> [hatBlock]; custom rules: 'rule:<name>' -> hatBlock */
    private hats: Map<string, WbBlock[]>,
  ) {}

  /** Register a converted/loaded hat block. */
  addHat(kind: string, hat: WbBlock) {
    const list = this.hats.get(kind) || [];
    list.push(hat);
    this.hats.set(kind, list);
  }

  listHats(kind: string): WbBlock[] {
    return this.hats.get(kind) || [];
  }

  /** Fire every hat of a kind (optionally filtered by the caller). */
  async fire(kind: string, base: Partial<WbRunCtx>, filter?: (hat: WbBlock) => boolean): Promise<void> {
    const hats = this.hats.get(kind) || [];
    for (const hat of hats) {
      if (filter && !filter(hat)) continue;
      await this.runHat(hat, base);
    }
  }

  /** Run one hat block's body with a fresh run context. */
  async runHat(hat: WbBlock, base: Partial<WbRunCtx>): Promise<void> {
    const ctx: WbRunCtx = {
      partId: base.partId,
      triggeringPlayer: base.triggeringPlayer,
      chatMessage: base.chatMessage,
      depth: 0,
      steps: { n: 0 },
      active: base.active ? base.active : () => true,
    };
    try {
      // Hat bodies live in the NEXT chain (Blockly's native shape for event
      // hats); the SUBSTACK fallback covers hand-built states (converter
      // synth rules and tests).
      const body = hat.next?.block ?? this.input(hat, 'SUBSTACK');
      if (body) await this.runStack(body, ctx);
    } catch (e) {
      if (!(e instanceof WbAbort)) {
        this.host.log('error', `Block code error in "${hat.type}": ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  // ─── Stack execution ───
  private async runStack(block: WbBlock | null, ctx: WbRunCtx): Promise<void> {
    let b = block;
    while (b) {
      if (!ctx.active()) throw new WbAbort();
      ctx.steps.n++;
      if (ctx.steps.n > MAX_STEPS_PER_RUN) {
        this.host.log('warn', 'A block code run used too many steps and was stopped. Check for very long loops.');
        throw new WbAbort();
      }
      await this.execBlock(b, ctx);
      b = b.next?.block ?? null;
    }
  }

  // ─── Single block ───
  private async execBlock(b: WbBlock, ctx: WbRunCtx): Promise<void> {
    const t = b.type;
    const H = this.host;

    // ── Control ──
    if (t === 'wb_wait') {
      const secs = await this.evalNumber(this.input(b, 'T'), ctx, 1);
      await H.wait(Math.max(0, Math.min(3600, secs)));
      if (!ctx.active()) throw new WbAbort();
      return;
    }
    if (t === 'wb_if') {
      if (await this.condAsync(this.input(b, 'COND'), ctx)) await this.runStack(this.input(b, 'SUBSTACK'), ctx);
      return;
    }
    if (t === 'wb_if_else') {
      if (await this.condAsync(this.input(b, 'COND'), ctx)) await this.runStack(this.input(b, 'SUBSTACK'), ctx);
      else await this.runStack(this.input(b, 'SUBSTACK2'), ctx);
      return;
    }
    if (t === 'wb_repeat') {
      const nRaw = await this.evalNumber(this.input(b, 'N'), ctx, 0);
      const n = Math.max(0, Math.min(100_000, Math.round(nRaw)));
      const body = this.input(b, 'SUBSTACK');
      if (!body) return;
      for (let i = 0; i < n; i++) {
        ctx.steps.n += 10;
        if (ctx.steps.n > MAX_STEPS_PER_RUN) throw new WbAbort();
        await this.runStack(body, ctx);
      }
      return;
    }
    if (t === 'wb_loop_while') {
      const body = this.input(b, 'SUBSTACK');
      for (let i = 0; i < MAX_LOOP_ITER; i++) {
        if (!(await this.condAsync(this.input(b, 'COND'), ctx))) return;
        ctx.steps.n += 10;
        if (ctx.steps.n > MAX_STEPS_PER_RUN) throw new WbAbort();
        if (body) await this.runStack(body, ctx);
      }
      this.host.log('warn', 'A repeat-while loop ran too long and was stopped.');
      return;
    }
    if (t === 'wb_loop_forever') {
      const body = this.input(b, 'SUBSTACK');
      for (let i = 0; i < MAX_LOOP_ITER; i++) {
        ctx.steps.n += 10;
        if (ctx.steps.n > MAX_STEPS_PER_RUN) throw new WbAbort();
        if (body) await this.runStack(body, ctx);
      }
      this.host.log('warn', 'A forever loop ran too long and was stopped.');
      return;
    }
    if (t === 'wb_repeat_every') {
      // Legacy compat: register a recurring timer for this substack.
      const secs = Math.max(0.05, await this.evalNumber(this.input(b, 'SECONDS'), ctx, 2));
      H.act('wb_repeat_every', { seconds: secs, block: this.input(b, 'SUBSTACK') }, ctx);
      return;
    }

    // ── Custom rules ──
    if (t === 'wb_rule_call') {
      const name = this.field(b, 'NAME');
      await this.callRule(name, ctx);
      return;
    }
    if (t === 'wb_tell_object') {
      const targetName = this.field(b, 'NAME');
      const ruleName = this.field(b, 'RULE');
      const targetId = H.findPartByName(targetName);
      if (!targetId) {
        H.log('warn', `tell object: no object named "${targetName}"`);
        return;
      }
      const sub: WbRunCtx = { ...ctx, partId: targetId, depth: ctx.depth + 1 };
      await this.callRule(ruleName, sub);
      return;
    }

    // ── Variables ──
    if (t === 'wb_set_global_var') {
      const name = this.field(b, 'NAME');
      H.setGlobal(name, await this.val(this.input(b, 'VALUE'), ctx, 0));
      return;
    }
    if (t === 'wb_change_global_var') {
      const delta = await this.evalNumber(this.input(b, 'N'), ctx, 0);
      this.applyChange(
        this.field(b, 'NAME'), this.field(b, 'MODE'),
        delta,
        (n, v) => H.setGlobal(n, v),
        () => H.getGlobal(this.field(b, 'NAME')),
      );
      return;
    }
    if (t === 'wb_set_object_var') {
      const partId = this.resolveTarget(b, ctx);
      if (partId) H.setObjectVar(partId, this.field(b, 'NAME'), await this.val(this.input(b, 'VALUE'), ctx, 0));
      return;
    }
    if (t === 'wb_change_object_var') {
      const partId = this.resolveTarget(b, ctx);
      const name = this.field(b, 'NAME');
      const delta = await this.evalNumber(this.input(b, 'N'), ctx, 0);
      if (partId) {
        this.applyChange(
          name, this.field(b, 'MODE'),
          delta,
          (n, v) => H.setObjectVar(partId, n, v),
          () => H.getObjectVar(partId, name),
        );
      }
      return;
    }
    if (t === 'wb_set_player_var') {
      const players = this.resolvePlayers(b, ctx);
      const name = this.field(b, 'NAME');
      const v = await this.val(this.input(b, 'VALUE'), ctx, 0);
      for (const p of players) H.setPlayerVar(p, name, v);
      return;
    }
    if (t === 'wb_change_player_var') {
      const players = this.resolvePlayers(b, ctx);
      const name = this.field(b, 'NAME');
      const delta = await this.evalNumber(this.input(b, 'N'), ctx, 0);
      const mode = this.field(b, 'MODE');
      for (const p of players) {
        this.applyChange(name, mode, delta, (n, v) => H.setPlayerVar(p, n, v), () => H.getPlayerVar(p, name));
      }
      return;
    }

    // ── Everything else is a host action: gather fields + evaluated inputs ──
    const p: Record<string, any> = { ...b.fields };
    const inputs = b.inputs || {};
    for (const key of Object.keys(inputs)) {
      p[key] = await this.val(inputs[key], ctx, 0);
    }
    // resolve targets into concrete ids
    if ('TARGET' in p) {
      const partId = this.resolveTarget(b, ctx);
      if (!partId) return; // missing target object: skip silently (matches legacy)
      p.partId = partId;
    }
    if ('PTARGET' in p) {
      p.players = this.resolvePlayers(b, ctx);
      p.player = p.players.length === 1 ? p.players[0] : null;
    }
    if (t === 'wb_show_message' || t === 'wb_show_name' || t === 'wb_play_sound') {
      if (typeof p.TEXT === 'string') p.text = p.TEXT;
    }
    H.act(t, p, ctx);
  }

  private applyChange(name: string, mode: string, delta: number, set: (n: string, v: WbValue) => void, get: () => WbValue | undefined) {
    const cur = get();
    const curNum = typeof cur === 'number' ? cur : Number(cur) || 0;
    if (mode === 'multiply') set(name, curNum * (delta || 0));
    else if (mode === 'subtract') set(name, curNum - delta);
    else set(name, curNum + delta);
  }

  private async callRule(name: string, ctx: WbRunCtx): Promise<void> {
    if (ctx.depth >= MAX_RULE_DEPTH) {
      this.host.log('warn', `Custom rule "${name}" called itself too many times and was stopped.`);
      return;
    }
    const rule = (this.hats.get('rule:' + name) || [])[0];
    if (!rule) {
      this.host.log('warn', `No custom rule named "${name}"`);
      return;
    }
    const body = rule.next?.block ?? this.input(rule, 'SUBSTACK');
    if (body) await this.runStack(body, ctx);
  }

  // ─── Resolution helpers ───
  /** Resolve an object TARGET dropdown ('self' | 'named') to a partId. */
  private resolveTarget(b: WbBlock, ctx: WbRunCtx): string | null {
    const mode = this.field(b, 'TARGET');
    if (mode === 'named') {
      const name = this.field(b, 'NAME');
      const id = this.host.findPartByName(name);
      if (!id) {
        this.host.log('warn', `No object named "${name}"`);
        return null;
      }
      return id;
    }
    if (!ctx.partId) {
      this.host.log('warn', 'this object is not available in game code; use "object named".');
      return null;
    }
    return ctx.partId;
  }

  /** Resolve a player PTARGET dropdown to a list of usernames. */
  private resolvePlayers(b: WbBlock, ctx: WbRunCtx): string[] {
    const mode = this.field(b, 'PTARGET');
    if (mode === 'everyone') return this.host.playerNames();
    if (mode === 'random') {
      const r = this.host.randomPlayer();
      return r ? [r] : [];
    }
    if (mode === 'named') {
      const name = this.field(b, 'PNAME');
      return name && this.host.playerNames().includes(name) ? [name] : [];
    }
    // triggering
    const p = ctx.triggeringPlayer ?? this.host.localPlayer();
    return p ? [p] : [];
  }

  // ─── Value evaluation ───
  private async evalValue(b: WbBlock | null, ctx: WbRunCtx): Promise<WbValue> {
    if (!b) return 0;
    if (!ctx.active()) throw new WbAbort();
    ctx.steps.n++;
    if (ctx.steps.n > MAX_STEPS_PER_RUN) throw new WbAbort();
    const t = b.type;
    const H = this.host;

    // ── Custom reporters ──
    if (t === 'wb_get_global_var') {
      const v = H.getGlobal(this.field(b, 'NAME'));
      return v === undefined ? 0 : v;
    }
    if (t === 'wb_get_object_var') {
      const partId = this.resolveTarget(b, ctx);
      if (!partId) return 0;
      const v = H.getObjectVar(partId, this.field(b, 'NAME'));
      return v === undefined ? 0 : v;
    }
    if (t === 'wb_get_player_var') {
      const players = this.resolvePlayers(b, ctx);
      if (players.length === 0) return 0;
      const v = H.getPlayerVar(players[0], this.field(b, 'NAME'));
      return v === undefined ? 0 : v;
    }
    if (t === 'wb_player_triggering') return ctx.triggeringPlayer ?? H.localPlayer();
    if (t === 'wb_chat_message') return ctx.chatMessage ?? '';
    if (t === 'wb_player_named') return this.field(b, 'NAME');
    if (t === 'wb_random_player') return H.randomPlayer() ?? '';
    if (t === 'wb_player_count') return H.playerCount();
    if (t === 'wb_get_object_pos') {
      const partId = this.resolveTarget(b, ctx);
      if (!partId) return 0;
      const pos = H.getPartPos(partId);
      return pos[this.field(b, 'AXIS') as 'x' | 'y' | 'z'] ?? 0;
    }
    if (t === 'wb_get_player_pos') {
      const players = this.resolvePlayers(b, ctx);
      if (players.length === 0) return 0;
      const pos = H.getPlayerPos(players[0]);
      return pos[this.field(b, 'AXIS') as 'x' | 'y' | 'z'] ?? 0;
    }
    if (t === 'wb_get_player_health') {
      const players = this.resolvePlayers(b, ctx);
      return players.length ? H.getPlayerHealth(players[0]) : 0;
    }
    if (t === 'wb_get_time') return H.timeOfDay();
    if (t === 'wb_get_weather') return H.weather();
    if (t === 'wb_clamp') {
      const x = await this.evalNumber(this.input(b, 'X'), ctx);
      const min = await this.evalNumber(this.input(b, 'MIN'), ctx);
      const max = await this.evalNumber(this.input(b, 'MAX'), ctx);
      return Math.min(Math.max(x, min), max);
    }

    // ── Standard math blocks ──
    if (t === 'math_number') return Number(this.field(b, 'NUM')) || 0;
    if (t === 'math_arithmetic') {
      const a = await this.evalNumber(this.input(b, 'A'), ctx);
      const c = await this.evalNumber(this.input(b, 'B'), ctx);
      switch (this.field(b, 'OP')) {
        case 'MINUS': return a - c;
        case 'MULTIPLY': return a * c;
        case 'DIVIDE': return c === 0 ? 0 : a / c;
        case 'POWER': return Math.pow(a, c);
        default: return a + c;
      }
    }
    if (t === 'math_modulo') {
      const a = await this.evalNumber(this.input(b, 'DIVIDEND'), ctx);
      const d = await this.evalNumber(this.input(b, 'DIVISOR'), ctx);
      return d === 0 ? 0 : a % d;
    }
    if (t === 'math_round') {
      const a = await this.evalNumber(this.input(b, 'NUM'), ctx);
      switch (this.field(b, 'OP')) {
        case 'CEILING': return Math.ceil(a);
        case 'FLOORING': case 'FLOOR': return Math.floor(a);
        default: return Math.round(a);
      }
    }
    if (t === 'math_single') {
      const a = await this.evalNumber(this.input(b, 'NUM'), ctx);
      switch (this.field(b, 'OP')) {
        case 'ROOT': return a < 0 ? 0 : Math.sqrt(a);
        case 'ABS': return Math.abs(a);
        case 'NEG': return -a;
        case 'LN': return a <= 0 ? 0 : Math.log(a);
        case 'LOG10': return a <= 0 ? 0 : Math.log10(a);
        case 'EXP': return Math.exp(a);
        case 'POW10': return Math.pow(10, a);
        default: return a;
      }
    }
    if (t === 'math_trig') {
      // Blockly trig works in DEGREES - match that exactly.
      const deg = await this.evalNumber(this.input(b, 'NUM'), ctx);
      const rad = (deg * Math.PI) / 180;
      switch (this.field(b, 'OP')) {
        case 'SIN': return Math.sin(rad);
        case 'COS': return Math.cos(rad);
        case 'TAN': return Math.tan(rad);
        case 'ASIN': return (Math.asin(Math.max(-1, Math.min(1, deg))) * 180) / Math.PI;
        case 'ACOS': return (Math.acos(Math.max(-1, Math.min(1, deg))) * 180) / Math.PI;
        case 'ATAN': return (Math.atan(deg) * 180) / Math.PI;
        default: return 0;
      }
    }
    if (t === 'math_constant') {
      switch (this.field(b, 'CONSTANT')) {
        case 'PI': return Math.PI;
        case 'E': return Math.E;
        case 'GOLDEN_RATIO': return (1 + Math.sqrt(5)) / 2;
        case 'SQRT2': return Math.SQRT2;
        case 'SQRT1_2': return Math.SQRT1_2;
        case 'INFINITY': return Infinity;
        default: return 0;
      }
    }
    if (t === 'math_random_int') {
      const lo = await this.evalNumber(this.input(b, 'FROM'), ctx);
      const hi = await this.evalNumber(this.input(b, 'TO'), ctx);
      const min = Math.ceil(Math.min(lo, hi));
      const max = Math.floor(Math.max(lo, hi));
      return Math.floor(min + Math.random() * (max - min + 1));
    }
    if (t === 'math_random_float') return Math.random();
    if (t === 'math_number_property') {
      const a = await this.evalNumber(this.input(b, 'NUMBER_TO_CHECK'), ctx);
      const prop = this.field(b, 'PROPERTY');
      if (prop === 'EVEN') return a % 2 === 0;
      if (prop === 'ODD') return Math.abs(a % 2) === 1;
      if (prop === 'WHOLE') return Number.isInteger(a);
      if (prop === 'POSITIVE') return a > 0;
      if (prop === 'NEGATIVE') return a < 0;
      if (prop === 'DIVISIBLE_BY') {
        const d = await this.evalNumber(this.input(b, 'DIVISOR'), ctx);
        return d !== 0 && a % d === 0;
      }
      if (prop === 'PRIME') {
        if (a < 2 || !Number.isInteger(a)) return false;
        for (let i = 2; i * i <= a; i++) if (a % i === 0) return false;
        return true;
      }
      return false;
    }

    // ── Standard logic blocks ──
    if (t === 'logic_boolean') return this.field(b, 'BOOL') === 'TRUE';
    if (t === 'logic_compare') {
      const a = await this.evalValue(this.input(b, 'A'), ctx);
      const c = await this.evalValue(this.input(b, 'B'), ctx);
      const na = typeof a === 'number' ? a : Number(a);
      const nc = typeof c === 'number' ? c : Number(c);
      const bothNumeric = (typeof a === 'number' || !isNaN(na) && String(a).trim() !== '') && (typeof c === 'number' || !isNaN(nc) && String(c).trim() !== '');
      switch (this.field(b, 'OP')) {
        case 'NEQ': return bothNumeric ? na !== nc : a != c;
        case 'LT': return bothNumeric ? na < nc : String(a) < String(c);
        case 'LTE': return bothNumeric ? na <= nc : String(a) <= String(c);
        case 'GT': return bothNumeric ? na > nc : String(a) > String(c);
        case 'GTE': return bothNumeric ? na >= nc : String(a) >= String(c);
        default: return bothNumeric ? na === nc : a == c;
      }
    }
    if (t === 'logic_operation') {
      const op = this.field(b, 'OP');
      const a = await this.condValue(this.input(b, 'A'), ctx);
      if (op === 'AND') return a && (await this.condValue(this.input(b, 'B'), ctx));
      return a || (await this.condValue(this.input(b, 'B'), ctx));
    }
    if (t === 'logic_negate') return !(await this.condValue(this.input(b, 'BOOL'), ctx));

    // ── Standard text blocks ──
    if (t === 'text') return String(this.field(b, 'TEXT') ?? '');
    if (t === 'text_join') {
      const inputs = b.inputs || {};
      const parts: string[] = [];
      for (const key of Object.keys(inputs).sort()) {
        if (!key.startsWith('ADD')) continue;
        const v = await this.val(inputs[key], ctx, '');
        parts.push(String(v));
      }
      return parts.join('');
    }

    // Unknown block type: treat as 0 (forward compatibility with new blocks)
    return 0;
  }

  // ─── Small sync wrappers (fields + simple inputs) ───
  /** Field value (dropdowns, inputs, numbers, colours) with a fallback. */
  private field(b: WbBlock, name: string, fallback: any = ''): any {
    return b.fields?.[name] !== undefined && b.fields?.[name] !== null ? b.fields[name] : fallback;
  }

  /** The real block behind an input socket (shadow used only as fallback). */
  private input(b: WbBlock, name: string): WbBlock | null {
    const slot = b.inputs?.[name];
    if (!slot) return null;
    return slot.block ?? slot.shadow ?? null;
  }

  /** Coerce either a raw block or a serialized input slot into a block. */
  private toBlock(x: WbBlock | { block?: WbBlock; shadow?: WbBlock } | null | undefined): WbBlock | null {
    if (!x) return null;
    if ((x as WbBlock).type) return x as WbBlock;
    const slot = x as { block?: WbBlock; shadow?: WbBlock };
    return slot.block ?? slot.shadow ?? null;
  }

  /** Evaluate a value input (accepts a raw block OR a serialized slot). */
  private async val(x: WbBlock | { block?: WbBlock; shadow?: WbBlock } | null | undefined, ctx: WbRunCtx, fallback: WbValue): Promise<WbValue> {
    const blk = this.toBlock(x);
    if (!blk) return fallback;
    return this.evalValue(blk, ctx);
  }

  private async evalNumber(x: WbBlock | { block?: WbBlock; shadow?: WbBlock } | null | undefined, ctx: WbRunCtx, fallback = 0): Promise<number> {
    const v = await this.val(x, ctx, fallback);
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  /** num(): kept for potential sync fast paths in hosts. */
  private num(slot: { block?: WbBlock; shadow?: WbBlock } | undefined, ctx: WbRunCtx, fallback: number): number {
    const b = slot?.block ?? slot?.shadow;
    if (!b) return fallback;
    if (b.type === 'math_number') return Number(b.fields?.NUM) || fallback;
    void ctx;
    return fallback;
  }

  /** Evaluate something as a condition (async - reporters may need awaits). */
  private async condValue(x: WbBlock | { block?: WbBlock; shadow?: WbBlock } | null | undefined, ctx: WbRunCtx): Promise<boolean> {
    const v = await this.val(x, ctx, false);
    return typeof v === 'boolean' ? v : Boolean(v);
  }

  /** Async condition evaluation used by if / if-else / repeat-while. */
  private async condAsync(x: WbBlock | { block?: WbBlock; shadow?: WbBlock } | null | undefined, ctx: WbRunCtx): Promise<boolean> {
    return this.condValue(x, ctx);
  }

  /** Public async condition (used by the runtime's polling triggers). */
  async evalCond(b: WbBlock | null, ctx: WbRunCtx): Promise<boolean> {
    if (!b) return false;
    const v = await this.evalValue(b, ctx);
    return typeof v === 'boolean' ? v : Boolean(v);
  }

  /** Public async value (used by the runtime for trigger params). */
  async valueOf(x: WbBlock | { block?: WbBlock; shadow?: WbBlock } | null | undefined, ctx: WbRunCtx, fallback: WbValue): Promise<WbValue> {
    return this.val(x, ctx, fallback);
  }

  /** Public sync field getter for runtime polling. */
  getField(b: WbBlock, name: string, fallback: any = ''): any {
    return this.field(b, name, fallback);
  }

  /** Public input getter for runtime polling. */
  getInput(b: WbBlock, name: string): WbBlock | null {
    return this.input(b, name);
  }
}
