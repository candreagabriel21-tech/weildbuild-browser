'use client';

// EditorCameraRig - the editor's camera, built on THE camera system
// (lib/game-engine/camera-rig.ts in 'free' mode + the shared pointer binding
// in lib/game-engine/camera-input.ts). The camera IS the builder's head
// (an AvatarHead riding the camera, invisible from inside it).
//
//   • WASD / arrow keys - move relative to where you look (with a selection
//     the vertical arrows reorder the explorer instead)
//   • Page Up / Page Down / O / P - fly straight up / down
//   • Left drag - look. Dragging DOWN looks UP: the owner's requested
//     editor convention (the rig's dragY = +1; the play camera uses -1).
//   • Right drag - pan in screen space
//   • Wheel - move forward / backward along the view
//   • Pinch (touch) - dolly along the view (spread = pull back)
//   • Focus (F on a selection) - one glide that ends close to the object and
//     facing it, then normal free-fly resumes
//   • Axis gizmo - a click TURNS the camera to look along that axis and does
//     nothing else: the position never moves
//
// The camera state survives remounts (Test Play unmounts the editor canvas)
// in a module-level cache, so re-entering the editor keeps the view.
//
// Compatibility: TransformControls, the face-resize handles, PhysicsSimulation
// and the axis gizmo all talk to "the controls" (state.controls /
// orbitControlsRef). The rig registers itself there with the OrbitControls-shaped
// surface they use: `.enabled`, `.target`, `.update()`.

import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useStudioStore, isPart, collectLeafPartIds } from '@/lib/studio-store';
import type { StudioObject } from '@/lib/studio-store';
import { AvatarHead, DEFAULT_AVATAR } from '@/components/shared/WeildBuildCharacter';
import { pointerPressTargetsGizmo, editorGizmoInteractionActive } from '@/lib/game-engine/mesh-registry';
import { CameraRig, dirFromYawPitch, yawPitchFromDir, type MoveInput } from '@/lib/game-engine/camera-rig';
import { bindCameraInput } from '@/lib/game-engine/camera-input';

const LOOK_SENSITIVITY = 0.0045; // radians per pixel of drag
const MOVE_SPEED = 20; // studs per second (WASD)
const MOVE_SMOOTHING = 12; // velocity approach rate (1/s)
const DOLLY_STUDS_PER_WHEEL_UNIT = 0.03;
const PINCH_DOLLY_STUDS = 60;
const FOCUS_FLY_SECONDS = 0.35;
/** The axis gizmo lives in this corner: presses inside it belong to the gizmo. */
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

// Session camera cache: survives Test Play unmount/remount within the tab.
const sessionCamera = {
  pos: new THREE.Vector3(20, 15, 20),
  yaw: 0,
  pitch: 0,
  has: false,
};

