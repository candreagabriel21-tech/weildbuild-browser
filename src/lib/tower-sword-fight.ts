// ════════════════════════════════════════════════════════════════════
// WeildBuild - Tower Sword Fight (embedded game mode, v7.1)
// ════════════════════════════════════════════════════════════════════
// Self-contained combat / NPC / inventory / team system that activates
// inside StudioPlayViewport when gameMode === 'tower-sword-fight'. It
// does NOT touch how the platform treats normal user-built games: the
// whole system is gated behind that one flag, and every hook early-
// returns when the flag is off.
//
// v7.1 pass 2 (this file):
//   - LAZY START: the manager only starts once the arena's Spawn parts
//     are actually in the studio store. Mount-order no longer matters
//     (child effects run BEFORE GamePlayer's parent effect restores the
//     world, so the old start-in-effect resolved team spawns from an
//     empty store and dumped every NPC at the origin).
//   - NPC PHYSICS: every living NPC gets a real character pill body in
//     the shared cannon world (via the engine's named-character API),
//     with the character group filtered OUT of its mask - so NPCs have
//     gravity + collide with the world (floors, walls, towers) but pass
//     through the player and each other, exactly per the spec. The AI
//     writes desired horizontal velocity onto the body; gravity and the
//     world do the rest. A void check catches NPCs flung/fallen off the
//     map (they die + respawn on their timer).
//   - ALL FOUR TOOLS: sword (frontal cone hit), bomb (planted, 5s fuse,
//     big blast), bazooka (straight rocket until it hits something or
//     decays, blast) and the healing staff (regen while held + life
//     drain on use).
//
// DESIGN (per the owner's spec, single-player vs 20 NPCs):
//   - 4 teams matching the 4 Spawn parts baked into arena_map.wbworld.
//     The player joins a RANDOM team on spawn and re-rolls a random team
//     on every death.
//   - 20 NPCs (5 per team). Randomized avatar, no name - just a health
//     bar above the head + a team-colored ground ring.
//   - Spawn invincibility: 5s for both player and NPCs. Friendly fire
//     OFF. NPC AI: chase nearest enemy, sword in range, flee below 30%
//     HP (pathfinding comes later).
//
// The simulation lives outside React (a plain class) and ticks in
// useFrame without re-rendering; React reads snapshots/live accessors
// for rendering. All positions are FEET-origin world space, matching
// the platform convention (teleportCharacterBody takes feet; the
// visible avatar's group origin is at its feet).
// ════════════════════════════════════════════════════════════════════

import * as THREE from 'three';
import { DEFAULT_CHARACTER_HITBOX_SIZE } from '@/lib/game-engine/physics';
// The bazooka's real 'projectile' part (from the owner's bazooka.wbworld),
// re-exported so renderers can import everything from one place.
export { TSF_ROCKET_PART } from '@/data/towerSwordFightItems';

// ─── Teams ───

export type TSFTeam = 'blue' | 'red' | 'yellow' | 'green';

