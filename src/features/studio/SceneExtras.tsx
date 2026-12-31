"use client";
// WeildBuild client, studio + game: the world's scenery.
// Sky, lighting, grid, terrain (vertex-coloured from the layers and paint), water, trees, spawn markers and
// part effects. Purely visual; the matching colliders live in engine/physics.

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { Grid } from "@react-three/drei";
import { getCellColor, type TerrainHeightmap, type TerrainLayer } from "@/engine/terrain/generator";
import { generateTreeBlocks, type TreeInstance } from "@/engine/terrain/trees";
import type { StudioPart, WorldSettings } from "@/engine/world/types";

export function SkyAndLights({ settings, editor, grid = true }: { settings: WorldSettings; editor: boolean; grid?: boolean }) {
  const top = useMemo(() => new THREE.Color(settings.skyColorTop), [settings.skyColorTop]);
  const bottom = useMemo(() => new THREE.Color(settings.skyColorBottom), [settings.skyColorBottom]);
  return (
    <>
      <color attach="background" args={[bottom]} />
      <fog attach="fog" args={[bottom, 400, 1800]} />
      {/* A large inward-facing sphere gives the vertical sky gradient. */}
      <mesh scale={[-4000, 4000, 4000]} renderOrder={-10}>
        <sphereGeometry args={[1, 16, 8]} />
        <shaderMaterial
          side={THREE.BackSide}
          depthWrite={false}
          uniforms={{ top: { value: top }, bottom: { value: bottom } }}
          vertexShader="varying vec3 vPos; void main(){ vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }"
          fragmentShader="uniform vec3 top; uniform vec3 bottom; varying vec3 vPos; void main(){ float h = clamp(vPos.y * 1.5 + 0.2, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, h), 1.0); }"
        />
      </mesh>
      <ambientLight intensity={settings.ambientLightIntensity} />
      <hemisphereLight args={[settings.skyColorTop, "#555555", 0.35]} />
      {settings.sunEnabled && (
        <directionalLight
          position={[120, 220, 80]}
          intensity={1.6}
          color={settings.sunColor}
          castShadow={!editor}
          shadow-mapSize={[2048, 2048]}
          shadow-camera-left={-160}
          shadow-camera-right={160}
          shadow-camera-top={160}
          shadow-camera-bottom={-160}
          shadow-camera-far={600}
        />
      )}
      {editor && grid && <Grid args={[10, 10]} infiniteGrid cellSize={10} sectionSize={100} fadeDistance={1500} cellColor="#9aa7b8" sectionColor="#5f6b7a" position={[0, 0.01, 0]} />}
    </>
  );
}

