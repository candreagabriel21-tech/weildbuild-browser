'use client';

// ═══════════════════════════════════════════════════════════════════
// EditorCameraRig (pass 26) — the editor camera is the player's head
// ═══════════════════════════════════════════════════════════════════
// Replaces the old OrbitControls. The user's spec:
//
//   "The camera is the player's head with their face and skin color. It
//    rotates to face the direction they are looking (this will be great
//    for multiplayer)."
//   • WASD or Arrow Keys — move (relative to where you look)
//   • Left drag — look around
//   • Right drag — move diagonally (left/right/up/down, screen-space pan)
//   • Zoom (wheel) — move forward/backwards
//   • Focus (F on a selection) — orbit that object: the camera is fixed
//     to it and you look around it (right-drag orbits, wheel zooms)
//     until you de-select the object, press WASD or any arrow key, or
//     left drag. Any of those breaks the fix and returns to free fly.
//
// The head (AvatarHead: skin color + face decal) sits AT the camera and
// rotates with the look direction. It is invisible from your own
// viewpoint (single-sided materials backface-cull from inside) but is
// right there in the scene — multiplayer will render other players'
// heads exactly where their cameras are, facing where they look.
//
// Compatibility: drei's TransformControls, the face-resize handles,
// PhysicsSimulation and the axis gizmo all talk to "the controls"
// (state.controls / the orbitControlsRef). This rig registers itself as
// the default controls with the OrbitControls-shaped surface they use:
// `.enabled` (drag/play freezes the rig), `.target` (a Vector3) and
// `.update()`. External camera animations (the axis gizmo's tween) are
// ABSORBED: any frame where someone else moved the camera, the rig
// adopts the new position + orientation instead of snapping it back.

import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useStudioStore, isPart, collectLeafPartIds } from '@/lib/studio-store';
import type { StudioObject } from '@/lib/studio-store';
import { AvatarHead, DEFAULT_AVATAR } from '@/components/shared/WeildBuildCharacter';
import { pointerPressTargetsGizmo, editorGizmoInteractionActive } from '@/lib/game-engine/mesh-registry';

const LOOK_SENSITIVITY = 0.0045; // radians per pixel of drag
const PAN_STUDS_PER_PIXEL = 0.04; // right-drag pan speed
const MOVE_SPEED = 20; // studs per second (WASD / arrows)
const MOVE_SMOOTHING = 12; // velocity approach rate (1/s)
const DOLLY_STUDS_PER_WHEEL_UNIT = 0.03; // wheel dolly (forward/backwards)
const FOCUS_MIN_DIST = 1;
const FOCUS_MAX_DIST = 300;
const FOCUS_FLY_SECONDS = 0.35;

function clampPitch(p: number): number {
  return Math.min(1.55, Math.max(-1.55, p));
}

/** Forward view direction for yaw/pitch (YXZ euler, forward = -Z). */
function dirFromYawPitch(yaw: number, pitch: number, out: THREE.Vector3): THREE.Vector3 {
  const cp = Math.cos(pitch);
  return out.set(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);
}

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

interface RigState {
  pos: THREE.Vector3;
  yaw: number;
  pitch: number;
  vel: THREE.Vector3;
  keys: Set<string>;
  drag: null | { button: 0 | 2; lastX: number; lastY: number };
  focus: null | {
    id: string;
    center: THREE.Vector3;
    dist: number;
    anim: null | { t: number; fromPos: THREE.Vector3; toPos: THREE.Vector3 };
  };
  lastFocusNonce: number;
  wrotePos: THREE.Vector3;
  initialized: boolean;
}

function makeRigState(): RigState {
  return {
    pos: new THREE.Vector3(20, 15, 20),
    yaw: 0,
    pitch: 0,
    vel: new THREE.Vector3(),
    keys: new Set<string>(),
    drag: null,
    focus: null,
    lastFocusNonce: 0,
    wrotePos: new THREE.Vector3(20, 15, 20),
    initialized: false,
  };
}

