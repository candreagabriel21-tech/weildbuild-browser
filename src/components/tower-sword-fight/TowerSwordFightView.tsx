'use client';

// ════════════════════════════════════════════════════════════════════
// WeildBuild - Tower Sword Fight: React rendering layer (v7.1)
// ════════════════════════════════════════════════════════════════════
// Sits inside StudioPlayViewport's R3F <Canvas>. Mounts the
// TowerSwordFightManager, ticks it every frame, pushes the player's
// live transform in, and renders:
//   - NPC avatars (a <WeildBuildCharacter> per living NPC, randomized)
//   - Health bars above NPC heads (via drei <Html>)
//   - The sword in the player's right hand when the sword is selected
//
// The hotbar UI is a SEPARATE DOM component (<TowerSwordFightHotbar>)
// that the parent renders OUTSIDE the Canvas (HUD layer), so it can use
// normal DOM events + the platform's retro button styles.
//
// Everything here is gated behind gameMode === 'tower-sword-fight'.
// When the flag is off, the hook + components are inert.
// ════════════════════════════════════════════════════════════════════

import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import {
  TowerSwordFightManager,
  TSF_TOOLS,
  TSF_TEAMS,
  type TSFSnapshot,
  type TSFNpc,
  type TSFToolId,
  type TSFTeam,
} from '@/lib/tower-sword-fight';
import { WeildBuildCharacter, type AvatarData } from '@/components/shared/WeildBuildCharacter';
import { useStudioStore, isPart } from '@/lib/studio-store';
import { playSound } from '@/lib/sounds';

// ─── Hook: tick an externally-owned manager ───

/**
 * Ticks the manager every frame and re-renders consumers whenever the
 * snapshot `rev` changes. The manager is created + owned by the parent
 * (StudioPlayViewport) so it can be shared between the in-Canvas scene
 * (this hook) and the out-of-Canvas HUD + input handlers.
 *
 * Starts/stops the manager when `active` flips. Returns the latest
 * snapshot (or null when inactive).
 */
export function useTowerSwordFight(active: boolean, manager: TowerSwordFightManager): TSFSnapshot | null {
  // Snapshot state for React. Bumped on rev change.
  const [snap, setSnap] = useState<TSFSnapshot | null>(null);
  const lastRevRef = useRef(-1);

  // Start / stop when the active flag flips.
  useEffect(() => {
    if (!active) {
      manager.stop();
      setSnap(null);
      lastRevRef.current = -1;
      return;
    }
    // Wire the sound callback so the manager can play tool sounds.
    manager.setPlaySound((name, vol) => { void playSound(name, vol); });
    // Resolve each team's spawn part from the studio store and start.
    const store = useStudioStore.getState();
    manager.start((spawnName) => {
      let found: { x: number; y: number; z: number } | null = null;
      store.objects.forEach((obj) => {
        if (found) return;
        if (isPart(obj) && obj.name === spawnName) {
          found = { x: obj.position.x, y: obj.position.y, z: obj.position.z };
        }
      });
      return found;
    });
    return () => {
      manager.stop();
    };
  }, [active, manager]);

  // Tick the manager inside the R3F frame loop + push the player's
  // transform. Reads the player position from the studio store's
  // playState (kept fresh by GamePlayerCharacter's per-frame write).
  useFrame((_, delta) => {
    if (!active) return;
    const ps = useStudioStore.getState().playState;
    if (ps.characterPosition) {
      manager.updatePlayerTransform(
        new THREE.Vector3(ps.characterPosition.x, ps.characterPosition.y, ps.characterPosition.z),
        ps.characterRotation ?? 0,
      );
    }
    manager.tick(Math.min(delta, 1 / 20));
    // Push a new snapshot to React only when the manager's rev moved.
    const s = manager.getSnapshot();
    if (s.rev !== lastRevRef.current) {
      lastRevRef.current = s.rev;
      setSnap(s);
    }
  });

  return active ? snap : null;
}

// ─── 3D scene: NPCs + the player's held sword ───