/** Terrain surface as one vertex-coloured mesh. Cell centres follow the generator's grid. */
export function TerrainMesh({ heightmap, layers, surfaceColor }: { heightmap: TerrainHeightmap; layers: TerrainLayer[]; surfaceColor: string }) {
  const geometry = useMemo(() => {
    const { width, length, cellSize, heights } = heightmap;
    const halfW = (width * cellSize) / 2;
    const halfL = (length * cellSize) / 2;
    const positions = new Float32Array(width * length * 3);
    const colors = new Float32Array(width * length * 3);
    const c = new THREE.Color();
    for (let x = 0; x < width; x++) {
      for (let z = 0; z < length; z++) {
        const i = x * length + z;
        positions[i * 3] = (x + 0.5) * cellSize - halfW;
        positions[i * 3 + 1] = heights[i];
        positions[i * 3 + 2] = (z + 0.5) * cellSize - halfL;
        c.set(getCellColor(heightmap, i, 0, layers, surfaceColor));
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
    }
    const indices: number[] = [];
    for (let x = 0; x < width - 1; x++) {
      for (let z = 0; z < length - 1; z++) {
        const a = x * length + z;
        const b = (x + 1) * length + z;
        const cc = x * length + z + 1;
        const d = (x + 1) * length + z + 1;
        indices.push(a, cc, d, a, d, b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  }, [heightmap, layers, surfaceColor]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} receiveShadow>
      <meshStandardMaterial vertexColors roughness={0.95} />
    </mesh>
  );
}

export function WaterMeshes({ bodies }: { bodies: Array<{ id: string; position: { x: number; y: number; z: number }; size: { x: number; y: number; z: number }; color: string; transparency: number; enabled: boolean }> }) {
  return (
    <>
      {bodies.filter((b) => b.enabled).map((b) => (
        <mesh key={b.id} position={[b.position.x, b.position.y, b.position.z]}>
          <boxGeometry args={[b.size.x, b.size.y, b.size.z]} />
          <meshStandardMaterial color={b.color} transparent opacity={1 - b.transparency} roughness={0.1} metalness={0.1} depthWrite={false} />
        </mesh>
      ))}
    </>
  );
}

/** Trees are block builds (the terrain module's generator), so they look the same in the studio and the game. */
export function TreeMeshes({ trees }: { trees: TreeInstance[] }) {
  const blocks = useMemo(() => trees.flatMap((t) => generateTreeBlocks(t).map((b, i) => ({ ...b, key: `${t.id}:${i}` }))), [trees]);
  return (
    <>
      {blocks.map((b) => (
        <mesh key={b.key} position={[b.position.x, b.position.y, b.position.z]} castShadow>
          <boxGeometry args={[b.size.x, b.size.y, b.size.z]} />
          <meshStandardMaterial color={b.color} roughness={0.9} />
        </mesh>
      ))}
    </>
  );
}

/** Glowing marker on a spawn part. */
export function SpawnMarker({ position, size }: { position: { x: number; y: number; z: number }; size: { x: number; y: number; z: number } }) {
  const ring = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (ring.current) ring.current.rotation.z = clock.elapsedTime * 0.8;
  });
  return (
    <group position={[position.x, position.y + size.y / 2 + 0.05, position.z]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} ref={ring}>
        <ringGeometry args={[Math.max(size.x, size.z) * 0.45, Math.max(size.x, size.z) * 0.55, 32]} />
        <meshBasicMaterial color="#35ff6a" transparent opacity={0.9} side={THREE.DoubleSide} />
      </mesh>
      <pointLight position={[0, 1.5, 0]} color="#35ff6a" intensity={0.6} distance={8} />
    </group>
  );
}

/** Fire, smoke and light effects attached to a part. */
export function PartEffects({ part }: { part: StudioPart }) {
  const effects = part.effects?.filter((e) => e.enabled) ?? [];
  if (effects.length === 0) return null;
  return (
    <>
      {effects.map((e) => {
        const size = Math.max(e.size, 0.2) * Math.min(part.size.x, part.size.y, part.size.z);
        if (e.type === "Light") return <pointLight key={e.id} position={[part.position.x, part.position.y, part.position.z]} color={e.color} intensity={e.brightness ?? 1} distance={e.range ?? 12} />;
        return <EffectSprite key={e.id} position={part.position} color={e.color} size={size} rising={e.type === "Fire"} opacity={e.opacity ?? 0.8} />;
      })}
    </>
  );
}

function EffectSprite({ position, color, size, rising, opacity }: { position: { x: number; y: number; z: number }; color: string; size: number; rising: boolean; opacity: number }) {
  const ref = useRef<THREE.Mesh>(null);
  const offset = useMemo(() => Math.random() * 10, []);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const t = (clock.elapsedTime + offset) % 1;
    const s = size * (rising ? 0.6 + t * 0.8 : 1 + t * 1.5);
    ref.current.scale.setScalar(s);
    ref.current.position.set(position.x, position.y + (rising ? t * size * 3 : t * size * 5), position.z);
    const mat = ref.current.material as THREE.MeshBasicMaterial;
    mat.opacity = opacity * (1 - t);
  });
  return (
    <mesh ref={ref}>
      <planeGeometry args={[1, 1]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} side={THREE.DoubleSide} />
    </mesh>
  );
}
