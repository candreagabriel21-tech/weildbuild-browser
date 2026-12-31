// WeildBuild engine, third-person camera.
// Fixes the old camera's problems: occlusion is tested against the LIVE physics world every frame
// (no stale geometry cache, terrain included), the camera pulls in instantly when something comes
// between it and the player and eases back out smoothly, and it never clips through the floor.
// Plain TypeScript: no React, no three.js. The renderer copies position/lookAt into a three camera.

import type { Vec3 } from "../world/types";

/** Something that can answer "how far along this ray is the first solid?" (PhysicsWorld.raycast). */
export interface Occluder {
  raycast(origin: Vec3, dir: Vec3, maxDist: number, excludeCharacter?: boolean): number | null;
}

export interface ThirdPersonOptions {
  occluder?: Occluder | null;
  /** The player may rotate the camera with the mouse (world setting cameraCanOrbit). */
  canOrbit?: boolean;
  /** Walls between the camera and the player pull the camera in (world setting cameraCanLookThroughObjects). */
  lookThroughObjects?: boolean;
  distance?: number;
  yaw?: number;
  pitch?: number;
}

/** Height of the point the camera looks at, above the character's feet. */
export const LOOK_HEIGHT = 3.9;
export const MIN_DISTANCE = 1.2;
export const MAX_DISTANCE = 48;
export const DEFAULT_DISTANCE = 13;
/** Space kept between the camera and whatever it hit. */
const OCCLUSION_PADDING = 0.45;
const PITCH_MIN = -0.85;
const PITCH_MAX = 1.35;

export interface CameraPose {
  position: Vec3;
  lookAt: Vec3;
  yaw: number;
  pitch: number;
  /** Actual camera-to-player distance (after occlusion). */
  distance: number;
  occluded: boolean;
}

/** Frame-rate independent exponential approach: how much of the gap to close this frame. */
function smoothFactor(dt: number, rate: number): number {
  const t = Number.isFinite(dt) ? Math.max(0, dt) : 0;
  return 1 - Math.exp(-t * rate);
}

export class ThirdPersonCamera {
  yaw: number;
  pitch: number;
  /** Distance the player asked for with the mouse wheel. */
  targetDistance: number;
  fov = 62;
  private distance: number;
  private readonly occluder: Occluder | null;
  private readonly canOrbit: boolean;
  private readonly lookThrough: boolean;
  /** Smoothed look point (follows the character with a little lag so walking does not jitter). */
  private anchor: Vec3 | null = null;
  private current: CameraPose;
  private shakeAmount = 0;

  constructor(options: ThirdPersonOptions = {}) {
    this.occluder = options.occluder ?? null;
    this.canOrbit = options.canOrbit ?? true;
    this.lookThrough = options.lookThroughObjects ?? true;
    this.yaw = options.yaw ?? 0;
    this.pitch = options.pitch ?? 0.32;
    this.targetDistance = clamp(options.distance ?? DEFAULT_DISTANCE, MIN_DISTANCE, MAX_DISTANCE);
    this.distance = this.targetDistance;
    this.current = { position: { x: 0, y: 0, z: 0 }, lookAt: { x: 0, y: 0, z: 0 }, yaw: this.yaw, pitch: this.pitch, distance: this.distance, occluded: false };
  }

  /** Mouse movement while the pointer is locked. `dx`/`dy` in pixels. */
  orbit(dx: number, dy: number, sensitivity = 0.0024): void {
    if (!this.canOrbit) return;
    this.yaw -= dx * sensitivity;
    this.pitch = clamp(this.pitch + dy * sensitivity, PITCH_MIN, PITCH_MAX);
  }

  /** Mouse wheel: positive scrolls out. */
  zoom(scrollPixels: number): void {
    this.targetDistance = clamp(this.targetDistance * Math.exp(scrollPixels * 0.0012), MIN_DISTANCE, MAX_DISTANCE);
  }

  /** Jump straight to a character (spawn, teleport): no easing from the old place. */
  snap(target: Vec3): void {
    this.anchor = { x: target.x, y: target.y + LOOK_HEIGHT, z: target.z };
    this.distance = this.targetDistance;
    this.current = this.compute(1);
  }

  /** Add a short shake (explosions, landings from high up). */
  shake(amount: number): void {
    this.shakeAmount = Math.min(1.5, this.shakeAmount + amount);
  }

  update(dt: number, target: Vec3, facingYaw = 0): CameraPose {
    const head = { x: target.x, y: target.y + LOOK_HEIGHT, z: target.z };
    if (!this.anchor) {
      this.anchor = head;
    } else {
      const k = smoothFactor(dt, 14);
      this.anchor = { x: this.anchor.x + (head.x - this.anchor.x) * k, y: this.anchor.y + (head.y - this.anchor.y) * k, z: this.anchor.z + (head.z - this.anchor.z) * k };
    }
    if (!this.canOrbit) {
      // The camera stays behind the character: ease the yaw toward where the character faces.
      this.yaw = this.yaw + shortestAngle(facingYaw - this.yaw) * smoothFactor(dt, 10);
    }
    if (this.shakeAmount > 0.001) {
      this.shakeAmount *= Math.exp(-dt * 7);
    } else {
      this.shakeAmount = 0;
    }
    this.current = this.compute(dt);
    return this.current;
  }

  get pose(): CameraPose {
    return this.current;
  }

  /** Horizontal direction the camera looks (for "W = forward"). */
  forward(): Vec3 {
    return { x: -Math.sin(this.yaw), y: 0, z: -Math.cos(this.yaw) };
  }

  /** Horizontal direction to the camera's right. */
  right(): Vec3 {
    return { x: Math.cos(this.yaw), y: 0, z: -Math.sin(this.yaw) };
  }

  private compute(dt: number): CameraPose {
    const a = this.anchor ?? { x: 0, y: LOOK_HEIGHT, z: 0 };
    const offset = spherical(this.yaw, this.pitch, 1);
    let allowed = this.targetDistance;
    let occluded = false;
    if (this.occluder && this.lookThrough) {
      const hit = this.occluder.raycast(a, offset, this.targetDistance + OCCLUSION_PADDING);
      if (hit !== null) {
        allowed = Math.max(MIN_DISTANCE, hit - OCCLUSION_PADDING);
        occluded = true;
      }
    }
    // Pull in at once (never show the inside of a wall), ease back out.
    if (allowed < this.distance) this.distance = allowed;
    else this.distance += (allowed - this.distance) * smoothFactor(dt, 5);
    const p = spherical(this.yaw, this.pitch, this.distance);
    let position = { x: a.x + p.x, y: a.y + p.y, z: a.z + p.z };
    if (this.shakeAmount > 0) {
      const t = performance.now() * 0.001;
      position = { x: position.x + Math.sin(t * 61) * this.shakeAmount * 0.25, y: position.y + Math.cos(t * 47) * this.shakeAmount * 0.25, z: position.z };
    }
    return { position, lookAt: { x: a.x, y: a.y, z: a.z }, yaw: this.yaw, pitch: this.pitch, distance: this.distance, occluded };
  }
}

function spherical(yaw: number, pitch: number, radius: number): Vec3 {
  const c = Math.cos(pitch);
  return { x: radius * c * Math.sin(yaw), y: radius * Math.sin(pitch), z: radius * c * Math.cos(yaw) };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Signed smallest rotation from a to b, in radians. */
export function shortestAngle(delta: number): number {
  let d = (delta + Math.PI) % (Math.PI * 2);
  if (d < 0) d += Math.PI * 2;
  return d - Math.PI;
}