export function EditorCameraRig({ controlsRef }: { controlsRef: React.MutableRefObject<any> }) {
  const { camera, gl, set } = useThree();
  const avatar = useStudioStore((s) => s.avatar);
  const headRef = useRef<THREE.Group>(null);

  // The rig, created once per mount. It is only driven from event handlers
  // and the frame loop.
  const rig = useMemo(() => {
    const r = new CameraRig('free', {
      position: sessionCamera.pos,
      yaw: sessionCamera.yaw,
      pitch: sessionCamera.pitch,
    });
    r.dragY = 1; // the owner's editor convention: drag down = look up
    r.moveSpeed = MOVE_SPEED;
    r.moveSmoothing = MOVE_SMOOTHING;
    r.dollyStudsPerWheelUnit = DOLLY_STUDS_PER_WHEEL_UNIT;
    r.pinchDollyStuds = PINCH_DOLLY_STUDS;
    if (!sessionCamera.has) {
      // First mount this session: look at the world origin.
      const look = new THREE.Vector3(0, 3, 0).sub(r.position).normalize();
      const { yaw, pitch } = yawPitchFromDir(look.x, look.y, look.z, 0);
      r.yaw = yaw;
      r.pitch = pitch;
    }
    return r;
  }, []);
  const keysRef = useRef(new Set<string>());
  const lastFocusNonceRef = useRef(0);
  const wrotePosRef = useRef(new THREE.Vector3());
  const wroteQuatRef = useRef(new THREE.Quaternion());
  const initializedRef = useRef(false);

  // The controls object (OrbitControls-shaped surface). `minPolarAngle`
  // exists on purpose: drei's GizmoHelper treats controls that have it as
  // orbit-style and resets camera.up after its tween.
  const controlsShim = useMemo(() => ({
    enabled: true,
    target: new THREE.Vector3(),
    minPolarAngle: 0,
    /** Axis-gizmo click: turn to look along a WORLD direction. The position
     *  is never touched. */
    lookAlong: (x: number, y: number, z: number) => rig.lookAlong(x, y, z),
    update: () => { /* the frame loop drives the camera */ },
  }), []);

  useEffect(() => {
    controlsRef.current = controlsShim;
    // Register as the default controls so TransformControls / resize handles /
    // gizmos can freeze the camera by flipping `.enabled`.
    set({ controls: controlsShim } as any);
    return () => {
      if (controlsRef.current === controlsShim) controlsRef.current = null;
    };
  }, [controlsShim, set, controlsRef]);

  // Keyboard: WASD / arrows move, Page Up / Down / O / P fly vertically.
  useEffect(() => {
    const keys = keysRef.current;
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
      // With a selection the vertical arrows belong to the explorer's
      // move-up/down-in-tree shortcut, not the camera.
      if (e.code.startsWith('Arrow') && useStudioStore.getState().selectedIds.length > 0) return;
      keys.add(e.code);
      rig.cancelAnimation(); // input ends the focus glide / gizmo turn
      e.preventDefault(); // arrows / PageUp / PageDown must not scroll the page
    };
    const onUp = (e: KeyboardEvent) => { keys.delete(e.code); };
    const onBlur = () => { keys.clear(); };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
      keys.clear();
    };
  }, []);

  // Pointer: the shared binding. Left drag looks, right drag pans, the wheel
  // and a pinch dolly. Presses that belong to a transform gizmo, a face-resize
  // handle or the corner axis gizmo never start a camera gesture.
  useEffect(() => {
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const pressTargetsOverlay = (e: PointerEvent): boolean => {
      const rect = gl.domElement.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      ndc.set(
        ((e.clientX - rect.x) / rect.width) * 2 - 1,
        -((e.clientY - rect.y) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      return pointerPressTargetsGizmo(raycaster.ray);
    };
    const pressInGizmoCorner = (e: PointerEvent): boolean => {
      const rect = gl.domElement.getBoundingClientRect();
      return (rect.right - e.clientX) < GIZMO_CORNER_PX
        && (rect.bottom - e.clientY) < GIZMO_CORNER_PX;
    };
    return bindCameraInput({
      canvas: gl.domElement,
      lookButton: 0,
      panButton: 2,
      radiansPerPixel: () => LOOK_SENSITIVITY,
      onLook: (dx, dy) => rig.look(dx, dy, LOOK_SENSITIVITY),
      onPan: (dx, dy) => rig.pan(dx, dy),
      onPinch: (ratio) => rig.pinch(ratio),
      onWheel: (deltaY) => rig.dolly(deltaY),
      enabled: () => controlsShim.enabled && !useStudioStore.getState().playState.isPlaying,
      canStart: (e) => !(editorGizmoInteractionActive() || pressTargetsOverlay(e) || pressInGizmoCorner(e)),
    });
  }, [gl, camera, controlsShim]);

  const _fwd = useMemo(() => new THREE.Vector3(), []);
  const _toPos = useMemo(() => new THREE.Vector3(), []);
  const _center = useMemo(() => new THREE.Vector3(), []);

  useFrame((_, delta) => {
    const r = rig;
    if (!initializedRef.current) {
      initializedRef.current = true;
      if (sessionCamera.has) {
        // Continue exactly where the editor canvas left off (Test Play remount).
        r.position.copy(camera.position);
        const f = _fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
        const { yaw, pitch } = yawPitchFromDir(f.x, f.y, f.z, r.yaw);
        r.setLook(yaw, pitch);
      }
      wrotePosRef.current.copy(camera.position);
      wroteQuatRef.current.copy(camera.quaternion);
    }

    // Adopt an external camera move. Nothing in the editor writes the camera
    // behind the rig's back any more (the gizmo turn and the focus glide are
    // rig animations), but if something ever does, take its transform and
    // stand down for this frame instead of fighting it.
    const externalMove = !r.animating
      && (!camera.position.equals(wrotePosRef.current) || !camera.quaternion.equals(wroteQuatRef.current));
    if (externalMove) {
      r.position.copy(camera.position);
      const f = dirFromYawPitch(0, 0, _fwd).set(0, 0, -1).applyQuaternion(camera.quaternion);
      const { yaw, pitch } = yawPitchFromDir(f.x, f.y, f.z, r.yaw);
      r.setLook(yaw, pitch);
      r.velocity.set(0, 0, 0);
    }

    // Focus (F on a selection): one glide toward the object, ending facing it.
    const req = useStudioStore.getState().cameraFocusRequest;
    if (req && req.nonce !== lastFocusNonceRef.current) {
      lastFocusNonceRef.current = req.nonce;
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
        _toPos.copy(center).addScaledVector(dir, dist);
        _center.copy(center);
        r.flyTo(_toPos, _center, FOCUS_FLY_SECONDS);
      }
    }

    if (!controlsShim.enabled) {
      // Frozen (gizmo drag): keep the head with the camera, nothing else.
      r.position.copy(camera.position);
      if (headRef.current) {
        headRef.current.position.copy(camera.position);
        headRef.current.quaternion.copy(camera.quaternion);
      }
      return;
    }

    if (externalMove) {
      // Already adopted above; do not write anything back this frame.
    } else {
      const keys = keysRef.current;
      const move: MoveInput = {
        forward: (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0)
          + (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0),
        strafe: (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0)
          + (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0),
        up: ((keys.has('PageUp') ? 1 : 0) + (keys.has('KeyO') ? 1 : 0))
          - ((keys.has('PageDown') ? 1 : 0) + (keys.has('KeyP') ? 1 : 0)),
      };
      r.update(delta, move);
      r.placeFree(camera as THREE.PerspectiveCamera);
    }

    wrotePosRef.current.copy(camera.position);
    wroteQuatRef.current.copy(camera.quaternion);
    // Session cache + the legacy `.target` the gizmos read.
    sessionCamera.pos.copy(camera.position);
    sessionCamera.yaw = r.yaw;
    sessionCamera.pitch = r.pitch;
    sessionCamera.has = true;
    dirFromYawPitch(r.yaw, r.pitch, _fwd);
    controlsShim.target.copy(camera.position).addScaledVector(_fwd, 8);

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
