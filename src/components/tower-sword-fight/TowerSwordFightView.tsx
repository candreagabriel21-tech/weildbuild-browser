'use client';

// ════════════════════════════════════════════════════════════════════
// WeildBuild - Tower Sword Fight: React rendering layer (v7.1 pass 4)
// ════════════════════════════════════════════════════════════════════
// Renders, inside StudioPlayViewport's R3F <Canvas>:
//   - The PLAYER's held tool (one of FIVE now): the owner's REAL models,
//     glued to the raised right fist Roblox-style. The right arm holds
//     90° up while a tool is out; the sword CHOPS on use.
//   - NPC avatars: WeildBuildCharacter per NPC, facing their MOVEMENT
//     direction, distance-driven walk cycle, jump pose while airborne,
//     each visibly holding whatever tool its AI chose (sword / staff /
//     bazooka / hook), with a visible arm chop on swings.
//   - Planted bombs (real model, ticking red) + rockets (real projectile
//     model, oriented along velocity).
//   - GRAPPLING HOOKS: the real hook tip model, oriented along its
//     velocity, with a ROPE drawn from the owner's tool to the hook the
//     whole time it is out (flight AND attached).
//   - NPC death debris (the disintegration burst): flying, spinning,
//     fading body-part cubes.
//
// DOM (rendered OUTSIDE the Canvas by the parent):
//   - TowerSwordFightHotbar: 5 slots with LIVE 3D previews + cooldowns.
//   - TowerSwordFightCrosshair: shown while the bazooka OR the hook is
//     held (both aim along the view direction).
//   - TowerSwordFightStatus: shield + respawn pill (no team badge - the
//     team mechanic is gone).
//
// Everything is gated behind gameMode === 'tower-sword-fight'; every
// component returns null when the flag is off.
// ════════════════════════════════════════════════════════════════════

import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import {
  TowerSwordFightManager,
  TSF_PLAYER_BRIDGE,
  TSF_ARM_OVERRIDE,
  TSF_SWING_TIME,
  TSF_TOOLS,
  TSF_SPAWN_NAMES,
  TSF_CROSSHAIR_TOOLS,
  TSF_ROCKET_PART,
  TSF_HOOK_PARTS,
  type TSFSnapshot,
  type TSFNpc,
  type TSFToolId,
} from '@/lib/tower-sword-fight';
import {
  TSF_ITEM_MODELS,
  type TSFItemPart,
  type TSFItemModel,
} from '@/data/towerSwordFightItems';
import { WeildBuildCharacter, type AvatarData } from '@/components/shared/WeildBuildCharacter';
import { useStudioStore, isPart } from '@/lib/studio-store';
import { playSound } from '@/lib/sounds';

// ─── Character rig constants (mirror WeildBuildCharacter exactly, so the
// fist position computed here matches the rendered arm) ───
const S = 2.0 / 2.55;
const LEG_HEIGHT = 0.875 * S;
const TORSO_HEIGHT = 1.0 * S;
const TORSO_WIDTH = 0.875 * S;
const ARM_WIDTH = 0.4375 * S;
const ARM_HEIGHT = 0.975 * S;
const ARM_GAP = 0.02 * S;
// The character's own RIGHT side is at -X (the platform's convention:
// characters face +Z at yaw 0, so from the character's own point of
// view its right hand is on the viewer's left at the front view - see
// the pass-4 limb-swap fix in WeildBuildCharacter/CharacterPartsRenderer).
const SHOULDER_X = -(TORSO_WIDTH / 2 + ARM_WIDTH / 2 + ARM_GAP);
const SHOULDER_Y = LEG_HEIGHT + TORSO_HEIGHT; // arm pivot (top of arm)
// Hand length along the arm (not at the very fingertip).
const HAND_LEN = ARM_HEIGHT - 0.08;

/**
 * ARM-SPACE MATH (matches the platform's animation convention: NEGATIVE
 * rotation about X swings the arm FORWARD - see the jump pose, which
 * sets rotation.x = -0.8).
 *
 * `theta` is the right-arm override angle:
 *   theta = 0        arm hangs down (rest / walk pose)
 *   theta = -PI/2    arm horizontal FORWARD (the Roblox tool hold)
 *   theta = -2.2..-0.6  a sword chop: windup up-forward, contact
 *                     down-forward
 *
 * Returns the FIST position in character-local space for a given theta
 * (the shoulder pivot rotated by theta):
 *   fist = (SHOULDER_X, SHOULDER_Y - H*cos(theta), -H*sin(theta))
 * so at the tool hold the fist sits at shoulder height, an arm's length
 * forward - exactly where the raised hand is.
 */
function tsfFistLocal(theta: number): [number, number, number] {
  return [SHOULDER_X, SHOULDER_Y - HAND_LEN * Math.cos(theta), -HAND_LEN * Math.sin(theta)];
}

/** The tool's orientation for a given arm theta: the tool stays
 *  perpendicular to the forearm (rotation.x = theta + PI/2), so at the
 *  tool hold the tool points straight up, and during a chop it sweeps
 *  with the arm. */
