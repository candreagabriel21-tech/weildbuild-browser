// WeildBuild camera rig - THE camera system (one implementation for every mode)
//
// CONVENTIONS (the whole point of this module: they are defined ONCE)
//   yaw    radians. Forward = (-sin(yaw)·cos(pitch), sin(pitch), -cos(yaw)·cos(pitch)),
//          so yaw = 0 looks toward -Z and yaw grows as you turn left (counter-clockwise
//          seen from above), exactly like a YXZ euler camera.
//   pitch  radians, ALWAYS the elevation of the LOOK direction: + looks up, - looks down.
//          Third person and first person therefore share one formula: the third-person
//          camera sits BEHIND the look direction (subject - forward * distance).
//          (The old code stored the camera's elevation above the target for third person
//          and read it as a look angle in first person, so the view swung by twice the
//          pitch on every first-person toggle.)
//   units  radians everywhere inside the rig. Script APIs surface degrees and convert
//          at the boundary (applyScriptOverride).
//
// MODES
//   'free'   the editor: the rig owns position + look. WASD flies, drag looks.
//   'orbit'  play: the rig looks at a subject from a distance. Drag orbits, wheel/pinch
//            zoom, scrolling fully in enters first person.
//
// INPUT is one method per gesture, so the sign conventions live here and nowhere else:
//   look(dxPx, dyPx)   drag. `dragY` says what a downward drag does:
//                        -1 (standard): drag down -> look down          (play camera)
//                        +1 (editor, the owner's requested convention): drag down -> look up
//   pan(dxPx, dyPx)    right-drag in the editor: screen-space slide.
//   dolly(wheelUnits)  wheel. 'free': move along the look direction. 'orbit': zoom.
//   pinch(ratio)       two fingers. 'free': multiplicative dolly. 'orbit': zoom.
//
// The rig has no DOM and no React: scripts/test-camera-rig.ts verifies it in Node.

import * as THREE from 'three';

/** Just short of straight up/down so a later drag always has a well-defined horizon. */
export const PITCH_LIMIT = 1.55;
export const DEG = Math.PI / 180;

export function clampPitch(p: number, limit = PITCH_LIMIT): number {
  return Math.min(limit, Math.max(-limit, p));
}

/** Wrap an angle into [-π, π]. */
export function wrapAngle(a: number): number {
  let d = (a + Math.PI) % (Math.PI * 2);
  if (d < 0) d += Math.PI * 2;
  return d - Math.PI;
}

/** Shortest signed delta from `from` to `to` (radians), so a turn takes the short way. */
export function shortestAngleDelta(from: number, to: number): number {
  return wrapAngle(to - from);
}

/** Shortest-arc interpolation between two angles. */
export function lerpAngle(from: number, to: number, t: number): number {
  return from + shortestAngleDelta(from, to) * t;
}

/** Forward view direction for yaw/pitch. Writes into `out`. */
export function dirFromYawPitch(yaw: number, pitch: number, out: THREE.Vector3): THREE.Vector3 {
  const cp = Math.cos(pitch);
  return out.set(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);
}

/** The yaw/pitch that makes the camera look ALONG (x, y, z) with the world up (no roll).
 *  Straight up/down is degenerate (any yaw is the same view), so `keepYaw` is kept. */
export function yawPitchFromDir(x: number, y: number, z: number, keepYaw: number): { yaw: number; pitch: number } {
  const len = Math.hypot(x, y, z);
  if (len < 1e-9) return { yaw: keepYaw, pitch: 0 };
  const ny = y / len;
  const pitch = Math.asin(THREE.MathUtils.clamp(ny, -1, 1));
  if (Math.abs(ny) > 0.999999) return { yaw: keepYaw, pitch: ny > 0 ? Math.PI / 2 : -Math.PI / 2 };
  return { yaw: Math.atan2(-x / len, -z / len), pitch };
}

/** Frame-rate independent exponential approach: `rate` is 1/s. */
export function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

export type CameraMode = 'free' | 'orbit';

/** WASD-style movement intent, each component in [-1, 1]. */
export interface MoveInput {
  forward: number;
  strafe: number;
  up: number;
}

/** Where the camera should be before occlusion is applied (orbit mode). */
export interface OrbitPose {
  /** Desired camera position, already blended between third and first person. */
  position: THREE.Vector3;
  /** Point to look at, blended the same way. */
  lookAt: THREE.Vector3;
  /** Unit direction from the subject to the desired position. */
  direction: THREE.Vector3;
  /** Distance from the subject to the desired position. */
  distance: number;
}

