// ═══════════════════════════════════════════════════════════════════
// WeildBuild - Build to Survive: the in-Canvas scene + DOM HUD.
// ═══════════════════════════════════════════════════════════════════
// Mirrors the Tower Sword Fight view split:
//  - BuildToSurviveScene (in-Canvas): ticks the manager each frame, renders
//    the zombies, the 7 disaster visuals, the placement ghost, the LIVE
//    held tool (hammer/pickaxe/wrench glued to the player's raised fist),
//    the plot-claim labels above the 4 marker blocks, and a canvas pointer
//    router (Minecraft-style click-anywhere-to-place/break/select: the
//    action ray goes through the actual click position, not the crosshair).
//  - BuildToSurviveHud (DOM): the 3-tool hotbar with LIVE 3D previews,
//    the part-menu popup, the wrench rotate controls, the proximity
//    claim pop-up, the build timer + disaster banner.
//
// Placed blocks are studio objects (addObject) so PartMesh renders them -
// this file only renders the GHOST preview of the next placement + the
// floating claim labels.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { WeildBuildCharacter } from '@/components/shared/WeildBuildCharacter';
import type { AvatarData } from '@/lib/store';
import {
  BuildToSurviveManager, BTS_PLAYER_BRIDGE, BTS_AIM, setBtsAimCamera, BTS_ZOMBIE_AVATAR, BTS_ARM_OVERRIDE,
  type BtsSnapshot,
} from '@/lib/build-to-survive';
import {
  BTS_PARTS, BTS_SHAPES, BTS_TOOLS, BTS_TOOL_MODELS,
  type BtsPartShape, type BtsItemPart, type BtsItemModel, type BtsToolId,
} from '@/data/buildToSurviveItems';
import { BTS_PLOTS, BTS_DISASTER_NAMES, type BtsDisasterId } from '@/data/buildToSurviveArena';

// ─── Geometry helpers (Block / Sphere / Wedge; sizes are FULL extents) ───
function partGeo(shape: BtsPartShape, sx = 1, sy = 1, sz = 1): THREE.BufferGeometry {
  if (shape === 'Sphere') {
    const r = Math.max(sx, sy, sz) / 2;
    return new THREE.SphereGeometry(r, 16, 12);
  }
  if (shape === 'Wedge') {
    // a right-triangular prism: full extents, slope from top-back to front-bottom
    const g = new THREE.BufferGeometry();
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const verts = new Float32Array([
      -hx,-hy,-hz,  hx,-hy,-hz,  hx, hy,-hz,
      -hx,-hy,-hz,  hx, hy,-hz,  -hx, hy,-hz,
      -hx, hy,-hz,  hx, hy,-hz,  -hx,-hy, hz,
      -hx,-hy, hz,  hx, hy,-hz,   hx,-hy, hz,
      -hx,-hy,-hz,  -hx,-hy, hz,  hx,-hy,-hz,
      -hx,-hy, hz,  hx,-hy, hz,  hx,-hy,-hz,
      hx,-hy,-hz,   hx,-hy, hz,   hx, hy,-hz,
      -hx, hy,-hz,  -hx,-hy, hz,  -hx,-hy,-hz,
    ]);
    g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    g.computeVertexNormals();
    return g;
  }
  return new THREE.BoxGeometry(sx, sy, sz);
}

// ─── Character rig constants (mirror WeildBuildCharacter exactly, so the
// fist position computed here matches the rendered arm - same as TSF) ───
const S = 2.0 / 2.55;
const LEG_HEIGHT = 0.875 * S;
const TORSO_HEIGHT = 1.0 * S;
const TORSO_WIDTH = 0.875 * S;
const ARM_WIDTH = 0.4375 * S;
const ARM_HEIGHT = 0.975 * S;
const ARM_GAP = 0.02 * S;
const SHOULDER_X = -(TORSO_WIDTH / 2 + ARM_WIDTH / 2 + ARM_GAP);
const SHOULDER_Y = LEG_HEIGHT + TORSO_HEIGHT; // arm pivot (top of arm)
const HAND_LEN = ARM_HEIGHT - 0.08;

/** FIST position in character-local space for a given right-arm theta. */
function tsfFistLocal(theta: number): [number, number, number] {
  return [SHOULDER_X, SHOULDER_Y - HAND_LEN * Math.cos(theta), -HAND_LEN * Math.sin(theta)];
}
/** Tool orientation for a given arm theta (perpendicular to the forearm). */
function tsfToolAngleFor(theta: number): number {
  return theta + Math.PI / 2;
}
const ARM_HOLD = -Math.PI / 2;          // Roblox-style: arm forward, 90° up
const CHOP_FROM = -2.2, CHOP_TO = -0.6; // (zombie swing only)

