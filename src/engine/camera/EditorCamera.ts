// WeildBuild engine, studio camera.
// An orbit camera you can drive: right-drag (or a locked pointer) orbits, the wheel zooms toward the
// target, middle-drag pans, WASD/E/Q flies the target, F focuses the selection, and the view menu
// snaps to top/front/right/isometric. Movement stays frame-rate independent and never loses the
// target (zooming never passes through it). Plain TypeScript: no React, no three.js.

import type { Vec3 } from "../world/types";

export type EditorView = "iso" | "top" | "front" | "right";

export interface EditorPose {
  position: Vec3;
  lookAt: Vec3;
  yaw: number;
  pitch: number;
  distance: number;
}

const PITCH_MIN = -1.2;
const PITCH_MAX = 1.52;
const DISTANCE_MIN = 3;
const DISTANCE_MAX = 2500;
const TARGET_LIMIT = 100_000;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function finite(v: number | undefined, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function smoothFactor(dt: number, rate: number): number {
  const t = Number.isFinite(dt) ? Math.max(0, dt) : 0;
  return 1 - Math.exp(-t * rate);
}

/** Camera position for an orbit, as an offset from the target. */
export function orbitOffset(yaw: number, pitch: number, distance: number): Vec3 {
  const c = Math.cos(pitch);
  return { x: distance * c * Math.sin(yaw), y: distance * Math.sin(pitch), z: distance * c * Math.cos(yaw) };
}

export class EditorCamera {
  yaw: number;
  pitch: number;
  distance: number;
  /** The point the camera orbits and looks at. */
  target: Vec3;
  fov = 50;
  private goal: Vec3;
  private goalDistance: number;
  private current: EditorPose;

  constructor(start: Partial<{ yaw: number; pitch: number; distance: number; target: Vec3 }> = {}) {
    this.yaw = finite(start.yaw, Math.PI / 4);
    this.pitch = clamp(finite(start.pitch, 0.6), PITCH_MIN, PITCH_MAX);
    this.distance = clamp(finite(start.distance, 90), DISTANCE_MIN, DISTANCE_MAX);
    this.target = clampVec(start.target ?? { x: 0, y: 0, z: 0 });
    this.goal = { ...this.target };
    this.goalDistance = this.distance;
    const offset = orbitOffset(this.yaw, this.pitch, this.distance);
    this.current = { position: add(this.target, offset), lookAt: { ...this.target }, yaw: this.yaw, pitch: this.pitch, distance: this.distance };
  }

  get pose(): EditorPose {
    return this.current;
  }

  /** Drag to orbit. `dx`/`dy` are pixel deltas. */
  orbit(dx: number, dy: number, sensitivity = 0.005): void {
    this.yaw -= dx * sensitivity;
    this.pitch = clamp(this.pitch + dy * sensitivity, PITCH_MIN, PITCH_MAX);
  }

  /** Wheel: positive moves away. Zooming eases toward the target and never crosses it. */
  zoom(scrollPixels: number): void {
    const scale = Math.exp(clamp(scrollPixels, -400, 400) * 0.0015);
    this.goalDistance = clamp(this.goalDistance * scale, DISTANCE_MIN, DISTANCE_MAX);
  }

  /**
   * Drag to pan: the target follows the mouse across the camera's screen plane.
   * `viewportHeight` is the canvas height in pixels so the pan matches the cursor one-to-one.
   */
  pan(dx: number, dy: number, viewportHeight: number): void {
    const scale = (2 * this.distance * Math.tan((this.fov * Math.PI) / 360)) / Math.max(1, viewportHeight);
    const right = { x: Math.cos(this.yaw), y: 0, z: -Math.sin(this.yaw) };
    const forward = orbitOffset(this.yaw, this.pitch, 1);
    const up = normalize(cross(forward, right));
    this.goal = clampVec({
      x: this.goal.x - right.x * dx * scale + up.x * dy * scale,
      y: this.goal.y - right.y * dx * scale + up.y * dy * scale,
      z: this.goal.z - right.z * dx * scale + up.z * dy * scale,
    });
  }

  /** Fly the target: `forward`/`right`/`up` in [-1, 1]. Speed scales with the zoom so far views move fast. */
  move(forward: number, right: number, up: number, dt: number, sprint = false): void {
    if (dt <= 0) return;
    const speed = this.distance * (sprint ? 2.2 : 0.9);
    const f = { x: -Math.sin(this.yaw), y: 0, z: -Math.cos(this.yaw) };
    const r = { x: Math.cos(this.yaw), y: 0, z: -Math.sin(this.yaw) };
    this.goal = clampVec({
      x: this.goal.x + (f.x * forward + r.x * right) * speed * dt,
      y: this.goal.y + up * speed * dt,
      z: this.goal.z + (f.z * forward + r.z * right) * speed * dt,
    });
  }

  /** Ease the target to a point, optionally at a given distance (F = focus selection). */
  focus(point: Vec3, distance?: number): void {
    this.goal = clampVec(point);
    if (distance !== undefined) this.goalDistance = clamp(distance, DISTANCE_MIN, DISTANCE_MAX);
  }

  /** Jump without easing (on open, after loading a world). */
  snap(point: Vec3, distance?: number): void {
    this.focus(point, distance);
    this.target = { ...this.goal };
    this.distance = this.goalDistance;
    this.current = this.compute();
  }

  setView(view: EditorView): void {
    switch (view) {
      case "top":
        this.pitch = 1.52;
        this.yaw = 0;
        break;
      case "front":
        this.pitch = 0;
        this.yaw = 0;
        break;
      case "right":
        this.pitch = 0;
        this.yaw = Math.PI / 2;
        break;
      default:
        // True isometric: the camera looks along (1, 1, 1), i.e. 35.26° above the horizon.
        this.pitch = Math.atan(Math.SQRT1_2);
        this.yaw = Math.PI / 4;
    }
  }

  update(dt: number): EditorPose {
    const k = smoothFactor(dt, 12);
    this.target = { x: this.target.x + (this.goal.x - this.target.x) * k, y: this.target.y + (this.goal.y - this.target.y) * k, z: this.target.z + (this.goal.z - this.target.z) * k };
    this.distance += (this.goalDistance - this.distance) * smoothFactor(dt, 10);
    this.current = this.compute();
    return this.current;
  }

  private compute(): EditorPose {
    const offset = orbitOffset(this.yaw, this.pitch, this.distance);
    return { position: add(this.target, offset), lookAt: { ...this.target }, yaw: this.yaw, pitch: this.pitch, distance: this.distance };
  }
}

function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

function clampVec(v: Vec3): Vec3 {
  const c = (n: number) => (Number.isFinite(n) ? clamp(n, -TARGET_LIMIT, TARGET_LIMIT) : 0);
  return { x: c(v.x), y: c(v.y), z: c(v.z) };
}