/** Presentation effects the game layers on top of a frame. */
export interface CameraEffects {
  /** First-person head bob, added to the camera position (studs). */
  bobX?: number;
  bobY?: number;
  /** Sprint FOV kick. */
  sprinting?: boolean;
}

/** A script-owned camera shot (cutscene). Angles are DEGREES on this surface. */
export interface ScriptCameraShot {
  position: { x: number; y: number; z: number } | null;
  yaw: number | null;
  pitch: number | null;
}

interface OneShot {
  t: number;
  duration: number;
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3 | null; // null = the position is not animated (a pure turn)
  fromYaw: number;
  yawDelta: number;
  fromPitch: number;
  toPitch: number;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _right = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _wish = new THREE.Vector3();
const _before = new THREE.Vector3();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _pose: OrbitPose = { position: new THREE.Vector3(), lookAt: new THREE.Vector3(), direction: new THREE.Vector3(), distance: 0 };
const _fpPosition = new THREE.Vector3();
const _fpLook = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();

/** How far (in studs) short of the eye the camera may come before a fully
 *  occluded view switches to first person. Keeps the camera outside the
 *  torso while it slides to the eye. */
export const OCCLUSION_FIRST_PERSON_MARGIN = 0.4;

export class CameraRig {
  mode: CameraMode;

  // Look state
  yaw = 0;
  pitch = 0;
  pitchLimit = PITCH_LIMIT;
  /** +1: a downward drag looks UP (editor convention). -1: a downward drag looks DOWN. */
  dragY = -1;

  // 'free' mode
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  moveSpeed = 20; // studs per second
  moveSmoothing = 12; // 1/s
  panStudsPerPixel = 0.04;
  dollyStudsPerWheelUnit = 0.03;
  pinchDollyStuds = 60;

  // 'orbit' mode
  /** The point the camera orbits and looks at (chest height). */
  readonly subject = new THREE.Vector3();
  /** The first-person eye (head height). */
  readonly eye = new THREE.Vector3();
  /** When false the subject is NOT updated from the character: a free camera that
   *  stays where it is (cameraFollowCharacter = false). */
  followSubject = true;
  distance = 12;
  distanceTarget = 12;
  minDistance = 2;
  maxDistance = 30;
  firstPerson = false;
  firstPersonBlend = 0;
  /** 0..1. First person forced by OCCLUSION: something is pressed against the
   *  character (a crate it is pushing, a wall corner), so the occlusion clamp
   *  has pulled the camera all the way in. The camera then sits at the eye and
   *  the body is hidden - exactly what zooming into first person does - instead
   *  of parking inside the torso, where it showed the inside of the character
   *  (the "camera bugs when I push a box" report). Falls back to 0 once free. */
  occlusionBlend = 0;
  /** Hysteresis so the wheel does not flicker between first and third person. */
  fpEnterDistance = 2.2;
  fpExitDistance = 2.8;
  /** Distance after the occlusion clamp; the owner (popper) writes it back each frame. */
  effectiveDistance = 12;

  // Smoothing rates (1/s)
  zoomSmoothing = 10;
  fpSmoothing = 10;
  extendSmoothing = 8;
  lookSmoothing = 20;
  fovSmoothing = 6;
  shakeSmoothing = 6;

  // Presentation effects (driven by the game, applied by the rig)
  shake = 0;
  fov = 50;
  baseFov = 50;
  sprintFov = 65;

  /** The smoothed look point (orbit mode). */
  readonly lookPoint = new THREE.Vector3();
  private lookPointReady = false;

  private anim: OneShot | null = null;
  private readonly shakeOffset = new THREE.Vector3();

  constructor(mode: CameraMode, init: { yaw?: number; pitch?: number; position?: THREE.Vector3 } = {}) {
    this.mode = mode;
    if (init.yaw !== undefined) this.yaw = init.yaw;
    if (init.pitch !== undefined) this.pitch = init.pitch;
    if (init.position) this.position.copy(init.position);
  }

  // ---- input -------------------------------------------------------------------

  /** Drag to look / orbit. `radiansPerPixel` already includes the user's sensitivity. */
  look(dxPx: number, dyPx: number, radiansPerPixel: number): void {
    this.cancelAnimation();
    this.yaw = wrapAngle(this.yaw - dxPx * radiansPerPixel);
    this.pitch = clampPitch(this.pitch + this.dragY * dyPx * radiansPerPixel, this.pitchLimit);
  }

