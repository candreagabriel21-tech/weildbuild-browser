// ═══════════════════════════════════════════════════════════════════
// WeildBuild Block Code - Client runtime (v2.0)
// ═══════════════════════════════════════════════════════════════════
// The local-authority runtime: schedules every event, polls triggers,
// and executes block code through the shared interpreter. Used by
// studio Test Play and singleplayer published games. Multiplayer
// games run the SAME interpreter on the game host server instead -
// this file never runs in multiplayer (clients just apply server ops).

import { useStudioStore, isPart, StudioPart, PartType, clampPartSizeValue } from '../studio-store';
import { playSound, playCue } from '../sounds';
import { WbInterpreter, WbHost, WbRunCtx, WbValue, WbBlock, WbState } from './interpreter';
import { convertLegacyRules, parseBlockCode, type LegacyRule } from './convert-legacy';

interface TimerEntry {
  key: string;
  seconds: number;
  repeat: 'every' | 'once';
  elapsed: number;
  fired: boolean;
  hat?: WbBlock;         // timer hat (per-object / game)
  partId?: string;
  block?: WbBlock;       // legacy wb_repeat_every substack
}

interface GlideEntry {
  partId: string;
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  duration: number;
  elapsed: number;
}

interface NameLabel {
  partId: string;
  text: string;
  color: string;
  fontSize: number;
  startTime: number;
  duration: number;
}

const EXPLOSION_PRESETS: Record<string, { radius: number; pressure: number }> = {
  small: { radius: 8, pressure: 400_000 },
  medium: { radius: 14, pressure: 500_000 },
  large: { radius: 22, pressure: 650_000 },
  huge: { radius: 40, pressure: 900_000 },
};

class WbClientRuntime implements WbHost {
  private interp = new WbInterpreter(this, new Map());
  private hats = new Map<string, WbBlock[]>();
  private running = false;
  private runId = 0;
  private timers: TimerEntry[] = [];
  private varSnapshots = new Map<string, WbValue>();
  private objVarSnapshots = new Map<string, Map<string, WbValue>>();
  private lastWeather = '';
  private lastTime = -1;
  private pollAcc = 0;
  private slowAcc = 0;
  private createdFired = new Set<string>();
  private pendingCreated: string[] = [];
  private coinFired = new Set<string>();
  private playerVars = new Map<string, Map<string, WbValue>>();
  private remoteNames: string[] = [];
  private localPlayerName = 'Player';
  private glides: GlideEntry[] = [];
  private fadingEffects = new Map<string, { partId: string; fadeDuration: number; elapsed: number; startOpacity: number; startSize: number; startBrightness?: number; startRange?: number }>();
  private nameLabels = new Map<string, NameLabel>();
  private destroyingDepth = 0;
  private propertyFiredAt = new Map<string, number>();
  private frameId: number | null = null;
  private lastFrame = 0;

  // ─── Lifecycle ───

  start() {
    if (this.running) return;
    this.running = true;
    this.runId++;
    this.hats.clear();
    this.timers = [];
    this.createdFired.clear();
    this.pendingCreated = [];
    this.coinFired.clear();
    this.glides = [];
    this.fadingEffects.clear();
    this.nameLabels.clear();
    this.varSnapshots.clear();
    this.objVarSnapshots.clear();

    const s = useStudioStore.getState();

    // Load per-part code (new blockCode first, legacy rules converted)
    s.objects.forEach((obj) => {
      if (!isPart(obj)) return;
      const part = obj as StudioPart;
      let state: WbState | null = parseBlockCode(part.blockCode);
      if (!state && (part.rules || []).length > 0) {
        state = convertLegacyRules(part.rules as unknown as LegacyRule[]);
      }
      if (state) this.indexState(state, part.id);
    });

    // Load game code
    const gameState = parseBlockCode(s.gameCode);
    if (gameState) this.indexState(gameState, undefined);

    // Snapshot current variables for change detection
    for (const [name, value] of Object.entries(s.globalVariables)) {
      this.varSnapshots.set(name, value as WbValue);
    }
    s.objects.forEach((obj) => {
      if (!isPart(obj) || !obj.objectVariables) return;
      const snap = new Map<string, WbValue>();
      for (const [name, value] of Object.entries(obj.objectVariables)) {
        snap.set(name, value as WbValue);
      }
      this.objVarSnapshots.set(obj.id, snap);
    });

    this.lastWeather = s.worldSettings.weatherType;
    this.lastTime = s.worldSettings.timeOfDay;

    // Register timer hats
    for (const kind of ['wb_obj_on_timer', 'wb_game_on_timer']) {
      for (const hat of this.hats.get(kind) || []) {
        const seconds = Math.max(0.05, Number(hat.inputs?.SECONDS?.shadow?.fields?.NUM) || Number(hat.inputs?.SECONDS?.block?.fields?.NUM) || 2);
        this.timers.push({ key: `hat:${hat.id || Math.random()}`, seconds, repeat: hat.fields?.TIMER_MODE === 'once after' ? 'once' : 'every', elapsed: 0, fired: false, hat, partId: (hat as any).__partId });
      }
    }

    // Fire when_created for all existing parts
    s.objects.forEach((obj) => {
      if (isPart(obj)) {
        this.fireForPart('wb_obj_when_created', obj.id);
        this.createdFired.add(obj.id);
      }
    });

    // Game start + local player join
    void this.interp.fire('wb_game_when_started', { active: () => this.running && this.runId === this.currentRunId() });
    this.playerJoined(this.localPlayerName);

    this.lastFrame = performance.now();
    this.update();
  }

