'use client';

/**
 * CharacterPartsRenderer - Renders the character from StudioParts.
 *
 * Reads character body parts (isCharacterPart === true) from the studio store
 * and renders them as a 3D character. Used in BOTH the editor viewport (as a
 * preview at the spawn point) and the game viewport (following the player).
 *
 * If a part is deleted, it won't render. If a part's color/size/material/
 * transparency is changed, the change is reflected immediately. Effects
 * (Fire, Smoke, Light) and WeildCode rules on character parts also work.
 */

import { useRef, useMemo, useEffect, useCallback, Suspense } from 'react';
import { useFrame, useThree, useLoader, ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { useStudioStore, isPart, type StudioPart } from '@/lib/studio-store';
import { getMaterialProps } from '@/lib/game-engine/materials';
import { TEXTURE_EXT } from '@/components/app/shared';
import { getDetailTexture, ALBEDO_DETAIL_EXEMPT } from '@/lib/texture-detail';
import { applyBoxFaceUVs } from './Viewport3D';
import {
  registerMeshRef,
  setCharRigTransform,
  getGizmoDragTarget,
  pointerPressTargetsGizmo,
} from '@/lib/game-engine/mesh-registry';
import { weildCodeEngine } from '@/lib/weildcode-engine';
import { weluRuntime } from '@/lib/welu/welu-runtime';

/**
 * useCharPartTextures - same per-part clone pattern as Viewport3D's
 * usePartTextures: useLoader returns ONE cached THREE.Texture per URL, so
 * every character part sharing a material would share the same `.repeat`.
 * Cloning per-part gives each part its own `.repeat` (the image + GPU
 * upload stay shared via TextureLoader's cache). Kept local so the
 * useLoader hook is always called unconditionally inside the textured
 * sub-component below (Rules of Hooks).
 */
function useCharPartTextures(textureSet: string, repeatX: number, repeatY: number) {
  const base = `/textures/${textureSet}`;
  // pass 19: .jpg for photographic PBR sets, .png for the wireframe_grid.
  const ext = TEXTURE_EXT[textureSet] ?? 'jpg';
  const [albedoSrc, normalSrc, roughnessSrc] = useLoader(THREE.TextureLoader, [
    `${base}/albedo.${ext}`,
    `${base}/normal.${ext}`,
    `${base}/roughness.${ext}`,
  ]);
  const { albedo, normal, roughness } = useMemo(() => {
    // pass 24 (reduce the textures): albedo remapped to a greyscale detail
    // map (lib/texture-detail.ts); the part's colour is the only hue
    // source. Wireframe keeps its as-shipped albedo (the grid lines).
    const a = ALBEDO_DETAIL_EXEMPT.has(textureSet)
      ? albedoSrc.clone()
      : getDetailTexture(textureSet, albedoSrc).clone();
    const n = normalSrc.clone();
    const r = roughnessSrc.clone();
    a.colorSpace = THREE.SRGBColorSpace;
    n.colorSpace = THREE.NoColorSpace;
    r.colorSpace = THREE.NoColorSpace;
    for (const tex of [a, n, r]) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
    }
    a.repeat.set(repeatX, repeatY);
    n.repeat.set(repeatX, repeatY);
    r.repeat.set(repeatX, repeatY);
    return { albedo: a, normal: n, roughness: r };
  }, [albedoSrc, normalSrc, roughnessSrc, repeatX, repeatY]);
  useEffect(() => () => { albedo.dispose(); normal.dispose(); roughness.dispose(); }, [albedo, normal, roughness]);
  return { albedo, normal, roughness };
}

/**
 * CharTexturedPartMaterial - the textured branch of a character body part's
 * material. Surface materials bind only normal + roughness (so `color` tints
 * the surface - green grass on a red arm = red grass); the Wireframe
 * material binds the albedo too (the grid IS the point).
 */