export interface TSFTeamConfig {
  id: TSFTeam;
  label: string;
  color: string;       // hex, used for the team badge + ground ring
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
export const TSF_SPAWN_INVINCIBLE = 5;       // seconds after (re)spawn
export const TSF_FLEE_HP_PCT = 0.3;          // NPC flees below this HP fraction
export const TSF_NPC_SPEED = 7.5;            // studs/sec (under player walk 10.8)
export const TSF_RESPAWN_DELAY = 2.5;        // seconds dead before respawn
export const TSF_NPCS_PER_TEAM = 5;
export const TSF_VOID_Y = -25;               // NPCs below this die (fell/flung off)

// Sword (spec: 20 dmg, 0.8s per swing). The swing is VISIBLE: the arm
// chops and damage lands at the CONTACT point (60% through the swing),
// once per swing.
export const TSF_SWORD_DAMAGE = 20;
export const TSF_SWORD_COOLDOWN = 0.8;
export const TSF_SWORD_RANGE = 3.2;
export const TSF_SWORD_ARC = Math.PI * 0.55;
export const TSF_SWING_TIME = 0.45;            // seconds, wall-to-wall
export const TSF_SWING_CONTACT_AT = 0.6;       // fraction of the swing when damage lands

// Bomb (spec: spawn at feet, 5s timer with 1s black->red ticks, 0.25s
// ticks for the last 2s, 10x10x10 blast, damage + push scale with range)
export const TSF_BOMB_FUSE = 5;
export const TSF_BOMB_COOLDOWN = 6;           // spec: 6s cooldown
export const TSF_BOMB_RADIUS = 5;             // 10x10x10
export function tsfBlastDamage(distToCenter: number, radius: number): number {
  const t = Math.max(0, Math.min(1, 1 - distToCenter / radius));
  return Math.round(20 + 60 * t);              // 80 at the center, 20 at the edge
}
export function tsfBlastPush(distToCenter: number, radius: number): number {
  return Math.max(0, Math.min(1, 1 - distToCenter / radius));
}

// Bazooka (spec: 2s between launches; rocket flies straight, 1 minute
// lifetime, 5x5x5 explosion on contact - same damage/ push curve)
export const TSF_ROCKET_SPEED = 40;
export const TSF_ROCKET_LIFETIME = 60;         // the "until it decays" cap
export const TSF_ROCKET_RADIUS = 2.5;          // 5x5x5
export const TSF_ROCKET_COOLDOWN = 2;          // spec: 2s between launches

// Healing staff (spec: +10 HP/s while held; on use, take the HP needed to
// heal from all enemies in a 4x4x4 region and heal to max; 5s cooldown)
export const TSF_STAFF_REGEN = 10;            // HP/sec while held
export const TSF_STAFF_COOLDOWN = 5;          // spec: 5s
export const TSF_STAFF_RADIUS = 2;            // 4x4x4

// Rope slide (the arena's Rope joints connect the tower platforms):
// hold the action button near a rope's end for 5s, teleport to the top
// of the part at the OTHER end. NPCs do the same automatically when
// their target is on a different height level.
export const TSF_ROPE_SLIDE_TIME = 5;       // seconds of holding
export const TSF_ROPE_SLIDE_RANGE = 8;      // studs from the end part's top

// NPC hitbox: identical to the player's default pill (the platform's
// CharacterRoot part was removed in v1.3, so the player body uses
// DEFAULT_CHARACTER_HITBOX_SIZE with no size opts - matching it keeps
// the engine's shared characterHeight/characterSize coherent).
export const TSF_NPC_HITBOX = { ...DEFAULT_CHARACTER_HITBOX_SIZE };

// Must mirror GROUP_CHARACTER in game-engine/physics.ts (module-private
// there). Setting an NPC body's mask to ~GROUP_CHARACTER makes NPC<->NPC
// and NPC<->player pass through (per spec) while NPC<->world collides.
const CHARACTER_GROUP = 4;

// ─── Player bridge ───
// The player's LIVE transform, written EVERY FRAME by GamePlayerCharacter
// (position, body yaw, camera view direction via getWorldDirection) and
// read by the manager + the held-tool renderer. This replaces the old
// 4 Hz playState.characterPosition reads, which made tools lag a quarter
// second behind the player and combat use a stale facing.
export interface TSFPlayerBridge {
  /** Feet-origin position of the player. */
  x: number; y: number; z: number;
  /** Body yaw (radians, +Z forward at 0) - faces the movement direction. */
  bodyYaw: number;
  /** NORMALIZED camera view direction (where the player is looking). */
  camX: number; camY: number; camZ: number;
  /** Camera horizontal facing (radians, +Z forward) - atan2 of camX/camZ. */
  camYaw: number;
  grounded: boolean;
}
export const TSF_PLAYER_BRIDGE: TSFPlayerBridge = {
  x: 0, y: 0, z: 0, bodyYaw: 0, camX: 0, camY: 0, camZ: 1, camYaw: 0, grounded: true,
};

/** The player's right-arm rotation override (radians about X; null = the
 *  normal walk animation owns the arm). Set per frame by the TSF view,
 *  applied by CharacterPartsRenderer (player) and WeildBuildCharacter
 *  (NPCs via their own local refs). */
export const TSF_ARM_OVERRIDE: { current: number | null } = { current: null };

// ─── Tools (inventory) ───

export type TSFToolId = 'sword' | 'bomb' | 'bazooka' | 'staff';

export interface TSFToolDef {
  id: TSFToolId;
  label: string;
  hotkey: string;          // '1'..'4'
  cooldown: number;        // seconds between uses of THIS tool
  drawSound?: string;      // played on select
  useSound?: string;       // played on use
  icon: 'sword' | 'bomb' | 'bazooka' | 'staff';
}

export const TSF_TOOLS: TSFToolDef[] = [
  { id: 'sword',   label: 'Sword',   hotkey: '1', cooldown: TSF_SWORD_COOLDOWN, drawSound: 'tsf_draw_sword',         useSound: 'tsf_sword_use',     icon: 'sword' },
  { id: 'bomb',    label: 'Bomb',    hotkey: '2', cooldown: TSF_BOMB_COOLDOWN,   drawSound: undefined,               useSound: undefined,           icon: 'bomb' },
  { id: 'bazooka', label: 'Bazooka', hotkey: '3', cooldown: TSF_ROCKET_COOLDOWN, drawSound: undefined,               useSound: 'tsf_bazooka_shoot', icon: 'bazooka' },
  { id: 'staff',   label: 'Staff',   hotkey: '4', cooldown: TSF_STAFF_COOLDOWN,  drawSound: 'tsf_draw_regen_staff', useSound: 'used_tool',         icon: 'staff' },
];

// ─── NPC entity ───

export interface TSFNpc {
  id: string;
  team: TSFTeam;
  // FEET-origin world position + facing yaw (radians, +Z forward at 0 -
  // the body faces the MOVEMENT direction, like the player).
  position: THREE.Vector3;
  yaw: number;
  velocity: THREE.Vector3;   // desired horizontal velocity from the AI
  hp: number;
  maxHp: number;
  alive: boolean;
  invincibleFor: number;     // > 0 = spawn invincibility active
  respawnIn: number;         // > 0 = dead, counting down to respawn
  mode: 'chase' | 'flee' | 'attack' | 'flee-bomb';
  /** The tool the NPC is holding + the visible windup/swing state. NPCs
   *  use tools like the player: a swing only damages on its CONTACT
   *  frame, not the moment the AI decides to attack. */
  heldTool: 'sword' | 'bomb' | 'bazooka' | 'staff' | null;
  attackCooldown: number;
  /** > 0: seconds left of the current swing (starts at TSF_SWING_TIME).
   *  Damage lands when this crosses the CONTACT point (TSF_SWING_CONTACT). */
  swingTimer: number;        // 0 = not swinging
  swingLanded: boolean;      // one contact per swing
  /** Randomized avatar (spec: random skin tone, face, shirt, pants). */
  skin: string;
  shirt: string;
  pants: string;
  face: string;
  /** Distance-driven walk cycle (same convention as the player): phase
   *  advances with distance, decays when stopped - see tickNpcAi. */
  walkPhase: number;
  targetId: string | null;
  // Unstick bookkeeping: seconds spent wanting to move but not moving,
  // and a timed sidestep (wiggleFor > 0) that breaks wall-hugging.
  stuckFor: number;
  wiggleFor: number;
  wiggleDir: number;
  // Rolling movement probe for the stuck meter (every 0.8s).
  stuckProbe?: { x: number; z: number; t: number };
  // Rope slide (NPCs use them when the target is on another level).
  ropeSlideFor: number;
  // Live cannon body (only while alive + physics attached).
  body?: any;
}

// ─── Tool entities ───

export interface TSFBomb {
  id: string;
  position: THREE.Vector3;  // on the ground where planted
  timer: number;            // seconds until it blows
  /** The CURRENT body color: black -> red on the spec's tick schedule
   *  (1s apart, 0.25s for the last 2s). The renderer reads this. */
  red: boolean;
  /** Ticks elapsed (drives the tick sound + color flips). */
  nextFlipIn: number;
  alive: boolean;
}

export interface TSFRocket {
  id: string;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  life: number;             // seconds until it decays on its own
  alive: boolean;
}

export interface TSFExplosion {
  id: string;
  position: THREE.Vector3;
  radius: number;
  age: number;              // seconds since it blew (the renderer fades it)
}

// ─── Snapshot exposed to React for rendering ───

export interface TSFPlayerState {
  team: TSFTeam;
  hp: number;
  maxHp: number;
  alive: boolean;
  invincibleFor: number;
  selectedTool: TSFToolId | null;
  cooldowns: Record<string, number>;   // per-tool remaining cooldown
  swingTimer: number;
  swingLanded: boolean;                // one contact per swing
  kills: number;
  deaths: number;
  // Rope slide progress: while > 0 the player is holding the action
  // button near a rope end (the HUD shows a bar). Reaches TSF_ROPE_SLIDE_TIME
  // -> the slide fires.
  ropeSlideProgress: number;
  // The rope the player is currently holding onto (for the HUD hint).
  ropeSlideTarget: TSFRope | null;
}

// ─── Ropes (slide links between the arena's platforms) ───

export interface TSFRope {
  id: string;
  // The two end platforms' TOP-center positions (world space).
  aTop: THREE.Vector3;
  bTop: THREE.Vector3;
}

export interface TSFSnapshot {
  active: boolean;
  player: TSFPlayerState;
  npcs: ReadonlyArray<TSFNpc>;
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

export class TowerSwordFightManager {
  active = false;
  private started = false;
  private npcs: TSFNpc[] = [];
  private bombs: TSFBomb[] = [];
  private rockets: TSFRocket[] = [];
  private explosions: TSFExplosion[] = [];
  private nextId = 1;

