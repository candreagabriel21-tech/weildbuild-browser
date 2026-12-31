// WeildBuild engine, script colliders.
// The bridge between WeLua scripts and physics. Scripts emit drawing ops (protocol.ts); the renderer turns
// them into what you SEE and this file turns them into what you can STAND ON: every node a script marks
// solid (the default) gets a collider in the PhysicsWorld, and moving a node moves its collider.
// This is what makes custom-coded shapes real objects instead of painted pictures.
//
// Shapes: boxes, spheres and cylinders get exact analytic colliders; `tris` geometry (and any geometry the
// page hands over as triangles) becomes a triangle mesh; other geometry kinds are approximated by their
// bounding box. All scripted colliders are static: scripts move them with `p`/`r`/`s` ops.
// Pure TypeScript: no DOM, no three.js. Tested in tests/unit/scripting.test.ts.

import type { Op } from "./protocol";
import { PhysicsWorld, type MeshGeometry, type Quat, type ShapeKind } from "../physics/PhysicsWorld";
import type { Vec3 } from "../world/types";

interface GeoDef {
  type: string;
  dims: number[];
}

interface ScriptNode {
  id: string;
  kind: "group" | "mesh" | "sprite" | "point";
  parent: string;
  geo: string;
  solid: boolean;
  position: Vec3;
  /** Radians, three.js XYZ order (what the renderer applies). */
  rotation: Vec3;
  scale: Vec3;
  visible: boolean;
}

interface WorldTransform {
  position: Vec3;
  rotation: Quat;
  scale: Vec3;
}

export interface ScriptColliderOptions {
  /** Exact triangles for a geometry id (from the page's three.js geometry). Optional: without it, shapes are approximated. */
  trianglesOf?: (geoId: string) => MeshGeometry | null;
}

const MAX_NODES = 8_000;

export class ScriptColliders {
  private readonly physics: PhysicsWorld;
  private readonly trianglesOf?: (geoId: string) => MeshGeometry | null;
  private readonly nodes = new Map<string, ScriptNode>();
  private readonly geos = new Map<string, GeoDef>();
  private readonly colliderIds = new Set<string>();
  /** Shape signature per collider, so a move does not rebuild the body. */
  private readonly signatures = new Map<string, string>();

  constructor(physics: PhysicsWorld, options: ScriptColliderOptions = {}) {
    this.physics = physics;
    this.trianglesOf = options.trianglesOf;
  }

  /** Number of colliders currently in the physics world. */
  get count(): number {
    return this.colliderIds.size;
  }

  /** Feed the ops a script emitted. Colliders are updated immediately. */
  apply(ops: Op[]): void {
    const touched = new Set<string>();
    for (const op of ops) {
      this.applyOne(op, touched);
    }
    for (const id of touched) this.sync(id);
  }

  /** Remove every scripted collider (the script stopped or the game ended). */
  clear(): void {
    for (const id of this.colliderIds) this.physics.remove(id);
    this.colliderIds.clear();
    this.signatures.clear();
    this.nodes.clear();
    this.geos.clear();
  }

  private applyOne(op: Op, touched: Set<string>): void {
    const [n, a, b, c, d] = op as unknown[];
    const key = typeof a === "string" ? a : "";
    switch (n) {
      case "geo": {
        // ['geo', id, type, ...dims, jitter, uv]: the dimensions are spread into the op.
        if (typeof a !== "string" || typeof b !== "string" || op.length < 5) break;
        const dims = op.slice(3, op.length - 2);
        if (dims.every((v) => typeof v === "number" && Number.isFinite(v))) this.geos.set(a, { type: b, dims: dims as number[] });
        break;
      }
      case "node":
        if (typeof a === "string" && this.nodes.size < MAX_NODES && !this.nodes.has(a)) {
          this.nodes.set(a, {
            id: a,
            kind: b as ScriptNode["kind"],
            parent: typeof c === "string" ? c : "",
            geo: typeof d === "string" ? d : "",
            solid: op.length < 7 || op[6] === null || op[6] === true,
            position: { x: 0, y: 0, z: 0 },
            rotation: { x: 0, y: 0, z: 0 },
            scale: { x: 1, y: 1, z: 1 },
            visible: true,
          });
          touched.add(a);
        }
        break;
      case "p":
      case "r":
      case "s": {
        const node = key ? this.nodes.get(key) : undefined;
        if (!node || typeof b !== "number" || typeof c !== "number" || typeof d !== "number") break;
        const target = n === "p" ? node.position : n === "r" ? node.rotation : node.scale;
        target.x = b;
        target.y = c;
        target.z = d;
        touched.add(key);
        break;
      }
      case "parent": {
        const node = key ? this.nodes.get(key) : undefined;
        if (!node) break;
        const newParent = typeof b === "string" ? b : "";
        if (this.isDescendant(newParent, node.id)) break;
        node.parent = newParent;
        touched.add(key);
        break;
      }
      case "del": {
        if (typeof a !== "string") break;
        for (const id of [a, ...this.descendantsOf(a)]) {
          this.nodes.delete(id);
          if (this.colliderIds.delete(id)) this.physics.remove(id);
          this.signatures.delete(id);
          touched.delete(id);
        }
        break;
      }
      default:
        break;
    }
  }

