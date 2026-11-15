'use client';

// ═══════════════════════════════════════════════════════════════════
// EditorCameraRig (pass 26, fixed in 26.1) - the camera is your head
// ═══════════════════════════════════════════════════════════════════
// Replaces OrbitControls. The camera IS the player's head (AvatarHead:
// skin color + face decal) sitting at the camera position, rotated to
// face wherever you look - invisible from your own viewpoint (you are
// inside it), exactly the shape multiplayer needs later.
//
//   • WASD - move relative to where you look
//   • Arrow Keys - also move, EXCEPT while an object is selected: then
//     ArrowUp/ArrowDown reorder the selection in the explorer instead
//     (the user's tree-reorder shortcut).
//   • Page Up / Page Down / O / P - fly straight up / straight down
//     (pass 27.2: was Space / Shift - the user asked for the change so
//     Space and Shift are free again for jump / multi-select habits)
//   • Left drag - look around (drag up = look down, drag down = look up -
//     the user's requested convention, pass 26.1)
//   • Right drag - pan diagonally (screen-space left/right/up/down)
//   • Wheel - move forward/backwards along the view
//   • Pinch (touch) - two fingers on the canvas zoom along the view
//     (spread = pull back, pinch together = push in - same direction as
//     the play camera's zoom, pass 27)
//   • Focus (F on a selection) - ONE-SHOT (pass 26.1): glide close to the
//     object and end up facing it. No lock, no orbit mode - afterwards
//     you are back in normal free-fly.
//   • Axis gizmo (pass 27) - clicking X/Y/Z TURNS the camera to look
//     along that axis and NOTHING else: the position never moves (drei's
//     built-in tween re-seated the camera on a sphere around the
//     controls target - that was the "clicking XYZ shifts and glitches"
//     report). The rig owns the turn as a short eased yaw/pitch
//     animation, so there is no external camera writer to fight.
//
// pass 26.1 bug fixes baked in:
//   • The camera ORIENTATION is absorbed as a full quaternion: while an
//     external animation moves the camera (the axis gizmo's tween), the
//     rig stands down for that frame instead of re-projecting yaw/pitch
//     onto a mid-tween (possibly rolled) orientation - that fight was the
//     "XYZ axis is bugged when clicking" report.
//   • `minPolarAngle` exists on the rig object so drei's GizmoHelper
//     recognizes it as orbit-style and RESETS camera.up after its tween.
//   • Presses in the bottom-right corner (the axis gizmo) never start a
//     look-drag.
//   • The camera state survives remounts in a module-level cache (Test
//     Play unmounts the editor canvas) - re-entering the editor no longer
//     snaps you to the default "looking down at the baseplate" view.
//
// Compatibility: TransformControls, the face-resize handles,
// PhysicsSimulation and the axis gizmo all talk to "the controls"
// (state.controls / orbitControlsRef). The rig registers itself as the
// default controls with the OrbitControls-shaped surface they use:
// `.enabled` (drag/play freezes the rig), `.target`, `.update()`.

import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useStudioStore, isPart, collectLeafPartIds } from '@/lib/studio-store';
import type { StudioObject } from '@/lib/studio-store';
import { AvatarHead, DEFAULT_AVATAR } from '@/components/shared/WeildBuildCharacter';
import { pointerPressTargetsGizmo, editorGizmoInteractionActive } from '@/lib/game-engine/mesh-registry';
import { clampPitch, dirFromYawPitch, yawPitchFromDir, shortestYawDelta } from '@/lib/game-engine/camera-look';

const LOOK_SENSITIVITY = 0.0045; // radians per pixel of drag
const PAN_STUDS_PER_PIXEL = 0.04; // right-drag pan speed
const MOVE_SPEED = 20; // studs per second (WASD)
const MOVE_SMOOTHING = 12; // velocity approach rate (1/s)
const DOLLY_STUDS_PER_WHEEL_UNIT = 0.03; // wheel dolly (forward/backwards)
const FOCUS_FLY_SECONDS = 0.35;
/** Pinch zoom (touch): studs travelled per unit of pinch ratio. One
 *  "spread to 2×" gesture moves ~60 studs - multiplicative, map-like. */
