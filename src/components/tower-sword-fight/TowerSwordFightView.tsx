'use client';

// ════════════════════════════════════════════════════════════════════
// WeildBuild - Tower Sword Fight: React rendering layer (v7.1 pass 3)
// ════════════════════════════════════════════════════════════════════
// Renders, inside StudioPlayViewport's R3F <Canvas>:
//   - The PLAYER's held tool: the owner's REAL model (sword.wbworld etc),
//     glued to the raised right fist Roblox-style. The right arm holds
//     90° up while a tool is out; the sword CHOPS on use. The tool group
//     follows the player's live position + camera pitch, so it always
//     points where you're looking.
//   - NPC avatars: WeildBuildCharacter per NPC, facing their MOVEMENT
//     direction (+Z-at-0, same as the player), distance-driven walk
//     cycle, each holding the real sword model while attacking, with a
//     visible arm chop whose contact frame deals the damage.
//   - Planted bombs: the real bomb model with the spec's color-tick
//     fuse (black -> red, 0.25s flips in the last 2s).
//   - Rockets: the real projectile model, oriented along its velocity.
//   - Explosions: expanding shockwave spheres.
//
// DOM (rendered OUTSIDE the Canvas by the parent):
//   - TowerSwordFightHotbar: Roblox-style slots with LIVE 3D previews of
//     the actual tool models + per-tool cooldown sweeps.
//   - TowerSwordFightCrosshair: shown while the bazooka is held (spec).
//   - TowerSwordFightTeamBadge: team chip + shield + rope-slide bar.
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
  TSF_TEAMS,
  TSF_ROCKET_PART,
  type TSFSnapshot,
  type TSFNpc,
  type TSFToolId,
  type TSFTeam,
  type TSFRope,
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
const SHOULDER_X = TORSO_WIDTH / 2 + ARM_WIDTH / 2 + ARM_GAP;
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

/** The tool's orientation for a given arm theta: the blade stays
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
 * Renders one of the owner's tool models (from items/*.wbworld) at the
 * given group's origin. Conventions match the studio: sizes are FULL
 * extents, rotation is Euler XYZ degrees, colors are hex.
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
  return (
    <group>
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

/** The studio's wedge (full height at z+, zero at z-), sharp-edged -
 *  the same construction as Viewport3D's createWedgeGeometry. */
function wedgeGeometry(hw: number, hh: number, hd: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const p0 = [-hw, -hh, hd], p1 = [hw, -hh, hd], p2 = [hw, hh, hd], p3 = [-hw, hh, hd];
  const p4 = [-hw, -hh, -hd], p5 = [hw, -hh, -hd];
  const v: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => { v.push(...a, ...b, ...c); };
  // front (z+)
  tri(p0, p1, p2); tri(p0, p2, p3);
  // slope (from the bottom-back edge up to the top-front edge)
  tri(p4, p5, p2); tri(p4, p2, p3);
  // left side
  tri(p4, p0, p3);
  // right side
  tri(p5, p2, p1);
  // bottom
  tri(p4, p5, p1); tri(p4, p1, p0);
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
}

// ─── Hook: tick an externally-owned manager ───

/**
 * Ticks the manager every frame and re-renders consumers whenever the
 * snapshot `rev` changes. The manager is created + owned by the parent
 * (StudioPlayViewport) so it can be shared between the in-Canvas scene
 * and the out-of-Canvas HUD + input handlers.
 *
 * Start is LAZY: each frame (until it succeeds) the hook probes the
 * studio store for the arena's four team Spawn parts and feeds their
 * FEET-space positions (part top + 1.5, matching findSpawnPosition) to
 * manager.tryStart. Mount order can no longer produce origin-dump NPCs.
 */
