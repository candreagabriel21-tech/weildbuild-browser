// WeildBuild engine, physics.
// Rapier (a state-of-the-art rigid body engine compiled to WebAssembly) behind one small class:
//   - colliders for EVERY shape: blocks, spheres, wedges, cylinders, terrain height fields and
//     arbitrary meshes from scripts (triangle meshes when fixed, convex hulls when moving)
//   - a real character controller (Rapier KCC): slopes, steps, snapping, pushing dynamic parts
//   - fixed time step with interpolation, movers, joints, water buoyancy, NaN guard
//   - dispose() frees the WASM world (the previous version leaked one per play session)
// Pure TypeScript + Rapier: no React, no three.js.

import RAPIER from "@dimforge/rapier3d-compat";
import { isPart, type Joint, type PhysicsSettings, type SerializedHeightmap, type StudioPart, type StudioProjectState, type Vec3 } from "../world/types";
import { clamp } from "../world/normalize";

export const GROUP_PART = 0x0001;
export const GROUP_CHARACTER = 0x0002;
export const GROUP_SCRIPT = 0x0004;

export const FIXED_STEP = 1 / 60;
const MAX_SUB_STEPS = 4;
const MAX_SPEED = 150;
// The capsule matches the character model (features/shared/Character.tsx: 5.2 studs tall, 0.9 wide).
const CHARACTER_RADIUS = 0.9;
const CHARACTER_HALF_HEIGHT = 1.7; // capsule: total 2*(1.7)+2*0.9 = 5.2 studs tall
/** Skin the controller keeps between the capsule and the ground. */
const CHARACTER_SKIN = 0.06;
/** How far below the character the ground may be for it to count as "still standing on it" (stairs, slopes). */
const GROUND_STICK = 0.6;

export type ShapeKind = "box" | "sphere" | "cylinder" | "wedge" | "mesh";

export interface MeshGeometry {
  positions: Float32Array;
  indices: Uint32Array;
}

export interface Transform {
  position: Vec3;
  rotation: Vec3;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

type Snapshot = { p: { x: number; y: number; z: number }; q: { x: number; y: number; z: number; w: number } };

interface Entry {
  id: string;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  dynamic: boolean;
  /** Shape signature, so a move can be applied in place while a resize rebuilds the body. */
  shapeKey: string;
  /** Render interpolation: previous and current translation/rotation. */
  prev: Snapshot;
  cur: Snapshot;
  initial: Snapshot;
}

interface CharacterRig {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  controller: RAPIER.KinematicCharacterController;
  vy: number;
  state: CharacterState;
  /** How far the capsule bottom is above the reported feet position this step. */
  feetOffset: number;
  prev: Snapshot;
  cur: Snapshot;
}

export interface CharacterInput {
  /** Desired horizontal velocity in studs/s (world space). */
  moveX: number;
  moveZ: number;
  jump: boolean;
}

export interface CharacterState {
  position: Vec3;
  velocity: Vec3;
  grounded: boolean;
  /** Ids of parts the character touched this step. */
  touching: string[];
  /** True while inside a water body. */
  inWater: boolean;
}

const DEG = Math.PI / 180;

/** Signature of everything about a part that changes its collider (so a pure move can skip the rebuild). */
function shapeKeyOf(p: StudioPart): string {
  return `${p.type}|${p.size.x.toFixed(3)}|${p.size.y.toFixed(3)}|${p.size.z.toFixed(3)}|${p.canCollide}`;
}

export function quatFromEulerDeg(r: Vec3): { x: number; y: number; z: number; w: number } {
  // Order: Y (yaw), then X (pitch), then Z (roll) — matches how the editor gizmo composes.
  const qx = quatAxis(r.x * DEG, 0);
  const qy = quatAxis(r.y * DEG, 1);
  const qz = quatAxis(r.z * DEG, 2);
  return mul(mul(qy, qx), qz);
}

/** Inverse of quatFromEulerDeg: degrees (x, y, z) for a unit quaternion composed as yaw·pitch·roll. */
export function eulerFromQuatDeg(q: { x: number; y: number; z: number; w: number }): Vec3 {
  // Rotation matrix elements for an intrinsic Y-X-Z composition (R = Ry·Rx·Rz):
  //   pitch = asin(-R12), yaw = atan2(R02, R22), roll = atan2(R10, R11)
  const { x, y, z, w } = q;
  const pitch = Math.asin(clamp(2 * (w * x - y * z), -1, 1));
  const yaw = Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y));
  const roll = Math.atan2(2 * (x * y + w * z), 1 - 2 * (x * x + z * z));
  return { x: pitch / DEG, y: yaw / DEG, z: roll / DEG };
}

