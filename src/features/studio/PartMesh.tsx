"use client";
// WeildBuild client, studio: how a part looks.
// Geometry per part type and the material look shared with the game (engine/world/materials.ts):
// flat colour for Plastic and Neon, PBR textures from /textures/<set>/ for everything else.

import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { useLoader } from "@react-three/fiber";
import { materialDef } from "@/engine/world/materials";
import type { PartType } from "@/engine/world/types";

/** Texture files are loaded once per page; each part gets its own clone so tiling never leaks between parts. */
function useTextureFile(url: string | null): THREE.Texture | null {
  const loaded = useLoader(THREE.TextureLoader, url ? [url] : []);
  return url ? loaded[0] ?? null : null;
}

export interface PartLook {
  material: string;
  color: string;
  size: { x: number; y: number; z: number };
  transparency: number;
  reflectance: number;
}

export function usePartMaterial(look: PartLook): THREE.MeshStandardMaterial {
  const def = materialDef(look.material);
  const png = def.textureSet === "wireframe_grid";
  const base = def.textureSet ? `/textures/${def.textureSet}` : null;
  const ext = png ? "png" : "jpg";
  const albedo = useTextureFile(base ? `${base}/albedo.${ext}` : null);
  const normal = useTextureFile(base ? `${base}/normal.${ext}` : null);
  const rough = useTextureFile(base ? `${base}/roughness.${ext}` : null);
  const { material, color, size, transparency, reflectance } = look;
  const result = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color),
      roughness: THREE.MathUtils.clamp(def.roughness + (1 - reflectance) * 0.2, 0, 1),
      metalness: THREE.MathUtils.clamp(def.metalness + reflectance * 0.5, 0, 1),
      transparent: transparency > 0 || (def.opacity ?? 1) < 1,
      opacity: (def.opacity ?? 1) * (1 - transparency),
      emissive: new THREE.Color(def.emissiveMatchesColor ? color : (def.emissive ?? "#000000")),
      emissiveIntensity: def.emissiveIntensity ?? 0,
    });
    const tile = def.textureTileStuds ?? 1;
    const repeats = Math.max(size.x, size.y, size.z) / tile;
    for (const [tex, assign] of [
      [albedo, (t: THREE.Texture) => (m.map = t)],
      [normal, (t: THREE.Texture) => (m.normalMap = t)],
      [rough, (t: THREE.Texture) => (m.roughnessMap = t)],
    ] as Array<[THREE.Texture | null, (t: THREE.Texture) => void]>) {
      if (!tex) continue;
      const t = tex.clone();
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeats, repeats);
      t.needsUpdate = true;
      assign(t);
    }
    if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
    return m;
  }, [material, color, size.x, size.y, size.z, transparency, reflectance, albedo, normal, rough]);
  useEffect(() => () => result.dispose(), [result]);
  return result;
}

/** Geometry for a part type, centred at the origin. Same shapes as the physics colliders. */
export function partGeometry(type: PartType, size: { x: number; y: number; z: number }): THREE.BufferGeometry {
  switch (type) {
    case "Sphere":
      return new THREE.SphereGeometry(Math.max(size.x, size.y, size.z) / 2, 24, 16);
    case "Wedge":
      return wedgeGeometry(size);
    case "Cylinder":
      return new THREE.CylinderGeometry(size.x / 2, size.x / 2, size.y, 24);
    default:
      return new THREE.BoxGeometry(size.x, size.y, size.z);
  }
}

/**
 * A triangular prism: full base, ridge along the top back edge. Each face is wound so its normal
 * points away from the centre (checked, not assumed), which keeps lighting and picking correct.
 */
export function wedgeGeometry(size: { x: number; y: number; z: number }): THREE.BufferGeometry {
  const hx = size.x / 2;
  const hy = size.y / 2;
  const hz = size.z / 2;
  const v: Array<[number, number, number]> = [
    [-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz], // base
    [-hx, hy, -hz], [hx, hy, -hz], // ridge
  ];
  const faces: Array<[number, number, number] | [number, number, number, number]> = [
    [0, 1, 2, 3], // bottom
    [0, 1, 5, 4], // tall back face
    [4, 5, 2, 3], // slope
    [0, 3, 4], // left side
    [1, 2, 5], // right side
  ];
  const positions: number[] = [];
  for (const face of faces) {
    const tris = face.length === 3 ? [[face[0], face[1], face[2]]] : [[face[0], face[1], face[2]], [face[0], face[2], face[3]]];
    for (const tri of tris) {
      const a = new THREE.Vector3(...v[tri[0]]);
      const b = new THREE.Vector3(...v[tri[1]]);
      const c = new THREE.Vector3(...v[tri[2]]);
      const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
      const outward = new THREE.Vector3().add(a).add(b).add(c).multiplyScalar(1 / 3);
      const outwardNormal = n.dot(outward) >= 0;
      const order = outwardNormal ? tri : [tri[0], tri[2], tri[1]];
      for (const i of order) positions.push(...v[i]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.computeVertexNormals();
  return g;
}