export function useTowerSwordFight(active: boolean, manager: TowerSwordFightManager): TSFSnapshot | null {
  const [snap, setSnap] = useState<TSFSnapshot | null>(null);
  const lastRevRef = useRef(-1);

  useEffect(() => {
    if (!active) {
      manager.stop();
      setSnap(null);
      lastRevRef.current = -1;
      return;
    }
    manager.setPlaySound((name, vol) => { void playSound(name, vol); });
    // Rocket flight collision: a coarse point-vs-AABB test over the
    // store's collidable parts (character parts excluded - those are the
    // avatars). Rotation is ignored (v1 approximation; the arena is
    // essentially axis-aligned).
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
    return () => {
      manager.stop();
      manager.setWorldHitTest(null);
    };
  }, [active, manager]);

  useFrame((_, delta) => {
    if (!active) return;

    // Lazy start: probe the store for the four team Spawn parts every
    // frame until tryStart succeeds (they appear once GamePlayer's
    // world-load effect has restored the arena into the store).
    if (!manager.active) {
      const store = useStudioStore.getState();
      const found: Partial<Record<TSFTeam, { x: number; y: number; z: number }>> = {};
      let all = true;
      for (const t of TSF_TEAMS) {
        let spawnX = 0, spawnY = 0, spawnZ = 0;
        let have = false;
        store.objects.forEach((obj) => {
          if (have || !isPart(obj) || obj.name !== t.spawnName) return;
          spawnX = obj.position.x;
          spawnY = obj.position.y + obj.size.y / 2 + 1.5;
          spawnZ = obj.position.z;
          have = true;
        });
        if (have) found[t.id] = { x: spawnX, y: spawnY, z: spawnZ };
        else all = false;
      }
      if (all) {
        // Rope slide links: the arena's Rope joints, each end platform's
        // top-center (position + half height).
        const ropeLinks: TSFRope[] = [];
        store.joints.forEach((j) => {
          if (j.type !== 'Rope' || j.enabled === false) return;
          const a = store.objects.get(j.partAId);
          const b = store.objects.get(j.partBId);
          if (!a || !b) return;
          if (!isPart(a) || !isPart(b)) return;
          ropeLinks.push({
            id: j.id,
            aTop: new THREE.Vector3(a.position.x, a.position.y + a.size.y / 2, a.position.z),
            bTop: new THREE.Vector3(b.position.x, b.position.y + b.size.y / 2, b.position.z),
          });
        });
        manager.tryStart(
          () => found as Record<TSFTeam, { x: number; y: number; z: number }>,
          () => ropeLinks,
        );
      }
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
 * living NPC (avatar + held sword + health bar), and the tool entities.
 * Null when the mode is off or not started yet.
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

// ─── A single NPC: avatar + held sword + health bar ───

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
  const teamColor = TSF_TEAMS.find((t) => t.id === appearance.team)?.color ?? '#888';

  const walkPhaseRef = useRef(0);
  const isJumpingRef = useRef(false);
  const groupRef = useRef<THREE.Group>(null);
  const heldGroupRef = useRef<THREE.Group>(null);
  // Per-NPC arm override: 90° up while holding the sword; chops on swing.
  // A stable mutable BOX (not a DOM ref) so `.current` stays assignable.
  const [armBox] = useState<{ current: number | null }>({ current: null });
  const hpFillRef = useRef<HTMLDivElement | null>(null);

  useFrame(() => {
    const npc = manager.getNpc(npcId);
    const g = groupRef.current;
    const hg = heldGroupRef.current;
    if (!g) return;
    if (!npc || !npc.alive) { g.visible = false; return; }
    g.visible = true;
    // FEET-origin, yaw faces the movement direction (+Z at 0 - same
    // convention as the platform's player).
    g.position.set(npc.position.x, npc.position.y, npc.position.z);
    g.rotation.y = npc.yaw;
    // Invincibility blink.
    if (npc.invincibleFor > 0 && Math.floor(npc.invincibleFor * 8) % 2 === 0) {
      g.visible = false;
    }
    walkPhaseRef.current = npc.walkPhase;
    isJumpingRef.current = false;

    // Held sword: shown while chasing/attacking (not while fleeing).
    const holding = npc.heldTool === 'sword';
    if (hg) hg.visible = holding;
    // Arm override + fist position: ARM_HOLD (forward, 90° up) while
    // holding; during a swing, chop CHOP_FROM -> CHOP_TO through contact.
    // The held sword follows the fist (see tsfFistLocal).
    let theta = ARM_HOLD;
    if (holding && npc.swingTimer > 0) {
      const t = 1 - npc.swingTimer / TSF_SWING_TIME; // 0..1
      theta = CHOP_FROM + (CHOP_TO - CHOP_FROM) * t;
    }
    armBox.current = holding ? theta : null;
    if (hg) hg.position.set(...tsfFistLocal(holding ? theta : ARM_HOLD));
    // The sword stays perpendicular to the forearm.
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
      {/* Team ring on the ground so teams read at a glance. */}
      <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.55, 0.7, 20]} />
        <meshBasicMaterial color={teamColor} transparent opacity={0.7} side={THREE.DoubleSide} />
      </mesh>
      {/* The NPC's sword at the raised fist (position + orientation are
          driven per frame from the arm angle - see useFrame). */}
      <group ref={heldGroupRef}>
        <TSFToolModel tool="sword" />
      </group>
      {/* Health bar above the head. The fill width is updated
          imperatively each frame (see useFrame). */}
      <Html position={[0, 2.6, 0]} center distanceFactor={12} zIndexRange={[20, 0]} pointerEvents="none" style={{ pointerEvents: 'none' }}>
        <div style={{ width: 70, textAlign: 'center' }}>
          <div style={{ height: 7, width: '100%', background: 'rgba(0,0,0,0.7)', border: '1.5px solid #000', borderRadius: 4, overflow: 'hidden' }}>
            <div ref={hpFillRef} style={{ width: '100%', height: '100%', background: '#5fd66a', transition: 'width 0.15s linear' }} />
          </div>
          <div style={{ width: 6, height: 6, borderRadius: '50%', background: teamColor, margin: '2px auto 0', border: '1px solid #000' }} />
        </div>
      </Html>
    </group>
  );
}

// ─── The player's held tool ───

/**
 * The player's held tool: the owner's REAL model, glued to the raised
 * right fist, Roblox-style. The right arm override (TSF_ARM_OVERRIDE,
 * applied to the player's rig by CharacterPartsRenderer) holds the arm
 * forward-up; the sword CHOPS on use. The fist (and the tool with it)
 * follows the arm angle, and the whole group follows the bridge's live
 * position + camera PITCH, so the tool always points where you're
 * looking.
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

    // Arm override (applied to the player's rig by CharacterPartsRenderer):
    // the Roblox tool hold; during a sword swing, chop CHOP_FROM ->
    // CHOP_TO through the contact frame.
    let theta = ARM_HOLD;
    if (tool === 'sword' && manager.getPlayerState().swingTimer > 0) {
      const t = 1 - manager.getPlayerState().swingTimer / TSF_SWING_TIME;
      theta = CHOP_FROM + (CHOP_TO - CHOP_FROM) * t;
    }
    TSF_ARM_OVERRIDE.current = theta;

    // The fist follows the arm angle; the tool is perpendicular to the
    // forearm. The camera pitch layers on top so the tool aims where
    // you're looking (bazooka + the crosshair).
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

// ─── Bombs / rockets / explosions ───

/**
 * Renders the tool entities live from the manager, imperatively:
 *   - bombs: the REAL bomb model, tinted by the manager's tick state
 *     (black -> red), sitting on the ground where planted;
 *   - rockets: the REAL projectile model, oriented along its velocity;
 *   - explosions: expanding, fading shockwave spheres.
 */
function ToolEntities({ manager }: { manager: TowerSwordFightManager }) {
  const rootRef = useRef<THREE.Group>(null);
  const nodesRef = useRef<Map<string, { holder: THREE.Group; mats: THREE.MeshStandardMaterial[]; bombBody?: THREE.Group }>>(new Map());

  useFrame(() => {
    const root = rootRef.current;
    if (!root) return;

    const want = new Set<string>();
    for (const b of manager.getBombs()) {
      want.add(b.id);
      let node = nodesRef.current.get(b.id);
      if (!node) {
        const holder = new THREE.Group();
        const mats: THREE.MeshStandardMaterial[] = [];
        // Build the real bomb model imperatively (clone per part).
        TSF_ITEM_MODELS.bomb.parts.forEach((part) => {
          const geo = partGeometry(part);
          const mat = new THREE.MeshStandardMaterial({ color: part.color, roughness: 0.55, metalness: 0.15 });
          mats.push(mat);
          const mesh = new THREE.Mesh(geo, mat);
          mesh.position.set(part.pos[0], part.pos[1], part.pos[2]);
          mesh.rotation.set(part.rot[0] * Math.PI / 180, part.rot[1] * Math.PI / 180, part.rot[2] * Math.PI / 180);
          mesh.castShadow = true;
          holder.add(mesh);
        });
        root.add(holder);
        node = { holder, mats };
        nodesRef.current.set(b.id, node);
      }
      node.holder.position.copy(b.position);
      // The bomb body sphere has radius 0.5 (size 1): lift by 0.5 so it
      // rests on the ground (the model origin is the body's center).
      node.holder.position.y += 0.5;
      // Tint by the tick state: red or black.
      for (const m of node.mats) m.color.set(b.red ? '#ff3b30' : '#2b2b2b');
    }
    for (const r of manager.getRockets()) {
      want.add(r.id);
      let node = nodesRef.current.get(r.id);
      if (!node) {
        const holder = new THREE.Group();
        const mats: THREE.MeshStandardMaterial[] = [];
        const geo = partGeometry({ type: TSF_ROCKET_PART.type, size: TSF_ROCKET_PART.size, rot: TSF_ROCKET_PART.rot, color: TSF_ROCKET_PART.color, name: 'rocket', pos: [0, 0, 0] } as TSFItemPart);
        const mat = new THREE.MeshStandardMaterial({ color: TSF_ROCKET_PART.color, roughness: 0.5, metalness: 0.2 });
        mats.push(mat);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = true;
        holder.add(mesh);
        root.add(holder);
        node = { holder, mats };
        nodesRef.current.set(r.id, node);
      }
      node.holder.position.copy(r.position);
      // Orient along the velocity: the model's long axis is +Z after its
      // 90° X rotation (a 0.5-long block lying forward).
      node.holder.lookAt(r.position.clone().add(r.velocity));
    }
    for (const e of manager.getExplosions()) {
      want.add(e.id);
      let node = nodesRef.current.get(e.id);
      if (!node) {
        const holder = new THREE.Group();
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(1, 18, 18),
          new THREE.MeshStandardMaterial({ color: '#ffb347', transparent: true, opacity: 0.75 }),
        );
        holder.add(mesh);
        root.add(holder);
        node = { holder, mats: [mesh.material as THREE.MeshStandardMaterial] };
        nodesRef.current.set(e.id, node);
      }
      const t = Math.min(1, e.age / 0.5);
      const scale = e.radius * (0.35 + 0.65 * t);
      (node.holder.children[0] as THREE.Mesh).scale.setScalar(scale);
      node.mats[0].opacity = 0.75 * (1 - t);
      node.holder.position.copy(e.position);
    }

    // Dispose nodes for entities that are gone.
    for (const [id, node] of nodesRef.current) {
      if (want.has(id)) continue;
      root.remove(node.holder);
      node.holder.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
      });
      node.mats.forEach((m) => m.dispose());
      nodesRef.current.delete(id);
    }
  });

  return <group ref={rootRef} />;
}

