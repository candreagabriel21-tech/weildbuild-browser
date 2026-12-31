'use client';

/**
 * MinecraftClouds - the owner's v1.2 cloud rework (see
 * lib/game-engine/clouds.ts for the full design notes).
 *
 * Rendering: one baked tile geometry (public/textures/clouds_mesh.bin,
 * greedy-meshed, seam-validated: zero double-drawn faces, zero holes) +
 * a three.js InstancedMesh drawing the 3x3 tile neighborhood around the
 * camera. The LAYER is world-fixed (clouds never follow the player
 * position); only WHICH tiles are drawn re-picks as the camera crosses
 * tile borders - invisible, because the pattern is periodic.
 *
 * Drift: the layer moves with the wind at cloudSpeed and wraps every full
 * TILE (Minecraft's trick). The wrap is invisible because tile N and N+1
 * are identical, so the clouds can drift forever without accumulating
 * error and without ever "drifting away and disappearing".
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useStudioStore } from '@/lib/studio-store';
import {
  CLOUD_TILE,
  CLOUD_LAYER_Y,
  CLOUD_OPACITY,
  CLOUD_GRID,
  CLOUD_MAX_OFFSET,
  CLOUD_MESH_URL,
  CLOUD_SCALE,
  parseCloudMesh,
  tilePhase,
} from '@/lib/game-engine/clouds';

function MinecraftClouds() {
  const worldSettings = useStudioStore((s) => s.worldSettings);
  const { camera } = useThree();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const [geometry, setGeometry] = useState<THREE.BufferGeometry | null>(null);

  // The layer's fixed origin: randomized once per session (owner: random
  // x/z offset, max 300 units). In a ref so re-renders never re-randomize
  // the field the player is looking at.
  const originRef = useRef<{ x: number; z: number } | null>(null);
  // Accumulated drift along the wind vector, in units (wrapped to [0, TILE)).
  const driftRef = useRef(0);
  // Wind unit vector, recomputed when windDirection changes.
  const windRef = useRef({ x: 0, z: 1 });

  // Load the baked mesh once (a single ~7.5 MB CDN fetch, only when the
  // component mounts - clouds disabled never fetch it: see the early
  // return at the bottom, which happens before this effect binds state...
  // the fetch starts regardless, so gate it here too).
  const enabled = worldSettings.cloudsEnabled;
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(CLOUD_MESH_URL);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = await res.arrayBuffer();
        if (!cancelled) setGeometry(parseCloudMesh(buf));
      } catch (e) {
        console.error('[MinecraftClouds] mesh load failed', e);
      }
    })();
    return () => { cancelled = true; };
  }, [enabled]);

  // Dispose the parsed geometry on unmount.
  useEffect(() => () => { geometry?.dispose(); }, [geometry]);

  // Initialize the random origin once.
  if (originRef.current === null) {
    originRef.current = {
      x: (Math.random() - 0.5) * 2 * CLOUD_MAX_OFFSET,
      z: (Math.random() - 0.5) * 2 * CLOUD_MAX_OFFSET,
    };
  }

  useEffect(() => {
    const rad = (worldSettings.windDirection * Math.PI) / 180;
    // 0° = +Z (North), 90° = +X (East) - same convention as the wind
    // weather particles use.
    windRef.current = { x: Math.sin(rad), z: Math.cos(rad) };
  }, [worldSettings.windDirection]);

  // Opacity: owner's 80% at day; dimmer at night (hard to see, like
  // Minecraft's moonlit clouds); a touch denser in cloudy/rain weather.
  const opacity = useMemo(() => {
    let o = CLOUD_OPACITY;
    const t = worldSettings.timeOfDay;
    const nf = t < 5 ? 1 : t < 7 ? 1 - (t - 5) / 2 : t < 19 ? 0 : t < 21 ? (t - 19) / 2 : 1;
    if (nf > 0) o = CLOUD_OPACITY - nf * 0.35;
    if (worldSettings.weatherType === 'rain') { // v1.2.1: cloudy weather removed
      o = Math.min(1, o + worldSettings.weatherIntensity * 0.15);
    }
    return o;
  }, [worldSettings.timeOfDay, worldSettings.weatherType, worldSettings.weatherIntensity]);

  const cloudColor = useMemo(() => new THREE.Color(worldSettings.cloudColor), [worldSettings.cloudColor]);

  // Reused per-frame scratch matrix + scale vector (no allocations in the
  // frame loop).
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const scaleVec = useMemo(() => new THREE.Vector3(CLOUD_SCALE, 1, CLOUD_SCALE), []);

  useFrame((_, delta) => {
    const mesh = meshRef.current;
    if (!mesh || !geometry) return;

    // 1) Drift along the wind at cloudSpeed; wrap every TILE (invisible:
    //    the pattern is periodic). The field can never drift away.
    const speed = 4 * worldSettings.cloudSpeed; // units/sec at 1x
    driftRef.current = (driftRef.current + speed * delta) % CLOUD_TILE;
    const origin = originRef.current!;
    const w = windRef.current;

    // 2) Layer phase in world space: origin + drift. The drift also wraps
    //    at the SCALED tile size so the 3x3 instanced tiles (each drawn at
    //    CLOUD_SCALE x) still line up seamlessly at their shared edges.
    const scaledTile = CLOUD_TILE * CLOUD_SCALE;
    const phaseX = tilePhase(origin.x + w.x * driftRef.current, scaledTile);
    const phaseZ = tilePhase(origin.z + w.z * driftRef.current, scaledTile);

    // 3) Which tile does the camera sit in? Draw CLOUD_GRID x CLOUD_GRID
    //    tiles centered there (3x3 tiles = 9216 x 9216 units of sky,
    //    x1.5 with the v1.2.1 cloud scale). Tile size scales with the
    //    mesh so the neighborhood still covers the camera.
    const camTileX = Math.floor(camera.position.x / scaledTile);
    const camTileZ = Math.floor(camera.position.z / scaledTile);
    const half = Math.floor(CLOUD_GRID / 2);

    let n = 0;
    for (let tz = -half; tz <= half; tz++) {
      for (let tx = -half; tx <= half; tx++) {
        matrix.makeTranslation(
          (camTileX + tx) * scaledTile + phaseX,
          CLOUD_LAYER_Y,
          (camTileZ + tz) * scaledTile + phaseZ,
        );
        // v1.2.1 (user request): clouds render 1.5x bigger. The scale is
        // baked into each instance matrix so one baked mesh serves both.
        matrix.scale(scaleVec);
        mesh.setMatrixAt(n++, matrix);
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    // The instanced field spans 9 tiles; per-instance culling is off (the
    // default bounding sphere would mis-cull far instances - the GPU cost
    // of ~570k tris is trivial for this scene).
    mesh.frustumCulled = false;
  });

  if (!worldSettings.cloudsEnabled || !geometry) return null;

  return (
    <instancedMesh
      ref={meshRef}
      args={[geometry, undefined, CLOUD_GRID * CLOUD_GRID]}
      frustumCulled={false}
    >
      <meshStandardMaterial
        color={cloudColor}
        transparent
        opacity={opacity}
        depthWrite={false}
        roughness={1}
        metalness={0}
        side={THREE.DoubleSide}
        flatShading
        emissive={'#ffffff'}
        emissiveIntensity={0.06}
      />
    </instancedMesh>
  );
}

export { MinecraftClouds };
