'use client';

import { useRef, useEffect, useMemo, useCallback, useState, memo, Suspense } from 'react';
import { Canvas, useThree, useFrame, useLoader, ThreeEvent } from '@react-three/fiber';
import { maxCanvasDpr } from '@/lib/mobile';
import { useShadowsEnabled, useRenderDistance, useShadowsMode } from '@/lib/visual-settings';
import { GizmoHelper, TransformControls, Html } from '@react-three/drei';
// pass 26: the editor camera is the player's head - a first-person fly rig
// with a focus-orbit mode (replaces OrbitControls; see EditorCameraRig).
import { EditorCameraRig } from './EditorCameraRig';
// pass 27: our own gizmo body - clicking X/Y/Z turns the camera to look
// along the axis WITHOUT moving it (drei's GizmoViewport tween re-seated
// the camera position on every click - the "XYZ shifts the camera" bug).
import { NavAxisGizmo } from './NavAxisGizmo';
import * as THREE from 'three';
import { PartLabelMesh } from '../PartLabelMesh';
import { ScreenUiLayer } from './ScreenUiLayer';
import { useStudioStore, isPart, isUiPartType, StudioPart, StudioModel, BodyMover, Joint, PartEffect, collectLeafPartIds, computeGroupCenter, computePartsBoundsCenter, PART_MIN_SIZE, PART_MAX_SIZE, clampPartSizeValue, PART_DEFAULTS } from '@/lib/studio-store';
import { getMaterialProps, calculateMass } from '@/lib/game-engine/materials';
import { TEXTURE_EXT } from '@/components/app/shared';
import { getDetailTexture, ALBEDO_DETAIL_EXEMPT } from '@/lib/texture-detail';
import { PhysicsWorld, CharacterController, CharacterInput, PhysicsBody, computeAABB, aabbOverlap } from '@/lib/game-engine/physics';
import { SpawnMarker, GridLines } from '@/components/shared/SpawnMarker';
import { SkySystem } from '@/components/studio/SkySystem';
import { WeildBuildCharacter, DEFAULT_AVATAR, TOTAL_HEIGHT } from '@/components/shared/WeildBuildCharacter';
import { weildCodeEngine } from '@/lib/weildcode-engine';
import WeLuaLayer from '@/components/welu2/WeLuaLayer';
import { weluRuntime } from '@/lib/welu/welu-runtime';
import { playerInventory } from '@/lib/player-inventory';
import { playSound } from '@/lib/sounds';
import { drainPartCorrections, drainFx, reportClick } from '@/lib/netcode-bridge';
import { CharacterPartsRenderer } from '@/components/studio/CharacterPartsRenderer';

// Play Mode Input
// Exported so StudioPlayViewport can bridge mobile controls → playInput.
export const playInput: CharacterInput = {
  forward: false,
  backward: false,
  left: false,
  right: false,
  jump: false,
};

if (typeof window !== 'undefined') {
  // v13.3 FIX (the "Hi,I'mGabe" bug): this listener used to call
  // e.preventDefault() on Space with NO typing check, which swallowed
  // the space character in EVERY text box in the whole app (this module
  // registers the listener globally the moment it is imported).
  // Rule: game keys are only captured while the user is NOT typing.
  const isTyping = () => {
    const el = document.activeElement as HTMLElement | null;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  };
  window.addEventListener('keydown', (e) => {
    if (isTyping()) return; // never hijack keys while typing
    switch (e.code) {
      case 'KeyW': case 'ArrowUp': playInput.forward = true; break;
      case 'KeyS': case 'ArrowDown': playInput.backward = true; break;
      case 'KeyA': case 'ArrowLeft': playInput.left = true; break;
      case 'KeyD': case 'ArrowRight': playInput.right = true; break;
      case 'Space': playInput.jump = true; e.preventDefault(); break;
    }
  });
  window.addEventListener('keyup', (e) => {
    // NOTE: keyup intentionally has NO typing guard. If the user presses
    // Space (jump on), then clicks into a text box, then releases Space,
    // a guarded keyup would never clear the jump flag → infinite jump.
    // Clearing a key on keyup is always safe.
    switch (e.code) {
      case 'KeyW': case 'ArrowUp': playInput.forward = false; break;
      case 'KeyS': case 'ArrowDown': playInput.backward = false; break;
      case 'KeyA': case 'ArrowLeft': playInput.left = false; break;
      case 'KeyD': case 'ArrowRight': playInput.right = false; break;
      case 'Space': playInput.jump = false; break;
    }
  });
}

// Mesh ref registry for TransformControls to attach to actual meshes
// v13.7: the registry lives in its own module now - CharacterPartsRenderer
// registers character body-part meshes into the SAME registry so body parts
// get Move/Rotate gizmos too (they previously had none at all).
// v13.8: character parts register WORLD-SPACE PROXIES (scene-root objects
// glued to the part's world transform), and the rig transform helpers below
// convert gizmo world-space writes back into rig-local store coordinates.
import {
  registerMeshRef,
  getRegisteredMesh,
  forEachRegisteredMesh,
  charRigTransform,
  rigLocalToWorld,
  rigWorldToLocal,
  setGizmoDragTarget,
  setActiveTransformControls,
  setOverlayPickMeshes,
  setEditorOverlayDragActive,
  pointerPressTargetsGizmo,
  editorGizmoInteractionActive,
} from '@/lib/game-engine/mesh-registry';
export { registerMeshRef };

// Part Mesh (visual only)

/**
 * Load the PBR texture set for a material (albedo / normal / roughness)
 * from /textures/<textureSet>/. Uses useLoader so THREE's TextureLoader
 * cache dedupes across every part that shares the same material - one
 * HTTP fetch per texture, then reused.
 *
 * Build-safe: useLoader only resolves INSIDE the R3F tree (a Canvas child),
 * so it never runs during the Vercel prerender pass. The texture URLs are
 * plain strings referencing static public/ assets served from Vercel's
 * edge CDN - they do not touch the build, and they only load when a part
 * that actually uses the material is rendered.
 *
 * Must be called unconditionally by a single component (Rules of Hooks),
 * so the textured render path lives in its own component below.
 */
function usePartTextures(textureSet: string, repeatX: number, repeatY: number) {
  const base = `/textures/${textureSet}`;
  // pass 19: photographic PBR sets are .jpg (1024², ~10× smaller than PNG);
  // the synthetic wireframe_grid is .png (lossless grid lines). TEXTURE_EXT
  // is the single source of truth for the extension.
  const ext = TEXTURE_EXT[textureSet] ?? 'jpg';
  const [albedoSrc, normalSrc, roughnessSrc] = useLoader(THREE.TextureLoader, [
    `${base}/albedo.${ext}`,
    `${base}/normal.${ext}`,
    `${base}/roughness.${ext}`,
  ]);
  // pass 17 (shared-texture-cache bug): useLoader returns the SAME cached
  // THREE.Texture instance for every part that shares a textureSet. The old
  // code mutated `.repeat.set(rx, ry)` on that shared texture, so the LAST
  // part to render won - a 4-stud block reusing the baseplate's brick
  // texture overwrote the baseplate's 100×100 repeat with 4×4, making the
  // baseplate show one stretched 4×4 tile. Clone per-part inside useMemo so
  // each part owns its own `.repeat` / `.offset`; the source image and the
  // GPU upload stay shared (TextureLoader cache + WebGL backend source
  // keying), so the cost is one extra Texture wrapper per part.
  const { albedo, normal, roughness } = useMemo(() => {
    // pass 24 (reduce the textures): the albedo is remapped to a GREYSCALE
    // DETAIL map (luminance pattern around the set's mean, clamped to
    // 60-140%) - see lib/texture-detail.ts. The part's `color` is then the
    // only hue source, so grass on a WHITE part renders white with grass
    // shading (the owner's report: it used to render as the photo's green).
    // Wireframe keeps its albedo as-shipped (the grid IS the product).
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
  // Dispose the per-part clones on unmount or repeat change. Each clone
  // shares the source image, so disposing only frees the wrapper + its GPU
  // binding, NOT the cached image or the shared GPU texture.
  useEffect(() => () => { albedo.dispose(); normal.dispose(); roughness.dispose(); }, [albedo, normal, roughness]);
  return { albedo, normal, roughness };
}

/**
 * TexturedPartMaterial - the PBR-textured branch of a part's material.
 * Rendered inside <mesh> only when materialDef.textureSet is set, wrapped
 * in <Suspense> by the caller so the part pops in flat-coloured while its
 * textures stream (useLoader suspends). Lives in its own component so the
 * useLoader hook is always called unconditionally (Rules of Hooks).
 *
 * pass 17 (tint, not replace): surface materials (grass, brick, …) bind
 * only the normal + roughness maps - NOT the albedo - so the mesh's `color`
 * tints the surface (green grass on a red ball = red grass with grass
 * bumps, not black). The Wireframe material passes useAlbedo=true because
 * its albedo IS the grid texture; `color` tints the grid lines.
 */
function TexturedPartMaterial({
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
  const { albedo, normal, roughness: roughMap } = usePartTextures(textureSet, repeatX, repeatY);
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

/**
 * Rewrite a BoxGeometry's UV attribute so each of the 6 faces tiles the
 * texture in WORLD units (faceWidth/tile × faceHeight/tile) instead of the
 * default (0..1) per face. With uniform texture.repeat this is impossible -
 * one repeat value stretches some face - so the UVs themselves carry the
 * per-face tiling. Result: a 20×1×2 wall shows ~20 tiles along its long
 * face and ~1 tile on the short face, all square in world space (no
 * stretching). This is the "textures stretch uglily on stretched blocks"
 * fix.
 *
 * three.js BoxGeometry lays out faces in this order with 4 UVs each
 * (vertex 0 = top-left, 1 = top-right, 2 = bottom-left, 3 = bottom-right):
 *   face 0: +X (right)   dims (z, y)
 *   face 1: -X (left)    dims (z, y)
 *   face 2: +Y (top)     dims (x, z)
 *   face 3: -Y (bottom)  dims (x, z)
 *   face 4: +Z (front)   dims (x, y)
 *   face 5: -Z (back)    dims (x, y)
 */
function applyBoxFaceUVs(geom: THREE.BoxGeometry, sx: number, sy: number, sz: number, tile: number) {
  const uv = geom.attributes.uv as THREE.BufferAttribute | undefined;
  if (!uv) return;
  const faces: Array<[number, number]> = [
    [sz, sy], [sz, sy],
    [sx, sz], [sx, sz],
    [sx, sy], [sx, sy],
  ];
  for (let f = 0; f < 6; f++) {
    const [fw, fh] = faces[f];
    const uw = fw / tile;
    const uh = fh / tile;
    const base = f * 4;
    uv.setXY(base + 0, 0, uh);
    uv.setXY(base + 1, uw, uh);
    uv.setXY(base + 2, 0, 0);
    uv.setXY(base + 3, uw, 0);
  }
  uv.needsUpdate = true;
}
export { applyBoxFaceUVs };

type PartMeshProps = { partId: string; isSelected: boolean; isGroupModeHighlighted?: boolean };

// The part's own data is subscribed HERE. PartMeshBody only ever renders for
// an existing part: when the part disappears this wrapper renders nothing.
// (Before, one component did both and returned early in front of its hooks,
// which React forbids: a part that vanished while mounted made it render
// with fewer hooks than before.)
export const PartMesh = memo(function PartMesh({ partId, isSelected, isGroupModeHighlighted = false }: PartMeshProps) {
  // Subscribe directly to the part data from the store for instant
  // reactivity. Using a targeted selector ensures the part re-renders
  // immediately when transparency, reflectance, color, or any other part
  // property changes, without waiting for the parent Scene component to pass
  // updated props.
  const part = useStudioStore((s): StudioPart | null => {
    const obj = s.objects.get(partId);
    return obj && isPart(obj) ? obj : null;
  });
  if (!part) return null;
  return <PartMeshBody part={part} isSelected={isSelected} isGroupModeHighlighted={isGroupModeHighlighted} />;
});

function PartMeshBody({ part, isSelected, isGroupModeHighlighted = false }: { part: StudioPart; isSelected: boolean; isGroupModeHighlighted?: boolean }) {
  const meshRef = useRef<THREE.Mesh>(null);
  // v13.4 PERF: every field below uses a NARROW selector that returns a
  // primitive (or a stable store action reference). The old code destructured
  // the ENTIRE store here, which meant every one of the 5,801 city-map parts
  // re-rendered on EVERY store change - including the 60 fps playState updates
  // during play mode. With narrow selectors + memo, a part only re-renders when
  // its own data (via the selector below) or its selection state changes.
  // Store actions are stable references, so these subscriptions never fire.
  const selectObject = useStudioStore((s) => s.selectObject);
  const updateObject = useStudioStore((s) => s.updateObject);
  const removeObject = useStudioStore((s) => s.removeObject);
  const addPart = useStudioStore((s) => s.addPart);
  const setActiveTool = useStudioStore((s) => s.setActiveTool);
  const activeTool = useStudioStore((s) => s.activeTool);
  const isPlaying = useStudioStore((s) => s.playState.isPlaying);
  // (showGrid was consumed by the pass-14 grid shader; removed in pass 15
  //  when the Wireframe material was deleted. The editor's ground-grid
  //  overlay still reads showGrid from the store directly in Scene.)

  const materialDef = getMaterialProps(part.material);

  // pass 17: tile size in world studs. A fixed override (e.g. the wireframe
  // grid tiles at 10 studs so one tile shows the full 1-stud minor + 10-stud
  // major grid) wins; otherwise grow with the part's longest axis. pass 20
  // doubled every surface tile (the owner: "textures too small, make them
  // double") - floor 2 studs/tile, cap 4, so a small block shows 2× bigger
  // tiles than pass 19 and a huge wall caps at 4× instead of 2×.
  const tileStuds = useMemo(() => {
    if (!materialDef.textureSet) return 1;
    const override = materialDef.textureTileStuds;
    if (override && override > 0) return override;
    const longest = Math.max(part.size.x, part.size.y, part.size.z);
    return Math.min(4, Math.max(2, longest / 4));
  }, [materialDef.textureSet, materialDef.textureTileStuds, part.size.x, part.size.y, part.size.z]);
  // Box-like parts rewrite per-face UVs so every face tiles in world units
  // (no stretching on a stretched block); their texture.repeat stays (1,1).
  // Spheres/cylinders keep their parametric UVs and tile via repeat.
  // pass 21: Wedge joins the box-like set - createWedgeGeometry now bakes
  // planar per-face UVs itself, so its repeat must stay (1,1) too.
  const isBoxLike = part.type === 'Block' || part.type === 'Spawn' || part.type === 'Wedge' || isUiPartType(part.type);

  const geometry = useMemo(() => {
    let g: THREE.BufferGeometry;
    switch (part.type) {
      case 'Block':
        g = new THREE.BoxGeometry(part.size.x, part.size.y, part.size.z);
        if (materialDef.textureSet) applyBoxFaceUVs(g as THREE.BoxGeometry, part.size.x, part.size.y, part.size.z, tileStuds);
        return g;
      case 'Sphere':
        // Use BoxGeometry for the hitbox/mesh so per-axis scaling works.
        // The visual sphere look is achieved by applying a non-uniform scale to a unit sphere,
        // but for the interactive mesh we use a box so TransformControls scale each axis independently.
        return new THREE.SphereGeometry(0.5, 16, 16);
      case 'Cylinder':
        // Use a unit cylinder so per-axis scaling works (radius from x/z, height from y).
        return new THREE.CylinderGeometry(0.5, 0.5, 1, 16);
      case 'Wedge':
        // pass 21: bake world-unit UVs when textured (the wedge used to have
        // no uv attribute at all, so materials rendered flat).
        return createWedgeGeometry(part.size, tileStuds, !!materialDef.textureSet);
      case 'Spawn':
        // Spawn block: same box geometry as a Block part (per-face UVs when textured).
        g = new THREE.BoxGeometry(part.size.x, part.size.y, part.size.z);
        if (materialDef.textureSet) applyBoxFaceUVs(g as THREE.BoxGeometry, part.size.x, part.size.y, part.size.z, tileStuds);
        return g;
      default:
        g = new THREE.BoxGeometry(part.size.x, part.size.y, part.size.z);
        if (materialDef.textureSet) applyBoxFaceUVs(g as THREE.BoxGeometry, part.size.x, part.size.y, part.size.z, tileStuds);
        return g;
    }
  }, [part.type, part.size.x, part.size.y, part.size.z, materialDef.textureSet, tileStuds]);

  // Fix 1: Dispose geometry on unmount or change
  useEffect(() => {
    return () => {
      if (geometry) geometry.dispose();
    };
  }, [geometry]);

  // Memoize colors to avoid per-frame allocation (Fix 6)
  const partColor = useMemo(() => new THREE.Color(part.color), [part.color]);
  // pass 18: Neon (emissiveMatchesColor) glows in the part's own colour, not
  // the fixed #FF4444 red - so a blue Neon part glows blue. Other emissive
  // materials (none currently) fall back to the material's emissive field.
  const emissiveColor = useMemo(() => {
    if (materialDef.emissiveMatchesColor) return partColor;
    return materialDef.emissive ? new THREE.Color(materialDef.emissive) : new THREE.Color(0x000000);
  }, [materialDef.emissiveMatchesColor, materialDef.emissive, partColor]);
  const selectionColor = useMemo(() => new THREE.Color('#818cf8'), []);
  const groupModeColor = useMemo(() => new THREE.Color('#c084fc'), []); // Purple for group mode

  // pass 13 (perf): only flag the material transparent when it actually is.
  // Opaque parts (transparency 0 + opaque material) skip the per-frame
  // back-to-front sort three.js otherwise runs for every transparent object.
  const opacity = useMemo(
    () => (1 - part.transparency) * (materialDef.opacity ?? 1),
    [part.transparency, materialDef.opacity]
  );
  const isTransparent = opacity < 0.999;

  // Texture repeat: box-like parts keep repeat (1,1) because applyBoxFaceUVs
  // bakes the per-face tiling into the UVs; spheres/cylinders tile via the
  // texture's repeat using the same tile-studs size as the box path.
  const textureRepeat = useMemo(() => {
    if (!materialDef.textureSet) return { x: 1, y: 1 };
    if (isBoxLike) return { x: 1, y: 1 };
    const longest = Math.max(part.size.x, part.size.y, part.size.z);
    const r = Math.max(1, longest / tileStuds);
    return { x: r, y: r };
  }, [materialDef.textureSet, isBoxLike, part.size.x, part.size.y, part.size.z, tileStuds]);
  // pass 19: every textured material binds the albedo (the owner's fix for
  // "barely visible" textures - render the albedo over a white base instead
  // of dropping it). The material's default colour is #ffffff so white ×
  // albedoRGB = the natural texture colour; the part colour picker tints.
  const useAlbedo = !!materialDef.textureSet;

  // Memoize edgesGeometry for selection highlight
  const edgesGeometry = useMemo(() => (isSelected || isGroupModeHighlighted) ? new THREE.EdgesGeometry(geometry) : null, [isSelected, isGroupModeHighlighted, geometry]);
  useEffect(() => {
    return () => {
      if (edgesGeometry) edgesGeometry.dispose();
    };
  }, [edgesGeometry]);

  // Register mesh ref for transform controls (one-time via callback ref)
  const setMeshRef = useCallback((mesh: THREE.Mesh | null) => {
    if (mesh) {
      (meshRef as React.MutableRefObject<THREE.Mesh | null>).current = mesh;
      registerMeshRef(part.id, mesh);
      // v1.3: the CharacterRoot part is gone (its old raycast-disable
      // special case was deleted with it).
    }
  }, [part.id]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      registerMeshRef(part.id, null);
    };
  }, [part.id]);

  const handlePointerDown = useCallback((e: ThreeEvent<PointerEvent>) => {
    if (isPlaying) {
      // In play mode, fire WeildCode click event.
      // v1.1: in SERVER-AUTHORITATIVE multiplayer the request goes to the
      // gamehost - its rules engine fires on_click for everyone. Locally
      // it stays singleplayer behavior (fire directly).
      e.stopPropagation();
      if (useStudioStore.getState().netcode.mode === 'server') {
        reportClick(part.id);
        // v7.4: the local WeLua runtime also hears the click (player-local
        // handlers run instantly; world handlers are gated to the host).
        weluRuntime.handleClick(part.id);
      } else {
        weildCodeEngine.handleClick(part.id);
        weluRuntime.handleClick(part.id);
      }
      return;
    }
    // v1.0.2: a press on a gizmo handle (move arrows, rotate rings, scale
    // box, resize faces) must never change the selection - the pointer ray
    // used to pass straight through the gizmo onto whatever part was behind
    // it and steal the selection mid-grab.
    if (pointerPressTargetsGizmo(e.ray)) {
      e.stopPropagation();
      return;
    }
    e.stopPropagation();

    // v1.2.1 (user request): CanSelect property - when true this part is
    // ONLY selectable from the Explorer tab, never in the 3D viewport.
    if (part.canSelectViewport) return;

    // v1.2.1 (user request): Free hand tool - selecting / interacting with
    // parts via the 3D viewport is disabled entirely. The pointer down is
    // swallowed so NOTHING is selected, moved or clicked. (Explorer-tab
    // selection still works.)
    if (useStudioStore.getState().activeTool === 'FreeHand') return;

    // pass 14: the old "click the baseplate to place a part" special-case is
    // gone (the baseplate is a plain Block now, selected like any other).
    if (activeTool === 'Group') {
      // In group mode, toggle part in/out of group selection
      const { groupModeIds, setGroupModeIds } = useStudioStore.getState();
      if (groupModeIds.includes(part.id)) {
        setGroupModeIds(groupModeIds.filter((id: string) => id !== part.id));
      } else {
        setGroupModeIds([...groupModeIds, part.id]);
      }
      return;
    }
    if (activeTool === 'Union') {
      // In Union mode, toggle part in/out of the union selection - same UX as Group.
      const { unionModeIds, setUnionModeIds } = useStudioStore.getState();
      if (unionModeIds.includes(part.id)) {
        setUnionModeIds(unionModeIds.filter((id: string) => id !== part.id));
      } else {
        setUnionModeIds([...unionModeIds, part.id]);
      }
      return;
    }
    if (activeTool === 'Delete') {
      // Delete tool: click to immediately remove the object
      removeObject(part.id);
      return;
    }
    // Select the part but do NOT auto-switch tool mode.
    // v13.8: Ctrl-click AND Shift-click both multi-select (ctrl is what
    // every other editor uses; shift stays for muscle memory).
    // NOTE: this handler is bound to onPointerDown ONLY - it used to be on
    // onClick too, which made every LEFT click fire TWICE (pointerdown +
    // click). That broke "when clicked" rules (double trigger) and made
    // shift-click toggle a part into the selection and straight back out.
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      selectObject(part.id, true);
    } else {
      selectObject(part.id, false);
    }
  }, [part, activeTool, isPlaying, addPart, updateObject, setActiveTool, selectObject, removeObject]);

  // v1.0.2: double-clicking a selected part deselects it (and toggles it
  // out of a multi-selection, same as shift-click does).
  const handleDoubleClick = useCallback((e: ThreeEvent<MouseEvent>) => {
    if (isPlaying) return;
    e.stopPropagation();
    if (useStudioStore.getState().selectedIds.includes(part.id)) {
      selectObject(part.id, true);
    }
  }, [isPlaying, part.id, selectObject]);

  const enabledEffects = (part.effects || []).filter(e => e.enabled);

  // Compute visual scale for shapes that use unit geometry (Sphere, Cylinder).
  // Block, Wedge, and Spawn embed size in the geometry directly, so their scale is (1,1,1).
  const visualScale = useMemo(() => {
    switch (part.type) {
      case 'Sphere':
        return [part.size.x, part.size.y, part.size.z] as [number, number, number];
      case 'Cylinder':
        return [part.size.x, part.size.y, part.size.z] as [number, number, number];
      default:
        return [1, 1, 1] as [number, number, number];
    }
  }, [part.type, part.size.x, part.size.y, part.size.z]);

  // Spawn points: the SpawnMarker IS the spawn point object - a tiny custom
  // glowing disc + ring + particles, NOT a square block. pass 17 briefly
  // rendered a textured block underneath; the owner reverted that decision,
  // so this is back to the original (marker-only) spawn visual. Textures do
  // NOT apply to spawn points. An invisible mesh at the part's full size
  // provides the click/gizmo target so the marker never steals the raycast.
  if (part.isSpawnPoint) {
    const markerScale = Math.max(part.size.x, part.size.z) / 3;
    return (
      <>
        {/* Invisible mesh for TransformControls ref - provides the attachment point
            for move/rotate/scale gizmos without adding a visible block. */}
        <mesh
          ref={setMeshRef}
          position={[part.position.x, part.position.y, part.position.z]}
          rotation={[part.rotation.x * Math.PI / 180, part.rotation.y * Math.PI / 180, part.rotation.z * Math.PI / 180]}
          scale={[part.size.x, part.size.y, part.size.z]}
          onPointerDown={handlePointerDown}
          onDoubleClick={handleDoubleClick}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshBasicMaterial visible={false} />
        </mesh>
        {/* SpawnMarker - THE spawn point visual. Scaled by part.size, uses part.color
            and part.transparency so tools work directly on the spawn point itself. */}
        <group
          position={[part.position.x, part.position.y, part.position.z]}
          scale={[markerScale, markerScale, markerScale]}
        >
          <SpawnMarker color={part.color} transparency={part.transparency} />
          {/* Selection highlight ring */}
          {isSelected && (
            <mesh position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[1.7, 2.0, 24]} />
              <meshBasicMaterial color={selectionColor} transparent opacity={0.7} side={THREE.DoubleSide} />
            </mesh>
          )}
        </group>
        {/* Effects on spawn point */}
        {enabledEffects.length > 0 && (
          <group position={[part.position.x, part.position.y, part.position.z]}>
            {enabledEffects.map((effect) => (
              <PartEffectVisual key={effect.id} effect={effect} partSize={part.size} />
            ))}
          </group>
        )}
      </>
    );
  }

  // pass 17: PBR textures (cobblestone, rusted metal, wood planks, brick,
  // grass, sand) load lazily from /textures/<set>/ via useLoader inside
  // <Suspense> - they never run at build time, so the Vercel prerender is
  // safe. The Wireframe material now renders via a baked baseplate-grid
  // texture (wireframe_grid) instead of the pass-16 `wireframe` flag (which
  // drew triangle outlines, not a grid). Surface materials drop the albedo
  // so the part's `color` tints the surface; the Wireframe material keeps
  // it (the albedo IS the grid).

  return (
    <mesh
      ref={setMeshRef}
      position={[part.position.x, part.position.y, part.position.z]}
      rotation={[part.rotation.x * Math.PI / 180, part.rotation.y * Math.PI / 180, part.rotation.z * Math.PI / 180]}
      scale={visualScale}
      geometry={geometry}
      onPointerDown={handlePointerDown}
      onDoubleClick={handleDoubleClick}
      castShadow
      receiveShadow
      // pass 13 (perf): explicit frustum culling (on by default, but pinning it
      // guarantees the renderer skips parts entirely outside the view frustum -
      // a whole back wall of blocks the camera can't see is dropped per-frame).
      frustumCulled
    >
      {/* v7.5: UI part text label (Button/Sign/Panel - or any part with a
          label). Children of this mesh live in part-size space, so the
          label planes are sized straight from part.size. */}
      {part.label ? <PartLabelMesh label={part.label} size={part.size} /> : null}
      {materialDef.textureSet ? (
        // PBR-textured material. Suspense lets the part pop in flat-coloured
        // (the fallback below) while its normal/roughness (and albedo for the
        // wireframe grid) stream from Vercel's edge CDN, then swap in once
        // useLoader resolves. The hook lives in TexturedPartMaterial so it is
        // always called unconditionally.
        <Suspense fallback={
          <meshStandardMaterial
            // pass 22 (white-flash fix): the fallback uses the part's OWN
            // colour while its texture streams. The pass-19 white fallback
            // made the freshly created Baseplate (#397941 green, Wireframe
            // material) render as a WHITE plate for the first split second
            // on studio load. The part colour is strictly closer for every
            // case: the final material tints the SAME colour through
            // (Wireframe: green plate + darker-green grid; PBR surfaces:
            // colour × albedo), so the fallback already looks like the
            // part and the maps then add detail with no colour jump.
            color={partColor}
            roughness={materialDef.roughness * (1 - part.reflectance * 0.8)}
            metalness={Math.min(1, materialDef.metalness + part.reflectance * 0.8)}
            transparent={isTransparent}
            opacity={opacity}
            emissive={emissiveColor}
            emissiveIntensity={materialDef.emissiveIntensity ?? 0}
          />
        }>
          <TexturedPartMaterial
            textureSet={materialDef.textureSet}
            repeatX={textureRepeat.x}
            repeatY={textureRepeat.y}
            useAlbedo={useAlbedo}
            color={partColor}
            roughness={materialDef.roughness * (1 - part.reflectance * 0.8)}
            metalness={Math.min(1, materialDef.metalness + part.reflectance * 0.8)}
            transparent={isTransparent}
            opacity={opacity}
            emissive={emissiveColor}
            emissiveIntensity={materialDef.emissiveIntensity ?? 0}
          />
        </Suspense>
      ) : (
        <meshStandardMaterial
          color={partColor}
          roughness={materialDef.roughness * (1 - part.reflectance * 0.8)}
          metalness={Math.min(1, materialDef.metalness + part.reflectance * 0.8)}
          // pass 13 (perf): only set `transparent` when the part is actually
          // semi-opaque. The old always-on flag forced three.js to sort every
          // part back-to-top every frame (expensive at 30-40+ parts) even
          // when fully opaque. Opaque parts now take the fast z-buffer path.
          transparent={isTransparent}
          opacity={opacity}
          emissive={emissiveColor}
          emissiveIntensity={materialDef.emissiveIntensity ?? 0}
        />
      )}
      {(isSelected || isGroupModeHighlighted) && edgesGeometry && (
        <lineSegments>
          <primitive object={edgesGeometry} attach="geometry" />
          <lineBasicMaterial color={isGroupModeHighlighted && !isSelected ? groupModeColor : selectionColor} linewidth={2} />
        </lineSegments>
      )}
      {/* Render effects on this part */}
      {enabledEffects.length > 0 && (
        <group>
          {enabledEffects.map((effect) => (
            <PartEffectVisual key={effect.id} effect={effect} partSize={part.size} />
          ))}
        </group>
      )}
    </mesh>
  );
}