// ─── Hotbar HUD (DOM, rendered OUTSIDE the Canvas) ───

/**
 * Roblox-style hotbar: each slot shows a LIVE 3D preview of the owner's
 * actual tool model (rotating slowly), the hotkey number, the tool name,
 * and a bottom-anchored cooldown sweep while the tool recharges.
 * Clicking a slot selects it; number keys are handled by the parent.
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
            className={`wb-btn w-16 h-20 flex flex-col items-center justify-center relative overflow-hidden ${isSel ? 'wb-btn-yellow' : ''}`}
            title={`${tool.label} (${tool.hotkey})`}
            style={{ opacity: isSel ? 1 : 0.85 }}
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
 * per tool to a small offscreen canvas and shown as an image (cheaper
 * and crisper than four live R3F canvases inside buttons).
 */
const _previewCache = new Map<TSFToolId, string>();
function MiniPreview({ tool, cam, look }: { tool: TSFToolId; cam: [number, number, number]; look: [number, number, number] }) {
  const [src, setSrc] = useState<string | null>(() => _previewCache.get(tool) ?? null);

  useEffect(() => {
    const cached = _previewCache.get(tool);
    if (cached) { setSrc(cached); return; }
    let cancelled = false;
    // Build a tiny scene: the model at the look target, camera at the
    // 3/4 studio angle computed from the model's bbox.
    const scene = new THREE.Scene();
    scene.background = null;
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(cam[0] * 2, cam[1] * 2 + 1, cam[2] * 2);
    scene.add(key);
    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const holder = new THREE.Group();
    holder.position.set(look[0], look[1], look[2]);
    TSF_ITEM_MODELS[tool].parts.forEach((part) => {
      const mesh = new THREE.Mesh(
        partGeometry(part),
        new THREE.MeshStandardMaterial({ color: part.color, roughness: 0.55, metalness: 0.15 }),
      );
      mesh.position.set(part.pos[0], part.pos[1], part.pos[2]);
      mesh.rotation.set(part.rot[0] * Math.PI / 180, part.rot[1] * Math.PI / 180, part.rot[2] * Math.PI / 180);
      holder.add(mesh);
    });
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
      if (m.material) {
        const mm = m.material as THREE.Material | THREE.Material[];
        (Array.isArray(mm) ? mm : [mm]).forEach((x) => x.dispose());
      }
    });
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

// ─── Bazooka crosshair (DOM) ───

/**
 * Spec: "when held, show a crosshair in the middle of the player's
 * screen. That's the direction of the projectile."
 */
export function TowerSwordFightCrosshair({ active, snap }: { active: boolean; snap: TSFSnapshot | null }) {
  if (!active || !snap) return null;
  if (snap.player.selectedTool !== 'bazooka') return null;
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

// ─── Team badge HUD (shows the player's current team + shield + slide) ───

export function TowerSwordFightTeamBadge({ active, snap }: { active: boolean; snap: TSFSnapshot | null }) {
  if (!active || !snap) return null;
  const team = TSF_TEAMS.find((t) => t.id === snap.player.team);
  if (!team) return null;
  const sliding = snap.player.ropeSlideProgress > 0;
  return (
    <div className="flex items-center gap-2 flex-wrap justify-center">
      <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg" style={{ background: 'rgba(30,25,82,0.93)', border: '2.5px solid #0a0724' }}>
        <span className="w-3 h-3 rounded-full" style={{ background: team.color, border: '1.5px solid #000' }} />
        <span className="text-xs font-bold text-white">{team.label} Team</span>
      </div>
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
      {/* Rope slide charge: hold E / click near a rope end for 5s. */}
      {sliding && (
        <span
          className="px-2.5 py-1 rounded-lg flex items-center gap-2"
          style={{ background: 'rgba(30,25,82,0.93)', border: '2.5px solid #0a0724' }}
          aria-label="Rope slide charge"
        >
          <span className="text-[10px] font-bold text-[#ffd75e] whitespace-nowrap">Rope slide</span>
          <span style={{ display: 'inline-block', width: 64, height: 8, background: '#241e63', border: '2px solid #0a0724', borderRadius: 99, overflow: 'hidden' }}>
            <span
              style={{
                display: 'block', height: '100%',
                width: `${Math.round(snap.player.ropeSlideProgress * 100)}%`,
                background: 'linear-gradient(180deg, #ffd75e, #ffb347)',
                transition: 'width 0.1s linear',
              }}
            />
          </span>
        </span>
      )}
    </div>
  );
}

// Re-export the types so the parent can import everything from one place.
export type { TSFTeam, TSFToolId };
