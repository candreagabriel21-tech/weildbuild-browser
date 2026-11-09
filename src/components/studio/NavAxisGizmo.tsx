'use client';

// ═══════════════════════════════════════════════════════════════════
// NavAxisGizmo (pass 27) — the bottom-right XYZ navigation gizmo.
// ═══════════════════════════════════════════════════════════════════
// Visual twin of drei's <GizmoViewport>, but the click behavior is ours:
// clicking a ball TURNS the camera to look along that world axis and
// nothing else. drei's built-in tween (GizmoHelper.tweenCamera) also
// re-seated the camera POSITION on a sphere around the controls target
// (radius = your distance to the world origin!) — the "clicking XYZ
// shifts the camera and glitches" report. We never call it; the rig's
// lookAlong() animates yaw/pitch only, keeping the position.
//
// Must be rendered INSIDE drei's <GizmoHelper> (it provides the HUD
// render pass and keeps this group synced to the camera orientation).
// The ball sprites sit at the gizmo-local ±axis unit vectors — after
// the helper's orientation sync those are exactly where the world axes
// appear on screen, so "the ball I clicked" = "the direction I want".

import { useMemo, useState } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';

const AXIS_COLORS = ['#ff2060', '#20df80', '#2080ff'] as const;

function GizmoBall({
  axis, color, label, onLook,
}: {
  axis: [number, number, number];
  color: string;
  label?: string;
  onLook: (x: number, y: number, z: number) => void;
}) {
  const gl = useThree((s) => s.gl);
  const [hovered, setHovered] = useState(false);

  // Label texture: a filled circle (with the axis letter on positive
  // heads), same recipe as drei's AxisHead so the look is unchanged.
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.beginPath();
    ctx.arc(32, 32, 16, 0, 2 * Math.PI);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    if (label) {
      ctx.font = '18px Inter var, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#000';
      ctx.fillText(label, 32, 41);
    }
    return new THREE.CanvasTexture(canvas);
  }, [color, label]);

  const scale = (label ? 1 : 0.75) * (hovered ? 1.2 : 1);

  return (
    <sprite
      position={axis}
      scale={scale}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); }}
      onPointerOut={(e) => { e.stopPropagation(); setHovered(false); }}
      onPointerDown={(e) => {
        e.stopPropagation();
        onLook(axis[0], axis[1], axis[2]);
      }}
    >
      <spriteMaterial
        map={texture}
        map-anisotropy={gl.capabilities.getMaxAnisotropy() || 1}
        alphaTest={0.3}
        opacity={label ? 1 : 0.75}
        toneMapped={false}
      />
    </sprite>
  );
}

/** One colored axis bar (same geometry as GizmoViewport's Axis). */
function GizmoAxis({ color, rotation }: { color: string; rotation: [number, number, number] }) {
  return (
    <group rotation={rotation}>
      <mesh position={[0.4, 0, 0]}>
        <boxGeometry args={[0.8, 0.05, 0.05]} />
        <meshBasicMaterial color={color} toneMapped={false} />
      </mesh>
    </group>
  );
}

export function NavAxisGizmo({ controlsRef }: { controlsRef: React.MutableRefObject<any> }) {
  const look = (x: number, y: number, z: number) => {
    const rig = controlsRef.current;
    if (rig && typeof rig.lookAlong === 'function') rig.lookAlong(x, y, z);
  };

  return (
    <group scale={40}>
      <GizmoAxis color={AXIS_COLORS[0]} rotation={[0, 0, 0]} />
      <GizmoAxis color={AXIS_COLORS[1]} rotation={[0, 0, Math.PI / 2]} />
      <GizmoAxis color={AXIS_COLORS[2]} rotation={[0, -Math.PI / 2, 0]} />
      <GizmoBall axis={[1, 0, 0]} color={AXIS_COLORS[0]} label="X" onLook={look} />
      <GizmoBall axis={[0, 1, 0]} color={AXIS_COLORS[1]} label="Y" onLook={look} />
      <GizmoBall axis={[0, 0, 1]} color={AXIS_COLORS[2]} label="Z" onLook={look} />
      <GizmoBall axis={[-1, 0, 0]} color={AXIS_COLORS[0]} onLook={look} />
      <GizmoBall axis={[0, -1, 0]} color={AXIS_COLORS[1]} onLook={look} />
      <GizmoBall axis={[0, 0, -1]} color={AXIS_COLORS[2]} onLook={look} />
    </group>
  );
}