function tsfToolAngleFor(theta: number): number {
  return theta + Math.PI / 2;
}

// The two canonical arm override values used by both the player and NPCs.
const ARM_HOLD = -Math.PI / 2;          // Roblox-style: arm forward, 90° up
const CHOP_FROM = -2.2;                 // windup: arm up-forward
const CHOP_TO = -0.6;                   // follow-through: down-forward

// ─── Real-model tool renderer ───

/**
 * Renders one of the owner's tool models at the given group's origin.
 * Conventions match the studio: sizes are FULL extents, rotation is
 * Euler XYZ degrees, colors are hex.
 */
export function TSFToolModel({
  tool,
  tint,
  opacity = 1,
}: {
  tool: TSFToolId;
  /** Optional color override (e.g. the bomb's ticking red). */
  tint?: string;
  opacity?: number;
}) {
  const model: TSFItemModel = TSF_ITEM_MODELS[tool];
  // Pass 5: the HELD tool carries the model's handScale (the sword is
  // 2x bigger in the hand). Scale the whole group around the anchor.
  const scale = model.handScale ?? 1;
  return (
    <group scale={[scale, scale, scale]}>
      {model.parts.map((part: TSFItemPart) => (
        <TSFItemPartMesh key={part.name} part={part} tint={tint} opacity={opacity} />
      ))}
    </group>
  );
}

function TSFItemPartMesh({ part, tint, opacity }: { part: TSFItemPart; tint?: string; opacity: number }) {
  const geometry = useMemo(() => partGeometry(part), [part]);
  useEffect(() => {
    return () => { geometry.dispose(); };
  }, [geometry]);

  const color = tint ?? part.color;
  return (
    <mesh
      position={part.pos}
      rotation={[part.rot[0] * Math.PI / 180, part.rot[1] * Math.PI / 180, part.rot[2] * Math.PI / 180]}
      castShadow
    >
      <primitive object={geometry} attach="geometry" />
      <meshStandardMaterial
        color={color}
        roughness={0.55}
        metalness={0.15}
        transparent={opacity < 1}
        opacity={opacity}
      />
    </mesh>
  );
}

/** Geometry for one item part (same conventions as the studio's part
 *  renderer: sizes are FULL extents, wedge is full height at z+). */
function partGeometry(part: TSFItemPart): THREE.BufferGeometry {
  const x = part.size[0], y = part.size[1], z = part.size[2];
  switch (part.type) {
    case 'Sphere': return new THREE.SphereGeometry(Math.max(x, y, z) / 2, 18, 14);
    case 'Cylinder': return new THREE.CylinderGeometry(x / 2, z / 2, y, 14);
    case 'Wedge': return wedgeGeometry(x / 2, y / 2, z / 2);
    default: return new THREE.BoxGeometry(x, y, z);
  }
}

/** Build a mesh list imperatively (used for flying entities + debris). */
function buildPartMeshes(
  holder: THREE.Group,
  parts: TSFItemPart[],
  mats: THREE.Material[],
): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  for (const part of parts) {
    const geo = partGeometry(part);
    const mat = new THREE.MeshStandardMaterial({ color: part.color, roughness: 0.55, metalness: 0.15 });
    mats.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(part.pos[0], part.pos[1], part.pos[2]);
    mesh.rotation.set(part.rot[0] * Math.PI / 180, part.rot[1] * Math.PI / 180, part.rot[2] * Math.PI / 180);
    mesh.castShadow = true;
    holder.add(mesh);
    meshes.push(mesh);
  }
  return meshes;
}

/** The studio's wedge (full height at z+, zero at z-), sharp-edged. */
function wedgeGeometry(hw: number, hh: number, hd: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const p0 = [-hw, -hh, hd], p1 = [hw, -hh, hd], p2 = [hw, hh, hd], p3 = [-hw, hh, hd];
  const p4 = [-hw, -hh, -hd], p5 = [hw, -hh, -hd];
  const v: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => { v.push(...a, ...b, ...c); };
  tri(p0, p1, p2); tri(p0, p2, p3);
  tri(p4, p5, p2); tri(p4, p2, p3);
  tri(p4, p0, p3);
  tri(p5, p2, p1);
  tri(p4, p5, p1); tri(p4, p1, p0);
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
}

// ─── Walkable-surface sampling (feeds the manager's NPC pathfinding) ───

/**
 * Samples the arena's collidable top surfaces into waypoint nodes: the
 * top-center of every collidable part that is large enough to stand on
 * (>= 2x2 studs), capped so the graph stays small. The manager builds
 * its A* edges from these.
 */