  private player: TSFPlayerState = {
    team: 'blue',
    hp: TSF_MAX_HP,
    maxHp: TSF_MAX_HP,
    alive: true,
    invincibleFor: TSF_SPAWN_INVINCIBLE,
    selectedTool: 'sword',
    cooldowns: { sword: 0, bomb: 0, bazooka: 0, staff: 0 },
    swingTimer: 0,
    swingLanded: false,
    kills: 0,
    deaths: 0,
    ropeSlideProgress: 0,
    ropeSlideTarget: null,
  };

  // The player's live feet position + facing, pushed in each frame.
  private playerPos = new THREE.Vector3();
  private playerYaw = 0;

  private spawns: Record<TSFTeam, THREE.Vector3> = {
    blue: new THREE.Vector3(), red: new THREE.Vector3(),
    yellow: new THREE.Vector3(), green: new THREE.Vector3(),
  };

  // Rope slide links (both end platforms' top-center), from the arena's
  // Rope joints. Built once at start by tryStart's rope probe.
  private ropes: TSFRope[] = [];

  // Player rope-slide state (hold the action button near a rope end).
  private ropeHold = 0;            // seconds held so far
  private heldRopeIdx = -1;        // index into this.ropes

  // Physics engine handle (typed any - this module only depends on the
  // exported hitbox constant above, not the engine module itself).
  private physics: any = null;
  // Coarse point-vs-world test for rocket flight (provided by the host).
  private worldHitTest: ((p: THREE.Vector3) => boolean) | null = null;

  private rev = 0;
  private onPlayerHurtCb: ((hp: number, max: number) => void) | null = null;
  private onPlayerDieCb: (() => void) | null = null;
  private playSoundCb: ((name: string, volume: number) => void) | null = null;

  // ─── Lifecycle ───

  /**
   * Try to start the match. The host calls this every frame until it
   * returns true; `probe` reads the studio store and returns each team's
   * FEET-space spawn, or null while the world isn't loaded yet. This
   * makes the start independent of React mount order.
   * `ropeProbe` (optional, also from the store) feeds the arena's Rope
   * joints' two end platforms so rope slides work.
   */
  tryStart(
    probe: () => Record<TSFTeam, { x: number; y: number; z: number }> | null,
    ropeProbe?: () => TSFRope[] | null,
  ): boolean {
    if (this.started) return true;
    const found = probe();
    if (!found) return false;
    for (const t of TSF_TEAMS) {
      const s = found[t.id];
      if (!s) return false;
      this.spawns[t.id].set(s.x, s.y, s.z);
    }
    this.ropes = ropeProbe?.() ?? [];
    this.started = true;
    this.active = true;
    // 5 NPCs per team around their team's spawn.
    this.npcs = [];
    for (const t of TSF_TEAMS) {
      for (let i = 0; i < TSF_NPCS_PER_TEAM; i++) this.npcs.push(this.makeNpc(t.id, i));
    }
    // The player joins a random team.
    this.player.team = pick(TSF_TEAMS).id;
    this.player.hp = TSF_MAX_HP;
    this.player.alive = true;
    this.player.invincibleFor = TSF_SPAWN_INVINCIBLE;
    this.player.selectedTool = 'sword';
    this.player.kills = 0;
    this.player.deaths = 0;
    this.player.ropeSlideProgress = 0;
    this.player.ropeSlideTarget = null;
    this.ropeHold = 0;
    this.heldRopeIdx = -1;
    // Physics may already be attached - hand out the bodies now.
    if (this.physics) this.npcs.forEach((n) => this.addNpcBody(n));
    this.rev++;
    return true;
  }

  stop() {
    this.detachPhysics();
    this.npcs = [];
    this.bombs = [];
    this.rockets = [];
    this.explosions = [];
    this.ropes = [];
    this.ropeHold = 0;
    this.heldRopeIdx = -1;
    this.started = false;
    this.active = false;
    this.rev++;
  }

  // ─── Physics (NPC pill bodies) ───

  /** Give every living NPC a real body in the shared cannon world. Safe
   *  to call repeatedly; each body is only created once. */
  attachPhysics(world: any) {
    if (!world || this.physics === world) return;
    this.physics = world;
    if (this.started) this.npcs.forEach((n) => { if (n.alive) this.addNpcBody(n); });
  }

  detachPhysics() {
    if (!this.physics) return;
    this.npcs.forEach((n) => this.removeNpcBody(n));
    this.physics = null;
  }

  private addNpcBody(npc: TSFNpc) {
    const w = this.physics;
    if (!w || npc.body) return;
    const body = w.addNamedCharacterBody(
      npc.id,
      { x: npc.position.x, y: npc.position.y, z: npc.position.z },
      { size: TSF_NPC_HITBOX },
    );
    if (!body) return;
    // Pass through other characters (spec: not solid to each other),
    // still collide with every collidable part.
    body.collisionFilterMask = ~CHARACTER_GROUP;
    body.velocity.set(npc.velocity.x, 0, npc.velocity.z);
    npc.body = body;
  }

  private removeNpcBody(npc: TSFNpc) {
    if (!this.physics) { npc.body = null; return; }
    try { this.physics.removeNamedCharacterBody(npc.id); } catch { /* already gone */ }
    npc.body = null;
  }

  /** Coarse world-collision test for rocket flight (host provides; scans
   *  the studio store's collidable parts). */
  setWorldHitTest(fn: ((p: THREE.Vector3) => boolean) | null) { this.worldHitTest = fn; }

  // ─── Callbacks the host wires up ───