  stop() {
    this.running = false;
    this.runId++;
    if (this.frameId !== null) {
      cancelAnimationFrame(this.frameId);
      this.frameId = null;
    }
    this.timers = [];
    this.glides = [];
    this.fadingEffects.clear();
    useStudioStore.getState().clearScreenMessages();
  }

  private currentRunId() { return this.runId; }

  setLocalPlayer(name: string) { if (name) this.localPlayerName = name; }
  setRemotePlayers(names: string[]) { this.remoteNames = names.slice(); }

  // ─── Indexing ───

  private indexState(state: WbState, partId: string | undefined) {
    for (const block of state.blocks.blocks) {
      (block as any).__partId = partId;
      if (block.type === 'wb_rule_define') {
        const name = 'rule:' + (block.fields?.NAME || '');
        const list = this.hats.get(name) || [];
        list.push(block);
        this.hats.set(name, list);
      } else {
        const list = this.hats.get(block.type) || [];
        list.push(block);
        this.hats.set(block.type, list);
      }
    }
  }

  /** Fire every hat of a kind that belongs to a given part. */
  private fireForPart(kind: string, partId: string, base: Partial<WbRunCtx> = {}) {
    for (const hat of this.hats.get(kind) || []) {
      if ((hat as any).__partId !== partId) continue;
      void this.interp.runHat(hat, { partId, active: () => this.running && this.runId === this.currentRunId(), ...base });
    }
  }

  // ─── External event hooks (called from the UI) ───

  handleClick(partId: string) {
    if (!this.running) return;
    this.fireForPart('wb_obj_when_clicked', partId, { triggeringPlayer: this.localPlayerName });
  }

  handleTouch(partId: string, touchType: 'player' | 'parts' | 'any') {
    if (!this.running) return;
    for (const hat of this.hats.get('wb_obj_when_touched') || []) {
      if ((hat as any).__partId !== partId) continue;
      const want = hat.fields?.TOUCH || 'any';
      if (want !== 'any' && want !== touchType) continue;
      void this.interp.runHat(hat, { partId, triggeringPlayer: this.localPlayerName, active: () => this.running && this.runId === this.currentRunId() });
    }
  }

  handleDestroyed(partId: string) {
    if (!this.running) return;
    if (this.destroyingDepth > 3) return;
    this.destroyingDepth++;
    try {
      this.fireForPart('wb_obj_when_destroyed', partId);
    } finally {
      this.destroyingDepth--;
    }
    this.createdFired.delete(partId);
  }

  handlePropertyChanged(partId: string, property: string) {
    if (!this.running) return;
    const key = `${partId}::${property}`;
    const now = performance.now();
    if (now - (this.propertyFiredAt.get(key) ?? -Infinity) < 150) return;
    this.propertyFiredAt.set(key, now);
    for (const hat of this.hats.get('wb_obj_when_property_changed') || []) {
      if ((hat as any).__partId !== partId) continue;
      const want = hat.fields?.PROPERTY || 'any';
      if (want !== 'any' && want !== property) continue;
      void this.interp.runHat(hat, { partId, active: () => this.running && this.runId === this.currentRunId() });
    }
  }

  // ─── Game events (player join / leave / chat) ───

  playerJoined(username: string) {
    const active = () => this.running && this.runId === this.currentRunId();
    void this.interp.fire('wb_game_player_joins', { triggeringPlayer: username, active });
    void this.interp.fire('wb_game_player_joins_named', { triggeringPlayer: username, active }, (hat) =>
      (hat.fields?.NAME || '').trim().toLowerCase() === (username || '').trim().toLowerCase());
  }