export function buildTsfWalkGraph(): { x: number; y: number; z: number }[] {
  const store = useStudioStore.getState();
  const nodes: { x: number; y: number; z: number }[] = [];
  store.objects.forEach((o) => {
    if (!isPart(o) || o.isCharacterPart) return;
    if (o.canCollide === false) return;
    if (o.type === 'Spawn') return;
    const topY = o.position.y + o.size.y / 2;
    // Standable: a reasonably sized surface (skip studs/thin walls).
    if (o.size.x < 2 || o.size.z < 2) return;
    if (o.size.y > 12 && o.size.x < 6 && o.size.z < 6) return; // a pillar/tower shaft
    nodes.push({ x: o.position.x, y: topY + 0.1, z: o.position.z });
    // Wide surfaces get edge samples too, so NPCs path across them
    // instead of all funnels through the center.
    if (o.size.x >= 12 && o.size.z >= 12) {
      for (const sx of [-0.3, 0.3]) {
        for (const sz of [-0.3, 0.3]) {
          nodes.push({ x: o.position.x + o.size.x * sx, y: topY + 0.1, z: o.position.z + o.size.z * sz });
        }
      }
    }
  });
  // Baseplate ring (the baseplate is 150x150 at y=0.5 top): lets NPCs
  // route around the towers on the ground.
  const R = 68;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    nodes.push({ x: Math.cos(a) * R, y: 0.6, z: Math.sin(a) * R });
  }
  return nodes;
}

// ─── Hook: tick an externally-owned manager ───

/**
 * Ticks the manager every frame and re-renders consumers whenever the
 * snapshot `rev` changes. Start is LAZY: each frame (until it succeeds)
 * the hook probes the studio store for the arena's four Spawn parts and
 * feeds their FEET-space positions to manager.tryStart. Once started it
 * also hands the manager the walk graph + world/ground probes.
 */
export function useTowerSwordFight(active: boolean, manager: TowerSwordFightManager): TSFSnapshot | null {
  const [snap, setSnap] = useState<TSFSnapshot | null>(null);
  const lastRevRef = useRef(-1);
  const graphFedRef = useRef(false);

  useEffect(() => {
    if (!active) {
      manager.stop();
      setSnap(null);
      lastRevRef.current = -1;
      graphFedRef.current = false;
      return;
    }
    manager.setPlaySound((name, vol) => { void playSound(name, vol); });
    // Rocket flight + hook attachment: a coarse point-vs-AABB test over
    // the store's collidable parts.
    manager.setWorldHitTest((p) => {
      let hit = false;
      useStudioStore.getState().objects.forEach((o) => {
        if (hit) return;
        if (!isPart(o) || o.isCharacterPart) return;
        if (o.canCollide === false) return;
        if (
          Math.abs(p.x - o.position.x) <= o.size.x / 2 &&
          Math.abs(p.y - o.position.y) <= o.size.y / 2 &&
          Math.abs(p.z - o.position.z) <= o.size.z / 2
        ) hit = true;
      });
      return hit;
    });
    // Downward surface probe (edge avoidance): the highest collidable
    // top under (x, z) below fromY, or null (the void).
    manager.setGroundProbe((x, z, fromY) => {
      let best: number | null = null;
      useStudioStore.getState().objects.forEach((o) => {
        if (!isPart(o) || o.isCharacterPart) return;
        if (o.canCollide === false) return;
        if (o.type === 'Spawn') return;
        if (Math.abs(x - o.position.x) > o.size.x / 2) return;
        if (Math.abs(z - o.position.z) > o.size.z / 2) return;
        const top = o.position.y + o.size.y / 2;
        const bottom = o.position.y - o.size.y / 2;
        if (top > fromY) return;         // above the probe origin: can't land on it
        if (top < bottom - 80) return;   // absurdly far below
        if (best === null || top > best) best = top;
      });
      return best;
    });
    return () => {
      manager.stop();
      manager.setWorldHitTest(null);
      manager.setGroundProbe(null);
    };
  }, [active, manager]);

  useFrame((_, delta) => {
    if (!active) return;

    // Lazy start: probe the store for the four Spawn parts every frame
    // until tryStart succeeds (they appear once GamePlayer's world-load
    // effect has restored the arena into the store).
    if (!manager.active) {
      const store = useStudioStore.getState();
      const found: { x: number; y: number; z: number }[] = [];
      for (const name of TSF_SPAWN_NAMES) {
        store.objects.forEach((obj) => {
          if (!isPart(obj) || obj.name !== name) return;
          found.push({
            x: obj.position.x,
            // Pass 6: the FEET point. This used to be +1.5 above the pad
            // top - every NPC and the player spawned ~1.5-1.8 studs in the
            // air and visibly SANK onto the pad (the owner's "they kind of
            // stay above it" report). +0.5 clears the pad's own surface
            // and settles in a frame or two.
            y: obj.position.y + obj.size.y / 2 + 0.5,
            z: obj.position.z,
          });
        });
      }
      manager.tryStart(() => (found.length >= 4 ? found : null));
    }

    // Feed the walk graph once the arena is live (pathfinding).
    if (manager.active && !graphFedRef.current) {
      graphFedRef.current = true;
      manager.setWalkGraph(buildTsfWalkGraph());
    }

    // The player's live transform comes from the bridge (written every
    // frame by GamePlayerCharacter) - never the throttled store.
    manager.updatePlayerTransform();

    // Hand the engine world to the manager as soon as it exists.
    const world = (window as any).__weildPhysicsWorld;
    if (world) manager.attachPhysics(world);

    manager.tick(delta);

    // Push a new snapshot to React only when the manager's rev moved.
    const s = manager.getSnapshot();
    if (s.rev !== lastRevRef.current) {
      lastRevRef.current = s.rev;
      setSnap(s);
    }
  });

  return active ? snap : null;
}

