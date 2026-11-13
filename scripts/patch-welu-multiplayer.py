#!/usr/bin/env python3
"""Phase 2/3 client patches (fixed quoting):
- welu-runtime: actors on events, world-write gating (client mode),
  player API routed through the shared per-player effect queue on the
  gamehost / direct local application on the player's own machine.
- weildcode-engine: public queuePlayerEffect.
- Viewport3D: WeLua + inventory start on CLIENTS too (player-local mode)
  in server multiplayer; local click dispatch in server mode.
- studio-store: part destruction also notifies the WeLua runtime.
"""
import sys

BASE = "/home/z/my-project/platform/extracted/WeildBuild/platform/src"
report = []

def patch(path, old, new, label, count=1):
    full = f"{BASE}/{path}"
    src = open(full).read()
    n = src.count(old)
    if n != count:
        print(f"FAIL {label}: found {n}, expected {count}")
        sys.exit(1)
    open(full, "w").write(src.replace(old, new, count))
    report.append(f"OK {label}")

# ═══ welu-runtime.ts ═══

patch("lib/welu/welu-runtime.ts",
  "import { useStudioStore, isPart, StudioPart, StudioObject, Vector3, PartType, MaterialType, Joint, PartEffect } from '../studio-store';",
  "import { useStudioStore, isPart, StudioPart, StudioObject, Vector3, PartType, MaterialType, Joint, PartEffect } from '../studio-store';\nimport { weildCodeEngine, PlayerEffect } from '../weildcode-engine';",
  "welu-runtime engine import")

patch("lib/welu/welu-runtime.ts",
  """  handleClick(partId: string): void {
    if (!this.running) return;
    for (const h of this.clickHandlers) {
      if (h.partId === partId) this.invokeCallback(h.fn, [], `onClick(${partId})`);
    }
  }""",
  """  handleClick(partId: string, actor?: string): void {
    if (!this.running) return;
    for (const h of this.clickHandlers) {
      if (h.partId === partId) this.invokeCallback(h.fn, [], `onClick(${partId})`, actor ?? null);
    }
  }""",
  "handleClick actor")

patch("lib/welu/welu-runtime.ts",
  "        this.invokeCallback(h.fn, [actorName ?? actor ?? '', touchType === 'player'], `onTouch(${partId})`);",
  "        this.invokeCallback(h.fn, [actorName ?? actor ?? '', touchType === 'player'], `onTouch(${partId})`, actor ?? null);",
  "handleTouch actor")

patch("lib/welu/welu-runtime.ts",
  "      this.invokeCallback(fn, [username, message], 'onChat');",
  "      this.invokeCallback(fn, [username, message], 'onChat', username);",
  "handleChat actor")

patch("lib/welu/welu-runtime.ts",
  "    for (const fn of this.joinHandlers) this.invokeCallback(fn, [username], 'onPlayerJoin');",
  "    for (const fn of this.joinHandlers) this.invokeCallback(fn, [username], 'onPlayerJoin', username);",
  "handlePlayerJoined actor")

patch("lib/welu/welu-runtime.ts",
  "    for (const fn of this.leaveHandlers) this.invokeCallback(fn, [username], 'onPlayerLeave');",
  "    for (const fn of this.leaveHandlers) this.invokeCallback(fn, [username], 'onPlayerLeave', username);",
  "handlePlayerLeft actor")

patch("lib/welu/welu-runtime.ts",
  "    for (const fn of this.diedHandlers) this.invokeCallback(fn, [username], 'onPlayerDied');",
  "    for (const fn of this.diedHandlers) this.invokeCallback(fn, [username], 'onPlayerDied', username);",
  "handlePlayerDied actor")

patch("lib/welu/welu-runtime.ts",
  "    for (const fn of this.damagedHandlers) this.invokeCallback(fn, [username, amount, healthAfter], 'onPlayerDamaged');",
  "    for (const fn of this.damagedHandlers) this.invokeCallback(fn, [username, amount, healthAfter], 'onPlayerDamaged', username);",
  "handlePlayerDamaged actor")