// Effect Visuals (Enhanced)

// Individual flickering flame cone
function FireCone({ effectSize, color, index }: { effectSize: number; color: string; index: number }) {
  const meshRef = useRef<THREE.Mesh>(null);
  // Each cone has a unique speed/phase offset so they flicker independently
  const speeds = [8, 11, 14];
  const phases = [0, 2.1, 4.3];
  const scales = [1.0, 0.85, 0.7];
  const yOffsets = [0, 0.08, 0.16];
  const radii = [0.22, 0.28, 0.18];
  const heights = [0.9, 0.7, 1.1];

  useFrame((state) => {
    if (!meshRef.current) return;
    const t = state.clock.elapsedTime;
    const speed = speeds[index];
    const phase = phases[index];
    const s = scales[index];
    const flicker = s * (1 + Math.sin(t * speed + phase) * 0.2 + Math.sin(t * speed * 1.7 + phase) * 0.1);
    meshRef.current.scale.set(flicker, flicker * (1 + Math.sin(t * speed * 0.8 + phase) * 0.25), flicker);
    // Slight x/z jitter per cone
    meshRef.current.position.x = Math.sin(t * speed * 0.5 + phase) * 0.03 * effectSize;
    meshRef.current.position.z = Math.cos(t * speed * 0.6 + phase) * 0.03 * effectSize;
  });

  return (
    <mesh ref={meshRef} position={[0, yOffsets[index] * effectSize, 0]}>
      <coneGeometry args={[radii[index] * effectSize, heights[index] * effectSize, 8]} />
      <meshStandardMaterial
        color={color}
        emissive={color}
        emissiveIntensity={2.5 - index * 0.5}
        transparent
        opacity={0.85 - index * 0.1}
      />
    </mesh>
  );
}

// Individual spark particle that floats upward and fades
function FireSpark({ effectSize, color, index }: { effectSize: number; color: string; index: number }) {
  const meshRef = useRef<THREE.Mesh>(null);
  const phaseOffset = index * 1.3; // stagger sparks
  const cycleDuration = 1.8; // seconds for one rise cycle

  useFrame((state) => {
    if (!meshRef.current) return;
    const t = state.clock.elapsedTime;
    const cycle = ((t + phaseOffset) % cycleDuration) / cycleDuration; // 0..1 progress

    // Rise upward
    meshRef.current.position.y = cycle * effectSize * 1.5;
    // Small x/z drift
    meshRef.current.position.x = Math.sin(t * 3 + phaseOffset * 2) * 0.05 * effectSize;
    meshRef.current.position.z = Math.cos(t * 4 + phaseOffset * 2) * 0.05 * effectSize;
    // Fade out as rising
    const mat = meshRef.current.material as THREE.MeshStandardMaterial;
    mat.opacity = (1 - cycle) * 0.9;
    // Shrink as fading
    const s = (1 - cycle) * 0.5 + 0.2;
    meshRef.current.scale.set(s, s, s);
  });

  return (
    <mesh ref={meshRef} position={[0, 0, 0]}>
      <sphereGeometry args={[effectSize * 0.06, 4, 4]} />
      <meshStandardMaterial
        color="#ffcc00"
        emissive={color}
        emissiveIntensity={4}
        transparent
        opacity={0.9}
      />
    </mesh>
  );
}

// Individual smoke puff that rises, expands, and fades
function SmokePuff({ effectSize, color, baseOpacity, index }: { effectSize: number; color: string; baseOpacity: number; index: number }) {
  const meshRef = useRef<THREE.Mesh>(null);
  const phaseOffset = index * 1.5; // stagger puffs
  const cycleDuration = 4.0; // seconds for one rise cycle
  const xDrift = (index - 1.5) * 0.15; // slight horizontal spread per puff
  const zDrift = ((index % 2) - 0.5) * 0.2;

  useFrame((state) => {
    if (!meshRef.current) return;
    const t = state.clock.elapsedTime;
    const cycle = ((t * 0.5 + phaseOffset) % cycleDuration) / cycleDuration; // 0..1 progress

    // Rise upward
    meshRef.current.position.y = cycle * effectSize * 2.5 + effectSize * 0.3;
    // Drift sideways
    meshRef.current.position.x = xDrift + Math.sin(t * 0.3 + phaseOffset) * 0.1;
    meshRef.current.position.z = zDrift + Math.cos(t * 0.25 + phaseOffset) * 0.1;
    // Expand as rising
    const s = 0.6 + cycle * 0.8;
    meshRef.current.scale.set(s, s, s);
    // Fade out as rising
    const mat = meshRef.current.material as THREE.MeshStandardMaterial;
    mat.opacity = baseOpacity * (1 - cycle * 0.8);
    // Slow rotation
    meshRef.current.rotation.y = t * 0.2 + phaseOffset;
    meshRef.current.rotation.x = Math.sin(t * 0.15 + phaseOffset) * 0.1;
  });

  return (
    <mesh ref={meshRef}>
      <sphereGeometry args={[effectSize * 0.5, 8, 8]} />
      <meshStandardMaterial
        color={color}
        transparent
        opacity={baseOpacity}
        roughness={1}
        metalness={0}
      />
    </mesh>
  );
}

// Individual orbiting particle around light source
function PartEffectVisual({ effect, partSize }: { effect: PartEffect; partSize: { x: number; y: number; z: number } }) {
  const groupRef = useRef<THREE.Group>(null);
  const lightRef = useRef<THREE.PointLight>(null);
  const innerGlowRef = useRef<THREE.Mesh>(null);

  const effectSize = Math.max(0.1, effect.size);

  // Fire effect colors derived from user settings
  const fireColor = effect.color || '#ff6600';
  const fireColorBright = '#ffaa00';
  const fireColorHot = '#ffff66';

  // Smoke color - desaturated version of user color
  const smokeColor = effect.color || '#888888';

  // Light color
  const lightColor = effect.color || '#ffffff';

  useFrame((state) => {
    const time = state.clock.elapsedTime;

    if (effect.type === 'Fire') {
      // Group jitter for organic movement
      if (groupRef.current) {
        groupRef.current.position.x = Math.sin(time * 5) * 0.02;
        groupRef.current.position.z = Math.cos(time * 7) * 0.02;
      }
      // Inner glow pulsing
      if (innerGlowRef.current) {
        const pulse = 1 + Math.sin(time * 6) * 0.15 + Math.sin(time * 10) * 0.08;
        innerGlowRef.current.scale.set(pulse, pulse * 1.2, pulse);
        const mat = innerGlowRef.current.material as THREE.MeshStandardMaterial;
        mat.opacity = 0.6 + Math.sin(time * 8) * 0.15;
      }
      // Dramatic light flicker
      if (lightRef.current) {
        const baseIntensity = effect.brightness ?? 2;
        lightRef.current.intensity = baseIntensity * (
          0.7 +
          Math.sin(time * 8) * 0.2 +
          Math.sin(time * 13) * 0.1 +
          Math.sin(time * 21) * 0.08 +
          Math.sin(time * 34) * 0.05
        );
      }
    }

    if (effect.type === 'Light') {
      // Light intensity subtle variation
      if (lightRef.current) {
        const baseIntensity = effect.brightness ?? 3;
        lightRef.current.intensity = baseIntensity * (0.95 + Math.sin(time * 2) * 0.05);
      }
    }
  });

  if (effect.type === 'Fire') {
    return (
      <group ref={groupRef} position={[0, partSize.y / 2 + effectSize * 0.5, 0]}>
        {/* Core flame: 3 overlapping cones that flicker independently */}
        <FireCone effectSize={effectSize} color={fireColorHot} index={0} />
        <FireCone effectSize={effectSize} color={fireColorBright} index={1} />
        <FireCone effectSize={effectSize} color={fireColor} index={2} />

        {/* Inner glow: bright emissive sphere with pulsing opacity */}
        <mesh ref={innerGlowRef} position={[0, effectSize * 0.1, 0]}>
          <sphereGeometry args={[effectSize * 0.25, 8, 8]} />
          <meshStandardMaterial
            color={fireColorBright}
            emissive={fireColor}
            emissiveIntensity={4}
            transparent
            opacity={0.6}
          />
        </mesh>

        {/* Outer glow: larger, more transparent ambient sphere */}
        <mesh position={[0, effectSize * 0.15, 0]} scale={[1.6, 2.0, 1.6]}>
          <sphereGeometry args={[effectSize * 0.3, 8, 8]} />
          <meshStandardMaterial
            color={'#ff3300'}
            emissive={'#ff2200'}
            emissiveIntensity={1}
            transparent
            opacity={0.15}
          />
        </mesh>

        {/* Spark particles: 5 tiny spheres that float upward and fade */}
        {[0, 1, 2, 3, 4].map((i) => (
          <FireSpark key={i} effectSize={effectSize} color={fireColor} index={i} />
        ))}

        {/* Point light with dramatic flicker (v13.6: decay=1 for a natural,
            even spread across the range instead of the square-law falloff) */}
        <pointLight
          ref={lightRef}
          color={fireColor}
          intensity={effect.brightness ?? 2}
          distance={effect.range ?? 10}
          decay={1}
          position={[0, effectSize * 0.4, 0]}
        />
      </group>
    );
  }

  if (effect.type === 'Smoke') {
    const baseOpacity = effect.opacity ?? 0.3;
    return (
      <group position={[0, partSize.y / 2, 0]}>
        {/* Multiple smoke puffs: 4 spheres at different heights that drift and expand */}
        {[0, 1, 2, 3].map((i) => (
          <SmokePuff key={i} effectSize={effectSize} color={smokeColor} baseOpacity={baseOpacity} index={i} />
        ))}
      </group>
    );
  }

  if (effect.type === 'Light') {
    const effectRange = effect.range ?? 15;
    return (
      // v13.6 FIX: the light now sits at the part's CENTER and spreads
      // equally in every direction. Two things were wrong before:
      //   1. decay was left at three.js' physically-based default (2), where
      //      brightness collapses with the SQUARE of distance - a "3" light
      //      was nearly invisible 2-3 units away and then cut off hard at
      //      its range. decay=1 gives a natural, even falloff across the
      //      whole range (like classic building games' PointLight).
      //   2. the light hovered at part-top + 0.5 - for parts embedded in
      //      walls/ceilings that meant the light leaked onto one side only.
      <group position={[0, 0, 0]}>
        <pointLight
          ref={lightRef}
          color={lightColor}
          intensity={effect.brightness ?? 3}
          distance={effectRange}
          decay={1}
        />

        {/* Tiny indicator dot so you can see where the light source is in the editor */}
        <mesh>
          <sphereGeometry args={[0.08, 8, 8]} />
          <meshStandardMaterial
            color={lightColor}
            emissive={lightColor}
            emissiveIntensity={1}
            transparent
            opacity={0.6}
          />
        </mesh>
      </group>
    );
  }

  return null;
}

// Wedge Geometry (WeildBuild triangular prism)
// A wedge: front face is full height at z=+hd, back edge is zero height at z=-hd
// Slope ramps from top-front down to bottom-back