function quatAxis(angle: number, axis: 0 | 1 | 2): { x: number; y: number; z: number; w: number } {
  const s = Math.sin(angle / 2);
  const c = Math.cos(angle / 2);
  return axis === 0 ? { x: s, y: 0, z: 0, w: c } : axis === 1 ? { x: 0, y: s, z: 0, w: c } : { x: 0, y: 0, z: s, w: c };
}

function mul(a: { x: number; y: number; z: number; w: number }, b: { x: number; y: number; z: number; w: number }): { x: number; y: number; z: number; w: number } {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

function pointsToHull(points: Array<[number, number, number]>): Float32Array {
  const out = new Float32Array(points.length * 3);
  points.forEach((p, i) => {
    out[i * 3] = p[0];
    out[i * 3 + 1] = p[1];
    out[i * 3 + 2] = p[2];
  });
  return out;
}

/** Collider description for a part (centered at the origin, scaled by size). */
export function colliderForPart(p: StudioPart): RAPIER.ColliderDesc | null {
  const hx = Math.max(p.size.x / 2, 0.01);
  const hy = Math.max(p.size.y / 2, 0.01);
  const hz = Math.max(p.size.z / 2, 0.01);
  switch (p.type) {
    case "Sphere": {
      if (Math.abs(p.size.x - p.size.y) < 0.01 && Math.abs(p.size.x - p.size.z) < 0.01) return RAPIER.ColliderDesc.ball(hx);
      // A stretched sphere: a convex hull of an ellipsoid point cloud.
      const pts: Array<[number, number, number]> = [];
      for (let i = 0; i < 12; i++) for (let j = 0; j < 8; j++) {
        const u = (i / 12) * Math.PI * 2;
        const v = (j / 8) * Math.PI;
        pts.push([hx * Math.sin(v) * Math.cos(u), hy * Math.cos(v), hz * Math.sin(v) * Math.sin(u)]);
      }
      return RAPIER.ColliderDesc.convexHull(pointsToHull(pts));
    }
    case "Cylinder":
      if (Math.abs(p.size.x - p.size.z) < 0.05) return RAPIER.ColliderDesc.cylinder(hy, hx);
      return RAPIER.ColliderDesc.convexHull(pointsToHull(ringPoints(hx, hz, hy, 16)));
    case "Wedge": {
      // Triangular prism: full base, ridge along the top back edge.
      return RAPIER.ColliderDesc.convexHull(pointsToHull([[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz], [-hx, hy, -hz], [hx, hy, -hz]]));
    }
    default:
      return RAPIER.ColliderDesc.cuboid(hx, hy, hz);
  }
}

/** Apply the inverse of a unit quaternion rotation to a vector. */
/** Capsule centre for a feet position: one skin above the ground, so the controller never starts inside it. */
function characterCenter(feet: Vec3): Vec3 {
  return { x: feet.x, y: feet.y + CHARACTER_SKIN + CHARACTER_HALF_HEIGHT + CHARACTER_RADIUS, z: feet.z };
}

function rotateInv(q: { x: number; y: number; z: number; w: number }, v: Vec3): Vec3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x - q.w * tx + (q.y * tz - q.z * ty),
    y: v.y - q.w * ty + (q.z * tx - q.x * tz),
    z: v.z - q.w * tz + (q.x * ty - q.y * tx),
  };
}

function ringPoints(rx: number, rz: number, hy: number, n: number): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([rx * Math.cos(a), -hy, rz * Math.sin(a)]);
    pts.push([rx * Math.cos(a), hy, rz * Math.sin(a)]);
  }
  return pts;
}

let rapierReady: Promise<void> | null = null;
export function initPhysics(): Promise<void> {
  if (!rapierReady) rapierReady = RAPIER.init();
  return rapierReady;
}

export class PhysicsWorld {
  readonly world: RAPIER.World;
  private entries = new Map<string, Entry>();
  private colliderToId = new Map<number, string>();
  private character: CharacterRig | null = null;
  private water: Array<{ min: Vec3; max: Vec3; strength: number; flow: Vec3 }> = [];
  private accumulator = 0;
  private _alpha = 0;
  private settings: PhysicsSettings;
  private disposed = false;
  /** Rapier only rebuilds its query structures inside step(): set after adding bodies, cleared by ensureQueries(). */
  private queriesDirty = false;
  /** Called for every (character, part) contact pair that started this step. */
  onCharacterTouch: ((partId: string) => void) | null = null;
  /** Called when a part's transform changed this step (dynamic bodies only). */
  onDynamicMoved: ((ids: string[]) => void) | null = null;
  time = 0;