// ─── 3D scene ───

/**
 * Renders inside the Canvas: the player's held tool (real model), every
 * living NPC (avatar + held tool + health bar), and the tool entities
 * (bombs, rockets, hooks + ropes, explosions, death debris).
 */
export function TowerSwordFightScene({ active, manager }: { active: boolean; manager: TowerSwordFightManager }) {
  const snap = useTowerSwordFight(active, manager);
  if (!active || !snap) return null;
  return (
    <>
      {snap.npcs.map((npc) => (
        <NpcAvatar key={npc.id} npcId={npc.id} appearance={npc} manager={manager} />
      ))}
      {snap.player.alive && snap.player.selectedTool && (
        <PlayerHeldTool key={snap.player.selectedTool} tool={snap.player.selectedTool} manager={manager} />
      )}
      <ToolEntities manager={manager} />
      <SnapshotSync manager={manager} snap={snap} />
    </>
  );
}

// Keeps the manager's last snapshot accessible to the HUD (which can't
// use useFrame). The HUD polls it at ~10 Hz and re-renders on rev change.
function SnapshotSync({ manager, snap }: { manager: TowerSwordFightManager; snap: TSFSnapshot }) {
  (manager as any)._lastSnap = snap;
  return null;
}

// ─── A single NPC: avatar + held tool + health bar ───

function NpcAvatar({
  npcId,
  appearance,
  manager,
}: {
  npcId: string;
  appearance: TSFNpc;
  manager: TowerSwordFightManager;
}) {
  const avatar: AvatarData = useMemo(
    () => ({
      skin: appearance.skin,
      face: appearance.face,
      shirt: appearance.shirt,
      left_leg: appearance.pants,
      right_leg: appearance.pants,
    }),
    [appearance.skin, appearance.face, appearance.shirt, appearance.pants],
  );

  const walkPhaseRef = useRef(0);
  const isJumpingRef = useRef(false);
  const groupRef = useRef<THREE.Group>(null);
  const heldGroupRef = useRef<THREE.Group>(null);
  // Per-NPC arm override: 90° up while holding a tool; chops on swing.
  const [armBox] = useState<{ current: number | null }>({ current: null });
  const hpFillRef = useRef<HTMLDivElement | null>(null);
  // Per-NPC held-tool model key: switching tools remounts the model.
  const [heldTool, setHeldTool] = useState<TSFToolId | null>(appearance.heldTool ?? null);

  useFrame(() => {
    const npc = manager.getNpc(npcId);
    const g = groupRef.current;
    const hg = heldGroupRef.current;
    if (!g) return;
    if (!npc || !npc.alive) { g.visible = false; return; }
    g.visible = true;
    // FEET-origin, yaw faces the movement direction (+Z at 0).
    g.position.set(npc.position.x, npc.position.y, npc.position.z);
    g.rotation.y = npc.yaw;
    // Invincibility blink.
    if (npc.invincibleFor > 0 && Math.floor(npc.invincibleFor * 8) % 2 === 0) {
      g.visible = false;
    }
    walkPhaseRef.current = npc.walkPhase;
    isJumpingRef.current = npc.jumping;

    // Held tool: swap the model when the AI changes its mind.
    if (npc.heldTool !== heldTool) setHeldTool(npc.heldTool);
    const holding = npc.heldTool !== null;
    if (hg) hg.visible = holding;
    // Arm override + fist position: ARM_HOLD while holding; during a
    // swing, chop CHOP_FROM -> CHOP_TO through contact.
    let theta = ARM_HOLD;
    if (holding && npc.swingTimer > 0) {
      const t = 1 - npc.swingTimer / TSF_SWING_TIME; // 0..1
      theta = CHOP_FROM + (CHOP_TO - CHOP_FROM) * t;
    }
    armBox.current = holding ? theta : null;
    if (hg) hg.position.set(...tsfFistLocal(holding ? theta : ARM_HOLD));
    if (hg) hg.rotation.x = tsfToolAngleFor(holding ? theta : ARM_HOLD);

    // Health bar fill (imperative so it tracks damage in real time).
    const pct = Math.max(0, Math.min(1, npc.hp / npc.maxHp));
    if (hpFillRef.current) {
      hpFillRef.current.style.width = `${pct * 100}%`;
      hpFillRef.current.style.background = pct > 0.5 ? '#5fd66a' : pct > 0.25 ? '#ffd75e' : '#ff5c5c';
    }
  });

  return (
    <group ref={groupRef}>
      <WeildBuildCharacter
        avatar={avatar}
        walkPhaseRef={walkPhaseRef}
        isJumpingRef={isJumpingRef}
        rightArmRotationRef={armBox}
      />
      {/* The NPC's held tool at the raised fist (driven per frame). */}
      <group ref={heldGroupRef}>
        {heldTool && <TSFToolModel tool={heldTool} />}
      </group>
      {/* Health bar above the head (no team dot - teams are gone). */}
      <Html position={[0, 2.6, 0]} center distanceFactor={12} zIndexRange={[20, 0]} pointerEvents="none" style={{ pointerEvents: 'none' }}>
        <div style={{ width: 70, textAlign: 'center' }}>
          <div style={{ height: 7, width: '100%', background: 'rgba(0,0,0,0.7)', border: '1.5px solid #000', borderRadius: 4, overflow: 'hidden' }}>
            <div ref={hpFillRef} style={{ width: '100%', height: '100%', background: '#5fd66a', transition: 'width 0.15s linear' }} />
          </div>
        </div>
      </Html>
    </group>
  );
}

