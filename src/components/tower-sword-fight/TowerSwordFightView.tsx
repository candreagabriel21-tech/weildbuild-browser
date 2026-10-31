'use client';

// ════════════════════════════════════════════════════════════════════
// WeildBuild - Tower Sword Fight: React rendering layer (v7.1)
// ════════════════════════════════════════════════════════════════════
// Sits inside StudioPlayViewport's R3F <Canvas>. Ticks the manager every
// frame, pushes the player's live transform in, and renders:
//   - NPC avatars (a <WeildBuildCharacter> per living NPC, randomized)
//   - Health bars above NPC heads (via drei <Html>)
//   - The player's held tool (sword / bomb in hand / bazooka / staff)
//   - Bombs (fuse-blushing sphere), rockets (smoke trail), explosions
//     (expanding shockwave sphere)
//
// The hotbar HUD is a SEPARATE DOM component (<TowerSwordFightHotbar>)
// the parent renders OUTSIDE the Canvas, so it can use normal DOM
// events + the platform's retro button styles.
//
// Everything here is gated behind gameMode === 'tower-sword-fight'.
// When the flag is off, every component returns null.
// ════════════════════════════════════════════════════════════════════

import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import {
  TowerSwordFightManager,
  TSF_TOOLS,
  TSF_TEAMS,
  TSF_NPC_HITBOX,
  type TSFSnapshot,
  type TSFNpc,
  type TSFRope,
  type TSFToolId,
  type TSFTeam,
} from '@/lib/tower-sword-fight';
import { WeildBuildCharacter, type AvatarData } from '@/components/shared/WeildBuildCharacter';
import { useStudioStore, isPart } from '@/lib/studio-store';
import { playSound } from '@/lib/sounds';

