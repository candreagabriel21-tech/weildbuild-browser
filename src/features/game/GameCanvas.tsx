"use client";
// WeildBuild client, game: the 3D world.
// Draws the world being simulated by a GameSession and runs the frame loop inside React Three Fiber's
// useFrame: input -> session.update -> character, camera, moving parts, other players and scripts.
// Nothing here owns game state; the session does, and it is disposed when the player leaves.

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { GameSession, type FrameState } from "@/engine/session/GameSession";
import { GameInput } from "./GameInput";
import { isPart, type StudioPart, type StudioProjectState } from "@/engine/world/types";
import { runtimeHeightmap } from "@/engine/world/edit";
import { partGeometry, usePartMaterial } from "@/features/studio/PartMesh";
import { Character } from "@/features/shared/Character";
import { PartEffects, SkyAndLights, TerrainMesh, TreeMeshes, WaterMeshes } from "@/features/studio/SceneExtras";
import { ScriptedScene, useWbLibrary } from "./ScriptedScene";
import type { AvatarData } from "@/features/avatar/avatarStore";

const DEG = Math.PI / 180;

export function GameCanvas({ session, input, look, hudRoot, onHud }: { session: GameSession; input: GameInput; look: AvatarData | null; hudRoot: HTMLElement; onHud: (frame: FrameState) => void }) {
  const world = session.world;
  return (
    <Canvas shadows dpr={[1, 2]} gl={{ antialias: true }} camera={{ fov: 62, near: 0.1, far: 5000, position: [0, 12, 20] }} onCreated={({ gl }) => { gl.toneMapping = THREE.ACESFilmicToneMapping; }}>
      <Suspense fallback={null}>
        <SkyAndLights settings={world.worldSettings} editor={false} />
        <WorldContent session={session} />
        <LocalPlayer session={session} input={input} look={look} onHud={onHud} />
        <RemotePlayers session={session} />
        <Scripts session={session} input={input} hudRoot={hudRoot} />
      </Suspense>
    </Canvas>
  );
}

function WorldContent({ session }: { session: GameSession }) {
  const world = session.world;
  const runtime = useMemo(() => (world.terrainHeightmap ? runtimeHeightmap(world.terrainHeightmap) : null), [world.terrainHeightmap]);
  const parts = useMemo(() => [...session.parts.values()].filter((p) => !p.isScreenUi && p.showInWorld !== false), [session]);
  return (
    <>
      {runtime && <TerrainMesh heightmap={runtime} layers={world.terrainLayers} surfaceColor={world.terrainColor} />}
      <WaterMeshes bodies={world.waterBodies} />
      <TreeMeshes trees={world.treeInstances} />
      {parts.map((p) => <PartNode key={p.id} session={session} part={p} />)}
    </>
  );
}