// ─── The player's held tool ───

/**
 * The player's held tool: the owner's REAL model, glued to the raised
 * right fist, Roblox-style. The right arm override holds the arm
 * forward-up; the sword CHOPS on use. The whole group follows the
 * bridge's live position, and the camera pitch layers onto the fist so
 * the tool aims where you're looking (bazooka / hook + the crosshair).
 */
function PlayerHeldTool({ tool, manager }: { tool: TSFToolId; manager: TowerSwordFightManager }) {
  const groupRef = useRef<THREE.Group>(null);
  const fistRef = useRef<THREE.Group>(null);

  useFrame(() => {
    const g = groupRef.current;
    const fg = fistRef.current;
    if (!g || !fg) return;
    // Follow the live bridge (per-frame, zero lag).
    g.position.set(TSF_PLAYER_BRIDGE.x, TSF_PLAYER_BRIDGE.y, TSF_PLAYER_BRIDGE.z);
    g.rotation.y = TSF_PLAYER_BRIDGE.bodyYaw;

    // Arm override: the Roblox tool hold; during a sword swing, chop
    // CHOP_FROM -> CHOP_TO through the contact frame.
    let theta = ARM_HOLD;
    if (tool === 'sword' && manager.getPlayerState().swingTimer > 0) {
      const t = 1 - manager.getPlayerState().swingTimer / TSF_SWING_TIME;
      theta = CHOP_FROM + (CHOP_TO - CHOP_FROM) * t;
    }
    TSF_ARM_OVERRIDE.current = theta;

    // The fist follows the arm angle; the tool is perpendicular to the
    // forearm. The camera pitch layers on top so the tool aims where
    // you're looking (bazooka / hook + the crosshair).
    fg.position.set(...tsfFistLocal(theta));
    const cam = TSF_PLAYER_BRIDGE;
    const yaw = TSF_PLAYER_BRIDGE.bodyYaw;
    const cos = Math.cos(-yaw), sin = Math.sin(-yaw);
    const lx = cam.camX * cos - cam.camZ * sin;
    const lz = cam.camX * sin + cam.camZ * cos;
    const horiz = Math.hypot(lx, lz) || 1e-6;
    const pitch = Math.atan2(cam.camY, horiz); // + looking up
    fg.rotation.x = tsfToolAngleFor(theta) - pitch;
  });

  useEffect(() => {
    return () => { TSF_ARM_OVERRIDE.current = null; };
  }, [tool]);

  return (
    <group ref={groupRef}>
      <group ref={fistRef}>
        <TSFToolModel tool={tool} />
      </group>
    </group>
  );
}

// ─── Bombs / rockets / hooks + ropes / explosions / death debris ───

/**
 * Renders the tool entities live from the manager, imperatively:
 *   - bombs: the REAL bomb model, tinted by the tick state;
 *   - rockets: the REAL projectile model, oriented along its velocity;
 *   - hooks: the REAL hook tip model, oriented along its velocity,
 *     plus a ROPE (a line segment mesh) from the owner's tool to the
 *     hook, in flight AND while attached;
 *   - explosions: expanding, fading shockwave spheres;
 *   - NPC death debris: flying, spinning, shrinking body-part cubes.
 */