  playerLeft(username: string) {
    const active = () => this.running && this.runId === this.currentRunId();
    void this.interp.fire('wb_game_player_leaves', { triggeringPlayer: username, active });
    void this.interp.fire('wb_game_player_leaves_named', { triggeringPlayer: username, active }, (hat) =>
      (hat.fields?.NAME || '').trim().toLowerCase() === (username || '').trim().toLowerCase());
  }

  playerChat(username: string, message: string) {
    const active = () => this.running && this.runId === this.currentRunId();
    void this.interp.fire('wb_game_player_chats', { triggeringPlayer: username, chatMessage: message, active });
    void this.interp.fire('wb_game_player_chats_message', { triggeringPlayer: username, chatMessage: message, active }, (hat) =>
      (hat.fields?.MESSAGE || '').trim().toLowerCase() === (message || '').trim().toLowerCase());
  }

  // ─── Main loop ───

  private update = () => {
    if (!this.running) return;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    const s = useStudioStore.getState();

    // Fire when_created for parts created by code since last frame
    if (this.pendingCreated.length > 0) {
      const created = this.pendingCreated.splice(0);
      for (const id of created) {
        if (!this.createdFired.has(id) && s.objects.has(id)) {
          this.createdFired.add(id);
          this.fireForPart('wb_obj_when_created', id);
        }
      }
    }

    // Timers
    for (let i = this.timers.length - 1; i >= 0; i--) {
      const t = this.timers[i];
      if (t.hat && t.partId && !s.objects.has(t.partId)) { this.timers.splice(i, 1); continue; }
      t.elapsed += dt;
      if (t.elapsed >= t.seconds) {
        t.elapsed -= t.seconds;
        if (t.repeat === 'once' && t.fired) { this.timers.splice(i, 1); continue; }
        t.fired = true;
        if (t.hat) {
          void this.interp.runHat(t.hat, { partId: t.partId, active: () => this.running && this.runId === this.currentRunId() });
        } else if (t.block) {
          void this.interp.runHat(t.block, { partId: t.partId, active: () => this.running && this.runId === this.currentRunId() } as any);
        }
        if (t.repeat === 'once') this.timers.splice(i, 1);
      }
    }

    // Fast poll: variable triggers (0.5s)
    this.pollAcc += dt;
    if (this.pollAcc >= 0.5) {
      this.pollAcc = 0;
      this.pollVariableTriggers(s);
    }

    // Slow poll: conditions + coin flips (1s)
    this.slowAcc += dt;
    if (this.slowAcc >= 1) {
      this.slowAcc = 0;
      this.pollConditionTriggers(s);
    }

    // Weather / time change events
    const currentWeather = s.worldSettings.weatherType;
    if (currentWeather !== this.lastWeather) {
      this.lastWeather = currentWeather;
      for (const hat of this.hats.get('wb_obj_when_weather_is') || []) {
        if ((hat.fields?.WEATHER || 'rain') === currentWeather) {
          void this.interp.runHat(hat, { partId: (hat as any).__partId, active: () => this.running && this.runId === this.currentRunId() });
        }
      }
    }
    const currentTime = s.worldSettings.timeOfDay;
    if (currentTime !== this.lastTime) {
      this.lastTime = currentTime;
      for (const hat of this.hats.get('wb_obj_when_time_exact') || []) {
        if (this.timeMatchesExact(hat, currentTime)) {
          void this.interp.runHat(hat, { partId: (hat as any).__partId, active: () => this.running && this.runId === this.currentRunId() });
        }
      }
      for (const hat of this.hats.get('wb_obj_when_time_period') || []) {
        if (this.timeInPeriod(currentTime, hat.fields?.PERIOD || 'noon')) {
          void this.interp.runHat(hat, { partId: (hat as any).__partId, active: () => this.running && this.runId === this.currentRunId() });
        }
      }
    }

    // Glides (smooth tween to a target position)
    for (let i = this.glides.length - 1; i >= 0; i--) {
      const g = this.glides[i];
      const part = s.objects.get(g.partId);
      if (!part || !isPart(part)) { this.glides.splice(i, 1); continue; }
      g.elapsed += dt;
      const alpha = Math.min(1, g.elapsed / Math.max(0.01, g.duration));
      const eased = alpha * alpha * (3 - 2 * alpha); // smoothstep
      s.updateObject(g.partId, {
        position: {
          x: g.from.x + (g.to.x - g.from.x) * eased,
          y: g.from.y + (g.to.y - g.from.y) * eased,
          z: g.from.z + (g.to.z - g.from.z) * eased,
        },
      });
      if (alpha >= 1) this.glides.splice(i, 1);
    }

    // Fading effects (ported from the classic engine 1:1)
    this.updateFadingEffects(dt);

    // Expire screen messages + name labels
    const expired = s.screenMessages.filter((m) => (performance.now() - m.startTime) / 1000 >= m.duration);
    for (const m of expired) s.removeScreenMessage(m.id);
    for (const [id, label] of this.nameLabels) {
      if (label.duration > 0 && (now - label.startTime) / 1000 >= label.duration) this.nameLabels.delete(id);
    }

    this.frameId = requestAnimationFrame(this.update);
  };

