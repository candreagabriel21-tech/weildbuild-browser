// WeildBuild engine, game session.
// One object owns everything a running game needs: the physics world, the camera, the other players,
// the socket subscriptions and the teardown. The previous version spread this over a store, effects and
// timers, which is how leaving a world could leave state behind. Here:
//   - dispose() releases the physics world and every subscription; nothing survives a leave
//   - characters are simulated by their own player; the server only relays positions (20 Hz)
//   - ONE player simulates moving parts (the "sim owner", decided by the server). Everyone else
//     receives part transforms and treats those parts as solid moving ground, so they can stand on them
//   - when the sim owner leaves, the server names a new one and this session switches roles in place
// Plain TypeScript + the engine: no React, no three.js. Tested with a fake transport in tests/unit.

import { ThirdPersonCamera, type Occluder } from "../camera/ThirdPersonCamera";
import { PhysicsWorld, eulerFromQuatDeg } from "../physics/PhysicsWorld";
import { findSpawn, isRecord, normalizePart } from "../world/normalize";
import { isPart, type StudioPart, type StudioProjectState, type Vec3, type WorldSettings } from "../world/types";

export type SessionEvent =
  | { type: "chat"; id: string; username: string; message: string; timestamp: number }
  | { type: "playerJoined"; player: PlayerInfo }
  | { type: "playerLeft"; id: string; username: string; reason: string }
  | { type: "authority"; isMe: boolean; username: string }
  | { type: "closed"; message: string }
  | { type: "left" }
  | { type: "error"; code: string; message: string }
  | { type: "log"; kind: "info" | "warn" | "error"; text: string }
  | { type: "respawn" }
  | { type: "touch"; partId: string; fresh: boolean };

export interface PlayerInfo {
  id: string;
  username: string;
  avatar: unknown;
  isAuthority: boolean;
}

export interface RemotePlayer extends PlayerInfo {
  position: Vec3;
  /** Interpolation: from `from` to `to` over `t` (0 → 1). */
  from: Vec3;
  to: Vec3;
  t: number;
  yaw: number;
  walking: boolean;
  jumping: boolean;
  walk: number;
}

export interface SessionInput {
  /** -1..1 along the camera's forward axis. */
  forward: number;
  /** -1..1 along the camera's right axis. */
  strafe: number;
  jump: boolean;
  sprint: boolean;
  /** Mouse movement since the last frame (pixels). */
  lookDx: number;
  lookDy: number;
  /** Wheel movement since the last frame (pixels). */
  zoom: number;
}

export const IDLE_INPUT: SessionInput = { forward: 0, strafe: 0, jump: false, sprint: false, lookDx: 0, lookDy: 0, zoom: 0 };

export interface FrameState {
  /** Where to draw the local character this frame (feet). */
  position: Vec3;
  yaw: number;
  walking: boolean;
  jumping: boolean;
  sprinting: boolean;
  grounded: boolean;
  inWater: boolean;
  /** Interpolation factor for moving parts. */
  alpha: number;
  camera: ReturnType<ThirdPersonCamera["update"]>;
}

export interface SessionTransport {
  send(event: string, payload?: unknown): void;
  on(event: string, handler: (payload: unknown) => void): () => void;
  readonly socketId: string | null;
}

export interface SessionOptions {
  world: StudioProjectState;
  transport: SessionTransport;
  roomId: string;
  username: string;
  avatar: unknown;
  isAuthority: boolean;
  /** No server: solo games and studio test plays. Chat is echoed locally and nothing is sent. */
  solo?: boolean;
  /** Called when this player becomes or stops being the sim owner. */
  onAuthorityChanged?: (isAuthority: boolean) => void;
}

type PartUpdate = { id: string; p: [number, number, number]; r: [number, number, number] };

export type WorldOp = { k: "set"; part: StudioPart } | { k: "remove"; id: string } | { k: "impulse"; id: string; v: [number, number, number] };