// pass 21: planar per-face UVs for custom (non-Box) geometries. The wedge
// used to set ONLY positions - no `uv` attribute at all - so any textured
// material sampled a single texel and every Wedge rendered as a flat colour
// ("the wedge object doesn't get any kind of materials"). This walks the
// non-indexed triangles, derives each face's plane from its normal, and
// maps the two in-plane world axes to UV / tile - the same world-unit
// tiling applyBoxFaceUVs gives a Block, so a Wedge's texture matches the
// blocks next to it (no stretching, no seams: UVs come from absolute
// local positions, not per-triangle minimums).
function applyPlanarFaceUVs(g: THREE.BufferGeometry, sx: number, sy: number, sz: number, tile: number) {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const count = pos.count;
  if (count === 0 || !tile) return;
  const uvs = new Float32Array(count * 2);
  const hw = sx / 2, hh = sy / 2, hd = sz / 2;
  // Scratch for the face normal.
  let ax = 0, ay = 0, az = 0, bx = 0, by = 0, bz = 0;
  for (let i = 0; i < count; i += 3) {
    ax = pos.getX(i + 1) - pos.getX(i);
    ay = pos.getY(i + 1) - pos.getY(i);
    az = pos.getZ(i + 1) - pos.getZ(i);
    bx = pos.getX(i + 2) - pos.getX(i);
    by = pos.getY(i + 2) - pos.getY(i);
    bz = pos.getZ(i + 2) - pos.getZ(i);
    // Face normal = cross(edge1, edge2); pick the dominant axis to decide
    // which two local axes span the face.
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const anx = Math.abs(nx), any = Math.abs(ny), anz = Math.abs(nz);
    for (let j = 0; j < 3; j++) {
      const vi = i + j;
      const x = pos.getX(vi), y = pos.getY(vi), z = pos.getZ(vi);
      let u = 0, v = 0;
      if (anx >= any && anx >= anz) {
        // +/-X face: spanned by Z (u) and Y (v).
        u = (z + hd) / tile; v = (y + hh) / tile;
      } else if (any >= anz) {
        // +/-Y face: spanned by X (u) and Z (v).
        u = (x + hw) / tile; v = (z + hd) / tile;
      } else {
        // +/-Z face: spanned by X (u) and Y (v).
        u = (x + hw) / tile; v = (y + hh) / tile;
      }
      uvs[vi * 2] = u;
      uvs[vi * 2 + 1] = v;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

function createWedgeGeometry(size: { x: number; y: number; z: number }, tileStuds = 1, textured = false): THREE.BufferGeometry {
  const hw = size.x / 2, hh = size.y / 2, hd = size.z / 2;

  // 6 unique positions
  const p0 = [-hw, -hh,  hd]; // bottom-front-left
  const p1 = [ hw, -hh,  hd]; // bottom-front-right
  const p2 = [ hw,  hh,  hd]; // top-front-right
  const p3 = [-hw,  hh,  hd]; // top-front-left
  const p4 = [-hw, -hh, -hd]; // bottom-back-left
  const p5 = [ hw, -hh, -hd]; // bottom-back-right

  // Non-indexed geometry with correct per-face winding (CCW = outward normal)
  // Each face is duplicated so normals are sharp (no averaging artifacts)
  const verts: number[] = [
    // Front face (2 tris, normal +Z)
    ...p0, ...p1, ...p2,
    ...p0, ...p2, ...p3,
    // Bottom face (2 tris, normal -Y)
    ...p0, ...p5, ...p1,
    ...p0, ...p4, ...p5,
    // Left face (1 tri, normal -X)
    ...p4, ...p0, ...p3,
    // Right face (1 tri, normal +X)
    ...p2, ...p1, ...p5,
    // Slope face (2 tris, normal up-and-back)
    ...p3, ...p2, ...p5,
    ...p3, ...p5, ...p4,
  ];

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geometry.computeVertexNormals();
  // pass 21: world-unit UVs so a textured Wedge actually shows its material
  // (see applyPlanarFaceUVs above). Flat materials ignore UVs, so applying
  // them unconditionally is safe - but only textured parts need them.
  if (textured) applyPlanarFaceUVs(geometry, size.x, size.y, size.z, tileStuds);
  return geometry;
}

// Transform Controls (properly working gizmo for all modes + multi-select)

function SelectedTransformControls({ orbitControlsRef }: { orbitControlsRef: React.MutableRefObject<any> }) {
  const selectedIds = useStudioStore((s) => s.selectedIds);
  const activeTool = useStudioStore((s) => s.activeTool);
  const playState = useStudioStore((s) => s.playState);
  const simulationState = useStudioStore((s) => s.simulationState);
  const snapToGrid = useStudioStore((s) => s.snapToGrid);
  const gridSize = useStudioStore((s) => s.gridSize);
  const updateObject = useStudioStore((s) => s.updateObject);
  const controlsRef = useRef<any>(null);
  const isDraggingRef = useRef(false);
  const dragStartRef = useRef<Map<string, { position: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number }; size: { x: number; y: number; z: number } }>>(new Map());

  // v1.1: GROUP transform path (Roblox-style grouping)
  // When a group (StudioModel) is selected, the gizmo attaches to a VIRTUAL
  // ANCHOR Object3D parked at the group's bounding-box center instead of the
  // first child's real mesh (the old approach teleported that mesh to the
  // group center, visibly ripping it out of the model). The anchor's drag is
  // converted into pivot math over all leaf parts, so the group behaves as
  // ONE rigid object:
  //   - Move:    every leaf gets the same world-space delta.
  //   - Rotate:  every leaf ORBITS the pivot (position AND orientation).
  //   - Scale:   sizes and pivot-relative positions scale per axis.
  // Character parts inside groups convert through the live rig transform
  // (world = rigPos + rigQ * local, exactly how CharacterPartsRenderer
  // composes them). All writes go through transformPartsBulk - ONE atomic
  // store write per frame, so big models stay live-draggable at 60 fps.
  const groupAnchorRef = useRef<THREE.Object3D | null>(null);
  const groupStartRef = useRef<{
    pivot: THREE.Vector3;
    anchorPos: THREE.Vector3;
    anchorQuat: THREE.Quaternion;
    boundsSize: THREE.Vector3;
    rigPos: THREE.Vector3;
    rigQuatInv: THREE.Quaternion;
    leaves: Array<{
      id: string;
      isChar: boolean;
      storedPos: THREE.Vector3;   // rig-local for char parts, world otherwise
      worldPos: THREE.Vector3;   // always world space
      worldQuat: THREE.Quaternion;
      size: THREE.Vector3;
    }>;
  } | null>(null);

  // Camera reference for computing scale anchor direction
  const { camera, scene } = useThree();

  // Scale anchor signs: per-axis, +1 anchors the negative face, -1 anchors
  // the positive face. Computed at drag-start based on camera position so
  // the face AWAY from the camera stays fixed (the visible face moves).
  const scaleAnchorSignRef = useRef<{ x: number; y: number; z: number }>({ x: 1, y: 1, z: 1 });

  // Force re-render to pick up mesh refs and tool changes
  const [forceUpdateKey, forceUpdate] = useState(0);

  // Get all selected parts - expand groups to their leaf parts so we can
  // transform them all together as if they were one object.
  const selectedParts = useMemo(() => {
    const state = useStudioStore.getState();
    const parts: StudioPart[] = [];
    selectedIds.forEach((id) => {
      const obj = state.objects.get(id);
      if (obj && isPart(obj)) {
        parts.push(obj);
      } else if (obj && !isPart(obj) && 'children' in obj) {
        // It's a group (StudioModel) - expand to all leaf parts
        const leafIds = collectLeafPartIds(state.objects, id);
        leafIds.forEach(leafId => {
          const leaf = state.objects.get(leafId);
          if (leaf && isPart(leaf)) parts.push(leaf);
        });
      }
    });
    return parts;
  }, [selectedIds, forceUpdateKey]);

  // Primary part for gizmo position. If we have a group selected,
  // we create a virtual anchor at the group's center instead.
  const isGroupSelection = useMemo(() => {
    const state = useStudioStore.getState();
    return selectedIds.some(id => {
      const obj = state.objects.get(id);
      return obj && !isPart(obj) && 'children' in obj;
    });
  }, [selectedIds, forceUpdateKey]);

  const primaryPart = selectedParts.length > 0 ? selectedParts[0] : null;

  // Determine gizmo mode based on active tool - Move/Rotate/Scale all use TransformControls.
  const mode = activeTool === 'Rotate' ? 'rotate' : activeTool === 'Scale' ? 'scale' : 'translate';

  // v1.1: the virtual anchor Object3D for group selections. Created fresh per
  // group-selection, added to the scene below so TransformControls can own it.
  const groupAnchor = useMemo(() => {
    if (!isGroupSelection) return null;
    const anchor = new THREE.Object3D();
    anchor.name = '__wb_group_gizmo_anchor';
    return anchor;
  }, [isGroupSelection]);
  // Publish the anchor into a ref for the drag callbacks (effects only - the
  // React compiler forbids ref writes during render).
  useEffect(() => {
    groupAnchorRef.current = groupAnchor;
    return () => { if (!groupAnchor) groupAnchorRef.current = null; };
  }, [groupAnchor]);

  // Keep the anchor in the scene graph (invisible - it only drives the gizmo).
  useEffect(() => {
    if (!groupAnchor) return;
    scene.add(groupAnchor);
    return () => { scene.remove(groupAnchor); };
  }, [groupAnchor, scene]);

  // Get the actual Three.js mesh for the primary selected part.
  // For group selections, the gizmo drives the VIRTUAL ANCHOR instead.
  const targetObject = groupAnchor ?? (primaryPart ? getRegisteredMesh(primaryPart.id) ?? null : null);

  // Group selection flag, ref-flavored for use inside drag callbacks.
  const isGroupSelectionRef = useRef(isGroupSelection);
  useEffect(() => { isGroupSelectionRef.current = isGroupSelection; }, [isGroupSelection]);

  // Use stable refs for the callbacks
  const updateObjectRef = useRef(updateObject);
  const selectedPartsRef = useRef(selectedParts);
  const selectedIdsRef = useRef(selectedIds);
  const primaryPartRef = useRef(primaryPart);
  const modeRef = useRef(mode);
  const snapToGridRef = useRef(snapToGrid);
  const gridSizeRef = useRef(gridSize);
  // v1.1 (user request): snapInvert is set when G is held during a drag.
  // The effective snap state is snapToGrid XOR snapInvert; the drag
  // handlers below consult snapToGridRef.current, so we keep this ref
  // updated to the EFFECTIVE state (already XORed). This way pressing G
  // mid-drag immediately flips the snapping behavior without restarting
  // the drag.
  const snapInvert = useStudioStore((s) => s.snapInvert);
  useEffect(() => {
    snapToGridRef.current = snapToGrid !== snapInvert;
  }, [snapToGrid, snapInvert]);

  // Keep refs in sync
  useEffect(() => {
    updateObjectRef.current = updateObject;
    selectedPartsRef.current = selectedParts;
    selectedIdsRef.current = selectedIds;
    primaryPartRef.current = primaryPart;
    modeRef.current = mode;
    // v1.1: snapToGridRef is updated above (after XOR with snapInvert) so
    // the drag handlers always read the EFFECTIVE snap state. We don't
    // overwrite it here.
    gridSizeRef.current = gridSize;
  });

  // Wait for mesh ref to become available.
  // v13.4 FIX: the old version gave up after 200 ms (20 retries x 10 ms). On
  // big maps (city: 5,801 parts) meshes mount progressively over seconds, so
  // selecting a part right after load left the Move/Rotate gizmo MISSING -
  // "the tool sometimes doesn't work at all". Now we keep polling (cheap,
  // 5 Hz) for as long as the part is selected, and stop as soon as the mesh
  // registers or the selection changes.
  useEffect(() => {
    // v1.1: groups attach to the virtual anchor - no mesh registration to wait for.
    if (isGroupSelection) return;
    if (primaryPart && !getRegisteredMesh(primaryPart.id)) {
      const interval = setInterval(() => {
        if (getRegisteredMesh(primaryPart.id)) {
          clearInterval(interval);
          forceUpdate(n => n + 1);
        }
      }, 100);
      return () => clearInterval(interval);
    }
  }, [primaryPart, forceUpdateKey, isGroupSelection]);

  // Subscribe to store changes to force re-render when selection, tool, or the
  // object STRUCTURE changes. v13.6: position/rotation/size-only writes (gizmo
  // drags, physics) no longer re-render this wrapper - that was a per-frame
  // re-render for nothing during every drag.
  useEffect(() => {
    const unsub = useStudioStore.subscribe(
      (state, prevState) => {
        if (
          state.selectedIds !== prevState.selectedIds ||
          state.activeTool !== prevState.activeTool ||
          state.objectsVersion !== prevState.objectsVersion
        ) {
          forceUpdate(n => n + 1);
        }
      }
    );
    return unsub;
  }, []);

  // Sync store position → mesh position when NOT dragging.
  // v1.1: for GROUP selections the gizmo target is the virtual anchor - park
  // it at the group's CURRENT bounds center (the pivot). The old code instead
  // teleported the FIRST CHILD'S REAL MESH to the group center, which visibly
  // ripped that part out of the model for as long as the gizmo was shown.
  // v13.8: character parts are SKIPPED - their gizmo target is a world-space
  // proxy that CharacterPartsRenderer glues to the part every frame. Writing
  // the rig-local store position onto it would teleport the gizmo (that was
  // the "selected part jumps" glitch).
  useEffect(() => {
    if (!targetObject || isDraggingRef.current) return;
    if (isGroupSelection) {
      const state = useStudioStore.getState();
      const leaves: StudioPart[] = [];
      selectedIds.forEach((id) => {
        const obj = state.objects.get(id);
        if (obj && !isPart(obj) && 'children' in obj) {
          collectLeafPartIds(state.objects, id).forEach((leafId) => {
            const leaf = state.objects.get(leafId);
            if (leaf && isPart(leaf)) leaves.push(leaf);
          });
        }
      });
      if (leaves.length > 0) {
        const pivot = computePartsBoundsCenter(leaves);
        targetObject.position.set(pivot.x, pivot.y, pivot.z);
        targetObject.quaternion.identity();
        targetObject.scale.set(1, 1, 1);
      }
      return;
    }
    if (!primaryPart || primaryPart.isCharacterPart) return;
    // For shapes with unit geometry (Sphere, Cylinder), the mesh scale IS the size.
    // For Block/Wedge/Spawn, the geometry embeds the size so scale stays (1,1,1).
    const isScaledType = primaryPart.type === 'Sphere' || primaryPart.type === 'Cylinder';
    if (isScaledType) {
      targetObject.position.set(primaryPart.position.x, primaryPart.position.y, primaryPart.position.z);
      targetObject.rotation.set(
        primaryPart.rotation.x * Math.PI / 180,
        primaryPart.rotation.y * Math.PI / 180,
        primaryPart.rotation.z * Math.PI / 180
      );
      targetObject.scale.set(primaryPart.size.x, primaryPart.size.y, primaryPart.size.z);
    } else {
      targetObject.position.set(primaryPart.position.x, primaryPart.position.y, primaryPart.position.z);
      targetObject.rotation.set(
        primaryPart.rotation.x * Math.PI / 180,
        primaryPart.rotation.y * Math.PI / 180,
        primaryPart.rotation.z * Math.PI / 180
      );
      targetObject.scale.set(1, 1, 1);
    }
  }, [primaryPart, targetObject, isGroupSelection, selectedIds]);

  // Real-time update via onChange/onObjectChange - update primary part in
  // store during drag. For group selections, we apply the delta from the
  // gizmo to ALL parts equally.
  const handleChange = useCallback(() => {
    if (!controlsRef.current || !targetObject) return;
    // Note: we DON'T bail out if isDraggingRef is false here. The
    // onObjectChange event fires BEFORE dragging-changed on the first
    // frame, so bailing would skip the first update. Instead, we check
    // if the controls are actually dragging via the internal property.
    if (!controlsRef.current.dragging && !isDraggingRef.current) return;

    // v1.1: GROUP drag path (virtual anchor + pivot math)
    // The gizmo manipulates the invisible anchor; we convert its transform
    // into per-leaf writes (ONE bulk store write) so the whole group moves /
    // rotates around the pivot / scales as a single rigid object.
    if (isGroupSelectionRef.current) {
      const start = groupStartRef.current;
      // First-frame race: onObjectChange fires BEFORE dragging-changed, so
      // the drag-start capture may not have run yet. Bail (skip the frame)
      // rather than falling through to the single-part path, which would
      // write the ANCHOR's position into the first leaf's store slot.
      if (!start) return;
      const currentMode = modeRef.current;
      const updates: Array<{ id: string; position?: { x: number; y: number; z: number }; rotation?: { x: number; y: number; z: number }; size?: { x: number; y: number; z: number } }> = [];

      if (currentMode === 'translate') {
        // Rigid move: same world delta for every leaf (snapped to the grid
        // as a DELTA, so a group whose center isn't grid-aligned never
        // jumps on the first frame of the drag).
        let dx = targetObject.position.x - start.anchorPos.x;
        let dy = targetObject.position.y - start.anchorPos.y;
        let dz = targetObject.position.z - start.anchorPos.z;
        if (snapToGridRef.current && gridSizeRef.current > 0) {
          const g = gridSizeRef.current;
          dx = Math.round(dx / g) * g;
          dy = Math.round(dy / g) * g;
          dz = Math.round(dz / g) * g;
        }
        for (const leaf of start.leaves) {
          // pass 14: the baseplate is a plain Block now - group moves treat
          // it like every other leaf (no more "infrastructure: never moves").
          if (leaf.isChar) {
            const ld = rigWorldToLocal(dx, dy, dz);
            updates.push({ id: leaf.id, position: { x: leaf.storedPos.x + ld.x, y: leaf.storedPos.y + ld.y, z: leaf.storedPos.z + ld.z } });
          } else {
            updates.push({ id: leaf.id, position: { x: leaf.storedPos.x + dx, y: leaf.storedPos.y + dy, z: leaf.storedPos.z + dz } });
          }
        }
      } else if (currentMode === 'rotate') {
        // Roblox-style model rotation: every leaf ORBITS the group pivot.
        // deltaQ = anchorQuat_now * anchorQuat_start^-1, then
        //   pos'  = pivot + deltaQ * (worldPos_start - pivot)
        //   quat' = deltaQ * quat_start          (world orientation)
        const deltaQuat = targetObject.quaternion.clone().multiply(start.anchorQuat.clone().invert());
        for (const leaf of start.leaves) {
          const rel = leaf.worldPos.clone().sub(start.pivot).applyQuaternion(deltaQuat);
          const newWorld = start.pivot.clone().add(rel);
          const newQuat = deltaQuat.clone().multiply(leaf.worldQuat);
          const e = new THREE.Euler().setFromQuaternion(newQuat, 'XYZ');
          if (leaf.isChar) {
            // world -> rig-local (rig is frozen for the whole drag)
            const local = newWorld.sub(start.rigPos).applyQuaternion(start.rigQuatInv);
            updates.push({ id: leaf.id, position: { x: local.x, y: local.y, z: local.z }, rotation: { x: e.x * 180 / Math.PI, y: e.y * 180 / Math.PI, z: e.z * 180 / Math.PI } });
          } else {
            updates.push({ id: leaf.id, position: { x: newWorld.x, y: newWorld.y, z: newWorld.z }, rotation: { x: e.x * 180 / Math.PI, y: e.y * 180 / Math.PI, z: e.z * 180 / Math.PI } });
          }
        }
      } else if (currentMode === 'scale') {
        // Group resize: per-axis factors from the anchor's scale. Leaf sizes
        // multiply by the factor; positions scale relative to the pivot so
        // the whole model grows/shrinks around its center like Roblox.
        const rawSx = targetObject.scale.x, rawSy = targetObject.scale.y, rawSz = targetObject.scale.z;
        let sx = Number.isFinite(rawSx) && rawSx > 0.01 ? rawSx : 0.01;
        let sy = Number.isFinite(rawSy) && rawSy > 0.01 ? rawSy : 0.01;
        let sz = Number.isFinite(rawSz) && rawSz > 0.01 ? rawSz : 0.01;
        // Grid snap: snap each factor so the group's BOUNDS land on grid
        // multiples (much more intuitive than snapping the raw factor).
        if (snapToGridRef.current && gridSizeRef.current > 0) {
          const g = gridSizeRef.current;
          const snapFactor = (s: number, bounds: number) => {
            if (bounds < 0.001) return s;
            return Math.max(0.01, Math.round((s * bounds) / g) * g / bounds);
          };
          sx = snapFactor(sx, start.boundsSize.x);
          sy = snapFactor(sy, start.boundsSize.y);
          sz = snapFactor(sz, start.boundsSize.z);
        }
        for (const leaf of start.leaves) {
          const rel = leaf.worldPos.clone().sub(start.pivot);
          const newWorld = new THREE.Vector3(
            start.pivot.x + rel.x * sx,
            start.pivot.y + rel.y * sy,
            start.pivot.z + rel.z * sz
          );
          const update: { id: string; position?: { x: number; y: number; z: number }; size?: { x: number; y: number; z: number } } = {
            id: leaf.id,
            size: {
              x: clampPartSizeValue(leaf.size.x * sx),
              y: clampPartSizeValue(leaf.size.y * sy),
              z: clampPartSizeValue(leaf.size.z * sz),
            },
          };
          if (leaf.isChar) {
            const local = newWorld.sub(start.rigPos).applyQuaternion(start.rigQuatInv);
            update.position = { x: local.x, y: local.y, z: local.z };
          } else {
            update.position = { x: newWorld.x, y: newWorld.y, z: newWorld.z };
          }
          updates.push(update);
        }
        // Reset the anchor's visual scale - TransformControls re-applies it
        // from its stored scaleStart on the next pointerMove (same trick the
        // single-part path uses), so this never breaks the drag.
        targetObject.scale.set(1, 1, 1);
      }

      if (updates.length > 0) {
        useStudioStore.getState().transformPartsBulk(updates);
      }
      return;
    }

    const partId = primaryPartRef.current?.id;
    if (!partId) return;

    // pass 14: the "never MOVE the baseplate" guard is DELETED - the
    // baseplate is a plain Block and moves/rotates/scales like every other
    // part (that guard, plus the legacy flag, is what made a repositioned
    // baseplate snap back to the origin when the game ran).
    const currentPart = primaryPartRef.current;

    const currentMode = modeRef.current;
    const updateObj = updateObjectRef.current;
    const startMap = dragStartRef.current;
    let start = startMap.get(partId);

    // Fallback: if drag-start data isn't available yet (e.g. dragging-changed
    // hasn't fired or the listener wasn't attached on first render), populate
    // it from the current part state. This makes the resize tool robust against
    // timing issues that previously caused it to silently no-op.
    if (!start && currentPart) {
      start = {
        position: { ...currentPart.position },
        rotation: { ...currentPart.rotation },
        size: { ...currentPart.size },
      };
      startMap.set(partId, start);
    }

    if (currentMode === 'translate') {
      let x = targetObject.position.x;
      let y = targetObject.position.y;
      let z = targetObject.position.z;
      if (snapToGridRef.current && gridSizeRef.current > 0) {
        const g = gridSizeRef.current;
        x = Math.round(x / g) * g;
        y = Math.round(y / g) * g;
        z = Math.round(z / g) * g;
      }
      const isCharPrimary = !!currentPart?.isCharacterPart;
      if (start) {
        // Compute the delta from start position and apply to all parts.
        // v13.8: the delta lives in WORLD space (the proxy/scene-root space
        // TransformControls manipulates). Character parts store rig-LOCAL
        // coordinates, so their deltas are rotated into/out of rig space via
        // charRigTransform (the rig itself never moves while one of its parts
        // is dragged).
        // v1.3: the CharacterRoot part is gone - there is no root-primary
        // special case anymore.
        // World-space position of the gizmo now / at drag start. The proxy
        // (and every regular mesh) lives at the scene root, so its position
        // IS world space. For a character part the START position is stored
        // rig-local, so convert it through the rig transform.
        let wx: number, wy: number, wz: number;
        let swx: number, swy: number, swz: number;
        wx = x; wy = y; wz = z;
        if (isCharPrimary) {
          const w0 = rigLocalToWorld(start.position.x, start.position.y, start.position.z);
          swx = w0.x + charRigTransform.x; swy = w0.y + charRigTransform.y; swz = w0.z + charRigTransform.z;
        } else {
          swx = start.position.x; swy = start.position.y; swz = start.position.z;
        }
        const dxw = wx - swx, dyw = wy - swy, dzw = wz - swz;
        const parts = selectedPartsRef.current;
        parts.forEach((part) => {
          if (part.id === partId) {
            // Primary: write the gizmo position directly. Character parts
            // store rig-local coords, so convert world -> rig-local first.
            if (isCharPrimary) {
              const lp = rigWorldToLocal(
                x - charRigTransform.x,
                y - charRigTransform.y,
                z - charRigTransform.z
              );
              updateObj(part.id, { position: { x: lp.x, y: lp.y, z: lp.z } });
            } else {
              updateObj(part.id, { position: { x, y, z } });
            }
            return;
          }
          const partStart = startMap.get(part.id);
          if (!partStart) return;
          if (part.isCharacterPart) {
            // v1.3: the CharacterRoot is gone - body-part secondaries always
            // receive their local-to-local deltas through the rig's inverse
            // rotation (the world delta is rig-rotated before it lands in
            // each part's local coordinates).
            const dl = rigWorldToLocal(dxw, dyw, dzw);
            updateObj(part.id, {
              position: {
                x: partStart.position.x + dl.x,
                y: partStart.position.y + dl.y,
                z: partStart.position.z + dl.z,
              },
            });
            return;
          }
          // Regular world-space secondary: world delta applies directly.
          updateObj(part.id, {
            position: {
              x: partStart.position.x + dxw,
              y: partStart.position.y + dyw,
              z: partStart.position.z + dzw,
            },
          });
        });
      } else {
        if (isCharPrimary) {
          const lp = rigWorldToLocal(x - charRigTransform.x, y - charRigTransform.y, z - charRigTransform.z);
          updateObj(partId, { position: { x: lp.x, y: lp.y, z: lp.z } });
        } else {
          updateObj(partId, { position: { x, y, z } });
        }
      }
    } else if (currentMode === 'rotate') {
      const euler = targetObject.rotation;
      // v13.8: for character parts the proxy's rotation includes the RIG's
      // Y rotation - strip it off so the store keeps rig-local degrees.
      const yDeg = euler.y * 180 / Math.PI - (currentPart?.isCharacterPart ? charRigTransform.rotY * 180 / Math.PI : 0);
      updateObj(partId, {
        rotation: {
          x: euler.x * 180 / Math.PI,
          y: yDeg,
          z: euler.z * 180 / Math.PI,
        },
      });
    } else if (currentMode === 'scale') {
      // Scale mode with CAMERA-AWARE anchored scaling:
      // The face AWAY from the camera stays fixed while the face
      // closest to the camera moves. This is intuitive - the face
      // you're looking at grows toward you, the back stays put.
      //
      // `start` is always populated at this point - either by the
      // dragging-changed event or by the fallback above.
      if (!start) return;

      const sx = targetObject.scale.x;
      const sy = targetObject.scale.y;
      const sz = targetObject.scale.z;
      // For scaled types (Sphere, Cylinder), the mesh scale IS the size,
      // so the new size is the scale directly (not size * scale).
      // For Block/Wedge/Spawn, the mesh scale is a multiplier on top of
      // geometry that already has the size baked in, so new size = start * scale.
      const isScaledType = primaryPartRef.current?.type === 'Sphere' || primaryPartRef.current?.type === 'Cylinder';
      let newSize: { x: number; y: number; z: number };
      if (isScaledType) {
        // v13.5: clampPartSizeValue = hard limits (0.05 min / 2048 max) + NaN guard
        newSize = { x: clampPartSizeValue(sx), y: clampPartSizeValue(sy), z: clampPartSizeValue(sz) };
      } else {
        newSize = {
          x: clampPartSizeValue(start.size.x * sx),
          y: clampPartSizeValue(start.size.y * sy),
          z: clampPartSizeValue(start.size.z * sz),
        };
      }
      if (snapToGridRef.current && gridSizeRef.current > 0) {
        const g = gridSizeRef.current;
        newSize.x = clampPartSizeValue(Math.round(newSize.x / g) * g);
        newSize.y = clampPartSizeValue(Math.round(newSize.y / g) * g);
        newSize.z = clampPartSizeValue(Math.round(newSize.z / g) * g);
      }

      // Camera-aware anchored position:
      // scaleAnchorSign is +1 if camera is on the positive side of that
      // axis (anchor the negative face), -1 if on the negative side
      // (anchor the positive face). Only shift position for axes that
      // actually changed size.
      // pass 14: the old baseplate "skip the position shift" branch is gone -
      // the baseplate resizes like every other part.
      {
        const anchor = scaleAnchorSignRef.current;
        const dx = newSize.x - start.size.x;
        const dy = newSize.y - start.size.y;
        const dz = newSize.z - start.size.z;
        const newPosition = {
          x: start.position.x + anchor.x * dx / 2,
          y: start.position.y + anchor.y * dy / 2,
          z: start.position.z + anchor.z * dz / 2,
        };
        updateObj(partId, { size: newSize, position: newPosition });
        // Keep the gizmo mesh position in sync so the gizmo stays attached
        // to the part's new center during the drag.
        // v13.8: character parts are skipped - their proxy is world-space
        // and glued by CharacterPartsRenderer from the store next frame.
        if (!currentPart?.isCharacterPart) {
          targetObject.position.set(newPosition.x, newPosition.y, newPosition.z);
        }
      }

      // Reset the visual scale - for Block/Wedge/Spawn this is (1,1,1),
      // for Sphere/Cylinder this is the new size (since they use unit geometry).
      // TransformControls will re-apply the scale on the next pointerMove from
      // its stored scaleStart, so resetting here doesn't break the drag.
      if (isScaledType) {
        targetObject.scale.set(newSize.x, newSize.y, newSize.z);
      } else {
        targetObject.scale.set(1, 1, 1);
      }
    }
  }, [targetObject]);

  // Disable orbit controls during drag and handle drag start/end
  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;

    // v1.0.2: publish the gizmo for the "press targets gizmo" guard (see
    // pointerPressTargetsGizmo / editorGizmoInteractionActive in mesh-registry).
    setActiveTransformControls(controls);

    const onDraggingChanged = (event: any) => {
      isDraggingRef.current = event.value;
      if (orbitControlsRef.current) {
        orbitControlsRef.current.enabled = !event.value;
      }
      if (event.value) {
        // v13.6: ONE undo snapshot for the whole drag (per-frame pushes are
        // suppressed until endTransformGesture - this is the editor lag fix:
        // no more full-world JSON clones every 400 ms while dragging).
        useStudioStore.getState().beginTransformGesture();

        if (isGroupSelectionRef.current && groupAnchorRef.current) {
          // v1.1: GROUP drag start
          // Re-anchor to the FRESH pivot (parts may have moved since the
          // selection was made) and snapshot everything the group drag
          // math needs: pivot, anchor transform, per-leaf stored + world
          // transforms, and the character rig transform (frozen for the
          // whole drag - the bulk path never runs root auto-sync).
          const state = useStudioStore.getState();
          const anchor = groupAnchorRef.current;
          const leaves: StudioPart[] = [];
          selectedIdsRef.current.forEach((id) => {
            const obj = state.objects.get(id);
            if (obj && !isPart(obj) && 'children' in obj) {
              collectLeafPartIds(state.objects, id).forEach((leafId) => {
                const leaf = state.objects.get(leafId);
                if (leaf && isPart(leaf)) leaves.push(leaf);
              });
            } else if (obj && isPart(obj)) {
              leaves.push(obj);
            }
          });
          if (leaves.length > 0) {
            const pivotV = computePartsBoundsCenter(leaves);
            const pivot = new THREE.Vector3(pivotV.x, pivotV.y, pivotV.z);
            anchor.position.copy(pivot);
            anchor.quaternion.identity();
            anchor.scale.set(1, 1, 1);
            // Bounds size (for grid-snapped scale factors)
            let minX = Infinity, minY = Infinity, minZ = Infinity;
            let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
            const rigPos = new THREE.Vector3(charRigTransform.x, charRigTransform.y, charRigTransform.z);
            const rigQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), charRigTransform.rotY);
            const rigQuatInv = rigQuat.clone().invert();
            groupStartRef.current = {
              pivot,
              anchorPos: anchor.position.clone(),
              anchorQuat: anchor.quaternion.clone(),
              boundsSize: new THREE.Vector3(), // filled after the loop below
              rigPos,
              rigQuatInv,
              leaves: leaves.map((p) => {
                const isChar = !!p.isCharacterPart;
                const storedPos = new THREE.Vector3(p.position.x, p.position.y, p.position.z);
                const worldPos = isChar
                  ? storedPos.clone().applyQuaternion(rigQuat).add(rigPos)
                  : storedPos.clone();
                const worldQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(
                  p.rotation.x * Math.PI / 180,
                  p.rotation.y * Math.PI / 180,
                  p.rotation.z * Math.PI / 180
                ));
                if (isChar) worldQuat.premultiply(rigQuat);
                const hw = p.size.x / 2, hh = p.size.y / 2, hd = p.size.z / 2;
                minX = Math.min(minX, worldPos.x - hw); maxX = Math.max(maxX, worldPos.x + hw);
                minY = Math.min(minY, worldPos.y - hh); maxY = Math.max(maxY, worldPos.y + hh);
                minZ = Math.min(minZ, worldPos.z - hd); maxZ = Math.max(maxZ, worldPos.z + hd);
                return {
                  id: p.id,
                  isChar,
                  storedPos,
                  worldPos,
                  worldQuat,
                  size: new THREE.Vector3(p.size.x, p.size.y, p.size.z),
                };
              }),
            };
            if (groupStartRef.current) {
              groupStartRef.current.boundsSize = new THREE.Vector3(
                Math.max(0.05, maxX - minX),
                Math.max(0.05, maxY - minY),
                Math.max(0.05, maxZ - minZ)
              );
            }
            // The group path never writes to any real mesh - keep the
            // character proxies gluing from the store (source of truth).
            setGizmoDragTarget(null);
          } else {
            groupStartRef.current = null;
            setGizmoDragTarget(null);
          }
        } else {
          // v13.8: publish the drag target so CharacterPartsRenderer stops
          // re-gluing that part's gizmo proxy while TransformControls owns it.
          setGizmoDragTarget(selectedPartsRef.current[0]?.id ?? null);
        }

        // Drag started - store initial state of all selected parts
        const parts = selectedPartsRef.current;
        const startMap = new Map<string, { position: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number }; size: { x: number; y: number; z: number } }>();
        parts.forEach((part) => {
          startMap.set(part.id, {
            position: { ...part.position },
            rotation: { ...part.rotation },
            size: { ...part.size },
          });
        });
        dragStartRef.current = startMap;

        // Compute camera-aware scale anchor signs for anchored scaling.
        // For each axis, determine which side of the object the camera is on.
        // If camera is on the + side, anchor the - face (sign = +1).
        // If camera is on the - side, anchor the + face (sign = -1).
        // This means the face AWAY from the camera stays fixed - the
        // face you're looking at moves toward you.
        if (modeRef.current === 'scale' && parts.length > 0) {
          const primaryP = parts[0];
          const partCenter = new THREE.Vector3(
            primaryP.position.x, primaryP.position.y, primaryP.position.z
          );
          // Camera-to-part vector in world space
          const cameraToPart = camera.position.clone().sub(partCenter);
          // Transform to local space using part's inverse rotation
          const partQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(
            primaryP.rotation.x * Math.PI / 180,
            primaryP.rotation.y * Math.PI / 180,
            primaryP.rotation.z * Math.PI / 180
          ));
          const localCameraDir = cameraToPart.clone().applyQuaternion(partQuat.clone().invert());
          // If camera is on the + side of an axis, anchor the - face (sign = +1)
          // If camera is on the - side, anchor the + face (sign = -1)
          scaleAnchorSignRef.current = {
            x: localCameraDir.x > 0 ? 1 : -1,
            y: localCameraDir.y > 0 ? 1 : -1,
            z: localCameraDir.z > 0 ? 1 : -1,
          };
        }
      } else {
        // Drag ended.
        // v1.1: for GROUP drags the live pivot math already wrote every
        // leaf's final transform (transformPartsBulk per frame) - applying
        // the old secondary-delta pass on top would DOUBLE-apply rotations.
        const parts = selectedPartsRef.current;
        if (isGroupSelectionRef.current) {
          groupStartRef.current = null;
        } else if (parts.length > 1 && dragStartRef.current.size > 0) {
          const startMap = dragStartRef.current;
          const primaryStart = startMap.get(parts[0].id);
          if (primaryStart) {
            const currentPrimary = useStudioStore.getState().objects.get(parts[0].id);
            if (currentPrimary && isPart(currentPrimary)) {
              // v13.8 space rules: the primary's STORE delta is rig-LOCAL when
              // the primary is a character part, world-space otherwise. Every
              // secondary gets the delta converted into ITS OWN space.
              // v1.3: the CharacterRoot is gone - no root special cases.
              const primaryIsChar = !!(currentPrimary as StudioPart).isCharacterPart;
              const posDelta = {
                x: currentPrimary.position.x - primaryStart.position.x,
                y: currentPrimary.position.y - primaryStart.position.y,
                z: currentPrimary.position.z - primaryStart.position.z,
              };
              const rotDelta = {
                x: currentPrimary.rotation.x - primaryStart.rotation.x,
                y: currentPrimary.rotation.y - primaryStart.rotation.y,
                z: currentPrimary.rotation.z - primaryStart.rotation.z,
              };
              const scaleFactor = {
                x: primaryStart.size.x > 0.01 ? currentPrimary.size.x / primaryStart.size.x : 1,
                y: primaryStart.size.y > 0.01 ? currentPrimary.size.y / primaryStart.size.y : 1,
                z: primaryStart.size.z > 0.01 ? currentPrimary.size.z / primaryStart.size.z : 1,
              };
              // World-space version of the position delta (for regular parts)
              const worldDelta = primaryIsChar ? rigLocalToWorld(posDelta.x, posDelta.y, posDelta.z) : posDelta;
              // Rig-local version (for character parts)
              const localDelta = primaryIsChar ? posDelta : rigWorldToLocal(posDelta.x, posDelta.y, posDelta.z);

              for (let i = 1; i < parts.length; i++) {
                const part = parts[i];
                const partStart = startMap.get(part.id);
                if (!partStart) continue;
                const isCharSecondary = !!part.isCharacterPart;
                const delta = isCharSecondary ? localDelta : worldDelta;
                const currentMode = modeRef.current;
                if (currentMode === 'translate') {
                  let newPos = {
                    x: partStart.position.x + delta.x,
                    y: partStart.position.y + delta.y,
                    z: partStart.position.z + delta.z,
                  };
                  if (snapToGridRef.current && gridSizeRef.current > 0) {
                    const g = gridSizeRef.current;
                    newPos = {
                      x: Math.round(newPos.x / g) * g,
                      y: Math.round(newPos.y / g) * g,
                      z: Math.round(newPos.z / g) * g,
                    };
                  }
                  updateObjectRef.current(part.id, { position: newPos });
                } else if (currentMode === 'rotate') {
                  // Compute delta as a quaternion (euler addition is incorrect for rotation composition)
                  const startEuler = new THREE.Euler(
                    primaryStart.rotation.x * Math.PI / 180,
                    primaryStart.rotation.y * Math.PI / 180,
                    primaryStart.rotation.z * Math.PI / 180
                  );
                  const startQuat = new THREE.Quaternion().setFromEuler(startEuler);
                  const currentEuler = new THREE.Euler(
                    currentPrimary.rotation.x * Math.PI / 180,
                    currentPrimary.rotation.y * Math.PI / 180,
                    currentPrimary.rotation.z * Math.PI / 180
                  );
                  const currentQuat = new THREE.Quaternion().setFromEuler(currentEuler);
                  // Delta = current * startInverse (relative rotation)
                  const deltaQuat = currentQuat.clone().multiply(startQuat.invert());

                  // Apply delta quaternion to each secondary part
                  const partStartEuler = new THREE.Euler(
                    partStart.rotation.x * Math.PI / 180,
                    partStart.rotation.y * Math.PI / 180,
                    partStart.rotation.z * Math.PI / 180
                  );
                  const partStartQuat = new THREE.Quaternion().setFromEuler(partStartEuler);
                  const newQuat = deltaQuat.clone().multiply(partStartQuat);
                  const newEuler = new THREE.Euler().setFromQuaternion(newQuat);

                  updateObjectRef.current(part.id, {
                    position: {
                      x: partStart.position.x + delta.x,
                      y: partStart.position.y + delta.y,
                      z: partStart.position.z + delta.z,
                    },
                    rotation: {
                      x: newEuler.x * 180 / Math.PI,
                      y: newEuler.y * 180 / Math.PI,
                      z: newEuler.z * 180 / Math.PI,
                    },
                  });
                }
                // Note: 'scale' mode multi-select is not supported via
                // TransformControls - scale mode is handled by the gizmo
                // scaling. Multi-part uniform scaling is available via the
                // Apply Scale button in the ScaleControl popup.
              }
            }
          }
        }

        dragStartRef.current = new Map();
        // v13.8: drag over - the renderer owns the proxy again
        setGizmoDragTarget(null);
        // v13.6: gesture over - per-action undo pushes work normally again
        useStudioStore.getState().endTransformGesture();
      }
    };

    controls.addEventListener('dragging-changed', onDraggingChanged);

    // v1.2 (user report: "Sometimes there's a bug where you can't look
    // around, zoom or move your camera in the preview"): the most likely
    // cause is the OrbitControls.enabled flag getting stuck on `false`.
    // That happens when:
    //   - The user starts a TransformControls drag (enabled = false)
    //   - The pointerup is missed (alt-tab, release outside the window,
    //     the browser loses focus mid-drag, DevTools opened, etc.)
    //   - onDraggingChanged({ value: false }) never fires, so the flag
    //     stays false forever and the camera is locked
    //
    // Safety net: on window blur AND on every pointerup that bubbles to
    // window level, force orbitControls.enabled = true. The drag itself
    // is already over by then (the gizmo released its pointer), so this
    // can only ever RESTORE camera control - it never steals it mid-drag.
    const restoreCamera = () => {
      if (orbitControlsRef.current) {
        orbitControlsRef.current.enabled = true;
      }
      isDraggingRef.current = false;
      // Also clear any stuck cursor states from the FaceScaleHighlights drag.
      try { document.body.style.cursor = ''; } catch {}
    };
    window.addEventListener('blur', restoreCamera);
    window.addEventListener('focus', restoreCamera);
    // pointerup on window catches releases that happened outside the
    // canvas (the gizmo's own pointerup only fires inside the canvas).
    window.addEventListener('pointerup', restoreCamera);
    document.addEventListener('visibilitychange', restoreCamera);

    return () => {
      controls.removeEventListener('dragging-changed', onDraggingChanged);
      setActiveTransformControls(null);
      window.removeEventListener('blur', restoreCamera);
      window.removeEventListener('focus', restoreCamera);
      window.removeEventListener('pointerup', restoreCamera);
      document.removeEventListener('visibilitychange', restoreCamera);
    };
  }, [orbitControlsRef, targetObject]);

  if (!primaryPart || !targetObject || playState.isPlaying || simulationState.isSimulating) return null;
  // Show gizmo for Move/Rotate/Scale tools, AND for Select tool when a group is selected.
  if (activeTool !== 'Move' && activeTool !== 'Rotate' && activeTool !== 'Scale' && !(activeTool === 'Select' && isGroupSelection)) return null;
  // v1.2 (user request - "delete the old resize tool"): Scale is now
  // handled ENTIRELY by the face-handle resize tools (FaceScaleHighlights
  // for single-part, GroupFaceScaleHighlights for groups + multi-selection).
  // The TransformControls scale gizmo is no longer used for ANY scale
  // path - this guard returns null for ALL Scale cases. Move + Rotate still
  // use TransformControls (and they already work for groups + multi via the
  // virtual anchor + transformPartsBulk, same code path).
  if (activeTool === 'Scale') return null;

  return (
    <TransformControls
      ref={controlsRef}
      object={targetObject}
      mode={mode}
      onChange={handleChange}
      onObjectChange={handleChange}
      // v1.1: for GROUP drags the anchor starts at an arbitrary (non-grid)
      // pivot position - TransformControls' absolute translationSnap would
      // make the whole group JUMP to the grid on the first drag frame. The
      // group path snaps the DELTA instead (see handleChange), which keeps
      // the model rigid. Scale snapping is likewise done on the FACTOR so
      // the group's bounds land on grid multiples.
      // v1.1 (user request): the effective snap state is snapToGrid XOR
      // snapInvert (G-held-to-invert). For groups we use the snapToGridRef
      // which already has the XORed value (set in the effect above).
      translationSnap={snapToGrid && !isGroupSelection && gridSize > 0 ? gridSize : null}
      rotationSnap={snapToGridRef.current ? THREE.MathUtils.degToRad(15) : null}
      scaleSnap={snapToGrid && !isGroupSelection && gridSize > 0 ? gridSize : null}
    />
  );
}

// Face Resize Handles (v13.5 - rewritten from scratch)
//
// When the Scale tool is active and exactly ONE part is selected, six handles
// (one per face) appear. Grab a face and pull: THAT face follows your pointer,
// and the EXACT OPPOSITE face stays completely locked in place - the part
// never moves on that side. This works the same for parts without flat faces
// (spheres, cylinders): the opposite pole/side is the locked anchor.
//
// v13.5 design goals (why the rewrite):
//   - SIMPLE. The old version solved a ray-vs-axis closest-point equation on
//     every pointer move; when the camera looked roughly ALONG the resize
//     axis (extremely common - e.g. resizing a wall's thickness while facing
//     the wall) the equation degenerated and the drag froze or exploded.
//     It also raycast against "the first <canvas> on the page", which is not
//     always the viewport canvas.
//   - The new drag is plain 2D pixel math:
//       1. At grab time (ONCE, no per-move camera work) we project the part
//          center and a point 1 world unit outward from the grabbed face.
//          That gives two things: the on-screen direction of the pull axis,
//          and how many pixels 1 world unit currently appears at the part's
//          depth (the zoom factor). Nothing else uses the camera.
//       2. On every pointer move: distance dragged along that screen
//          direction, divided by the zoom factor = the new size. Pure
//          arithmetic - the same answer no matter the camera angle, and no
//          degenerate case except looking EXACTLY along the axis, where we
//          fall back to "screen up = grow" so the tool never dies.
//   - HARD LIMITS: the size is clamped to [PART_MIN_SIZE (0.05),
//     PART_MAX_SIZE (2048)] on every write. Sizes can never reach 0, go
//     negative, or become NaN. The store (updateObject) enforces the same
//     limits as a second net, so the properties panel and WeildCode rules
//     are covered too.
//   - The anchored (opposite) face NEVER moves: the new center is always
//     anchor + growDir * newSize/2. Grid snap snaps the SIZE, never the
//     center, so the anchor stays pixel-perfect during the whole drag.
//   - Silent by design: no toasts, no warnings - values just clamp.
//
// For multi-part / group selections the TransformControls scale gizmo is
// still used (see SelectedTransformControls), with the same limits.

