"use client";
// WeildBuild client, studio: the 3D viewport.
// Draws the world, runs the editor camera (engine/camera/EditorCamera), handles picking, placing,
// terrain brushing and the move/rotate/scale gizmo. Every change is committed to the studio store,
// which is the only place the undo history is written.

import { Suspense, useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { TransformControls } from "@react-three/drei";
import { EditorCamera, type EditorView } from "@/engine/camera/EditorCamera";
import { leafIds, runtimeHeightmap, snap, type Tool } from "@/engine/world/edit";
import { isPart, type StudioPart, type StudioProjectState, type Vec3 } from "@/engine/world/types";
import { useStudio, type PlacingOptions } from "./studioStore";
import { partGeometry, usePartMaterial } from "./PartMesh";
import { PartEffects, SkyAndLights, SpawnMarker, TerrainMesh, TreeMeshes, WaterMeshes } from "./SceneExtras";

export interface ViewportApi {
  /** A PNG thumbnail of the current view. */
  capture(): string | null;
  focusSelection(): void;
  setView(view: EditorView): void;
}

const DEG = Math.PI / 180;

/** The point under the pointer on the ground or a part's face (shared with the placement ghost). */
const pointerHit: { current: Vec3 | null } = { current: null };

export function Viewport({ onReady }: { onReady: (api: ViewportApi) => void }) {
  const world = useStudio((s) => s.world);
  const selected = useStudio((s) => s.selected);
  const hovered = useStudio((s) => s.hovered);
  const tool = useStudio((s) => s.tool);
  const placing = useStudio((s) => s.placing);
  const cameraRef: RefObject<EditorCamera | null> = useRef(null);
  if (!cameraRef.current) cameraRef.current = new EditorCamera({ yaw: Math.PI / 4, pitch: 0.6, distance: 90 });
  const outlined = useMemo(() => leafIds(world, selected), [world, selected]);
  const drag = useRef<{ x: number; y: number } | null>(null);

  // Camera: right-drag orbits, middle-drag pans, the wheel zooms. These live on the wrapper so they
  // work wherever the pointer is over the viewport.
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 2 && e.button !== 1) return;
    drag.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const cam = cameraRef.current;
    if (!cam || !drag.current) return;
    const dx = e.clientX - drag.current.x;
    const dy = e.clientY - drag.current.y;
    drag.current = { x: e.clientX, y: e.clientY };
    if (e.buttons & 2) cam.orbit(dx, dy);
    else if (e.buttons & 4) cam.pan(dx, dy, e.currentTarget.clientHeight);
  };
  const endDrag = () => {
    drag.current = null;
  };

  return (
    <div className="absolute inset-0" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag} onContextMenu={(e) => e.preventDefault()} onWheel={(e) => cameraRef.current?.zoom(e.deltaY)}>
    <Canvas
      shadows
      dpr={[1, 2]}
      gl={{ antialias: true, preserveDrawingBuffer: true }}
      camera={{ fov: 50, near: 0.1, far: 6000, position: [60, 60, 60] }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping;
      }}
    >
      <Suspense fallback={null}>
        <SkyAndLights settings={world.worldSettings} editor grid={!world.terrainHeightmap} />
        <WorldContent world={world} />
        <GroundPicker />
        {outlined.map((id) => {
          const p = world.objects.find((o) => o.id === id);
          return p && isPart(p) ? <Outline key={id} part={p} color="#4a86e8" opacity={0.22} /> : null;
        })}
        {hovered && !outlined.includes(hovered) && (() => {
          const p = world.objects.find((o) => o.id === hovered);
          return p && isPart(p) ? <Outline key={`hover-${hovered}`} part={p} color="#ffffff" opacity={0.12} /> : null;
        })()}
        <Gizmo selected={selected} tool={tool} />
        <PlacementGhost placing={placing} />
        <EditorRig cameraRef={cameraRef} onReady={onReady} />
      </Suspense>
    </Canvas>
    </div>
  );
}