const WALK_SPEED = 16;
const SPRINT_SPEED = 26;
const STATE_INTERVAL = 1 / 20;
const PARTS_INTERVAL = 1 / 10;
const FULL_SYNC_INTERVAL = 2;
const PARTS_PER_MESSAGE = 400;
const VOID_Y = -250;
const REMOTE_SMOOTHING = 0.12;

export class GameSession {
  readonly physics: PhysicsWorld;
  readonly camera: ThirdPersonCamera;
  readonly roomId: string;
  readonly username: string;
  readonly players = new Map<string, RemotePlayer>();
  /** Live parts of the world (the renderer draws these, not a stale copy). */
  readonly parts = new Map<string, StudioPart>();
  readonly chat: Array<{ id: string; username: string; message: string; timestamp: number }> = [];
  isAuthority: boolean;
  readonly world: StudioProjectState;
  /** Set by the renderer each frame: the interpolation factor and the viewport size (for scripts). */
  lastAlpha = 0;
  viewport = { w: 1, h: 1 };
  /** Last pointer position over the view (0..1 from the top-left) and whether the button is held. */
  pointer = { x: 0.5, y: 0.5, down: false };

  private readonly transport: SessionTransport;
  private readonly solo: boolean;
  private readonly avatar: unknown;
  private readonly listeners = new Set<(event: SessionEvent) => void>();
  private readonly unsubscribers: Array<() => void> = [];
  private readonly onAuthorityChanged?: (isAuthority: boolean) => void;
  private readonly settings: WorldSettings;
  private readonly occluder: Occluder;
  private yaw = 0;
  private stateTimer = 0;
  private partsTimer = 0;
  private syncTimer = 0;
  private seq = 0;
  private prevJump = false;
  private lastTouch = new Set<string>();
  private lastSent = new Map<string, string>();
  private disposed = false;
  private spawnPoint: Vec3;

  constructor(options: SessionOptions) {
    this.world = options.world;
    this.transport = options.transport;
    this.solo = options.solo ?? false;
    this.roomId = options.roomId;
    this.username = options.username;
    this.avatar = options.avatar;
    this.isAuthority = options.isAuthority;
    this.onAuthorityChanged = options.onAuthorityChanged;
    this.settings = options.world.worldSettings;
    this.occluder = {
      raycast: (origin, dir, maxDist) => this.physics.raycast(origin, dir, maxDist, true),
    };
    this.physics = new PhysicsWorld(options.world.physicsSettings);
    this.camera = new ThirdPersonCamera({
      occluder: this.occluder,
      canOrbit: this.settings.cameraCanOrbit,
      lookThroughObjects: this.settings.cameraCanLookThroughObjects,
    });
    this.spawnPoint = findSpawn(options.world);
    this.buildPhysics();
    this.bindTransport();
  }

  /** Local character (feet position) at the spawn point. */
  get position(): Vec3 | null {
    return this.physics.characterState?.position ?? null;
  }

