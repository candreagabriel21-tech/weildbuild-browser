// WeildBuild browser, unit tests: the game session (lifecycle + multiplayer sync).
// Two sessions are wired through a fake server that relays messages exactly like the real one.
// Run: npm test

import assert from "node:assert/strict";
import test, { before } from "node:test";
import { GameSession, IDLE_INPUT, type PlayerInfo, type SessionEvent, type SessionTransport } from "../../src/engine/session/GameSession";
import { initPhysics } from "../../src/engine/physics/PhysicsWorld";
import { createEmptyWorld, normalizePart } from "../../src/engine/world/normalize";
import { isPart, type StudioPart, type StudioProjectState } from "../../src/engine/world/types";

before(async () => {
  await initPhysics();
});

type Handler = (payload: unknown) => void;

const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: expected ${b} ±${tol}, got ${a}`);

/** A client-side connection: records what was sent and lets a server push events in. */
class FakeTransport implements SessionTransport {
  readonly sent: Array<{ event: string; payload: unknown }> = [];
  private handlers = new Map<string, Set<Handler>>();
  /** The server side of this connection (set by FakeServer.join). */
  server: ((event: string, payload: unknown) => void) | null = null;
  constructor(readonly socketId: string) {}
  send(event: string, payload?: unknown): void {
    this.sent.push({ event, payload });
    this.server?.(event, payload);
  }
  on(event: string, handler: Handler): () => void {
    let set = this.handlers.get(event);
    if (!set) this.handlers.set(event, (set = new Set()));
    set.add(handler);
    return () => set!.delete(handler);
  }
  push(event: string, payload: unknown): void {
    for (const h of this.handlers.get(event) || []) h(payload);
  }
  get listenerCount(): number {
    return [...this.handlers.values()].reduce((n, s) => n + s.size, 0);
  }
  sentOf(event: string): Array<Record<string, unknown>> {
    return this.sent.filter((m) => m.event === event).map((m) => (m.payload ?? {}) as Record<string, unknown>);
  }
}

/** Mirrors the real server's relay rules for the room events the session uses. */
class FakeServer {
  readonly transports = new Map<string, FakeTransport>();
  join(t: FakeTransport, username: string, isAuthority: boolean, players: PlayerInfo[]): void {
    this.transports.set(t.socketId, t);
    if (isAuthority) this.authority = t;
    // Like the real server: only the current sim owner may broadcast parts and operations.
    const routes: Record<string, Handler> = {
      "room:state": (p) => this.toOthers(t, "room:playerState", { id: t.socketId, username, ...(p as object) }),
      "room:parts": (p) => this.authority === t && this.toOthers(t, "room:parts", { seq: (p as { seq: unknown }).seq, parts: (p as { parts: unknown }).parts }),
      "room:op": (p) => this.authority === t && this.toOthers(t, "room:op", { op: (p as { op: unknown }).op }),
      "room:chat": (p) => this.toAll("room:chat", { id: `c${this.chatCount++}`, username, message: (p as { message: unknown }).message, timestamp: 1 }),
      "room:leave": () => this.toOthers(t, "room:playerLeft", { id: t.socketId, username, reason: "leave" }),
    };
    t.server = (event, payload) => routes[event]?.(payload);
    t.push("room:joined", { roomId: "room1", gameId: "g1", isAuthority, players });
  }
  chatCount = 0;
  authority: FakeTransport | null = null;
  private toOthers(from: FakeTransport, event: string, payload: unknown): void {
    for (const t of this.transports.values()) if (t !== from) t.push(event, payload);
  }
  toAll(event: string, payload: unknown): void {
    for (const t of this.transports.values()) t.push(event, payload);
  }
}

function world(): StudioProjectState {
  const w = createEmptyWorld();
  w.objects.push(normalizePart({ id: "crate", type: "Block", position: { x: 6, y: 6, z: 6 }, size: { x: 2, y: 2, z: 2 }, anchored: false }, "crate")!);
  return w;
}

function run(session: GameSession, seconds: number, input = IDLE_INPUT) {
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps; i++) session.update(1 / 60, input);
}

test("a session builds physics from the world, spawns the character and produces drawable frames", () => {
  const t = new FakeTransport("s1");
  const s = new GameSession({ world: world(), transport: t, roomId: "room1", username: "ada", avatar: null, isAuthority: true });
  assert.equal(s.parts.size, 3, "baseplate, spawn and crate are live parts (the spawn is drawn but not collidable)");
  assert.equal(s.physics.has("spawn"), false);
  s.spawn();
  const first = s.update(1 / 60);
  assert.ok(Number.isFinite(first.position.x) && Number.isFinite(first.camera.position.y));
  run(s, 1);
  const f = s.update(1 / 60);
  near(f.position.y, 0, 0.05, "standing on the baseplate");
  assert.equal(f.grounded, true);
  assert.equal(f.walking, false);
  // State goes out 20 times a second.
  const states = t.sentOf("room:state");
  assert.ok(states.length >= 19 && states.length <= 22, `state packets (${states.length})`);
  assert.equal(states[0].roomId, "room1");
  s.dispose();
});

test("walking moves the character along the camera's forward axis; jump needs a fresh press", () => {
  const s = new GameSession({ world: world(), transport: new FakeTransport("s1"), roomId: "r", username: "ada", avatar: null, isAuthority: true });
  s.spawn();
  const start = s.position!;
  run(s, 1, { ...IDLE_INPUT, forward: 1 });
  const moved = s.position!;
  assert.ok(moved.z < start.z - 8, `forward is -z at yaw 0 (dz=${(moved.z - start.z).toFixed(2)})`);
  assert.ok(Math.abs(moved.x - start.x) < 0.5);
  // Turning the camera changes what "forward" means.
  s.camera.yaw = Math.PI / 2;
  const before = s.position!;
  run(s, 0.5, { ...IDLE_INPUT, forward: 1 });
  assert.ok(s.position!.x < before.x - 3, "forward is now -x");
  // Holding jump does not bounce forever: it is edge-triggered.
  let peak = 0;
  const held = { ...IDLE_INPUT, jump: true };
  for (let i = 0; i < 180; i++) {
    s.update(1 / 60, held);
    peak = Math.max(peak, s.position!.y);
  }
  assert.ok(peak > 5 && peak < 8.5, `one jump from a held key (peak ${peak.toFixed(2)})`);
  s.dispose();
});

test("the sim owner streams moving parts; the other player stands on them as solid ground", () => {
  const server = new FakeServer();
  const ta = new FakeTransport("A");
  const tb = new FakeTransport("B");
  const players: PlayerInfo[] = [
    { id: "A", username: "ada", avatar: null, isAuthority: true },
    { id: "B", username: "ben", avatar: null, isAuthority: false },
  ];
  const a = new GameSession({ world: world(), transport: ta, roomId: "room1", username: "ada", avatar: null, isAuthority: true });
  const b = new GameSession({ world: world(), transport: tb, roomId: "room1", username: "ben", avatar: null, isAuthority: false });
  server.join(ta, "ada", true, players);
  server.join(tb, "ben", false, players);
  a.spawn();
  b.spawn();
  run(a, 1.5);
  assert.ok(a.parts.get("crate")!.position.y < 1.5, `the owner's crate fell (y=${a.parts.get("crate")!.position.y.toFixed(2)})`);
  const batches = ta.sentOf("room:parts");
  assert.ok(batches.length > 5, "the owner streamed part transforms");
  assert.ok(batches.some((b) => (b.parts as Array<{ id: string }>).some((p) => p.id === "crate")), "the crate's transform was sent");
  // Once the crate rests it is only re-sent by the periodic full sync (new joiners catch up).
  const before = batches.length;
  run(a, 1.5);
  const later = ta.sentOf("room:parts").slice(before);
  assert.ok(later.length >= 1 && later.length <= 3, `a resting part is not streamed continuously (${later.length} batches)`);
  assert.ok((later.at(-1)!.parts as Array<{ id: string }>).some((p) => p.id === "crate"), "the full sync includes it");
  run(b, 1.5);
  const crate = b.parts.get("crate")!;
  assert.ok(crate.position.y < 1.5, `the other player's crate mirrors the owner (y=${crate.position.y.toFixed(2)})`);
  assert.ok(b.players.has("A"), "ada is visible to ben");
  assert.ok(a.players.has("B"), "ben is visible to ada");
  a.dispose();
  b.dispose();
});