/** One world part. Dynamic parts follow the physics simulation every frame; fixed ones sit where the world says. */
function PartNode({ session, part }: { session: GameSession; part: StudioPart }) {
  const ref = useRef<THREE.Mesh>(null);
  const geometry = useMemo(() => partGeometry(part.type, part.size), [part.type, part.size.x, part.size.y, part.size.z]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const material = usePartMaterial({ material: part.material, color: part.color, size: part.size, transparency: part.transparency, reflectance: part.reflectance });
  const dynamic = !part.anchored && part.canCollide;
  useFrame(() => {
    const m = ref.current;
    if (!m) return;
    if (dynamic) {
      const alpha = session.lastAlpha;
      const p = session.physics.renderPosition(part.id, alpha);
      if (p) m.position.set(p.x, p.y, p.z);
      else m.position.set(part.position.x, part.position.y, part.position.z);
      const q = session.physics.renderQuaternion(part.id, alpha);
      m.quaternion.set(q.x, q.y, q.z, q.w);
    } else {
      m.position.set(part.position.x, part.position.y, part.position.z);
      m.rotation.set(part.rotation.x * DEG, part.rotation.y * DEG, part.rotation.z * DEG);
    }
  });
  return (
    <>
      <mesh ref={ref} geometry={geometry} material={material} castShadow={part.transparency < 1} receiveShadow userData={{ partId: part.id }} />
      <PartEffects part={part} />
    </>
  );
}

function LocalPlayer({ session, input, look, onHud }: { session: GameSession; input: GameInput; look: AvatarData | null; onHud: (frame: FrameState) => void }) {
  const group = useRef<THREE.Group>(null);
  const camera = useThree((s) => s.camera);
  const walk = useRef(0);
  const [pose, setPose] = useState({ walk: 0, jumping: false });
  const { gl, size } = useThree();
  useEffect(() => {
    const el = gl.domElement;
    const move = (e: PointerEvent) => {
      if (document.pointerLockElement === el) input.addLook(e.movementX, e.movementY);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      input.addZoom(e.deltaY);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("wheel", wheel);
    };
  }, [gl, input]);
  let tick = 0;
  useFrame((_, delta) => {
    const frame = session.update(Math.min(delta, 0.1), input.sample());
    session.lastAlpha = frame.alpha;
    const g = group.current;
    if (g) {
      g.position.set(frame.position.x, frame.position.y, frame.position.z);
      g.rotation.y = frame.yaw;
    walk.current = (walk.current + delta * (frame.walking ? (frame.sprinting ? 2.6 : 1.9) : 0)) % 1;
    // The character model animates through React, so its pose is published a few times a second.
    if (!frame.walking || (tick += 1) % 4 === 0) setPose({ walk: frame.walking ? walk.current : 0, jumping: frame.jumping });
    }
    camera.position.set(frame.camera.position.x, frame.camera.position.y, frame.camera.position.z);
    camera.lookAt(frame.camera.lookAt.x, frame.camera.lookAt.y, frame.camera.lookAt.z);
    session.viewport = { w: size.width, h: size.height };
    onHud(frame);
  });
  return (
    <group ref={group}>
      <Character avatar={look} walk={pose.walk} jumping={pose.jumping} />
    </group>
  );
}

/** Other players. The list of ids is React state (it changes when someone joins or leaves); positions are read per frame. */
function RemotePlayers({ session }: { session: GameSession }) {
  const [ids, setIds] = useState<string[]>(() => [...session.players.keys()]);
  useEffect(() => {
    const refresh = () => setIds([...session.players.keys()]);
    const off1 = session.on((e) => {
      if (e.type === "playerJoined" || e.type === "playerLeft") refresh();
    });
    refresh();
    return off1;
  }, [session]);
  return (
    <>
      {ids.map((id) => <RemotePlayer key={id} session={session} id={id} />)}
    </>
  );
}

function RemotePlayer({ session, id }: { session: GameSession; id: string }) {
  const ref = useRef<THREE.Group>(null);
  const [avatar, setAvatar] = useState<AvatarData | null>(null);
  const [walking, setWalking] = useState(false);
  useEffect(() => setAvatar((session.players.get(id)?.avatar as AvatarData | null) ?? null), [session, id]);
  useFrame(() => {
    const p = session.players.get(id);
    const g = ref.current;
    if (!p || !g) return;
    g.position.set(p.position.x, p.position.y, p.position.z);
    g.rotation.y = p.yaw;
    if (p.walking !== walking) setWalking(p.walking);
  });
  return (
    <group ref={ref}>
      <Character avatar={avatar} walk={walking ? 0.5 : 0} />
    </group>
  );
}

/** Every enabled WeLua script (game-wide and on parts) runs on every player's machine. */
function Scripts({ session, input, hudRoot }: { session: GameSession; input: GameInput; hudRoot: HTMLElement }) {
  const lib = useWbLibrary();
  const scripts = useMemo(() => collectScripts(session.world), [session.world]);
  if (!lib) return null;
  return (
    <>
      {scripts.map((s) => <ScriptedScene key={s.key} session={session} input={input} code={s.code} lib={lib} origin={s.origin} hudRoot={hudRoot} />)}
    </>
  );
}

function collectScripts(world: StudioProjectState): Array<{ key: string; code: string; origin: { x: number; y: number; z: number } }> {
  const out: Array<{ key: string; code: string; origin: { x: number; y: number; z: number } }> = [];
  for (const s of world.gameWeluScripts ?? []) if (s.enabled && s.code.trim()) out.push({ key: `game:${s.id}`, code: s.code, origin: { x: 0, y: 0, z: 0 } });
  for (const o of world.objects) {
    if (!isPart(o)) continue;
    for (const s of o.weluScripts ?? []) if (s.enabled && s.code.trim()) out.push({ key: `part:${o.id}:${s.id}`, code: s.code, origin: { x: o.position.x, y: o.position.y, z: o.position.z } });
  }
  return out;
}

