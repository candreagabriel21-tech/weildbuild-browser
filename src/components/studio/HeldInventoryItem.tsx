'use client';

// ═══════════════════════════════════════════════════════════════════
// HeldInventoryItem + InventoryAimSync (in-Canvas, play mode)
// ═══════════════════════════════════════════════════════════════════
// Renders the SELECTED inventory item in the player's hand (the same
// fist math Tower Sword Fight uses), drives the arm swing through
// WB_INVENTORY_ARM_OVERRIDE, and ticks the inventory manager's timers.
// InventoryAimSync hands the live camera + canvas to the manager so the
// E-key grab can raycast through the cursor.

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { isPart, StudioObject } from '@/lib/studio-store';
import { createPartGeometry } from '@/lib/game-engine/parts';
import {
  playerInventory, WB_INVENTORY_BRIDGE, WB_INVENTORY_ARM_OVERRIDE, WB_INVENTORY_AIM,
  INV_ARM_HOLD,
} from '@/lib/player-inventory';
import {
  ARM_WIDTH, ARM_HEIGHT, ARM_GAP, TORSO_WIDTH, LEG_HEIGHT, TORSO_HEIGHT,
} from '@/components/shared/WeildBuildCharacter';

const SHOULDER_X = -(TORSO_WIDTH / 2 + ARM_WIDTH / 2 + ARM_GAP);
const SHOULDER_Y = LEG_HEIGHT + TORSO_HEIGHT;
const HAND_LEN = ARM_HEIGHT - 0.08;
/** items bigger than this get scaled down in the hand */
const MAX_HOLD_SIZE = 2.4;

/** Fist position for a right-arm angle theta (character-local). */
function fistLocal(theta: number): [number, number, number] {
  return [SHOULDER_X, SHOULDER_Y - HAND_LEN * Math.cos(theta), -HAND_LEN * Math.sin(theta)];
}

export function InventoryAimSync() {
  const { camera, gl } = useThree();
  useEffect(() => {
    WB_INVENTORY_AIM.camera = camera;
    WB_INVENTORY_AIM.dom = gl.domElement;
    return () => {
      if (WB_INVENTORY_AIM.camera === camera) WB_INVENTORY_AIM.camera = null;
      if (WB_INVENTORY_AIM.dom === gl.domElement) WB_INVENTORY_AIM.dom = null;
    };
  }, [camera, gl]);
  return null;
}

interface HeldMesh {
  key: string;
  geometry: THREE.BufferGeometry;
  position: [number, number, number];
  rotation: [number, number, number];
  color: string;
  opacity: number;
}

export function HeldInventoryItem() {
  const fistRef = useRef<THREE.Group>(null);
  const outerRef = useRef<THREE.Group>(null);
  const heldIdRef = useRef<string | null>(null);
  const viewRef = useRef<{ meshes: HeldMesh[]; center: THREE.Vector3; scale: number } | null>(null);
  const [, forceRender] = useState(0);

  // Rebuild the mesh view when the HELD ITEM changes (cheap id compare).
  useFrame((state, dt) => {
    // tick the manager (swing / cooldown timers) every frame
    playerInventory.tick(dt);

    const heldId = playerInventory.getHeldItemId();
    if (heldId !== heldIdRef.current) {
      heldIdRef.current = heldId;
      viewRef.current?.meshes.forEach((m) => m.geometry.dispose());
      viewRef.current = heldId ? buildHeldView(heldId) : null;
      forceRender((v) => v + 1); // re-render with the new meshes
    }

    const outer = outerRef.current;
    const fist = fistRef.current;
    if (!outer || !fist) return;

    if (!heldId || !viewRef.current || viewRef.current.meshes.length === 0) {
      outer.visible = false;
      return;
    }
    outer.visible = true;

    // follow the player bridge
    const b = WB_INVENTORY_BRIDGE;
    outer.position.set(b.x, b.y, b.z);
    outer.rotation.y = b.bodyYaw;

    // arm angle: hold or swing (the override drives the character's arm too)
    const theta = WB_INVENTORY_ARM_OVERRIDE.current ?? INV_ARM_HOLD;
    const [fx, fy, fz] = fistLocal(theta);
    fist.position.set(fx, fy, fz);
    // tool stays perpendicular to the forearm; aim with the camera pitch
    const camPitch = Math.asin(THREE.MathUtils.clamp(b.camY, -1, 1));
    fist.rotation.x = theta + Math.PI / 2 - camPitch;
  });

  const view = viewRef.current;
  // The view is rebuilt imperatively; render whatever is current whenever
  // the component re-renders (an id change forces it via the ref dance).
  const meshes = view?.meshes ?? [];
  const center = view?.center ?? new THREE.Vector3();
  const scale = view?.scale ?? 1;

  // Dispose geometries on unmount.
  useEffect(() => {
    return () => {
      viewRef.current?.meshes.forEach((m) => m.geometry.dispose());
      viewRef.current = null;
    };
  }, []);

  if (meshes.length === 0) return <group ref={outerRef} visible={false} />;

  return (
    <group ref={outerRef}>
      <group ref={fistRef}>
        <group position={[-center.x * scale, -center.y * scale, -center.z * scale]} scale={[scale, scale, scale]}>
          {meshes.map((m) => (
            <mesh
              key={m.key}
              geometry={m.geometry}
              position={m.position}
              rotation={m.rotation}
              castShadow
            >
              <meshStandardMaterial
                color={m.color}
                roughness={0.55}
                metalness={0.15}
                transparent={m.opacity < 1}
                opacity={m.opacity}
              />
            </mesh>
          ))}
        </group>
      </group>
    </group>
  );
}

/** Build the held item's meshes + centering info from its template. */
function buildHeldView(itemId: string): { meshes: HeldMesh[]; center: THREE.Vector3; scale: number } | null {
  const objects: StudioObject[] | null = playerInventory.getItemObjects(itemId);
  if (!objects) return null;
  const meshes: HeldMesh[] = [];
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (const o of objects) {
    if (!isPart(o)) continue;
    const { geometry } = createPartGeometry(o.type, o.size);
    meshes.push({
      key: o.id,
      geometry,
      position: [o.position.x, o.position.y, o.position.z],
      rotation: [
        THREE.MathUtils.degToRad(o.rotation.x),
        THREE.MathUtils.degToRad(o.rotation.y),
        THREE.MathUtils.degToRad(o.rotation.z),
      ],
      color: o.color,
      opacity: o.transparency > 0 ? Math.max(0.2, 1 - o.transparency) : 1,
    });
    min.x = Math.min(min.x, o.position.x - o.size.x / 2);
    min.y = Math.min(min.y, o.position.y - o.size.y / 2);
    min.z = Math.min(min.z, o.position.z - o.size.z / 2);
    max.x = Math.max(max.x, o.position.x + o.size.x / 2);
    max.y = Math.max(max.y, o.position.y + o.size.y / 2);
    max.z = Math.max(max.z, o.position.z + o.size.z / 2);
  }
  if (meshes.length === 0) return null;
  const center = new THREE.Vector3().addVectors(min, max).multiplyScalar(0.5);
  const size = new THREE.Vector3().subVectors(max, min);
  const scale = Math.min(1, MAX_HOLD_SIZE / Math.max(size.x, size.y, size.z, 0.001));
  return { meshes, center, scale };
}