  /** Set the look angles directly (a respawn snap, a rule). */
  setLook(yaw: number, pitch: number): void {
    this.cancelAnimation();
    this.yaw = wrapAngle(yaw);
    this.pitch = clampPitch(pitch, this.pitchLimit);
  }

  /** Screen-space slide ('free' mode), along the camera's own right/up axes. */
  pan(dxPx: number, dyPx: number): void {
    if (this.mode !== 'free') return;
    this.cancelAnimation();
    this.basis(_dir, _right, _camUp);
    this.position.addScaledVector(_right, -dxPx * this.panStudsPerPixel);
    this.position.addScaledVector(_camUp, dyPx * this.panStudsPerPixel);
  }

  /** Wheel. 'free': travel along the look direction. 'orbit': change the zoom. */
  dolly(wheelDeltaY: number): void {
    if (this.mode === 'free') {
      this.cancelAnimation();
      const amount = THREE.MathUtils.clamp(wheelDeltaY, -400, 400) * -this.dollyStudsPerWheelUnit;
      this.position.addScaledVector(dirFromYawPitch(this.yaw, this.pitch, _dir), amount);
      return;
    }
    this.setDistance(this.distanceTarget + wheelDeltaY * 0.01);
  }

  /** Two-finger pinch. `ratio` = new finger distance / previous finger distance
   *  (> 1 = fingers spreading = pull back / zoom out, like Roblox). */
  pinch(ratio: number): void {
    if (!(ratio > 0) || !Number.isFinite(ratio)) return;
    if (this.mode === 'free') {
      this.cancelAnimation();
      this.position.addScaledVector(dirFromYawPitch(this.yaw, this.pitch, _dir), (1 - ratio) * this.pinchDollyStuds);
      return;
    }
    this.setDistance(this.distanceTarget * ratio);
  }

  /** Orbit zoom. The wheel and pinch go through the first-person hysteresis;
   *  an explicit target (the zoom slider) sets the distance without toggling. */
  setDistance(d: number, options: { hysteresis?: boolean } = {}): void {
    if (this.mode !== 'orbit') return;
    const clamped = THREE.MathUtils.clamp(d, this.minDistance, this.maxDistance);
    this.distanceTarget = clamped;
    if (options.hysteresis === false) return;
    if (clamped <= this.fpEnterDistance) this.firstPerson = true;
    else if (clamped >= this.fpExitDistance) this.firstPerson = false;
  }

  setFirstPerson(on: boolean): void {
    if (this.mode !== 'orbit') return;
    this.firstPerson = on;
    if (on) this.distanceTarget = this.minDistance;
    else if (this.distanceTarget <= this.fpExitDistance) this.distanceTarget = Math.max(this.distanceTarget, 4);
  }

  /** Report how far from the subject the occlusion clamp allowed the camera
   *  this frame (`allowed`, world studs; pass the zoom distance when nothing
   *  occludes). At or below the chest->eye distance (+ a margin) the view is
   *  treated as fully occluded and the camera becomes first person. */
  noteOcclusion(allowed: number, dt: number): void {
    const limit = this.eye.distanceTo(this.subject) + OCCLUSION_FIRST_PERSON_MARGIN;
    const collapsed = Number.isFinite(allowed) && allowed <= limit;
    const step = Math.min(Math.max(dt, 0), 0.1);
    this.occlusionBlend = damp(this.occlusionBlend, collapsed ? 1 : 0, this.fpSmoothing, step);
    if (this.occlusionBlend < 1e-3) this.occlusionBlend = 0;
  }

  /** The camera is at the eye: by zoom or because the view was fully occluded. */
  get inFirstPerson(): boolean {
    return Math.max(this.firstPersonBlend, this.occlusionBlend) > 0.5;
  }

  /** Move the subject the camera follows (chest) and the first-person eye (head). */
  setSubject(chest: THREE.Vector3, head: THREE.Vector3): void {
    if (this.followSubject) this.subject.copy(chest);
    this.eye.copy(head);
  }

  /** Teleport: snap the camera instead of gliding across the map. */
  snapTo(chest: THREE.Vector3, head: THREE.Vector3): void {
    this.followSubject = true;
    this.subject.copy(chest);
    this.eye.copy(head);
    this.lookPointReady = false;
    this.anim = null;
  }

  // ---- one-shot animations ---------------------------------------------------------