// ─── Tool model renderer (mirrors TSFToolModel; BtsItemPart ≡ TSFItemPart) ───

/** Geometry for one item part (Block/Sphere/Cylinder/Wedge; full extents). */
function itemPartGeometry(part: BtsItemPart): THREE.BufferGeometry {
  const x = part.size[0], y = part.size[1], z = part.size[2];
  switch (part.type) {
    case 'Sphere': return new THREE.SphereGeometry(Math.max(x, y, z) / 2, 18, 14);
    case 'Cylinder': return new THREE.CylinderGeometry(x / 2, z / 2, y, 14);
    case 'Wedge': return partGeo('Wedge', x, y, z);
    default: return new THREE.BoxGeometry(x, y, z);
  }
}

function BtsItemPartMesh({ part }: { part: BtsItemPart }) {
  const geometry = useMemo(() => itemPartGeometry(part), [part]);
  useEffect(() => { return () => { geometry.dispose(); }; }, [geometry]);
  return (
    <mesh
      position={part.pos}
      rotation={[part.rot[0] * Math.PI / 180, part.rot[1] * Math.PI / 180, part.rot[2] * Math.PI / 180]}
      castShadow
    >
      <primitive object={geometry} attach="geometry" />
      <meshStandardMaterial color={part.color} roughness={0.55} metalness={0.15} />
    </mesh>
  );
}

/** Renders one of the owner's tool models (hammer/pickaxe/wrench) at the
 *  group origin, scaled by the model's handScale (like TSFToolModel). */
function BtsToolModel({ tool }: { tool: BtsToolId }) {
  const model: BtsItemModel = BTS_TOOL_MODELS[tool];
  const scale = model.handScale ?? 1;
  return (
    <group scale={[scale, scale, scale]}>
      {model.parts.map((part) => <BtsItemPartMesh key={part.name} part={part} />)}
    </group>
  );
}

/**
 * The player's held tool (pass 11): the REAL model glued to the raised
 * right fist, Roblox-style - mirrors TSF's PlayerHeldTool. The group
 * follows BTS_PLAYER_BRIDGE's live transform; the right-arm override is
 * published via BTS_ARM_OVERRIDE (read by WeildBuildCharacter); the camera
 * pitch layers onto the fist so the tool points where you look.
 */
function BtsPlayerHeldTool({ tool }: { tool: BtsToolId }) {
  const groupRef = useRef<THREE.Group>(null);
  const fistRef = useRef<THREE.Group>(null);
  useFrame(() => {
    const g = groupRef.current, fg = fistRef.current;
    if (!g || !fg) return;
    g.position.set(BTS_PLAYER_BRIDGE.x, BTS_PLAYER_BRIDGE.y, BTS_PLAYER_BRIDGE.z);
    g.rotation.y = BTS_PLAYER_BRIDGE.bodyYaw;
    const theta = ARM_HOLD;
    BTS_ARM_OVERRIDE.current = theta;
    fg.position.set(...tsfFistLocal(theta));
    // Derive pitch from the bridge camDir (BTS bridge has no separate cam vec).
    const d = BTS_PLAYER_BRIDGE.camDir;
    const horiz = Math.hypot(d[0], d[2]) || 1e-6;
    const pitch = Math.atan2(d[1], horiz); // + looking up
    fg.rotation.x = tsfToolAngleFor(theta) - pitch;
  });
  useEffect(() => { return () => { BTS_ARM_OVERRIDE.current = null; }; }, [tool]);
  return (
    <group ref={groupRef}>
      <group ref={fistRef}>
        <BtsToolModel tool={tool} />
      </group>
    </group>
  );
}

// ═══════════════════════════════════════════════════════════════════
// In-Canvas
// ═══════════════════════════════════════════════════════════════════

function BtsAimSync() {
  const { camera, gl } = useThree();
  useEffect(() => {
    setBtsAimCamera(camera, gl.domElement);
    return () => setBtsAimCamera(null, null);
  }, [camera, gl]);
  return null;
}

/** Canvas pointer router (pass 12, fix 4): the aim ray goes through the
 *  POINTER position - "click anywhere to place, delete and select".
 *  Pointer moves update the manager's aim point (so the ghost preview
 *  always sits under the cursor/finger), and a tap (pointerdown+up with
 *  < 12px move and < 400ms) fires manager.triggerAction(nx, ny) with the
 *  tap's canvas NDC. Drags (camera look) don't trigger anything. */