function ToolEntities({ manager }: { manager: TowerSwordFightManager }) {
  const rootRef = useRef<THREE.Group>(null);
  interface EntNode {
    holder: THREE.Group;
    mats: THREE.MeshStandardMaterial[];
    rope?: THREE.Mesh;
    ropeMat?: THREE.MeshBasicMaterial;
    debris?: THREE.Mesh;
  }
  const nodesRef = useRef<Map<string, EntNode>>(new Map());

  useFrame((_, delta) => {
    const root = rootRef.current;
    if (!root) return;

    const want = new Set<string>();
    const getOrCreate = (id: string, build: (holder: THREE.Group, mats: THREE.MeshStandardMaterial[]) => Partial<EntNode>): EntNode => {
      let node = nodesRef.current.get(id);
      if (!node) {
        const holder = new THREE.Group();
        const mats: THREE.MeshStandardMaterial[] = [];
        const extra = build(holder, mats);
        root.add(holder);
        node = { holder, mats, ...extra } as EntNode;
        nodesRef.current.set(id, node);
      }
      return node;
    };
    const disposeNode = (node: EntNode) => {
      root.remove(node.holder);
      node.holder.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
      });
      node.mats.forEach((m) => m.dispose());
      // v7.1 pass 6: the ROPE was only disposed, never detached from the
      // scene - a killed hook left a frozen rope segment hanging in the
      // air forever (the owner's "string doesn't decay when the hook
      // goes away" report). Detach it the same frame as its hook.
      if (node.rope) {
        root.remove(node.rope);
        node.rope.geometry.dispose();
      }
      if (node.ropeMat) node.ropeMat.dispose();
      if (node.debris) node.debris.geometry.dispose();
    };

    // Bombs.
    for (const b of manager.getBombs()) {
      want.add(b.id);
      const node = getOrCreate(b.id, (holder, mats) => {
        buildPartMeshes(holder, TSF_ITEM_MODELS.bomb.parts, mats);
        return {};
      });
      node.holder.position.copy(b.position);
      // The bomb body sphere has radius 0.5: lift so it rests on ground.
      node.holder.position.y += 0.5;
      for (const m of node.mats) m.color.set(b.red ? '#ff3b30' : '#2b2b2b');
    }

    // Rockets.
    for (const r of manager.getRockets()) {
      want.add(r.id);
      const node = getOrCreate(r.id, (holder, mats) => {
        buildPartMeshes(holder, [{ name: 'rocket', type: TSF_ROCKET_PART.type, pos: [0, 0, 0], size: TSF_ROCKET_PART.size, rot: TSF_ROCKET_PART.rot, color: TSF_ROCKET_PART.color } as TSFItemPart], mats);
        return {};
      });
      node.holder.position.copy(r.position);
      node.holder.lookAt(r.position.clone().add(r.velocity));
    }

    // Hooks + their ropes.
    for (const h of manager.getHooks()) {
      want.add(h.id);
      const node = getOrCreate(h.id, (holder, mats) => {
        // The real hook tip model (black tip + touchpoint), and a rope
        // mesh: a thin box we re-stretch between tool and hook each
        // frame (position/rotation/scale set below).
        buildPartMeshes(holder, TSF_HOOK_PARTS, mats);
        const ropeGeo = new THREE.BoxGeometry(1, 1, 1);
        const ropeMat = new THREE.MeshBasicMaterial({ color: '#d9c08a' });
        const rope = new THREE.Mesh(ropeGeo, ropeMat);
        root.add(rope);
        return { rope, ropeMat };
      });
      node.holder.position.copy(h.position);
      if (!h.attached) {
        // Orient along the flight velocity (the model's long axis is +Z
        // after its 90° X rotation).
        node.holder.lookAt(h.position.clone().add(h.velocity));
      }
      // Attached: keep the last flight orientation - that's the bite
      // direction, and no rotation change is needed.
      // The rope: stretch a unit box from ropeFrom to the hook.
      if (node.rope) {
        const a = h.ropeFrom;
        const b = h.position;
        const mid = a.clone().add(b).multiplyScalar(0.5);
        const len = a.distanceTo(b);
        node.rope.position.copy(mid);
        node.rope.lookAt(b);
        node.rope.scale.set(0.045, 0.045, Math.max(0.01, len));
      }
    }

    // Explosions.
    for (const e of manager.getExplosions()) {
      want.add(e.id);
      const node = getOrCreate(e.id, (holder, mats) => {
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(1, 18, 18),
          new THREE.MeshStandardMaterial({ color: '#ffb347', transparent: true, opacity: 0.75 }),
        );
        holder.add(mesh);
        return {};
      });
      const t = Math.min(1, e.age / 0.5);
      const scale = e.radius * (0.35 + 0.65 * t);
      (node.holder.children[0] as THREE.Mesh).scale.setScalar(scale);
      if (node.mats[0]) node.mats[0].opacity = 0.75 * (1 - t);
      node.holder.position.copy(e.position);
    }

    // NPC death debris (disintegration): gravity + spin + shrink.
    for (const b of manager.getDeathBits()) {
      want.add(b.id);
      let node = nodesRef.current.get(b.id);
      if (!node) {
        const holder = new THREE.Group();
        const mats: THREE.MeshStandardMaterial[] = [];
        buildPartMeshes(holder, [{ name: b.id, type: 'Block', pos: [0, 0, 0], size: [b.size.x, b.size.y, b.size.z], rot: [0, 0, 0], color: b.color } as TSFItemPart], mats);
        root.add(holder);
        node = { holder, mats };
        nodesRef.current.set(b.id, node);
      }
      // Integrate simple ballistic motion (dt from useFrame, clamped).
      const dt = Math.min(delta, 1 / 20);
      b.vel.y -= 28 * dt;                       // gravity
      b.meshPos.addScaledVector(b.vel, dt);
      // Ground stop (coarse: y clamp at the spawn surface height).
      if (b.meshPos.y < 0.55 && b.vel.y < 0) {
        b.meshPos.y = 0.55;
        b.vel.y = Math.abs(b.vel.y) * 0.32;      // a couple of bounces
        b.vel.x *= 0.72; b.vel.z *= 0.72;
      }
      node.holder.position.copy(b.meshPos);
      node.holder.rotation.x += b.angVel.x * dt;
      node.holder.rotation.y += b.angVel.y * dt;
      node.holder.rotation.z += b.angVel.z * dt;
      const fade = Math.max(0, Math.min(1, b.life / 0.35));
      const shrink = 0.35 + 0.65 * fade;
      node.holder.scale.setScalar(shrink);
      if (node.mats[0]) node.mats[0].transparent = fade < 1;
      if (node.mats[0]) node.mats[0].opacity = fade;
    }

    // Dispose nodes for entities that are gone.
    for (const [id, node] of nodesRef.current) {
      if (want.has(id)) continue;
      disposeNode(node);
      nodesRef.current.delete(id);
    }
  });

  return <group ref={rootRef} />;
}