interface FaceDragState {
  partId: string;
  /** v1.0.2: true for character body parts - their store position is
   *  rig-local, so the write-back converts through the rig transform. */
  isRigLocal: boolean;
  axis: 'x' | 'y' | 'z';
  /** Outward world direction of the GRABBED face (part rotation applied).
   *  Dragging the face along this direction grows the part. */
  growDir: THREE.Vector3;
  /** World position of the OPPOSITE face center (or opposite pole for
   *  spheres/cylinders). Locked for the entire drag. */
  anchor: THREE.Vector3;
  startSize: { x: number; y: number; z: number };
  /** Pointer position at grab time (client px). */
  startPX: number;
  startPY: number;
  /** Unit screen-space direction of growDir (client px, y down). */
  dirX: number;
  dirY: number;
  /** Pixels per world unit along the pull axis at the part's depth. */
  pxPerUnit: number;
}

// The six resize faces (module-level so the native pointer listeners and the
// render body share one source of truth, and the mesh ref index is stable).
const FACES: Array<{ axis: 'x' | 'y' | 'z'; sign: 1 | -1; key: string }> = [
  { axis: 'x', sign: 1, key: 'x+' },
  { axis: 'x', sign: -1, key: 'x-' },
  { axis: 'y', sign: 1, key: 'y+' },
  { axis: 'y', sign: -1, key: 'y-' },
  { axis: 'z', sign: 1, key: 'z+' },
  { axis: 'z', sign: -1, key: 'z-' },
];

// v1.0.2: world transform for any selectable part
// Regular parts and the CharacterRoot store WORLD-space transforms. Character
// body parts store rig-LOCAL ones (position relative to the rig origin, Y
// rotation relative to the rig's facing). The face-handle resize math works
// in world space, so body parts convert through the rig transform that
// CharacterPartsRenderer publishes every frame (charRigTransform).
function partWorldTransform(p: StudioPart): { center: THREE.Vector3; quat: THREE.Quaternion; isRigLocal: boolean } {
  const localEuler = new THREE.Euler(
    p.rotation.x * Math.PI / 180,
    p.rotation.y * Math.PI / 180,
    p.rotation.z * Math.PI / 180,
  );
  if (p.isCharacterPart) {
    const w = rigLocalToWorld(p.position.x, p.position.y, p.position.z);
    return {
      center: new THREE.Vector3(w.x + charRigTransform.x, w.y + charRigTransform.y, w.z + charRigTransform.z),
      quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(
        localEuler.x,
        localEuler.y + charRigTransform.rotY,
        localEuler.z,
      )),
      isRigLocal: true,
    };
  }
  return {
    center: new THREE.Vector3(p.position.x, p.position.y, p.position.z),
    quat: new THREE.Quaternion().setFromEuler(localEuler),
    isRigLocal: false,
  };
}

function FaceScaleHighlights() {
  const activeTool = useStudioStore((s) => s.activeTool);
  const isPlaying = useStudioStore((s) => s.playState.isPlaying);
  const isSimulating = useStudioStore((s) => s.simulationState.isSimulating);
  const snapToGrid = useStudioStore((s) => s.snapToGrid);
  const gridSize = useStudioStore((s) => s.gridSize);
  // v1.1 (user request): snapInvert is set when G is held during a drag.
  // The effective snap state is snapToGrid XOR snapInvert; reading it here
  // makes the ref update live when the user holds/releases G mid-drag.
  const snapInvert = useStudioStore((s) => s.snapInvert);

  const { camera, controls, gl } = useThree();
  const [hoveredFace, setHoveredFace] = useState<string | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const dragRef = useRef<FaceDragState | null>(null);
  // Refs to the 6 handle meshes for the raycast pick at pointer-down.
  const handleMeshesRef = useRef<Array<THREE.Mesh | null>>([null, null, null, null, null, null]);
  // Live part data for the listeners (avoids stale closures).
  const partRef = useRef<StudioPart | null>(null);

  // Subscribe to the single selected part
  const part = useStudioStore((s): StudioPart | null => {
    if (s.selectedIds.length !== 1) return null;
    const obj = s.objects.get(s.selectedIds[0]);
    if (!obj || !isPart(obj)) return null;
    // v1.0.2: character parts INCLUDED - body parts and the CharacterRoot
    // resize with the same face handles as every other shape. Their rig-local
    // transforms are converted to world space (see partWorldTransform) and
    // write-backs convert back into rig space.
    return obj;
  });

  // Tool active? (kept in a ref so the native listeners never see stale data)
  const activeRef = useRef(false);
  // Snap settings in refs (read live by the move handler).
  // v1.1: snapToGrid here is the EFFECTIVE state (already XORed with
  // snapInvert) so holding G mid-drag immediately flips the snapping.
  const effectiveSnap = snapToGrid !== snapInvert;
  const snapRef = useRef({ snapToGrid: effectiveSnap, gridSize });

  // Keep the "latest value" refs in sync after every render. (Doing it in the
  // render body is the "latest ref" anti-pattern the linter rejects; this
  // effect achieves the same for the native listeners, which only ever fire
  // between renders.)
  useEffect(() => {
    partRef.current = part;
    activeRef.current = !!part && !isPlaying && !isSimulating && activeTool === 'Scale';
    // v1.1: store the EFFECTIVE snap state (snapToGrid XOR snapInvert) so
    // the drag handler picks up G-held-to-invert immediately.
    snapRef.current = { snapToGrid: snapToGrid !== snapInvert, gridSize };
    // v1.0.2: while the handles are live, publish them as overlay pick
    // meshes so pressing one can't steal the selection (see
    // pointerPressTargetsGizmo in mesh-registry).
    setOverlayPickMeshes(activeRef.current ? handleMeshesRef.current.filter((m): m is THREE.Mesh => !!m && m.visible !== false) : []);
  });

  // pass 26 (user request): a face handle only exists while the camera is
  // looking at that face - you can no longer grab the far side of a part
  // through it by accident. Runs every frame so orbiting updates the set
  // live; pickHandle applies the same test when a press comes in.
  const _visN = useRef(new THREE.Vector3()).current;
  const _visToCam = useRef(new THREE.Vector3()).current;
  useFrame(() => {
    if (!activeRef.current || !partRef.current) return;
    const p = partRef.current;
    const wt = partWorldTransform(p);
    for (let i = 0; i < FACES.length; i++) {
      const m = handleMeshesRef.current[i];
      if (!m) continue;
      const face = FACES[i];
      _visN.set(
        face.axis === 'x' ? face.sign : 0,
        face.axis === 'y' ? face.sign : 0,
        face.axis === 'z' ? face.sign : 0,
      ).applyQuaternion(wt.quat).normalize();
      _visToCam.set(
        face.axis === 'x' ? face.sign * p.size.x / 2 : 0,
        face.axis === 'y' ? face.sign * p.size.y / 2 : 0,
        face.axis === 'z' ? face.sign * p.size.z / 2 : 0,
      ).applyQuaternion(wt.quat).add(wt.center).sub(camera.position);
      m.visible = _visN.dot(_visToCam) > 0.001;
    }
  });

  useEffect(() => {
    // ALWAYS the real viewport canvas - never document.querySelector('canvas'),
    // which can grab some other panel's canvas and wreck the math (v13.4 bug).
    const canvas = gl.domElement;
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const v = new THREE.Vector3();

    // Screen mapping, computed ONCE per grab (this is the only camera use)
    // Projects (part center) and (part center + 1 unit along growDir) to client
    // pixels. Returns the screen direction of the pull axis + the px/unit zoom
    // factor. Degenerate case (looking exactly along the axis): the projected
    // segment is ~0 px; we fall back to "screen up = grow" at a fixed minimum
    // sensitivity so the tool still works instead of dying.
    const buildDragState = (face: { axis: 'x' | 'y' | 'z'; sign: 1 | -1 }, p: StudioPart, ev: PointerEvent): FaceDragState => {
      // v1.0.2: world-space transform of the part (character body parts
      // convert from rig-local; regular parts and the CharacterRoot are
      // already world-space).
      const wt = partWorldTransform(p);
      const quat = wt.quat;
      // Outward direction of the grabbed face, in world space
      const growDir = new THREE.Vector3(
        face.axis === 'x' ? 1 : 0,
        face.axis === 'y' ? 1 : 0,
        face.axis === 'z' ? 1 : 0,
      ).applyQuaternion(quat).normalize().multiplyScalar(face.sign);

      // The locked anchor: exact center of the OPPOSITE face (or the opposite
      // pole for spheres/cylinders). It never moves for the whole drag.
      const center = wt.center;
      const anchor = center.clone().addScaledVector(growDir, -p.size[face.axis] / 2);

      // Screen mapping of the pull axis at this depth
      camera.updateMatrixWorld(true);
      const rect = canvas.getBoundingClientRect();
      const toClientX = (ndcX: number) => rect.x + (ndcX + 1) / 2 * rect.width;
      const toClientY = (ndcY: number) => rect.y + (1 - ndcY) / 2 * rect.height;

      const p0 = v.copy(center).project(camera);
      const c0x = toClientX(p0.x), c0y = toClientY(p0.y);
      const p1 = v.copy(center).addScaledVector(growDir, 1).project(camera);
      const c1x = toClientX(p1.x), c1y = toClientY(p1.y);

      let dx = c1x - c0x;
      let dy = c1y - c0y;
      let len = Math.hypot(dx, dy);
      let pxPerUnit: number;
      let dirX: number;
      let dirY: number;
      if (len >= 2) {
        dirX = dx / len;
        dirY = dy / len;
        pxPerUnit = Math.max(len, 4); // 1 world unit appears as `len` px; floor for stability
      } else {
        // Axis points almost straight at/away from the camera: the pull is not
        // visible on screen. Fall back to screen-up = grow at minimum speed.
        dirX = 0;
        dirY = -1;
        pxPerUnit = 4;
      }

      return {
        partId: p.id,
        isRigLocal: wt.isRigLocal,
        axis: face.axis,
        growDir,
        anchor,
        startSize: { ...p.size },
        startPX: ev.clientX,
        startPY: ev.clientY,
        dirX,
        dirY,
        pxPerUnit,
      };
    };

    const pickHandle = (clientX: number, clientY: number): number => {
      if (!activeRef.current) return -1;
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return -1;
      ndc.set(
        ((clientX - rect.x) / rect.width) * 2 - 1,
        -((clientY - rect.y) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      // pass 26: hidden (camera-facing) handles only.
      const meshes = handleMeshesRef.current.filter((m): m is THREE.Mesh => !!m && m.visible !== false);
      if (meshes.length === 0) return -1;
      const hits = raycaster.intersectObjects(meshes, false);
      if (hits.length === 0) return -1;

      // v13.5: the six margin planes overlap near face edges/corners, so
      // "nearest plane along the ray" can grab a SIDE face while you are
      // clearly aiming at the top (that was a real "wrong axis resized"
      // report). Among the handles the ray actually hit, choose the one
      // whose FACE CENTER is closest to the pointer on screen - that is the
      // face you are visually pointing at.
      const p = partRef.current;
      if (!p) return -1;
      camera.updateMatrixWorld(true);
      const wt = partWorldTransform(p);
      const quat = wt.quat;
      const center = wt.center;
      const lv = new THREE.Vector3();
      const hitSet = new Set<number>();
      for (const h of hits) {
        const idx = meshes.indexOf(h.object as THREE.Mesh);
        if (idx >= 0) hitSet.add(idx);
      }
      let best = -1;
      let bestDist = Infinity;
      for (const idx of hitSet) {
        const face = FACES[idx];
        lv.set(
          face.axis === 'x' ? face.sign * p.size.x / 2 : 0,
          face.axis === 'y' ? face.sign * p.size.y / 2 : 0,
          face.axis === 'z' ? face.sign * p.size.z / 2 : 0,
        ).applyQuaternion(quat).add(center);
        const proj = v.copy(lv).project(camera);
        const sx = rect.x + (proj.x + 1) / 2 * rect.width;
        const sy = rect.y + (1 - proj.y) / 2 * rect.height;
        const d = (sx - clientX) * (sx - clientX) + (sy - clientY) * (sy - clientY);
        if (d < bestDist) { bestDist = d; best = idx; }
      }
      return best;
    };

    const onCanvasDown = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      const idx = pickHandle(ev.clientX, ev.clientY);
      if (idx < 0) return;
      const face = FACES[idx];
      const p = partRef.current;
      if (!p) return;

      // v13.6: one undo snapshot for the whole resize drag (lag fix)
      useStudioStore.getState().beginTransformGesture();
      dragRef.current = buildDragState(face, p, ev);
      setDraggingKey(face.key);
      // v1.0.2: releasing this drag over open terrain must not count as
      // "clicked empty space" (pointer-missed deselect guard).
      setEditorOverlayDragActive(true);
      if (controls) (controls as any).enabled = false;
      document.body.style.cursor = 'grabbing';
      ev.stopImmediatePropagation();
      ev.preventDefault();
    };

    // The actual resize: pure 2D arithmetic, no per-move camera work
    const onWindowMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;

      // How far the pointer moved along the pull axis, in screen px
      const alongPx = (ev.clientX - drag.startPX) * drag.dirX + (ev.clientY - drag.startPY) * drag.dirY;
      let newSize = drag.startSize[drag.axis] + alongPx / drag.pxPerUnit;

      // Grid snap snaps the SIZE (never the center - the anchor stays put)
      const { snapToGrid: snap, gridSize: g0 } = snapRef.current;
      if (snap && g0 > 0) { // pass 26: a snap unit of 0 means free sizing
        const g = Math.max(g0, 0.1);
        newSize = Math.round(newSize / g) * g;
      }

      // Hard limits - 0.05 minimum, 2048 maximum. Never 0, never negative,
      // never NaN. Silent (no toasts) by design.
      if (!Number.isFinite(newSize)) newSize = PART_MIN_SIZE;
      newSize = Math.min(Math.max(newSize, PART_MIN_SIZE), PART_MAX_SIZE);

      // New center: anchored opposite face stays exactly where it was
      const newCenter = drag.anchor.clone().addScaledVector(drag.growDir, newSize / 2);

      // v1.0.2: character body parts store rig-LOCAL positions - convert the
      // world-space anchored center back into rig space before writing.
      // v1.3: the CharacterRoot is gone - body parts resize individually.
      if (drag.isRigLocal) {
        const lp = rigWorldToLocal(
          newCenter.x - charRigTransform.x,
          newCenter.y - charRigTransform.y,
          newCenter.z - charRigTransform.z,
        );
        useStudioStore.getState().updateObject(drag.partId, {
          size: { ...drag.startSize, [drag.axis]: newSize } as { x: number; y: number; z: number },
          position: { x: lp.x, y: lp.y, z: lp.z },
        } as any);
      } else {
        useStudioStore.getState().updateObject(drag.partId, {
          size: { ...drag.startSize, [drag.axis]: newSize } as { x: number; y: number; z: number },
          position: { x: newCenter.x, y: newCenter.y, z: newCenter.z },
        } as any);
      }
    };

    const onWindowUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      setDraggingKey(null);
      setEditorOverlayDragActive(false);
      document.body.style.cursor = '';
      if (controls) (controls as any).enabled = true;
      // v13.6: resize gesture over - re-enable per-action undo pushes
      useStudioStore.getState().endTransformGesture();
    };

    const onCanvasHover = (ev: PointerEvent) => {
      if (dragRef.current) return; // no hover changes mid-drag
      const idx = pickHandle(ev.clientX, ev.clientY);
      const key = idx >= 0 ? FACES[idx].key : null;
      setHoveredFace((prev) => (prev === key ? prev : key));
      document.body.style.cursor = key ? 'pointer' : '';
    };

    const onCanvasLeave = () => {
      if (dragRef.current) return;
      setHoveredFace(null);
      document.body.style.cursor = '';
    };

    canvas.addEventListener('pointerdown', onCanvasDown, true); // capture: run BEFORE R3F/OrbitControls
    canvas.addEventListener('pointermove', onCanvasHover);
    canvas.addEventListener('pointerleave', onCanvasLeave);
    window.addEventListener('pointermove', onWindowMove);
    window.addEventListener('pointerup', onWindowUp);
    return () => {
      canvas.removeEventListener('pointerdown', onCanvasDown, true);
      canvas.removeEventListener('pointermove', onCanvasHover);
      canvas.removeEventListener('pointerleave', onCanvasLeave);
      window.removeEventListener('pointermove', onWindowMove);
      window.removeEventListener('pointerup', onWindowUp);
    };
  }, [gl, camera, controls]);

  if (!part || isPlaying || isSimulating) return null;
  if (activeTool !== 'Scale') return null;

  const faceOffset = 0.005;
  const hitMargin = 0.35; // makes thin parts still grabbable

  // v1.0.2: the handles render at the part's WORLD transform (character
  // parts included - see partWorldTransform).
  const wt = partWorldTransform(part);
  const worldEuler = new THREE.Euler().setFromQuaternion(wt.quat);

  return (
    <group
      position={[wt.center.x, wt.center.y, wt.center.z]}
      rotation={[worldEuler.x, worldEuler.y, worldEuler.z]}
    >
      {FACES.map((face, i) => {
        let planeW: number, planeH: number;
        if (face.axis === 'x') {
          planeW = Math.max(part.size.z, 0.2) + hitMargin; planeH = Math.max(part.size.y, 0.2) + hitMargin;
        } else if (face.axis === 'y') {
          planeW = Math.max(part.size.x, 0.2) + hitMargin; planeH = Math.max(part.size.z, 0.2) + hitMargin;
        } else {
          planeW = Math.max(part.size.x, 0.2) + hitMargin; planeH = Math.max(part.size.y, 0.2) + hitMargin;
        }

        const localPos: [number, number, number] = [0, 0, 0];
        if (face.axis === 'x') localPos[0] = face.sign * (part.size.x / 2 + faceOffset);
        if (face.axis === 'y') localPos[1] = face.sign * (part.size.y / 2 + faceOffset);
        if (face.axis === 'z') localPos[2] = face.sign * (part.size.z / 2 + faceOffset);

        let rot: [number, number, number] = [0, 0, 0];
        if (face.axis === 'x') rot = [0, face.sign * Math.PI / 2, 0];
        else if (face.axis === 'y') rot = [face.sign * -Math.PI / 2, 0, 0];
        else rot = [0, face.sign * Math.PI, 0];

        const color = face.axis === 'x' ? '#ef4444' : face.axis === 'y' ? '#22c55e' : '#3b82f6';
        const isHovered = hoveredFace === face.key;
        const isDragging = draggingKey === face.key;
        const opacity = isDragging ? 0.42 : isHovered ? 0.25 : 0.07;

        return (
          <mesh
            key={face.key}
            ref={(m) => { handleMeshesRef.current[i] = m; }}
            position={localPos}
            rotation={rot}
          >
            <planeGeometry args={[planeW, planeH]} />
            <meshBasicMaterial
              color={color}
              depthTest={false}
              transparent
              opacity={opacity}
              side={THREE.DoubleSide}
            />
          </mesh>
        );
      })}
    </group>
  );
}

// v1.2 (user request): Group / Multi-selection face-handle resize
//
// The user wanted the new (face-handle) resize tool to work for groups AND
// multi-selections too, instead of the old TransformControls scale gizmo.
// This component is the group/multi equivalent of FaceScaleHighlights: it
// renders the same 6 face planes on the AABB of all selected parts, and
// on drag applies a per-axis scale factor to every leaf's size + a
// pivot-relative scale to every leaf's position (so the whole selection
// grows/shrinks around its center, the opposite face stays anchored).
//
// The write-back uses transformPartsBulk (one atomic store write for the
// whole drag frame, no per-leaf updateObject calls - same pattern as the
// TransformControls group-scale path it replaces).

interface GroupFaceDragState {
  axis: 'x' | 'y' | 'z';
  growDir: THREE.Vector3;
  anchor: THREE.Vector3;
  startBounds: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number };
  startCenter: THREE.Vector3;
  startLeafSizes: Map<string, { x: number; y: number; z: number }>;
  startLeafPositions: Map<string, { x: number; y: number; z: number }>;
  startPX: number;
  startPY: number;
  dirX: number;
  dirY: number;
  pxPerUnit: number;
  leafIds: string[];
}

function GroupFaceScaleHighlights() {
  const activeTool = useStudioStore((s) => s.activeTool);
  const isPlaying = useStudioStore((s) => s.playState.isPlaying);
  const isSimulating = useStudioStore((s) => s.simulationState.isSimulating);
  const snapToGrid = useStudioStore((s) => s.snapToGrid);
  const gridSize = useStudioStore((s) => s.gridSize);
  const snapInvert = useStudioStore((s) => s.snapInvert);
  const objects = useStudioStore((s) => s.objects);
  const selectedIds = useStudioStore((s) => s.selectedIds);

  const { camera, controls, gl } = useThree();
  const [hoveredFace, setHoveredFace] = useState<string | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const dragRef = useRef<GroupFaceDragState | null>(null);
  const handleMeshesRef = useRef<Array<THREE.Mesh | null>>([null, null, null, null, null, null]);

  // Resolve the selected leaves (expand any group children + multi-select).
  const leaves = useMemo<StudioPart[]>(() => {
    const out: StudioPart[] = [];
    const seen = new Set<string>();
    selectedIds.forEach((id) => {
      const obj = objects.get(id);
      if (!obj) return;
      if (isPart(obj)) {
        if (!seen.has(obj.id)) { seen.add(obj.id); out.push(obj); }
      } else if ('children' in obj) {
        // Group: expand to its leaf parts.
        obj.children.forEach((cid) => {
          const child = objects.get(cid);
          if (child && isPart(child) && !seen.has(child.id)) {
            seen.add(child.id);
            out.push(child);
          }
        });
      }
    });
    return out;
  }, [selectedIds, objects]);

  // Compute the AABB of all leaves.
  const aabb = useMemo(() => {
    if (leaves.length === 0) return null;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const p of leaves) {
      const hx = p.size.x / 2, hy = p.size.y / 2, hz = p.size.z / 2;
      minX = Math.min(minX, p.position.x - hx); maxX = Math.max(maxX, p.position.x + hx);
      minY = Math.min(minY, p.position.y - hy); maxY = Math.max(maxY, p.position.y + hy);
      minZ = Math.min(minZ, p.position.z - hz); maxZ = Math.max(maxZ, p.position.z + hz);
    }
    return { minX, minY, minZ, maxX, maxY, maxZ };
  }, [leaves]);

  const effectiveSnap = snapToGrid !== snapInvert;
  const snapRef = useRef({ snapToGrid: effectiveSnap, gridSize });
  const activeRef = useRef(false);
  const aabbRef = useRef<typeof aabb>(aabb);
  const leavesRef = useRef<StudioPart[]>(leaves);

  useEffect(() => {
    aabbRef.current = aabb;
    leavesRef.current = leaves;
    activeRef.current = !!aabb && !isPlaying && !isSimulating && activeTool === 'Scale';
    snapRef.current = { snapToGrid: snapToGrid !== snapInvert, gridSize };
    setOverlayPickMeshes(activeRef.current ? handleMeshesRef.current.filter((m): m is THREE.Mesh => !!m) : []);
  });

  useEffect(() => {
    const canvas = gl.domElement;
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    const pickHandle = (clientX: number, clientY: number): number => {
      const rect = canvas.getBoundingClientRect();
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      const meshes = handleMeshesRef.current.filter((m): m is THREE.Mesh => !!m);
      const hits = raycaster.intersectObjects(meshes, false);
      if (hits.length === 0) return -1;
      // The hit object is one of our handle meshes (the raycaster was given
      // only the handle meshes, so the hit is guaranteed to be in `meshes`).
      const hitMesh = hits[0].object as THREE.Object3D;
      return meshes.findIndex((m) => m === hitMesh);
    };

    const buildDragState = (face: { axis: 'x' | 'y' | 'z'; sign: 1 | -1 }, ev: PointerEvent): GroupFaceDragState | null => {
      const currentLeaves = leavesRef.current;
      const currentAABB = aabbRef.current;
      if (!currentAABB || currentLeaves.length === 0) return null;

      const center = new THREE.Vector3(
        (currentAABB.minX + currentAABB.maxX) / 2,
        (currentAABB.minY + currentAABB.maxY) / 2,
        (currentAABB.minZ + currentAABB.maxZ) / 2,
      );
      const growDir = new THREE.Vector3(
        face.axis === 'x' ? 1 : 0,
        face.axis === 'y' ? 1 : 0,
        face.axis === 'z' ? 1 : 0,
      ).multiplyScalar(face.sign);

      const boundsSize = face.axis === 'x'
        ? currentAABB.maxX - currentAABB.minX
        : face.axis === 'y'
          ? currentAABB.maxY - currentAABB.minY
          : currentAABB.maxZ - currentAABB.minZ;
      // Anchor = center of the OPPOSITE face (locked for the whole drag).
      const anchor = center.clone().addScaledVector(growDir, -boundsSize / 2);

      // Screen-space mapping (computed once, no per-move camera work).
      const centerScreen = center.clone().project(camera);
      const tipWorld = center.clone().add(growDir);
      const tipScreen = tipWorld.project(camera);
      const cx = (centerScreen.x * 0.5 + 0.5) * canvas.clientWidth;
      const cy = (-centerScreen.y * 0.5 + 0.5) * canvas.clientHeight;
      const tx = (tipScreen.x * 0.5 + 0.5) * canvas.clientWidth;
      const ty = (-tipScreen.y * 0.5 + 0.5) * canvas.clientHeight;
      let dirX = tx - cx;
      let dirY = ty - cy;
      const len = Math.hypot(dirX, dirY);
      if (len < 0.5) {
        // Degenerate: camera looks along the axis. Fall back to "screen up = grow".
        dirX = 0; dirY = -1;
      } else {
        dirX /= len; dirY /= len;
      }
      const pxPerUnit = Math.max(len, 1);

      const startLeafSizes = new Map<string, { x: number; y: number; z: number }>();
      const startLeafPositions = new Map<string, { x: number; y: number; z: number }>();
      currentLeaves.forEach((p) => {
        startLeafSizes.set(p.id, { ...p.size });
        startLeafPositions.set(p.id, { ...p.position });
      });

      return {
        axis: face.axis,
        growDir,
        anchor,
        startBounds: { ...currentAABB },
        startCenter: center,
        startLeafSizes,
        startLeafPositions,
        startPX: ev.clientX,
        startPY: ev.clientY,
        dirX,
        dirY,
        pxPerUnit,
        leafIds: currentLeaves.map((p) => p.id),
      };
    };

    const onCanvasDown = (ev: PointerEvent) => {
      if (!activeRef.current) return;
      if (ev.button !== 0) return;
      const idx = pickHandle(ev.clientX, ev.clientY);
      if (idx < 0) return;
      const face = FACES[idx];
      const ds = buildDragState(face, ev);
      if (!ds) return;
      useStudioStore.getState().beginTransformGesture();
      dragRef.current = ds;
      setDraggingKey(face.key);
      setEditorOverlayDragActive(true);
      if (controls) (controls as any).enabled = false;
      document.body.style.cursor = 'grabbing';
      ev.stopImmediatePropagation();
      ev.preventDefault();
    };

    const onWindowMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const alongPx = (ev.clientX - drag.startPX) * drag.dirX + (ev.clientY - drag.startPY) * drag.dirY;
      const startBoundsSize = drag.axis === 'x'
        ? drag.startBounds.maxX - drag.startBounds.minX
        : drag.axis === 'y'
          ? drag.startBounds.maxY - drag.startBounds.minY
          : drag.startBounds.maxZ - drag.startBounds.minZ;
      let newSize = startBoundsSize + alongPx / drag.pxPerUnit;

      const { snapToGrid: snap, gridSize: g0 } = snapRef.current;
      if (snap && g0 > 0) { // pass 26: a snap unit of 0 means free sizing
        const g = Math.max(g0, 0.1);
        newSize = Math.round(newSize / g) * g;
      }
      if (!Number.isFinite(newSize)) newSize = PART_MIN_SIZE;
      newSize = Math.min(Math.max(newSize, PART_MIN_SIZE), PART_MAX_SIZE);

      // Per-axis scale factor (1.0 on the other two axes).
      const factor = newSize / Math.max(startBoundsSize, 0.001);
      // New center: anchored opposite face stays put.
      const newCenter = drag.anchor.clone().addScaledVector(drag.growDir, newSize / 2);
      // Pivot for resizing leaf positions: the new center.
      const pivot = newCenter;

      const updates: Array<{ id: string; position?: { x: number; y: number; z: number }; size?: { x: number; y: number; z: number } }> = [];
      for (const id of drag.leafIds) {
        const startSize = drag.startLeafSizes.get(id)!;
        const startPos = drag.startLeafPositions.get(id)!;
        const newPartSize = { ...startSize };
        const newPartPos = { ...startPos };
        if (drag.axis === 'x') {
          newPartSize.x = clampPartSizeValue(startSize.x * factor);
          newPartPos.x = pivot.x + (startPos.x - drag.startCenter.x) * factor;
        } else if (drag.axis === 'y') {
          newPartSize.y = clampPartSizeValue(startSize.y * factor);
          newPartPos.y = pivot.y + (startPos.y - drag.startCenter.y) * factor;
        } else {
          newPartSize.z = clampPartSizeValue(startSize.z * factor);
          newPartPos.z = pivot.z + (startPos.z - drag.startCenter.z) * factor;
        }
        updates.push({ id, size: newPartSize, position: newPartPos });
      }
      if (updates.length > 0) {
        useStudioStore.getState().transformPartsBulk(updates);
      }
    };

    const onWindowUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      setDraggingKey(null);
      setEditorOverlayDragActive(false);
      document.body.style.cursor = '';
      if (controls) (controls as any).enabled = true;
      useStudioStore.getState().endTransformGesture();
    };

    const onCanvasHover = (ev: PointerEvent) => {
      if (dragRef.current) return;
      const idx = pickHandle(ev.clientX, ev.clientY);
      const key = idx >= 0 ? FACES[idx].key : null;
      setHoveredFace((prev) => (prev === key ? prev : key));
      document.body.style.cursor = key ? 'pointer' : '';
    };

    const onCanvasLeave = () => {
      if (dragRef.current) return;
      setHoveredFace(null);
      document.body.style.cursor = '';
    };

    canvas.addEventListener('pointerdown', onCanvasDown, true);
    canvas.addEventListener('pointermove', onCanvasHover);
    canvas.addEventListener('pointerleave', onCanvasLeave);
    window.addEventListener('pointermove', onWindowMove);
    window.addEventListener('pointerup', onWindowUp);
    return () => {
      canvas.removeEventListener('pointerdown', onCanvasDown, true);
      canvas.removeEventListener('pointermove', onCanvasHover);
      canvas.removeEventListener('pointerleave', onCanvasLeave);
      window.removeEventListener('pointermove', onWindowMove);
      window.removeEventListener('pointerup', onWindowUp);
    };
  }, [gl, camera, controls]);

  if (!aabb || leaves.length === 0 || isPlaying || isSimulating) return null;
  if (activeTool !== 'Scale') return null;
  // v1.2: GroupFaceScaleHighlights only renders for GROUP or MULTI-selection.
  // Single-part Scale is handled by FaceScaleHighlights (which has more
  // sophisticated math for character body parts + the rig transform).
  // Without this guard, both would render simultaneously on a single-part
  // selection and the face-handle raycasts would conflict.
  if (selectedIds.length === 1) {
    const onlyObj = objects.get(selectedIds[0]);
    // Single part selected? Let FaceScaleHighlights handle it.
    // Single GROUP selected? We handle it (the leaves array has >1 entry).
    if (onlyObj && isPart(onlyObj)) return null;
  }

  const faceOffset = 0.005;
  const hitMargin = 0.35;
  const boundsSize = { x: aabb.maxX - aabb.minX, y: aabb.maxY - aabb.minY, z: aabb.maxZ - aabb.minZ };
  const center = { x: (aabb.minX + aabb.maxX) / 2, y: (aabb.minY + aabb.maxY) / 2, z: (aabb.minZ + aabb.maxZ) / 2 };

  return (
    <group position={[center.x, center.y, center.z]}>
      {FACES.map((face, i) => {
        let planeW: number, planeH: number;
        if (face.axis === 'x') {
          planeW = Math.max(boundsSize.z, 0.2) + hitMargin; planeH = Math.max(boundsSize.y, 0.2) + hitMargin;
        } else if (face.axis === 'y') {
          planeW = Math.max(boundsSize.x, 0.2) + hitMargin; planeH = Math.max(boundsSize.z, 0.2) + hitMargin;
        } else {
          planeW = Math.max(boundsSize.x, 0.2) + hitMargin; planeH = Math.max(boundsSize.y, 0.2) + hitMargin;
        }

        const localPos: [number, number, number] = [0, 0, 0];
        if (face.axis === 'x') localPos[0] = face.sign * (boundsSize.x / 2 + faceOffset);
        if (face.axis === 'y') localPos[1] = face.sign * (boundsSize.y / 2 + faceOffset);
        if (face.axis === 'z') localPos[2] = face.sign * (boundsSize.z / 2 + faceOffset);

        let rot: [number, number, number] = [0, 0, 0];
        if (face.axis === 'x') rot = [0, face.sign * Math.PI / 2, 0];
        else if (face.axis === 'y') rot = [face.sign * -Math.PI / 2, 0, 0];
        else rot = [0, face.sign * Math.PI, 0];

        const color = face.axis === 'x' ? '#ef4444' : face.axis === 'y' ? '#22c55e' : '#3b82f6';
        const isHovered = hoveredFace === face.key;
        const isDragging = draggingKey === face.key;
        const opacity = isDragging ? 0.42 : isHovered ? 0.25 : 0.07;

        return (
          <mesh
            key={face.key}
            ref={(m) => { handleMeshesRef.current[i] = m; }}
            position={localPos}
            rotation={rot}
          >
            <planeGeometry args={[planeW, planeH]} />
            <meshBasicMaterial
              color={color}
              depthTest={false}
              transparent
              opacity={opacity}
              side={THREE.DoubleSide}
            />
          </mesh>
        );
      })}
    </group>
  );
}