patch("lib/welu/welu-runtime.ts",
  """  handleItemUsed(itemName: string): void {
    if (!this.running) return;
    for (const fn of this.itemUsedHandlers) this.invokeCallback(fn, [itemName], 'onItemUsed');
  }""",
  """  handleItemUsed(itemName: string, actor?: string): void {
    if (!this.running) return;
    for (const fn of this.itemUsedHandlers) this.invokeCallback(fn, [itemName], 'onItemUsed', actor ?? this.localUsername);
  }""",
  "handleItemUsed actor")

# ── world-write gating ──

patch("lib/welu/welu-runtime.ts",
  """  private writePartProperty(partId: string, key: string, value: LuaValue): void {
    const store = useStudioStore.getState();""",
  """  private writePartProperty(partId: string, key: string, value: LuaValue): void {
    if (!this.canWriteWorld()) return; // clients: the server owns the world
    const store = useStudioStore.getState();""",
  "writePartProperty gate")

for method, key in [("setPosition", "position"), ("setSize", "size"), ("setRotation", "rotation")]:
    old = f"      const v = tableToVec(args[0]);\n      if (v) useStudioStore.getState().updateObject(partId, {{ {key}: v }} as Partial<StudioObject>);"
    new = f"      if (!runtime.canWriteWorld()) return;\n      const v = tableToVec(args[0]);\n      if (v) useStudioStore.getState().updateObject(partId, {{ {key}: v }} as Partial<StudioObject>);"
    patch("lib/welu/welu-runtime.ts", old, new, f"{method} gate")

patch("lib/welu/welu-runtime.ts",
  """    define('destroy', () => {
      const s = useStudioStore.getState();""",
  """    define('destroy', () => {
      if (!runtime.canWriteWorld()) return;
      const s = useStudioStore.getState();""",
  "destroy gate")

patch("lib/welu/welu-runtime.ts",
  """  private clonePart(partId: string, offset: Vector3 | null): StudioPart | null {
    const store = useStudioStore.getState();""",
  """  private clonePart(partId: string, offset: Vector3 | null): StudioPart | null {
    if (!this.canWriteWorld()) return null;
    const store = useStudioStore.getState();""",
  "clonePart gate")

patch("lib/welu/welu-runtime.ts",
  """  private addBodyMoverForce(partId: string, force: Vector3): void {
    const store = useStudioStore.getState();""",
  """  private addBodyMoverForce(partId: string, force: Vector3): void {
    if (!this.canWriteWorld()) return;
    const store = useStudioStore.getState();""",
  "addBodyMoverForce gate")

patch("lib/welu/welu-runtime.ts",
  """  private applyImpulse(partId: string, force: Vector3): void {
    const world = (globalThis as any).__weildPhysicsWorld;""",
  """  private applyImpulse(partId: string, force: Vector3): void {
    if (!this.canWriteWorld()) return;
    const world = (globalThis as any).__weildPhysicsWorld;""",
  "applyImpulse gate")

patch("lib/welu/welu-runtime.ts",
  """  private addEffect(partId: string, type: PartEffect['type'], opts: Partial<PartEffect>): void {
    const store = useStudioStore.getState();""",
  """  private addEffect(partId: string, type: PartEffect['type'], opts: Partial<PartEffect>): void {
    if (!this.canWriteWorld()) return;
    const store = useStudioStore.getState();""",
  "addEffect gate")

patch("lib/welu/welu-runtime.ts",
  """  private removeEffects(partId: string, type: PartEffect['type']): void {
    const store = useStudioStore.getState();""",
  """  private removeEffects(partId: string, type: PartEffect['type']): void {
    if (!this.canWriteWorld()) return;
    const store = useStudioStore.getState();""",
  "removeEffects gate")

patch("lib/welu/welu-runtime.ts",
  """  private weldParts(aId: string, bId: string): void {
    const store = useStudioStore.getState();""",
  """  private weldParts(aId: string, bId: string): void {
    if (!this.canWriteWorld()) return;
    const store = useStudioStore.getState();""",
  "weldParts gate")