/**
 * Renders inside the Canvas. Mounts the hook, draws every living NPC
 * (avatar + health bar) and the sword in the player's right hand when
 * the sword tool is selected. Returns null when the game mode is off.
 */
export function TowerSwordFightScene({ active, manager }: { active: boolean; manager: TowerSwordFightManager }) {
  const snap = useTowerSwordFight(active, manager);
  if (!active || !snap) return null;
  return (
    <>
      {snap.npcs.map((npc) => (
        <NpcAvatar key={npc.id} npcId={npc.id} appearance={npc} manager={manager} />
      ))}
      {snap.player.alive && snap.player.selectedTool === 'sword' && (
        <PlayerSword manager={manager} />
      )}
      {/* Stash the latest snapshot on the manager so the out-of-Canvas HUD
          (which can't use useFrame) can read it on a React tick. */}
      <SnapshotSync manager={manager} snap={snap} />
    </>
  );
}

// Keeps the manager's last snapshot accessible to the HUD. The HUD reads
// it via a state that mirrors this; we update it here so the HUD re-renders
// at the same cadence as the scene (every rev change).
function SnapshotSync({ manager, snap }: { manager: TowerSwordFightManager; snap: TSFSnapshot }) {
  // Write the snapshot onto the manager for the HUD to pick up. We do
  // this as a side effect of render (cheap; it's a ref assignment).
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
  // The avatar's appearance never changes after spawn, so build it once
  // from the snapshot appearance.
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

  // Refs the character component reads for walk animation.
  const walkPhaseRef = useRef(0);
  const isJumpingRef = useRef(false);
  // The group we move every frame.
  const groupRef = useRef<THREE.Group>(null);
  // The health-bar fill width is updated imperatively (the Html subtree
  // would otherwise only re-render on the snapshot rev, which lags hp).
  const hpFillRef = useRef<HTMLDivElement | null>(null);
  const hpBarWrapRef = useRef<HTMLDivElement | null>(null);

  useFrame(() => {
    const npc = manager.getNpc(npcId);
    const g = groupRef.current;
    if (!g) return;
    if (!npc) { g.visible = false; return; }
    // Dead NPCs hide entirely (the respawn happens on a timer; the avatar
    // pops back at the team spawn when the manager revives the npc).
    if (!npc.alive) { g.visible = false; return; }
    g.visible = true;
    g.position.set(npc.position.x, npc.position.y, npc.position.z);
    g.rotation.y = npc.yaw;
    // Invincibility blink.
    if (npc.invincibleFor > 0 && Math.floor(npc.invincibleFor * 8) % 2 === 0) {
      g.visible = false;
    }
    // Walk anim feeds the character component.
    walkPhaseRef.current = npc.walkPhase;
    isJumpingRef.current = false;
    // Health bar fill width (imperative so it tracks damage in real time).
    const pct = Math.max(0, Math.min(1, npc.hp / npc.maxHp));
    if (hpFillRef.current) {
      hpFillRef.current.style.width = `${pct * 100}%`;
      hpFillRef.current.style.background =
        pct > 0.5 ? '#5fd66a' : pct > 0.25 ? '#ffd75e' : '#ff5c5c';
    }
  });

  return (
    <group ref={groupRef}>
      <WeildBuildCharacter avatar={avatar} walkPhaseRef={walkPhaseRef} isJumpingRef={isJumpingRef} />
      {/* Team ring on the ground so the player can tell teams apart at a glance. */}
      <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.55, 0.7, 20]} />
        <meshBasicMaterial color={teamColor} transparent opacity={0.7} side={THREE.DoubleSide} />
      </mesh>
      {/* Health bar above the head. drei <Html> renders a DOM node that
          tracks this world position - cheap and crisp at any zoom. The
          fill width is updated imperatively each frame (see useFrame). */}
      <Html position={[0, 2.6, 0]} center distanceFactor={12} zIndexRange={[20, 0]} pointerEvents="none" style={{ pointerEvents: 'none' }}>
        <div style={{ width: 70, textAlign: 'center' }}>
          <div ref={hpBarWrapRef} style={{
            height: 7, width: '100%', background: 'rgba(0,0,0,0.7)',
            border: '1.5px solid #000', borderRadius: 4, overflow: 'hidden',
          }}>
            <div ref={hpFillRef} style={{ width: '100%', height: '100%', background: '#5fd66a', transition: 'width 0.15s linear' }} />
          </div>
          {/* Tiny team dot under the bar - the only label (NPCs have no names). */}
          <div style={{
            width: 6, height: 6, borderRadius: '50%', background: teamColor,
            margin: '2px auto 0', border: '1px solid #000',
          }} />
        </div>
      </Html>
    </group>
  );
}