function WorldContent({ world }: { world: StudioProjectState }) {
  const runtime = useMemo(() => (world.terrainHeightmap ? runtimeHeightmap(world.terrainHeightmap) : null), [world.terrainHeightmap]);
  const lastPaint = useRef(0);
  const paint = (e: ThreeEvent<PointerEvent>, down: boolean) => {
    if (useStudio.getState().tab !== "terrain" || (!down && e.buttons === 0)) return;
    const now = performance.now();
    if (now - lastPaint.current < 40) return;
    lastPaint.current = now;
    useStudio.getState().paintAt(e.point.x, e.point.z);
  };
  return (
    <>
      {runtime && (
        <group
          onPointerDown={(e) => {
            pointerHit.current = e.point;
            if (useStudio.getState().placing) {
              e.stopPropagation();
              placeOn({ point: e.point, normal: new THREE.Vector3(0, 1, 0) });
            } else paint(e, true);
          }}
          onPointerMove={(e) => {
            pointerHit.current = e.point;
            paint(e, false);
          }}
        >
          <TerrainMesh heightmap={runtime} layers={world.terrainLayers} surfaceColor={world.terrainColor} />
        </group>
      )}
      <WaterMeshes bodies={world.waterBodies} />
      <TreeMeshes trees={world.treeInstances} />
      {world.objects
        .filter((o): o is StudioPart => isPart(o) && o.showInWorld !== false && !o.isScreenUi)
        .map((p) => (
          <SelectablePart key={p.id} part={p} />
        ))}
    </>
  );
}