patch("lib/welu/welu-runtime.ts",
  "    define('breakJoints', () => useStudioStore.getState().breakJoints(partId));",
  "    define('breakJoints', () => { if (runtime.canWriteWorld()) useStudioStore.getState().breakJoints(partId); });",
  "breakJoints gate")

patch("lib/welu/welu-runtime.ts",
  """    fn('create', (ip2, args) => {
      const opts = args[0];
      if (!(opts instanceof LuaTable)) return null;""",
  """    fn('create', (ip2, args) => {
      if (!runtime.canWriteWorld()) return null; // clients: server-only world writes
      const opts = args[0];
      if (!(opts instanceof LuaTable)) return null;""",
  "create gate")

patch("lib/welu/welu-runtime.ts",
  """    fn('explode', (ip2, args) => {
      const v = tableToVec(args[0]) ?? { x: 0, y: 0, z: 0 };""",
  """    fn('explode', (ip2, args) => {
      if (!runtime.canWriteWorld()) return; // clients: the server owns explosions
      const v = tableToVec(args[0]) ?? { x: 0, y: 0, z: 0 };""",
  "explode gate")

patch("lib/welu/welu-runtime.ts",
  "      set: (v) => {\n        const n = clampNum(Number(v), -200, 0);",
  "      set: (v) => {\n        if (!runtime.canWriteWorld()) return;\n        const n = clampNum(Number(v), -200, 0);",
  "gravity setter gate")

patch("lib/welu/welu-runtime.ts",
  "      set: (v) => useStudioStore.getState().setWorldSettings({ timeOfDay: ((Number(v) % 24) + 24) % 24 }),",
  "      set: (v) => { if (runtime.canWriteWorld()) useStudioStore.getState().setWorldSettings({ timeOfDay: ((Number(v) % 24) + 24) % 24 }); },",
  "timeOfDay setter gate")

patch("lib/welu/welu-runtime.ts",
  "        if ((allowed as readonly string[]).includes(s)) {\n          useStudioStore.getState().setWorldSettings({ weatherType: s });",
  "        if (runtime.canWriteWorld() && (allowed as readonly string[]).includes(s)) {\n          useStudioStore.getState().setWorldSettings({ weatherType: s });",
  "weather setter gate")

# ── player API: effect routing ──