// ─── Hotbar HUD (DOM, rendered OUTSIDE the Canvas) ───

/**
 * Roblox-style hotbar: each of the FIVE slots shows a LIVE 3D preview of
 * the owner's actual tool model (the sword preview is the pass-5 one:
 * 2x bigger, focused on the BLADE), the hotkey number, the tool
 * name, and a cooldown sweep while the tool recharges.
 */
export function TowerSwordFightHotbar({
  active,
  snap,
  onSelectTool,
}: {
  active: boolean;
  snap: TSFSnapshot | null;
  onSelectTool: (tool: TSFToolId | null) => void;
}) {
  if (!active || !snap) return null;
  const selected = snap.player.selectedTool;

  return (
    <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex gap-2 pointer-events-auto">
      {TSF_TOOLS.map((tool) => {
        const isSel = selected === tool.id;
        const cd = Math.max(0, snap.player.cooldowns[tool.id] ?? 0);
        const cdPct = Math.min(100, (cd / tool.cooldown) * 100);
        return (
          <button
            key={tool.id}
            onClick={() => onSelectTool(tool.id)}
            // v7.1 pass 9 (multi-touch): fire on touchstart directly so the
            // tool selects even while the joystick finger is held down. The
            // joystick used to call preventDefault on its touchstart, which
            // suppresses click synthesis for the whole multi-touch sequence
            // on several mobile browsers - so an onClick-only button never
            // fired mid-move. preventDefault here stops the synthesized
            // click so onSelectTool runs exactly once per tap.
            onTouchStart={(e) => { e.preventDefault(); e.stopPropagation(); onSelectTool(tool.id); }}
            className={`wb-btn w-16 h-20 flex flex-col items-center justify-center relative overflow-hidden select-none ${isSel ? 'wb-btn-yellow' : ''}`}
            title={`${tool.label} (${tool.hotkey})`}
            style={{ opacity: isSel ? 1 : 0.85, touchAction: 'none', WebkitTapHighlightColor: 'transparent' }}
          >
            <span className="absolute top-0.5 left-1 text-[9px] text-[var(--wb-text-muted)] font-bold">{tool.hotkey}</span>
            {/* Live 3D preview of the REAL model. */}
            <span className="w-12 h-12 mt-1" style={{ display: 'block' }}>
              <ToolPreviewCanvas tool={tool.id} />
            </span>
            <span className="text-[9px] mt-0.5 font-bold">{tool.label}</span>
            {/* Cooldown sweep: a bottom-anchored gradient that drains up. */}
            {cd > 0 && (
              <span
                aria-hidden
                style={{
                  position: 'absolute', left: 0, right: 0, bottom: 0, height: `${cdPct}%`,
                  background: 'linear-gradient(180deg, rgba(10,7,36,0.05), rgba(10,7,36,0.55))',
                  pointerEvents: 'none',
                }}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

/** One shared preview renderer instance per tool (a tiny R3F canvas). */
function ToolPreviewCanvas({ tool }: { tool: TSFToolId }) {
  const model = TSF_ITEM_MODELS[tool];
  return <MiniPreview tool={tool} cam={model.previewCam} look={model.previewLook} />;
}

/**
 * The hotbar slot preview: the owner's REAL tool model, snapshotted ONCE
 * per tool to a small offscreen canvas and shown as an image.
 */
const _previewCache = new Map<TSFToolId, string>();
function MiniPreview({ tool, cam, look }: { tool: TSFToolId; cam: [number, number, number]; look: [number, number, number] }) {
  const [src, setSrc] = useState<string | null>(() => _previewCache.get(tool) ?? null);

  useEffect(() => {
    const cached = _previewCache.get(tool);
    if (cached) { setSrc(cached); return; }
    let cancelled = false;
    const scene = new THREE.Scene();
    scene.background = null;
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(cam[0] * 2, cam[1] * 2 + 1, cam[2] * 2);
    scene.add(key);
    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const holder = new THREE.Group();
    holder.position.set(look[0], look[1], look[2]);
    const mats: THREE.Material[] = [];
    buildPartMeshes(holder, TSF_ITEM_MODELS[tool].parts, mats);
    scene.add(holder);
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setSize(96, 96);
    const camera = new THREE.PerspectiveCamera(36, 1, 0.05, 60);
    camera.position.set(cam[0], cam[1], cam[2]);
    camera.lookAt(look[0], look[1], look[2]);
    renderer.render(scene, camera);
    const url = renderer.domElement.toDataURL('image/png');
    // Dispose everything - this runs once per tool.
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    mats.forEach((m) => m.dispose());
    renderer.dispose();
    if (!cancelled) {
      _previewCache.set(tool, url);
      setSrc(url);
    }
    return () => { cancelled = true; };
  }, [tool, cam, look]);

  if (!src) {
    return <span style={{ display: 'block', width: '100%', height: '100%' }} aria-hidden />;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={48} height={48} style={{ imageRendering: 'auto', display: 'block' }} draggable={false} />
  );
}

// ─── Aiming crosshair (DOM) ───

/**
 * v7.1 pass 7 (owner's spec): the bazooka + grappling hook no longer
 * require the crosshair - they fire toward the world point under the
 * cursor instead of the screen center. TSF_CROSSHAIR_TOOLS is now empty,
 * so this component always early-returns and no center-screen reticle is
 * shown. The symbol + component are kept so existing imports stay valid.
 */
export function TowerSwordFightCrosshair({ active, snap }: { active: boolean; snap: TSFSnapshot | null }) {
  if (!active || !snap) return null;
  if (!snap.player.selectedTool || !TSF_CROSSHAIR_TOOLS.has(snap.player.selectedTool)) return null;
  return (
    <div className="absolute inset-0 z-20 pointer-events-none flex items-center justify-center">
      <svg width="46" height="46" viewBox="0 0 46 46" aria-hidden>
        <circle cx="23" cy="23" r="10" fill="none" stroke="#ffffff" strokeWidth="2" opacity="0.9" />
        <line x1="23" y1="1" x2="23" y2="12" stroke="#ffffff" strokeWidth="2" opacity="0.9" />
        <line x1="23" y1="34" x2="23" y2="45" stroke="#ffffff" strokeWidth="2" opacity="0.9" />
        <line x1="1" y1="23" x2="12" y2="23" stroke="#ffffff" strokeWidth="2" opacity="0.9" />
        <line x1="34" y1="23" x2="45" y2="23" stroke="#ffffff" strokeWidth="2" opacity="0.9" />
        <circle cx="23" cy="23" r="1.6" fill="#ffffff" opacity="0.9" />
      </svg>
    </div>
  );
}

// ─── Status HUD (left middle: kills + deaths + shield/respawn) ───

/**
 * Pass 5: the status stack moved to the LEFT MIDDLE of the screen (the
 * owner's spec) and gained a KILLS counter. Pass 6 adds the DEATHS
 * counter below it. From top to bottom:
 *   - KILLS <n>           (always shown, live-updates from the snapshot)
 *   - DEATHS <n>          (pass 6; includes void deaths, not just combat)
 *   - SHIELD x.xs         (while spawn invincibility is active)
 *   - Respawn in a moment (while dead)
 */
export function TowerSwordFightStatus({ active, snap }: { active: boolean; snap: TSFSnapshot | null }) {
  if (!active || !snap) return null;
  return (
    <div className="flex flex-col items-start gap-2">
      <span className="px-2 py-1 rounded-lg text-[11px] font-bold text-white" style={{ background: 'rgba(88,101,242,0.92)', border: '2px solid #0a0724' }}>
        KILLS {snap.player.kills}
      </span>
      <span className="px-2 py-1 rounded-lg text-[11px] font-bold text-white" style={{ background: 'rgba(255,92,92,0.9)', border: '2px solid #0a0724' }}>
        DEATHS {snap.player.deaths}
      </span>
      {snap.player.invincibleFor > 0 && (
        <span className="px-2 py-1 rounded-lg text-[10px] font-bold text-white" style={{ background: 'rgba(95,214,106,0.9)', border: '2px solid #0a0724' }}>
          SHIELD {snap.player.invincibleFor.toFixed(1)}s
        </span>
      )}
      {snap.player.hp <= 0 && (
        <span className="px-2 py-1 rounded-lg text-[10px] font-bold text-white" style={{ background: 'rgba(255,92,92,0.9)', border: '2px solid #0a0724' }}>
          Respawn in a moment
        </span>
      )}
    </div>
  );
}

// Re-export the types so the parent can import everything from one place.
export type { TSFToolId };
