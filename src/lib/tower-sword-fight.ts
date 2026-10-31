// ════════════════════════════════════════════════════════════════════
// WeildBuild - Tower Sword Fight (embedded game mode, v7.1)
// ════════════════════════════════════════════════════════════════════
// Self-contained combat / NPC / inventory / team system that activates
// inside StudioPlayViewport when gameMode === 'tower-sword-fight'. It
// does NOT touch how the platform treats normal user-built games: the
// whole system is gated behind that one flag, and every hook early-
// returns when the flag is off.
//
// DESIGN (per the owner's spec, single-player vs 20 NPCs):
//   - 4 teams: Blue / Red / Yellow / Green, matching the 4 Spawn parts
//     baked into arena_map.wbworld. The player joins a RANDOM team on
//     spawn and re-rolls a random team on every respawn.
//   - 20 NPCs (5 per team) spawn at their team's spawn part. They use a
//     randomized avatar (random skin tone, face, shirt, pants) and have
//     NO name - just a health bar above the head.
//   - Players and NPCs are NOT solid to each other (no body-body
//     collision); the player's existing character body already ignores
//     NPC bodies (NPCs are rendered-only, not physics bodies).
//   - Spawn invincibility: 5s for both player and NPCs after (re)spawn.
//     Invincible entities flash and take no damage.
//   - Friendly fire OFF: same-team damage is blocked.
//
// VERTICAL SLICE (this file, v1):
//   - Sword tool only (select + use). Bomb / bazooka / regen staff come
//     in a later pass once the inventory + combat core is proven.
//   - NPC AI is "dumb-but-functional": pick the nearest enemy, walk
//     toward them, swing when in range, flee when below 30% HP.
//     Pathfinding is straight-line (no navmesh yet - the arena is open
//     enough that this looks fine; smarter navigation comes later).
//
// The system is split into:
//   1. Types + constants (teams, tools, NPC config).
//   2. TowerSwordFightManager - the per-frame simulation: spawns NPCs,
//      runs AI, resolves sword hits, applies damage, handles death +
//      respawn. Lives outside React (a plain class) so it can tick in
//      useFrame without re-rendering.
//   3. React glue - the manager is owned by a hook (useTowerSwordFight)
//      that mounts it, ticks it, and exposes a snapshot for rendering.
//   4. Rendering components - NPC avatars + health bars + the hotbar.
//
// All NPC positions are stored in WORLD space (matching the player's
// coordinate system). The player's live position is pushed into the
// manager every frame by StudioPlayViewport so AI + combat can see it.
// ════════════════════════════════════════════════════════════════════

import * as THREE from 'three';

// ─── Teams ───

export type TSFTeam = 'blue' | 'red' | 'yellow' | 'green';

export interface TSFTeamConfig {
  id: TSFTeam;
  label: string;
  color: string;       // hex, used for the team badge + spawn beam
  spawnName: string;   // the Spawn part name in the arena map
}

export const TSF_TEAMS: TSFTeamConfig[] = [
  { id: 'blue',   label: 'Blue',   color: '#4a90d9', spawnName: 'Blue_Spawn_Location' },
  { id: 'red',    label: 'Red',    color: '#cc3333', spawnName: 'Red_Spawn_Location' },
  { id: 'yellow', label: 'Yellow', color: '#FFDD44', spawnName: 'Yellow_Spawn_Location' },
  { id: 'green',  label: 'Green',  color: '#42a31f', spawnName: 'Green_Spawn_Location' },
];

// ─── Combat constants ───

export const TSF_MAX_HP = 100;
export const TSF_SWORD_DAMAGE = 20;
export const TSF_SWORD_COOLDOWN = 0.8;       // seconds between swings
export const TSF_SWORD_RANGE = 3.2;          // studs the swing reaches
export const TSF_SWORD_ARC = Math.PI * 0.55; // cone half-angle in front
export const TSF_SPAWN_INVINCIBLE = 5;       // seconds
export const TSF_FLEE_HP_PCT = 0.3;          // NPC flees below this HP fraction
export const TSF_NPC_SPEED = 7.5;            // studs/sec (slightly under player walk 10.8)
export const TSF_NPC_ATTACK_RANGE = 2.6;     // studs at which an NPC swings
export const TSF_RESPAWN_DELAY = 2.5;        // seconds dead before respawn
export const TSF_NPCS_PER_TEAM = 5;
export const TSF_PLAYER_RADIUS = 0.5;        // body radius for hit tests