patch("lib/welu/welu-runtime.ts",
  """    playerFn('teleport', (ip2, args) => {
      const v = tableToVec(args[0]) ?? (args.length >= 3 ? { x: ip2.toNumber(args[0]), y: ip2.toNumber(args[1]), z: ip2.toNumber(args[2]) } : null);
      if (v) useStudioStore.getState().setPlayState({ teleportPosition: v });
    });
    playerFn('damage', (ip2, args) => {
      const amount = clampNum(ip2.toNumber(args[0] ?? 0), 0, 1e9);
      const st = useStudioStore.getState();
      const hp = Math.max(0, st.playState.characterHealth - amount);
      st.setPlayState({ characterHealth: hp });
      if (amount > 0) runtime.notifyDamage(amount, hp);
    });
    playerFn('heal', (ip2, args) => {
      const amount = clampNum(ip2.toNumber(args[0] ?? 0), 0, 1e9);
      const st = useStudioStore.getState();
      st.setPlayState({ characterHealth: Math.min(st.playState.characterMaxHealth, st.playState.characterHealth + amount) });
    });
    playerFn('kill', () => {
      const st = useStudioStore.getState();
      const hp = 0;
      st.setPlayState({ characterHealth: hp });
      runtime.notifyDamage(st.playState.characterHealth, hp);
    });
    playerFn('respawn', () => {
      const st = useStudioStore.getState();
      st.setPlayState({ pendingRespawn: st.playState.pendingRespawn + 1, characterHealth: st.playState.characterMaxHealth });
    });""",
  """    // Player-only code (kill/teleport/heal THIS player): on the gamehost
    // it goes through the shared per-player effect queue (the gamehost
    // applies it to the right player); everywhere else — singleplayer and
    // the player's OWN client — it runs RIGHT HERE on this machine.
    playerFn('teleport', (ip2, args) => {
      const v = tableToVec(args[0]) ?? (args.length >= 3 ? { x: ip2.toNumber(args[0]), y: ip2.toNumber(args[1]), z: ip2.toNumber(args[2]) } : null);
      if (!v) return;
      runtime.applyPlayerEffect({ kind: 'teleport', position: v }, () => {
        useStudioStore.getState().setPlayState({ teleportPosition: v });
      });
    });
    playerFn('damage', (ip2, args) => {
      const amount = clampNum(ip2.toNumber(args[0] ?? 0), 0, 1e9);
      runtime.applyPlayerEffect({ kind: 'damage', value: -amount }, () => {
        const st = useStudioStore.getState();
        const hp = Math.max(0, st.playState.characterHealth - amount);
        st.setPlayState({ characterHealth: hp });
        if (amount > 0) runtime.notifyDamage(amount, hp);
      });
    });
    playerFn('heal', (ip2, args) => {
      const amount = clampNum(ip2.toNumber(args[0] ?? 0), 0, 1e9);
      runtime.applyPlayerEffect({ kind: 'heal' }, () => {
        const st = useStudioStore.getState();
        st.setPlayState({ characterHealth: Math.min(st.playState.characterMaxHealth, st.playState.characterHealth + amount) });
      });
    });
    playerFn('kill', () => {
      runtime.applyPlayerEffect({ kind: 'kill' }, () => {
        const st = useStudioStore.getState();
        const hp = 0;
        st.setPlayState({ characterHealth: hp });
        runtime.notifyDamage(st.playState.characterHealth, hp);
      });
    });
    playerFn('respawn', () => {
      runtime.applyPlayerEffect({ kind: 'respawn' }, () => {
        const st = useStudioStore.getState();
        st.setPlayState({ pendingRespawn: st.playState.pendingRespawn + 1, characterHealth: st.playState.characterMaxHealth });
      });
    });""",
  "player API effect routing")

patch("lib/welu/welu-runtime.ts",
  """      case 'health': {
        const hp = clampNum(ip.toNumber(value), 0, st.playState.characterMaxHealth);
        const before = st.playState.characterHealth;
        st.setPlayState({ characterHealth: hp });
        if (hp < before) this.notifyDamage(before - hp, hp);
        break;
      }
      case 'maxHealth': st.setPlayState({ characterMaxHealth: Math.max(1, ip.toNumber(value)) }); break;
      case 'speed': st.setPlayState({ characterSpeed: Math.max(0, ip.toNumber(value)) }); break;""",
  """      case 'health': {
        const hp = clampNum(ip.toNumber(value), 0, st.playState.characterMaxHealth);
        this.applyPlayerEffect({ kind: 'set_health', value: hp }, () => {
          const before = useStudioStore.getState().playState.characterHealth;
          useStudioStore.getState().setPlayState({ characterHealth: hp });
          if (hp < before) this.notifyDamage(before - hp, hp);
        });
        break;
      }
      case 'maxHealth': st.setPlayState({ characterMaxHealth: Math.max(1, ip.toNumber(value)) }); break;
      case 'speed': {
        const speed = Math.max(0, ip.toNumber(value));
        this.applyPlayerEffect({ kind: 'set_speed', value: speed }, () => {
          useStudioStore.getState().setPlayState({ characterSpeed: speed });
        });
        break;
      }""",
  "writePlayerProperty effect routing")

patch("lib/welu/welu-runtime.ts",
  "  // ─── inventory API (late-bound to the player-inventory manager) ───",
  """  // ─── player effects (multiplayer routing) ───

  /**
   * Run a player-targeting change. On the GAMEHOST (server-authoritative
   * multiplayer) it is queued through the rule engine's per-player effect
   * pipeline so the gamehost applies it to the acting player. Everywhere
   * else — singleplayer / Test Play / the player's OWN client — the change
   * executes immediately on this machine (the user's ask: player-only
   * code runs on the player's machine).
   */
  private applyPlayerEffect(effect: PlayerEffect, localMut: () => void): void {
    const netServer = useStudioStore.getState().netcode?.mode === 'server';
    if (netServer && this.worldAuthority) {
      weildCodeEngine.queuePlayerEffect({
        ...effect,
        target: effect.target ?? 'this',
        username: this.currentActor ?? undefined,
      });
      return;
    }
    localMut();
  }

  // ─── inventory API (late-bound to the player-inventory manager) ───""",
  "applyPlayerEffect helper")

