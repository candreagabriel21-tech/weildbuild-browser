'use client';

// ═══════════════════════════════════════════════════════════════════
// ItemHandPreview + InventoryItemEditor (pass 27.2)
// ═══════════════════════════════════════════════════════════════════
// Lives in the Explorer's Player ▸ Inventory section: select an item and
// you get a LIVE 3D preview of the character holding (and periodically
// swinging) it, plus grip editing - position / rotation / scale of the
// item in the character's hand. The grip values are the same ones the
// in-game HeldInventoryItem renderer applies.

import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame } from '@react-three/fiber';
import { useStudioStore, InventoryItemData, Vector3 } from '@/lib/studio-store';
import { INV_ARM_HOLD } from '@/lib/player-inventory';
import { WeildBuildCharacter } from '@/components/shared/WeildBuildCharacter';
import { buildHeldMeshes, fistLocal } from './HeldInventoryItem';

const degToRad = THREE.MathUtils.degToRad;

/** The preview rig: the character + the item group welded to the fist,
 * following the same arm angle math as the real held-item renderer. A
 * gentle periodic chop plays so the "using it" grip is visible too. */
function ItemPreviewRig({ objects, grip, gripScale, avatar }: {
  objects: InventoryItemData['objects'];
  grip: { position: Vector3; rotation: Vector3 };
  gripScale: number;
  avatar: ReturnType<typeof useStudioStore.getState>['avatar'];
}) {
  const armTheta = useRef(INV_ARM_HOLD);
  const fistRef = useRef<THREE.Group>(null);
  const built = useMemo(() => buildHeldMeshes(objects), [objects]);

  useEffect(() => {
    return () => { built?.meshes.forEach((m) => m.geometry.dispose()); };
  }, [built]);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    armTheta.current = INV_ARM_HOLD + 0.38 * Math.sin(t * 1.8);
    const fist = fistRef.current;
    if (fist) {
      const [fx, fy, fz] = fistLocal(armTheta.current);
      fist.position.set(fx, fy, fz);
      fist.rotation.x = armTheta.current + Math.PI / 2;
    }
  });

  const scale = (built?.scale ?? 1) * gripScale;
  const center = built?.center ?? new THREE.Vector3();

  return (
    <group>
      <WeildBuildCharacter avatar={avatar} rightArmRotationRef={armTheta} />
      <group ref={fistRef}>
        <group
          position={[grip.position.x, grip.position.y, grip.position.z]}
          rotation={[degToRad(grip.rotation.x), degToRad(grip.rotation.y), degToRad(grip.rotation.z)]}
        >
          {built && (
            <group
              position={[-center.x * scale, -center.y * scale, -center.z * scale]}
              scale={[scale, scale, scale]}
            >
              {built.meshes.map((m) => (
                <mesh key={m.key} geometry={m.geometry} position={m.position} rotation={m.rotation}>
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
          )}
        </group>
      </group>
    </group>
  );
}

/** The live hand preview canvas for one inventory item. */
export function ItemHandPreview({ item }: { item: InventoryItemData }) {
  const avatar = useStudioStore((s) => s.avatar);
  const grip = {
    position: item.gripPosition ?? { x: 0, y: 0, z: 0 },
    rotation: item.gripRotation ?? { x: 0, y: 0, z: 0 },
  };
  return (
    <Canvas
      dpr={[1, 1.5]}
      camera={{ position: [2.4, 2.7, 3.4], fov: 42 }}
      onCreated={({ camera }) => camera.lookAt(-0.5, 1.7, 0)}
      style={{ height: 170, borderRadius: 8, background: 'rgba(0,0,0,0.28)' }}
    >
      <ambientLight intensity={0.85} />
      <directionalLight position={[3, 6, 4]} intensity={0.9} />
      <ItemPreviewRig objects={item.objects} grip={grip} gripScale={item.gripScale ?? 1} avatar={avatar} />
    </Canvas>
  );
}

function GripNumber({ label, value, onCommit }: {
  label: string;
  value: number;
  onCommit: (n: number) => void;
}) {
  return (
    <label className="flex items-center gap-1">
      <span className="text-[9px] text-white/35 w-3 shrink-0">{label}</span>
      <input
        type="number"
        step={0.1}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => {
          const n = parseFloat(e.target.value);
          if (Number.isFinite(n)) onCommit(n);
        }}
        className="w-full min-w-0 bg-black/40 border border-white/10 rounded px-1 py-0.5 text-[10px] text-white/80 focus:border-[#4a86e8] outline-none"
      />
    </label>
  );
}

/** The per-item editor shown under a selected Inventory row: rename +
 * hand-grip editing with the live preview above the fields. */
export function InventoryItemEditor({ itemId }: { itemId: string }) {
  const item = useStudioStore((s) => s.inventory.find((i) => i.id === itemId) ?? null);
  if (!item) return null;
  const gripPosition = item.gripPosition ?? { x: 0, y: 0, z: 0 };
  const gripRotation = item.gripRotation ?? { x: 0, y: 0, z: 0 };
  const gripScale = item.gripScale ?? 1;
  const upd = useStudioStore.getState().updateInventoryItem;

  return (
    <div className="px-3 pb-2 pt-1 mx-2 mb-1 rounded bg-white/5 border border-white/10">
      <div className="flex items-center gap-1.5 mt-1 mb-1.5">
        <span className="text-[9px] uppercase tracking-wide text-amber-400/70 font-semibold shrink-0">Item</span>
        <input
          defaultValue={item.name}
          onBlur={(e) => {
            const n = e.target.value.trim();
            if (n && n !== item.name) useStudioStore.getState().renameInventoryItem(item.id, n);
          }}
          className="flex-1 min-w-0 bg-black/40 border border-white/10 rounded px-1.5 py-0.5 text-[10px] text-white/85 focus:border-[#4a86e8] outline-none"
        />
        <button
          onClick={() => upd(item.id, {
            gripPosition: { x: 0, y: 0, z: 0 },
            gripRotation: { x: 0, y: 0, z: 0 },
            gripScale: 1,
          })}
          title="Reset grip to the default hold"
          className="text-[9px] px-1.5 py-0.5 rounded bg-white/5 text-white/60 hover:bg-white/10 border border-white/10 shrink-0"
        >reset grip</button>
      </div>
      <ItemHandPreview item={item} />
      <p className="text-[9px] text-white/30 mt-1 mb-1.5">
        Live preview - the character holds and swings the item. Offsets are in character units from the fist.
      </p>
      <div className="grid grid-cols-3 gap-1.5">
        <GripNumber label="X" value={gripPosition.x} onCommit={(n) => upd(item.id, { gripPosition: { ...gripPosition, x: n } })} />
        <GripNumber label="Y" value={gripPosition.y} onCommit={(n) => upd(item.id, { gripPosition: { ...gripPosition, y: n } })} />
        <GripNumber label="Z" value={gripPosition.z} onCommit={(n) => upd(item.id, { gripPosition: { ...gripPosition, z: n } })} />
      </div>
      <div className="grid grid-cols-3 gap-1.5 mt-1">
        <GripNumber label="RX" value={gripRotation.x} onCommit={(n) => upd(item.id, { gripRotation: { ...gripRotation, x: n } })} />
        <GripNumber label="RY" value={gripRotation.y} onCommit={(n) => upd(item.id, { gripRotation: { ...gripRotation, y: n } })} />
        <GripNumber label="RZ" value={gripRotation.z} onCommit={(n) => upd(item.id, { gripRotation: { ...gripRotation, z: n } })} />
      </div>
      <div className="grid grid-cols-3 gap-1.5 mt-1">
        <GripNumber label="S" value={gripScale} onCommit={(n) => upd(item.id, { gripScale: Math.max(0.05, Math.min(20, n)) })} />
        <span className="col-span-2 text-[9px] text-white/25 self-center">scale multiplies the auto-fit size</span>
      </div>
    </div>
  );
}