test("world operations from the owner are applied by everyone", () => {
  const server = new FakeServer();
  const ta = new FakeTransport("A");
  const tb = new FakeTransport("B");
  const a = new GameSession({ world: world(), transport: ta, roomId: "room1", username: "ada", avatar: null, isAuthority: true });
  const b = new GameSession({ world: world(), transport: tb, roomId: "room1", username: "ben", avatar: null, isAuthority: false });
  server.join(ta, "ada", true, []);
  server.join(tb, "ben", false, []);
  a.applyOp({ k: "set", part: normalizePart({ id: "tower", type: "Block", position: { x: 0, y: 20, z: 0 }, size: { x: 4, y: 4, z: 4 } }, "tower")! });
  a.applyOp({ k: "remove", id: "crate" });
  assert.ok(b.parts.has("tower"), "the new part arrived");
  assert.equal(b.parts.has("crate"), false, "the removal arrived");
  assert.equal(b.physics.has("tower"), true);
  assert.equal(b.physics.has("crate"), false);
  // A non-owner's operation changes only its own view and is not broadcast.
  const opsBefore = tb.sentOf("room:op").length;
  b.applyOp({ k: "remove", id: "tower" });
  assert.equal(tb.sentOf("room:op").length, opsBefore);
  assert.equal(b.parts.has("tower"), false);
  assert.equal(a.parts.has("tower"), true);
  a.dispose();
  b.dispose();
});