# ═══ weildcode-engine.ts: public queuePlayerEffect ═══
patch("lib/weildcode-engine.ts",
  """  /** v6.2.1: hand the queued per-player effects to the authority. The
   * gamehost worker calls this every sim tick and applies each effect to
   * its target player. */""",
  """  /**
   * v7.4: PUBLIC queue entry for per-player effects. WeLua's player API
   * (and future systems) uses the exact same pipeline the rule actions
   * use — the gamehost drains and applies each effect to the right player.
   */
  queuePlayerEffect(effect: PlayerEffect): void {
    this.pushPlayerEffect(effect);
  }

  /** v6.2.1: hand the queued per-player effects to the authority. The
   * gamehost worker calls this every sim tick and applies each effect to
   * its target player. */""",
  "engine queuePlayerEffect public")

# ═══ Viewport3D.tsx: WeLua + inventory client mode + local click ═══
patch("components/studio/Viewport3D.tsx",
  """      if (serverMode) {
        addConsoleMessage('info', 'Server-authoritative multiplayer: physics + rules run on the game host. The local character is yours; parts are streamed colliders.');
      } else {""",
  """      if (serverMode) {
        addConsoleMessage('info', 'Server-authoritative multiplayer: physics + rules run on the game host. The local character is yours; parts are streamed colliders.');
        // v7.4: WeLua + the item bar run on the CLIENT too — player-only
        // code (keys, items, messages, welu.player:...) runs on this
        // machine with zero latency; world writes stay on the host.
        weluRuntime.setWorldAuthority(false);
        weluRuntime.start();
        playerInventory.start();
      } else {""",
  "client WeLua start")

patch("components/studio/Viewport3D.tsx",
  "        weildCodeEngine.start();\n        weluRuntime.start();",
  "        weildCodeEngine.start();\n        weluRuntime.setWorldAuthority(true);\n        weluRuntime.start();",
  "local WeLua authority")

patch("components/studio/Viewport3D.tsx",
  "      if (useStudioStore.getState().netcode.mode === 'server') {\n        reportClick(part.id);\n      } else {",
  "      if (useStudioStore.getState().netcode.mode === 'server') {\n        reportClick(part.id);\n        // v7.4: the local WeLua runtime also hears the click (player-local\n        // handlers run instantly; world handlers are gated to the host).\n        weluRuntime.handleClick(part.id);\n      } else {",
  "server-mode local click")

# ═══ studio-store.ts: destruction notifies WeLua too ═══
patch("lib/studio-store.ts",
  "      try { weildCodeEngine.handleDestroyed(id); } catch { /* never let rules break deleting */ }",
  "      try { weildCodeEngine.handleDestroyed(id); } catch { /* never let rules break deleting */ }\n      try { weluRuntime.handleDestroyed(id); } catch { /* never let scripts break deleting */ }",
  "store handleDestroyed root")

patch("lib/studio-store.ts",
  "          try { weildCodeEngine.handleDestroyed(childId); } catch { /* ignore */ }",
  "          try { weildCodeEngine.handleDestroyed(childId); } catch { /* ignore */ }\n          try { weluRuntime.handleDestroyed(childId); } catch { /* ignore */ }",
  "store handleDestroyed children")

patch("lib/studio-store.ts",
  "import { weildCodeEngine } from './weildcode-engine';",
  "import { weildCodeEngine } from './weildcode-engine';\n// v7.4: the store also fires WeLua's onDestroy (same lifecycle as the rules).\nimport { weluRuntime } from './welu/welu-runtime';",
  "store welu import")

print("\n".join(report))
print(f"\n{len(report)} patches applied")