// Body-mesh scale constants mirroring WeildBuildCharacter so held tools
// sit in the fist at the character's scale.
const CHAR_SCALE = 2.0 / 2.55;
const LEG_H = 0.875 * CHAR_SCALE;
const TORSO_H = 1.0 * CHAR_SCALE;
const TORSO_W = 0.875 * CHAR_SCALE;
const ARM_W = 0.4375 * CHAR_SCALE;
const ARM_GAP = 0.02 * CHAR_SCALE;
const SHOULDER_X = TORSO_W / 2 + ARM_W / 2 + ARM_GAP;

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
    // Wire the sound callback so the manager can play tool sounds.
    manager.setPlaySound((name, vol) => { void playSound(name, vol); });
    // Rocket flight collision: a coarse point-vs-AABB test over the
    // store's collidable parts (character parts excluded - those are the
    // avatars). Rotation is ignored (v1 approximation; the arena is
    // essentially axis-aligned) and the scan runs once per rocket step,
    // which is a few times per frame at most.
    manager.setWorldHitTest((p) => {
      let hit = false;
      // objects is a Map<string, StudioObject> - forEach yields values.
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
        // objects is a Map<string, StudioObject> - forEach yields values.
        store.objects.forEach((obj) => {
          if (have || !isPart(obj) || obj.name !== t.spawnName) return;
          // FEET-space, matching findSpawnPosition's convention.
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
        // top-center (position + half height). Anchored platforms only -
        // the slide is a teleport, not a physics ride.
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

    // Push the player's live transform (feet + yaw) for AI + combat.
    const ps = useStudioStore.getState().playState;
    const cp = ps.characterPosition;
    if (cp) {
      manager.updatePlayerTransform(new THREE.Vector3(cp.x, cp.y, cp.z), ps.characterRotation ?? 0);
    }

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
 * Renders inside the Canvas: every living NPC (avatar + health bar) and
 * the player's held tool. Null when the mode is off or not started yet.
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
      {/* Stash the latest snapshot on the manager so the out-of-Canvas
          HUD (which can't use useFrame) can read it on a React tick. */}
      <SnapshotSync manager={manager} snap={snap} />
    </>
  );
}

// Keeps the manager's last snapshot accessible to the HUD. The HUD polls
// it at ~10 Hz (see StudioPlayViewport) and re-renders on rev change.
function SnapshotSync({ manager, snap }: { manager: TowerSwordFightManager; snap: TSFSnapshot }) {
  (manager as any)._lastSnap = snap;
  return null;
}

// ─── A single NPC avatar + health bar ───

/**
 * Reads the LIVE NPC state from the manager every frame (position, yaw,
 * hp, alive, invincibility, walk phase) so the avatar moves smoothly
 * even though React only re-renders on the manager's `rev` change. The
 * `appearance` prop (skin/shirt/pants/face + team) is fixed for an NPC's
 * lifetime, so it comes from the snapshot.
 */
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
  const hpFillRef = useRef<HTMLDivElement | null>(null);

  useFrame(() => {
    const npc = manager.getNpc(npcId);
    const g = groupRef.current;
    if (!g) return;
    if (!npc || !npc.alive) { g.visible = false; return; }
    g.visible = true;
    g.position.set(npc.position.x, npc.position.y, npc.position.z);
    g.rotation.y = npc.yaw;
    // Invincibility blink.
    if (npc.invincibleFor > 0 && Math.floor(npc.invincibleFor * 8) % 2 === 0) {
      g.visible = false;
    }
    walkPhaseRef.current = npc.walkPhase;
    isJumpingRef.current = false;
    // Health bar fill (imperative so it tracks damage in real time).
    const pct = Math.max(0, Math.min(1, npc.hp / npc.maxHp));
    if (hpFillRef.current) {
      hpFillRef.current.style.width = `${pct * 100}%`;
      hpFillRef.current.style.background = pct > 0.5 ? '#5fd66a' : pct > 0.25 ? '#ffd75e' : '#ff5c5c';
    }
  });

  return (
    <group ref={groupRef}>
      <WeildBuildCharacter avatar={avatar} walkPhaseRef={walkPhaseRef} isJumpingRef={isJumpingRef} />
      {/* Team ring on the ground so teams read at a glance. */}
      <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.55, 0.7, 20]} />
        <meshBasicMaterial color={teamColor} transparent opacity={0.7} side={THREE.DoubleSide} />
      </mesh>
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
 * A simple mesh in the player's right hand for the selected tool.
 * Follows the player's feet position + yaw each frame from the studio
 * store. The sword/bazooka pivot at the shoulder to chop/recoil.
 */
function PlayerHeldTool({ tool, manager }: { tool: TSFToolId; manager: TowerSwordFightManager }) {
  const groupRef = useRef<THREE.Group>(null);
  const pivotRef = useRef<THREE.Group>(null);

  useFrame(() => {
    const g = groupRef.current;
    if (!g) return;
    const ps = useStudioStore.getState().playState;
    const cp = ps.characterPosition;
    if (!cp) return;
    g.position.set(cp.x, cp.y, cp.z);
    g.rotation.y = ps.characterRotation ?? 0;
    // Live swing/recoil tilt from the manager (the snapshot would lag).
    const player = manager.getPlayerState();
    const swing = player.swingTimer > 0 ? Math.sin((1 - player.swingTimer / 0.25) * Math.PI) * -1.2 : 0;
    if (pivotRef.current) pivotRef.current.rotation.x = swing;
  });

  return (
    <group ref={groupRef}>
      {/* Hand pivot at the shoulder; the sword/bazooka chop from here. */}
      <group ref={pivotRef} position={[SHOULDER_X, LEG_H + TORSO_H, 0]}>
        {/* Everything hangs from the fist at the arm's lower end. */}
        <group position={[0, -(LEG_H + TORSO_H) + ARM_W * 1.6, 0.12]}>
          {tool === 'sword' && (
            <>
              <mesh position={[0, 0, 0]} castShadow>
                <boxGeometry args={[0.06, 0.06, 0.22]} />
                <meshStandardMaterial color="#5a3a1a" roughness={0.8} />
              </mesh>
              <mesh position={[0, 0, 0.13]} castShadow>
                <boxGeometry args={[0.18, 0.04, 0.04]} />
                <meshStandardMaterial color="#b8860b" metalness={0.6} roughness={0.4} />
              </mesh>
              <mesh position={[0, 0, 0.55]} castShadow>
                <boxGeometry args={[0.07, 0.02, 0.85]} />
                <meshStandardMaterial color="#d8d8e0" metalness={0.85} roughness={0.25} />
              </mesh>
              <mesh position={[0, 0, 1.05]} rotation={[Math.PI / 2, 0, 0]} castShadow>
                <coneGeometry args={[0.045, 0.18, 4]} />
                <meshStandardMaterial color="#d8d8e0" metalness={0.85} roughness={0.25} />
              </mesh>
            </>
          )}
          {tool === 'bomb' && (
            <mesh position={[0, -0.15, 0]} castShadow>
              <sphereGeometry args={[0.22, 16, 16]} />
              <meshStandardMaterial color="#2b2b2b" roughness={0.6} />
            </mesh>
          )}
          {tool === 'bazooka' && (
            <>
              <mesh position={[0, 0, 0.45]} rotation={[Math.PI / 2, 0, 0]} castShadow>
                <cylinderGeometry args={[0.13, 0.13, 1.1, 12]} />
                <meshStandardMaterial color="#3a5a3a" metalness={0.5} roughness={0.5} />
              </mesh>
              <mesh position={[0, 0, 1.02]} rotation={[Math.PI / 2, 0, 0]} castShadow>
                <cylinderGeometry args={[0.16, 0.13, 0.14, 12]} />
                <meshStandardMaterial color="#b8860b" metalness={0.7} roughness={0.4} />
              </mesh>
            </>
          )}
          {tool === 'staff' && (
            <>
              <mesh position={[0, -0.5, 0]} castShadow>
                <cylinderGeometry args={[0.035, 0.035, 1.3, 8]} />
                <meshStandardMaterial color="#7a5a2f" roughness={0.8} />
              </mesh>
              <mesh position={[0, 0.18, 0]} castShadow>
                <icosahedronGeometry args={[0.11, 1]} />
                <meshStandardMaterial color="#7ef2c4" emissive="#7ef2c4" emissiveIntensity={0.9} />
              </mesh>
            </>
          )}
        </group>
      </group>
    </group>
  );
}

// ─── Bombs / rockets / explosions ───

/**
 * Renders the tool entities live from the manager. Pulled imperatively
 * each frame (a fixed per-entity component would work too, but the
 * counts are tiny - 20 bombs max on screen is unrealistic - and this
 * avoids a key/rev dance for one-shot entities).
 */
function ToolEntities({ manager }: { manager: TowerSwordFightManager }) {
  const rootRef = useRef<THREE.Group>(null);
  // Live meshes by entity id (created/disposed as entities appear/age).
  const nodesRef = useRef<Map<string, { mesh: THREE.Mesh | THREE.Group; kind: string }>>(new Map());

  useFrame(() => {
    const root = rootRef.current;
    if (!root) return;

    const want = new Set<string>();
    // Bombs: blush red as the fuse runs out.
    for (const b of manager.getBombs()) {
      want.add(b.id);
      let node = nodesRef.current.get(b.id);
      if (!node) {
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.3, 14, 14),
          new THREE.MeshStandardMaterial({ color: '#2b2b2b', roughness: 0.6 }),
        );
        mesh.castShadow = true;
        root.add(mesh);
        node = { mesh, kind: 'bomb' };
        nodesRef.current.set(b.id, node);
      }
      node.mesh.position.copy(b.position);
      node.mesh.position.y += 0.3;
      // Last 1.5s: pulse red.
      const mat = (node.mesh as THREE.Mesh).material as THREE.MeshStandardMaterial;
      const urgency = b.timer < 1.5 ? Math.floor(b.timer * 10) % 2 === 0 : false;
      mat.color.set(urgency ? '#ff3b30' : '#2b2b2b');
    }
    // Rockets: a small dark cylinder + a fading smoke trail.
    for (const r of manager.getRockets()) {
      want.add(r.id);
      let node = nodesRef.current.get(r.id);
      if (!node) {
        const group = new THREE.Group();
        const body = new THREE.Mesh(
          new THREE.CylinderGeometry(0.09, 0.09, 0.5, 8),
          new THREE.MeshStandardMaterial({ color: '#444', metalness: 0.6, roughness: 0.4 }),
        );
        body.rotation.x = Math.PI / 2;
        const tip = new THREE.Mesh(
          new THREE.ConeGeometry(0.09, 0.18, 8),
          new THREE.MeshStandardMaterial({ color: '#b8860b', metalness: 0.7 }),
        );
        tip.rotation.x = Math.PI / 2;
        tip.position.z = 0.34;
        group.add(body, tip);
        root.add(group);
        node = { mesh: group as unknown as THREE.Group, kind: 'rocket' };
        nodesRef.current.set(r.id, node);
      }
      node.mesh.position.copy(r.position);
      node.mesh.lookAt(r.position.clone().add(r.velocity));
    }
    // Explosions: an expanding, fading shockwave sphere.
    for (const e of manager.getExplosions()) {
      want.add(e.id);
      let node = nodesRef.current.get(e.id);
      if (!node) {
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(1, 18, 18),
          new THREE.MeshStandardMaterial({ color: '#ffb347', transparent: true, opacity: 0.75 }),
        );
        root.add(mesh);
        node = { mesh, kind: 'boom' };
        nodesRef.current.set(e.id, node);
      }
      const t = Math.min(1, e.age / 0.5);
      const scale = e.radius * (0.35 + 0.65 * t);
      node.mesh.scale.setScalar(scale);
      ((node.mesh as THREE.Mesh).material as THREE.MeshStandardMaterial).opacity = 0.75 * (1 - t);
      node.mesh.position.copy(e.position);
    }

    // Dispose nodes for entities that are gone.
    for (const [id, node] of nodesRef.current) {
      if (want.has(id)) continue;
      root.remove(node.mesh);
      (node.mesh as any).traverse?.((o: any) => {
        if (o.geometry) o.geometry.dispose?.();
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m: any) => m.dispose?.());
      });
      nodesRef.current.delete(id);
    }
  });

  return <group ref={rootRef} />;
}