// ─── Tools (inventory) ───

export type TSFToolId = 'sword'; // | 'bomb' | 'bazooka' | 'regen_staff' (later)

export interface TSFToolDef {
  id: TSFToolId;
  label: string;
  hotkey: string;     // '1', '2', ...
  drawSound: string;  // played on select
}

// v1 ships only the sword. The other 3 tools land in the next pass.
export const TSF_TOOLS: TSFToolDef[] = [
  { id: 'sword', label: 'Sword', hotkey: '1', drawSound: 'tsf_draw_sword' },
];

// ─── NPC entity ───

export interface TSFNpc {
  id: string;
  team: TSFTeam;
  // World-space position (feet) + facing yaw (radians, 0 = -Z).
  position: THREE.Vector3;
  yaw: number;
  velocity: THREE.Vector3;
  hp: number;
  maxHp: number;
  alive: boolean;
  // Timers (seconds, counted down each frame).
  attackCooldown: number;
  invincibleFor: number;     // > 0 = spawn invincibility active
  respawnIn: number;         // > 0 = dead, counting down to respawn
  // AI state.
  mode: 'chase' | 'flee' | 'attack';
  swingTimer: number;        // > 0 = mid-swing animation (visual)
  // Randomized appearance.
  skin: string;
  shirt: string;
  pants: string;
  face: string;
  // Walk animation phase (for leg/arm swing).
  walkPhase: number;
  // The NPC this one is currently targeting (nearest enemy). May be null.
  targetId: string | null;
}

// ─── Snapshot exposed to React for rendering ───

export interface TSFPlayerState {
  team: TSFTeam;
  hp: number;
  maxHp: number;
  alive: boolean;
  invincibleFor: number;
  respawnIn: number;
  selectedTool: TSFToolId | null;
  attackCooldown: number;
  swingTimer: number;
  kills: number;
  deaths: number;
}

export interface TSFSnapshot {
  active: boolean;
  player: TSFPlayerState;
  npcs: ReadonlyArray<TSFNpc>;
  // A monotonic counter bumped whenever the player's tool selection or
  // HP changes - so React components can cheaply decide to re-render.
  rev: number;
}

// ─── Avatar randomization (matches the player's catalog format) ───

const SKIN_TONES = ['#f5f0e6', '#f8ff6d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#a1664e'];
const SHIRTS = ['SHIRT-4', 'SHIRT-9', 'SHIRT-2', 'SHIRT-7', 'SHIRT-12'];
const PANTS = ['PANTS-2', 'PANTS-6', 'PANTS-3', 'PANTS-8'];
const FACES = ['FACE-1', 'FACE-3', 'FACE-5', 'FACE-7'];

function pick<T>(arr: T[]): T { return arr[Math.floor(Math.random() * arr.length)]; }

function randomAvatar() {
  return {
    skin: pick(SKIN_TONES),
    shirt: pick(SHIRTS),
    pants: pick(PANTS),
    face: pick(FACES),
  };
}

// ─── The manager ───

/**
 * Owns all Tower Sword Fight state and runs the per-frame simulation.
 * Lives OUTSIDE React (a plain class instance held in a ref) so the
 * hot loop never triggers re-renders. React reads a snapshot via
 * `getSnapshot()` whenever it needs to paint (NPC meshes, health bars,
 * the hotbar).
 */
export class TowerSwordFightManager {
  active = false;
  private npcs: TSFNpc[] = [];
  private nextNpcId = 1;

  // Player state (the local single-player character).
  private player: TSFPlayerState = {
    team: 'blue',
    hp: TSF_MAX_HP,
    maxHp: TSF_MAX_HP,
    alive: true,
    invincibleFor: TSF_SPAWN_INVINCIBLE,
    respawnIn: 0,
    selectedTool: 'sword',
    attackCooldown: 0,
    swingTimer: 0,
    kills: 0,
    deaths: 0,
  };