// Physics Simulation (connected to viewport - physics only, no character)

export function PhysicsSimulation({ orbitControlsRef }: { orbitControlsRef: React.MutableRefObject<any> }) {
  // v13.4 PERF: narrow subscriptions only (the old full-store destructure made
  // this component re-render on every physics store write).
  const isPlaying = useStudioStore((s) => s.playState.isPlaying);
  const physicsSettings = useStudioStore((s) => s.physicsSettings);
  const objects = useStudioStore((s) => s.objects);

  const worldRef = useRef<PhysicsWorld | null>(null);
  // v13.4 PERF: ids of UNANCHORED bodies - the hot per-frame loops only touch
  // these (a handful on most maps) instead of all 5,801 objects.
  const activeIdsRef = useRef<Set<string>>(new Set());
  // v13.6: staged body creation queue (big maps build in batches so Test Play
  // and joining a published game never freeze on a giant one-shot world build)
  const bodyQueueRef = useRef<StudioPart[]>([]);
  const finishSetupRef = useRef<(() => void) | null>(null);
  // Full pass cadence: anchored toggles / new anchored movers / WeildCode
  // moves of anchored parts are rare, so a 0.5 s full scan is plenty.
  const fullPassAccumRef = useRef(0);
  // when_touched ('parts') support: remember grounded state per body id
  const wasGroundedRef = useRef<Map<string, boolean>>(new Map());
  // v13.4: far bodies sleep during play mode (distant physics = invisible anyway)
  const sleepCheckAccumRef = useRef(0);
  // v13.4: throttled store-sync accumulator (visual sync is imperative now)
  const storeSyncAccumRef = useRef({ t: 0 });
  // v6.2.6: SERVER MODE (Roblox-style multiplayer) state
  // Parts are STATIC PROXIES driven by the 30 Hz correction stream; the
  // ONLY dynamic body is the local character (this client owns it). No
  // local part simulation exists - the buzz is gone by construction.
  // partInterp: per-part timestamped samples for smooth streamed motion
  // (linear interpolation ~100 ms behind arrival, like the characters).
  const partInterpRef = useRef<Map<string, { samples: Array<{ t: number; x: number; y: number; z: number; rx: number; ry: number; rz: number }>; lastPush: number }>>(new Map());
  // lastKnown: the newest stream transform per part (survives interp
  // pruning so a remounting mesh - distance culling unmounts and remounts
  // PartMesh - reads a CURRENT position from the store, not the stale
  // published one). Flushed into the store at 4 Hz.
  const partLastKnownRef = useRef<Map<string, { x: number; y: number; z: number; rx: number; ry: number; rz: number }>>(new Map());
  const partStoreSyncAccRef = useRef(0);
  // serverStreamIds: parts whose transform is STREAM-owned (their store
  // record is deliberately stale locally - the slow pass must not push it
  // back onto the proxy).
  const serverStreamIdsRef = useRef<Set<string>>(new Set());
  const PART_INTERP_DELAY_MS = 100;
  const PART_INTERP_GAP_MS = 500;
  const PART_INTERP_TELEPORT_SQ = 400; // 20 studs squared

  // Initialize / rebuild physics world when play mode starts
  useEffect(() => {
    if (!isPlaying) {
      // Safety net: stop the engine if it wasn't stopped already (idempotent)
      weildCodeEngine.stop();
      weluRuntime.stop();
      playerInventory.stop();

      // Note: State restoration is handled by the store's stopPlayMode(), which
      // sets isPlaying=false BEFORE restoring the snapshot, so no useFrame can
      // overwrite the restored state. We just clean up the physics world here.

      worldRef.current = null;
      (window as any).__weildPhysicsWorld = null; // Clear for PlayCharacter
      activeIdsRef.current = new Set();
      wasGroundedRef.current = new Map();
      bodyQueueRef.current = [];
      finishSetupRef.current = null;
      partInterpRef.current = new Map();
      serverStreamIdsRef.current = new Set();
      partLastKnownRef.current = new Map();
      partStoreSyncAccRef.current = 0;
      // v13.6: if a staged load was interrupted, clear the pending flag
      useStudioStore.getState().setPhysicsLoadPending(false);
      return;
    }

    // v6.2.6: in SERVER-AUTHORITATIVE multiplayer every part is a STATIC
    // PROXY (the server simulates them and streams the transforms); the
    // only dynamic body is the local character. In singleplayer / Test
    // Play the classic full local simulation runs unchanged.
    const serverMode = useStudioStore.getState().netcode.mode === 'server';

    const world = new PhysicsWorld(physicsSettings);
    worldRef.current = world;
    (window as any).__weildPhysicsWorld = world; // Expose for PlayCharacter

    // Collect the parts to add (spawn points included - they're real parts).
    // Character BODY parts are never physics bodies (the play engine builds
    // the character hitbox separately via addCharacterBody). v1.3: the
    // CharacterRoot marker is gone entirely.
    const queue: StudioPart[] = [];
    objects.forEach((obj) => {
      if (isPart(obj) && !obj.isCharacterPart && obj.showInWorld !== false) {
        queue.push(obj);
      }
    });

    // v13.6: the void line - parts that fall below it are deleted (like
    // classic building games). 30 units under the lowest part, but never higher than -50.
    let lowestBottom = 0;
    for (const p of queue) {
      const bottom = p.position.y - p.size.y / 2;
      if (bottom < lowestBottom) lowestBottom = bottom;
    }
    world.voidY = Math.min(-50, lowestBottom - 30);

    const activeIds = new Set<string>();
    // Everything that must happen ONCE the world is fully built: terrain,
    // trees, joints, WeildCode engine start, loading screen release.
    const finishWorldSetup = () => {
      const currentState = useStudioStore.getState();
      const addConsoleMessage = currentState.addConsoleMessage;
      if (currentState.terrainHeightmap) {
        world.addTerrain(currentState.terrainHeightmap);
        addConsoleMessage('info', 'Terrain collision added. Parts will collide with the heightmap.');
      }
      if (currentState.treeInstances.length > 0) {
        world.addTrees(currentState.treeInstances);
        addConsoleMessage('info', `Tree collision added: ${currentState.treeInstances.length} tree(s).`);
      }
      // v6.2.6: joints only constrain things in the LOCAL simulation - in
      // server mode they run on the authority and arrive as transforms.
      if (!serverMode) world.joints = [...currentState.joints];
      // v1.1: in SERVER-AUTHORITATIVE multiplayer the gamehost runs the
      // rules engine for everyone - running it here too would double-fire
      // every trigger. The local sim keeps predicting PHYSICS only, and
      // server snapshots correct it (see the useFrame below).
      if (serverMode) {
        addConsoleMessage('info', 'Server-authoritative multiplayer: physics + rules run on the game host. The local character is yours; parts are streamed colliders.');
        // v7.4: WeLua + the item bar run on the CLIENT too - player-only
        // code (keys, items, messages, welu.player:...) runs on this
        // machine with zero latency; world writes stay on the host.
        weluRuntime.setWorldAuthority(false);
        weluRuntime.start();
        playerInventory.start();
      } else {
        weildCodeEngine.start();
        weluRuntime.setWorldAuthority(true);
        weluRuntime.start();
        playerInventory.start();
        addConsoleMessage('info', 'WeildCode + WeLua engines started. Rules and scripts are active.');
      }
      useStudioStore.getState().setPhysicsLoadPending(false);
    };

    if (queue.length > 300) {
      // v13.6 STAGED: big maps add bodies in batches inside useFrame (300 per
      // frame) instead of one giant freeze. The loading screen stays up until
      // the queue drains (see the drain step in useFrame).
      bodyQueueRef.current = queue;
      finishSetupRef.current = finishWorldSetup;
      useStudioStore.getState().setPhysicsLoadPending(true);
    } else {
      for (const part of queue) {
        world.addBody(part, serverMode ? { asStaticProxy: true } : undefined);
        if (!serverMode && !part.anchored) activeIds.add(part.id);
      }
      activeIdsRef.current = activeIds;
      useStudioStore.getState().addConsoleMessage('info', 'Physics simulation started. Unanchored parts will respond to gravity.');
      finishWorldSetup();
    }
  }, [isPlaying]);

  // Physics step via useFrame
  useFrame((_, delta) => {
    // Read directly from store to avoid stale closure - critical for proper stop behavior
    const currentPlayState = useStudioStore.getState().playState;
    if (!currentPlayState.isPlaying || !worldRef.current) return;

    const world = worldRef.current;
    const dt = Math.min(delta, 1 / 30);
    const currentObjects = useStudioStore.getState().objects;
    const currentUpdateObject = useStudioStore.getState().updateObject;
    const activeIds = activeIdsRef.current;
    // v6.2.6: server mode = static proxies + the local character only.
    const serverMode = useStudioStore.getState().netcode.mode === 'server';

    // v13.6: staged body creation (big maps)
    // 300 bodies per frame - the loading screen stays up until this drains.
    const bodyQueue = bodyQueueRef.current;
    if (bodyQueue.length > 0) {
      const count = Math.min(300, bodyQueue.length);
      for (let i = 0; i < count; i++) {
        const part = bodyQueue[i];
        world.addBody(part, serverMode ? { asStaticProxy: true } : undefined);
        if (!serverMode && !part.anchored) activeIds.add(part.id);
      }
      bodyQueue.splice(0, count);
      if (bodyQueue.length === 0 && finishSetupRef.current) {
        const finish = finishSetupRef.current;
        finishSetupRef.current = null;
        finish();
      }
    }

    // HOT PATH: only unanchored bodies (usually a handful)
    // v13.4 PERF: the old code looped over ALL objects twice per frame
    // (5,801 x 2 Map lookups on the city map) just to find the few moving parts.
    for (const id of activeIds) {
      const obj = currentObjects.get(id);
      if (!obj || !isPart(obj)) { activeIds.delete(id); continue; }
      const body = world.bodies.get(id);
      if (!body) { activeIds.delete(id); continue; }

      // Check for new/changed body movers - convert explosion forces to impulses
      const storeMovers = obj.bodyMovers || [];
      const explosionMovers: string[] = [];

      for (const mover of storeMovers) {
        if (mover.id.startsWith('explosion_') && mover.enabled) {
          // Explosion body movers should be applied as impulses, not persistent forces
          if (mover.type === 'BodyForce' && mover.force) {
            world.addImpulse(obj.id, mover.force, 0.15);
          }
          explosionMovers.push(mover.id);
        }
      }

      // Remove processed explosion movers from store
      if (explosionMovers.length > 0) {
        const remaining = storeMovers.filter(m => !explosionMovers.includes(m.id));
        currentUpdateObject(obj.id, { bodyMovers: remaining } as any);
        body.bodyMovers = [...remaining];
      } else {
        // Sync non-explosion body movers if they differ
        if (body.bodyMovers.length !== storeMovers.length) {
          body.bodyMovers = [...storeMovers];
        } else {
          // Check if any movers differ by id
          for (let i = 0; i < storeMovers.length; i++) {
            if (body.bodyMovers[i]?.id !== storeMovers[i]?.id) {
              body.bodyMovers = [...storeMovers];
              break;
            }
          }
        }
      }

      // Sync anchored state changes during play mode
      if (body.anchored !== obj.anchored) {
        body.anchored = obj.anchored;
        if (!obj.anchored) {
          body.isAwake = true;
        }
      }
    }

    // SLOW PATH (v6.2.4: every 0.15 s): rare changes on anchored parts
    // - anchored toggles (properties panel during play)
    // - WeildCode move/resize on anchored parts
    // - newly created unanchored parts (when_created create_part)
    // The old 0.5 s cadence left rule-spawned parts as pass-through ghosts
    // for up to half a second ("characters sometimes pass through unanchored
    // parts"); 0.15 s shrinks that window to a blink.
    // v6.2.6: in SERVER mode this pass only maintains PROXIES: new parts get
    // a static proxy, deleted parts drop theirs, and rule-moved ANCHORED
    // parts (never stream-driven) push their store position to the proxy.
    // Stream-owned parts (serverStreamIds) are skipped - their store record
    // is deliberately stale locally; the correction stream owns them.
    fullPassAccumRef.current += dt;
    if (fullPassAccumRef.current >= 0.15) {
      fullPassAccumRef.current = 0;
      currentObjects.forEach((obj) => {
        if (!isPart(obj) || obj.isCharacterPart) return;
        let body = world.bodies.get(obj.id);
        if (!body) {
          // Part created during play (WeildCode create_part / a server
          // partUpdate / the world sync) - add it (proxy in server mode).
          if (obj.showInWorld !== false) {
            world.addBody(obj, serverMode ? { asStaticProxy: true } : undefined);
            if (!serverMode && !obj.anchored) activeIds.add(obj.id);
          }
          return;
        }
        if (!serverMode && body.anchored !== obj.anchored) {
          body.anchored = obj.anchored;
          body._anchoredDirty = true;
          // v6.2.4: push the flip into the CANNON body too (type + mass) -
          // the mirror flag alone left the boot-time body type in place.
          try { world.refreshBodyAnchored(obj); } catch { /* never kill the pass */ }
          if (obj.anchored) {
            activeIds.delete(obj.id);
          } else {
            activeIds.add(obj.id);
            body.isAwake = true;
          }
        }
        // v7.1 FIX: canCollide flipped by a rule (modify_property) or the
        // properties panel. syncFromPart only updates the JS body's flag -
        // the CANNON body's collision filters and existence are stale until
        // we push the change through refreshBodyCanCollide. Without this
        // call, a part made non-collidable mid-game kept colliding, and a
        // part made collidable mid-game (that started non-collidable) had
        // no cannon body to collide with.
        if (body.canCollide !== obj.canCollide) {
          try { world.refreshBodyCanCollide(obj); } catch { /* never kill the pass */ }
          // refreshBodyCanCollide may have re-created the body entry
          // (false -> true with no cannon body). Re-fetch so the next
          // checks read the LIVE body, not the stale one.
          const refreshed = world.bodies.get(obj.id);
          if (!refreshed) return; // forEach callback: skip to next part
          // Preserve the dirty flag from the previous body.
          refreshed._anchoredDirty = body._anchoredDirty;
          body = refreshed;
        }
        // Anchored part moved by rules/editor during play -> push to physics.
        // (Server mode: only for parts the stream does NOT own - the stream
        // is the truth for simulated parts.)
        if (body.anchored && !(serverMode && serverStreamIdsRef.current.has(obj.id))) {
          if (Math.abs(body.position.x - obj.position.x) > 0.001 ||
              Math.abs(body.position.y - obj.position.y) > 0.001 ||
              Math.abs(body.position.z - obj.position.z) > 0.001) {
            body.position = { ...obj.position };
            body._anchoredDirty = true;
            // pass 28: neutral immediate-write (was the raw cannon body).
            world.setBodyTransformImmediate(obj.id, obj.position);
          }
          // pass 13 (rotate hitbox): a rotation or size change (the wrench
          // rotate tool, the resize face handles, a modify_property rule)
          // must refresh the cannon collider THIS pass - otherwise the block
          // keeps its old hitbox until play restarts. A size change needs a
          // fresh CANNON.Shape (updateBodyShape); a rotation-only change just
          // re-applies the quaternion (syncFromPart).
          const sizeChanged =
            Math.abs(body.size.x - obj.size.x) > 0.001 ||
            Math.abs(body.size.y - obj.size.y) > 0.001 ||
            Math.abs(body.size.z - obj.size.z) > 0.001;
          const rotChanged =
            Math.abs(body.rotation.x - obj.rotation.x) > 0.001 ||
            Math.abs(body.rotation.y - obj.rotation.y) > 0.001 ||
            Math.abs(body.rotation.z - obj.rotation.z) > 0.001;
          if (sizeChanged) {
            try { world.updateBodyShape(obj); } catch { /* never kill the pass */ }
            body._anchoredDirty = true;
          } else if (rotChanged) {
            try { world.syncFromPart(obj); } catch { /* never kill the pass */ }
            body._anchoredDirty = true;
          }
        }
      });
      // Bodies whose store part is gone (rule delete_part, a server
      // partUpdate {deleted}, the world sync's diff) - drop them (and any
      // interpolation state).
      const gone: string[] = [];
      world.bodies.forEach((pb, id) => {
        const obj = currentObjects.get(id);
        if (!obj || !isPart(obj) || obj.isCharacterPart) gone.push(id);
      });
      if (gone.length > 0) {
        world.removeBodiesBulk(gone);
        for (const id of gone) {
          activeIds.delete(id);
          partInterpRef.current.delete(id);
          serverStreamIdsRef.current.delete(id);
          partLastKnownRef.current.delete(id);
        }
      }
    }

    // Far-body sleeping + void cleanup (LOCAL simulation only)
    // v13.4: unanchored bodies far from the character stop simulating
    // (they're beyond visual detail range anyway). They wake up
    // automatically when the player comes back in range. The city map has
    // 2,155 unanchored parts - simulating all of them at once is what made
    // play mode crawl. 80 units matches the shadow/render detail range.
    // v6.2.6: nothing to sleep or void-clean in server mode (activeIds is
    // empty - the authority simulates, deletes and streams).
    if (!serverMode) {
    sleepCheckAccumRef.current += dt;
    if (sleepCheckAccumRef.current >= 0.5) {
      sleepCheckAccumRef.current = 0;
      const charPos = useStudioStore.getState().playState.characterPosition;
      const SIM_RANGE_SQ = 80 * 80;
      for (const id of activeIds) {
        // pass 28: neutral dynamic/sleep accessors (was the raw cannon body).
        if (!world.isBodyDynamic(id)) continue;
        const body = world.bodies.get(id);
        if (!body) continue;
        const dx = body.position.x - charPos.x;
        const dy = body.position.y - charPos.y;
        const dz = body.position.z - charPos.z;
        const far = (dx * dx + dy * dy + dz * dz) > SIM_RANGE_SQ;
        if (far && !world.isBodySleeping(id)) {
          world.setBodySleeping(id, true);
        } else if (!far && world.isBodySleeping(id)) {
          world.setBodySleeping(id, false);
        }
      }

      // v13.6: parts that fell into the void are deleted (like classic building games)
      // Unanchored parts below the world's void line are removed from the
      // physics world AND the scene. Stop Play brings them back (the play
      // snapshot is restored), exactly like test-playing in a classic studio editor.
      const voidY = world.voidY;
      const fallen: string[] = [];
      for (const id of activeIds) {
        const body = world.bodies.get(id);
        if (!body || body.anchored) continue;
        if (body.position.y < voidY) fallen.push(id);
      }
      if (fallen.length > 0) {
        world.removeBodiesBulk(fallen);
        const store = useStudioStore.getState();
        for (const id of fallen) {
          activeIds.delete(id);
          store.removeObject(id); // fires when_destroyed rules; restored on Stop
        }
      }
    }
    }

    // Sync joints from store (v13.8: compare IDs, not just length - replacing
    // one joint with another kept the old constraint alive before). Server
    // mode has no local joint constraints (they run on the authority).
    if (!serverMode) {
      const storeJoints = useStudioStore.getState().joints;
      if (storeJoints.length !== world.joints.length || storeJoints.some((j, i) => j.id !== world.joints[i]?.id || j.enabled !== world.joints[i]?.enabled)) {
        world.joints = [...storeJoints];
      }
    }

    // v6.2.6: SERVER MODE - the streamed-part pipeline
    // Every correction lands in a per-part TIMESTAMPED buffer; the render
    // samples it 100 ms behind arrival and linearly interpolates between
    // the two surrounding samples - the same class of smoothing the
    // characters get. Gaps (the stream stopped - the part settled) hold the
    // last sample; teleport-class jumps (> 20 studs, rule relocations) snap
    // exactly. The proxy (static cannon body) AND the rendered mesh both
    // follow the interpolated transform, so the character always collides
    // with the world exactly as it is drawn. There is NO local simulation
    // fighting the stream - the buzzing is gone by construction.
    if (serverMode) {
      const corrNow = performance.now();
      const interpMap = partInterpRef.current;
      const streamIds = serverStreamIdsRef.current;
      const corrections = drainPartCorrections();
      for (const c of corrections) {
        let entry = interpMap.get(c.id);
        if (!entry) {
          entry = { samples: [], lastPush: 0 };
          interpMap.set(c.id, entry);
        }
        const prev = entry.samples[entry.samples.length - 1];
        if (prev) {
          const dxT = c.x - prev.x, dyT = c.y - prev.y, dzT = c.z - prev.z;
          if (
            corrNow - prev.t > PART_INTERP_GAP_MS ||
            dxT * dxT + dyT * dyT + dzT * dzT > PART_INTERP_TELEPORT_SQ
          ) {
            entry.samples = []; // gap or teleport: hold, then snap (no creep)
          }
        }
        entry.samples.push({ t: corrNow, x: c.x, y: c.y, z: c.z, rx: c.rx, ry: c.ry, rz: c.rz });
        if (entry.samples.length > 8) entry.samples.splice(0, entry.samples.length - 8);
        entry.lastPush = corrNow;
        partLastKnownRef.current.set(c.id, { x: c.x, y: c.y, z: c.z, rx: c.rx, ry: c.ry, rz: c.rz });
        streamIds.add(c.id);
      }
      // 4 Hz store write-back: remounting meshes (VisibilityManager culls
      // far parts and remounts them) render from the STORE - without this
      // they would come back at the stale published position. Bulk action,
      // no undo churn, no object-change rules.
      partStoreSyncAccRef.current += dt;
      if (partStoreSyncAccRef.current >= 0.25) {
        partStoreSyncAccRef.current = 0;
        if (partLastKnownRef.current.size > 0) {
          const updates: Array<{ id: string; position: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number } }> = [];
          const currentObjects = useStudioStore.getState().objects;
          for (const [id, k] of partLastKnownRef.current) {
            if (!currentObjects.has(id)) { partLastKnownRef.current.delete(id); continue; }
            updates.push({
              id,
              position: { x: k.x, y: k.y, z: k.z },
              rotation: { x: k.rx, y: k.ry, z: k.rz },
            });
          }
          if (updates.length > 0) useStudioStore.getState().syncPhysicsPositions(updates);
        }
      }
      // Render pass: interpolate every tracked part at now - delay.
      for (const [id, entry] of interpMap) {
        if (corrNow - entry.lastPush > 2000) {
          // The stream went idle (the part settled server-side): stop
          // tracking; the proxy + mesh hold the last known transform.
          interpMap.delete(id);
          continue;
        }
        const samples = entry.samples;
        const renderT = corrNow - PART_INTERP_DELAY_MS;
        let ax: number, ay: number, az: number, arx: number, ary: number, arz: number;
        if (samples.length === 1 || renderT <= samples[0].t) {
          ({ x: ax, y: ay, z: az, rx: arx, ry: ary, rz: arz } = samples[0]);
        } else if (renderT >= samples[samples.length - 1].t) {
          const last = samples[samples.length - 1];
          ({ x: ax, y: ay, z: az, rx: arx, ry: ary, rz: arz } = last);
        } else {
          let lo = 0, hi = samples.length - 1;
          while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (samples[mid].t <= renderT) lo = mid; else hi = mid - 1;
          }
          const A = samples[lo], B = samples[lo + 1];
          const span = B.t - A.t;
          if (span > PART_INTERP_GAP_MS || span <= 1) {
            ({ x: ax, y: ay, z: az, rx: arx, ry: ary, rz: arz } = A);
          } else {
            const alpha = (renderT - A.t) / span;
            ax = A.x + (B.x - A.x) * alpha;
            ay = A.y + (B.y - A.y) * alpha;
            az = A.z + (B.z - A.z) * alpha;
            arx = A.rx + (B.rx - A.rx) * alpha;
            ary = A.ry + (B.ry - A.ry) * alpha;
            arz = A.rz + (B.rz - A.rz) * alpha;
          }
        }
        // pass 28: neutral immediate-write for the streamed keyframe
        // transform (was the raw cannon body position + quaternion).
        world.setBodyTransformImmediate(
          id,
          { x: ax, y: ay, z: az },
          { x: arx, y: ary, z: arz },
        );
        const pb = world.bodies.get(id);
        if (pb) {
          pb.position = { x: ax, y: ay, z: az };
          pb.rotation = { x: arx, y: ary, z: arz };
        }
        const mesh = getRegisteredMesh(id);
        if (mesh) {
          mesh.position.set(ax, ay, az);
          mesh.rotation.set(arx * Math.PI / 180, ary * Math.PI / 180, arz * Math.PI / 180);
        }
      }
      // Sound cues the server relayed (rule-driven sounds) play locally.
      for (const fx of drainFx()) {
        playSound(fx.name, fx.volume);
      }
    }

    // Step physics for all bodies (in server mode: ONLY the local character
    // is dynamic - the proxies are static colliders at the streamed
    // transforms, so this step moves the character against the world as it
    // is rendered).
    world.step(dt);

    // v7.1: client-side when_touched('parts') firing. The server-side
    // authority has its own version of this in world-runtime.ts; in Test
    // Play (single-player) we need to fire it here so 'parts' touch rules
    // work without a server. Fires on the LANDING FRAME (the step a part
    // transitions from !grounded to grounded) - same semantics as the
    // server. Skipped in server mode (the authority owns it).
    if (!serverMode) {
      const currentObjects2 = useStudioStore.getState().objects;
      for (const id of activeIds) {
        const body = world.bodies.get(id);
        if (!body || body.anchored) continue;
        const wasGrounded = (body as any)._wasGrounded === true;
        if (body.isGrounded && !wasGrounded) {
          // Fire on the moving part itself (legacy semantics: "I touched
          // something"). No actorName - the thing it landed on is unknown
          // here (could be terrain, the baseplate, or another part).
          try { weildCodeEngine.handleTouch(id, 'parts'); } catch { /* never kill the loop */ }
          try { weluRuntime.handleTouch(id, 'parts'); } catch { /* never kill the loop */ }
          // Also fire on the part it landed on (correct "something touched
          // me" semantics), passing the touching part's name as actorName
          // so the new partNames filter works.
          const idHalfH = body.size.y / 2;
          const idBottom = body.position.y - idHalfH;
          const idObj = currentObjects2.get(id);
          const touchingName = idObj && isPart(idObj) ? idObj.name : undefined;
          world.bodies.forEach((other) => {
            if (other.id === id) return;
            if (!other.canCollide) return;
            const dx = Math.abs(other.position.x - body.position.x);
            const dz = Math.abs(other.position.z - body.position.z);
            if (dx > (other.size.x + body.size.x) / 2 + 0.05) return;
            if (dz > (other.size.z + body.size.z) / 2 + 0.05) return;
            const otherTop = other.position.y + other.size.y / 2;
            if (Math.abs(otherTop - idBottom) > 0.25) return;
            try { weildCodeEngine.handleTouch(other.id, 'parts', undefined, touchingName); } catch { /* never kill the loop */ }
            try { weluRuntime.handleTouch(other.id, 'parts', undefined, touchingName); } catch { /* never kill the loop */ }
          });
        }
        (body as any)._wasGrounded = body.isGrounded;
      }
    }

    // Update water state (only for active bodies - anchored parts don't float)
    const currentTerrainSettings = useStudioStore.getState().terrainSettings;
    const currentShowTerrain = useStudioStore.getState().showTerrain;
    if (currentShowTerrain && currentTerrainSettings.waterHeight) {
      for (const id of activeIds) {
        world.setWaterState(id, currentTerrainSettings.waterHeight);
      }
    }

    // Sync physics back for visual updates.
    //
    // v13.4 PERF: two-tier sync. Writing every moving part to the React store
    // each frame re-rendered hundreds of PartMesh components 60x/second - now:
    //   1. IMPERATIVE (every frame): move the actual THREE meshes directly.
    //      Zero React involvement - this is how the scene graph is meant to
    //      be animated. Restoring on stop is automatic: stopPlayMode replaces
    //      the objects and React re-renders meshes at their snapshot positions.
    //   2. STORE (4 Hz): a throttled batched write so WeildCode rules, the
    //      properties panel, and anything else reading obj.position sees
    //      near-current values without per-frame React churn.
    // Double-check isPlaying before writing (snapshot restore may have just happened)
    if (!useStudioStore.getState().playState.isPlaying) return;
    const storeSyncAccum = storeSyncAccumRef.current;
    storeSyncAccum.t += dt;
    const doStoreSync = storeSyncAccum.t >= 0.25;
    if (doStoreSync) storeSyncAccum.t = 0;
    const syncUpdates: Array<{ id: string; position: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number } }> = [];

    for (const id of activeIds) {
      const body = world.bodies.get(id);
      if (!body || body.anchored) continue;
      // Sleeping bodies haven't moved - skip everything for them
      if (world.isBodySleeping(id)) continue;

      // 1. Imperative visual sync (radians for three.js, degrees stay in store)
      const mesh = getRegisteredMesh(id);
      if (mesh) {
        mesh.position.set(body.position.x, body.position.y, body.position.z);
        mesh.rotation.set(
          body.rotation.x * Math.PI / 180,
          body.rotation.y * Math.PI / 180,
          body.rotation.z * Math.PI / 180,
        );
      }

      // 2. Throttled store sync (for rules / UI readers)
      if (doStoreSync) {
        syncUpdates.push({
          id,
          position: { x: body.position.x, y: body.position.y, z: body.position.z },
          rotation: { x: body.rotation.x, y: body.rotation.y, z: body.rotation.z },
        });
      }

      // v13.4: when_touched ('parts') - fire on the landing frame only.
      // An unanchored body that just became grounded touched whatever it
      // landed on. The engine fires the rule on THIS part (the mover).
      const wasGrounded = wasGroundedRef.current.get(id);
      if (body.isGrounded && !wasGrounded) {
        weildCodeEngine.handleTouch(id, 'parts');
        try { weluRuntime.handleTouch(id, 'parts'); } catch { /* never kill the loop */ }
      }
      wasGroundedRef.current.set(id, body.isGrounded);
    }
    if (syncUpdates.length > 0) {
      useStudioStore.getState().syncPhysicsPositions(syncUpdates);
    }

  });

  if (!isPlaying) return null;

  return null; // No character - just physics simulation
}