  // ─── Trigger polling (ported semantics) ───

  private pollVariableTriggers(s: ReturnType<typeof useStudioStore.getState>) {
    const currentVars = s.globalVariables as Record<string, WbValue>;
    const changed = new Set<string>();
    for (const [name, value] of Object.entries(currentVars)) {
      if (this.varSnapshots.get(name) !== value) {
        changed.add(name);
        this.varSnapshots.set(name, value);
      }
    }
    for (const [name] of this.varSnapshots) {
      if (!(name in currentVars)) { changed.add(name); this.varSnapshots.delete(name); }
    }

    for (const hat of this.hats.get('wb_obj_when_var_changes') || []) {
      const scope = hat.fields?.SCOPE === 'object' ? 'object' : 'global';
      const name = hat.fields?.NAME || '';
      const partId = (hat as any).__partId;
      if (scope === 'global' && changed.has(name)) {
        void this.interp.runHat(hat, { partId, active: () => this.running && this.runId === this.currentRunId() });
      }
    }
    for (const hat of this.hats.get('wb_game_when_var_changes') || []) {
      if (changed.has(hat.fields?.NAME || '')) {
        void this.interp.runHat(hat, { active: () => this.running && this.runId === this.currentRunId() });
      }
    }
    for (const hat of this.hats.get('wb_obj_when_var_equals') || []) {
      const scope = hat.fields?.SCOPE === 'object' ? 'object' : 'global';
      const name = hat.fields?.NAME || '';
      const partId = (hat as any).__partId;
      const target = hat.inputs?.VALUE?.block ?? hat.inputs?.VALUE?.shadow;
      const targetVal = target?.fields?.NUM ?? target?.fields?.TEXT ?? 0;
      const current = scope === 'object'
        ? ((s.objects.get(partId) as StudioPart | undefined)?.objectVariables as any)?.[name]
        : currentVars[name];
      if (current !== undefined && String(current) === String(targetVal)) {
        void this.interp.runHat(hat, { partId, active: () => this.running && this.runId === this.currentRunId() });
      }
    }
    for (const hat of this.hats.get('wb_game_when_var_equals') || []) {
      const name = hat.fields?.NAME || '';
      const target = hat.inputs?.VALUE?.block ?? hat.inputs?.VALUE?.shadow;
      const targetVal = target?.fields?.NUM ?? target?.fields?.TEXT ?? 0;
      const current = currentVars[name];
      if (current !== undefined && String(current) === String(targetVal)) {
        void this.interp.runHat(hat, { active: () => this.running && this.runId === this.currentRunId() });
      }
    }
  }

  private pollConditionTriggers(s: ReturnType<typeof useStudioStore.getState>) {
    for (const hat of this.hats.get('wb_obj_when_condition') || []) {
      const partId = (hat as any).__partId;
      const part = s.objects.get(partId);
      if (part && isPart(part) && this.evaluateCondition(part, hat.fields?.CONDITION || 'anchored', s)) {
        void this.interp.runHat(hat, { partId, active: () => this.running && this.runId === this.currentRunId() });
      }
    }
    for (const hat of this.hats.get('wb_obj_when_coinflip') || []) {
      const key = String(hat.id || Math.random());
      const chance = Number(hat.inputs?.CHANCE?.shadow?.fields?.NUM) || Number(hat.inputs?.CHANCE?.block?.fields?.NUM) || 50;
      const once = hat.fields?.REPEAT === 'once';
      if (once && this.coinFired.has(key)) continue;
      if (Math.random() * 100 < chance) {
        if (once) this.coinFired.add(key);
        void this.interp.runHat(hat, { partId: (hat as any).__partId, active: () => this.running && this.runId === this.currentRunId() });
      }
    }
  }