  onPlayerHurt(cb: (hp: number, max: number) => void) { this.onPlayerHurtCb = cb; }
  onPlayerDie(cb: () => void) { this.onPlayerDieCb = cb; }
  setPlaySound(cb: (name: string, volume: number) => void) { this.playSoundCb = cb; }

  // ─── Inputs the host pushes in ───

  /**
   * Read the live player transform from the per-frame bridge (written by
   * GamePlayerCharacter, see TSF_PLAYER_BRIDGE). Kept as a method so the
   * internal fields stay private.
   */
  updatePlayerTransform() {
    this.playerPos.set(TSF_PLAYER_BRIDGE.x, TSF_PLAYER_BRIDGE.y, TSF_PLAYER_BRIDGE.z);
    this.playerYaw = TSF_PLAYER_BRIDGE.camYaw;
  }

  /** The player's CURRENT camera view direction (for aiming). */
  getPlayerCamDir(): THREE.Vector3 {
    return new THREE.Vector3(TSF_PLAYER_BRIDGE.camX, TSF_PLAYER_BRIDGE.camY, TSF_PLAYER_BRIDGE.camZ);
  }

  getPlayerPos(): THREE.Vector3 { return this.playerPos; }
  getPlayerBodyYaw(): number { return TSF_PLAYER_BRIDGE.bodyYaw; }

  selectTool(tool: TSFToolId | null) {
    if (!this.active || this.player.selectedTool === tool) return;
    this.player.selectedTool = tool;
    this.rev++;
    const def = TSF_TOOLS.find((t) => t.id === tool);
    if (def?.drawSound) this.playSoundCb?.(def.drawSound, 0.5);
  }

  // ─── Rope slide (player) ───

  /**
   * The action button (E / world click) is ALSO the rope-slide hold:
   * when the player is near a rope's end and NOT attacking anything,
   * holding it charges the slide. The host calls pressAction() /
   * releaseAction() from the key + mouse handlers; a plain tap falls
   * through to the tool use.
   */
  pressAction(): 'tool' | 'rope-started' | 'none' {
    if (!this.active || !this.player.alive) return 'none';
    // Near a rope end (and no tool mid-cooldown spam)? Start the hold.
    const idx = this.nearestRopeEnd(this.playerPos);
    if (idx >= 0) {
      this.heldRopeIdx = idx;
      this.ropeHold = 0;
      this.player.ropeSlideProgress = 0;
      this.player.ropeSlideTarget = this.ropes[idx] ?? null;
      this.rev++;
      return 'rope-started';
    }
    // Otherwise it's a tool use.
    return this.playerUseTool() ? 'tool' : 'none';
  }

  releaseAction() {
    if (this.heldRopeIdx >= 0) {
      this.heldRopeIdx = -1;
      this.ropeHold = 0;
      this.player.ropeSlideProgress = 0;
      this.player.ropeSlideTarget = null;
      this.rev++;
    }
  }

  /** Index of the rope whose end platform is closest to `from` (within
   *  TSF_ROPE_SLIDE_RANGE of its top-center), or -1. Ties prefer the
   *  higher end (sliding UP is the useful direction). */
  private nearestRopeEnd(from: THREE.Vector3): number {
    let best = -1;
    let bestDist = Infinity;
    for (let i = 0; i < this.ropes.length; i++) {
      const r = this.ropes[i];
      const da = r.aTop.distanceTo(from);
      const db = r.bTop.distanceTo(from);
      const d = Math.min(da, db);
      if (d > TSF_ROPE_SLIDE_RANGE) continue;
      if (d < bestDist) { bestDist = d; best = i; }
    }
    return best;
  }

  /** Charge the player's hold; fires the slide when it fills. */
  private tickRopeHold(dt: number) {
    if (this.heldRopeIdx < 0) return;
    const rope = this.ropes[this.heldRopeIdx];
    if (!rope) { this.releaseAction(); return; }
    // Still in range of the end we grabbed?
    const d = Math.min(rope.aTop.distanceTo(this.playerPos), rope.bTop.distanceTo(this.playerPos));
    if (d > TSF_ROPE_SLIDE_RANGE + 2) { this.releaseAction(); return; }
    this.ropeHold += dt;
    this.player.ropeSlideProgress = Math.min(1, this.ropeHold / TSF_ROPE_SLIDE_TIME);
    if (this.ropeHold >= TSF_ROPE_SLIDE_TIME) {
      // Slide to the top of the OTHER end (the one we're not standing at).
      const atA = rope.aTop.distanceTo(this.playerPos) <= rope.bTop.distanceTo(this.playerPos);
      const dest = atA ? rope.bTop : rope.aTop;
      dest.y += 1.5; // stand on top of the platform
      this.onRopeSlideCb?.(dest);
      this.playSoundCb?.('used_tool', 0.5);
      this.releaseAction();
    } else {
      this.rev++;
    }
  }

  private onRopeSlideCb: ((dest: THREE.Vector3) => void) | null = null;
  onRopeSlide(cb: (dest: THREE.Vector3) => void) { this.onRopeSlideCb = cb; }

  /** Player used the selected tool (click / E). Returns true if it fired. */
  playerUseTool(): boolean {
    if (!this.active || !this.player.alive) return false;
    const tool = this.player.selectedTool;
    if (!tool) return false;
    if (this.player.cooldowns[tool] > 0) return false;
    const def = TSF_TOOLS.find((t) => t.id === tool);
    if (!def) return false;
    this.player.cooldowns[tool] = def.cooldown;
    if (def.useSound) this.playSoundCb?.(def.useSound, 0.55);

    // Tools aim along the CAMERA view direction (the crosshair), with the
    // same +Z-at-0 convention as the platform (atan2(x, z)).
    const cam = this.getPlayerCamDir();
    const fwd = new THREE.Vector3(cam.x, 0, cam.z);
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, 1);
    fwd.normalize();