function BtsClickRouter({ manager }: { manager: BuildToSurviveManager }) {
  const { gl } = useThree();
  useEffect(() => {
    const el = gl.domElement;
    const toNdc = (clientX: number, clientY: number) => {
      const rect = el.getBoundingClientRect();
      return {
        x: ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
        y: -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
      };
    };
    let down: { x: number; y: number; t: number } | null = null;
    const onDown = (e: PointerEvent) => {
      if (!e.isPrimary) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return; // left mouse only
      const ndc = toNdc(e.clientX, e.clientY);
      manager.setPointerNdc(ndc.x, ndc.y); // ghost snaps to the press point
      down = { x: e.clientX, y: e.clientY, t: Date.now() };
    };
    const onMove = (e: PointerEvent) => {
      if (!e.isPrimary) return;
      const ndc = toNdc(e.clientX, e.clientY);
      manager.setPointerNdc(ndc.x, ndc.y);
    };
    const onUp = (e: PointerEvent) => {
      if (!down || !e.isPrimary) return;
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      const dt = Date.now() - down.t;
      down = null;
      if (Math.hypot(dx, dy) > 12 || dt > 400) return; // a drag, not a tap
      const ndc = toNdc(e.clientX, e.clientY);
      manager.triggerAction(ndc.x, ndc.y);
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [gl, manager]);
  return null;
}

/** One zombie: a character that follows its manager state each frame. */
function ZombieAvatar({ id, manager }: { id: number; manager: BuildToSurviveManager }) {
  const groupRef = useRef<THREE.Group>(null);
  const walkPhaseRef = useRef(0);
  const isJumpingRef = useRef(false);
  const [armBox] = useState<{ current: number | null }>({ current: ARM_HOLD });
  const avatar = useMemo<AvatarData>(() => ({ ...BTS_ZOMBIE_AVATAR }), []);

  useFrame(() => {
    const z = manager.zombies.find(q => q.id === id);
    const g = groupRef.current;
    if (!g) return;
    if (!z || !z.alive) { g.visible = false; return; }
    g.visible = true;
    g.position.set(z.x, z.y, z.z);
    g.rotation.y = z.yaw;
    walkPhaseRef.current = (Math.sin(Date.now() / 120 + id) + 1) / 2;
    if (z.swingT > 0) {
      const t = 1 - z.swingT;
      armBox.current = CHOP_FROM + (CHOP_TO - CHOP_FROM) * t;
    } else {
      armBox.current = ARM_HOLD;
    }
  });

  return (
    <group ref={groupRef}>
      <WeildBuildCharacter avatar={avatar} walkPhaseRef={walkPhaseRef} isJumpingRef={isJumpingRef} rightArmRotationRef={armBox} />
    </group>
  );
}

/** All disaster visuals (tsunami wall, flood water, meteorites, explosions,
 *  tornado, rain streaks, lava tint) - refs updated each frame. */
function DisasterVisuals({ manager }: { manager: BuildToSurviveManager }) {
  const tsunamiRef = useRef<THREE.Mesh>(null);
  const floodRef = useRef<THREE.Mesh>(null);
  const tornadoRef = useRef<THREE.Group>(null);
  const lavaRef = useRef<THREE.Mesh>(null);
  const rainRef = useRef<THREE.Points>(null);
  const metsRef = useRef<THREE.Group>(null);
  const explRef = useRef<THREE.Group>(null);

  const rainGeo = useMemo(() => {
    const n = 600;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = (Math.random() * 2 - 1) * 50;
      arr[i * 3 + 1] = Math.random() * 60;
      arr[i * 3 + 2] = (Math.random() * 2 - 1) * 50;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    return g;
  }, []);

  useFrame(() => {
    const d = manager.disaster;
    if (tsunamiRef.current) {
      const on = d.id === 'tsunami';
      tsunamiRef.current.visible = on;
      if (on) tsunamiRef.current.position.set(0, 25, d.tsunamiZ);
    }
    if (floodRef.current) {
      const on = d.id === 'flood' && d.floodY > 0.1;
      floodRef.current.visible = on;
      if (on) { floodRef.current.scale.y = Math.max(0.01, d.floodY); floodRef.current.position.y = d.floodY / 2; }
    }
    if (lavaRef.current) lavaRef.current.visible = d.lava;
    if (rainRef.current) {
      rainRef.current.visible = d.rain;
      if (d.rain) {
        const pos = rainRef.current.geometry.attributes.position as THREE.BufferAttribute;
        const arr = pos.array as Float32Array;
        for (let i = 1; i < arr.length; i += 3) { arr[i] -= 1.2; if (arr[i] < 0) arr[i] = 60; }
        pos.needsUpdate = true;
      }
    }
    if (tornadoRef.current) {
      const on = !!d.tornado;
      tornadoRef.current.visible = on;
      if (on && d.tornado) tornadoRef.current.position.set(d.tornado.x, 0, d.tornado.z);
    }
    if (metsRef.current) {
      metsRef.current.clear();
      const geo = new THREE.SphereGeometry(1.2, 10, 8);
      const mat = new THREE.MeshStandardMaterial({ color: '#222', roughness: 0.8, emissive: '#ff4400', emissiveIntensity: 0.6 });
      for (const m of manager.meteorites) {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(m.x, m.y, m.z);
        metsRef.current.add(mesh);
      }
    }
    if (explRef.current) {
      explRef.current.clear();
      for (const e of manager.explosions) {
        const k = e.t / 1.2;
        const r = 1 + k * BTS_DISASTER_RADIUS_LIKE;
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(r, 14, 10),
          new THREE.MeshBasicMaterial({ color: '#ff8c1a', transparent: true, opacity: Math.max(0, 0.8 - k) }),
        );
        mesh.position.set(e.x, e.y, e.z);
        explRef.current.add(mesh);
      }
    }
  });

  return (
    <group>
      <mesh ref={tsunamiRef} visible={false}>
        <boxGeometry args={[120, 50, 8]} />
        <meshStandardMaterial color="#4a90d9" transparent opacity={0.55} />
      </mesh>
      <mesh ref={floodRef} visible={false}>
        <boxGeometry args={[120, 1, 120]} />
        <meshStandardMaterial color="#2c7be0" transparent opacity={0.5} />
      </mesh>
      <mesh ref={lavaRef} visible={false} position={[0, 0.55, 0]}>
        <boxGeometry args={[100, 1.1, 100]} />
        <meshStandardMaterial color="#ff3a00" transparent opacity={0.6} emissive="#ff5a1a" emissiveIntensity={0.5} />
      </mesh>
      <points ref={rainRef} geometry={rainGeo} visible={false}>
        <pointsMaterial color="#9fd0ff" size={0.35} transparent opacity={0.8} />
      </points>
      <group ref={tornadoRef} visible={false}>
        {[0, 1, 2, 3, 4].map(i => (
          <mesh key={i} position={[0, i * 4, 0]} rotation={[0, i * 0.4, 0]}>
            <coneGeometry args={[3 + i * 1.6, 4, 12, 1, true]} />
            <meshStandardMaterial color="#9a93b0" transparent opacity={0.5} side={THREE.DoubleSide} />
          </mesh>
        ))}
      </group>
      <group ref={metsRef} />
      <group ref={explRef} />
    </group>
  );
}
const BTS_DISASTER_RADIUS_LIKE = 5;

/** The placement ghost (place mode) / break highlight (pickaxe) / wrench
 *  selection highlight. Driven by the manager's raycast snapshot. */
function PlacementGhost({ manager }: { manager: BuildToSurviveManager }) {
  const meshRef = useRef<THREE.Mesh>(null);
  const [geo] = useState(() => partGeo('Block', 1, 1, 1));
  useFrame(() => {
    const snap = manager.getSnapshot();
    const m = meshRef.current;
    if (!m) return;
    const g = snap.ghost;
    if (!g.visible) { m.visible = false; return; }
    m.visible = true;
    m.position.set(g.x, g.y, g.z);
    const mat = m.material as THREE.MeshStandardMaterial;
    if (g.mode === 'break') {
      mat.color.set('#ff2a2a'); mat.opacity = 0.4; m.scale.setScalar(1.03);
    } else if (g.mode === 'wrench') {
      mat.color.set('#5fd0ff'); mat.opacity = 0.4; m.scale.setScalar(1.04);
    } else {
      mat.color.set(g.valid ? '#5fff8a' : '#ff5a5a'); mat.opacity = g.valid ? 0.45 : 0.3; m.scale.setScalar(1);
    }
  });
  return (
    <mesh ref={meshRef} visible={false} geometry={geo}>
      <meshStandardMaterial color="#5fff8a" transparent opacity={0.45} depthWrite={false} />
    </mesh>
  );
}

/** Mounts the held tool when a tool is selected in the build phase. Polls
 *  the snapshot in useFrame and swaps the model only when it changes. */
function BtsHeldToolMount({ manager }: { manager: BuildToSurviveManager }) {
  const [tool, setTool] = useState<BtsToolId | null>(null);
  useFrame(() => {
    const s = manager.getSnapshot();
    const want = (s.phase === 'build' && s.player.alive) ? s.tool : null;
    setTool(prev => (prev === want ? prev : want));
  });
  if (!tool) return null;
  return <BtsPlayerHeldTool tool={tool} />;
}

/** The 4 marker blocks at spawn (Block9-12) each map to a plot. Renders a
 *  floating Html label above each showing "Plot not claimed" or "Plot
 *  claimed by: USER" - no character limit, fully dynamic (pass 11). */
const BTS_CLAIM_MARKERS: { plotId: string; pos: [number, number, number] }[] = [
  { plotId: 'plot4', pos: [-3, 1, -3] }, // red
  { plotId: 'plot1', pos: [3, 1, -3] },  // yellow
  { plotId: 'plot3', pos: [-3, 1, 3] },  // blue
  { plotId: 'plot2', pos: [3, 1, 3] },   // green
];
function PlotClaimLabels({ manager }: { manager: BuildToSurviveManager }) {
  // pass 12 (fix 3): the labels show EVERY plot's claim state from the
  // server-synced claims map (plotId -> username) - in multiplayer you
  // see who claimed which plot, not just your own.
  const [info, setInfo] = useState<{ claims: Record<string, string> }>({ claims: {} });
  useEffect(() => {
    const iv = setInterval(() => {
      const s = manager.getSnapshot();
      const claims = s.claims || {};
      setInfo(prev => {
        const prevKeys = Object.keys(prev.claims);
        const same = prevKeys.length === Object.keys(claims).length &&
          prevKeys.every(k => prev.claims[k] === claims[k]);
        return same ? prev : { claims };
      });
    }, 150);
    return () => clearInterval(iv);
  }, [manager]);
  return (
    <>
      {BTS_CLAIM_MARKERS.map(m => {
        const claimer = info.claims[m.plotId];
        const claimed = !!claimer;
        const text = claimed ? `Plot claimed by: ${claimer}` : 'Plot not claimed';
        return (
          <Html key={m.plotId} position={[m.pos[0], m.pos[1] + 1.4, m.pos[2]]} center distanceFactor={9} zIndexRange={[20, 0]}>
            <div style={{
              whiteSpace: 'nowrap', fontWeight: 700, fontSize: 13, padding: '2px 8px', borderRadius: 8,
              color: claimed ? '#0c2a16' : '#241e63',
              background: claimed ? 'rgba(95,255,138,0.92)' : 'rgba(207,200,247,0.92)',
              border: claimed ? '2px solid #2fae57' : '2px solid #4a4288',
              pointerEvents: 'none', userSelect: 'none', boxShadow: '0 2px 6px rgba(0,0,0,0.4)',
            }}>
              {text}
            </div>
          </Html>
        );
      })}
    </>
  );
}

/** Ticks the manager each frame. The bridge (BTS_PLAYER_BRIDGE) is written by
 *  StudioPlayViewport's player loop; this just advances the sim + snapshots. */
export function BuildToSurviveScene({ active, manager }: { active: boolean; manager: BuildToSurviveManager }) {
  useFrame((_, dt) => {
    if (!active) return;
    manager.tick(dt);
  });
  if (!active) return null;
  return (
    <>
      <BtsAimSync />
      <BtsClickRouter manager={manager} />
      <DisasterVisuals manager={manager} />
      <PlacementGhost manager={manager} />
      <BtsHeldToolMount manager={manager} />
      <PlotClaimLabels manager={manager} />
      {manager.zombies.map(z => <ZombieAvatar key={z.id} id={z.id} manager={manager} />)}
    </>
  );
}

// ═══════════════════════════════════════════════════════════════════
// DOM HUD
// ═══════════════════════════════════════════════════════════════════

/** Polls the manager's snapshot at 10Hz (out-of-Canvas HUD re-render, mirroring TSF). */
export function useBtsSnapshot(active: boolean, manager: BuildToSurviveManager | null): BtsSnapshot | null {
  const [snap, setSnap] = useState<BtsSnapshot | null>(null);
  useEffect(() => {
    if (!active || !manager) return;
    let lastRev = -1;
    const iv = setInterval(() => {
      const s = manager.getSnapshot();
      if (s.rev !== lastRev) { lastRev = s.rev; setSnap(s); }
    }, 100);
    return () => clearInterval(iv);
  }, [active, manager]);
  return snap;
}

function fmtTime(s: number): string {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, '0')}`;
}

/** The 3-tool hotbar + part-menu popup + wrench controls + claim pop-up. */
export function BuildToSurviveHud({
  active, manager, snap,
}: { active: boolean; manager: BuildToSurviveManager | null; snap: BtsSnapshot | null }) {
  const [menuOpen, setMenuOpen] = useState(false);
  // pass 13 (UI): touch detection - on phones the Build Menu button only
  // shows for the hammer (the only placing tool), so it isn't clutter for the
  // pickaxe/wrench. Desktop always shows it (the B key also toggles it).
  const [isTouch] = useState(() => {
    if (typeof window === 'undefined') return false;
    return 'ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0;
  });

  useEffect(() => {
    if (!active) setMenuOpen(false);
  }, [active]);

  // Keyboard hotkeys 1/2/3 -> hammer/pickaxe/wrench; B toggles the build menu.
  // pass 13 (bug 4): the build menu is opened by its OWN button / the B key,
  // NOT by tapping a tool - so on mobile the tool-selection tap and the
  // menu-open tap are two different gestures and no longer conflict.
  useEffect(() => {
    if (!active || !manager) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '1') { manager.selectTool('hammer'); }
      else if (e.key === '2') { manager.selectTool('pickaxe'); setMenuOpen(false); }
      else if (e.key === '3') { manager.selectTool('wrench'); setMenuOpen(false); }
      else if (e.key === 'b' || e.key === 'B') { setMenuOpen(o => !o); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, manager]);

  if (!active || !manager || !snap) return null;

  const claimed = snap.claimedPlotId;
  const phase = snap.phase;
  const tool = snap.tool;
  const disasterName = snap.disaster.id ? BTS_DISASTER_NAMES[snap.disaster.id as BtsDisasterId] : '';

  // pass 13 (bug 4): tapping a tool ONLY selects it (no menu side-effect).
  // The build menu opens via its dedicated "Build Menu" button / the B key.
  const onToolClick = (t: BtsToolId) => {
    manager.selectTool(t);
    if (t !== 'hammer') setMenuOpen(false);
  };

  return (
    <>
      {/* ── Top-center: phase timer / disaster banner (NO start-disaster button) ── */}
      <div className="absolute top-2 left-1/2 -translate-x-1/2 z-30 pointer-events-none flex flex-col items-center gap-1">
        {phase === 'build' && (
          <div className="px-4 py-1 rounded-full wb-chrome pointer-events-auto flex items-center gap-2" style={{ border: '2px solid #241e63' }}>
            <span className="text-sm font-bold text-[#ffd75e]" style={{ fontFamily: 'var(--font-display)' }}>
              Build · {fmtTime(snap.buildTimer)}
            </span>
            {/* pass 12 (fix 3): who's in the room (server-synced). */}
            {snap.onlineCount > 1 && (
              <span className="text-[10px] font-bold text-[#9fd0ff]">
                {snap.onlineCount} players
              </span>
            )}
          </div>
        )}
        {phase === 'disaster' && (
          <div className="px-4 py-1.5 rounded-full pointer-events-auto" style={{ background: '#3a0e0e', border: '2px solid #ff5a3c' }}>
            <span className="text-sm font-bold text-[#ffb3a0]" style={{ fontFamily: 'var(--font-display)' }}>
              {disasterName} · survive {fmtTime(snap.disasterT)}
            </span>
          </div>
        )}
      </div>

      {/* ── Claim plot pop-up: only when standing in an UNCLAIMED plot + no plot yet ── */}
      {phase === 'build' && !claimed && snap.currentPlotId && !snap.claims[snap.currentPlotId] && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 pointer-events-auto wb-chrome rounded-xl px-5 py-4 text-center" style={{ border: '3px solid #ffd75e', background: 'rgba(28,24,72,0.96)' }}>
          <div className="text-base font-bold text-[#ffd75e] mb-1" style={{ fontFamily: 'var(--font-display)' }}>Claim this Plot?</div>
          <div className="text-[11px] text-[#cfc8f7] mb-3">You're standing on a plot. Claim it to start building.</div>
          <button
            onClick={() => { manager.claimPlot(); }}
            className="px-4 py-1.5 rounded-lg bg-gradient-to-b from-[#ffe08a] to-[#ffc93c] text-[#241e63] font-bold border-2 border-[#241e63]"
          >
            Claim This Plot
          </button>
        </div>
      )}

      {/* ── Bottom-center: tool hotbar + contextual action ── */}
      {phase === 'build' && claimed && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 pointer-events-auto flex flex-col items-center gap-2">
          {/* contextual action row */}
          {/* pass 13 (bug 4): a DEDICATED "Build Menu" button (separate from the
              tool hotbar) opens the part picker. Tapping a tool only selects it,
              so on mobile the two gestures never collide.
              pass 13 (UI): the emoji is gone; on touch devices the button only
              appears while the HAMMER is selected (it's the only tool that
              places parts, so on mobile it's clutter for pickaxe/wrench).
              Desktop always shows it (the B key still toggles it too). */}
          {(!isTouch || tool === 'hammer') && (
            <button
              onClick={() => setMenuOpen(o => !o)}
              className={`px-4 py-1.5 rounded-lg font-bold border-2 ${menuOpen ? 'bg-gradient-to-b from-[#ffe08a] to-[#ffc93c] text-[#241e63] border-[#241e63]' : 'bg-[#241e63] text-[#ffd75e] border-[#4a4288]'}`}
              title="Open the build menu (B)"
            >
              Build Menu
            </button>
          )}
          {tool === 'hammer' && snap.selectedPartId && (
            <button onClick={() => manager.triggerAction()}
              className="px-5 py-2 rounded-lg bg-gradient-to-b from-[#6ff09a] to-[#3ecf6a] text-[#0c2a16] font-bold border-2 border-[#1c5a36]">
              Place Block
            </button>
          )}
          {tool === 'hammer' && !snap.selectedPartId && (
            <div className="px-3 py-1.5 rounded-lg bg-[#241e63] border-2 border-[#4a4288] text-[#cfc8f7] text-xs font-bold">
              Pick a part from the menu
            </div>
          )}
          {tool === 'pickaxe' && (
            <div className="px-3 py-1.5 rounded-lg bg-[#3a1530] border-2 border-[#ff6b5e] text-[#ffb3a8] text-xs font-bold">
              Tap a block to break it
            </div>
          )}
          {tool === 'wrench' && snap.wrenchSelectedId && (
            <div className="flex gap-2 items-center">
              <span className="text-[10px] text-[#9fd0ff] font-bold">Rotate:</span>
              <button onClick={() => manager.rotateSelected('x')}
                className="px-3 py-1.5 rounded-lg bg-[#241e63] text-[#9fd0ff] text-xs font-bold border-2 border-[#3a6a99]">X</button>
              <button onClick={() => manager.rotateSelected('y')}
                className="px-3 py-1.5 rounded-lg bg-[#241e63] text-[#9fd0ff] text-xs font-bold border-2 border-[#3a6a99]">Y</button>
              <button onClick={() => manager.rotateSelected('z')}
                className="px-3 py-1.5 rounded-lg bg-[#241e63] text-[#9fd0ff] text-xs font-bold border-2 border-[#3a6a99]">Z</button>
            </div>
          )}
          {tool === 'wrench' && !snap.wrenchSelectedId && (
            <div className="px-3 py-1.5 rounded-lg bg-[#241e63] border-2 border-[#3a6a99] text-[#9fd0ff] text-xs font-bold">
              Tap a block to select it
            </div>
          )}
          {/* the 3 tool buttons with LIVE 3D previews */}
          <div className="flex gap-2">
            {BTS_TOOLS.map(t => {
              const isSel = tool === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => onToolClick(t.id)}
                  className={`wb-btn w-16 h-20 flex flex-col items-center justify-center relative overflow-hidden select-none ${isSel ? 'wb-btn-yellow' : ''}`}
                  title={`${t.label} (${t.hotkey})`}
                  style={{ touchAction: 'none', WebkitTapHighlightColor: 'transparent' }}
                >
                  <span className="absolute top-0.5 left-1 text-[9px] text-[var(--wb-text-muted)] font-bold">{t.hotkey}</span>
                  <span className="w-12 h-12 mt-1" style={{ display: 'block' }}>
                    <BtsToolPreview tool={t.id} />
                  </span>
                  <span className="text-[9px] mt-0.5 font-bold">{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Part-menu popup (opened by the Hammer) ── */}
      {menuOpen && phase === 'build' && claimed && (
        <div className="absolute inset-0 z-40 bg-black/40 flex items-center justify-center" onClick={() => setMenuOpen(false)}>
          <div className="wb-chrome rounded-xl p-3 max-w-[92vw] max-h-[80vh] overflow-y-auto wb-scroll" style={{ border: '3px solid #241e63', background: 'rgba(28,24,72,0.98)' }} onClick={e => e.stopPropagation()}>
            <div className="text-sm font-bold text-[#ffd75e] mb-2 text-center" style={{ fontFamily: 'var(--font-display)' }}>Build Menu</div>
            {BTS_SHAPES.map(shape => (
              <div key={shape} className="mb-2">
                <div className="text-[10px] text-[#9a90db] font-bold mb-1 uppercase tracking-wider">{shape}s</div>
                <div className="grid grid-cols-5 gap-1.5">
                  {BTS_PARTS.filter(p => p.shape === shape).map(p => (
                    <button key={p.id} onClick={() => { manager.selectPart(p.id); setMenuOpen(false); }}
                      className="flex flex-col items-center p-1.5 rounded-lg border-2 transition-all"
                      style={{ borderColor: snap.selectedPartId === p.id ? '#ffd75e' : 'transparent', background: 'rgba(36,30,99,0.6)' }}>
                      <div className="w-7 h-7 rounded" style={{ background: p.color, border: '1px solid #0a0724' }} />
                      <span className="text-[8px] mt-0.5 text-[#cfc8f7] truncate w-full text-center">{p.colorName}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <button onClick={() => setMenuOpen(false)}
              className="w-full mt-2 py-1.5 rounded-lg bg-[#241e63] border-2 border-[#4a4288] text-white text-xs font-bold">Close</button>
          </div>
        </div>
      )}
    </>
  );
}

// ═══════════════════════════════════════════════════════════════════
// Hotbar 3D preview (mirrors TSF's MiniPreview: render the REAL tool model
// once to a small offscreen canvas, cache the data URL, show as an image).
// ═══════════════════════════════════════════════════════════════════

function btsItemGeometry(part: BtsItemPart): THREE.BufferGeometry {
  return itemPartGeometry(part);
}

/** Build a mesh list imperatively for the offscreen preview render. */
function btsBuildPartMeshes(holder: THREE.Group, parts: BtsItemPart[]): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  for (const part of parts) {
    const geo = btsItemGeometry(part);
    const mat = new THREE.MeshStandardMaterial({ color: part.color, roughness: 0.55, metalness: 0.15 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(part.pos[0], part.pos[1], part.pos[2]);
    mesh.rotation.set(part.rot[0] * Math.PI / 180, part.rot[1] * Math.PI / 180, part.rot[2] * Math.PI / 180);
    holder.add(mesh);
    meshes.push(mesh);
  }
  return meshes;
}

const _btsPreviewCache = new Map<BtsToolId, string>();
function BtsToolPreview({ tool }: { tool: BtsToolId }) {
  const [src, setSrc] = useState<string | null>(() => _btsPreviewCache.get(tool) ?? null);

  useEffect(() => {
    const cached = _btsPreviewCache.get(tool);
    if (cached) { setSrc(cached); return; }
    let cancelled = false;
    const model = BTS_TOOL_MODELS[tool];
    const scene = new THREE.Scene();
    scene.background = null;
    // pass 12 (fix 2): handScale sizes the tool IN THE HAND only - the
    // inventory preview renders the model at its authored proportions and
    // AUTO-FITS the camera to the model's bounding box, so every tool
    // fills a consistent ~80% of the 96px canvas. The old code applied
    // handScale (1.4-1.6x) inside a fixed close-up camera, which made the
    // tools blow up gigantic and crop out of the frame.
    const holder = new THREE.Group();
    btsBuildPartMeshes(holder, model.parts);
    scene.add(holder);
    // Measure the real model and frame it (works for any tool size).
    const box = new THREE.Box3().setFromObject(holder);
    const center = box.getCenter(new THREE.Vector3());
    const sizeV = box.getSize(new THREE.Vector3());
    const radius = Math.max(sizeV.x, sizeV.y, sizeV.z) / 2 || 0.5;
    const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
    const fovRad = THREE.MathUtils.degToRad(35);
    // Distance at which a sphere of `radius` fills the 35-degree frame;
    // x1.25 padding leaves a comfortable margin (=> ~80% fill).
    const dist = (radius / Math.sin(fovRad / 2)) * 1.25;
    // Keep the classic 3/4 studio view direction, reframed on the model.
    const viewDir = new THREE.Vector3(0.9, 0.6, 1.1).normalize();
    camera.position.copy(center).addScaledVector(viewDir, dist);
    camera.lookAt(center);
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.copy(camera.position).add(new THREE.Vector3(0, 1, 0));
    scene.add(key);
    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setSize(96, 96);
    renderer.render(scene, camera);
    const url = renderer.domElement.toDataURL('image/png');
    // Free GPU resources immediately (the image is cached as a data URL).
    scene.traverse(o => { const mesh = o as THREE.Mesh; if (mesh.geometry) mesh.geometry.dispose(); });
    renderer.dispose();
    if (!cancelled) { _btsPreviewCache.set(tool, url); setSrc(url); }
    return () => { cancelled = true; };
  }, [tool]);

  if (!src) return <span />;
  return <img src={src} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }} />;
}