// ─── The sword held by the player ───

/**
 * A simple sword mesh parented to the player's right hand. Follows the
 * player's position + yaw each frame and tilts forward when swinging.
 * Rendered only while the sword tool is selected and the player is alive.
 */
function PlayerSword({ manager }: { manager: TowerSwordFightManager }) {
  // The player's group lives at (playerPos) rotated by playerYaw. The
  // right hand sits at roughly (TORSO_W/2 + ARM_W/2 + ARM_GAP, torsoY+ARM_H, 0).
  // We re-read the player position from the store each frame so we stay
  // glued to the body without a prop chain.
  const groupRef = useRef<THREE.Group>(null);
  const pivotRef = useRef<THREE.Group>(null);
  // Constants mirror WeildBuildCharacter so the sword sits in the fist.
  const LEG_H = 0.875 * (2.0 / 2.55);
  const TORSO_H = 1.0 * (2.0 / 2.55);
  const TORSO_W = 0.875 * (2.0 / 2.55);
  const ARM_W = 0.4375 * (2.0 / 2.55);
  const ARM_GAP = 0.02 * (2.0 / 2.55);
  const handX = TORSO_W / 2 + ARM_W / 2 + ARM_GAP;
  const handY = LEG_H + TORSO_H * 0.2; // lower part of the arm (the fist)

  useFrame(() => {
    const g = groupRef.current;
    if (!g) return;
    const ps = useStudioStore.getState().playState;
    const cp = ps.characterPosition;
    if (!cp) return;
    g.position.set(cp.x, cp.y, cp.z);
    g.rotation.y = ps.characterRotation ?? 0;
    // Live swing tilt from the manager (the snapshot would lag).
    const player = manager.getPlayerState();
    const swingTimer = player.swingTimer;
    const swing = swingTimer > 0 ? Math.sin((1 - swingTimer / 0.25) * Math.PI) * -1.2 : 0;
    if (pivotRef.current) pivotRef.current.rotation.x = swing;
  });

  return (
    <group ref={groupRef}>
      {/* The hand group pivots at the shoulder so the sword chops with the arm. */}
      <group ref={pivotRef} position={[handX, LEG_H + TORSO_H, 0]}>
        {/* Sword hangs from the fist, blade pointing down/forward. */}
        <group position={[0, -handY, 0.15]}>
          {/* Handle */}
          <mesh position={[0, 0, 0]} castShadow>
            <boxGeometry args={[0.06, 0.06, 0.22]} />
            <meshStandardMaterial color="#5a3a1a" roughness={0.8} />
          </mesh>
          {/* Guard */}
          <mesh position={[0, 0, 0.13]} castShadow>
            <boxGeometry args={[0.18, 0.04, 0.04]} />
            <meshStandardMaterial color="#b8860b" metalness={0.6} roughness={0.4} />
          </mesh>
          {/* Blade */}
          <mesh position={[0, 0, 0.55]} castShadow>
            <boxGeometry args={[0.07, 0.02, 0.85]} />
            <meshStandardMaterial color="#d8d8e0" metalness={0.85} roughness={0.25} />
          </mesh>
          {/* Tip */}
          <mesh position={[0, 0, 1.05]} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <coneGeometry args={[0.045, 0.18, 4]} />
            <meshStandardMaterial color="#d8d8e0" metalness={0.85} roughness={0.25} />
          </mesh>
        </group>
      </group>
    </group>
  );
}