  // The player's live world position (feet), pushed in each frame by
  // StudioPlayViewport. NPCs read this for AI + hit detection.
  private playerPos = new THREE.Vector3();
  private playerYaw = 0;

  // Team spawn points (world space), resolved from the arena's Spawn
  // parts when the game starts.
  private spawns: Record<TSFTeam, THREE.Vector3> = {
    blue: new THREE.Vector3(),
    red: new THREE.Vector3(),
    yellow: new THREE.Vector3(),
    green: new THREE.Vector3(),
  };

  private rev = 0;
  private onPlayerHurtCb: ((hp: number, max: number) => void) | null = null;
  private onPlayerDieCb: (() => void) | null = null;
  private playSoundCb: ((name: string, volume: number) => void) | null = null;

  /** Begin a match. `findSpawn` resolves a team's spawn part name to a
   *  world position (the caller reads it from the studio store). */
  start(findSpawn: (spawnName: string) => { x: number; y: number; z: number } | null) {
    this.active = true;
    // Resolve team spawn points from the arena's Spawn parts.
    for (const t of TSF_TEAMS) {
      const s = findSpawn(t.spawnName);
      if (s) this.spawns[t.id].set(s.x, s.y, s.z);
    }
    // Spawn 5 NPCs per team.
    this.npcs = [];
    this.nextNpcId = 1;
    for (const t of TSF_TEAMS) {
      for (let i = 0; i < TSF_NPCS_PER_TEAM; i++) {
        this.npcs.push(this.makeNpc(t.id, i));
      }
    }
    // Player joins a random team.
    this.player.team = pick(TSF_TEAMS).id;
    this.player.hp = TSF_MAX_HP;
    this.player.alive = true;
    this.player.invincibleFor = TSF_SPAWN_INVINCIBLE;
    this.player.respawnIn = 0;
    this.player.selectedTool = 'sword';
    this.player.kills = 0;
    this.player.deaths = 0;
    this.rev++;
  }

  stop() {
    this.active = false;
    this.npcs = [];
    this.rev++;
  }

  /** The world-space spawn for a team (resolved from the arena's Spawn
   *  parts at start). Used by the host to teleport the player body on
   *  respawn after a team re-roll. */
  getTeamSpawn(team: TSFTeam): { x: number; y: number; z: number } {
    const s = this.spawns[team];
    return { x: s.x, y: s.y, z: s.z };
  }

  /** The player's current team (after any re-roll). The HUD + respawn
   *  teleport read this to know which spawn to send the player to. */
  currentPlayerTeam(): TSFTeam {
    return this.player.team;
  }

  /** Live read of an NPC by id (for the per-frame renderer, which must
   *  read the CURRENT position/yaw/walkPhase, not the snapshot frozen
   *  at render time). Returns undefined if the NPC no longer exists. */
  getNpc(id: string): TSFNpc | undefined {
    return this.npcs.find((n) => n.id === id);
  }

  /** Live read of the player state (for the per-frame sword renderer,
   *  which needs the current swingTimer for the chop animation). */
  getPlayerState(): TSFPlayerState {
    return { ...this.player };
  }

  /**
   * Re-roll the player's team + revive them IMMEDIATELY, without waiting
   * for the manager's own respawn timer. The host (StudioPlayViewport)
   * calls this on player death so the EXISTING death animation + respawn
   * flow (which owns the 1.35s death timer + the actual body teleport)
   * lands the player at the NEW team's spawn via spawnPointOverride.
   *
   * The manager's own respawnIn countdown is bypassed: this sets the
   * player alive + invincible, so the manager's tick won't double-fire
   * a respawn.
   */
  respawnPlayerEarly() {
    this.player.team = pick(TSF_TEAMS).id;
    this.player.hp = TSF_MAX_HP;
    this.player.alive = true;
    this.player.invincibleFor = TSF_SPAWN_INVINCIBLE;
    this.player.respawnIn = 0;
    this.rev++;
  }