test("authority hand-over switches roles in place", () => {
  const server = new FakeServer();
  const ta = new FakeTransport("A");
  const tb = new FakeTransport("B");
  const changesA: boolean[] = [];
  const changesB: boolean[] = [];
  const a = new GameSession({ world: world(), transport: ta, roomId: "room1", username: "ada", avatar: null, isAuthority: true, onAuthorityChanged: (v) => changesA.push(v) });
  const b = new GameSession({ world: world(), transport: tb, roomId: "room1", username: "ben", avatar: null, isAuthority: false, onAuthorityChanged: (v) => changesB.push(v) });
  server.join(ta, "ada", true, []);
  server.join(tb, "ben", false, []);
  const eventsB: SessionEvent[] = [];
  b.on((e) => eventsB.push(e));
  assert.deepEqual(changesA, []);
  assert.deepEqual(changesB, []);
  // ada leaves; the server names ben.
  server.toAll("room:authority", { id: "B", username: "ben" });
  assert.equal(a.isAuthority, false);
  assert.equal(b.isAuthority, true);
  assert.deepEqual(changesA, [false]);
  assert.deepEqual(changesB, [true]);
  assert.ok(eventsB.some((e) => e.type === "authority" && e.isMe));
  // ben now simulates: his crate falls and he streams it.
  run(b, 1.5);
  assert.ok(tb.sentOf("room:parts").length > 5);
  assert.ok(b.parts.get("crate")!.position.y < 1.5);
  a.dispose();
  b.dispose();
});

test("players appear, move smoothly and disappear", () => {
  const t = new FakeTransport("s1");
  const s = new GameSession({ world: world(), transport: t, roomId: "r", username: "ada", avatar: null, isAuthority: true });
  const events: SessionEvent[] = [];
  s.on((e) => events.push(e));
  t.push("room:playerJoined", { id: "X", username: "max", avatar: { skin: "#fff" }, isAuthority: false });
  assert.ok(s.players.get("X"), "max appeared");
  const spawnY = s.players.get("X")!.position.y;
  t.push("room:playerState", { id: "X", username: "max", x: 10, y: 3, z: -4, yaw: 1, walking: true, jumping: false, sprint: false });
  const startY = s.players.get("X")!.position.y;
  run(s, 0.3);
  const p = s.players.get("X")!;
  assert.ok(Math.abs(p.position.x - 10) < 0.05 && Math.abs(p.position.y - 3) < 0.05, "interpolated to the new place");
  assert.ok(startY !== p.position.y || spawnY !== 3);
  assert.equal(p.walking, true);
  assert.ok(p.walk > 0, "walk cycle advances while walking");
  // Own state packets are ignored.
  t.push("room:playerState", { id: "s1", username: "ada", x: 99, y: 99, z: 99, yaw: 0 });
  assert.equal(s.players.has("s1"), false);
  // Garbage is ignored.
  t.push("room:playerState", { id: "X", x: "no" });
  t.push("room:playerJoined", { username: 5 });
  t.push("room:playerState", null);
  assert.equal(s.players.size, 1);
  t.push("room:playerLeft", { id: "X", username: "max", reason: "leave" });
  assert.equal(s.players.has("X"), false);
  assert.ok(events.some((e) => e.type === "playerJoined" && e.player.username === "max"));
  assert.ok(events.some((e) => e.type === "playerLeft" && e.username === "max"));
  s.dispose();
});