// ─── Hotbar HUD (DOM, rendered OUTSIDE the Canvas) ───

/**
 * The tool hotbar. Rendered by the parent as a HUD overlay. Number keys
 * 1-4 select tools; clicking a slot selects it too. The "use" action
 * (mouse click in the world / E key) is handled separately by the
 * parent wiring manager.playerUseTool() into the world click + key
 * handlers - this component only does SELECTION.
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
  // Number-key selection (1 = sword, 2..4 = future tools).
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const k = e.key;
      const idx = TSF_TOOLS.findIndex((t) => t.hotkey === k);
      if (idx >= 0) onSelectTool(TSF_TOOLS[idx].id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, onSelectTool]);

  if (!active || !snap) return null;
  const selected = snap.player.selectedTool;

  return (
    <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex gap-2 pointer-events-auto">
      {TSF_TOOLS.map((tool, i) => {
        const isSel = selected === tool.id;
        return (
          <button
            key={tool.id}
            onClick={() => onSelectTool(tool.id)}
            className={`wb-btn ${isSel ? 'wb-btn-yellow' : ''} w-14 h-14 flex flex-col items-center justify-center relative`}
            title={`${tool.label} (${tool.hotkey})`}
            style={{ opacity: isSel ? 1 : 0.85 }}
          >
            <span className="absolute top-0.5 left-1 text-[9px] text-[var(--wb-text-muted)] font-bold">{tool.hotkey}</span>
            {/* Simple sword icon (a tall thin rect) - no icon lib dependency. */}
            <span style={{ display: 'inline-block', width: 4, height: 22, background: isSel ? '#3a2a0a' : '#d8d8e0', borderRadius: 2, marginTop: 4 }} />
            <span className="text-[9px] mt-1 font-bold">{tool.label}</span>
          </button>
        );
      })}
      {/* Empty slots for the 3 tools coming in the next pass (bomb/bazooka/staff). */}
      {[1, 2, 3].map((i) => (
        <div key={`empty-${i}`} className="wb-btn w-14 h-14 flex flex-col items-center justify-center opacity-40 cursor-not-allowed" title="Coming soon">
          <span className="absolute top-0.5 left-1 text-[9px] text-[var(--wb-text-muted)] font-bold">{i + 1}</span>
          <span className="text-xs">?</span>
        </div>
      ))}
    </div>
  );
}

// ─── Team badge HUD (shows the player's current team) ───

export function TowerSwordFightTeamBadge({ active, snap }: { active: boolean; snap: TSFSnapshot | null }) {
  if (!active || !snap) return null;
  const team = TSF_TEAMS.find((t) => t.id === snap.player.team);
  if (!team) return null;
  const respawn = !snap.player.alive && snap.player.respawnIn > 0;
  return (
    <div className="flex items-center gap-2">
      <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg" style={{ background: 'rgba(30,25,82,0.93)', border: '2.5px solid #0a0724' }}>
        <span className="w-3 h-3 rounded-full" style={{ background: team.color, border: '1.5px solid #000' }} />
        <span className="text-xs font-bold text-white">{team.label} Team</span>
      </div>
      {snap.player.invincibleFor > 0 && (
        <span className="px-2 py-1 rounded-lg text-[10px] font-bold text-white" style={{ background: 'rgba(95,214,106,0.9)', border: '2px solid #0a0724' }}>
          SHIELD {snap.player.invincibleFor.toFixed(1)}s
        </span>
      )}
      {respawn && (
        <span className="px-2 py-1 rounded-lg text-[10px] font-bold text-white" style={{ background: 'rgba(255,92,92,0.9)', border: '2px solid #0a0724' }}>
          Respawn in {snap.player.respawnIn.toFixed(1)}s
        </span>
      )}
    </div>
  );
}

// Re-export the type so the parent can import everything from one place.
export type { TSFTeam, TSFToolId };