  on(listener: (event: SessionEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Put the local character at the spawn point (also used after falling into the void). */
  spawn(): void {
    const p = this.spawnPoint;
    this.physics.createCharacter({ x: p.x, y: p.y + 0.05, z: p.z });
    this.physics.onCharacterTouch = (id) => this.noteTouch(id);
    this.yaw = 0;
    this.camera.snap({ x: p.x, y: p.y + 0.05, z: p.z });
  }

  /** Advance the game by `dt` seconds. Returns what to draw. */
  update(dt: number, input: SessionInput = IDLE_INPUT): FrameState {
    if (this.disposed) throw new Error("GameSession.update called after dispose()");
    this.camera.orbit(input.lookDx, input.lookDy);
    this.camera.zoom(input.zoom);
    const forward = clampUnit(input.forward);
    const strafe = clampUnit(input.strafe);
    const f = this.camera.forward();
    const r = this.camera.right();
    let moveX = f.x * forward + r.x * strafe;
    let moveZ = f.z * forward + r.z * strafe;
    const len = Math.hypot(moveX, moveZ);
    if (len > 1) {
      moveX /= len;
      moveZ /= len;
    }
    const speed = input.sprint ? SPRINT_SPEED : WALK_SPEED;
    const jump = input.jump && !this.prevJump;
    this.prevJump = input.jump;

    if (this.isAuthority) this.applyMovers(dt);
    const alpha = this.physics.step(dt, { moveX: moveX * speed, moveZ: moveZ * speed, jump });
    const state = this.physics.characterState;
    let position = this.physics.renderCharacter(alpha) ?? this.spawnPoint;
    if (state && (len > 0.05 || !this.settings.cameraCharacterLookLock)) {
      this.yaw = len > 0.05 ? Math.atan2(moveX, moveZ) : this.settings.cameraCharacterLookLock ? this.camera.yaw + Math.PI : this.yaw;
    }
    if (position.y < VOID_Y) {
      this.respawn();
      position = this.physics.renderCharacter(alpha) ?? this.spawnPoint;
    }
    const camera = this.camera.update(dt, position, this.yaw);
    for (const p of this.players.values()) {
      p.walk = (p.walk + dt * (p.walking ? 2.2 : 0)) % 1;
      p.position = lerpVec(p.from, p.to, Math.min(1, p.t));
      p.t += dt / REMOTE_SMOOTHING;
    }
    this.stateTimer += dt;
    if (this.stateTimer >= STATE_INTERVAL) {
      this.stateTimer = 0;
      const grounded = state?.grounded ?? true;
      this.transport.send("room:state", {
        roomId: this.roomId,
        x: position.x,
        y: position.y,
        z: position.z,
        yaw: this.yaw,
        walking: len > 0.05,
        jumping: !grounded && !(state?.inWater ?? false),
        sprint: input.sprint && len > 0.05,
      });
    }
    if (this.isAuthority) this.streamParts(dt);
    return {
      position,
      yaw: this.yaw,
      walking: len > 0.05,
      jumping: !(state?.grounded ?? true),
      sprinting: input.sprint,
      grounded: state?.grounded ?? true,
      inWater: state?.inWater ?? false,
      alpha,
      camera,
    };
  }

  sendChat(message: string): void {
    const text = message.trim().slice(0, 200);
    if (!text) return;
    if (this.solo) {
      // No server to echo it: show it at once.
      this.receiveChat({ id: `local-${Date.now()}`, username: this.username, message: text, timestamp: Date.now() });
      return;
    }
    this.transport.send("room:chat", { roomId: this.roomId, message: text });
  }

  private receiveChat(line: { id: string; username: string; message: string; timestamp: number }): void {
    this.chat.push(line);
    if (this.chat.length > 100) this.chat.shift();
    this.emit({ type: "chat", ...line });
  }

  /** Change the world from a script or game rule. Applied here and, on the sim owner, sent to everyone. */
  applyOp(op: WorldOp): void {
    if (this.disposed) return;
    switch (op.k) {
      case "set": {
        const part = normalizePart(op.part, op.part.id);
        if (!part) return;
        this.parts.set(part.id, part);
        this.physics.addPart(this.bodyFor(part));
        break;
      }
      case "remove":
        this.parts.delete(op.id);
        this.physics.remove(op.id);
        break;
      case "impulse":
        if (this.isAuthority) this.physics.impulse(op.id, { x: op.v[0], y: op.v[1], z: op.v[2] });
        break;
    }
    if (this.isAuthority) this.transport.send("room:op", { roomId: this.roomId, op: [op] });
  }

  /** Leave the session: tell the server, then release everything. */
  leave(): void {
    if (this.disposed) return;
    this.transport.send("room:leave", { roomId: this.roomId });
    this.dispose();
    this.emit({ type: "left" });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const u of this.unsubscribers) u();
    this.unsubscribers.length = 0;
    this.players.clear();
    this.parts.clear();
    this.physics.dispose();
  }

  // ---- internals ------------------------------------------------------------------------------------

  private buildPhysics(): void {
    for (const o of this.world.objects) {
      if (!isPart(o) || o.showInWorld === false || o.isScreenUi) continue;
      this.parts.set(o.id, o);
      if (o.canCollide) this.physics.addPart(this.bodyFor(o));
    }
    if (this.world.terrainHeightmap) this.physics.addHeightmap(this.world.terrainHeightmap);
    for (const w of this.world.waterBodies) {
      if (w.enabled) this.physics.addWater(w.position, w.size, this.world.physicsSettings.waterForce, w.flowDirection);
    }
    for (const j of this.world.joints) {
      if (this.isAuthority) this.physics.addJoint(j);
    }
  }

  /** Only the sim owner gives parts moving bodies; everyone else stands on them as solid moving ground. */
  private bodyFor(part: StudioPart): StudioPart {
    if (this.isAuthority || part.anchored) return part;
    return { ...part, anchored: true };
  }

  private bindTransport(): void {
    const t = this.transport;
    const sub = (event: string, handler: (payload: unknown) => void) => this.unsubscribers.push(t.on(event, handler));
    sub("room:playerJoined", (p) => {
      const player = readPlayer(p);
      if (player) this.addPlayer(player);
    });
    sub("room:playerState", (p) => this.applyPlayerState(p));
    sub("room:playerLeft", (p) => {
      const id = isRecord(p) && typeof p.id === "string" ? p.id : "";
      const username = isRecord(p) && typeof p.username === "string" ? p.username : "";
      if (id && this.players.delete(id)) this.emit({ type: "playerLeft", id, username, reason: isRecord(p) && typeof p.reason === "string" ? p.reason : "left" });
    });
    sub("room:parts", (p) => {
      if (this.isAuthority || !isRecord(p) || !Array.isArray(p.parts)) return;
      for (const raw of p.parts) {
        if (!isRecord(raw) || typeof raw.id !== "string") continue;
        const part = this.parts.get(raw.id);
        if (!part) continue;
        const pos = readTriple(raw.p);
        const rot = readTriple(raw.r);
        if (!pos || !rot) continue;
        part.position = { x: pos[0], y: pos[1], z: pos[2] };
        part.rotation = { x: rot[0], y: rot[1], z: rot[2] };
        this.physics.updatePart(part);
      }
    });
    sub("room:op", (p) => {
      if (this.isAuthority || !isRecord(p) || !Array.isArray(p.op)) return;
      for (const raw of p.op) {
        const op = readOp(raw);
        if (op) this.applyOp(op);
      }
    });
    sub("room:chat", (p) => {
      const username = isRecord(p) && typeof p.username === "string" ? p.username : "??";
      const message = isRecord(p) && typeof p.message === "string" ? p.message : "";
      if (!message) return;
      this.receiveChat({ id: isRecord(p) && typeof p.id === "string" ? p.id : `${Date.now()}`, username, message, timestamp: isRecord(p) && typeof p.timestamp === "number" ? p.timestamp : Date.now() });
    });
    sub("room:authority", (p) => {
      const isMe = this.isMe(isRecord(p) ? p.id : undefined, isRecord(p) ? p.username : undefined);
      if (isMe !== this.isAuthority) this.setAuthority(isMe);
      this.emit({ type: "authority", isMe, username: isRecord(p) && typeof p.username === "string" ? p.username : "" });
    });
    sub("room:closed", (p) => this.emit({ type: "closed", message: isRecord(p) && typeof p.message === "string" ? p.message : "This game session has ended." }));
    sub("room:error", (p) => this.emit({ type: "error", code: isRecord(p) && typeof p.code === "string" ? p.code : "error", message: isRecord(p) && typeof p.message === "string" ? p.message : "Something went wrong." }));
    // After a reconnect the server has forgotten the room: join again (the server answers with room:joined).
    sub("ready", () => t.send("room:join", { roomId: this.roomId, avatar: this.avatar }));
    sub("room:joined", (p) => {
      if (!isRecord(p) || p.roomId !== this.roomId) return;
      const players = Array.isArray(p.players) ? p.players.map(readPlayer).filter((x): x is PlayerInfo => !!x) : [];
      this.syncPlayers(players);
      const authority = p.isAuthority === true;
      if (authority !== this.isAuthority) this.setAuthority(authority);
    });
  }

  private isMe(id: unknown, username: unknown): boolean {
    const socketId = this.transport.socketId;
    if (typeof id === "string" && socketId) return id === socketId;
    return typeof username === "string" && username === this.username;
  }

  private syncPlayers(players: PlayerInfo[]): void {
    const seen = new Set<string>();
    for (const p of players) {
      seen.add(p.id);
      if (this.isMe(p.id, p.username)) continue;
      if (!this.players.has(p.id)) this.addPlayer(p);
      else this.players.get(p.id)!.isAuthority = p.isAuthority;
    }
    for (const id of [...this.players.keys()]) if (!seen.has(id)) this.players.delete(id);
  }

  /** Add (or refresh) another player. Own entries are ignored. */
  addPlayer(info: PlayerInfo): void {
    if (this.isMe(info.id, info.username)) return;
    const s = this.spawnPoint;
    this.players.set(info.id, { ...info, position: { ...s }, from: { ...s }, to: { ...s }, yaw: 0, walking: false, jumping: false, walk: 0, t: 1 });
    this.emit({ type: "playerJoined", player: info });
  }

  private applyPlayerState(p: unknown): void {
    if (!isRecord(p) || typeof p.id !== "string") return;
    if (this.isMe(p.id, p.username)) return;
    let player = this.players.get(p.id);
    if (!player) {
      // A state packet can arrive before the join notice: create the player from what we know.
      if (typeof p.username !== "string") return;
      this.addPlayer({ id: p.id, username: p.username, avatar: null, isAuthority: false });
      player = this.players.get(p.id);
      if (!player) return;
    }
    const pos = readTriple([p.x, p.y, p.z]);
    if (!pos) return;
    player.from = { ...player.position };
    player.to = { x: pos[0], y: pos[1], z: pos[2] };
    player.t = 0;
    player.yaw = typeof p.yaw === "number" && Number.isFinite(p.yaw) ? p.yaw : 0;
    player.walking = p.walking === true;
    player.jumping = p.jumping === true;
  }

  private setAuthority(isAuthority: boolean): void {
    this.isAuthority = isAuthority;
    // Moving parts switch between simulated bodies and solid moving ground.
    for (const part of this.parts.values()) {
      if (part.anchored || !part.canCollide) continue;
      this.physics.addPart(this.bodyFor(part));
    }
    if (isAuthority) {
      for (const j of this.world.joints) this.physics.addJoint(j);
      this.lastSent.clear();
    }
    this.onAuthorityChanged?.(isAuthority);
  }

  /** Body movers push dynamic parts (sim owner only; others see the result through the part stream). */
  private applyMovers(dt: number): void {
    for (const [id, part] of this.parts) {
      if (part.anchored || part.bodyMovers.length === 0) continue;
      for (const m of part.bodyMovers) {
        if (!m.enabled) continue;
        if (m.type === "BodyVelocity" && m.velocity) this.physics.setVelocity(id, m.velocity);
        else if (m.type === "BodyThrust" && m.force) this.physics.impulse(id, { x: m.force.x * dt, y: m.force.y * dt, z: m.force.z * dt });
        else if (m.type === "BodyForce" && m.force) this.physics.impulse(id, { x: m.force.x * dt, y: m.force.y * dt, z: m.force.z * dt });
        else if (m.type === "BodyAngularVelocity" && m.angularVelocity) this.physics.setAngularVelocity(id, m.angularVelocity);
        else if (m.type === "BodyAngularVelocity") this.physics.setAngularVelocity(id, { x: 0, y: 90, z: 0 });
      }
    }
  }

  /** The sim owner tells everyone where the moving parts are: changed ones 10x a second, all of them every 2 seconds. */
  private streamParts(dt: number): void {
    this.partsTimer += dt;
    this.syncTimer += dt;
    if (this.partsTimer < PARTS_INTERVAL) return;
    this.partsTimer = 0;
    const full = this.syncTimer >= FULL_SYNC_INTERVAL;
    if (full) {
      this.syncTimer = 0;
      this.lastSent.clear();
    }
    let batch: PartUpdate[] = [];
    for (const [id, part] of this.parts) {
      if (part.anchored || !part.canCollide || !this.physics.has(id)) continue;
      const p = this.physics.renderPosition(id, 1);
      if (!p) continue;
      const q = this.physics.renderQuaternion(id, 1);
      const e = eulerFromQuatDeg(q);
      const r: [number, number, number] = [e.x, e.y, e.z];
      const signature = `${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)},${r[0].toFixed(1)},${r[1].toFixed(1)},${r[2].toFixed(1)}`;
      if (!full && this.lastSent.get(id) === signature) continue;
      this.lastSent.set(id, signature);
      part.position = { x: p.x, y: p.y, z: p.z };
      part.rotation = e;
      batch.push({ id, p: [p.x, p.y, p.z], r });
      if (batch.length === PARTS_PER_MESSAGE) {
        this.flush(batch);
        batch = [];
      }
    }
    this.flush(batch);
  }

  /** Send one batch (the server accepts at most 400 parts per message). */
  private flush(batch: PartUpdate[]): void {
    if (batch.length === 0) return;
    this.seq += 1;
    this.transport.send("room:parts", { roomId: this.roomId, seq: this.seq, parts: batch });
  }

  /** A message for the game's console/HUD (script output, script errors). */
  log(kind: "info" | "warn" | "error", text: string): void {
    this.emit({ type: "log", kind, text });
  }

  private noteTouch(partId: string): void {
    const fresh = !this.lastTouch.has(partId);
    this.lastTouch.add(partId);
    if (fresh) this.emit({ type: "touch", partId, fresh: true });
  }

  private respawn(): void {
    const p = this.spawnPoint;
    this.physics.teleportCharacter({ x: p.x, y: p.y + 0.05, z: p.z });
    this.camera.snap({ x: p.x, y: p.y + 0.05, z: p.z });
    this.emit({ type: "respawn" });
  }

  private emit(event: SessionEvent): void {
    for (const l of this.listeners) {
      try {
        l(event);
      } catch {
        // A listener failing must not take the session down.
      }
    }
  }
}

// ---- helpers -------------------------------------------------------------------------------------------

function clampUnit(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(-1, v)) : 0;
}

function lerpVec(a: Vec3, b: Vec3, t: number): Vec3 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}

function readTriple(v: unknown): [number, number, number] | null {
  if (!Array.isArray(v) || v.length !== 3) return null;
  const [a, b, c] = v as unknown[];
  if (typeof a !== "number" || typeof b !== "number" || typeof c !== "number" || !Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) return null;
  return [a, b, c];
}

function readPlayer(p: unknown): PlayerInfo | null {
  if (!isRecord(p) || typeof p.id !== "string" || typeof p.username !== "string") return null;
  return { id: p.id, username: p.username, avatar: p.avatar ?? null, isAuthority: p.isAuthority === true };
}

function readOp(raw: unknown): WorldOp | null {
  if (!isRecord(raw)) return null;
  if (raw.k === "set" && isRecord(raw.part) && typeof raw.part.id === "string") return { k: "set", part: normalizePart(raw.part, raw.part.id) as StudioPart };
  if (raw.k === "remove" && typeof raw.id === "string") return { k: "remove", id: raw.id };
  if (raw.k === "impulse" && typeof raw.id === "string") {
    const v = readTriple(raw.v);
    if (v) return { k: "impulse", id: raw.id, v };
  }
  return null;
}