  /** Bring the collider of a node (and everything below it) in line with the node graph. */
  private sync(id: string): void {
    const node = this.nodes.get(id);
    if (!node) return;
    const world = this.worldTransform(id);
    if (!world) return;
    this.updateCollider(node, world);
    for (const child of this.nodes.values()) if (child.parent === id) this.sync(child.id);
  }

  private updateCollider(node: ScriptNode, world: WorldTransform): void {
    const id = node.id;
    const drop = () => {
      if (this.colliderIds.delete(id)) this.physics.remove(id);
      this.signatures.delete(id);
    };
    const geo = node.kind === "mesh" && node.solid ? this.geos.get(node.geo) : undefined;
    if (!geo) {
      drop();
      return;
    }
    const signature = `${node.geo}|${world.scale.x.toFixed(4)}|${world.scale.y.toFixed(4)}|${world.scale.z.toFixed(4)}`;
    if (this.colliderIds.has(id) && this.signatures.get(id) === signature) {
      // Same shape, new place: move the body in place.
      this.physics.setShapeTransformQ(id, world.position, world.rotation);
      return;
    }
    const shape = this.shapeFor(node.geo, geo, world.scale);
    if (!shape) {
      drop();
      return;
    }
    this.physics.addShapeQ(id, shape.kind, shape.size, world.position, world.rotation, { dynamic: false, mesh: shape.mesh });
    this.colliderIds.add(id);
    this.signatures.set(id, signature);
  }

  private shapeFor(geoId: string, geo: GeoDef, scale: Vec3): { kind: ShapeKind; size: Vec3; mesh?: MeshGeometry } | null {
    const a = geo.dims;
    const sx = Math.abs(scale.x) || 1e-3;
    const sy = Math.abs(scale.y) || 1e-3;
    const sz = Math.abs(scale.z) || 1e-3;
    const box = (x: number, y: number, z: number) => ({ kind: "box" as ShapeKind, size: { x: x * sx, y: y * sy, z: z * sz } });
    switch (geo.type) {
      case "box":
        return a.length === 3 ? box(a[0], a[1], a[2]) : null;
      case "sphere":
        return a.length === 3 ? { kind: "sphere", size: { x: 2 * a[0] * Math.max(sx, sy, sz), y: 2 * a[0] * Math.max(sx, sy, sz), z: 2 * a[0] * Math.max(sx, sy, sz) } } : null;
      case "cyl": {
        if (a.length !== 5) return null;
        const r = Math.max(a[0], a[1]) * Math.max(sx, sz);
        return { kind: "cylinder", size: { x: 2 * r, y: a[2] * sy, z: 2 * r } };
      }
      case "tris": {
        const mesh = a.length % 9 === 0 && a.length > 0 ? { positions: new Float32Array(a), indices: new Uint32Array(a.length / 3).map((_, i) => i) } : null;
        return mesh ? { kind: "mesh", size: { x: sx, y: sy, z: sz }, mesh: scaleMesh(mesh, sx, sy, sz) } : null;
      }
      default: {
        const exact = this.trianglesOf?.(geoId);
        if (exact) return { kind: "mesh", size: { x: sx, y: sy, z: sz }, mesh: scaleMesh(exact, sx, sy, sz) };
        return this.approxBox(geo, box);
      }
    }
  }