    switch (tool) {
      case 'sword': {
        // The swing is VISIBLE: the arm chop plays (swingTimer drives the
        // renderer + the right-arm override) and damage lands on the
        // CONTACT frame (tick), not instantly.
        this.player.swingTimer = TSF_SWING_TIME;
        this.player.swingLanded = false;
        this.playSoundCb?.('tsf_sword_use', 0.55);
        break;
      }
      case 'bomb': {
        // Spec: spawn the bomb at the character's feet.
        const at = this.playerPos.clone();
        this.bombs.push({
          id: `tsf-bomb-${this.nextId++}`,
          position: at,
          timer: TSF_BOMB_FUSE,
          red: false,
          nextFlipIn: 1,               // first 1s tick
          alive: true,
        });
        this.rev++;
        break;
      }
      case 'bazooka': {
        // Launch along the full camera direction (pitch included).
        const origin = this.playerPos.clone();
        origin.y += 1.2; // hand height
        origin.addScaledVector(cam, 1.0);
        this.rockets.push({
          id: `tsf-rocket-${this.nextId++}`,
          position: origin,
          velocity: cam.clone().multiplyScalar(TSF_ROCKET_SPEED),
          life: TSF_ROCKET_LIFETIME,
          alive: true,
        });
        this.rev++;
        break;
      }
      case 'staff': {
        // Spec: on use, take the HP needed from all enemies in a 4x4x4
        // region and heal the player TO MAX. A full heal needs (max-hp);
        // enemies pay for it, damage split across them by proximity.
        const missing = Math.max(0, this.player.maxHp - this.player.hp);
        if (missing > 0) {
          // Candidates: enemies in range, closest first.
          const inRange = this.npcs
            .filter((n) => n.alive && n.team !== this.player.team && n.invincibleFor <= 0
              && n.position.distanceTo(this.playerPos) <= TSF_STAFF_RADIUS)
            .sort((a, b) => a.position.distanceTo(this.playerPos) - b.position.distanceTo(this.playerPos));
          let need = missing;
          for (const npc of inRange) {
            if (need <= 0) break;
            const before = npc.hp;
            const take = Math.min(need, before);
            this.damageNpc(npc.id, take, this.player.team);
            need -= Math.max(0, before - npc.hp);
          }
          // Whatever was collected heals the player (to max if fully paid).
          const collected = missing - need;
          if (collected > 0) {
            this.player.hp = Math.min(this.player.maxHp, this.player.hp + collected);
            this.onPlayerHurtCb?.(this.player.hp, this.player.maxHp);
          }
        }
        this.rev++;
        break;
      }
    }
    return true;
  }

  // ─── Damage ───

  /** Apply damage to the player (NPC sword). The host owns the respawn
   *  timing + body teleport (respawnPlayerEarly on the death callback). */
  damagePlayer(amount: number, fromTeam: TSFTeam) {
    if (!this.active || !this.player.alive) return;
    if (this.player.invincibleFor > 0) return;
    if (fromTeam === this.player.team) return; // friendly fire off
    this.player.hp = Math.max(0, this.player.hp - amount);
    this.onPlayerHurtCb?.(this.player.hp, this.player.maxHp);
    if (this.player.hp <= 0) {
      this.player.alive = false;
      this.player.deaths++;
      this.onPlayerDieCb?.();
    }
    this.rev++;
  }

  /** Damage an NPC (sword cone, blasts, staff drain). Handles death,
   *  kill credit + body removal. */
  private damageNpc(npcId: string, amount: number, fromTeam: TSFTeam) {
    const npc = this.npcs.find((n) => n.id === npcId);
    if (!npc || !npc.alive) return;
    if (npc.invincibleFor > 0) return;
    if (npc.team === fromTeam) return; // friendly fire off
    npc.hp = Math.max(0, npc.hp - amount);
    if (npc.hp <= 0) {
      npc.alive = false;
      npc.respawnIn = TSF_RESPAWN_DELAY;
      npc.velocity.set(0, 0, 0);
      this.removeNpcBody(npc);
      // Single-player: damage from the player's team is the player.
      if (fromTeam === this.player.team) this.player.kills++;
    }
    this.rev++;
  }

  /**
   * An explosion (bomb blast / rocket impact). Spec: "damage nearby
   * players based on pressure and range and push them the closer they
   * are" - damage and the push both scale with distance to the center,
   * and the push applies to the PLAYER too (the player has no cannon
   * body we own, so the host applies it via onPlayerKnockback).
   */
  private explode(position: THREE.Vector3, radius: number, ownerTeam: TSFTeam) {
    for (const npc of this.npcs) {
      if (!npc.alive || npc.team === ownerTeam) continue;
      if (npc.invincibleFor > 0) continue;
      const d = npc.position.distanceTo(position);
      if (d > radius) continue;
      this.damageNpc(npc.id, tsfBlastDamage(d, radius), ownerTeam);
      // Fling survivors (bodies only) - the closer, the harder.
      if (npc.alive && npc.body) {
        const dir = npc.position.clone().sub(position);
        dir.y = 0;
        if (dir.lengthSq() < 0.001) dir.set(Math.random() - 0.5, 0, Math.random() - 0.5);
        dir.normalize();
        const p = tsfBlastPush(d, radius);
        npc.body.velocity.x += dir.x * 16 * p;
        npc.body.velocity.z += dir.z * 16 * p;
        npc.body.velocity.y += 10 * p;
      }
    }
    // The player (if not the owner's team and not invincible).
    if (this.player.alive && this.player.invincibleFor <= 0 && this.player.team !== ownerTeam) {
      const d = this.playerPos.distanceTo(position);
      if (d <= radius) {
        this.damagePlayer(tsfBlastDamage(d, radius), ownerTeam);
        this.onPlayerKnockbackCb?.(position, radius, d);
      }
    }
    this.explosions.push({ id: `tsf-boom-${this.nextId++}`, position: position.clone(), radius, age: 0 });
    this.playSoundCb?.('explosion', 0.7);
    this.rev++;
  }

  private onPlayerKnockbackCb: ((from: THREE.Vector3, radius: number, dist: number) => void) | null = null;
  onPlayerKnockback(cb: (from: THREE.Vector3, radius: number, dist: number) => void) { this.onPlayerKnockbackCb = cb; }

  /** The attacker's frontal-cone sword hit. `fwd` is the ATTACK'S facing
   *  (+Z at yaw 0 convention - see the platform's targetRot math). */
  private resolveSwordHit(origin: THREE.Vector3, fwdX: number, fwdZ: number, attackerTeam: TSFTeam) {
    for (const npc of this.npcs) {
      if (!npc.alive || npc.team === attackerTeam) continue;
      if (npc.invincibleFor > 0) continue;
      const to = npc.position.clone().sub(origin);
      to.y = 0; // the swing is a horizontal arc
      const dist = to.length();
      if (dist > TSF_SWORD_RANGE) continue;
      if (dist > 0.001) {
        const dot = (fwdX * to.x + fwdZ * to.z) / dist;
        if (dot < Math.cos(TSF_SWORD_ARC)) continue;
      }
      this.damageNpc(npc.id, TSF_SWORD_DAMAGE, attackerTeam);
    }
    // The player can be hit by an NPC swing in the same arc.
    if (this.player.alive && this.player.team !== attackerTeam && this.player.invincibleFor <= 0) {
      const to = this.playerPos.clone().sub(origin);
      to.y = 0;
      const dist = to.length();
      if (dist <= TSF_SWORD_RANGE) {
        let inArc = true;
        if (dist > 0.001) {
          const dot = (fwdX * to.x + fwdZ * to.z) / dist;
          inArc = dot >= Math.cos(TSF_SWORD_ARC);
        }
        if (inArc) this.damagePlayer(TSF_SWORD_DAMAGE, attackerTeam);
      }
    }
  }