  private makeNpc(team: TSFTeam, indexInTeam: number): TSFNpc {
    const spawn = this.spawns[team].clone();
    // Spread the 5 NPCs around their spawn so they don't overlap.
    const angle = (indexInTeam / TSF_NPCS_PER_TEAM) * Math.PI * 2;
    spawn.x += Math.cos(angle) * 2;
    spawn.z += Math.sin(angle) * 2;
    const av = randomAvatar();
    return {
      id: `tsf-npc-${this.nextNpcId++}`,
      team,
      position: spawn,
      yaw: Math.random() * Math.PI * 2,
      velocity: new THREE.Vector3(),
      hp: TSF_MAX_HP,
      maxHp: TSF_MAX_HP,
      alive: true,
      attackCooldown: 0,
      invincibleFor: TSF_SPAWN_INVINCIBLE,
      respawnIn: 0,
      mode: 'chase',
      swingTimer: 0,
      skin: av.skin,
      shirt: av.shirt,
      pants: av.pants,
      face: av.face,
      walkPhase: 0,
      targetId: null,
    };
  }

  // ─── Callbacks the host wires up ───

  onPlayerHurt(cb: (hp: number, max: number) => void) { this.onPlayerHurtCb = cb; }
  onPlayerDie(cb: () => void) { this.onPlayerDieCb = cb; }
  setPlaySound(cb: (name: string, volume: number) => void) { this.playSoundCb = cb; }

  // ─── Inputs the host pushes in ───

  /** Push the player's live world position + facing for AI + combat. */
  updatePlayerTransform(pos: THREE.Vector3, yaw: number) {
    this.playerPos.copy(pos);
    this.playerYaw = yaw;
  }

  /** Player swung the selected tool (clicked / pressed use). Returns
   *  true if the swing actually fired (not on cooldown). */
  playerUseTool(): boolean {
    if (!this.active || !this.player.alive || this.player.selectedTool === null) return false;
    if (this.player.attackCooldown > 0) return false;
    if (this.player.selectedTool === 'sword') {
      this.player.attackCooldown = TSF_SWORD_COOLDOWN;
      this.player.swingTimer = 0.25; // visual swing duration
      this.playSoundCb?.('tsf_sword_use', 0.6);
      // Resolve the hit: damage every enemy (different team, alive, not
      // invincible) within range AND inside the frontal cone.
      this.resolveSwordHit(this.playerPos, this.playerYaw, this.player.team, 'player');
      return true;
    }
    return false;
  }

  selectTool(tool: TSFToolId | null) {
    if (!this.active) return;
    if (this.player.selectedTool === tool) return;
    this.player.selectedTool = tool;
    this.rev++;
    if (tool !== null) {
      const def = TSF_TOOLS.find((t) => t.id === tool);
      if (def) this.playSoundCb?.(def.drawSound, 0.5);
    }
  }

  /** Apply damage to the player (from an NPC swing). Respects spawn
   *  invincibility + friendly fire (same team = no damage). The actual
   *  respawn timing + body teleport is owned by the host's existing
   *  death-animation flow (StudioPlayViewport calls respawnPlayerEarly
   *  on the death callback), so this only marks the player dead + fires
   *  the onPlayerDie callback. */
  damagePlayer(amount: number, fromTeam: TSFTeam) {
    if (!this.active || !this.player.alive) return;
    if (this.player.invincibleFor > 0) return;
    if (fromTeam === this.player.team) return; // friendly fire off
    this.player.hp = Math.max(0, this.player.hp - amount);
    this.onPlayerHurtCb?.(this.player.hp, this.player.maxHp);
    if (this.player.hp <= 0) {
      // Mark dead so NPCs stop targeting + the HUD shows the respawn
      // indicator. The host re-rolls the team + revives via
      // respawnPlayerEarly on the onPlayerDie callback.
      this.player.alive = false;
      this.player.deaths++;
      this.onPlayerDieCb?.();
    }
    this.rev++;
  }

  // ─── Snapshot for React ───