function CharTexturedPartMaterial({
  textureSet,
  repeatX,
  repeatY,
  useAlbedo,
  color,
  roughness,
  metalness,
  transparent,
  opacity,
  emissive,
  emissiveIntensity,
}: {
  textureSet: string;
  repeatX: number;
  repeatY: number;
  useAlbedo: boolean;
  color: THREE.Color;
  roughness: number;
  metalness: number;
  transparent: boolean;
  opacity: number;
  emissive: THREE.Color;
  emissiveIntensity: number;
}) {
  const { albedo, normal, roughness: roughMap } = useCharPartTextures(textureSet, repeatX, repeatY);
  return (
    <meshStandardMaterial
      map={useAlbedo ? albedo : undefined}
      normalMap={normal}
      roughnessMap={roughMap}
      color={color}
      roughness={roughness}
      metalness={metalness}
      transparent={transparent}
      opacity={opacity}
      emissive={emissive}
      emissiveIntensity={emissiveIntensity}
    />
  );
}

const PART_ORDER = ['head', 'face', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'] as const;

// Stable empty array reference - used when showSelection is false so the
// Zustand selector returns the SAME reference every time (avoids infinite loop).
const EMPTY_ARRAY: string[] = [];

// ─── Avatar override helpers ───
// Item color map (mirrors WeildBuildCharacter.tsx - kept here to avoid a circular import)
const ITEM_COLORS: Record<string, string> = {
  'FACE-1': '#FFD700', 'FACE-2': '#87CEEB', 'FACE-3': '#FFD700', 'FACE-4': '#87CEEB',
  'FACE-5': '#7B8794', 'FACE-6': '#00BFFF', 'FACE-7': '#8B4513', 'FACE-8': '#9370DB',
  'FACE-9': '#FF4500', 'FACE-11': '#32CD32', 'FACE-12': '#FF6347', 'FACE-13': '#4169E1',
  'FACE-14': '#FF1493', 'FACE-15': '#00CED1', 'FACE-16': '#FF8C00', 'FACE-17': '#8A2BE2',
  'FACE-18': '#2E8B57', 'FACE-19': '#DC143C', 'FACE-20': '#4B0082', 'FACE-21': '#8B4513',
  'SHIRT-1': '#CC0000', 'SHIRT-2': '#FF9B0F', 'SHIRT-3': '#228B22', 'SHIRT-4': '#6A0DAD',
  'SHIRT-5': '#FFD700', 'SHIRT-6': '#191970', 'SHIRT-7': '#FFB6C1', 'SHIRT-8': '#006994',
  'SHIRT-9': '#706e6e', // Plain Shirt
  'PANTS-1': '#2196F3', 'PANTS-2': '#0D1B2A', 'PANTS-3': '#556B2F', 'PANTS-4': '#FF6347',
  'PANTS-5': '#F5F5F5', 'PANTS-6': '#7B2D8E', 'PANTS-7': '#ffc430', // Golden Legs
};

function getItemColor(itemId: string): string { return ITEM_COLORS[itemId] || '#888'; }

/**
 * Returns the effective color for a character part, applying avatar overrides.
 *  - If the part has avatarItemKey set → use that item's color.
 *  - Else if modifyColorToAvatar is true → use the player's avatar color for
 *    this body region (skin for head/arms, shirt for torso, pants for legs).
 *  - Else → use the part's own color.
 */
function getEffectivePartColor(part: StudioPart, avatar: { skin: string; shirt: string | null; left_leg: string | null; right_leg: string | null; face: string | null }): string {
  // Explicit item key override wins
  if (part.avatarItemKey) {
    return getItemColor(part.avatarItemKey);
  }
  if (!part.modifyColorToAvatar) return part.color;
  switch (part.characterPartType) {
    case 'head': case 'leftArm': case 'rightArm': return avatar.skin;
    case 'torso': return avatar.shirt ? getItemColor(avatar.shirt) : avatar.skin;
    case 'leftLeg': return avatar.left_leg ? getItemColor(avatar.left_leg) : avatar.skin;
    case 'rightLeg': return avatar.right_leg ? getItemColor(avatar.right_leg) : avatar.skin;
    default: return part.color;
  }
}

/** Returns the effective face id (for face parts only). */
function getEffectiveFaceId(part: StudioPart, avatar: { face: string | null }): string | null {
  if (part.avatarItemKey) return part.avatarItemKey;
  if (part.modifyFaceToAvatar) return avatar.face;
  return null; // face parts use their own color when no override
}

interface CharacterPartsRendererProps {
  position: [number, number, number];
  rotationY?: number;
  walkPhaseRef?: React.MutableRefObject<number>;
  isJumpingRef?: React.MutableRefObject<boolean>;
  interactive?: boolean;
  showSelection?: boolean;
  playMode?: boolean;
  /** Optional RIGHT-ARM rotation override (radians about X). While set
   *  (non-null) the walk animation leaves the right arm alone and this
   *  value owns it - used by Tower Sword Fight for the Roblox-style
   *  raised-arm tool hold + the sword chop. */
  rightArmRotationRef?: { current: number | null };
}

export function CharacterPartsRenderer({
  position,
  rotationY = 0,
  walkPhaseRef,
  isJumpingRef,
  interactive = false,
  showSelection = false,
  playMode = false,
  rightArmRotationRef,
}: CharacterPartsRendererProps) {
  const groupRef = useRef<THREE.Group>(null);
  const { scene } = useThree();
  // Only subscribe to selectedIds when we actually need them (showSelection).
  // When showSelection is false, return a stable empty array reference instead
  // of creating a new [] every render (which would cause an infinite loop).
  const selectedIds = useStudioStore((s) => showSelection ? s.selectedIds : EMPTY_ARRAY);

  // Select the stable objects map, then filter+sort with useMemo.
  // We MUST NOT return a new array from the selector itself - that creates
  // a new reference every render and triggers an infinite useSyncExternalStore loop.
  const objects = useStudioStore((s) => s.objects);
  const storeAvatar = useStudioStore((s) => s.avatar);
  const characterParts = useMemo(() => {
    const parts: StudioPart[] = [];
    objects.forEach((obj) => {
      if (!isPart(obj) || !obj.isCharacterPart) return;
      // Character parts are ALWAYS visible in both editor and play mode.
      // The showInWorld toggle only applies to regular parts - character parts
      // are the player's body and must always render. To remove a body part,
      // delete it (don't toggle showInWorld).
      parts.push(obj);
    });
    parts.sort((a, b) => {
      const ai = PART_ORDER.indexOf((a.characterPartType || '') as typeof PART_ORDER[number]);
      const bi = PART_ORDER.indexOf((b.characterPartType || '') as typeof PART_ORDER[number]);
      return ai - bi;
    });
    return parts;
  }, [objects, playMode]);

  const leftArmRef = useRef<THREE.Group>(null);
  const rightArmRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Group>(null);
  const rightLegRef = useRef<THREE.Group>(null);

  // ─── v13.8: world-space gizmo proxies (editor only) ───
  // Each character part gets an invisible Object3D at the SCENE ROOT whose
  // world transform mirrors the part's world transform. TransformControls
  // attaches to the proxy, so gizmo math is identical to regular parts
  // (no positioned parent to fight with - the v13.7 "selected part jumps
  // ~3 studs" class of bugs). Glued every frame below, except the part
  // currently being dragged (TransformControls owns it then).
  const proxiesRef = useRef<Map<string, THREE.Object3D>>(new Map());

  // Create/remove proxies as parts come and go (editor preview only)
  useEffect(() => {
    if (!interactive) return;
    const map = proxiesRef.current;
    const ids = new Set(characterParts.map((p) => p.id));
    ids.forEach((id) => {
      if (!map.has(id)) {
        const proxy = new THREE.Object3D();
        proxy.visible = false;
        proxy.raycast = () => {}; // never intercepts picking
        scene.add(proxy);
        map.set(id, proxy);
        registerMeshRef(id, proxy);
      }
    });
    for (const [id, proxy] of map) {
      if (!ids.has(id)) {
        scene.remove(proxy);
        registerMeshRef(id, null);
        map.delete(id);
      }
    }
  }, [characterParts, interactive, scene]);

  // Drop all proxies when the preview stops being interactive / unmounts
  useEffect(() => {
    if (interactive) return;
    const map = proxiesRef.current;
    for (const [id, proxy] of map) {
      scene.remove(proxy);
      registerMeshRef(id, null);
      map.delete(id);
    }
  }, [interactive, scene]);
  useEffect(() => {
    return () => {
      const map = proxiesRef.current;
      for (const [, proxy] of map) scene.remove(proxy);
      map.clear();
    };
  }, [scene]);

  // Glue proxies to the parts' world transforms + publish the rig transform
  // (SelectedTransformControls uses it for world -> rig-local write-backs).
  useFrame(() => {
    if (!interactive) return;
    const g = groupRef.current;
    if (!g) return;
    setCharRigTransform(g.position.x, g.position.y, g.position.z, g.rotation.y);
    const cos = Math.cos(g.rotation.y);
    const sin = Math.sin(g.rotation.y);
    const dragId = getGizmoDragTarget();
    for (const part of characterParts) {
      if (part.id === dragId) continue; // TransformControls owns it mid-drag
      const proxy = proxiesRef.current.get(part.id);
      if (!proxy) continue;
      const p = part.position;
      proxy.position.set(
        g.position.x + p.x * cos + p.z * sin,
        g.position.y + p.y,
        g.position.z - p.x * sin + p.z * cos,
      );
      proxy.rotation.set(
        part.rotation.x * Math.PI / 180,
        part.rotation.y * Math.PI / 180 + g.rotation.y,
        part.rotation.z * Math.PI / 180,
      );
    }
  });

  useFrame(() => {
    // v13.7: the editor preview (no walkPhaseRef passed) never animates -
    // the old code wrote rotation.x = 0 on the limb pivots every frame,
    // which fought the Move/Rotate gizmo when a body part was rotated.
    if (!walkPhaseRef) return;
    const phase = walkPhaseRef.current ?? 0;
    const jumping = isJumpingRef?.current ?? false;
    // Scale amplitude by how much phase remains - this gives a smooth
    // ramp-down when the player stops instead of violent full-amplitude
    // swings that decay in frequency. Without this, the limbs swing at
    // full amplitude until phase hits exactly 0, causing "violent jitter".
    const amplitude = Math.min(Math.abs(phase) / 2, 1); // 0 at phase=0, 1 at phase≥2
    const swing = Math.sin(phase) * 0.4 * amplitude;

    if (jumping) {
      if (leftLegRef.current) leftLegRef.current.rotation.x = 0.3;
      if (rightLegRef.current) rightLegRef.current.rotation.x = 0.3;
      if (leftArmRef.current) leftArmRef.current.rotation.x = -0.8;
      if (rightArmRef.current) rightArmRef.current.rotation.x = -0.8;
    } else if (Math.abs(phase) < 0.01) {
      if (leftLegRef.current) leftLegRef.current.rotation.x = 0;
      if (rightLegRef.current) rightLegRef.current.rotation.x = 0;
      if (leftArmRef.current) leftArmRef.current.rotation.x = 0;
      if (rightArmRef.current) rightArmRef.current.rotation.x = 0;
    } else {
      if (leftLegRef.current) leftLegRef.current.rotation.x = swing;
      if (rightLegRef.current) rightLegRef.current.rotation.x = -swing;
      if (leftArmRef.current) leftArmRef.current.rotation.x = -swing;
      if (rightArmRef.current) rightArmRef.current.rotation.x = swing;
    }
    // The override wins LAST so it always takes effect the frame it's set.
    if (rightArmRotationRef && rightArmRotationRef.current !== null && rightArmRef.current) {
      rightArmRef.current.rotation.x = rightArmRotationRef.current;
    }
  });

  if (characterParts.length === 0) return null;

  return (
    <group ref={groupRef} position={position} rotation={[0, rotationY, 0]}>
      {characterParts.map((part) => {
        const isAnimated = part.characterPartType === 'leftArm' || part.characterPartType === 'rightArm'
          || part.characterPartType === 'leftLeg' || part.characterPartType === 'rightLeg';
        const partRef = part.characterPartType === 'leftArm' ? leftArmRef
          : part.characterPartType === 'rightArm' ? rightArmRef
          : part.characterPartType === 'leftLeg' ? leftLegRef
          : part.characterPartType === 'rightLeg' ? rightLegRef
          : null;
        const pivotOffset = isAnimated ? part.size.y / 2 : 0;

        return (
          <CharacterPartMesh
            key={part.id}
            part={part}
            partRef={partRef}
            pivotOffset={pivotOffset}
            isSelected={showSelection && selectedIds.includes(part.id)}
            interactive={interactive}
            playMode={playMode}
            avatar={storeAvatar}
          />
        );
      })}
    </group>
  );
}

function CharacterPartMesh({
  part,
  partRef,
  pivotOffset,
  isSelected,
  interactive,
  playMode,
  avatar,
}: {
  part: StudioPart;
  partRef: React.MutableRefObject<THREE.Group | null> | null;
  pivotOffset: number;
  isSelected: boolean;
  interactive: boolean;
  playMode: boolean;
  avatar: { skin: string; face: string | null; shirt: string | null; left_leg: string | null; right_leg: string | null };
}) {
  const materialDef = useMemo(() => getMaterialProps(part.material), [part.material]);

  // Apply avatar overrides - only in play mode (so the editor shows the
  // part's own color/face for editing).
  const effectiveColor = useMemo(
    () => playMode ? getEffectivePartColor(part, avatar) : part.color,
    [playMode, part, avatar]
  );
  const partColor = useMemo(() => new THREE.Color(effectiveColor), [effectiveColor]);
  // pass 18: Neon (emissiveMatchesColor) glows in the part's own colour, not
  // the fixed #FF4444 red - so a blue Neon body part glows blue.
  const emissiveColor = useMemo(
    () => materialDef.emissiveMatchesColor ? partColor : (materialDef.emissive ? new THREE.Color(materialDef.emissive) : new THREE.Color(0x000000)),
    [materialDef.emissiveMatchesColor, materialDef.emissive, partColor]
  );

  const isFace = part.characterPartType === 'face';

  // pass 17: character body parts now honour the part's material texture
  // (they previously rendered flat-colour only). Tile size follows the same
  // rule as Viewport3D - fixed override (wireframe grid = 10 studs) wins,
  // otherwise grow with the part's longest axis up to a 2-stud cap. The
  // box geometry gets per-face UVs so a stretched limb doesn't smear its
  // texture. Face parts keep the face-image texture and skip this path.
  const textureSet = isFace ? undefined : materialDef.textureSet;
  // pass 20: doubled surface tiles (floor 2 studs/tile, cap 4) so body-part
  // textures read 2× bigger than pass 19.
  const tileStuds = useMemo(() => {
    if (!textureSet) return 1;
    const override = materialDef.textureTileStuds;
    if (override && override > 0) return override;
    const longest = Math.max(part.size.x, part.size.y, part.size.z);
    return Math.min(4, Math.max(2, longest / 4));
  }, [textureSet, materialDef.textureTileStuds, part.size.x, part.size.y, part.size.z]);
  // pass 19: every textured material binds the albedo (render the texture's
  // own colour over a white base instead of dropping it).
  const useAlbedo = !!textureSet;
  const charGeo = useMemo(() => {
    if (isFace) return null;
    const g = new THREE.BoxGeometry(part.size.x, part.size.y, part.size.z);
    if (textureSet) applyBoxFaceUVs(g, part.size.x, part.size.y, part.size.z, tileStuds);
    return g;
  }, [isFace, textureSet, tileStuds, part.size.x, part.size.y, part.size.z]);
  useEffect(() => () => { charGeo?.dispose(); }, [charGeo]);

  const faceTexture = useMemo(() => {
    if (!isFace) return null;
    // Determine which face to show
    let faceId: string;
    if (playMode) {
      faceId = getEffectiveFaceId(part, avatar) || 'FACE-1';
    } else {
      faceId = avatar.face || 'FACE-1';
    }
    const imagePath = `/items/faces/${faceId}.png`;
    const loader = new THREE.TextureLoader();
    const tex = loader.load(imagePath, (t) => { t.needsUpdate = true; }, undefined, () => {});
    if (faceId === 'FACE-1') {
      tex.minFilter = THREE.NearestFilter;
      tex.magFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
    } else {
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = 16;
    }
    tex.needsUpdate = true;
    return tex;
  }, [isFace, playMode, part, avatar]);

  const groupPos: [number, number, number] = [
    part.position.x,
    part.position.y,
    part.position.z,
  ];

  // pass 14 (render distance affects everything): register the part's
  // VISIBLE outer group in the mesh registry so the VisibilityManager's
  // distance cull can hide far-away player body parts too. Only in PLAY
  // mode - in the interactive editor the same id is registered by the
  // world-space gizmo proxy (see the proxies block above), and the two
  // must never fight over the registry slot.
  const setPartGroupRef = useCallback((g: THREE.Group | null) => {
    if (interactive) return;
    registerMeshRef(part.id, g);
  }, [part.id, interactive]);

  // v13.8: render the part's STORED rotation on the outer group (WYSIWYG).
  // The renderer used to ignore it while the gizmo sync applied it, so a
  // rotated body part snapped to a different pose the moment you selected it.
  // (The gizmo itself attaches to a world-space PROXY - see the proxy setup
  // in CharacterPartsRenderer - never to this nested group.)
  const groupRot: [number, number, number] = [
    part.rotation.x * Math.PI / 180,
    part.rotation.y * Math.PI / 180,
    part.rotation.z * Math.PI / 180,
  ];

  return (
    <group position={groupPos} rotation={groupRot} ref={setPartGroupRef}>
      {/* Animation pivot: arms/legs swing around their TOP (shoulder/hip).
          Kept one level below the outer group so the walk animation never
          fights a stored part rotation. */}
      <group ref={partRef || undefined} position={[0, pivotOffset, 0]}>
        <mesh
          position={[0, -pivotOffset, 0]}
          castShadow
          onPointerDown={(e: ThreeEvent<PointerEvent>) => {
            // v13.8: onPointerDown ONLY (was onClick + implicit R3F click on
            // up => double-fire for "when clicked" rules) and right-click now
            // also works in play mode, matching regular parts.
            if (interactive) {
              // v1.0.2: a press on a gizmo handle (move arrows, rotate rings,
              // resize faces) must never change the selection - the pointer
              // ray used to pass straight through the gizmo onto whatever
              // was behind it and steal the selection mid-grab.
              if (pointerPressTargetsGizmo(e.ray)) {
                e.stopPropagation();
                return;
              }
              e.stopPropagation();
              useStudioStore.getState().selectObject(part.id, e.shiftKey || e.ctrlKey || e.metaKey);
            } else if (playMode) {
              e.stopPropagation();
              weildCodeEngine.handleClick(part.id);
              weluRuntime.handleClick(part.id);
            }
          }}
          onDoubleClick={(e: ThreeEvent<MouseEvent>) => {
            // v1.0.2: double-clicking a selected body part deselects it
            // (same as regular parts - see PartMesh.handleDoubleClick).
            if (!interactive) return;
            e.stopPropagation();
            if (useStudioStore.getState().selectedIds.includes(part.id)) {
              useStudioStore.getState().selectObject(part.id, true);
            }
          }}
          geometry={!isFace && charGeo ? charGeo : undefined}
        >
          {isFace && (
            <planeGeometry args={[part.size.x, part.size.y]} />
          )}
          {isFace && faceTexture ? (
            <meshStandardMaterial map={faceTexture} transparent roughness={0.5} toneMapped={false} />
          ) : textureSet ? (
            <Suspense fallback={
              <meshStandardMaterial
                // pass 22 (white-flash fix): use the part's OWN colour, not
                // white - the finished material tints the same colour
                // through, so this is strictly closer and never flashes.
                color={partColor}
                roughness={materialDef.roughness ?? 0.5}
                metalness={materialDef.metalness ?? 0}
                transparent={part.transparency > 0}
                opacity={1 - part.transparency}
                emissive={emissiveColor}
                emissiveIntensity={materialDef.emissiveMatchesColor ? 2.0 : (materialDef.emissive ? 0.5 : 0)}
              />
            }>
              <CharTexturedPartMaterial
                textureSet={textureSet}
                repeatX={1}
                repeatY={1}
                useAlbedo={useAlbedo}
                color={partColor}
                roughness={materialDef.roughness ?? 0.5}
                metalness={materialDef.metalness ?? 0}
                transparent={part.transparency > 0}
                opacity={1 - part.transparency}
                emissive={emissiveColor}
                emissiveIntensity={materialDef.emissiveMatchesColor ? 2.0 : (materialDef.emissive ? 0.5 : 0)}
              />
            </Suspense>
          ) : (
            <meshStandardMaterial
              color={partColor}
              roughness={materialDef.roughness ?? 0.5}
              metalness={materialDef.metalness ?? 0}
              transparent={part.transparency > 0}
              opacity={1 - part.transparency}
              emissive={emissiveColor}
              emissiveIntensity={materialDef.emissiveMatchesColor ? 2.0 : (materialDef.emissive ? 0.5 : 0)}
            />
          )}
        </mesh>
        {isSelected && (
          <mesh position={[0, -pivotOffset, 0]}>
            <boxGeometry args={[part.size.x * 1.05, part.size.y * 1.05, part.size.z * 1.05]} />
            <meshBasicMaterial color="#818cf8" wireframe />
          </mesh>
        )}
      </group>
    </group>
  );
}