  // ─── Accessors ───

  getTeamSpawn(team: TSFTeam): { x: number; y: number; z: number } {
    const s = this.spawns[team];
    return { x: s.x, y: s.y, z: s.z };
  }

  currentPlayerTeam(): TSFTeam { return this.player.team; }

  /**
   * Re-roll the player's team + revive them IMMEDIATELY. The host calls
   * this on the onPlayerDie callback so the EXISTING death animation +
   * respawn flow (which owns the 1.35s death timer + the actual body
   * teleport) lands the player at the NEW team's spawn via
   * spawnPointOverride. The manager itself does not auto-revive.
   */
  respawnPlayerEarly() {
    this.player.team = pick(TSF_TEAMS).id;
    this.player.hp = TSF_MAX_HP;
    this.player.alive = true;
    this.player.invincibleFor = TSF_SPAWN_INVINCIBLE;
    this.rev++;
  }

  getNpc(id: string): TSFNpc | undefined { return this.npcs.find((n) => n.id === id); }

  getPlayerState(): TSFPlayerState { return { ...this.player, cooldowns: { ...this.player.cooldowns } }; }

  getBombs(): ReadonlyArray<TSFBomb> { return this.bombs; }
  getRockets(): ReadonlyArray<TSFRocket> { return this.rockets; }
  getExplosions(): ReadonlyArray<TSFExplosion> { return this.explosions; }

  getSnapshot(): TSFSnapshot {
    return {
      active: this.active,
      player: this.getPlayerState(),
      npcs: this.npcs.map((n) => ({ ...n, position: n.position.clone(), velocity: n.velocity.clone() })),
      rev: this.rev,
    };
  }

  // ─── Per-frame tick (call from useFrame) ───

  tick(dt: number) {
    if (!this.active) return;
    dt = Math.min(dt, 1 / 20);

    // Player timers.
    for (const k of Object.keys(this.player.cooldowns)) {
      if (this.player.cooldowns[k] > 0) this.player.cooldowns[k] = Math.max(0, this.player.cooldowns[k] - dt);
    }
    if (this.player.invincibleFor > 0) {
      this.player.invincibleFor = Math.max(0, this.player.invincibleFor - dt);
      if (this.player.invincibleFor === 0) this.rev++;
    }

    // Player sword swing: the arm chop is visible; damage lands on the
    // CONTACT frame (60% through the swing) - once per swing.
    if (this.player.swingTimer > 0) {
      this.player.swingTimer = Math.max(0, this.player.swingTimer - dt);
      if (!this.player.swingLanded && this.player.swingTimer <= TSF_SWING_TIME * (1 - TSF_SWING_CONTACT_AT)) {
        this.player.swingLanded = true;
        const cam = this.getPlayerCamDir();
        const fwdX = cam.x, fwdZ = cam.z;
        const n = Math.hypot(fwdX, fwdZ) || 1;
        this.resolveSwordHit(this.playerPos, fwdX / n, fwdZ / n, this.player.team);
      }
      this.rev++;
    }

    // Staff regen while held (notify on integer crossings only, so the
    // store isn't written 60x/s).
    if (this.player.selectedTool === 'staff' && this.player.alive && this.player.hp < this.player.maxHp) {
      const before = Math.floor(this.player.hp);
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + TSF_STAFF_REGEN * dt);
      if (Math.floor(this.player.hp) !== before) {
        this.onPlayerHurtCb?.(this.player.hp, this.player.maxHp);
        this.rev++;
      }
    }

    // Rope slide hold (if one is charging).
    this.tickRopeHold(dt);

    // Bombs: spec fuse - 1s black->red ticks, 0.25s ticks for the last
    // 2s, each flip plays a tick sound; timer 0 -> blast.
    for (const b of this.bombs) {
      if (!b.alive) continue;
      b.timer -= dt;
      b.nextFlipIn -= dt;
      const lastStretch = b.timer <= 2;
      if (b.nextFlipIn <= 0 && b.timer > 0) {
        b.red = !b.red;
        b.nextFlipIn = lastStretch ? 0.25 : 1;
        this.playSoundCb?.('used_tool', 0.3); // the tick
        this.rev++;
      }
      if (b.timer <= 0) {
        b.alive = false;
        this.explode(b.position, TSF_BOMB_RADIUS, this.player.team);
      }
    }
    this.bombs = this.bombs.filter((b) => b.alive);

    // Rockets: fly straight until they hit something, someone, or decay.
    for (const r of this.rockets) {
      if (!r.alive) continue;
      r.position.addScaledVector(r.velocity, dt);
      r.life -= dt;
      if (r.life <= 0) {
        r.alive = false;
        this.explode(r.position, TSF_ROCKET_RADIUS, this.player.team);
        continue;
      }
      if (this.worldHitTest && this.worldHitTest(r.position)) {
        r.alive = false;
        this.explode(r.position, TSF_ROCKET_RADIUS, this.player.team);
        continue;
      }
      for (const npc of this.npcs) {
        if (!npc.alive || npc.team === this.player.team) continue;
        if (npc.position.distanceTo(r.position) < 1.4) {
          r.alive = false;
          this.explode(r.position, TSF_ROCKET_RADIUS, this.player.team);
          break;
        }
      }
    }
    this.rockets = this.rockets.filter((r) => r.alive);

    // Explosions age out (the renderer fades them well before this).
    for (const e of this.explosions) e.age += dt;
    if (this.explosions.length) this.explosions = this.explosions.filter((e) => e.age < 1);