  constructor(settings: PhysicsSettings) {
    this.settings = settings;
    this.world = new RAPIER.World({ x: 0, y: settings.gravity, z: 0 });
    this.world.integrationParameters.numSolverIterations = 8;
  }

  // ---- static/dynamic parts -------------------------------------------------------------------------

  addPart(part: StudioPart): void {
    if (!part.canCollide || part.isScreenUi) return;
    this.remove(part.id);
    const desc = colliderForPart(part);
    if (!desc) return;
    const dynamic = !part.anchored;
    const q = quatFromEulerDeg(part.rotation);
    const bodyDesc = (dynamic ? RAPIER.RigidBodyDesc.dynamic() : RAPIER.RigidBodyDesc.fixed())
      .setTranslation(part.position.x, part.position.y, part.position.z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    if (dynamic) bodyDesc.setLinearDamping(0.05).setAngularDamping(0.2).setCcdEnabled(true);
    const body = this.world.createRigidBody(bodyDesc);
    desc
      .setFriction(clamp(part.friction, 0, 2))
      .setRestitution(clamp(part.elasticity, 0, 1))
      .setCollisionGroups((GROUP_PART << 16) | (GROUP_PART | GROUP_CHARACTER | GROUP_SCRIPT))
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
    if (dynamic) desc.setDensity(clamp(part.density, 0.01, 100));
    const collider = this.world.createCollider(desc, body);
    const t = body.translation();
    const r = body.rotation();
    const snapshot = { p: { x: t.x, y: t.y, z: t.z }, q: { x: r.x, y: r.y, z: r.z, w: r.w } };
    this.entries.set(part.id, { id: part.id, body, collider, dynamic, shapeKey: shapeKeyOf(part), prev: snapshot, cur: snapshot, initial: snapshot });
    this.colliderToId.set(collider.handle, part.id);
    this.queriesDirty = true;
  }

  updatePart(part: StudioPart): void {
    const e = this.entries.get(part.id);
    if (!e || !part.canCollide || part.isScreenUi) {
      this.addPart(part);
      return;
    }
    // A change of shape or body kind needs a rebuild; a pure move can be applied in place.
    const nowDynamic = !part.anchored;
    if (e.dynamic !== nowDynamic || e.shapeKey !== shapeKeyOf(part)) {
      this.addPart(part);
      return;
    }
    const q = quatFromEulerDeg(part.rotation);
    const position = { x: part.position.x, y: part.position.y, z: part.position.z };
    const rotation = { x: q.x, y: q.y, z: q.z, w: q.w };
    if (nowDynamic) {
      // The simulation owns a moving body; an editor move is a teleport.
      e.body.setTranslation(position, true);
      e.body.setRotation(rotation, true);
    } else {
      e.body.setTranslation(position, false);
      e.body.setRotation(rotation, false);
    }
    this.queriesDirty = true;
  }

  remove(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    this.colliderToId.delete(e.collider.handle);
    this.world.removeRigidBody(e.body);
    this.entries.delete(id);
  }

  /** Add (or replace) a body for a scripted shape. Fixed shapes may use triangle meshes; moving ones get a convex hull. */
  addShape(id: string, kind: ShapeKind, size: Vec3, transform: Transform, opts: { dynamic?: boolean; mesh?: MeshGeometry; friction?: number; restitution?: number } = {}): void {
    const q = quatFromEulerDeg(transform.rotation);
    this.addShapeQ(id, kind, size, transform.position, { x: q.x, y: q.y, z: q.z, w: q.w }, opts);
  }

  /** Same as addShape, with the orientation given directly as a quaternion. */
  addShapeQ(id: string, kind: ShapeKind, size: Vec3, position: Vec3, quat: Quat, opts: { dynamic?: boolean; mesh?: MeshGeometry; friction?: number; restitution?: number } = {}): void {
    this.remove(id);
    const dynamic = opts.dynamic === true;
    let desc: RAPIER.ColliderDesc | null = null;
    if (kind === "mesh" && opts.mesh) {
      if (opts.mesh.indices.length === 0 || opts.mesh.positions.length < 9) return;
      desc = dynamic ? RAPIER.ColliderDesc.convexHull(opts.mesh.positions) : RAPIER.ColliderDesc.trimesh(opts.mesh.positions, opts.mesh.indices);
    } else if (kind === "sphere") desc = RAPIER.ColliderDesc.ball(Math.max(size.x / 2, 0.01));
    else if (kind === "cylinder") desc = RAPIER.ColliderDesc.cylinder(Math.max(size.y / 2, 0.01), Math.max(size.x / 2, 0.01));
    else if (kind === "wedge") desc = RAPIER.ColliderDesc.convexHull(pointsToHull([[-size.x / 2, -size.y / 2, -size.z / 2], [size.x / 2, -size.y / 2, -size.z / 2], [size.x / 2, -size.y / 2, size.z / 2], [-size.x / 2, -size.y / 2, size.z / 2], [-size.x / 2, size.y / 2, -size.z / 2], [size.x / 2, size.y / 2, -size.z / 2]]));
    else desc = RAPIER.ColliderDesc.cuboid(Math.max(size.x / 2, 0.01), Math.max(size.y / 2, 0.01), Math.max(size.z / 2, 0.01));
    if (!desc) return;
    const bodyDesc = (dynamic ? RAPIER.RigidBodyDesc.dynamic() : RAPIER.RigidBodyDesc.fixed())
      .setTranslation(position.x, position.y, position.z)
      .setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });
    if (dynamic) bodyDesc.setLinearDamping(0.05).setAngularDamping(0.2).setCcdEnabled(true);
    const body = this.world.createRigidBody(bodyDesc);
    desc.setFriction(opts.friction ?? 0.6).setRestitution(opts.restitution ?? 0.1).setCollisionGroups((GROUP_SCRIPT << 16) | (GROUP_PART | GROUP_CHARACTER | GROUP_SCRIPT));
    if (dynamic) desc.setDensity(1);
    const collider = this.world.createCollider(desc, body);
    const t = body.translation();
    const r = body.rotation();
    const snapshot = { p: { x: t.x, y: t.y, z: t.z }, q: { x: r.x, y: r.y, z: r.z, w: r.w } };
    this.entries.set(id, { id, body, collider, dynamic, shapeKey: `${kind}`, prev: snapshot, cur: snapshot, initial: snapshot });
    this.colliderToId.set(collider.handle, id);
    this.queriesDirty = true;
  }

  setShapeTransform(id: string, transform: Transform): void {
    const q = quatFromEulerDeg(transform.rotation);
    this.setShapeTransformQ(id, transform.position, { x: q.x, y: q.y, z: q.z, w: q.w });
  }

  /** Move an existing scripted body without rebuilding it. */
  setShapeTransformQ(id: string, position: Vec3, quat: Quat): void {
    const e = this.entries.get(id);
    if (!e) return;
    e.body.setTranslation({ x: position.x, y: position.y, z: position.z }, e.dynamic);
    e.body.setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w }, !e.dynamic);
    this.queriesDirty = true;
  }

  /** Set a dynamic body's velocity directly (movers). */
  setVelocity(id: string, vec: Vec3): void {
    const e = this.entries.get(id);
    if (e && e.dynamic) e.body.setLinvel({ x: vec.x, y: vec.y, z: vec.z }, true);
  }

  /** Set a dynamic body's spin (movers), in degrees per second around each axis. */
  setAngularVelocity(id: string, degreesPerSecond: Vec3): void {
    const e = this.entries.get(id);
    if (!e || !e.dynamic) return;
    const d = DEG;
    e.body.setAngvel({ x: degreesPerSecond.x * d, y: degreesPerSecond.y * d, z: degreesPerSecond.z * d }, true);
  }

  /** Apply an impulse to a dynamic body (explosions, kicks). */
  impulse(id: string, vec: Vec3): void {
    const e = this.entries.get(id);
    if (e && e.dynamic) e.body.applyImpulse({ x: vec.x, y: vec.y, z: vec.z }, true);
  }

  // ---- world features -------------------------------------------------------------------------------

  /**
   * Terrain as one static triangle mesh. Vertices sit on the same grid the terrain generator samples
   * (cell centres at ((i + 0.5) * cellSize - halfSize)), so what you see is exactly what you stand on.
   * A mesh is used instead of Rapier's heightfield: the heightfield collider traps in this Rapier build
   * and is one-sided, while a mesh collides from both sides.
   */
  addHeightmap(hm: SerializedHeightmap, originY = 0): void {
    this.remove("terrain");
    const geometry = terrainMesh(hm, originY);
    if (!geometry) return;
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const desc = RAPIER.ColliderDesc.trimesh(geometry.positions, geometry.indices)
      .setFriction(0.9)
      .setCollisionGroups((GROUP_PART << 16) | (GROUP_PART | GROUP_CHARACTER | GROUP_SCRIPT));
    const collider = this.world.createCollider(desc, body);
    const t = body.translation();
    const r = body.rotation();
    const snapshot = { p: { x: t.x, y: t.y, z: t.z }, q: { x: r.x, y: r.y, z: r.z, w: r.w } };
    this.entries.set("terrain", { id: "terrain", body, collider, dynamic: false, shapeKey: "terrain", prev: snapshot, cur: snapshot, initial: snapshot });
    this.colliderToId.set(collider.handle, "terrain");
    this.queriesDirty = true;
  }

  /**
   * Make bodies added or moved since the last step visible to raycasts. Rapier only rebuilds its query
   * structures inside step(), so this runs one step of a billionth of a second: nothing moves, queries refresh.
   * (A step of exactly zero leaves moved bodies invisible, so it is deliberately not used.)
   */
  private ensureQueries(): void {
    if (!this.queriesDirty || this.disposed) return;
    this.queriesDirty = false;
    const params = this.world.integrationParameters;
    const dt = params.dt;
    params.dt = 1e-9;
    this.world.step();
    params.dt = dt;
  }

  /** A buoyant volume. `strength` is the upward push on top of near-neutral buoyancy; `flow` is a current (studs/s²). */
  addWater(center: Vec3, size: Vec3, strength = this.settings.waterForce, flow: Vec3 = { x: 0, y: 0, z: 0 }): void {
    this.water.push({
      min: { x: center.x - size.x / 2, y: center.y - size.y / 2, z: center.z - size.z / 2 },
      max: { x: center.x + size.x / 2, y: center.y + size.y / 2, z: center.z + size.z / 2 },
      strength,
      flow,
    });
  }

  /** The water volume containing a point, if any. */
  waterAt(point: Vec3): { min: Vec3; max: Vec3; strength: number; flow: Vec3 } | null {
    return this.water.find((w) => point.x > w.min.x && point.x < w.max.x && point.y > w.min.y && point.y < w.max.y && point.z > w.min.z && point.z < w.max.z) ?? null;
  }

  clearWater(): void {
    this.water = [];
  }

  addJoint(joint: Joint): void {
    const a = this.entries.get(joint.partAId);
    const b = this.entries.get(joint.partBId);
    if (!a || !b || !joint.enabled) return;
    // Both parts stay exactly where they are: the joint attaches A's centre to the matching point on B.
    const pa = a.body.translation();
    const pb = b.body.translation();
    const anchorA = { x: 0, y: 0, z: 0 };
    const anchorB = rotateInv(b.body.rotation(), { x: pa.x - pb.x, y: pa.y - pb.y, z: pa.z - pb.z });
    const frame = { x: 0, y: 0, z: 0, w: 1 };
    let data: RAPIER.JointData;
    switch (joint.type) {
      case "Motor":
      case "Rotate":
      case "Hinge":
        data = RAPIER.JointData.revolute(anchorA, anchorB, { x: 0, y: 1, z: 0 });
        break;
      case "Rope": {
        // A rope's length is the distance it allows between the two parts' centres.
        const d = { x: pa.x - pb.x, y: pa.y - pb.y, z: pa.z - pb.z };
        data = RAPIER.JointData.rope(Math.max(joint.length ?? Math.hypot(d.x, d.y, d.z), 0.1), { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
        break;
      }
      default:
        data = RAPIER.JointData.fixed(anchorA, frame, anchorB, frame);
    }
    const impulseJoint = this.world.createImpulseJoint(data, a.body, b.body, true);
    if (joint.type === "Motor") (impulseJoint as RAPIER.UnitImpulseJoint).configureMotorVelocity(joint.motorSpeed ?? 5, joint.motorMaxTorque ?? 10);
  }

  // ---- character ---------------------------------------------------------------------------------------

  /** Create the player character at a position (feet). Returns the initial state. */
  createCharacter(position: Vec3): CharacterState {
    this.removeCharacter();
    const center = characterCenter(position);
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(center.x, center.y, center.z));
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.capsule(CHARACTER_HALF_HEIGHT, CHARACTER_RADIUS).setFriction(0).setCollisionGroups((GROUP_CHARACTER << 16) | (GROUP_PART | GROUP_SCRIPT)),
      body
    );
    const controller = this.world.createCharacterController(CHARACTER_SKIN);
    controller.enableAutostep(0.9, 0.3, true);
    // No enableSnapToGround: Rapier's snap ignores the controller skin and lets a standing character
    // sink into the floor. moveCharacter() sticks to the ground with its own probe instead.
    controller.setApplyImpulsesToDynamicBodies(true);
    controller.setMaxSlopeClimbAngle(60 * DEG);
    controller.setMinSlopeSlideAngle(70 * DEG);
    controller.setUp({ x: 0, y: 1, z: 0 });
    this.character = { body, collider, controller, vy: 0, state: { position: { ...position }, velocity: { x: 0, y: 0, z: 0 }, grounded: true, touching: [], inWater: false }, feetOffset: CHARACTER_SKIN, prev: { p: { ...center }, q: { x: 0, y: 0, z: 0, w: 1 } }, cur: { p: { ...center }, q: { x: 0, y: 0, z: 0, w: 1 } } };
    this.colliderToId.set(collider.handle, "__character__");
    this.queriesDirty = true;
    return { ...this.character.state };
  }

  removeCharacter(): void {
    if (!this.character) return;
    this.colliderToId.delete(this.character.collider.handle);
    this.world.removeRigidBody(this.character.body);
    this.character = null;
  }

  /** Move the character with the controller. Runs after the world step so it queries up-to-date collision data. */
  private moveCharacter(input: CharacterInput, dt: number): void {
    const c = this.character;
    if (!c) return;
    const t = c.body.translation();
    const inWater = this.waterAt(t) !== null;
    c.state.inWater = inWater;

    // Vertical motion: gravity when airborne, swimming (slow sink, jump = swim up, drag) in water.
    const g = Math.abs(this.settings.gravity);
    if (inWater) {
      c.vy += (input.jump ? g * 0.6 : -g * 0.15) * dt;
      c.vy = clamp(c.vy * 0.9, -10, 10);
    } else {
      if (c.state.grounded) c.vy = Math.max(c.vy, 0);
      c.vy -= g * dt;
      if (input.jump && c.state.grounded) c.vy = 22;
      c.vy = clamp(c.vy, -80, 40);
    }

    const desired = { x: clamp(input.moveX, -MAX_SPEED, MAX_SPEED) * dt, y: c.vy * dt, z: clamp(input.moveZ, -MAX_SPEED, MAX_SPEED) * dt };
    c.controller.computeColliderMovement(c.collider, desired, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS);
    const moved = c.controller.computedMovement();
    let grounded = c.controller.computedGrounded();
    let y = t.y + moved.y;
    // Ground stick: walking off a stair or down a slope keeps the character on the ground instead of
    // making it fall each step. Never while rising from a jump, and only within GROUND_STICK.
    if (!grounded && c.state.grounded && c.vy <= 0.01) {
      const probe = this.world.castShape({ x: t.x + moved.x, y, z: t.z + moved.z }, { x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: -GROUND_STICK, z: 0 }, c.collider.shape, CHARACTER_SKIN, 1, true, undefined, undefined, c.collider);
      // The typings say timeOfImpact; the runtime object (this Rapier build) says time_of_impact.
      const toi = probe ? ((probe as { timeOfImpact?: number; time_of_impact?: number }).timeOfImpact ?? (probe as { time_of_impact?: number }).time_of_impact) : undefined;
      if (typeof toi === "number" && Number.isFinite(toi)) {
        y -= toi * GROUND_STICK;
        grounded = true;
      }
    }
    const next = { x: t.x + moved.x, y, z: t.z + moved.z };
    c.body.setNextKinematicTranslation(next);
    if (grounded && c.vy < 0) c.vy = 0;
    c.state.grounded = grounded;
    const touching: string[] = [];
    for (let i = 0; i < c.controller.numComputedCollisions(); i++) {
      const col = c.controller.computedCollision(i);
      const id = col?.collider ? this.colliderToId.get(col.collider.handle) : undefined;
      if (id && !touching.includes(id)) touching.push(id);
    }
    c.state.touching = touching;
    c.state.velocity = { x: input.moveX, y: c.vy, z: input.moveZ };
    // On the ground the capsule floats one skin above the surface: the feet are reported exactly on it.
    c.feetOffset = grounded ? CHARACTER_SKIN : 0;
    c.state.position = { x: next.x, y: next.y - CHARACTER_HALF_HEIGHT - CHARACTER_RADIUS - c.feetOffset, z: next.z };
    for (const id of touching) this.onCharacterTouch?.(id);
  }

  teleportCharacter(position: Vec3): void {
    const c = this.character;
    if (!c) return;
    const center = characterCenter(position);
    c.body.setTranslation(center, true);
    c.vy = 0;
    c.feetOffset = CHARACTER_SKIN;
    c.state.grounded = true;
    c.state.position = { ...position };
    c.prev = { p: { ...center }, q: { x: 0, y: 0, z: 0, w: 1 } };
    c.cur = { p: { ...center }, q: { x: 0, y: 0, z: 0, w: 1 } };
  }

  get characterState(): CharacterState | null {
    return this.character ? { ...this.character.state, touching: [...this.character.state.touching] } : null;
  }

  // ---- stepping ---------------------------------------------------------------------------------------

  /** Advance the simulation by `dt` seconds in fixed steps. Returns the interpolation factor for rendering. */
  step(dt: number, characterInput?: CharacterInput): number {
    if (this.disposed) return 0;
    this.accumulator += Math.min(dt, 0.25);
    let steps = 0;
    while (this.accumulator >= FIXED_STEP && steps < MAX_SUB_STEPS) {
      this.fixedStep(characterInput);
      this.accumulator -= FIXED_STEP;
      steps += 1;
    }
    if (steps === MAX_SUB_STEPS) this.accumulator = 0; // a stalled tab: drop the backlog instead of spiralling
    this._alpha = this.accumulator / FIXED_STEP;
    return this._alpha;
  }

  private fixedStep(input?: CharacterInput): void {
    for (const e of this.entries.values()) {
      e.prev = e.cur;
    }
    if (this.character) this.character.prev = this.character.cur;
    this.applyWater();
    // 1. Advance every rigid body. This also rebuilds Rapier's query structures.
    this.world.step();
    // 2. Move the character against fresh collision data. The kinematic body reaches this position on the next step.
    if (this.character) this.moveCharacter(input ?? { moveX: 0, moveZ: 0, jump: false }, FIXED_STEP);
    this.time += FIXED_STEP;
    const moved: string[] = [];
    for (const e of this.entries.values()) {
      if (!e.dynamic) continue;
      const t = e.body.translation();
      const r = e.body.rotation();
      // NaN guard: a body that exploded numerically goes back to where it started.
      if (!Number.isFinite(t.x) || !Number.isFinite(t.y) || !Number.isFinite(t.z)) {
        e.body.setTranslation(e.initial.p, true);
        e.body.setRotation(e.initial.q, true);
        e.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        e.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        e.cur = { p: { ...e.initial.p }, q: { ...e.initial.q } };
      } else {
        e.cur = { p: { x: t.x, y: t.y, z: t.z }, q: { x: r.x, y: r.y, z: r.z, w: r.w } };
      }
      moved.push(e.id);
    }
    if (this.character) {
      const s = this.character.state.position;
      const feet = this.character.feetOffset + CHARACTER_HALF_HEIGHT + CHARACTER_RADIUS;
      this.character.cur = { p: { x: s.x, y: s.y + feet, z: s.z }, q: { x: 0, y: 0, z: 0, w: 1 } };
    }
    if (moved.length && this.onDynamicMoved) this.onDynamicMoved(moved);
  }

  /** Buoyancy + drag + current for dynamic bodies inside a water volume. Mass-proportional, so every part floats alike. */
  private applyWater(): void {
    if (this.water.length === 0) return;
    const g = Math.abs(this.settings.gravity);
    for (const e of this.entries.values()) {
      if (!e.dynamic) continue;
      const t = e.body.translation();
      const w = this.waterAt(t);
      if (!w) continue;
      const mass = Math.max(e.body.mass(), 0.001);
      // Slightly more up than gravity pulls down, plus the body's own strength: things bob to the surface.
      const up = (g * 0.9 + w.strength) * FIXED_STEP * mass;
      e.body.applyImpulse({ x: w.flow.x * FIXED_STEP * mass, y: up + w.flow.y * FIXED_STEP * mass, z: w.flow.z * FIXED_STEP * mass }, true);
      const lv = e.body.linvel();
      e.body.setLinvel({ x: lv.x * 0.93, y: lv.y * 0.93, z: lv.z * 0.93 }, true);
    }
  }

  /** Interpolated position for rendering (smooth between fixed steps). */
  renderPosition(id: string, alpha: number): Vec3 | null {
    const e = this.entries.get(id);
    if (!e) return null;
    const lerp = (a: number, b: number) => a + (b - a) * alpha;
    return { x: lerp(e.prev.p.x, e.cur.p.x), y: lerp(e.prev.p.y, e.cur.p.y), z: lerp(e.prev.p.z, e.cur.p.z) };
  }

  renderQuaternion(id: string, alpha: number): { x: number; y: number; z: number; w: number } {
    const e = this.entries.get(id);
    if (!e) return { x: 0, y: 0, z: 0, w: 1 };
    const lerp = (a: number, b: number) => a + (b - a) * alpha;
    const q = { x: lerp(e.prev.q.x, e.cur.q.x), y: lerp(e.prev.q.y, e.cur.q.y), z: lerp(e.prev.q.z, e.cur.q.z), w: lerp(e.prev.q.w, e.cur.q.w) };
    const len = Math.hypot(q.x, q.y, q.z, q.w) || 1;
    return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
  }

  /** Interpolated character position (feet). */
  renderCharacter(alpha: number): Vec3 | null {
    const c = this.character;
    if (!c) return null;
    const lerp = (a: number, b: number) => a + (b - a) * alpha;
    return { x: lerp(c.prev.p.x, c.cur.p.x), y: lerp(c.prev.p.y, c.cur.p.y) - CHARACTER_HALF_HEIGHT - CHARACTER_RADIUS - c.feetOffset, z: lerp(c.prev.p.z, c.cur.p.z) };
  }

  /** Ray cast from origin along dir (normalized) up to maxDist. Returns the distance to the first hit, or null. */
  raycast(origin: Vec3, dir: Vec3, maxDist: number, excludeCharacter = true): number | null {
    if (this.disposed) return null;
    this.ensureQueries();
    const hit = this.world.castRay(new RAPIER.Ray({ x: origin.x, y: origin.y, z: origin.z }, { x: dir.x, y: dir.y, z: dir.z }), maxDist, true, undefined, undefined, excludeCharacter ? this.character?.collider : undefined);
    return hit ? hit.timeOfImpact : null;
  }

  bodyIdAt(colliderHandle: number): string | undefined {
    return this.colliderToId.get(colliderHandle);
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  /** Release the WASM world and every body in it. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.entries.clear();
    this.colliderToId.clear();
    this.character = null;
    this.water = [];
    this.onCharacterTouch = null;
    this.onDynamicMoved = null;
    this.world.free();
  }
}

/** Triangle mesh for a height map (world space), or null when the grid is too small. */
export function terrainMesh(hm: SerializedHeightmap, originY = 0): MeshGeometry | null {
  const nx = Math.floor(hm.width);
  const nz = Math.floor(hm.length);
  if (nx < 2 || nz < 2) return null;
  const halfW = (nx * hm.cellSize) / 2;
  const halfL = (nz * hm.cellSize) / 2;
  const positions = new Float32Array(nx * nz * 3);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const k = (i * nz + j) * 3;
      positions[k] = (i + 0.5) * hm.cellSize - halfW;
      positions[k + 1] = (hm.heights[i * hm.length + j] ?? 0) + originY;
      positions[k + 2] = (j + 0.5) * hm.cellSize - halfL;
    }
  }
  const indices = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let n = 0;
  for (let i = 0; i < nx - 1; i++) {
    for (let j = 0; j < nz - 1; j++) {
      const v00 = i * nz + j;
      const v10 = (i + 1) * nz + j;
      const v01 = i * nz + j + 1;
      const v11 = (i + 1) * nz + j + 1;
      // Both windings face up.
      indices[n++] = v00; indices[n++] = v01; indices[n++] = v11;
      indices[n++] = v00; indices[n++] = v11; indices[n++] = v10;
    }
  }
  return { positions, indices };
}

/** Build a PhysicsWorld from a normalized world: every collidable part, terrain and joints. */
export function buildWorldPhysics(world: StudioProjectState): PhysicsWorld {
  const pw = new PhysicsWorld(world.physicsSettings);
  for (const o of world.objects) {
    if (isPart(o) && o.showInWorld !== false) pw.addPart(o);
  }
  if (world.terrainHeightmap) pw.addHeightmap(world.terrainHeightmap);
  for (const w of world.waterBodies) {
    if (w.enabled) {
      const flow = w.flowDirection;
      const len = Math.hypot(flow.x, flow.y, flow.z);
      const k = len > 0 ? w.currentStrength / len : 0;
      pw.addWater(w.position, w.size, world.physicsSettings.waterForce, { x: flow.x * k, y: flow.y * k, z: flow.z * k });
    }
  }
  for (const j of world.joints) pw.addJoint(j);
  return pw;
}
