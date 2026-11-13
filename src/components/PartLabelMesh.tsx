'use client';

// ═══════════════════════════════════════════════════════════════════
// PartLabelMesh — text labels on parts (UI parts: Button / Sign / Panel)
// ═══════════════════════════════════════════════════════════════════
// Renders the part's label as a canvas texture on TWO planes (front and
// back) along the part's thinnest axis, so a rotated part still reads.
// Self-contained: the text is rasterized with the browser's own font
// stack into a <canvas> — no font files, no network, works offline.
//
// Used by Viewport3D's PartMesh (studio + Test Play + GamePlayer) and
// GameWorld (the published-game renderer). Children of the part's mesh
// live in part-size space, so the planes are sized from `size` directly.

import { useMemo, useEffect } from 'react';
import * as THREE from 'three';

interface LabelDims { x: number; y: number; z: number }

/** Rasterize a label (auto-wrapped to at most 3 lines) into a texture. */
function makeLabelTexture(label: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // wrap into lines that fit the canvas width
  const font = 'bold 64px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.font = font;
  const words = label.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  const maxW = canvas.width - 48;
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (ctx.measureText(candidate).width > maxW && current) {
      lines.push(current);
      current = w;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  const shown = lines.slice(0, 3); // cap at 3 lines — a sign is not a book
  if (shown.length < lines.length) shown[shown.length - 1] += '…';

  const scale = shown.length === 1 ? 1 : shown.length === 2 ? 0.72 : 0.55;
  ctx.font = `bold ${Math.round(64 * scale)}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const lineH = (canvas.height / (shown.length + 0.6));
  shown.forEach((line, i) => {
    const y = canvas.height / 2 + (i - (shown.length - 1) / 2) * lineH;
    // dark outline + white fill: readable on any part colour
    ctx.strokeStyle = 'rgba(10, 12, 24, 0.9)';
    ctx.lineWidth = 10;
    ctx.strokeText(line, canvas.width / 2, y);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(line, canvas.width / 2, y);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function PartLabelMesh({ label, size }: { label: string; size: LabelDims | [number, number, number] }) {
  const dims: LabelDims = Array.isArray(size) ? { x: size[0], y: size[1], z: size[2] } : size;
  const tex = useMemo(() => makeLabelTexture(label), [label]);
  useEffect(() => () => { tex?.dispose(); }, [tex]);

  if (!tex || !label.trim()) return null;

  // the label normal is the part's thinnest axis
  const isX = dims.x <= dims.y && dims.x <= dims.z;
  const isY = !isX && dims.y <= dims.x && dims.y <= dims.z;
  const axis: 'x' | 'y' | 'z' = isX ? 'x' : isY ? 'y' : 'z';
  const thickness = Math.max(dims[axis], 0.05);
  // the two face dimensions (width, height of the text quad)
  const faceW = axis === 'y' ? dims.x : axis === 'x' ? dims.z : dims.x;
  const faceH = axis === 'y' ? dims.z : dims.y;
  const w = Math.max(faceW * 0.92, 0.1);
  const h = Math.max(faceH * 0.8, 0.1);
  const offset = thickness / 2 + Math.max(thickness * 0.04, 0.02);

  // plane rotation + position per axis, front (+) and back (−)
  const placements: Array<{ rot: [number, number, number]; pos: [number, number, number] }> =
    axis === 'z'
      ? [
          { rot: [0, 0, 0], pos: [0, 0, offset] },
          { rot: [0, Math.PI, 0], pos: [0, 0, -offset] },
        ]
      : axis === 'x'
        ? [
            { rot: [0, Math.PI / 2, 0], pos: [offset, 0, 0] },
            { rot: [0, -Math.PI / 2, 0], pos: [-offset, 0, 0] },
          ]
        : [
            { rot: [-Math.PI / 2, 0, 0], pos: [0, offset, 0] },
            { rot: [Math.PI / 2, 0, 0], pos: [0, -offset, 0] },
          ];

  return (
    <>
      {placements.map((p, i) => (
        <mesh key={i} position={p.pos} rotation={p.rot} renderOrder={2}>
          <planeGeometry args={[w, h]} />
          <meshBasicMaterial map={tex} transparent depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
    </>
  );
}