  private evaluateCondition(part: StudioPart, condition: string, s: ReturnType<typeof useStudioStore.getState>): boolean {
    switch (condition) {
      case 'anchored': return part.anchored;
      case 'canCollide': return part.canCollide;
      case 'hasEffect': return (part.effects || []).length > 0;
      case 'hasBodyMover': return part.bodyMovers.length > 0;
      case 'isWelded': return s.joints.some(j => j.enabled && (j.partAId === part.id || j.partBId === part.id) && j.type === 'Weld');
      case 'isRoped': return s.joints.some(j => j.enabled && (j.partAId === part.id || j.partBId === part.id) && j.type === 'Rope');
      case 'shapeBlock': return part.type === 'Block';
      case 'shapeSphere': return part.type === 'Sphere';
      case 'shapeCylinder': return part.type === 'Cylinder';
      case 'shapeWedge': return part.type === 'Wedge';
      default: return false;
    }
  }

  private timeMatchesExact(hat: WbBlock, timeOfDay: number): boolean {
    const target = String(hat.fields?.TIME || '12:00');
    const [h, m] = target.split(':').map(Number);
    if (!Number.isFinite(h)) return false;
    const targetHours = h + (Number.isFinite(m) ? m : 0) / 60;
    return Math.abs(timeOfDay - targetHours) < 0.5;
  }

  private timeInPeriod(time: number, period: string): boolean {
    switch (period) {
      case 'dawn': return time >= 5 && time < 7;
      case 'morning': return time >= 7 && time < 11;
      case 'noon': return time >= 11 && time < 13;
      case 'afternoon': return time >= 13 && time < 17;
      case 'dusk': return time >= 17 && time < 19;
      case 'evening': return time >= 19 && time < 22;
      case 'midnight': return time >= 22 || time < 5;
      default: return false;
    }
  }

  private updateFadingEffects(dt: number) {
    if (this.fadingEffects.size === 0) return;
    const s = useStudioStore.getState();
    const toRemove: string[] = [];
    for (const [effectId, fade] of this.fadingEffects.entries()) {
      fade.elapsed += dt;
      const progress = Math.min(fade.elapsed / fade.fadeDuration, 1);
      const opacity = fade.startOpacity * (1 - progress);
      const size = fade.startSize * (1 - progress);
      const part = s.objects.get(fade.partId);
      if (!part || !isPart(part)) { toRemove.push(effectId); continue; }
      const effect = (part.effects || []).find((e) => e.id === effectId);
      if (!effect) { toRemove.push(effectId); continue; }
      s.updateEffect(fade.partId, effectId, {
        opacity: Math.max(0, opacity),
        size: Math.max(0.01, size),
        ...(fade.startBrightness !== undefined ? { brightness: Math.max(0, fade.startBrightness * (1 - progress)) } : {}),
        ...(fade.startRange !== undefined ? { range: Math.max(0.01, fade.startRange * (1 - progress)) } : {}),
      });
      if (progress >= 1) {
        s.removeEffect(fade.partId, effectId);
        toRemove.push(effectId);
      }
    }
    for (const id of toRemove) this.fadingEffects.delete(id);
  }

  getNameLabels(): Array<{ partId: string; text: string; color: string; fontSize: number }> {
    const out: Array<{ partId: string; text: string; color: string; fontSize: number }> = [];
    for (const [partId, l] of this.nameLabels) out.push({ partId, text: l.text, color: l.color, fontSize: l.fontSize });
    return out;
  }

  // ═════════════════ WbHost implementation ═════════════════

  // ── Variables ──
  getGlobal(name: string) { return useStudioStore.getState().globalVariables[name] as WbValue | undefined; }
  setGlobal(name: string, v: WbValue) { useStudioStore.getState().setGlobalVariable(name, v as any); }
  getObjectVar(partId: string, name: string) {
    const p = useStudioStore.getState().objects.get(partId);
    return p && isPart(p) ? (p.objectVariables as any)?.[name] as WbValue | undefined : undefined;
  }
  setObjectVar(partId: string, name: string, v: WbValue) { useStudioStore.getState().setObjectVariable(partId, name, v as any); }
  getPlayerVar(username: string, name: string) { return this.playerVars.get(username)?.get(name); }
  setPlayerVar(username: string, name: string, v: WbValue) {
    let m = this.playerVars.get(username);
    if (!m) { m = new Map(); this.playerVars.set(username, m); }
    m.set(name, v);
  }

