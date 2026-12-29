'use client';
// Draws wb visuals and screen UI inside a Studio / game <Canvas>.
import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { createRenderer } from '@/lib/welu2/renderer';
import { visualBus } from '@/lib/welu2/visual-bus';
import { weluRuntime } from '@/lib/welu/welu-runtime';

const ASSETS: Record<string, string> = {
  logo: '/logos/text_logo_simple.png',
  ...Object.fromEntries([1, 3, 8, 9, 11, 13, 20].map((n) => [`face_${n}`, `/items/faces/FACE-${n}.png`])),
};

export default function WeLuaLayer() {
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const root = gl.domElement.parentElement;
    if (!root) return;
    const group = new THREE.Group();
    group.name = 'welua-visuals';
    scene.add(group);
    const view = createRenderer(THREE, root, ASSETS, (id) => weluRuntime.handleVisualClick(id), group);
    const off = visualBus.subscribe((op) => view.apply(op));
    return () => { off(); view.dispose(); scene.remove(group); };
  }, [scene, gl]);
  return null;
}