// Play Character (controllable character during Test Play mode)

export function PlayCharacter({ orbitControlsRef }: { orbitControlsRef: React.MutableRefObject<any> }) {
  // v13.4 PERF: narrow selectors (this component used to re-render on every
  // store change - including its own 60 fps setPlayState writes).
  const playState = useStudioStore((s) => s.playState);
  const setPlayState = useStudioStore((s) => s.setPlayState);
  const objects = useStudioStore((s) => s.objects);
  const avatar = useStudioStore((s) => s.avatar);
  const controllerRef = useRef<CharacterController | null>(null);
  const groupRef = useRef<THREE.Group>(null);
  const walkPhaseRef = useRef(0);
  const isJumpingRef = useRef(false);
  const lastHPRef = useRef(100);  // tracks previous health for death detection
  // v13.4: reused scratch array for nearby-body collection (zero per-frame alloc)
  const nearbyBodiesRef = useRef<PhysicsBody[]>([]);
  // v13.4: when_touched support - parts the character is currently touching
  const touchedRef = useRef<Set<string>>(new Set());

  // Initialize character controller when test play mode starts
  useEffect(() => {
    if (!playState.isPlaying || !playState.isTestPlay) {
      controllerRef.current = null;
      return;
    }

    // Find spawn point: check for spawn point parts first, then fall back to world origin
    let spawnPos: { x: number; y: number; z: number } = { x: 0, y: 1, z: 0 };
    objects.forEach((obj) => {
      if (isPart(obj) && obj.isSpawnPoint) {
        spawnPos = { x: obj.position.x, y: obj.position.y + 1, z: obj.position.z };
      }
    });

    const controller = new CharacterController(spawnPos);
    controllerRef.current = controller;

    // Set initial character position in store
    setPlayState({
      characterPosition: { ...spawnPos },
      characterVelocity: { x: 0, y: 0, z: 0 },
      isGrounded: false,
      characterRotation: 0,
    });
  }, [playState.isPlaying, playState.isTestPlay]);

  // Frame update: step the character controller and sync to store + visual
  useFrame((_, delta) => {
    // Read directly from store to avoid stale closure
    const currentPlayState = useStudioStore.getState().playState;
    if (!currentPlayState.isPlaying || !currentPlayState.isTestPlay || !controllerRef.current) return;

    const controller = controllerRef.current;
    const dt = Math.min(delta, 1 / 30);

    // Get physics bodies NEAR the character from the PhysicsSimulation's world
    // (stored on window). v13.4 PERF: the old code copied ALL bodies (5,801 on
    // the city map) into a fresh array every single frame.
    const world = (window as any).__weildPhysicsWorld as PhysicsWorld | undefined;
    const bodies = nearbyBodiesRef.current;
    if (world) {
      world.getBodiesNear(
        controller.position.x,
        controller.position.y + controller.capsuleHeight / 2,
        controller.position.z,
        6,
        bodies,
      );
    } else {
      bodies.length = 0;
    }

    // Step the character controller
    controller.step(dt, playInput, bodies);

    // WeildCode when_touched (player)
    // v13.4 FIX: this is how "when touched by the player" rules are SUPPOSED to
    // work - fire on the WORLD parts the character overlaps (enter = fire once,
    // leave = re-arm). The old code fired when_touched on the character's own
    // body parts instead, so player-touch rules on world parts never ran.
    if (world) {
      const newlyTouched: string[] = [];
      const stillTouched = new Set<string>();
      for (const body of bodies) {
        if (!body.canCollide) continue;
        const r = controller.capsuleRadius + 0.1;
        if (Math.abs(body.position.x - controller.position.x) > r + body.size.x / 2) continue;
        if (Math.abs(body.position.z - controller.position.z) > r + body.size.z / 2) continue;
        const feetY = controller.position.y;
        const headY = controller.position.y + controller.capsuleHeight;
        if (feetY > body.position.y + body.size.y / 2 + 0.25) continue;
        if (headY < body.position.y - body.size.y / 2) continue;
        stillTouched.add(body.id);
        if (!touchedRef.current.has(body.id)) newlyTouched.push(body.id);
      }
      for (const id of newlyTouched) {
        // v7.1: pass the local username so the new playerNames filter
        // can match against it in Test Play.
        weildCodeEngine.handleTouch(id, 'player', weildCodeEngine.getLocalUsername());
        try { weluRuntime.handleTouch(id, 'player', weildCodeEngine.getLocalUsername(), weildCodeEngine.getLocalUsername()); } catch { /* never kill the loop */ }
      }
      touchedRef.current = stillTouched;
    }

    // Safety net: if character falls below y=-50, respawn at spawn point
    if (controller.position.y < -50) {
      const state = useStudioStore.getState();
      let spawnPos = { x: 0, y: 5, z: 0 };
      state.objects.forEach((obj) => {
        if (isPart(obj) && obj.isSpawnPoint) {
          spawnPos = { x: obj.position.x, y: obj.position.y + 2, z: obj.position.z };
        }
      });
      controller.position = { ...spawnPos };
      controller.velocity = { x: 0, y: 0, z: 0 };
    }

    // Teleport handling
    // WeildCode rules (teleport_player, teleport_player_to_part) set
    // playState.teleportPosition to request a teleport. PlayCharacter picks
    // it up here, moves the controller to the new position, and clears the
    // request. The controller can't be touched directly by the engine (it
    // lives inside this component), so this indirection is necessary.
    if (currentPlayState.teleportPosition) {
      controller.position = { ...currentPlayState.teleportPosition };
      controller.velocity = { x: 0, y: 0, z: 0 };
      // Clear the teleport request so it only fires once
      useStudioStore.getState().setPlayState({ teleportPosition: null });
    }

    // Death + respawn handling
    // When health hits 0 (kill_player or damage), respawn at the spawn point
    // and restore full health. Uses a ref to only trigger once per death.
    {
      const currentHp = useStudioStore.getState().playState.characterHealth;
      if (currentHp <= 0 && lastHPRef.current > 0) {
        // Find spawn point
        let spawnPos = { x: 0, y: 5, z: 0 };
        useStudioStore.getState().objects.forEach((obj) => {
          if (isPart(obj) && obj.isSpawnPoint) {
            spawnPos = { x: obj.position.x, y: obj.position.y + 2, z: obj.position.z };
          }
        });
        controller.position = { ...spawnPos };
        controller.velocity = { x: 0, y: 0, z: 0 };
        const maxHp = useStudioStore.getState().playState.characterMaxHealth;
        useStudioStore.getState().setPlayState({
          characterHealth: maxHp,
          teleportPosition: null,
        });
      }
      lastHPRef.current = currentHp;
    }

    // Update walk animation phase
    const isMoving = playInput.forward || playInput.backward || playInput.left || playInput.right;
    if (isMoving && controller.isGrounded) {
      walkPhaseRef.current += dt * 8; // walking animation speed
    } else {
      walkPhaseRef.current *= 0.9; // slow down to idle
    }

    isJumpingRef.current = !controller.isGrounded;

    // Sync position to store
    setPlayState({
      characterPosition: { ...controller.position },
      characterVelocity: { ...controller.velocity },
      isGrounded: controller.isGrounded,
      characterRotation: controller.rotationY,
    });

    // Update visual position
    if (groupRef.current) {
      groupRef.current.position.set(controller.position.x, controller.position.y, controller.position.z);
      groupRef.current.rotation.y = controller.rotationY;
    }

    // Camera follow: lerp orbit controls target to character
    if (orbitControlsRef.current) {
      const target = new THREE.Vector3(
        controller.position.x,
        controller.position.y + 1.0, // look at character center (waist height)
        controller.position.z
      );
      orbitControlsRef.current.target.lerp(target, 0.1);
      orbitControlsRef.current.update();
    }
  });

  if (!playState.isPlaying) return null;

  // Only render character during Test Play (not regular Play mode)
  if (!playState.isTestPlay) return null;

  return (
    <group ref={groupRef} position={[playState.characterPosition.x, playState.characterPosition.y, playState.characterPosition.z]}>
      <WeildBuildCharacter
        avatar={avatar || DEFAULT_AVATAR}
        animate
        walkPhaseRef={walkPhaseRef}
        isJumpingRef={isJumpingRef}
      />
    </group>
  );
}

// Simulation Only (inline physics, no character, editor stays active)

function SimulationOnly() {
  const { simulationState, objects, physicsSettings, joints, terrainSettings, showTerrain, updateObject, addConsoleMessage } = useStudioStore();
  const worldRef = useRef<PhysicsWorld | null>(null);

  // Initialize / rebuild physics world when simulation starts
  useEffect(() => {
    if (!simulationState.isSimulating) {
      worldRef.current = null;
      return;
    }

    const world = new PhysicsWorld(physicsSettings);
    worldRef.current = world;

    // Add all parts to the physics world - including spawn points (they're real
    // parts now, with collision, so the character can stand on them).
    objects.forEach((obj) => {
      if (isPart(obj) && !obj.isCharacterPart && obj.showInWorld !== false) {
        world.addBody(obj);
      }
    });

    // Add terrain heightmap + trees as collidable surfaces (same as play mode)
    const currentState = useStudioStore.getState();
    if (currentState.terrainHeightmap) {
      world.addTerrain(currentState.terrainHeightmap);
    }
    if (currentState.treeInstances.length > 0) {
      world.addTrees(currentState.treeInstances);
    }

    // Add joints
    world.joints = [...joints];

    addConsoleMessage('info', 'Inline simulation active. Unanchored parts will fall.');
  }, [simulationState.isSimulating]);

  // Physics step via useFrame - only for simulation mode
  useFrame((_, delta) => {
    // Read directly from store to avoid stale closure
    if (!useStudioStore.getState().simulationState.isSimulating || !worldRef.current) return;

    const world = worldRef.current;
    const dt = Math.min(delta, 1 / 30);
    const currentObjects = useStudioStore.getState().objects;
    const currentUpdateObject = useStudioStore.getState().updateObject;

    // Sync body movers from store to physics world (handles explosions, etc.)
    // v13.4 PERF: only parts with body movers or changed anchor state matter
    // here - skip the vast majority with cheap early-outs.
    currentObjects.forEach((obj) => {
      if (!isPart(obj)) return;
      let body = world.bodies.get(obj.id);
      if (!body) return;

      // v7.1 FIX: canCollide flipped by a rule (modify_property) or the
      // properties panel. Push the change into the CANNON body (filters +
      // body creation/removal) so the part actually starts/stops colliding.
      if (body.canCollide !== obj.canCollide) {
        try { world.refreshBodyCanCollide(obj); } catch { /* never kill the pass */ }
        body = world.bodies.get(obj.id);
        if (!body) return;
      }

      const storeMovers = obj.bodyMovers || [];
      if (storeMovers.length === 0 && body.bodyMovers.length === 0 && body.anchored === obj.anchored) {
        // Anchored position sync (user may drag parts during simulation)
        if (obj.anchored) {
          if (body.position.x !== obj.position.x || body.position.y !== obj.position.y || body.position.z !== obj.position.z) {
            body.position.x = obj.position.x;
            body.position.y = obj.position.y;
            body.position.z = obj.position.z;
            body._anchoredDirty = true;
          }
        }
        return; // fast path - nothing else to do for this part
      }

      // Check for new/changed body movers - convert explosion forces to impulses
      const explosionMovers: string[] = [];

      for (const mover of storeMovers) {
        if (mover.id.startsWith('explosion_') && mover.enabled) {
          if (mover.type === 'BodyForce' && mover.force) {
            world.addImpulse(obj.id, mover.force, 0.15);
          }
          explosionMovers.push(mover.id);
        }
      }

      // Remove processed explosion movers from store
      if (explosionMovers.length > 0) {
        const remaining = storeMovers.filter(m => !explosionMovers.includes(m.id));
        currentUpdateObject(obj.id, { bodyMovers: remaining } as any);
        body.bodyMovers = [...remaining];
      } else {
        // Sync non-explosion body movers if they differ
        if (body.bodyMovers.length !== storeMovers.length) {
          body.bodyMovers = [...storeMovers];
        } else {
          for (let i = 0; i < storeMovers.length; i++) {
            if (body.bodyMovers[i]?.id !== storeMovers[i]?.id) {
              body.bodyMovers = [...storeMovers];
              break;
            }
          }
        }
      }

      // Sync anchored state changes during simulation
      if (body.anchored !== obj.anchored) {
        body.anchored = obj.anchored;
        if (!obj.anchored) {
          body.isAwake = true;
        }
      }

      // For anchored parts, sync position from store (user may have moved them via transform controls)
      if (obj.anchored) {
        body.position.x = obj.position.x;
        body.position.y = obj.position.y;
        body.position.z = obj.position.z;
      }
    });

    // Sync joints from store (v13.8: compare IDs, not just length)
    const storeJoints = useStudioStore.getState().joints;
    if (storeJoints.length !== world.joints.length || storeJoints.some((j, i) => j.id !== world.joints[i]?.id || j.enabled !== world.joints[i]?.enabled)) {
      world.joints = [...storeJoints];
    }

    // Step physics for all bodies (no character)
    world.step(dt);

    // Update water state for all bodies
    const currentTerrainSettings = useStudioStore.getState().terrainSettings;
    const currentShowTerrain = useStudioStore.getState().showTerrain;
    if (currentShowTerrain && currentTerrainSettings.waterHeight) {
      for (const body of world.bodies.values()) {
        if (body.anchored) continue;
        world.setWaterState(body.id, currentTerrainSettings.waterHeight);
      }
    }

    // Sync physics back to store - only for unanchored parts
    // v13.4 PERF: one batched write (see syncPhysicsPositions)
    // Double-check simulation is still active before writing
    if (!useStudioStore.getState().simulationState.isSimulating) return;
    const simUpdates: Array<{ id: string; position: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number } }> = [];
    currentObjects.forEach((obj) => {
      if (!isPart(obj)) return;
      const body = world.bodies.get(obj.id);
      if (!body || body.anchored) return;

      const dx = Math.abs(body.position.x - obj.position.x);
      const dy = Math.abs(body.position.y - obj.position.y);
      const dz = Math.abs(body.position.z - obj.position.z);

      if (dx > 0.01 || dy > 0.01 || dz > 0.01) {
        simUpdates.push({
          id: obj.id,
          position: { x: body.position.x, y: body.position.y, z: body.position.z },
          rotation: { x: body.rotation.x, y: body.rotation.y, z: body.rotation.z },
        });
      }
    });
    if (simUpdates.length > 0) {
      useStudioStore.getState().syncPhysicsPositions(simUpdates);
    }
  });

  return null; // No visual - the editor remains as-is
}

// Terrain Mesh (v2)
// New terrain system: seed-driven procedural heightmap + brush-editable surface.
// The heightmap is stored in the studio store (terrainHeightmap). Rendering reads
// from that heightmap and builds an instanced block field - one block per cell,
// sized to match the cell's height. This keeps the world's blocky aesthetic while
// delivering smooth, natural terrain shapes (no harsh spikes).

import {
  generateTreeBlocks,
  getHeightAt as getHeightAtV2,
  terrainWorldSize,
  getCellColor,
} from '@/lib/terrain-v2';
import type { TreeBlock } from '@/lib/terrain-v2';