function SelectablePart({ part }: { part: StudioPart }) {
  const geometry = useMemo(() => partGeometry(part.type, part.size), [part.type, part.size.x, part.size.y, part.size.z]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const material = usePartMaterial({ material: part.material, color: part.color, size: part.size, transparency: part.transparency, reflectance: part.reflectance });
  return (
    <>
      <mesh
        position={[part.position.x, part.position.y, part.position.z]}
        rotation={[part.rotation.x * DEG, part.rotation.y * DEG, part.rotation.z * DEG]}
        geometry={geometry}
        material={material}
        castShadow
        receiveShadow
        onPointerDown={(e) => {
          e.stopPropagation();
          const s = useStudio.getState();
          if (s.placing) {
            const normal = e.face ? e.face.normal.clone().transformDirection(e.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
            placeOn({ point: e.point, normal });
            return;
          }
          if (e.button !== 0) return;
          const selected = s.selected;
          s.select(e.shiftKey ? (selected.includes(part.id) ? selected.filter((id) => id !== part.id) : [...selected, part.id]) : [part.id]);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          pointerHit.current = e.point;
          useStudio.getState().hover(part.id);
        }}
        onPointerOut={() => useStudio.getState().hover(null)}
      />
      {part.type === "Spawn" && <SpawnMarker position={part.position} size={part.size} />}
      <PartEffects part={part} />
    </>
  );
}

function placeOn(hit: { point: Vec3; normal: THREE.Vector3 }) {
  useStudio.getState().addPartAt({ x: hit.point.x + hit.normal.x * 0.5, y: hit.point.y + hit.normal.y * 0.5, z: hit.point.z + hit.normal.z * 0.5 });
}

/** Invisible plane at ground level: catches clicks on empty ground (place, clear selection). */
function GroundPicker() {
  return (
    <mesh
      rotation={[-Math.PI / 2, 0, 0]}
      position={[0, -0.02, 0]}
      onPointerDown={(e) => {
        e.stopPropagation();
        pointerHit.current = e.point;
        const s = useStudio.getState();
        if (s.placing) placeOn({ point: e.point, normal: new THREE.Vector3(0, 1, 0) });
        else if (e.button === 0) s.select([]);
      }}
      onPointerMove={(e) => {
        pointerHit.current = e.point;
      }}
    >
      <planeGeometry args={[20000, 20000]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} />
    </mesh>
  );
}

function Outline({ part, color, opacity }: { part: StudioPart; color: string; opacity: number }) {
  return (
    <mesh position={[part.position.x, part.position.y, part.position.z]} rotation={[part.rotation.x * DEG, part.rotation.y * DEG, part.rotation.z * DEG]}>
      <boxGeometry args={[part.size.x + 0.2, part.size.y + 0.2, part.size.z + 0.2]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
    </mesh>
  );
}

/** Move / rotate / scale the selected part with the gizmo. The edit is committed once, when the drag ends. */
function Gizmo({ selected, tool }: { selected: string[]; tool: Tool }) {
  const world = useStudio((s) => s.world);
  const obj = useMemo(() => {
    if (selected.length !== 1) return null;
    const o = world.objects.find((x) => x.id === selected[0]);
    return o && isPart(o) && !o.isScreenUi ? o : null;
  }, [world, selected]);
  const meshRef = useRef<THREE.Mesh>(null);
  if (!obj || tool === "select") return null;
  const mode = tool === "move" ? "translate" : tool === "rotate" ? "rotate" : "scale";
  return (
    <>
      <mesh
        ref={meshRef}
        position={[obj.position.x, obj.position.y, obj.position.z]}
        rotation={[obj.rotation.x * DEG, obj.rotation.y * DEG, obj.rotation.z * DEG]}
        visible={false}
        onPointerDown={(e) => e.stopPropagation()}
      />
      <TransformControls
        object={meshRef as unknown as RefObject<THREE.Object3D>}
        mode={mode}
        onMouseUp={() => {
          const m = meshRef.current;
          if (!m) return;
          const transform: { position?: Vec3; rotation?: Vec3; size?: Vec3 } = {
            position: { x: m.position.x, y: m.position.y, z: m.position.z },
            rotation: { x: m.rotation.x / DEG, y: m.rotation.y / DEG, z: m.rotation.z / DEG },
          };
          if (mode === "scale") transform.size = { x: obj.size.x * m.scale.x, y: obj.size.y * m.scale.y, z: obj.size.z * m.scale.z };
          useStudio.getState().transformPart(obj.id, transform);
        }}
      />
    </>
  );
}

/** Translucent preview of the part about to be placed, following the pointer. */
function PlacementGhost({ placing }: { placing: PlacingOptions | null }) {
  const ref = useRef<THREE.Mesh>(null);
  const grid = useStudio((s) => s.snapGrid);
  useFrame(() => {
    const m = ref.current;
    if (!m) return;
    const hit = pointerHit.current;
    m.visible = !!placing && !!hit;
    if (!hit) return;
    m.position.set(snap(hit.x, grid), snap(hit.y + 0.5, grid), snap(hit.z, grid));
  });
  if (!placing) return null;
  return (
    <mesh ref={ref} visible={false}>
      <boxGeometry args={[4, 1, 4]} />
      <meshStandardMaterial color={placing.color} transparent opacity={0.45} depthWrite={false} />
    </mesh>
  );
}

/** Drives the three.js camera from the EditorCamera and handles the pointer/keyboard interactions on the canvas. */
function EditorRig({ cameraRef, onReady }: { cameraRef: RefObject<EditorCamera | null>; onReady: (api: ViewportApi) => void }) {
  const { camera, gl } = useThree();
  const keys = useRef(new Set<string>());

  useEffect(() => {
    const cam = cameraRef.current;
    if (!cam) return;
    onReady({
      capture: () => gl.domElement.toDataURL("image/jpeg", 0.85),
      focusSelection: () => focus(cam, useStudio.getState().world, useStudio.getState().selected),
      setView: (view) => {
        cam.setView(view);
      },
    });
    // The API only needs the camera and gl once; selection/world are read through the store at call time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraRef, gl, onReady]);

  useEffect(() => {
    const isTyping = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      keys.current.add(e.code);
      if (e.code === "KeyF") {
        focus(cameraRef.current, useStudio.getState().world, useStudio.getState().selected);
      }
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.code);
    const blur = () => keys.current.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  useFrame((_, delta) => {
    const cam = cameraRef.current;
    if (!cam) return;
    const k = keys.current;
    cam.move((k.has("KeyW") ? 1 : 0) - (k.has("KeyS") ? 1 : 0), (k.has("KeyD") ? 1 : 0) - (k.has("KeyA") ? 1 : 0), (k.has("KeyE") ? 1 : 0) - (k.has("KeyQ") ? 1 : 0), Math.min(delta, 0.1), k.has("ShiftLeft") || k.has("ShiftRight"));
    const pose = cam.update(delta);
    camera.position.set(pose.position.x, pose.position.y, pose.position.z);
    camera.lookAt(pose.lookAt.x, pose.lookAt.y, pose.lookAt.z);
    if (camera instanceof THREE.PerspectiveCamera && camera.fov !== cam.fov) {
      camera.fov = cam.fov;
      camera.updateProjectionMatrix();
    }
  });

  return null;
}

function focus(cam: EditorCamera | null, world: StudioProjectState, selected: string[]) {
  if (!cam) return;
  const ids = selected.length ? leafIds(world, selected) : [];
  const parts = world.objects.filter((o): o is StudioPart => isPart(o) && ids.includes(o.id));
  if (parts.length === 0) {
    cam.focus({ x: 0, y: 0, z: 0 }, 90);
    return;
  }
  const box = new THREE.Box3();
  for (const p of parts) box.expandByPoint(new THREE.Vector3(p.position.x - p.size.x / 2, p.position.y - p.size.y / 2, p.position.z - p.size.z / 2));
  for (const p of parts) box.expandByPoint(new THREE.Vector3(p.position.x + p.size.x / 2, p.position.y + p.size.y / 2, p.position.z + p.size.z / 2));
  const center = box.getCenter(new THREE.Vector3());
  cam.focus({ x: center.x, y: center.y, z: center.z }, Math.max(20, box.getSize(new THREE.Vector3()).length() * 1.6));
}