  /** Turn in place to look along a world direction (the axis gizmo). Position
   *  untouched. The target pitch is NOT clamped: the gizmo's +Y/-Y clicks must
   *  look exactly along Y (the next drag re-clamps to `pitchLimit`). */
  lookAlong(x: number, y: number, z: number, duration = 0.25): void {
    const { yaw, pitch } = yawPitchFromDir(x, y, z, this.yaw);
    this.anim = {
      t: 0, duration,
      fromPos: this.position.clone(), toPos: null,
      fromYaw: this.yaw, yawDelta: shortestAngleDelta(this.yaw, yaw),
      fromPitch: this.pitch, toPitch: pitch,
    };
  }

  /** 'free' mode: glide to a position while turning to look at a point (Focus, F key). */
  flyTo(toPos: THREE.Vector3, lookTarget: THREE.Vector3, duration = 0.35): void {
    const { yaw, pitch } = yawPitchFromDir(lookTarget.x - toPos.x, lookTarget.y - toPos.y, lookTarget.z - toPos.z, this.yaw);
    this.anim = {
      t: 0, duration,
      fromPos: this.position.clone(), toPos: toPos.clone(),
      fromYaw: this.yaw, yawDelta: shortestAngleDelta(this.yaw, yaw),
      fromPitch: this.pitch, toPitch: clampPitch(pitch, this.pitchLimit),
    };
    this.velocity.set(0, 0, 0);
  }

  get animating(): boolean {
    return this.anim !== null;
  }

  cancelAnimation(): void {
    this.anim = null;
  }

  // ---- per-frame -----------------------------------------------------------------

  /** Integrate the rig for one frame. `dt` in seconds. */
  update(dt: number, move: MoveInput = { forward: 0, strafe: 0, up: 0 }): void {
    const step = Math.min(Math.max(dt, 0), 0.1); // a long frame (tab refocus) must not teleport

    if (this.anim) {
      const a = this.anim;
      a.t = Math.min(1, a.t + step / a.duration);
      const k = easeOutCubic(a.t);
      this.yaw = wrapAngle(a.fromYaw + a.yawDelta * k);
      this.pitch = a.fromPitch + (a.toPitch - a.fromPitch) * k;
      if (a.toPos) this.position.lerpVectors(a.fromPos, a.toPos, k);
      if (a.t >= 1) this.anim = null;
    } else if (this.mode === 'free') {
      this.basis(_dir, _right, _camUp);
      _wish.set(0, 0, 0);
      _wish.addScaledVector(_dir, move.forward).addScaledVector(_right, move.strafe).addScaledVector(WORLD_UP, move.up);
      if (_wish.lengthSq() > 1) _wish.normalize();
      _wish.multiplyScalar(this.moveSpeed);
      // The velocity approaches _wish exponentially, so the distance covered
      // in this step has a closed form. Integrating it exactly keeps a one
      // second flight identical at any frame rate (also while ramping up).
      const approach = 1 - Math.exp(-this.moveSmoothing * step);
      this.position
        .addScaledVector(_wish, step)
        .addScaledVector(_before.copy(this.velocity).sub(_wish), approach / this.moveSmoothing);
      this.velocity.lerp(_wish, approach);
    }

    if (this.mode === 'orbit') {
      this.distance = damp(this.distance, this.distanceTarget, this.zoomSmoothing, step);
      this.firstPersonBlend = damp(this.firstPersonBlend, this.firstPerson ? 1 : 0, this.fpSmoothing, step);
    }

    if (this.shake > 0.01) this.shake *= Math.exp(-this.shakeSmoothing * step);
    else this.shake = 0;
  }

  /** Orbit geometry for THIS frame, before occlusion. Writes into `out`. */
  orbitPose(out: OrbitPose): OrbitPose {
    const blend = this.firstPersonBlend;
    dirFromYawPitch(this.yaw, this.pitch, _dir);
    const tpX = this.subject.x - _dir.x * this.distance;
    const tpY = this.subject.y - _dir.y * this.distance;
    const tpZ = this.subject.z - _dir.z * this.distance;
    const fpX = this.eye.x + _dir.x * 0.3;
    const fpY = this.eye.y + _dir.y * 0.3;
    const fpZ = this.eye.z + _dir.z * 0.3;
    out.position.set(
      tpX + (fpX - tpX) * blend,
      tpY + (fpY - tpY) * blend,
      tpZ + (fpZ - tpZ) * blend,
    );
    // Third person looks at the subject; first person looks forward from the eye.
    out.lookAt.set(
      this.subject.x + (this.eye.x + _dir.x * 5 - this.subject.x) * blend,
      this.subject.y + (this.eye.y + _dir.y * 5 - this.subject.y) * blend,
      this.subject.z + (this.eye.z + _dir.z * 5 - this.subject.z) * blend,
    );
    out.direction.subVectors(out.position, this.subject);
    out.distance = out.direction.length();
    if (out.distance > 1e-6) out.direction.multiplyScalar(1 / out.distance);
    else out.direction.set(0, 0, 1);
    return out;
  }