  // ── Lookups ──
  findPartByName(name: string): string | null {
    let found: string | null = null;
    useStudioStore.getState().objects.forEach((obj) => {
      if (isPart(obj) && obj.name === name && found === null) found = obj.id;
    });
    return found;
  }
  partExists(partId: string) { return useStudioStore.getState().objects.has(partId); }
  getPartPos(partId: string) {
    const p = useStudioStore.getState().objects.get(partId);
    return p && isPart(p) ? { ...p.position } : { x: 0, y: 0, z: 0 };
  }
  getPlayerPos(username: string) {
    const s = useStudioStore.getState();
    if (username === this.localPlayerName) return { ...s.playState.characterPosition };
    return { x: 0, y: 0, z: 0 };
  }
  getPlayerHealth(username: string) { return useStudioStore.getState().playState.characterHealth; }
  playerCount() { return 1 + this.remoteNames.length; }
  playerNames() { return [this.localPlayerName, ...this.remoteNames]; }
  localPlayer() { return this.localPlayerName; }
  randomPlayer() {
    const names = this.playerNames();
    return names[Math.floor(Math.random() * names.length)] ?? null;
  }
  timeOfDay() { return useStudioStore.getState().worldSettings.timeOfDay; }
  weather() { return useStudioStore.getState().worldSettings.weatherType; }

  wait(seconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  }

  log(level: 'info' | 'warn' | 'error', msg: string) {
    useStudioStore.getState().addConsoleMessage(level, `[Blocks] ${msg}`);
  }