const PINCH_DOLLY_STUDS = 60;
/** Duration of the axis-gizmo look turn. */
const TURN_SECONDS = 0.25;
/** The axis gizmo lives in this corner (margin 80px + the axes). Presses
 *  inside it belong to the gizmo, never to a look-drag. */
const GIZMO_CORNER_PX = 110;

function groupCenter(objects: Map<string, StudioObject>, id: string): THREE.Vector3 | null {
  const leaves = collectLeafPartIds(objects, id);
  if (leaves.length === 0) return null;
  const c = new THREE.Vector3();
  let n = 0;
  for (const leafId of leaves) {
    const obj = objects.get(leafId);
    if (obj && isPart(obj)) {
      c.add(new THREE.Vector3(obj.position.x, obj.position.y, obj.position.z));
      n++;
    }
  }
  if (n === 0) return null;
  return c.multiplyScalar(1 / n);
}

// ─── Session camera cache (pass 26.1) ───
// Test Play unmounts the editor canvas; without this, remounting reset
// the view to the default "high above the baseplate, looking down" shot -
// the "when you're looking up and enter first person, it looks down"
// report. Module scope, so it survives unmount/remount within the tab.
const sessionCamera = {
  pos: new THREE.Vector3(20, 15, 20),
  yaw: 0,
  pitch: 0,
  has: false,
};

interface RigState {
  pos: THREE.Vector3;
  yaw: number;
  pitch: number;
  vel: THREE.Vector3;
  keys: Set<string>;
  /** Only the pointer that STARTED the drag drives it - with a second
   *  finger on the canvas every pointermove used to steer the look. */
  drag: null | { button: 0 | 2; pointerId: number; lastX: number; lastY: number };
  /** The one-shot focus glide (F key): position + orientation eased over
   *  FOCUS_FLY_SECONDS, then the rig resumes free-fly from there. */
  focusAnim: null | {
    t: number;
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromQuat: THREE.Quaternion;
    toQuat: THREE.Quaternion;
  };
  /** The axis-gizmo look turn (pass 27): yaw/pitch eased over
   *  TURN_SECONDS. Orientation ONLY - the position never moves. */
  turnAnim: null | {
    t: number;
    fromYaw: number;
    yawDelta: number;
    fromPitch: number;
    toPitch: number;
  };
  lastFocusNonce: number;
  wrotePos: THREE.Vector3;
  wroteQuat: THREE.Quaternion;
  initialized: boolean;
}

function makeRigState(): RigState {
  return {
    pos: sessionCamera.pos.clone(),
    yaw: sessionCamera.yaw,
    pitch: sessionCamera.pitch,
    vel: new THREE.Vector3(),
    keys: new Set<string>(),
    drag: null,
    focusAnim: null,
    turnAnim: null,
    lastFocusNonce: 0,
    wrotePos: sessionCamera.pos.clone(),
    wroteQuat: new THREE.Quaternion(),
    initialized: false,
  };
}