  /** Bounding boxes for the geometry kinds without an analytic collider (used when no triangles are supplied). */
  private approxBox(geo: GeoDef, box: (x: number, y: number, z: number) => { kind: ShapeKind; size: Vec3 }): { kind: ShapeKind; size: Vec3 } | null {
    const a = geo.dims;
    const pairs = (from: number) => {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = from; i + 1 < a.length; i += 2) {
        minX = Math.min(minX, a[i]);
        maxX = Math.max(maxX, a[i]);
        minY = Math.min(minY, a[i + 1]);
        maxY = Math.max(maxY, a[i + 1]);
      }
      return { minX, maxX, minY, maxY };
    };
    switch (geo.type) {
      case "torus":
        return a.length === 4 ? box(2 * (a[0] + a[1]), 2 * a[1], 2 * (a[0] + a[1])) : null;
      case "dodeca":
      case "icosa":
        return a.length === 1 ? box(2 * a[0], 2 * a[0], 2 * a[0]) : null;
      case "plane":
        return a.length === 2 ? box(a[0], a[1], 0.1) : null;
      case "lathe": {
        if (a.length < 5) return null;
        const r = pairs(1);
        return Number.isFinite(r.maxX) ? box(2 * Math.max(Math.abs(r.minX), Math.abs(r.maxX)), r.maxY - r.minY, 2 * Math.max(Math.abs(r.minX), Math.abs(r.maxX))) : null;
      }
      case "extrude": {
        if (a.length < 8) return null;
        const r = pairs(2);
        return Number.isFinite(r.maxX) ? box(r.maxX - r.minX, r.maxY - r.minY, Math.max(a[0], 0.1)) : null;
      }
      default:
        return null;
    }
  }

  /** Position/rotation/scale of a node in world space, following its parent chain. */
  private worldTransform(id: string): WorldTransform | null {
    const chain: ScriptNode[] = [];
    let cur: ScriptNode | undefined = this.nodes.get(id);
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      cur = cur.parent ? this.nodes.get(cur.parent) : undefined;
    }
    let position = { x: 0, y: 0, z: 0 };
    let rotation: Quat = { x: 0, y: 0, z: 0, w: 1 };
    let scale = { x: 1, y: 1, z: 1 };
    for (const node of chain) {
      const local = quatFromEulerXYZ(node.rotation);
      const scaled = { x: node.position.x * scale.x, y: node.position.y * scale.y, z: node.position.z * scale.z };
      const rotated = rotate(rotation, scaled);
      position = { x: position.x + rotated.x, y: position.y + rotated.y, z: position.z + rotated.z };
      rotation = quatMul(rotation, local);
      scale = { x: scale.x * node.scale.x, y: scale.y * node.scale.y, z: scale.z * node.scale.z };
    }
    return { position, rotation, scale };
  }

  private descendantsOf(id: string): string[] {
    const out: string[] = [];
    for (const node of this.nodes.values()) {
      let p = node.parent;
      let guard = 0;
      while (p && guard++ < 100) {
        if (p === id) {
          out.push(node.id);
          break;
        }
        p = this.nodes.get(p)?.parent ?? "";
      }
    }
    return out;
  }

  private isDescendant(candidateParent: string, id: string): boolean {
    let p = candidateParent;
    let guard = 0;
    while (p && guard++ < 100) {
      if (p === id) return true;
      p = this.nodes.get(p)?.parent ?? "";
    }
    return false;
  }
}

function scaleMesh(mesh: MeshGeometry, sx: number, sy: number, sz: number): MeshGeometry {
  const positions = new Float32Array(mesh.positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = mesh.positions[i] * sx;
    positions[i + 1] = mesh.positions[i + 1] * sy;
    positions[i + 2] = mesh.positions[i + 2] * sz;
  }
  return { positions, indices: mesh.indices };
}

/** Quaternion for three.js Euler angles in radians (XYZ order: R = Rx·Ry·Rz). */
export function quatFromEulerXYZ(r: Vec3): Quat {
  const sx = Math.sin(r.x / 2), cx = Math.cos(r.x / 2);
  const sy = Math.sin(r.y / 2), cy = Math.cos(r.y / 2);
  const sz = Math.sin(r.z / 2), cz = Math.cos(r.z / 2);
  // qx * qy * qz
  const qxy = quatMul({ x: sx, y: 0, z: 0, w: cx }, { x: 0, y: sy, z: 0, w: cy });
  return quatMul(qxy, { x: 0, y: 0, z: sz, w: cz });
}

function quatMul(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

function rotate(q: Quat, v: Vec3): Vec3 {
  const ix = q.w * v.x + q.y * v.z - q.z * v.y;
  const iy = q.w * v.y + q.z * v.x - q.x * v.z;
  const iz = q.w * v.z + q.x * v.y - q.y * v.x;
  const iw = -q.x * v.x - q.y * v.y - q.z * v.z;
  return { x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y, y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z, z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x };
}