  /** Orbit mode: put the camera `effectiveDistance` from the subject along `direction`
   *  (or at `freePosition` when the camera does not follow the subject) and aim it at
   *  the smoothed look point. Returns the look point so the caller can keep using it. */
  placeOrbit(camera: THREE.PerspectiveCamera, pose: OrbitPose, effectiveDistance: number, dt: number, freePosition?: THREE.Vector3): THREE.Vector3 {
    this.effectiveDistance = effectiveDistance;
    _lookTarget.copy(pose.lookAt);
    if (freePosition) {
      camera.position.copy(freePosition);
    } else {
      camera.position.copy(this.subject).addScaledVector(pose.direction, effectiveDistance);
      if (this.occlusionBlend > 0) {
        // Fully occluded: slide from the clamped spot to the eye, looking forward
        // from there (the same first-person geometry orbitPose uses).
        dirFromYawPitch(this.yaw, this.pitch, _dir);
        camera.position.lerp(_fpPosition.copy(this.eye).addScaledVector(_dir, 0.3), this.occlusionBlend);
        _lookTarget.lerp(_fpLook.copy(this.eye).addScaledVector(_dir, 5), this.occlusionBlend);
      }
    }

    if (!this.lookPointReady) {
      this.lookPoint.copy(_lookTarget); // first frame: aim exactly, no glide in from the origin
      this.lookPointReady = true;
    } else {
      this.lookPoint.lerp(_lookTarget, 1 - Math.exp(-this.lookSmoothing * dt));
    }
    camera.lookAt(this.lookPoint);
    return this.lookPoint;
  }

  /** 'free' mode: write the rig's position + orientation to the camera. */
  placeFree(camera: THREE.PerspectiveCamera): void {
    camera.position.copy(this.position);
    _euler.set(this.pitch, this.yaw, 0);
    camera.quaternion.setFromEuler(_euler);
  }

  /** Layer the presentation effects onto an already-placed camera: shake offset,
   *  first-person head bob and the sprint FOV kick. Call AFTER the final position. */
  applyEffects(camera: THREE.PerspectiveCamera, effects: CameraEffects, dt: number): void {
    if (this.shake > 0.01) {
      const a = this.shake * 0.3;
      this.shakeOffset.set((Math.random() - 0.5) * a, (Math.random() - 0.5) * a, (Math.random() - 0.5) * a);
      camera.position.add(this.shakeOffset);
    }
    if (effects.bobX) camera.position.x += effects.bobX;
    if (effects.bobY) camera.position.y += effects.bobY;
    const targetFov = effects.sprinting ? this.sprintFov : this.baseFov;
    const fov = damp(this.fov, targetFov, this.fovSmoothing, dt);
    if (Math.abs(fov - camera.fov) > 1e-4) {
      this.fov = fov;
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  /** Script-owned camera (cutscene): while a shot is set it wins over everything.
   *  Angles arrive in DEGREES (the script API); a missing angle keeps the rig's. */
  applyScriptOverride(camera: THREE.PerspectiveCamera, shot: ScriptCameraShot): void {
    if (shot.position) camera.position.set(shot.position.x, shot.position.y, shot.position.z);
    const yaw = shot.yaw !== null ? shot.yaw * DEG : this.yaw;
    const pitch = shot.pitch !== null ? clampPitch(shot.pitch * DEG, this.pitchLimit) : this.pitch;
    _euler.set(pitch, yaw, 0);
    camera.quaternion.setFromEuler(_euler);
  }

  /** The camera's right and screen-up axes for the current look direction (no roll). */
  private basis(fwd: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3): void {
    dirFromYawPitch(this.yaw, this.pitch, fwd);
    right.crossVectors(fwd, WORLD_UP);
    if (right.lengthSq() < 1e-8) right.set(1, 0, 0); // looking straight up/down: any right is fine
    right.normalize();
    up.crossVectors(right, fwd).normalize();
  }
}