  getSnapshot(): TSFSnapshot {
    return {
      active: this.active,
      player: { ...this.player },
      npcs: this.npcs.map((n) => ({ ...n, position: n.position.clone(), velocity: n.velocity.clone() })),
      rev: this.rev,
    };
  }

  // ─── Per-frame tick (call from useFrame) ───

  tick(dt: number) {
    if (!this.active) return;
    // Clamp dt so a long frame (tab switch) can't teleport NPCs.
    dt = Math.min(dt, 1 / 20);

    // Player timers.
    if (this.player.attackCooldown > 0) this.player.attackCooldown = Math.max(0, this.player.attackCooldown - dt);
    if (this.player.swingTimer > 0) this.player.swingTimer = Math.max(0, this.player.swingTimer - dt);
    if (this.player.invincibleFor > 0) {
      this.player.invincibleFor = Math.max(0, this.player.invincibleFor - dt);
      if (this.player.invincibleFor === 0) this.rev++;
    }
    // Player death: the HOST owns the respawn timing + body teleport
    // (respawnPlayerEarly on the onPlayerDie callback). The manager
    // does NOT auto-revive the player here - it just waits dead until
    // the host revives it. (NPCs below DO auto-respawn on their timer.)
    // No-op while dead; the host flips alive back to true.

    // NPC AI + timers.
    for (const npc of this.npcs) {
      if (npc.attackCooldown > 0) npc.attackCooldown = Math.max(0, npc.attackCooldown - dt);
      if (npc.swingTimer > 0) npc.swingTimer = Math.max(0, npc.swingTimer - dt);
      if (npc.invincibleFor > 0) npc.invincibleFor = Math.max(0, npc.invincibleFor - dt);
      if (!npc.alive) {
        npc.respawnIn = Math.max(0, npc.respawnIn - dt);
        if (npc.respawnIn === 0) this.respawnNpc(npc);
        continue;
      }
      this.tickNpcAi(npc, dt);
    }
  }

  private respawnNpc(npc: TSFNpc) {
    const spawn = this.spawns[npc.team].clone();
    spawn.x += (Math.random() - 0.5) * 4;
    spawn.z += (Math.random() - 0.5) * 4;
    npc.position.copy(spawn);
    npc.hp = TSF_MAX_HP;
    npc.alive = true;
    npc.invincibleFor = TSF_SPAWN_INVINCIBLE;
    npc.respawnIn = 0;
    npc.mode = 'chase';
    npc.targetId = null;
    npc.velocity.set(0, 0, 0);
  }

  // ─── NPC AI ───

  private tickNpcAi(npc: TSFNpc, dt: number) {
    // Find the nearest living enemy (player on a different team, or an
    // NPC on a different team). The player counts only when alive.
    const target = this.nearestEnemy(npc);
    npc.targetId = target ? target.id : null;

    if (!target) {
      // No enemies left (player dead + all enemy NPCs dead): idle.
      npc.velocity.set(0, 0, 0);
      npc.walkPhase = 0;
      return;
    }

    const toTarget = target.pos.clone().sub(npc.position);
    const dist = toTarget.length();
    // Face the target.
    const desiredYaw = Math.atan2(toTarget.x, -toTarget.z);
    npc.yaw = this.lerpAngle(npc.yaw, desiredYaw, Math.min(1, dt * 6));

    // Flee when low HP (unless invincible - then fight, you're safe).
    const flee = npc.hp / npc.maxHp < TSF_FLEE_HP_PCT && npc.invincibleFor <= 0;

    if (flee) {
      npc.mode = 'flee';
      // Run directly away from the target.
      const away = toTarget.clone().multiplyScalar(-1).normalize();
      npc.velocity.copy(away.multiplyScalar(TSF_NPC_SPEED));
      npc.position.addScaledVector(npc.velocity, dt);
      npc.walkPhase += dt * 10;
      return;
    }

    if (dist <= TSF_NPC_ATTACK_RANGE) {
      // In range: stop + swing.
      npc.mode = 'attack';
      npc.velocity.set(0, 0, 0);
      npc.walkPhase = 0;
      if (npc.attackCooldown <= 0) {
        npc.attackCooldown = TSF_SWORD_COOLDOWN;
        npc.swingTimer = 0.25;
        // Resolve the NPC's sword swing against its target.
        if (target.isPlayer) {
          this.damagePlayer(TSF_SWORD_DAMAGE, npc.team);
        } else {
          this.damageNpc(target.id!, TSF_SWORD_DAMAGE, npc.team);
        }
      }
      return;
    }

    // Otherwise chase: walk toward the target.
    npc.mode = 'chase';
    const dir = toTarget.clone().normalize();
    npc.velocity.copy(dir.multiplyScalar(TSF_NPC_SPEED));
    npc.position.addScaledVector(npc.velocity, dt);
    npc.walkPhase += dt * 10;
  }