  // ── Actions ──
  act(action: string, p: Record<string, any>, ctx: WbRunCtx): void {
    const s = useStudioStore.getState();
    const partId = p.partId as string | undefined;
    const part = partId ? s.objects.get(partId) : undefined;
    const partOk = !!part && isPart(part);
    const players: string[] = p.players || [];
    const forLocal = players.length === 0 || players.includes(this.localPlayerName);

    switch (action) {
      case 'wb_move': {
        if (!partOk) return;
        if (p.MODE === 'absolute') {
          s.updateObject(partId!, { position: { x: p.X || 0, y: p.Y || 0, z: p.Z || 0 } });
        } else {
          const pos = (part as StudioPart).position;
          s.updateObject(partId!, { position: { x: pos.x + (p.X || 0), y: pos.y + (p.Y || 0), z: pos.z + (p.Z || 0) } });
        }
        return;
      }
      case 'wb_rotate': {
        if (!partOk) return;
        const r = (part as StudioPart).rotation;
        s.updateObject(partId!, { rotation: { x: r.x + (p.X || 0), y: r.y + (p.Y || 0), z: r.z + (p.Z || 0) } });
        return;
      }
      case 'wb_resize': {
        if (!partOk) return;
        const sz = (part as StudioPart).size;
        const mode = p.MODE || 'absolute';
        const next = mode === 'absolute'
          ? { x: p.X || sz.x, y: p.Y || sz.y, z: p.Z || sz.z }
          : mode === 'multiply'
            ? { x: sz.x * (p.X || 1), y: sz.y * (p.Y || 1), z: sz.z * (p.Z || 1) }
            : { x: sz.x + (p.X || 0), y: sz.y + (p.Y || 0), z: sz.z + (p.Z || 0) };
        s.updateObject(partId!, { size: { x: clampPartSizeValue(next.x), y: clampPartSizeValue(next.y), z: clampPartSizeValue(next.z) } });
        return;
      }
      case 'wb_set_color': if (partOk) s.updateObject(partId!, { color: p.COLOR || '#ff6600' }); return;
      case 'wb_set_material': if (partOk) s.updateObject(partId!, { material: p.MATERIAL || 'Plastic' }); return;
      case 'wb_set_transparency': if (partOk) s.updateObject(partId!, { transparency: Math.max(0, Math.min(1, Number(p.N) || 0)) }); return;
      case 'wb_set_reflectance': if (partOk) s.updateObject(partId!, { reflectance: Math.max(0, Math.min(1, Number(p.N) || 0)) }); return;
      case 'wb_set_anchored': if (partOk) s.updateObject(partId!, { anchored: p.BOOL === 'true' }); return;
      case 'wb_set_can_collide': if (partOk) s.updateObject(partId!, { canCollide: p.BOOL === 'true' }); return;
      case 'wb_delete_part': if (partOk) s.removeObject(partId!); return;
      case 'wb_create_part':
      case 'wb_create_copy': {
        this.actCreate(action, p, ctx);
        return;
      }
      case 'wb_add_effect': {
        if (!partOk) return;
        const effect = p.EFFECT === 'Light' ? 'Light' : p.EFFECT === 'Smoke' ? 'Smoke' : 'Fire';
        s.addEffect(partId!, {
          id: `fx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          type: effect,
          color: p.COLOR || (effect === 'Light' ? '#ffeb3b' : effect === 'Smoke' ? '#666666' : '#ff6600'),
          size: Math.max(0.1, Number(p.SIZE) || 3),
          enabled: true,
          ...(effect === 'Light' ? { brightness: 2, range: (Number(p.SIZE) || 3) * 3 } : {}),
          ...(effect === 'Smoke' ? { opacity: 0.5 } : {}),
        });
        return;
      }
      case 'wb_remove_effect': {
        if (!partOk) return;
        const effect = p.EFFECT === 'Light' ? 'Light' : p.EFFECT === 'Smoke' ? 'Smoke' : 'Fire';
        const eff = ((part as StudioPart).effects || []).find((e) => e.type === effect && e.enabled);
        if (!eff) return;
        this.fadingEffects.set(eff.id, {
          partId: partId!,
          fadeDuration: Math.max(0.1, Number(p.FADE) || 1),
          elapsed: 0,
          startOpacity: eff.opacity ?? 1,
          startSize: eff.size,
          startBrightness: eff.brightness,
          startRange: eff.range,
        });
        return;
      }
      case 'wb_explode': {
        if (!partOk) return;
        const preset = EXPLOSION_PRESETS[p.POWER] || EXPLOSION_PRESETS.medium;
        s.createExplosion({ ...(part as StudioPart).position }, preset.radius, preset.pressure);
        return;
      }
      case 'wb_play_sound': {
        const volume = Math.max(0, Math.min(1, Number(p.VOL ?? 0.6)));
        if (p.SOUND === 'boom') playSound('explosion', volume);
        else playCue(String(p.SOUND || 'click'), volume);
        return;
      }
      case 'wb_show_message': {
        if (!forLocal) return;
        s.addScreenMessage({
          message: String(p.TEXT ?? p.text ?? 'Hello, world!'),
          position: 'bottom',
          textColor: '#ffffff',
          fontStyle: 'normal',
          fontSize: 24,
          backgroundColor: '#000000',
          duration: Math.max(0.5, Number(p.DUR) || 3),
        });
        return;
      }
      case 'wb_show_name': {
        if (!partOk) return;
        this.nameLabels.set(partId!, {
          partId: partId!,
          text: String(p.TEXT ?? p.text ?? 'Hello').substring(0, 12),
          color: '#ffffff',
          fontSize: 16,
          startTime: performance.now(),
          duration: Math.max(0.5, Number(p.DUR) || 5),
        });
        return;
      }
      case 'wb_teleport_player': {
        if (!forLocal) return;
        s.setPlayState({ teleportPosition: { x: p.X || 0, y: p.Y || 0, z: p.Z || 0 } });
        return;
      }
      case 'wb_teleport_player_to_object': {
        if (!forLocal) return;
        const tp = s.objects.get(p.partId!);
        if (!tp || !isPart(tp)) return;
        const half = 1.0;
        let pos = { ...tp.position };
        switch (p.FACE) {
          case 'top': pos = { x: tp.position.x, y: tp.position.y + tp.size.y / 2 + half, z: tp.position.z }; break;
          case 'bottom': pos = { x: tp.position.x, y: tp.position.y - tp.size.y / 2 - half, z: tp.position.z }; break;
          case 'left': pos = { x: tp.position.x - tp.size.x / 2 - 0.5, y: tp.position.y, z: tp.position.z }; break;
          case 'right': pos = { x: tp.position.x + tp.size.x / 2 + 0.5, y: tp.position.y, z: tp.position.z }; break;
          case 'front': pos = { x: tp.position.x, y: tp.position.y, z: tp.position.z - tp.size.z / 2 - 0.5 }; break;
          case 'back': pos = { x: tp.position.x, y: tp.position.y, z: tp.position.z + tp.size.z / 2 + 0.5 }; break;
        }
        s.setPlayState({ teleportPosition: pos });
        return;
      }
      case 'wb_set_player_health': {
        if (!forLocal) return;
        const st = useStudioStore.getState();
        const max = st.playState.characterMaxHealth;
        const n = Number(p.N) || 0;
        const next = p.MODE === 'set'
          ? Math.max(0, Math.min(max, n))
          : Math.max(0, Math.min(max, st.playState.characterHealth + n));
        st.setPlayState({ characterHealth: next });
        return;
      }
      case 'wb_kill_player': {
        if (forLocal) s.setPlayState({ characterHealth: 0 });
        return;
      }
      case 'wb_heal_player': {
        if (forLocal) s.setPlayState({ characterHealth: useStudioStore.getState().playState.characterMaxHealth });
        return;
      }
      case 'wb_launch_player': {
        if (!forLocal) return;
        const world = (window as any).__weildPhysicsWorld;
        const body = world?.characterBody;
        if (body?.velocity) {
          body.velocity.x += Number(p.X) || 0;
          body.velocity.y += Number(p.Y) || 0;
          body.velocity.z += Number(p.Z) || 0;
        }
        return;
      }
      case 'wb_set_player_velocity': {
        if (!forLocal) return;
        const world = (window as any).__weildPhysicsWorld;
        const body = world?.characterBody;
        if (body?.velocity) body.velocity.set(Number(p.X) || 0, Number(p.Y) || 0, Number(p.Z) || 0);
        return;
      }
      case 'wb_apply_force': {
        if (!partOk) return;
        s.addBodyMover(partId!, {
          id: `bm_wb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          type: 'BodyForce',
          enabled: true,
          force: { x: Number(p.X) || 0, y: Number(p.Y) || 0, z: Number(p.Z) || 0 },
        });
        return;
      }
      case 'wb_set_velocity': {
        if (!partOk) return;
        const world = (window as any).__weildPhysicsWorld;
        const body = world?.bodies?.get(partId)?.body;
        if (body?.velocity) body.velocity.set(Number(p.X) || 0, Number(p.Y) || 0, Number(p.Z) || 0);
        return;
      }
      case 'wb_set_spin': {
        if (!partOk) return;
        const world = (window as any).__weildPhysicsWorld;
        const body = world?.bodies?.get(partId)?.body;
        if (body?.angularVelocity) {
          const d = Math.PI / 180;
          body.angularVelocity.set((Number(p.X) || 0) * d, (Number(p.Y) || 0) * d, (Number(p.Z) || 0) * d);
        }
        return;
      }
      case 'wb_glide_to': {
        if (!partOk) return;
        const from = { ...(part as StudioPart).position };
        this.glides.push({ partId: partId!, from, to: { x: p.X || 0, y: p.Y || 0, z: p.Z || 0 }, duration: Math.max(0.1, Number(p.T) || 2), elapsed: 0 });
        return;
      }
      case 'wb_repeat_every': {
        // Legacy converted action: recurring execution of a substack.
        this.timers.push({
          key: `blk:${p.block?.id || Math.random()}`,
          seconds: Math.max(0.05, Number(p.seconds) || 2),
          repeat: 'every',
          elapsed: 0,
          fired: true,
          block: p.block,
          partId: ctx.partId,
        });
        return;
      }
      default:
        this.log('warn', `Unknown action block "${action}"`);
    }
  }