// ─── Hotbar HUD (DOM, rendered OUTSIDE the Canvas) ───

/**
 * The tool hotbar. Number keys 1-4 select; clicking a slot selects.
 * The use action (world click / E) is wired by the parent. The use
 * button shows each tool's remaining cooldown as a bottom gradient.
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
  // NOTE: number-key selection lives in StudioPlayViewport's key handler
  // (it shares the listener with the action/E key). This component only
  // renders; selection arrives via onSelectTool.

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
            className={`wb-btn w-14 h-16 flex flex-col items-center justify-center relative overflow-hidden ${isSel ? 'wb-btn-yellow' : ''}`}
            title={`${tool.label} (${tool.hotkey}) - ${tool.label === 'Sword' ? '20 dmg, close range' : tool.label === 'Bomb' ? 'planted, 5s fuse, big blast' : tool.label === 'Bazooka' ? 'rocket, blast on impact' : 'regen while held, drain on use'}`}
            style={{ opacity: isSel ? 1 : 0.85 }}
          >
            <span className="absolute top-0.5 left-1 text-[9px] text-[var(--wb-text-muted)] font-bold">{tool.hotkey}</span>
            {/* Per-tool glyphs (pure CSS shapes, no icon lib dependency). */}
            {tool.icon === 'sword' && (
              <span style={{ display: 'inline-block', width: 4, height: 24, background: isSel ? '#3a2a0a' : '#d8d8e0', borderRadius: 2, marginTop: 6, boxShadow: `0 0 0 1.5px ${isSel ? '#8a6d1f' : '#5a5a68'}` }} />
            )}
            {tool.icon === 'bomb' && (
              <span style={{ display: 'inline-block', width: 18, height: 18, borderRadius: '50%', background: '#2b2b2b', border: '2px solid #000', marginTop: 8, position: 'relative' }}>
                <span style={{ position: 'absolute', top: -7, right: -3, width: 7, height: 5, border: '2px solid #b8860b', borderRadius: '0 6px 0 0', borderBottom: 'none' }} />
              </span>
            )}
            {tool.icon === 'bazooka' && (
              <span style={{ display: 'inline-block', width: 30, height: 9, background: '#3a5a3a', border: '2px solid #1a2a1a', borderRadius: 4, marginTop: 10, position: 'relative' }}>
                <span style={{ position: 'absolute', right: -6, top: 1, width: 7, height: 5, background: '#b8860b', borderRadius: 2 }} />
              </span>
            )}
            {tool.icon === 'staff' && (
              <span style={{ display: 'inline-block', width: 3.5, height: 26, background: '#7a5a2f', borderRadius: 2, marginTop: 4, position: 'relative' }}>
                <span style={{ position: 'absolute', top: -6, left: -3.5, width: 11, height: 11, borderRadius: '50%', background: '#7ef2c4', boxShadow: '0 0 6px #7ef2c4' }} />
              </span>
            )}
            <span className="text-[9px] mt-1 font-bold">{tool.label}</span>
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

// ─── Team badge HUD (shows the player's current team + shield) ───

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