  /** Returns the nearest enemy as either the player or an NPC. */
  private nearestEnemy(npc: TSFNpc): { id: string | null; pos: THREE.Vector3; isPlayer: boolean } | null {
    let best: { id: string | null; pos: THREE.Vector3; isPlayer: boolean } | null = null;
    let bestDist = Infinity;
    // The player (if alive + different team).
    if (this.player.alive && this.player.team !== npc.team) {
      const d = this.playerPos.distanceTo(npc.position);
      if (d < bestDist) {
        bestDist = d;
        best = { id: null, pos: this.playerPos.clone(), isPlayer: true };
      }
    }
    // Other NPCs on different teams.
    for (const other of this.npcs) {
      if (other === npc || !other.alive) continue;
      if (other.team === npc.team) continue;
      const d = other.position.distanceTo(npc.position);
      if (d < bestDist) {
        bestDist = d;
        best = { id: other.id, pos: other.position.clone(), isPlayer: false };
      }
    }
    return best;
  }

  /** Apply damage to an NPC from a sword swing. Respects invincibility
   *  + friendly fire. Handles death + respawn scheduling. */
  private damageNpc(npcId: string, amount: number, fromTeam: TSFTeam) {
    const npc = this.npcs.find((n) => n.id === npcId);
    if (!npc || !npc.alive) return;
    if (npc.invincibleFor > 0) return;
    if (npc.team === fromTeam) return; // friendly fire off
    npc.hp = Math.max(0, npc.hp - amount);
    if (npc.hp <= 0) {
      npc.alive = false;
      npc.respawnIn = TSF_RESPAWN_DELAY;
      // If the killer was the player, credit a kill.
      if (fromTeam === this.player.team) {
        // Heuristic: if the damage came from the player's team AND the
        // player is alive, assume the player did it (single-player mode
        // has no other humans on the player's team to credit).
        if (this.player.alive) this.player.kills++;
      }
    }
    this.rev++;
  }

  /** Resolve a sword swing from `origin` facing `yaw` by `attackerTeam`.
   *  Damages every enemy in range + inside the frontal cone. Used by
   *  both the player and (indirectly, via damageNpc) NPC swings. */
  private resolveSwordHit(origin: THREE.Vector3, yaw: number, attackerTeam: TSFTeam, _attacker: 'player' | 'npc') {
    // The player's swing can hit NPCs (and, in the future, other
    // players). NPC-vs-NPC swings go through damageNpc directly, so
    // this only needs to scan NPCs for the player's swing.
    if (_attacker !== 'player') return;
    for (const npc of this.npcs) {
      if (!npc.alive || npc.team === attackerTeam) continue;
      if (npc.invincibleFor > 0) continue;
      const to = npc.position.clone().sub(origin);
      const dist = to.length();
      if (dist > TSF_SWORD_RANGE) continue;
      if (dist > 0.001) {
        // Cone test: the angle between the swing direction and the
        // vector to the target must be within TSF_SWORD_ARC.
        const forwardX = -Math.sin(yaw);
        const forwardZ = -Math.cos(yaw);
        const dirX = to.x / dist;
        const dirZ = to.z / dist;
        const dot = forwardX * dirX + forwardZ * dirZ;
        if (dot < Math.cos(TSF_SWORD_ARC)) continue;
      }
      this.damageNpc(npc.id, TSF_SWORD_DAMAGE, attackerTeam);
    }
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }
}