export function EditorCameraRig({ controlsRef }: { controlsRef: React.MutableRefObject<any> }) {
  const { camera, gl, set } = useThree();
  const avatar = useStudioStore((s) => s.avatar);
  const headRef = useRef<THREE.Group>(null);

  // Ref state, initialized lazily INSIDE the callbacks (never read
  // during render — the react-hooks/refs rule).
  const stRef = useRef<RigState | null>(null);

  // ── The controls object (OrbitControls-shaped surface) ──
  const rig = useMemo(() => ({
    enabled: true,
    target: new THREE.Vector3(),
    update: (_delta?: number) => {
      /* nothing to update — the rig drives the camera in useFrame */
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

  // ── Keyboard: WASD / arrows move; movement keys + Escape leave focus ──
  useEffect(() => {
    if (!stRef.current) stRef.current = makeRigState();
    const st = stRef.current;
    const isTyping = () => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    };
    const isMoveKey = (code: string) =>
      code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD' || code.startsWith('Arrow');
    const onDown = (e: KeyboardEvent) => {
      if (isTyping() || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!isMoveKey(e.code)) {
        if (e.code === 'Escape' && st.focus) {
          st.focus = null;
          st.pos.copy(camera.position);
        }
        return;
      }
      // Any movement key breaks the focus fix (user spec).
      if (st.focus) {
        st.focus = null;
        st.pos.copy(camera.position);
      }
      st.keys.add(e.code);
      e.preventDefault(); // arrows must not scroll the page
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

  // ── Pointer: left drag looks, right drag pans (or orbits in focus) ──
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

    const onDown = (e: PointerEvent) => {
      if (!rig.enabled) return;
      if (e.button !== 0 && e.button !== 2) return;
      if (useStudioStore.getState().playState.isPlaying) return;
      // Never steal presses that belong to a move/rotate gizmo or a
      // face-resize handle.
      if (editorGizmoInteractionActive() || pressTargetsOverlay(e)) return;
      if (e.button === 0 && st.focus) {
        // Left drag breaks the focus fix (user spec).
        st.focus = null;
        st.pos.copy(camera.position);
        return;
      }
      st.drag = { button: e.button as 0 | 2, lastX: e.clientX, lastY: e.clientY };
      if (e.button === 2) e.preventDefault();
    };

    const onMove = (e: PointerEvent) => {
      if (!st.drag || !rig.enabled) return;
      const dx = e.clientX - st.drag.lastX;
      const dy = e.clientY - st.drag.lastY;
      st.drag.lastX = e.clientX;
      st.drag.lastY = e.clientY;

      if (st.drag.button === 0) {
        // Look around (free-fly look).
        st.yaw -= dx * LOOK_SENSITIVITY;
        st.pitch = clampPitch(st.pitch - dy * LOOK_SENSITIVITY);
      } else if (st.focus) {
        // Focus mode: right drag orbits the focused object.
        if (st.focus.anim) st.focus.anim = null;
        st.yaw -= dx * LOOK_SENSITIVITY;
        st.pitch = clampPitch(st.pitch - dy * LOOK_SENSITIVITY);
      } else {
        // Free-fly pan: screen-space left/right + up/down.
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
        st.pos.addScaledVector(right, -dx * PAN_STUDS_PER_PIXEL);
        st.pos.addScaledVector(up, dy * PAN_STUDS_PER_PIXEL);
      }
    };

    const onUp = () => { st.drag = null; };

    const onWheel = (e: WheelEvent) => {
      if (!rig.enabled) return;
      e.preventDefault();
      if (st.focus) {
        // Zoom toward/away from the focused object.
        if (st.focus.anim) st.focus.anim = null;
        const factor = Math.exp(THREE.MathUtils.clamp(e.deltaY, -400, 400) * -0.0016);
        st.focus.dist = THREE.MathUtils.clamp(st.focus.dist * factor, FOCUS_MIN_DIST, FOCUS_MAX_DIST);
        return;
      }
      // Dolly: move forward/backwards along the look direction.
      const amount = THREE.MathUtils.clamp(e.deltaY, -400, 400) * -DOLLY_STUDS_PER_WHEEL_UNIT;
      const fwd = dirFromYawPitch(st.yaw, st.pitch, new THREE.Vector3());
      st.pos.addScaledVector(fwd, amount);
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onContextMenu);
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContextMenu);
    };
  }, [gl, camera, rig]);

  // ── Frame update ──
  const _fwd = useMemo(() => new THREE.Vector3(), []);
  const _right = useMemo(() => new THREE.Vector3(), []);
  const _up = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const _wish = useMemo(() => new THREE.Vector3(), []);
  const _euler = useMemo(() => new THREE.Euler(0, 0, 0, 'YXZ'), []);

  useFrame((_, delta) => {
    if (!stRef.current) stRef.current = makeRigState();
    const st = stRef.current;
    if (!st.initialized) {
      // Point the camera at the world origin on the first frame.
      st.initialized = true;
      const look = new THREE.Vector3(0, 3, 0).sub(st.pos).normalize();
      st.pitch = Math.asin(THREE.MathUtils.clamp(look.y, -1, 1));
      st.yaw = Math.atan2(-look.x, -look.z);
    }

    // Absorb external camera moves (the axis gizmo tweens the camera
    // directly). If someone else moved it since our last write, adopt the
    // new position + orientation instead of snapping it back.
    if (!st.focus && !camera.position.equals(st.wrotePos)) {
      st.pos.copy(camera.position);
      const f = dirFromYawPitch(0, 0, _fwd).set(0, 0, -1).applyQuaternion(camera.quaternion);
      st.pitch = Math.asin(THREE.MathUtils.clamp(f.y, -1, 1));
      st.yaw = Math.atan2(-f.x, -f.z);
    }

    // Focus requests (F on a selection — the store's cameraFocusRequest).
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
        const dist = Math.max(radius * 2.5, 6);
        const fwd = dirFromYawPitch(st.yaw, st.pitch, _fwd);
        st.focus = {
          id: req.id,
          center,
          dist,
          anim: {
            t: 0,
            fromPos: camera.position.clone(),
            toPos: center.clone().addScaledVector(fwd, dist),
          },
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

    if (st.focus) {
      // Leaving focus when the focused object is de-selected (user spec).
      if (!useStudioStore.getState().selectedIds.includes(st.focus.id)) {
        st.focus = null;
        st.pos.copy(camera.position);
      }
    }

    if (st.focus) {
      const f = st.focus;
      if (f.anim) {
        // Ease to the orbit position, keeping the current view direction.
        f.anim.t = Math.min(1, f.anim.t + delta / FOCUS_FLY_SECONDS);
        const ease = 1 - Math.pow(1 - f.anim.t, 3);
        camera.position.lerpVectors(f.anim.fromPos, f.anim.toPos, ease);
        if (f.anim.t >= 1) f.anim = null;
      } else {
        const fwd = dirFromYawPitch(st.yaw, st.pitch, _fwd);
        camera.position.copy(f.center).addScaledVector(fwd, f.dist);
      }
      camera.lookAt(f.center);
      // Keep the free-fly state synced so leaving focus is seamless.
      st.pos.copy(camera.position);
    } else {
      // WASD / arrows with smoothed velocity.
      const fwd = dirFromYawPitch(st.yaw, st.pitch, _fwd);
      _right.crossVectors(fwd, _up).normalize();
      _wish.set(0, 0, 0);
      const f = (st.keys.has('KeyW') ? 1 : 0) - (st.keys.has('KeyS') ? 1 : 0)
        + (st.keys.has('ArrowUp') ? 1 : 0) - (st.keys.has('ArrowDown') ? 1 : 0);
      const r = (st.keys.has('KeyD') ? 1 : 0) - (st.keys.has('KeyA') ? 1 : 0)
        + (st.keys.has('ArrowRight') ? 1 : 0) - (st.keys.has('ArrowLeft') ? 1 : 0);
      if (f !== 0 || r !== 0) {
        _wish.addScaledVector(fwd, f).addScaledVector(_right, r);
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
    // Legacy `.target` consumers (focus framing used to read it).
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