function TerrainMeshV2() {
  const { showTerrain, terrainHeightmap, terrainConfig, terrainColor, terrainLayers, activeTool, brushSettings, brushPaintColor } = useStudioStore();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const [cursor, setCursor] = useState<{ x: number; z: number } | null>(null);
  const isPointerDownRef = useRef(false);
  const lastBrushPosRef = useRef<{ x: number; z: number } | null>(null);

  const isBrush = activeTool.startsWith('Brush');
  const isPlaceTree = activeTool === 'PlaceTree';
  const isInteractive = (isBrush || isPlaceTree) && !!terrainHeightmap;

  // Build geometry + color data for the heightmap.
  //
  // Each grid cell produces (1 + terrainLayers.length) block instances:
  //   • 1 surface block (colored by biome/paint)
  //   • 1 block per terrain layer (colored by the layer's color, unless painted)
  //
  // Surface block: spans from (topY - 1) to topY, so it's always 1 block thick.
  // Layer blocks: each layer's thickness determines how many blocks deep it goes,
  //   but we render each layer as a SINGLE scaled block (not N individual blocks)
  //   for performance - so a layer with thickness=3 becomes one block of height 3.
  //
  // Colors use getCellColor() which respects paint overrides → layer colors →
  // biome fallback.
  const buildData = useMemo(() => {
    if (!showTerrain || !terrainHeightmap) return null;

    const { width, length, cellSize, heights } = terrainHeightmap;
    const halfW = (width * cellSize) / 2;
    const halfL = (length * cellSize) / 2;
    const baseY = terrainConfig.baseHeight;
    const seaLevel = terrainConfig.seaLevel;
    const amplitude = terrainConfig.amplitude;

    // Total instances: 1 surface block + 1 block per layer, per cell
    const blocksPerCell = 1 + terrainLayers.length;
    const count = width * length * blocksPerCell;
    const dummy = new THREE.Object3D();
    const matrices = new Float32Array(count * 16);
    // Store color hex strings - we'll convert to THREE.Color in the effect.
    // Using strings avoids color-space double-conversion issues.
    const colorHexes: string[] = new Array(count);

    // Biome fallback colors (used when no paint and no layers)
    const sandHex = '#d9c89a';
    const grassHex = terrainColor;
    const dirtHex = '#8b7355';
    const snowHex = '#f0f0f0';
    const underwaterHex = '#5a7b8a';

    let instanceIdx = 0;

    for (let x = 0; x < width; x++) {
      for (let z = 0; z < length; z++) {
        const gridIdx = x * length + z;
        const h = Math.max(baseY, heights[gridIdx]);
        const worldX = (x + 0.5) * cellSize - halfW;
        const worldZ = (z + 0.5) * cellSize - halfL;
        const topY = Math.round(h);

        // Surface block (1 block thick at the top)
        // Color: paint override → biome color based on height
        let surfaceHex: string;
        if (topY < seaLevel) {
          surfaceHex = underwaterHex;
        } else if (topY <= seaLevel + 0.5) {
          surfaceHex = sandHex;
        } else if (topY < seaLevel + amplitude * 0.35) {
          surfaceHex = grassHex;
        } else if (topY < seaLevel + amplitude * 0.7) {
          surfaceHex = dirtHex;
        } else {
          surfaceHex = snowHex;
        }
        // If there are layers, the surface block uses layer[0]'s color (or paint)
        const surfaceColor = terrainLayers.length > 0
          ? getCellColor(terrainHeightmap, gridIdx, 0, terrainLayers, surfaceHex)
          : getCellColor(terrainHeightmap, gridIdx, 0, [], surfaceHex);

        const surfaceBottomY = topY - 1;
        dummy.position.set(worldX, (topY + surfaceBottomY) / 2, worldZ);
        dummy.scale.set(cellSize, 1, cellSize);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        matrices.set(dummy.matrix.elements, instanceIdx * 16);
        colorHexes[instanceIdx] = surfaceColor;
        instanceIdx++;

        // Layer blocks (one scaled block per layer, stacked below surface)
        let currentTop = surfaceBottomY; // bottom of the surface block
        for (let li = 0; li < terrainLayers.length; li++) {
          const layer = terrainLayers[li];
          const layerThickness = Math.max(1, layer.thickness);
          const layerBottom = currentTop - layerThickness;
          const layerColor = getCellColor(
            terrainHeightmap,
            gridIdx,
            1 + li, // depth below surface = 1 for first layer, 2 for second, etc.
            terrainLayers,
            surfaceHex
          );

          dummy.position.set(worldX, (currentTop + layerBottom) / 2, worldZ);
          dummy.scale.set(cellSize, layerThickness, cellSize);
          dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix();
          matrices.set(dummy.matrix.elements, instanceIdx * 16);
          colorHexes[instanceIdx] = layerColor;
          instanceIdx++;

          currentTop = layerBottom;
        }
      }
    }

    return { count: instanceIdx, matrices, colorHexes, cellSize };
  }, [showTerrain, terrainHeightmap, terrainConfig, terrainColor, terrainLayers]);

  // Apply to instanced mesh
  useEffect(() => {
    if (!meshRef.current || !buildData) return;
    const dummy = new THREE.Object3D();
    const colorObj = new THREE.Color();
    for (let i = 0; i < buildData.count; i++) {
      dummy.matrix.fromArray(buildData.matrices, i * 16);
      meshRef.current.setMatrixAt(i, dummy.matrix);
      // Use the hex string directly - THREE.Color handles sRGB→linear conversion
      colorObj.set(buildData.colorHexes[i]);
      meshRef.current.setColorAt(i, colorObj);
    }
    meshRef.current.instanceMatrix.needsUpdate = true;
    if (meshRef.current.instanceColor) meshRef.current.instanceColor.needsUpdate = true;
    meshRef.current.computeBoundingSphere();
  }, [buildData]);

  // Geometry: 1×1×1 box, scaled per-instance
  const boxGeo = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);

  // Sync brush type when active tool changes
  useEffect(() => {
    if (isBrush) {
      const brushType = activeTool.slice(5).toLowerCase() as any;
      const updates: any = { type: brushType };
      if (brushType === 'paint') updates.paintColor = useStudioStore.getState().brushPaintColor;
      useStudioStore.getState().setBrushSettings(updates);
    }
  }, [activeTool, isBrush]);

  // Sync paint color
  useEffect(() => {
    if (brushSettings.type === 'paint' && brushPaintColor) {
      useStudioStore.getState().setBrushSettings({ paintColor: brushPaintColor });
    }
  }, [brushPaintColor, brushSettings.type]);

  // Pointer handlers - attached to a transparent plane at ground level.
  // The plane is visible (opacity=0) so R3F raycasts against it. The terrain
  // instancedMesh has no pointer handlers, so R3F propagates events through it
  // to this plane. e.point gives the XZ intersection at y=0, which is correct
  // for brush application (the heightmap is a 2D grid indexed by XZ).
  const handlePointerMove = useCallback((e: ThreeEvent<PointerEvent>) => {
    if (!isInteractive) return;
    setCursor({ x: e.point.x, z: e.point.z });

    if (isBrush && isPointerDownRef.current && lastBrushPosRef.current) {
      useStudioStore.getState().applyBrushStroke(
        lastBrushPosRef.current.x,
        lastBrushPosRef.current.z,
        e.point.x,
        e.point.z
      );
    }
    if (isBrush) {
      lastBrushPosRef.current = { x: e.point.x, z: e.point.z };
    }
  }, [isInteractive, isBrush]);

  const handlePointerDown = useCallback((e: ThreeEvent<PointerEvent>) => {
    if (!isInteractive) return;
    e.stopPropagation();
    isPointerDownRef.current = true;
    lastBrushPosRef.current = { x: e.point.x, z: e.point.z };

    if (isBrush) {
      useStudioStore.getState().applyBrushAt(e.point.x, e.point.z);
    } else if (isPlaceTree) {
      const hm = useStudioStore.getState().terrainHeightmap;
      if (hm) {
        // Check if the click is within the terrain bounds - don't place trees
        // off the terrain (above the void).
        const { width, length, cellSize } = hm;
        const halfW = (width * cellSize) / 2;
        const halfL = (length * cellSize) / 2;
        if (Math.abs(e.point.x) > halfW || Math.abs(e.point.z) > halfL) {
          useStudioStore.getState().addConsoleMessage('warn', 'Cannot place tree outside the terrain. Click on the terrain surface.');
          return;
        }
        const surfaceY = getHeightAtV2(hm, e.point.x, e.point.z);
        useStudioStore.getState().addTree({
          position: { x: e.point.x, y: surfaceY, z: e.point.z },
          variant: useStudioStore.getState().activeTreeVariant,
        });
        useStudioStore.getState().addConsoleMessage(
          'success',
          `Placed ${useStudioStore.getState().activeTreeVariant} tree at (${e.point.x.toFixed(1)}, ${surfaceY.toFixed(1)}, ${e.point.z.toFixed(1)})`
        );
      }
    }
  }, [isInteractive, isBrush, isPlaceTree]);

  const handlePointerUp = useCallback(() => {
    isPointerDownRef.current = false;
    lastBrushPosRef.current = null;
  }, []);

  // Clean up when leaving interactive mode
  useEffect(() => {
    if (!isInteractive) {
      setCursor(null);
      isPointerDownRef.current = false;
      lastBrushPosRef.current = null;
    }
  }, [isInteractive]);

  // Get cursor Y for rendering the ring (sample the heightmap)
  const cursorY = cursor && terrainHeightmap ? getHeightAtV2(terrainHeightmap, cursor.x, cursor.z) : 0;
  const worldSize = terrainHeightmap ? terrainWorldSize(terrainHeightmap) : { width: 0, length: 0 };

  if (!showTerrain || !buildData || !terrainHeightmap) return null;

  return (
    <>
      <instancedMesh
        ref={meshRef}
        args={[boxGeo, undefined, buildData.count]}
        castShadow
        receiveShadow
      >
        {/* NOTE: Do NOT set vertexColors - that looks for geometry vertex colors (which
            don't exist) and makes everything black. Three.js auto-applies instanceColor
            when setColorAt is used. */}
        <meshStandardMaterial roughness={0.85} metalness={0} />
      </instancedMesh>

      {/* Transparent plane at y=0 - captures pointer events for brushes and tree placement.
          Must be visible=true with opacity=0 (R3F skips raycasting for visible=false objects).
          Positioned at y=0 (ground level); e.point gives XZ at ground level. */}
      {isInteractive && (
        <mesh
          position={[0, 0, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          onPointerMove={handlePointerMove}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
        >
          <planeGeometry args={[worldSize.width * 3, worldSize.length * 3]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      )}

      {/* Brush cursor circle - follows the mouse on the terrain surface */}
      {isBrush && cursor && (
        <mesh position={[cursor.x, cursorY + 0.5, cursor.z]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[brushSettings.size * 0.7, brushSettings.size, 32]} />
          <meshBasicMaterial
            color={
              brushSettings.type === 'paint'
                ? (brushSettings.paintColor || brushPaintColor)
                : brushSettings.type === 'lower' || brushSettings.type === 'erode'
                ? '#ff5555'
                : '#55ff88'
            }
            transparent
            opacity={0.9}
            depthTest={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}

      {/* Tree placement cursor */}
      {isPlaceTree && cursor && (
        <mesh position={[cursor.x, cursorY + 0.5, cursor.z]}>
          <coneGeometry args={[0.3, 1, 6]} />
          <meshBasicMaterial color="#88ff88" transparent opacity={0.7} depthTest={false} />
        </mesh>
      )}
    </>
  );
}

// Water Bodies Renderer (v2)
// Each water body is an independent translucent box with wave animation
// and an optional flow-direction arrow visualization.

function WaterBodiesRenderer() {
  const waterBodies = useStudioStore((s) => s.waterBodies);

  if (waterBodies.length === 0) return null;

  return (
    <group>
      {waterBodies.map((body) => (
        <WaterBodyMesh key={body.id} body={body} />
      ))}
    </group>
  );
}

function WaterBodyMesh({ body }: { body: import('@/lib/terrain-v2').WaterBody }) {
  const meshRef = useRef<THREE.Mesh>(null);
  // Slight wave animation on the surface
  useFrame((state) => {
    if (!meshRef.current || !body.enabled) return;
    const t = state.clock.elapsedTime;
    meshRef.current.position.y = body.position.y + Math.sin(t * 0.8) * body.waveAmplitude * 0.3;
  });

  if (!body.enabled) return null;

  // Flow arrow direction (only when current is non-zero)
  const flowLen = Math.sqrt(
    body.flowDirection.x ** 2 + body.flowDirection.y ** 2 + body.flowDirection.z ** 2
  );
  const flowAngle = Math.atan2(body.flowDirection.z, body.flowDirection.x);

  return (
    <group position={[body.position.x, 0, body.position.z]}>
      {/* Water volume - a translucent box centered at body.position.y, depth = body.size.y */}
      <mesh
        ref={meshRef}
        position={[0, body.position.y - body.size.y / 2, 0]}
        receiveShadow
      >
        <boxGeometry args={[body.size.x, body.size.y, body.size.z]} />
        <meshStandardMaterial
          color={body.color}
          transparent
          opacity={1 - body.transparency}
          roughness={0.1}
          metalness={0.2}
          depthWrite={false}
        />
      </mesh>
      {/* Flow direction arrow (visible only when currentStrength > 0) */}
      {body.currentStrength > 0 && flowLen > 0 && (
        <group position={[0, body.position.y + 0.5, 0]} rotation={[0, -flowAngle, 0]}>
          <mesh position={[0, 0, 0]}>
            <coneGeometry args={[0.4, 1.2, 4]} />
            <meshStandardMaterial
              color="#ffffff"
              emissive="#ffffff"
              emissiveIntensity={0.3}
              transparent
              opacity={0.7}
            />
          </mesh>
        </group>
      )}
    </group>
  );
}

// Tree Instances Renderer (v2)
// Renders all trees in treeInstances. Each tree is composed of blocky cubes
// (trunk + canopy). We collect all blocks across all trees, group by color,
// and render each color group as a single InstancedMesh for performance.

function TreeInstancesRenderer() {
  const treeInstances = useStudioStore((s) => s.treeInstances);

  // Compute all blocks across all trees, grouped by color
  const groupedBlocks = useMemo(() => {
    const byColor = new Map<string, { position: THREE.Vector3; size: THREE.Vector3 }[]>();
    for (const tree of treeInstances) {
      const blocks = generateTreeBlocks(tree);
      for (const b of blocks) {
        const key = b.color;
        let arr = byColor.get(key);
        if (!arr) {
          arr = [];
          byColor.set(key, arr);
        }
        arr.push({
          position: new THREE.Vector3(b.position.x, b.position.y, b.position.z),
          size: new THREE.Vector3(b.size.x, b.size.y, b.size.z),
        });
      }
    }
    return Array.from(byColor.entries()).map(([color, blocks]) => ({ color, blocks }));
  }, [treeInstances]);

  if (groupedBlocks.length === 0) return null;

  return (
    <group>
      {groupedBlocks.map(({ color, blocks }) => (
        <TreeColorGroup key={color} color={color} blocks={blocks} />
      ))}
    </group>
  );
}

function TreeColorGroup({ color, blocks }: { color: string; blocks: { position: THREE.Vector3; size: THREE.Vector3 }[] }) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const boxGeo = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);

  useEffect(() => {
    if (!meshRef.current) return;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < blocks.length; i++) {
      dummy.position.copy(blocks[i].position);
      dummy.scale.copy(blocks[i].size);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      meshRef.current.setMatrixAt(i, dummy.matrix);
    }
    meshRef.current.instanceMatrix.needsUpdate = true;
    meshRef.current.computeBoundingSphere();
  }, [blocks]);

  return (
    <instancedMesh ref={meshRef} args={[boxGeo, undefined, blocks.length]} castShadow receiveShadow>
      <meshStandardMaterial color={color} roughness={0.85} metalness={0} />
    </instancedMesh>
  );
}

// Brush Cursor + Click Handler
// Renders a circle on the terrain under the cursor showing where the brush
// will apply. Handles clicks/drags to apply the active brush tool.

function isBrushTool(tool: string): tool is
  | 'BrushRaise' | 'BrushLower' | 'BrushSmooth'
  | 'BrushFlatten' | 'BrushErode' | 'BrushSculpt' | 'BrushPaint' {
  return tool.startsWith('Brush');
}

function brushToolToBrushType(tool: string): import('@/lib/terrain-v2').BrushType {
  // Strip the 'Brush' prefix and lowercase the first char
  const suffix = tool.slice(5); // 'Raise', 'Lower', etc.
  return suffix.toLowerCase() as import('@/lib/terrain-v2').BrushType;
}

function BrushCursor() {
  const { activeTool, terrainHeightmap, brushSettings, brushPaintColor } = useStudioStore();
  const [cursor, setCursor] = useState<{ x: number; y: number; z: number } | null>(null);
  const isPointerDownRef = useRef(false);
  const lastBrushPosRef = useRef<{ x: number; z: number } | null>(null);

  // Show cursor only when a brush tool or PlaceTree tool is active
  const isBrush = isBrushTool(activeTool);
  const isPlaceTree = activeTool === 'PlaceTree';
  const shouldShow = (isBrush || isPlaceTree) && !!terrainHeightmap;

  // Update brush type + paint color on the store when the active tool changes
  useEffect(() => {
    if (isBrush) {
      const brushType = brushToolToBrushType(activeTool);
      useStudioStore.getState().setBrushSettings({
        type: brushType,
        // Include paintColor so the brush engine has it when type='paint'
        ...(brushType === 'paint' ? { paintColor: useStudioStore.getState().brushPaintColor } : {}),
      });
    }
  }, [activeTool, isBrush]);

  // Keep brush paintColor in sync with the store's brushPaintColor
  useEffect(() => {
    if (brushSettings.type === 'paint' && brushPaintColor) {
      useStudioStore.getState().setBrushSettings({ paintColor: brushPaintColor });
    }
  }, [brushPaintColor, brushSettings.type]);

  const handlePointerMove = useCallback((e: ThreeEvent<PointerEvent>) => {
    if (!shouldShow) return;
    setCursor({ x: e.point.x, y: e.point.y, z: e.point.z });

    // Drag-paint: if pointer is down and we have a last position, apply a stroke
    if (isBrush && isPointerDownRef.current && lastBrushPosRef.current) {
      useStudioStore.getState().applyBrushStroke(
        lastBrushPosRef.current.x,
        lastBrushPosRef.current.z,
        e.point.x,
        e.point.z
      );
    }
    if (isBrush) {
      lastBrushPosRef.current = { x: e.point.x, z: e.point.z };
    }
  }, [shouldShow, isBrush]);

  const handlePointerDown = useCallback((e: ThreeEvent<PointerEvent>) => {
    if (!shouldShow) return;
    e.stopPropagation();
    isPointerDownRef.current = true;
    lastBrushPosRef.current = { x: e.point.x, z: e.point.z };

    if (isBrush) {
      // Apply single-click brush
      useStudioStore.getState().applyBrushAt(e.point.x, e.point.z);
    } else if (isPlaceTree) {
      // Drop a tree at the click location, on the terrain surface
      const hm = useStudioStore.getState().terrainHeightmap;
      if (hm) {
        const surfaceY = getHeightAtV2(hm, e.point.x, e.point.z);
        useStudioStore.getState().addTree({
          position: { x: e.point.x, y: surfaceY, z: e.point.z },
          variant: useStudioStore.getState().activeTreeVariant,
        });
        useStudioStore.getState().addConsoleMessage(
          'success',
          `Placed ${useStudioStore.getState().activeTreeVariant} tree at (${e.point.x.toFixed(1)}, ${surfaceY.toFixed(1)}, ${e.point.z.toFixed(1)})`
        );
      }
    }
  }, [shouldShow, isBrush, isPlaceTree]);

  const handlePointerUp = useCallback(() => {
    isPointerDownRef.current = false;
    lastBrushPosRef.current = null;
  }, []);

  // Clean up when leaving the brush tool
  useEffect(() => {
    if (!shouldShow) {
      setCursor(null);
      isPointerDownRef.current = false;
      lastBrushPosRef.current = null;
    }
  }, [shouldShow]);

  if (!shouldShow || !terrainHeightmap) return null;

  const worldSize = terrainWorldSize(terrainHeightmap);

  return (
    <group>
      {/* Transparent plane at ground level - captures pointer events for brushes.
          Must be visible={true} with opacity=0 because R3F skips raycasting for visible={false} objects.
          The terrain instancedMesh has no pointer handlers, so R3F propagates events through it
          to this plane. e.point gives the world-space intersection on the closest hit (terrain surface),
          which provides accurate XZ coordinates for brush application. */}
      <mesh
        position={[0, 0, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        onPointerMove={handlePointerMove}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
      >
        <planeGeometry args={[worldSize.width * 2, worldSize.length * 2]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {/* Brush cursor circle - follows the mouse */}
      {isBrush && cursor && (
        <mesh position={[cursor.x, cursor.y + 0.05, cursor.z]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[brushSettings.size * 0.85, brushSettings.size, 32]} />
          <meshBasicMaterial
            color={
              brushSettings.type === 'paint'
                ? (brushSettings.paintColor || '#ff6600')
                : brushSettings.type === 'lower' || brushSettings.type === 'erode'
                ? '#ff5555'
                : '#55ff88'
            }
            transparent
            opacity={0.6}
            depthTest={false}
          />
        </mesh>
      )}

      {/* Tree placement cursor - small marker showing where the tree will go */}
      {isPlaceTree && cursor && (
        <mesh position={[cursor.x, cursor.y + 0.5, cursor.z]}>
          <coneGeometry args={[0.3, 1, 6]} />
          <meshBasicMaterial color="#88ff88" transparent opacity={0.7} depthTest={false} />
        </mesh>
      )}
    </group>
  );
}

// Terrain Router (v2)
// Renders the new terrain system: heightmap mesh + water bodies + trees + brush cursor

export function TerrainMesh() {
  return (
    <group>
      <TerrainMeshV2 />
      <WaterBodiesRenderer />
      <TreeInstancesRenderer />
    </group>
  );
}

// Legacy Water Plane (removed - replaced by WaterBodiesRenderer above)
// Kept as a no-op so any leftover imports don't break the build.
function WaterPlane() {
  return null;
}

// Joint Visualizer
//
// v1.3 (user request): ROPE joints render as a real rope now - a brown
// sagging tube instead of the old straight green 1px line:
//   • The tube follows a quadratic bezier whose midpoint droops DOWN by
//     an amount proportional to the rope's slack (length - distance), so
//     the rope looks TIGHT when the parts are at max distance and bends
//     more and more as the parts come closer together (like a real rope).
//   • The endpoints read the LIVE registered part meshes each frame (see
//     mesh-registry), so the rope follows parts smoothly at 60 fps both
//     in the editor (drags) and during play mode (physics).
//   • Small darker "knot" spheres tie the rope to each part.
//   • A diagonal stripe texture gives it a twisted-strand look.
// Weld/Motor joints keep their old indicator look (sphere + dots).

let _ropeTexture: THREE.CanvasTexture | null = null;
function getRopeTexture(): THREE.CanvasTexture {
  if (_ropeTexture) return _ropeTexture;
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#9c6b35';
  ctx.fillRect(0, 0, 32, 32);
  // Diagonal stripes = the classic twisted-strand rope pattern.
  ctx.strokeStyle = '#6d451f';
  ctx.lineWidth = 5;
  for (let i = -32; i < 64; i += 8) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 32, 32);
    ctx.stroke();
  }
  _ropeTexture = new THREE.CanvasTexture(c);
  _ropeTexture.wrapS = THREE.RepeatWrapping;
  _ropeTexture.wrapT = THREE.RepeatWrapping;
  _ropeTexture.colorSpace = THREE.SRGBColorSpace;
  return _ropeTexture;
}

function RopeTube({ joint }: { joint: Joint }) {
  const meshRef = useRef<THREE.Mesh>(null);
  const knotARef = useRef<THREE.Mesh>(null);
  const knotBRef = useRef<THREE.Mesh>(null);
  const lastKeyRef = useRef('');
  // Each rope gets its own texture clone so the stripe repeat can be
  // tuned per rope length without affecting the others.
  const texture = useMemo(() => {
    const t = getRopeTexture().clone();
    t.needsUpdate = true;
    return t;
  }, []);

  useFrame(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const state = useStudioStore.getState();
    const objA = state.objects.get(joint.partAId);
    const objB = state.objects.get(joint.partBId);

    // Live positions: prefer the registered THREE meshes (60 fps in play
    // mode and during gizmo drags); fall back to the store positions.
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const mA = getRegisteredMesh(joint.partAId);
    const mB = getRegisteredMesh(joint.partBId);
    if (mA) mA.getWorldPosition(vA);
    else if (objA && isPart(objA)) vA.set(objA.position.x, objA.position.y, objA.position.z);
    else return;
    if (mB) mB.getWorldPosition(vB);
    else if (objB && isPart(objB)) vB.set(objB.position.x, objB.position.y, objB.position.z);
    else return;

    const ropeLength = joint.length ?? joint.motorMaxTorque ?? 5;
    const d = vA.distanceTo(vB);
    if (d < 0.001) return;
    const slack = Math.max(0, ropeLength - d);
    // Sag grows with the slack (the rope hangs), and is zero when taut.
    const sag = Math.min(slack * 0.6, ropeLength * 0.75);

    // Only rebuild the geometry when something visibly changed.
    const key = `${vA.x.toFixed(2)}|${vA.y.toFixed(2)}|${vA.z.toFixed(2)}|${vB.x.toFixed(2)}|${vB.y.toFixed(2)}|${vB.z.toFixed(2)}|${sag.toFixed(2)}`;
    if (key === lastKeyRef.current) return;
    lastKeyRef.current = key;

    const mid = vA.clone().add(vB).multiplyScalar(0.5);
    // Quadratic bezier: the curve's midpoint sits half-way to the control
    // point, so a control drop of 2*sag gives a visible sag of ~sag.
    const control = mid.clone().add(new THREE.Vector3(0, -2 * sag, 0));
    const curve = new THREE.QuadraticBezierCurve3(vA.clone(), control, vB.clone());
    const tubeLength = d + sag; // approximate arc length
    const segments = Math.max(8, Math.min(40, Math.round(tubeLength * 4)));
    const radius = Math.max(0.045, Math.min(0.08, ropeLength * 0.012));
    const old = mesh.geometry;
    mesh.geometry = new THREE.TubeGeometry(curve, segments, radius, 8, false);
    old.dispose();
    // Keep the stripe density constant along the rope.
    texture.repeat.set(Math.max(1, Math.round(tubeLength / 0.5)), 1);

    if (knotARef.current) knotARef.current.position.copy(vA);
    if (knotBRef.current) knotBRef.current.position.copy(vB);
  });

  // Initial placeholder geometry (replaced on the first useFrame tick).
  const placeholderCurve = useMemo(
    () => new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -0.001, 0),
      new THREE.Vector3(0.001, 0, 0),
    ),
    [],
  );

  return (
    <group>
      <mesh ref={meshRef}>
        <tubeGeometry args={[placeholderCurve, 2, 0.05, 8, false]} />
        <meshStandardMaterial map={texture} color="#c98d52" roughness={0.95} />
      </mesh>
      {/* The knots tying the rope to each part */}
      <mesh ref={knotARef}>
        <sphereGeometry args={[0.09, 8, 8]} />
        <meshStandardMaterial color="#6d451f" roughness={0.95} />
      </mesh>
      <mesh ref={knotBRef}>
        <sphereGeometry args={[0.09, 8, 8]} />
        <meshStandardMaterial color="#6d451f" roughness={0.95} />
      </mesh>
    </group>
  );
}