  private actCreate(action: string, p: Record<string, any>, ctx: WbRunCtx) {
    const s = useStudioStore.getState();
    if (action === 'wb_create_part') {
      const partType = (p.SHAPE || 'Block') as PartType;
      const base = { x: Number(p.X) || 0, y: Number(p.Y) || 0, z: Number(p.Z) || 0 };
      // Legacy-converted rules offset from the source object (marked by the
      // converter); fresh block code uses absolute positions.
      const source = p.LEGACY_REL && ctx.partId ? s.objects.get(ctx.partId) : null;
      const finalPos = source && isPart(source)
        ? { x: source.position.x + base.x, y: source.position.y + base.y, z: source.position.z + base.z }
        : base;
      const id = `obj_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      const newPart: StudioPart = {
        id,
        name: String(p.NAME || 'NewPart'),
        type: partType,
        position: finalPos,
        size: { x: 1, y: 1, z: 1 },
        rotation: { x: 0, y: 0, z: 0 },
        color: p.COLOR || '#4ff7f5',
        material: 'Plastic',
        transparency: 0,
        reflectance: 0,
        anchored: true,
        canCollide: true,
        friction: 0.5,
        elasticity: 0.2,
        density: 1.0,
        children: [],
        parentId: null,
        bodyMovers: [],
        effects: [],
      };
      s.addObject(newPart);
      this.pendingCreated.push(id);
      return;
    }
    // wb_create_copy
    const sourceId = p.partId as string | undefined;
    const source = sourceId ? s.objects.get(sourceId) : undefined;
    if (!source || !isPart(source)) return;
    const count = Math.max(1, Math.min(20, Math.round(Number(p.COUNT) || 1)));
    for (let i = 0; i < count; i++) {
      const id = `obj_${Date.now()}_${i}_${Math.random().toString(36).substring(2, 7)}`;
      const newPart: StudioPart = {
        ...JSON.parse(JSON.stringify(source)),
        id,
        name: `${source.name}_copy`,
        position: {
          x: source.position.x + (Number(p.X) || 2) * (i + 1),
          y: source.position.y + (Number(p.Y) || 0) * (i + 1),
          z: source.position.z + (Number(p.Z) || 0) * (i + 1),
        },
        parentId: null,
        children: [],
        bodyMovers: [],
        effects: [],
      };
      delete (newPart as any).rules;
      (newPart as any).blockCode = undefined;
      s.addObject(newPart);
      this.pendingCreated.push(id);
    }
  }
}

// Singleton (mirrors the old weildCodeEngine export shape).
export const wbRuntime = new WbClientRuntime();