    // NPCs.
    for (const npc of this.npcs) {
      if (npc.attackCooldown > 0) npc.attackCooldown = Math.max(0, npc.attackCooldown - dt);
      if (npc.invincibleFor > 0) npc.invincibleFor = Math.max(0, npc.invincibleFor - dt);
      if (!npc.alive) {
        npc.respawnIn = Math.max(0, npc.respawnIn - dt);
        if (npc.respawnIn === 0) this.respawnNpc(npc);
        continue;
      }
      // NPC sword swing: contact-timed damage, same as the player's.
      if (npc.swingTimer > 0) {
        npc.swingTimer = Math.max(0, npc.swingTimer - dt);
        if (!npc.swingLanded && npc.swingTimer <= TSF_SWING_TIME * (1 - TSF_SWING_CONTACT_AT)) {
          npc.swingLanded = true;
          const fwdX = Math.sin(npc.yaw), fwdZ = Math.cos(npc.yaw); // +Z at yaw 0
          // The swing hits the player (NPC vs NPC damage is modeled as
          // the target's own AI swing - see tickNpcAi).
          this.resolveSwordHit(npc.position, fwdX, fwdZ, npc.team);
        }
        this.rev++;
      }
      // With a body: cannon owns the motion - mirror it into npc.position
      // (feet = center - H/2) before the AI reads it.
      if (npc.body) {
        npc.position.set(npc.body.position.x, npc.body.position.y - TSF_NPC_HITBOX.y / 2, npc.body.position.z);
      }
      // Void check (fallen / flung off the map).
      if (npc.position.y < TSF_VOID_Y) {
        npc.hp = 0;
        npc.alive = false;
        npc.respawnIn = TSF_RESPAWN_DELAY;
        npc.velocity.set(0, 0, 0);
        this.removeNpcBody(npc);
        this.rev++;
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
    npc.heldTool = null;
    npc.targetId = null;
    npc.velocity.set(0, 0, 0);
    npc.swingTimer = 0;
    npc.swingLanded = false;
    npc.stuckFor = 0;
    npc.wiggleFor = 0;
    npc.wiggleDir = 1;
    npc.ropeSlideFor = 0;
    npc.walkPhase = 0;
    this.addNpcBody(npc);
    if (npc.body) npc.body.velocity.set(0, 0, 0);
    this.rev++;
  }

  // ─── NPC AI ───

  private tickNpcAi(npc: TSFNpc, dt: number) {
    const target = this.nearestEnemy(npc);
    npc.targetId = target ? target.id : null;

    if (!target) {
      npc.velocity.set(0, 0, 0);
      this.decayWalk(npc, dt);
      npc.stuckFor = 0;
      npc.ropeSlideFor = 0;
      this.applyNpcVelocity(npc);
      return;
    }

    const toTarget = target.pos.clone().sub(npc.position);
    const dist = toTarget.length();
    const heightGap = Math.abs(toTarget.y);

    // BOMB FEAR (spec: retreat/scared mechanic for bombs): a live bomb
    // near an NPC overrides everything - run directly away from it.
    // The blast radius (5) is the danger zone; we use 8 for margin.
    const bomb = this.nearestThreateningBomb(npc.position);
    if (bomb) {
      npc.mode = 'flee-bomb';
      npc.heldTool = null;
      npc.ropeSlideFor = 0;
      const away = npc.position.clone().sub(bomb.position);
      away.y = 0;
      if (away.lengthSq() < 0.001) away.set(Math.random() - 0.5, 0, Math.random() - 0.5);
      away.normalize();
      npc.velocity.copy(away).multiplyScalar(TSF_NPC_SPEED);
      // Face where we're running (the +Z-at-0 convention, like the player).
      npc.yaw = this.lerpAngle(npc.yaw, Math.atan2(away.x, away.z), Math.min(1, dt * 10));
      this.advanceWalk(npc, dt);
      this.applyNpcVelocity(npc);
      return;
    }

    const toTargetFlat = toTarget.clone(); toTargetFlat.y = 0;
    const flatDist = toTargetFlat.length() || 0.001;
    const desiredYaw = Math.atan2(toTargetFlat.x, toTargetFlat.z); // +Z at 0

    // The body faces the MOVEMENT direction; when standing (attacking),
    // face the target.
    npc.yaw = this.lerpAngle(npc.yaw, desiredYaw, Math.min(1, dt * 8));

    const lowHp = npc.hp / npc.maxHp < TSF_FLEE_HP_PCT && npc.invincibleFor <= 0;

    if (lowHp) {
      npc.mode = 'flee';
      npc.heldTool = null;
      npc.ropeSlideFor = 0;
      const away = toTargetFlat.clone().multiplyScalar(-1).normalize();
      npc.velocity.copy(away).multiplyScalar(TSF_NPC_SPEED);
      this.advanceWalk(npc, dt);
      this.applyNpcVelocity(npc);
      return;
    }

    // The target is on a different level and we're near a rope end: slide
    // up/down to them instead of hugging the platform edge (a 2s NPC
    // hold - players must hold 5s, NPCs get a break for pace).
    if (heightGap > 3 && dist > 6) {
      const ropeIdx = this.nearestRopeEnd(npc.position);
      if (ropeIdx >= 0) {
        npc.ropeSlideFor += dt;
        if (npc.ropeSlideFor >= 2) {
          const rope = this.ropes[ropeIdx];
          const atA = rope.aTop.distanceTo(npc.position) <= rope.bTop.distanceTo(npc.position);
          const dest = (atA ? rope.bTop : rope.aTop).clone();
          dest.x += (Math.random() - 0.5) * 2;
          dest.z += (Math.random() - 0.5) * 2;
          dest.y += 1.5;
          if (npc.body) {
            npc.body.position.set(dest.x, dest.y + TSF_NPC_HITBOX.y / 2, dest.z);
            npc.body.velocity.set(0, 0, 0);
          }
          npc.position.copy(dest);
          npc.ropeSlideFor = 0;
          this.rev++;
        }
        // While charging, keep walking toward the rope end (feels alive).
        const rope = this.ropes[ropeIdx];
        const end = rope.aTop.distanceTo(npc.position) <= rope.bTop.distanceTo(npc.position)
          ? rope.aTop : rope.bTop;
        const toEnd = end.clone().sub(npc.position);
        toEnd.y = 0;
        if (toEnd.lengthSq() > 4) {
          npc.mode = 'chase';
          npc.velocity.copy(toEnd.normalize()).multiplyScalar(TSF_NPC_SPEED);
          this.advanceWalk(npc, dt);
          this.applyNpcVelocity(npc);
        } else {
          npc.velocity.set(0, 0, 0);
          this.decayWalk(npc, dt);
          this.applyNpcVelocity(npc);
        }
        return;
      }
      npc.ropeSlideFor = 0;
    } else {
      npc.ropeSlideFor = 0;
    }

    if (flatDist <= 2.6) {
      npc.mode = 'attack';
      npc.heldTool = 'sword';
      npc.velocity.set(0, 0, 0);
      this.decayWalk(npc, dt);
      this.applyNpcVelocity(npc);
      // NPCs swing VISIBLY; damage lands at the swing's contact frame
      // (handled in tick), same as the player's swing.
      if (npc.attackCooldown <= 0 && npc.swingTimer <= 0) {
        npc.attackCooldown = TSF_SWORD_COOLDOWN + Math.random() * 0.4;
        npc.swingTimer = TSF_SWING_TIME;
        npc.swingLanded = false;
        this.playSoundCb?.('tsf_sword_use', 0.25);
      }
      return;
    }

    npc.mode = 'chase';
    npc.heldTool = 'sword';
    let dir = toTargetFlat.clone().normalize();

    // Unstick: if we WANT to move but our world position isn't changing
    // (a wall/tower between us and the target), sidestep for 0.7s.
    // Movement is measured on npc.position, which the tick mirrors from
    // the body each frame BEFORE the AI runs - so this reads the real
    // world result of last frame's push.
    if (npc.wiggleFor > 0) {
      npc.wiggleFor -= dt;
      // Sidestep = the chase direction rotated ±90°.
      const side = new THREE.Vector3(-dir.z * npc.wiggleDir, 0, dir.x * npc.wiggleDir);
      dir = side.normalize();
    } else if (npc.stuckFor >= 0.8) {
      // Give up on the straight line: wiggle, then reset the meter.
      npc.wiggleDir = Math.random() < 0.5 ? 1 : -1;
      npc.wiggleFor = 0.7;
      npc.stuckFor = 0;
    }
    // Advance the stuck meter by comparing against a stored probe. A
    // 0.8s window at walk speed should cover ~6 studs; moving less than
    // 0.8 studs means we're pinned.
    npc.stuckProbe = npc.stuckProbe ?? { x: npc.position.x, z: npc.position.z, t: 0 };
    npc.stuckProbe.t += dt;
    if (npc.stuckProbe.t >= 0.8) {
      const moved = Math.hypot(npc.position.x - npc.stuckProbe.x, npc.position.z - npc.stuckProbe.z);
      if (moved < 0.8) npc.stuckFor += npc.stuckProbe.t;
      else npc.stuckFor = 0;
      npc.stuckProbe = { x: npc.position.x, z: npc.position.z, t: 0 };
    }

    npc.velocity.copy(dir).multiplyScalar(TSF_NPC_SPEED);
    this.advanceWalk(npc, dt);
    this.applyNpcVelocity(npc);
  }

  /** Walk cycle driven by DISTANCE (like the player renderer): one full
   *  stride = ~0.5 studs of phase, advanced by actual movement speed, so
   *  the legs match the ground. */
  private advanceWalk(npc: TSFNpc, dt: number) {
    const speed = Math.hypot(npc.velocity.x, npc.velocity.z);
    // ~8 studs per full stride pair at walk speed; phase ~ distance * 1.6.
    npc.walkPhase += speed * dt * 1.6;
  }

  /** Settle the walk to a stop (fast decay, like the player's). */
  private decayWalk(npc: TSFNpc, dt: number) {
    if (Math.abs(npc.walkPhase) < 0.05) { npc.walkPhase = 0; return; }
    npc.walkPhase *= Math.max(0, 1 - dt * 6);
  }

  /** The closest LIVE bomb within the danger margin, or null. Bombs
   *  placed by ANY team scare every NPC (spec: retreat mechanic). */
  private nearestThreateningBomb(from: THREE.Vector3): TSFBomb | null {
    let best: TSFBomb | null = null;
    let bestD = Infinity;
    for (const b of this.bombs) {
      if (!b.alive) continue;
      const d = b.position.distanceTo(from);
      if (d < TSF_BOMB_RADIUS + 3 && d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  /** Push the AI's desired horizontal velocity into the world: onto the
   *  cannon body if it has one (gravity + collisions do the rest), else
   *  kinematic (physics not attached yet). */
  private applyNpcVelocity(npc: TSFNpc) {
    if (npc.body) {
      npc.body.velocity.x = npc.velocity.x;
      npc.body.velocity.z = npc.velocity.z;
    } else {
      // No body yet (physics world not ready): move directly so NPCs
      // aren't frozen at spawn during the first frames. Fixed 1/60 step
      // keeps it stable until the real world takes over.
      npc.position.x += npc.velocity.x * (1 / 60);
      npc.position.z += npc.velocity.z * (1 / 60);
    }
  }

  private nearestEnemy(npc: TSFNpc): { id: string | null; pos: THREE.Vector3; isPlayer: boolean } | null {
    let best: { id: string | null; pos: THREE.Vector3; isPlayer: boolean } | null = null;
    let bestDist = Infinity;
    if (this.player.alive && this.player.team !== npc.team) {
      const d = this.playerPos.distanceTo(npc.position);
      if (d < bestDist) { bestDist = d; best = { id: null, pos: this.playerPos.clone(), isPlayer: true }; }
    }
    for (const other of this.npcs) {
      if (other === npc || !other.alive) continue;
      if (other.team === npc.team) continue;
      const d = other.position.distanceTo(npc.position);
      if (d < bestDist) { bestDist = d; best = { id: other.id, pos: other.position.clone(), isPlayer: false }; }
    }
    return best;
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  private makeNpc(team: TSFTeam, indexInTeam: number): TSFNpc {
    // this.spawns[team] is already FEET-space (the probe applied the
    // part-top + 1.5 convention before tryStart stored it).
    const spawn = this.spawns[team].clone();
    const angle = (indexInTeam / TSF_NPCS_PER_TEAM) * Math.PI * 2;
    spawn.x += Math.cos(angle) * 2;
    spawn.z += Math.sin(angle) * 2;
    const av = randomAvatar();
    return {
      id: `tsf-npc-${this.nextId++}`,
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
      heldTool: null,
      swingTimer: 0,
      swingLanded: false,
      skin: av.skin,
      shirt: av.shirt,
      pants: av.pants,
      face: av.face,
      walkPhase: 0,
      targetId: null,
      stuckFor: 0,
      wiggleFor: 0,
      wiggleDir: 1,
      ropeSlideFor: 0,
    };
  }
}