export function EditorCameraRig({ controlsRef }: { controlsRef: React.MutableRefObject<any> }) {
  const { camera, gl, set } = useThree();
  const avatar = useStudioStore((s) => s.avatar);
  const headRef = useRef<THREE.Group>(null);

  // Ref state, initialized lazily INSIDE the callbacks (never read
  // during render - the react-hooks/refs rule).
  const stRef = useRef<RigState | null>(null);

  // ── The controls object (OrbitControls-shaped surface) ──
  // minPolarAngle exists on purpose: drei's GizmoHelper treats controls
  // that have it as orbit-style and RESETS camera.up after its tween.
  const rig = useMemo(() => ({
    enabled: true,
    target: new THREE.Vector3(),
    minPolarAngle: 0,
    /** Axis-gizmo click: turn to look along a WORLD direction. The
     *  position is never touched - this is the whole point of pass 27
     *  (drei's tween used to re-seat the camera around its target). */
    lookAlong: (x: number, y: number, z: number) => {
      const st = stRef.current;
      if (!st) return;
      const { yaw, pitch } = yawPitchFromDir(x, y, z, st.yaw);
      st.focusAnim = null; // one camera animation at a time
      st.turnAnim = {
        t: 0,
        fromYaw: st.yaw,
        yawDelta: shortestYawDelta(st.yaw, yaw),
        fromPitch: st.pitch,
        toPitch: pitch,
      };
    },
    update: (_delta?: number) => {
      /* nothing to update - the rig drives the camera in useFrame */
    },
  }), []);

  useEffect(() => {
    controlsRef.current = rig;
    // Register as the default controls (what OrbitControls' makeDefault
    // did) so TransformControls / resize handles / gizmos can freeze the
    // camera by flipping `.enabled`.
    set({ controls: rig } as any);
    return () => {
      if (controlsRef.current === rig) controlsRef.current = null;
    };
  }, [rig, set, controlsRef]);

  // ── Keyboard: WASD moves, Space/Shift fly vertically, arrows yield to
  //    the explorer's tree-reorder while a selection exists ──
  useEffect(() => {
    if (!stRef.current) stRef.current = makeRigState();
    const st = stRef.current;
    const isTyping = () => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    };
    const isCameraKey = (code: string) =>
      code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD'
      || code === 'PageUp' || code === 'PageDown' || code === 'KeyO' || code === 'KeyP'
      || code.startsWith('Arrow');
    const onDown = (e: KeyboardEvent) => {
      if (isTyping() || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!isCameraKey(e.code)) return;
      // pass 26.1: with a selection, the vertical arrows belong to the
      // explorer's move-up/down-in-tree shortcut - don't move the camera.
      if (e.code.startsWith('Arrow') && useStudioStore.getState().selectedIds.length > 0) return;
      st.keys.add(e.code);
      if (st.focusAnim) st.focusAnim = null; // input cancels the focus glide
      if (st.turnAnim) st.turnAnim = null; // ...and the gizmo turn
      e.preventDefault(); // arrows/PageUp/PageDown must not scroll the page
    };
    const onUp = (e: KeyboardEvent) => { st.keys.delete(e.code); };
    const onBlur = () => { st.keys.clear(); };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [camera]);

  // ── Pointer: left drag looks, right drag pans ──
  useEffect(() => {
    if (!stRef.current) stRef.current = makeRigState();
    const st = stRef.current;
    const canvas = gl.domElement;
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    const pressTargetsOverlay = (e: PointerEvent): boolean => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      ndc.set(
        ((e.clientX - rect.x) / rect.width) * 2 - 1,
        -((e.clientY - rect.y) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      return pointerPressTargetsGizmo(raycaster.ray);
    };

    /** True when the press is in the bottom-right axis-gizmo corner. */
    const pressInGizmoCorner = (e: PointerEvent): boolean => {
      const rect = canvas.getBoundingClientRect();
      return (rect.right - e.clientX) < GIZMO_CORNER_PX
        && (rect.bottom - e.clientY) < GIZMO_CORNER_PX;
    };

    // ── Touch pointers on the canvas: one finger looks, two fingers
    //    pinch-zoom along the view (pass 27). Tracked by pointerId so
    //    the joystick / on-screen buttons (separate DOM elements) never
    //    end up in here.
    const canvasTouches = new Map<number, { x: number; y: number }>();
    let pinchDist: number | null = null;

    const twoFingerDist = (): number => {
      const pts = [...canvasTouches.values()];
      return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    };

    const onDown = (e: PointerEvent) => {
      if (!rig.enabled) return;
      if (e.button !== 0 && e.button !== 2) return;
      if (useStudioStore.getState().playState.isPlaying) return;
      if (e.pointerType === 'touch') {
        canvasTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (canvasTouches.size >= 2) {
          // Second finger: pinch takes priority over the look-drag.
          st.drag = null;
          st.focusAnim = null;
          st.turnAnim = null;
          pinchDist = twoFingerDist();
          return;
        }
      }
      // Never steal presses that belong to a move/rotate gizmo, a
      // face-resize handle, or the corner axis gizmo.
      if (editorGizmoInteractionActive() || pressTargetsOverlay(e) || pressInGizmoCorner(e)) return;
      st.drag = { button: e.button as 0 | 2, pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
      if (st.focusAnim) st.focusAnim = null;
      if (st.turnAnim) st.turnAnim = null;
      if (e.button === 2) e.preventDefault();
    };

    const onMove = (e: PointerEvent) => {
      if (!rig.enabled) return;
      if (e.pointerType === 'touch' && canvasTouches.has(e.pointerId)) {
        canvasTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      // Pinch zoom: multiplicative dolly along the look direction.
      // Spread (fingers apart) = pull BACK (zoom out, same direction as
      // the play camera's pinch); pinch together = push in.
      if (e.pointerType === 'touch' && canvasTouches.size >= 2 && pinchDist !== null) {
        const d = twoFingerDist();
        if (d > 1 && pinchDist > 1) {
          const factor = d / pinchDist;
          const fwd = dirFromYawPitch(st.yaw, st.pitch, new THREE.Vector3());
          st.pos.addScaledVector(fwd, (1 - factor) * PINCH_DOLLY_STUDS);
        }
        pinchDist = d;
        return;
      }
      if (!st.drag || e.pointerId !== st.drag.pointerId) return;
      const dx = e.clientX - st.drag.lastX;
      const dy = e.clientY - st.drag.lastY;
      st.drag.lastX = e.clientX;
      st.drag.lastY = e.clientY;

      if (st.drag.button === 0) {
        // Look around. pass 26.1 (user request): dragging UP looks DOWN
        // and dragging DOWN looks UP (pitch follows the mouse delta).
        st.yaw -= dx * LOOK_SENSITIVITY;
        st.pitch = clampPitch(st.pitch + dy * LOOK_SENSITIVITY);
      } else {
        // Pan: screen-space left/right + up/down.
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
        st.pos.addScaledVector(right, -dx * PAN_STUDS_PER_PIXEL);
        st.pos.addScaledVector(up, dy * PAN_STUDS_PER_PIXEL);
      }
    };

    const onUp = (e: PointerEvent) => {
      if (e.pointerType === 'touch') canvasTouches.delete(e.pointerId);
      if (canvasTouches.size < 2) pinchDist = null;
      if (st.drag && e.pointerId !== st.drag.pointerId) return;
      st.drag = null;
      // A lifted pinch may leave one finger - hand it the look role so
      // the user keeps looking without lifting and re-touching.
      if (canvasTouches.size === 1) {
        const first = canvasTouches.entries().next().value;
        if (first) {
          st.drag = { button: 0, pointerId: first[0] as number, lastX: first[1].x, lastY: first[1].y };
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!rig.enabled) return;
      e.preventDefault();
      if (st.focusAnim) st.focusAnim = null;
      if (st.turnAnim) st.turnAnim = null;
      // Dolly: move forward/backwards along the look direction.
      const amount = THREE.MathUtils.clamp(e.deltaY, -400, 400) * -DOLLY_STUDS_PER_WHEEL_UNIT;
      const fwd = dirFromYawPitch(st.yaw, st.pitch, new THREE.Vector3());
      st.pos.addScaledVector(fwd, amount);
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onContextMenu);
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContextMenu);
    };
  }, [gl, camera, rig]);

  // ── Frame update ──
  const _fwd = useMemo(() => new THREE.Vector3(), []);
  const _right = useMemo(() => new THREE.Vector3(), []);
  const _worldUp = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const _wish = useMemo(() => new THREE.Vector3(), []);
  const _euler = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);
  const _m4 = useMemo(() => new THREE.Matrix4(), []);

  useFrame((_, delta) => {
    if (!stRef.current) stRef.current = makeRigState();
    const st = stRef.current;
    if (!st.initialized) {
      st.initialized = true;
      if (sessionCamera.has) {
        // Continue where the editor left off (Test Play remount).
        st.wrotePos.copy(camera.position);
        st.wroteQuat.copy(camera.quaternion);
      } else {
        // First mount this session: look at the world origin.
        const look = new THREE.Vector3(0, 3, 0).sub(st.pos).normalize();
        st.pitch = Math.asin(THREE.MathUtils.clamp(look.y, -1, 1));
        st.yaw = Math.atan2(-look.x, -look.z);
      }
    }

    // ── Absorb external camera moves (the axis gizmo tweens the camera
    //    directly). If someone else moved/rotated it since our last
    //    write, adopt the new transform AND STAND DOWN this frame -
    //    writing our own yaw/pitch projection mid-tween used to fight
    //    the tween (rolled intermediates) and left the view wrong.
    //    (pass 27: the gizmo no longer tweens the camera - our own
    //    turnAnim/focusAnim own every frame while animating - but the
    //    absorb stays as a safety net for any future external writer.)
    const externalMove = !st.focusAnim && !st.turnAnim
      && (!camera.position.equals(st.wrotePos) || !camera.quaternion.equals(st.wroteQuat));
    if (externalMove) {
      st.pos.copy(camera.position);
      const f = _fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
      st.pitch = Math.asin(THREE.MathUtils.clamp(f.y, -1, 1));
      st.yaw = Math.atan2(-f.x, -f.z);
      st.vel.set(0, 0, 0);
    }

    // ── Focus requests (F on a selection) - pass 26.1: ONE-SHOT glide:
    //    come close to the object and end up facing it, then free-fly.
    const req = useStudioStore.getState().cameraFocusRequest;
    if (req && req.nonce !== st.lastFocusNonce) {
      st.lastFocusNonce = req.nonce;
      const objects = useStudioStore.getState().objects;
      const obj = objects.get(req.id);
      let center: THREE.Vector3 | null = null;
      let radius = 4;
      if (obj && isPart(obj)) {
        center = new THREE.Vector3(obj.position.x, obj.position.y, obj.position.z);
        radius = Math.max(obj.size.x, obj.size.y, obj.size.z);
      } else if (obj) {
        center = groupCenter(objects, req.id);
        radius = 8;
      }
      if (center) {
        const dist = THREE.MathUtils.clamp(Math.max(radius * 2.5, 6), 4, 120);
        // Approach along the line you are already on, so focusing never
        // swings you around to the far side of the object.
        const dir = camera.position.clone().sub(center);
        if (dir.lengthSq() < 0.001) dir.set(1, 0.6, 1);
        dir.normalize();
        const toPos = center.clone().addScaledVector(dir, dist);
        // Face the object (standard up - roll-free, like the gizmo).
        _m4.lookAt(toPos, center, _worldUp);
        st.focusAnim = {
          t: 0,
          fromPos: camera.position.clone(),
          toPos,
          fromQuat: camera.quaternion.clone(),
          toQuat: new THREE.Quaternion().setFromRotationMatrix(_m4),
        };
      }
    }

    if (!rig.enabled) {
      // Frozen (gizmo drag / play): keep the head with the camera, that's it.
      if (headRef.current) {
        headRef.current.position.copy(camera.position);
        headRef.current.quaternion.copy(camera.quaternion);
      }
      return;
    }

    if (st.focusAnim) {
      const anim = st.focusAnim;
      anim.t = Math.min(1, anim.t + delta / FOCUS_FLY_SECONDS);
      const ease = 1 - Math.pow(1 - anim.t, 3);
      camera.position.lerpVectors(anim.fromPos, anim.toPos, ease);
      camera.quaternion.slerpQuaternions(anim.fromQuat, anim.toQuat, ease);
      // Stay synced so any input canceling the glide is seamless.
      st.pos.copy(camera.position);
      if (anim.t >= 1) {
        const f = _fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
        st.pitch = Math.asin(THREE.MathUtils.clamp(f.y, -1, 1));
        st.yaw = Math.atan2(-f.x, -f.z);
        st.focusAnim = null;
      }
    } else if (externalMove) {
      // An external animation owns the camera this frame - already
      // absorbed above; do not write anything back.
    } else {
      // ── Axis-gizmo look turn (pass 27): animate yaw/pitch ONLY. The
      //    camera writes happen in the free-fly branch right below, so
      //    the position is untouched by construction.
      if (st.turnAnim) {
        const anim = st.turnAnim;
        anim.t = Math.min(1, anim.t + delta / TURN_SECONDS);
        const ease = 1 - Math.pow(1 - anim.t, 3);
        st.yaw = anim.fromYaw + anim.yawDelta * ease;
        st.pitch = anim.fromPitch + (anim.toPitch - anim.fromPitch) * ease;
        if (anim.t >= 1) st.turnAnim = null;
      }

      // Free-fly: WASD / arrows + Space/Shift vertical, smoothed velocity.
      const fwd = dirFromYawPitch(st.yaw, st.pitch, _fwd);
      _right.crossVectors(fwd, _worldUp).normalize();
      _wish.set(0, 0, 0);
      const f = (st.keys.has('KeyW') ? 1 : 0) - (st.keys.has('KeyS') ? 1 : 0)
        + (st.keys.has('ArrowUp') ? 1 : 0) - (st.keys.has('ArrowDown') ? 1 : 0);
      const r = (st.keys.has('KeyD') ? 1 : 0) - (st.keys.has('KeyA') ? 1 : 0)
        + (st.keys.has('ArrowRight') ? 1 : 0) - (st.keys.has('ArrowLeft') ? 1 : 0);
      // pass 27.2: Page Up / O fly up, Page Down / P fly down (was Space/Shift).
      const u = ((st.keys.has('PageUp') ? 1 : 0) + (st.keys.has('KeyO') ? 1 : 0))
        - ((st.keys.has('PageDown') ? 1 : 0) + (st.keys.has('KeyP') ? 1 : 0));
      if (f !== 0 || r !== 0 || u !== 0) {
        _wish.addScaledVector(fwd, f).addScaledVector(_right, r).addScaledVector(_worldUp, u);
        if (_wish.lengthSq() > 1) _wish.normalize();
        _wish.multiplyScalar(MOVE_SPEED);
      }
      const k = 1 - Math.exp(-MOVE_SMOOTHING * delta);
      st.vel.lerp(_wish, k);
      st.pos.addScaledVector(st.vel, delta);
      camera.position.copy(st.pos);
      _euler.set(st.pitch, st.yaw, 0);
      camera.quaternion.setFromEuler(_euler);
    }

    st.wrotePos.copy(camera.position);
    st.wroteQuat.copy(camera.quaternion);
    // Session cache (survives Test Play remounts) + legacy `.target`.
    sessionCamera.pos.copy(camera.position);
    sessionCamera.yaw = st.yaw;
    sessionCamera.pitch = st.pitch;
    sessionCamera.has = true;
    dirFromYawPitch(st.yaw, st.pitch, _fwd);
    rig.target.copy(camera.position).addScaledVector(_fwd, 8);

    // The head rides the camera and faces the look direction (AvatarHead
    // faces +Z; the camera looks along -Z, hence the flip).
    if (headRef.current) {
      headRef.current.position.copy(camera.position);
      headRef.current.quaternion.copy(camera.quaternion);
    }
  });

  return (
    <group ref={headRef}>
      <group rotation-y={Math.PI}>
        <AvatarHead avatar={avatar || DEFAULT_AVATAR} />
      </group>
    </group>
  );
}