export function JointVisualizer() {
  const { joints, objects } = useStudioStore();

  if (joints.length === 0) return null;

  return (
    <group>
      {joints.map((joint) => {
        if (!joint.enabled) return null;
        const partA = objects.get(joint.partAId);
        const partB = objects.get(joint.partBId);
        if (!partA || !partB || !isPart(partA) || !isPart(partB)) return null;

        // v1.3: ropes render as a brown sagging tube (see RopeTube above).
        if (joint.type === 'Rope') {
          return <RopeTube key={joint.id} joint={joint} />;
        }

        const midX = (partA.position.x + partB.position.x) / 2;
        const midY = (partA.position.y + partB.position.y) / 2;
        const midZ = (partA.position.z + partB.position.z) / 2;

        const color = joint.type === 'Weld' ? '#ffaa00' : joint.type === 'Motor' ? '#ff4444' : '#4488ff';

        return (
          <group key={joint.id}>
            {/* Joint indicator sphere */}
            <mesh position={[midX, midY, midZ]}>
              <sphereGeometry args={[0.15, 8, 8]} />
              <meshStandardMaterial
                color={color}
                emissive={color}
                emissiveIntensity={0.5}
                transparent
                opacity={0.6}
              />
            </mesh>
            {/* Small connector dots at each part */}
            <mesh position={[partA.position.x, partA.position.y, partA.position.z]}>
              <sphereGeometry args={[0.08, 6, 6]} />
              <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.3} transparent opacity={0.4} />
            </mesh>
            <mesh position={[partB.position.x, partB.position.y, partB.position.z]}>
              <sphereGeometry args={[0.08, 6, 6]} />
              <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.3} transparent opacity={0.4} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

// Explosion Visual

export function ExplosionVisuals() {
  const explosionVisuals = useStudioStore(s => s.explosionVisuals);
  const removeExplosionVisual = useStudioStore(s => s.removeExplosionVisual);
  const groupRef = useRef<THREE.Group>(null);
  const expiredRef = useRef<Set<string>>(new Set());

  useFrame(() => {
    if (!groupRef.current) return;
    const now = Date.now();
    groupRef.current.children.forEach((child, i) => {
      const exp = explosionVisuals[i];
      if (!exp) return;
      const age = (now - exp.startTime) / 1000;
      const scale = 1 + age * exp.radius * 2;
      const opacity = Math.max(0, 1 - age);
      child.scale.setScalar(scale);
      const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
      if (mat.opacity !== undefined) {
        mat.opacity = opacity * 0.6;
      }
      if (age > 1.0 && !expiredRef.current.has(exp.id)) {
        expiredRef.current.add(exp.id);
        removeExplosionVisual(exp.id);
      }
    });
  });

  return (
    <group ref={groupRef}>
      {explosionVisuals.map((exp) => (
        <mesh
          key={exp.id}
          position={[exp.position.x, exp.position.y, exp.position.z]}
        >
          <sphereGeometry args={[0.5, 16, 16]} />
          <meshStandardMaterial
            color="#ff6600"
            emissive="#ff4400"
            emissiveIntensity={3}
            transparent
            opacity={0.6}
          />
        </mesh>
      ))}
    </group>
  );
}

// Name Labels (WeildCode show_name action)
// Renders floating text above parts when the WeildCode engine has active labels.

export function NameLabels() {
  const playState = useStudioStore((s) => s.playState);
  const [labels, setLabels] = useState<Array<{ partId: string; text: string; color: string; fontSize: number }>>([]);

  useFrame(() => {
    if (!playState.isPlaying) return;
    setLabels(weildCodeEngine.getNameLabels());
  });

  if (!playState.isPlaying || labels.length === 0) return null;

  return (
    <>
      {labels.map((label) => {
        const obj = useStudioStore.getState().objects.get(label.partId);
        if (!obj || !isPart(obj)) return null;
        return (
          <Html
            key={label.partId}
            position={[obj.position.x, obj.position.y + obj.size.y / 2 + 0.8, obj.position.z]}
            center
            distanceFactor={8}
            style={{ pointerEvents: 'none' }}
          >
            <div
              style={{
                color: label.color,
                fontSize: `${Math.min(label.fontSize, 32)}px`,
                fontWeight: 'bold',
                textShadow: '0 0 4px rgba(0,0,0,0.8), 0 0 8px rgba(0,0,0,0.5)',
                whiteSpace: 'nowrap',
                userSelect: 'none',
                fontFamily: 'Inter, sans-serif',
              }}
            >
              {label.text}
            </div>
          </Html>
        );
      })}
    </>
  );
}

// Editor Character Preview
// Renders the character body parts at the spawn point so the user can see
// what their character will look like. Parts are selectable in the editor.
// During play mode, this preview is hidden - PlayCharacter renders instead.

function CharacterPreview() {
  const objects = useStudioStore((s) => s.objects);
  const playState = useStudioStore((s) => s.playState);
  const showCharacterPreview = useStudioStore((s) => s.showCharacterPreview);
  // Hide during play mode OR when the user toggled off the character preview
  if (playState.isPlaying || !showCharacterPreview) return null;

  // v1.3 (CharacterRoot removed): the preview stands at the Spawn part
  // (that's where you spawn), falling back to the world spawn setting.
  let spawnPos: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 };
  let rootRotY = 0;
  let foundSpawn = false;
  objects.forEach((obj) => {
    if (!isPart(obj)) return;
    if (obj.isSpawnPoint && !foundSpawn) {
      spawnPos = { x: obj.position.x, y: obj.position.y, z: obj.position.z };
      foundSpawn = true;
    }
  });
  if (!foundSpawn) {
    const ws = useStudioStore.getState().worldSettings;
    spawnPos = { x: ws.spawnPointPosition.x, y: ws.spawnPointPosition.y, z: ws.spawnPointPosition.z };
  }

  return (
    <CharacterPartsRenderer
      position={[spawnPos.x, spawnPos.y + 0.1, spawnPos.z]}
      rotationY={rootRotY}
      interactive={true}
      showSelection={true}
    />
  );
}

// Main Scene

// Progressive Reveal Driver + Distance Culling (v13.4)
//
// Two frame-loop systems that make huge maps (5,801-part city) usable:
//
// 1. PartRevealDriver: while a big project is loading, mount parts in batches
//    (~250 per frame). Mounting thousands of React components at once froze
//    the app for seconds; in batches the frame loop stays alive and the
//    loading screen can show real progress.
//
// 2. VisibilityManager: distance culling. Parts far from the camera are set
//    visible=false (skipped by the renderer AND raycasts) and stop casting
//    shadows (the shadow pass was re-rendering every one of 5,801 casters
//    every frame). The baseplate is never culled. Runs at 5 Hz, not 60 Hz,
//    and only when the camera actually moved.

const REVEAL_BATCH = 250;
const CULL_INTERVAL_MS = 200;
const CULL_DISTANCE = 320;      // parts farther than this stop rendering
const CULL_SHADOW_DISTANCE = 90; // parts farther than this stop casting shadows

// Exported so StudioPlayViewport can reuse it (Play mode also mounts big maps)
export function PartRevealDriver() {
  const loadProgress = useStudioStore((s) => s.loadProgress);

  useFrame(() => {
    if (loadProgress.active) {
      useStudioStore.getState().revealMoreParts(REVEAL_BATCH);
    }
  });

  return null;
}

// Exported so StudioPlayViewport can reuse it (Play mode needs culling too)
export function VisibilityManager() {
  const { camera, controls, scene } = useThree();
  const lastRunRef = useRef(0);
  const lastCamPos = useRef(new THREE.Vector3(Infinity, Infinity, Infinity));

  // pass 13 (perf): live graphics settings - the render distance slider and
  // the shadow mode (Near-only culls distant casters; Off skips the shadow
  // pass entirely via the Canvas prop, but we still drop castShadow here so
  // the per-part flag is consistent).
  const renderDistance = useRenderDistance();
  const shadowMode = useShadowsMode();

  // v13.6: occlusion culling state
  // Parts completely hidden behind other parts stop rendering, like the
  // distance cull above. A budgeted round-robin casts a few rays per pass
  // from the camera to each part's center; a part hides only after TWO
  // consecutive occluded verdicts (hysteresis) and reappears on the first
  // clear one. Back-faces and off-screen parts are already skipped by the
  // renderer itself - this pass handles "behind something else".
  const OCCLUSION_BUDGET = 40; // raycasts per cull pass (200 ms cadence)
  const occlIdxRef = useRef(0);
  const idListRef = useRef<string[]>([]);
  const idVersionRef = useRef(-1);
  const occlStateRef = useRef<Map<string, { misses: number; hidden: boolean }>>(new Map());
  const _frustum = useRef(new THREE.Frustum());
  const _m4 = useRef(new THREE.Matrix4());
  const _center = useRef(new THREE.Vector3());
  const _rayDir = useRef(new THREE.Vector3());
  const _raycaster = useRef(new THREE.Raycaster());
  const _meshesArr = useRef<THREE.Object3D[]>([]);

  // Debug/test hook: exposes the active camera + orbit controls for console
  // diagnostics (harmless - same data the devtools already have access to).
  useEffect(() => {
    (window as any).__wbCamera = camera;
    (window as any).__wbControls = controls ?? null;
    (window as any).__wbTHREE = THREE;
    (window as any).__wbScene = scene;
  }, [camera, controls, scene]);

  useFrame(() => {
    const now = performance.now();
    if (now - lastRunRef.current < CULL_INTERVAL_MS) return;

    // Only recompute when the camera moved (or first run)
    if (lastCamPos.current.distanceToSquared(camera.position) < 0.01) return;
    lastRunRef.current = now;
    lastCamPos.current.copy(camera.position);

    const state = useStudioStore.getState();
    const objects = state.objects;
    const camX = camera.position.x, camY = camera.position.y, camZ = camera.position.z;
    // pass 13 (perf): honor the live render-distance + shadow settings.
    const cullSq = renderDistance * renderDistance;
    // Shadows Off (0): no part casts (the Canvas also skips the pass). Near-only
    // (1): casters beyond CULL_SHADOW_DISTANCE drop out. Full (2): everyone in
    // the render distance casts.
    const shadowOn = shadowMode !== 0;
    const shadowSq = shadowMode === 2 ? cullSq : (CULL_SHADOW_DISTANCE * CULL_SHADOW_DISTANCE);

    objects.forEach((obj) => {
      if (!isPart(obj)) return;
      // pass 15 (user request): the LOCAL player's character body parts are
      // EXEMPT from distance + occlusion culling - they're glued to the
      // camera and must always render. Remote players are NOT in the studio
      // store (they ride the RemotePlayers component), so this exemption
      // only ever fires for the local player's parts. The remote-player
      // cull is a separate distance check inside RemotePlayerCharacter.
      if (obj.isCharacterPart) {
        const charMesh = getRegisteredMesh(obj.id);
        if (charMesh) { charMesh.visible = true; charMesh.castShadow = shadowOn; }
        return;
      }

      const mesh = getRegisteredMesh(obj.id);
      if (!mesh) return;

      const dx = obj.position.x - camX;
      const dy = obj.position.y - camY;
      const dz = obj.position.z - camZ;
      const distSq = dx * dx + dy * dy + dz * dz;
      const radius = Math.max(obj.size.x, obj.size.y, obj.size.z) / 2;

      const shouldRender = distSq < (renderDistance + radius) * (renderDistance + radius);
      if (mesh.visible !== shouldRender) mesh.visible = shouldRender;

      // Shadow pass culling (castShadow is only meaningful for regular parts).
      // pass 13 (perf): when shadows are Off, no part casts at all.
      const shouldCastShadow = shadowOn && shouldRender && distSq < (shadowMode === 2 ? cullSq + radius * radius : CULL_SHADOW_DISTANCE * CULL_SHADOW_DISTANCE);
      if (mesh.castShadow !== shouldCastShadow) mesh.castShadow = shouldCastShadow;
    });

    // v13.6: occlusion pass (objects fully hidden behind others)
    if (idVersionRef.current !== state.objectsVersion) {
      idVersionRef.current = state.objectsVersion;
      idListRef.current = Array.from(objects.keys());
      const live = new Set(idListRef.current);
      for (const k of occlStateRef.current.keys()) {
        if (!live.has(k)) occlStateRef.current.delete(k);
      }
    }
    const ids = idListRef.current;
    if (ids.length > 0) {
      camera.updateMatrixWorld();
      _frustum.current.setFromProjectionMatrix(
        _m4.current.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      );
      // Raycast targets: all visible part meshes (invisible ones can't occlude)
      const meshes = _meshesArr.current;
      meshes.length = 0;
      forEachRegisteredMesh((m) => { if (m.visible !== false) meshes.push(m); });

      for (let n = 0; n < OCCLUSION_BUDGET && ids.length > 0; n++) {
        occlIdxRef.current = (occlIdxRef.current + 1) % ids.length;
        const id = ids[occlIdxRef.current];
        const obj = objects.get(id);
        // pass 15 (user request): the LOCAL player's character parts are
        // never distance/occlusion culled (see the distance pass above) - the
        // player's own body must always be visible. Remote players are not
        // in the studio store, so they're culled inside RemotePlayerCharacter.
        if (!obj || !isPart(obj) || obj.isCharacterPart) continue;
        const mesh = getRegisteredMesh(id);
        if (!mesh) continue;

        const dx = obj.position.x - camX;
        const dy = obj.position.y - camY;
        const dz = obj.position.z - camZ;
        const distSq = dx * dx + dy * dy + dz * dz;

        // Beyond render distance: the distance pass already hid it - just
        // reset any stale occlusion state so it reappears instantly in range.
        const st = occlStateRef.current.get(id);
        if (distSq >= cullSq) {
          if (st) { st.hidden = false; st.misses = 0; }
          continue;
        }
        // Selected parts always stay visible in the editor (gizmo follows them)
        if (state.selectedIds.includes(id)) {
          if (st && st.hidden) { st.hidden = false; mesh.visible = true; }
          continue;
        }

        const radius = Math.max(obj.size.x, obj.size.y, obj.size.z) / 2;
        const dist = Math.sqrt(distSq);
        // Skip parts close to the camera (big on screen) and tiny spheres of
        // influence: only cull parts that are small on screen AND far enough
        // that "center behind something" really means "fully hidden".
        if (distSq < 15 * 15) continue;
        if (radius > dist * 0.1) continue;
        // Skip anything outside the view frustum (renderer already skips it)
        _center.current.set(obj.position.x, obj.position.y, obj.position.z);
        if (!_frustum.current.containsPoint(_center.current)) continue;

        _rayDir.current.set(dx, dy, dz).normalize();
        _raycaster.current.set(camera.position, _rayDir.current);
        _raycaster.current.far = dist - radius * 0.5;
        const hits = _raycaster.current.intersectObjects(meshes, false);
        const first = hits.length > 0 ? hits[0] : null;
        const occluded = !!first
          && first!.object !== mesh
          && first!.distance < dist - radius * 0.5;

        const stt = st || { misses: 0, hidden: false };
        if (!st) occlStateRef.current.set(id, stt);
        if (occluded) {
          stt.misses++;
          if (stt.misses >= 2 && !stt.hidden) {
            stt.hidden = true;
            mesh.visible = false;
          }
        } else {
          if (stt.hidden) {
            stt.hidden = false;
            mesh.visible = true; // within cull distance here, so safe to show
          }
          stt.misses = 0;
        }
      }
    }
  });

  return null;
}

// v13.6: F-to-Focus (frame the selected object)
// The F key writes cameraFocusRequest into the store (see RibbonToolbar).
// This handler animates the editor camera: the orbit target glides to the
// object's center while the camera keeps its viewing direction at a distance
// that frames the object - the same behavior as classic studio editors' F key.
// v13.6: click-to-place spawning
// beginPlacement(type) (the Part menu buttons) arms this component: a soft
// ghost preview follows the surface under your cursor; a left click spawns
// the part exactly there (seated on the surface along its normal); Esc or
// right-click cancels. Parts no longer pop into existence at the middle of
// the baseplate.
function PlacementGhost() {
  const { gl, camera } = useThree();
  const pendingPlacement = useStudioStore((s) => s.pendingPlacement);
  const groupRef = useRef<THREE.Group>(null);
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const pointerNdc = useRef<{ x: number; y: number } | null>(null);
  const lastHitRef = useRef<{ point: THREE.Vector3; normal: THREE.Vector3 } | null>(null);
  // Reused scratch objects
  const _ndc = useRef(new THREE.Vector2());
  const _normal = useRef(new THREE.Vector3());
  const _meshes = useRef<THREE.Object3D[]>([]);

  // Pointer + click handling while placement mode is armed
  useEffect(() => {
    if (!pendingPlacement) return;
    const canvas = gl.domElement;

    const onPointerMove = (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointerNdc.current = {
        x: ((ev.clientX - rect.left) / rect.width) * 2 - 1,
        y: -((ev.clientY - rect.top) / rect.height) * 2 + 1,
      };
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (ev.button === 2) {
        useStudioStore.getState().cancelPlacement();
        return;
      }
      if (ev.button !== 0) return;
      const hit = lastHitRef.current;
      const type = useStudioStore.getState().pendingPlacement;
      if (!hit || !type) return;
      // Consume the click: placement mode swallows it (no selection change,
      // no orbit drag, no part-tool click) before any other handler runs.
      ev.stopImmediatePropagation();
      ev.preventDefault();

      const store = useStudioStore.getState();
      const before = new Set(store.objects.keys());
      store.addPart(type);
      // addPart/addSpawnPoint may or may not select the new object - find it
      // by diffing the object ids (works for every part type incl. Spawn).
      const after = useStudioStore.getState().objects;
      let newId: string | null = null;
      after.forEach((_o, id) => { if (!before.has(id) && newId === null) newId = id; });
      if (newId) {
        const obj = after.get(newId);
        if (obj && 'size' in obj) {
          const half = halfExtentAlongNormal(obj.size as { x: number; y: number; z: number }, hit.normal, obj.type);
          const pos = hit.point.clone().addScaledVector(hit.normal, half);
          // v13.7: when Snap is on, spawned parts snap to the grid too -
          // the user asked for spawning + dragging to respect the snap
          // toggle. Snap the part CENTER on all axes (like classic studio editors).
          if (store.snapToGrid && store.gridSize > 0) {
            const g = store.gridSize;
            pos.set(Math.round(pos.x / g) * g, Math.round(pos.y / g) * g, Math.round(pos.z / g) * g);
          }
          useStudioStore.getState().updateObject(newId, { position: { x: pos.x, y: pos.y, z: pos.z } } as any);
        }
      }
      // Single placement, like classic building games: exit placement mode after placing.
      useStudioStore.getState().cancelPlacement();
    };

    const onContextMenu = (ev: MouseEvent) => {
      ev.preventDefault();
      useStudioStore.getState().cancelPlacement();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') useStudioStore.getState().cancelPlacement();
    };

    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerdown', onPointerDown, true); // capture phase - before R3F/OrbitControls
    canvas.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onKey);
    return () => {
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerdown', onPointerDown, true);
      canvas.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKey);
    };
  }, [gl, pendingPlacement]);

  // Move the ghost to the surface under the cursor (raycast per frame; the
  // raycaster skips invisible/culled meshes, and bounding-sphere rejects make
  // this cheap even on the 5,801-part city map).
  useFrame(() => {
    const ghost = groupRef.current;
    if (!pendingPlacement || !ghost) { lastHitRef.current = null; return; }
    const ndc = pointerNdc.current;
    if (!ndc) { ghost.visible = false; return; }

    _ndc.current.set(ndc.x, ndc.y);
    raycaster.setFromCamera(_ndc.current, camera);
    const meshes = _meshes.current;
    meshes.length = 0;
    forEachRegisteredMesh((m) => { if (m.visible !== false) meshes.push(m); });
    const hits = raycaster.intersectObjects(meshes, false);

    const hit = hits.length > 0 ? hits[0] : null;
    const hitFace = hit && hit.face ? hit.face : null;
    if (hit && hitFace && groupRef.current) {
      const ghost = groupRef.current;
      _normal.current.copy(hitFace.normal).transformDirection(hit.object.matrixWorld).normalize();
      if (!lastHitRef.current) {
        lastHitRef.current = { point: hit.point.clone(), normal: new THREE.Vector3() };
      }
      lastHitRef.current.point.copy(hit.point);
      lastHitRef.current.normal.copy(_normal.current);
      const defaults = PART_DEFAULTS[pendingPlacement] || PART_DEFAULTS['Block'];
      const half = halfExtentAlongNormal(defaults.size, _normal.current, pendingPlacement);
      ghost.position.copy(hit.point).addScaledVector(_normal.current, half);
      // v13.7: the ghost snaps to the grid too when Snap is on, so what you
      // preview is exactly where the part lands.
      const snapState = useStudioStore.getState();
      if (snapState.snapToGrid && snapState.gridSize > 0) {
        const g = snapState.gridSize;
        ghost.position.set(
          Math.round(ghost.position.x / g) * g,
          Math.round(ghost.position.y / g) * g,
          Math.round(ghost.position.z / g) * g,
        );
      }
      ghost.visible = true;
    } else {
      lastHitRef.current = null;
      if (groupRef.current) groupRef.current.visible = false;
    }
  });

  if (!pendingPlacement) return null;
  const defaults = PART_DEFAULTS[pendingPlacement] || PART_DEFAULTS['Block'];

  return (
    <group ref={groupRef}>
      {/* Ghost shape preview - matches the part type being placed */}
      {pendingPlacement === 'Sphere' ? (
        <mesh>
          <sphereGeometry args={[Math.max(defaults.size.x, defaults.size.y, defaults.size.z) / 2, 20, 16]} />
          <meshStandardMaterial color={defaults.color} transparent opacity={0.35} depthWrite={false} />
        </mesh>
      ) : pendingPlacement === 'Cylinder' ? (
        <mesh>
          <cylinderGeometry args={[defaults.size.x / 2, defaults.size.z / 2, defaults.size.y, 20]} />
          <meshStandardMaterial color={defaults.color} transparent opacity={0.35} depthWrite={false} />
        </mesh>
      ) : (
        <mesh>
          <boxGeometry args={[defaults.size.x, defaults.size.y, defaults.size.z]} />
          <meshStandardMaterial color={defaults.color} transparent opacity={0.35} depthWrite={false} />
        </mesh>
      )}
      {/* Soft outline so the ghost reads clearly on any surface */}
      <lineSegments>
        <edgesGeometry args={[pendingPlacement === 'Sphere'
          ? new THREE.SphereGeometry(Math.max(defaults.size.x, defaults.size.y, defaults.size.z) / 2, 12, 8)
          : pendingPlacement === 'Cylinder'
            ? new THREE.CylinderGeometry(defaults.size.x / 2, defaults.size.z / 2, defaults.size.y, 12)
            : new THREE.BoxGeometry(defaults.size.x, defaults.size.y, defaults.size.z)]} />
        <lineBasicMaterial color={defaults.color} transparent opacity={0.9} />
      </lineSegments>
      {/* Subtle contextual hint - not a toast, disappears with the ghost */}
      <Html position={[0, 1.4, 0]} center distanceFactor={14} style={{ pointerEvents: 'none' }}>
        <div style={{
          background: 'rgba(10,12,18,0.75)', color: '#fff', padding: '3px 10px',
          borderRadius: '6px', fontSize: '11px', whiteSpace: 'nowrap', userSelect: 'none',
          fontFamily: 'Inter, sans-serif', border: '1px solid rgba(255,255,255,0.12)',
        }}>
          Click to place ({pendingPlacement}). Esc to cancel
        </div>
      </Html>
    </group>
  );
}

/** How far a part's center must sit from a surface (along its normal) so the
 *  part rests exactly ON that surface instead of intersecting it. */
function halfExtentAlongNormal(
  size: { x: number; y: number; z: number },
  normal: THREE.Vector3,
  partType?: string,
): number {
  if (partType === 'Sphere') {
    return Math.max(size.x, size.y, size.z) / 2;
  }
  // Box/wedge/cylinder/spawn: the projected half-extent along the normal
  return Math.abs(normal.x * size.x + normal.y * size.y + normal.z * size.z) / 2;
}

// 1.0.2: studio-view thumbnail capture
// Games used to show a generic game-console icon on their cards. Now the
// studio captures a REAL photo of the project - from the SAME 3/4 angle
// the studio viewport itself uses when a project loads in (up high on the
// corner, pitched down at the build) - the moment the game is
// saved/published, and it rides along in the game record
// (extra_data.thumbnail) to the server.
type ThumbCaptureFn = () => string | null;
let studioThumbnailCapture: ThumbCaptureFn | null = null;

/** Capture a studio-view JPEG data URL of the CURRENT studio scene -
 *  the same 3/4 top-down angle the editor shows a project at on load-in.
 *  Returns null when the studio canvas isn't mounted or capture fails
 *  (callers fall back to the classic console icon). */
export function captureStudioThumbnail(): string | null {
  try {
    return studioThumbnailCapture ? studioThumbnailCapture() : null;
  } catch {
    return null;
  }
}

function ThumbnailCaptureHook() {
  const { gl, scene, camera } = useThree();
  useEffect(() => {
    studioThumbnailCapture = () => {
      // 1. Bounding box over the project's PARTS from the store. (The
      //    scene-wide bbox would be swallowed by the 480-unit sky dome.)
      const state = useStudioStore.getState();
      const box = new THREE.Box3();
      let count = 0;
      const corner = new THREE.Vector3();
      const euler = new THREE.Euler();
      state.objects.forEach((obj) => {
        if (!isPart(obj) || obj.isCharacterPart) return;
        if ((obj as any).showInWorld === false) return;
        const p = obj.position, s = obj.size, r = obj.rotation || { x: 0, y: 0, z: 0 };
        euler.set(r.x || 0, r.y || 0, r.z || 0);
        for (let i = 0; i < 8; i++) {
          corner.set(
            p.x + (i & 1 ? s.x / 2 : -s.x / 2),
            p.y + (i & 2 ? s.y / 2 : -s.y / 2),
            p.z + (i & 4 ? s.z / 2 : -s.z / 2),
          ).applyEuler(euler);
          box.expandByPoint(corner);
        }
        count++;
      });
      if (!count) box.set(new THREE.Vector3(-20, 0, -20), new THREE.Vector3(20, 10, 20));
      box.expandByScalar(1);
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());

      // 2. Studio-style 3/4 view: the SAME camera direction the studio
      //    viewport uses on load-in (camera vector 20:15:20 - a 45°
      //    corner yaw with a top-down pitch, looking at the build from
      //    up high), auto-fitted so the whole project fills the 16:9
      //    frame with breathing room.
      const fov = 40;
      const vHalf = THREE.MathUtils.degToRad(fov / 2);
      const aspect = 16 / 9;
      const hHalf = Math.atan(Math.tan(vHalf) * aspect);
      // View direction: the studio's load-in camera vector (20, 15, 20).
      // Points from the project's center OUT to where the camera sits.
      const dir = new THREE.Vector3(20, 15, 20).normalize();
      const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
      const up = new THREE.Vector3().crossVectors(right, dir).normalize();
      // Fit distance: seen from an angle, a corner CLOSER to the camera
      // projects bigger, so each of the 8 bbox corners gets its own
      // requirement - how far out the camera must sit for THAT corner to
      // project inside the frustum given its depth. Take the max, then
      // add 16% breathing room.
      const off = new THREE.Vector3();
      let dist = 8;
      for (let i = 0; i < 8; i++) {
        off.set(
          (i & 1 ? 1 : -1) * size.x / 2,
          (i & 2 ? 1 : -1) * size.y / 2,
          (i & 4 ? 1 : -1) * size.z / 2,
        );
        const depth = dir.dot(off);
        const latU = Math.abs(up.dot(off)) / Math.tan(vHalf);
        const latR = Math.abs(right.dot(off)) / Math.tan(hHalf);
        dist = Math.max(dist, depth + Math.max(latU, latR));
      }
      dist *= 1.16;
      const cam = new THREE.PerspectiveCamera(fov, aspect, Math.max(dist / 120, 0.05), 4000);
      cam.position.copy(center).addScaledVector(dir, dist);
      cam.lookAt(center.x, center.y, center.z);
      cam.updateMatrixWorld();

      // 3. Render ONE frame into a small 480x270 buffer and read it back.
      //    updateStyle=false keeps the DOM element at its on-screen CSS
      //    size, and everything (shrink + render + read + restore) happens
      //    within this one synchronous tick, so the user never sees it.
      const prevSize = gl.getSize(new THREE.Vector2());
      const prevPR = gl.getPixelRatio();
      gl.setPixelRatio(1);
      gl.setSize(480, 270, false);
      gl.render(scene, cam);
      const dataUrl = gl.domElement.toDataURL('image/jpeg', 0.85);
      // 4. Restore the real viewport
      gl.setPixelRatio(prevPR);
      gl.setSize(prevSize.x, prevSize.y, false);
      gl.render(scene, camera);
      return dataUrl;
    };
    return () => { studioThumbnailCapture = null; };
  }, [gl, scene, camera]);
  return null;
}

function Scene() {
  // v13.4 PERF: narrow selectors only. `objects` is needed to build the parts
  // list; everything else must NOT subscribe to whole objects (any object
  // update used to re-render the whole Scene including 5,801 children).
  const objects = useStudioStore((s) => s.objects);
  const selectObject = useStudioStore((s) => s.selectObject);
  const isPlaying = useStudioStore((s) => s.playState.isPlaying);
  const partRevealLimit = useStudioStore((s) => s.partRevealLimit);
  const loadProgress = useStudioStore((s) => s.loadProgress);
  const selectedIds = useStudioStore((s) => s.selectedIds);
  const groupModeIds = useStudioStore((s) => s.groupModeIds);
  const unionModeIds = useStudioStore((s) => s.unionModeIds);
  const activeTool = useStudioStore((s) => s.activeTool);
  const showAxisGizmo = useStudioStore((s) => s.showAxisGizmo);
  const orbitControlsRef = useRef<any>(null);

  const parts = useMemo(() => {
    const result: StudioPart[] = [];
    objects.forEach((obj) => {
      if (isPart(obj)) {
        if (obj.isCharacterPart) return;
        // During play mode, skip parts with showInWorld=false (they're "deleted")
        if (isPlaying && obj.showInWorld === false) return;
        result.push(obj);
      }
    });
    return result;
  }, [objects, isPlaying]);

  // v13.4: only render up to partRevealLimit while a big project is still
  // mounting. Rest of the parts appear in smooth batches (see PartRevealDriver).
  const visibleParts = useMemo(
    () => (partRevealLimit === Infinity ? parts : parts.slice(0, partRevealLimit)).filter((p) => !p.isScreenUi),
    [parts, partRevealLimit],
  );

  // Expand selection to include children of selected groups.
  // When a group (StudioModel) is selected, its child parts should also
  // appear highlighted in the viewport.
  const expandedSelectedIds = useMemo(() => {
    const ids = new Set(selectedIds);
    selectedIds.forEach(id => {
      const obj = objects.get(id);
      if (obj && !isPart(obj) && 'children' in obj) {
        // It's a group - add all descendant part IDs
        const leafIds = collectLeafPartIds(objects, id);
        leafIds.forEach(leafId => ids.add(leafId));
      }
    });
    return ids;
  }, [selectedIds, objects]);

  // Group mode IDs should also highlight parts
  const groupModeIdSet = useMemo(() => new Set(groupModeIds), [groupModeIds]);
  // Union mode IDs should also highlight parts (same UX as Group mode)
  const unionModeIdSet = useMemo(() => new Set(unionModeIds), [unionModeIds]);

  const handleBackgroundClick = useCallback((e: ThreeEvent<MouseEvent>) => {
    // v1.2.1: Free hand - background clicks never deselect either.
    if (useStudioStore.getState().activeTool === 'FreeHand') return;
    // @ts-ignore - R3F event target comparison
    if (e.target === e.eventObject) {
      selectObject(null);
    }
  }, [selectObject]);

  return (
    <>
      {/* Sky system: background, sun, moon, clouds, weather, adaptive lighting */}
      <SkySystem />

      {/* 1.0.2: registers the studio-view snapshot used as the game card photo */}
      <ThumbnailCaptureHook />

      {/* v13.4: batch-mount big projects + distance cull far parts */}
      <PartRevealDriver />
      <VisibilityManager />

      {/* v13.6: F-to-Focus camera animation + click-to-place ghost */}
      <PlacementGhost />

      <group onClick={handleBackgroundClick}>
        {visibleParts.map((part) => {
          // A part is highlighted if it's directly selected, or its parent group is selected,
          // or it's in groupModeIds (Group tool mode) or unionModeIds (Union tool mode)
          const isSelected = expandedSelectedIds.has(part.id);
          const isInGroupMode = groupModeIdSet.has(part.id);
          const isInUnionMode = unionModeIdSet.has(part.id);
          return (
            <PartMesh
              key={part.id}
              partId={part.id}
              isSelected={isSelected}
              isGroupModeHighlighted={isInGroupMode || isInUnionMode}
            />
          );
        })}
      </group>

      {/* Loading state only - the overlay UI itself lives outside the Canvas */}
      {loadProgress.active && <mesh visible={false} />}



      <TerrainMesh />
      <WaterPlane />
      <CharacterPreview />
      <SelectedTransformControls orbitControlsRef={orbitControlsRef} />
      <FaceScaleHighlights />
      {/* v1.2 (user request): the new face-handle resize tool now also
          handles GROUPS and MULTI-SELECTIONS. The old TransformControls
          scale gizmo is no longer used for any scale path - it's still
          mounted for Move + Rotate (where it's the right tool). */}
      <GroupFaceScaleHighlights />
      <PhysicsSimulation orbitControlsRef={orbitControlsRef} />
      <PlayCharacter orbitControlsRef={orbitControlsRef} />
      <SimulationOnly />
      <JointVisualizer />
      <ExplosionVisuals />
      <NameLabels />

      <EditorCameraRig controlsRef={orbitControlsRef} />

      {showAxisGizmo && (
        <GizmoHelper alignment="bottom-right" margin={[80, 80]}>
          <NavAxisGizmo controlsRef={orbitControlsRef} />
        </GizmoHelper>
      )}
    </>
  );
}

// FBM Noise

function fbm(x: number, y: number): number {
  // Improved noise with better hash function
  function hash(x: number, y: number): number {
    let h = x * 374761393 + y * 668265263;
    h = (h ^ (h >> 13)) * 1274126177;
    h = h ^ (h >> 16);
    return (h & 0x7fffffff) / 0x7fffffff;
  }

  function smoothNoise(x: number, y: number): number {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    // Smoothstep interpolation
    const ufx = fx * fx * (3 - 2 * fx);
    const ufy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy), b = hash(ix + 1, iy);
    const c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
    return a * (1 - ufx) * (1 - ufy) + b * ufx * (1 - ufy) + c * (1 - ufx) * ufy + d * ufx * ufy;
  }

  let value = 0, amplitude = 1, frequency = 1, maxValue = 0;
  for (let i = 0; i < 6; i++) {
    value += smoothNoise(x * frequency, y * frequency) * amplitude;
    maxValue += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }
  return value / maxValue;
}

// Viewport3D Component

// Screen Message Overlay (WeildCode print_message)

export function ScreenMessageOverlay() {
  const screenMessages = useStudioStore((s) => s.screenMessages);
  const playState = useStudioStore((s) => s.playState);

  if (!playState.isPlaying || screenMessages.length === 0) return null;

  const topMessages = screenMessages.filter((m) => m.position === 'top');
  const bottomMessages = screenMessages.filter((m) => m.position === 'bottom');

  const renderMessage = (msg: typeof screenMessages[0]) => {
    const fontStyle = msg.fontStyle === 'bold'
      ? 'bold'
      : msg.fontStyle === 'italic'
        ? 'italic'
        : msg.fontStyle === 'bold-italic'
          ? 'italic bold'
          : 'normal';
    const fontWeight = msg.fontStyle === 'bold' || msg.fontStyle === 'bold-italic' ? 'bold' : 'normal';

    return (
      <div
        key={msg.id}
        className="px-4 py-2 rounded-lg animate-fade-in"
        style={{
          backgroundColor: msg.backgroundColor + 'cc',
          color: msg.textColor,
          fontSize: `${Math.min(msg.fontSize, 48)}px`,
          fontWeight,
          fontStyle: msg.fontStyle === 'italic' || msg.fontStyle === 'bold-italic' ? 'italic' : 'normal',
          textAlign: 'center',
          maxWidth: '80vw',
          pointerEvents: 'none',
        }}
      >
        {msg.message}
      </div>
    );
  };

  return (
    <div className="absolute inset-0 pointer-events-none z-10 flex flex-col">
      {/* Top messages */}
      {topMessages.length > 0 && (
        <div className="flex flex-col items-center pt-4 gap-2">
          {topMessages.map(renderMessage)}
        </div>
      )}
      <div className="flex-1" />
      {/* Bottom messages */}
      {bottomMessages.length > 0 && (
        <div className="flex flex-col items-center pb-4 gap-2">
          {bottomMessages.map(renderMessage)}
        </div>
      )}
    </div>
  );
}

export function Viewport3D() {
  const handlePointerMissed = useCallback(() => {
    const { activeTool, selectObject } = useStudioStore.getState();
    // v1.0.2: releasing a gizmo grab over open terrain is NOT "empty space" -
    // the pointer-missed handler used to drop the selection mid-grab.
    if (editorGizmoInteractionActive()) return;
    // Click empty space to deselect (but NOT in Group or Union mode where clicks toggle membership)
    if (activeTool !== 'Group' && activeTool !== 'Union') {
      selectObject(null);
    }
  }, []);

  // v13.4: loading screen while a big project mounts progressively
  const loadProgress = useStudioStore((s) => s.loadProgress);
  // pass 13 (perf): the Canvas shadow map renderer is enabled only when the
  // user's Shadows setting isn't Off (Settings → Graphics). Toggling it there
  // re-renders this wrapper and flips the prop live.
  const shadowsEnabled = useShadowsEnabled();

  return (
    <div className="w-full h-full canvas-container relative">
      {/* v7.6: StarterUI - 2D screen elements (Button/Text/Panel) on an
          overlay. Edit mode: select, drag to move, corner to resize. */}
      <ScreenUiLayer />
      <Canvas
        shadows={shadowsEnabled}
        camera={{ position: [20, 15, 20], fov: 60, near: 0.01, far: 100000 }}
        // 1.0.3 PERF (mobile lag): DPR capped at 1.5 on touch devices
        // (same fix as the play viewport - full ~3x devicePixelRatio was
        // the main reason the mobile build felt laggy).
        dpr={[1, maxCanvasDpr()]}
        gl={{ antialias: true, alpha: false, powerPreference: 'high-performance' }}
        onPointerMissed={handlePointerMissed}
        onCreated={({ gl }) => {
          // Initial clear color - SceneBackgroundUpdater will set the real background
          gl.setClearColor(new THREE.Color('#87CEEB'));
        }}
      >
        <Scene />
        <WeLuaLayer />
      </Canvas>
      <ScreenMessageOverlay />

      {/* v13.4: project loading overlay - shows real progress while thousands
          of parts mount in batches. Replaces the old multi-second white freeze. */}
      {loadProgress.active && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4"
             style={{ background: 'rgba(10, 12, 18, 0.82)', backdropFilter: 'blur(4px)' }}>
          <div className="flex flex-col items-center gap-3">
            {/* Spinner */}
            <div className="w-10 h-10 rounded-full border-2 border-white/10 border-t-emerald-400 animate-spin" />
            <div className="text-sm font-medium text-white/90">Loading project…</div>
            <div className="text-xs text-white/50">
              {loadProgress.mounted.toLocaleString()} / {loadProgress.total.toLocaleString()} objects
            </div>
            {/* Progress bar */}
            <div className="w-64 h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-400 transition-all duration-150"
                style={{ width: `${loadProgress.total > 0 ? Math.round((loadProgress.mounted / loadProgress.total) * 100) : 0}%` }}
              />
            </div>
            <div className="text-[10px] text-white/30">Optimizing. Distant parts will load as you move around</div>
          </div>
        </div>
      )}
    </div>
  );
}