test("chat, errors, closed rooms and respawns are reported as events", () => {
  const t = new FakeTransport("s1");
  const s = new GameSession({ world: world(), transport: t, roomId: "r", username: "ada", avatar: null, isAuthority: true });
  const events: SessionEvent[] = [];
  s.on((e) => events.push(e));
  s.spawn();
  s.sendChat("  hello everyone  ");
  assert.deepEqual(t.sentOf("room:chat")[0], { roomId: "r", message: "hello everyone" });
  s.sendChat("   ");
  assert.equal(t.sentOf("room:chat").length, 1, "blank chat is not sent");
  t.push("room:chat", { id: "c1", username: "ben", message: "hi ada", timestamp: 5 });
  assert.deepEqual(s.chat, [{ id: "c1", username: "ben", message: "hi ada", timestamp: 5 }]);
  t.push("room:error", { code: "not_in_room", message: "You are not in a game session." });
  t.push("room:closed", { reason: "gameDeleted", message: "This game was removed by its creator." });
  // Falling into the void brings the character back to the spawn point.
  s.physics.teleportCharacter({ x: 0, y: -300, z: 0 });
  s.update(1 / 60);
  near(s.position!.y, 1.15, 0.05, "back at the spawn point");
  assert.deepEqual(
    events.map((e) => e.type),
    ["chat", "error", "closed", "respawn"]
  );
  s.dispose();
});

test("a reconnect re-joins the room; leaving and disposing release everything", () => {
  const server = new FakeServer();
  const t = new FakeTransport("s1");
  const s = new GameSession({ world: world(), transport: t, roomId: "room1", username: "ada", avatar: null, isAuthority: true });
  server.join(t, "ada", true, []);
  s.spawn();
  const listenersBefore = t.listenerCount;
  assert.ok(listenersBefore >= 10, "room subscriptions are registered");
  t.push("ready", {});
  const joins = t.sentOf("room:join");
  assert.equal(joins.length, 1, "re-joined after reconnect");
  assert.equal(joins[0].roomId, "room1");
  const events: SessionEvent[] = [];
  s.on((e) => events.push(e));
  s.leave();
  assert.equal(t.sentOf("room:leave").length, 1);
  assert.equal(t.listenerCount, 0, "every subscription removed");
  assert.deepEqual(events, [{ type: "left" }]);
  assert.throws(() => s.update(1 / 60), /dispose/);
  assert.throws(() => s.update(1 / 60), /dispose/);
  s.dispose();
  s.leave();
  assert.equal(t.sentOf("room:leave").length, 1, "leave is idempotent");
});

test("a world with terrain, water and joints loads them all", () => {
  const w = world();
  w.terrainHeightmap = { width: 8, length: 8, cellSize: 2, seed: 3, heights: new Array(64).fill(0) };
  w.waterBodies.push({ id: "w", name: "Lake", position: { x: 20, y: 2, z: 0 }, size: { x: 10, y: 4, z: 10 }, color: "#3b82f6", transparency: 0.4, flowDirection: { x: 1, y: 0, z: 0 }, currentStrength: 2, waveAmplitude: 0.2, enabled: true });
  w.objects.push(normalizePart({ id: "anchor", type: "Block", position: { x: -20, y: 12, z: 0 }, size: { x: 1, y: 1, z: 1 } }, "anchor")!);
  w.joints.push({ id: "j", type: "Rope", partAId: "anchor", partBId: "crate", enabled: true, length: 2 });
  const s = new GameSession({ world: w, transport: new FakeTransport("s1"), roomId: "r", username: "ada", avatar: null, isAuthority: true });
  s.spawn();
  run(s, 0.5);
  const crate = s.parts.get("crate")!;
  assert.equal(crate.position.y > 2, true, "the rope keeps the crate from reaching the ground");
  const cratePart = s.parts.get("crate");
  assert.ok(isPart(cratePart) && cratePart.type === "Block");
  assert.equal(s.physics.waterAt({ x: 20, y: 2, z: 0 }) !== null, true, "water loaded");
  s.dispose();
});

test("constructing a session never throws on odd worlds", () => {
  const w = normalizeWorldSafe();
  const s = new GameSession({ world: w, transport: new FakeTransport("s1"), roomId: "r", username: "ada", avatar: null, isAuthority: false });
  s.spawn();
  const f = s.update(1 / 60);
  assert.ok(Number.isFinite(f.position.x));
  s.dispose();
});

function normalizeWorldSafe(): StudioProjectState {
  // An empty world with no spawn part: the character starts at the configured spawn point.
  const w = world();
  w.objects = w.objects.filter((o) => !isPart(o) || o.type !== "Spawn") as StudioPart[];
  w.worldSettings.spawnPointPosition = { x: 3, y: 0.15, z: -3 };
  return w;
}
