"use client";
// WeildBuild client, shared: the blocky WeildBuild character (one model, used everywhere).
// Proportions are the classic ones: a head cube, a torso, two arms, two legs. The face is a
// texture on the front of the head; shirt / pants colours come from the worn items.

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { itemColor, faceUrl, type AvatarData } from "@/features/avatar/avatarStore";

export const CHARACTER = {
  head: [1.2, 1.2, 1.2] as [number, number, number],
  torso: [2, 2, 1] as [number, number, number],
  arm: [1, 2, 1] as [number, number, number],
  leg: [1, 2, 1] as [number, number, number],
  /** Height of the whole character in studs (feet to top of head). */
  height: 5.2,
  /** Center of the physics capsule relative to the feet. */
  capsuleCenter: 2.6,
  radius: 0.9,
};

export interface CharacterProps {
  avatar: AvatarData | null | undefined;
  /** Walk cycle phase 0..1 (0 = standing). */
  walk?: number;
  jumping?: boolean;
  dying?: boolean;
  scale?: number;
}

/**
 * Face texture (or null), composited over the skin colour: the face files are transparent line art, so
 * painting them straight onto the head would turn the whole head black. The hook is always called so the
 * hook order stays stable.
 */
function useFaceTexture(face: string | null | undefined, skin: string): THREE.Texture | null {
  const url = faceUrl(face);
  const textures = useLoader(THREE.TextureLoader, url ? [url] : []);
  const tex = textures[0] ?? null;
  return useMemo(() => {
    if (!tex || !tex.image) return null;
    const image = tex.image as { width: number; height: number };
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = skin;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(tex.image as CanvasImageSource, 0, 0);
    const composed = new THREE.CanvasTexture(canvas);
    composed.colorSpace = THREE.SRGBColorSpace;
    composed.magFilter = THREE.NearestFilter;
    composed.minFilter = THREE.LinearFilter;
    return composed;
  }, [tex, skin]);
}

export function Character({ avatar, walk = 0, jumping = false, dying = false, scale = 1 }: CharacterProps) {
  const a = avatar ?? {};
  const shirt = itemColor(a.shirt);
  const pants = itemColor(a.left_leg);
  const pantsRight = itemColor(a.right_leg, pants);
  const skin = a.skin || "#f8ff6d";
  const face = useFaceTexture(a.face, skin);
  const swinging = walk > 0 && !jumping;
  const phase = swinging ? Math.sin(walk * Math.PI * 2) * 0.6 : 0;

  const skinMat = useMemo(() => new THREE.MeshStandardMaterial({ color: skin, roughness: 0.85 }), [skin]);
  const shirtMat = useMemo(() => new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.85 }), [shirt]);
  const pantsMat = useMemo(() => new THREE.MeshStandardMaterial({ color: pants, roughness: 0.85 }), [pants]);
  const pantsRightMat = useMemo(() => new THREE.MeshStandardMaterial({ color: pantsRight, roughness: 0.85 }), [pantsRight]);
  const faceMat = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: skin, roughness: 0.85 });
    if (face) m.map = face;
    return m;
  }, [skin, face]);
  const headMats = useMemo(() => [skinMat, skinMat, skinMat, skinMat, faceMat, skinMat], [skinMat, faceMat]);

  return (
    <group scale={scale} rotation={[dying ? Math.PI / 2 : 0, 0, 0]} position={[0, dying ? 0.6 : 0, 0]}>
      <mesh position={[-0.5, 1, 0]} material={pantsMat} rotation={[phase, 0, 0]}>
        <boxGeometry args={CHARACTER.leg} />
      </mesh>
      <mesh position={[0.5, 1, 0]} material={pantsRightMat} rotation={[-phase, 0, 0]}>
        <boxGeometry args={CHARACTER.leg} />
      </mesh>
      <mesh position={[0, 3, 0]} material={shirtMat}>
        <boxGeometry args={CHARACTER.torso} />
      </mesh>
      <mesh position={[-1.5, 3, 0]} material={skinMat} rotation={[-phase, 0, jumping ? -0.4 : 0]}>
        <boxGeometry args={CHARACTER.arm} />
      </mesh>
      <mesh position={[1.5, 3, 0]} material={skinMat} rotation={[phase, 0, jumping ? 0.4 : 0]}>
        <boxGeometry args={CHARACTER.arm} />
      </mesh>
      <mesh position={[0, 4.6, 0]} material={headMats}>
        <boxGeometry args={CHARACTER.head} />
      </mesh>
    </group>
  );
}

/** Keep the camera aimed at the character's chest. */
function LookAt() {
  const { camera } = useThree();
  useEffect(() => {
    camera.lookAt(0, 2.6, 0);
  }, [camera]);
  return null;
}

function Spin({ rotate, children }: { rotate: boolean; children: ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    if (rotate && ref.current) ref.current.rotation.y += dt * 0.4;
  });
  return <group ref={ref}>{children}</group>;
}

/** Lightweight preview of a character for cards and the avatar editor. */
export function CharacterPreview({ avatar, height = 220, rotate = true }: { avatar: AvatarData | null | undefined; height?: number; rotate?: boolean }) {
  return (
    <div style={{ height, background: "var(--wb-avatar-bg)", border: "1px solid var(--wb-border-subtle)" }} className="wb-card-2">
      <Canvas camera={{ position: [0, 3.4, 11], fov: 34 }} dpr={[1, 2]} gl={{ antialias: true, alpha: true }}>
        <ambientLight intensity={0.8} />
        <directionalLight position={[4, 8, 6]} intensity={1.2} />
        <Spin rotate={rotate}>
          <Character avatar={avatar} />
        </Spin>
        <LookAt />
      </Canvas>
    </div>
  );
}
