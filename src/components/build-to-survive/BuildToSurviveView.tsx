// ═══════════════════════════════════════════════════════════════════
// WeildBuild - Build to Survive: the in-Canvas scene + DOM HUD.
// ═══════════════════════════════════════════════════════════════════
// Mirrors the Tower Sword Fight view split:
//  - BuildToSurviveScene (in-Canvas): ticks the manager each frame, renders
//    the zombies, the 7 disaster visuals, and the placement ghost.
//  - BuildToSurviveHud (DOM): the hammer hotbar + part-menu popup, place /
//    break controls, plot claim, build timer, disaster banner, stats.
//
// Placed blocks are studio objects (addObject) so PartMesh renders them -
// this file only renders the GHOST preview of the next placement.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { WeildBuildCharacter } from '@/components/shared/WeildBuildCharacter';
import type { AvatarData } from '@/lib/store';
import {
  BuildToSurviveManager, BTS_PLAYER_BRIDGE, BTS_AIM, setBtsAimCamera, BTS_ZOMBIE_AVATAR,
  type BtsSnapshot,
} from '@/lib/build-to-survive';
import { BTS_PARTS, BTS_COLORS, BTS_SHAPES, BTS_HAMMER, type BtsPartShape } from '@/data/buildToSurviveItems';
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
      // back face (full square, at -hz)
      -hx,-hy,-hz,  hx,-hy,-hz,  hx, hy,-hz,
      -hx,-hy,-hz,  hx, hy,-hz,  -hx, hy,-hz,
      // slope (from top-back to bottom-front)
      -hx, hy,-hz,  hx, hy,-hz,  -hx,-hy, hz,
      -hx,-hy, hz,  hx, hy,-hz,   hx,-hy, hz,
      // bottom
      -hx,-hy,-hz,  -hx,-hy, hz,  hx,-hy,-hz,
      -hx,-hy, hz,   hx,-hy, hz,  hx,-hy,-hz,
      // right side
      hx,-hy,-hz,   hx,-hy, hz,   hx, hy,-hz,
      // left side
      -hx, hy,-hz,  -hx,-hy, hz,  -hx,-hy,-hz,
    ]);
    g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    g.computeVertexNormals();
    return g;
  }
  return new THREE.BoxGeometry(sx, sy, sz);
}

// Arm-override angles for the zombie's reaching + swing (mirror TSF).
const ARM_HOLD = -Math.PI / 2;     // arm forward (reaching)
const CHOP_FROM = -2.2, CHOP_TO = -0.6;

// ═══════════════════════════════════════════════════════════════════
// In-Canvas
// ═══════════════════════════════════════════════════════════════════

/** Stashes the live R3F camera so the out-of-Canvas HUD can raycast (unused
 *  for placement now - the ghost uses the player bridge - but kept for parity
 *  with TSF and future mouse-pick). */
function BtsAimSync() {
  const { camera, gl } = useThree();
  useEffect(() => {
    setBtsAimCamera(camera, gl.domElement);
    return () => setBtsAimCamera(null, null);
  }, [camera, gl]);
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
    // walk shimmy while chasing
    walkPhaseRef.current = (Math.sin(Date.now() / 120 + id) + 1) / 2;
    // arm: reaching forward, chops on swing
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

  // Rain points (static positions, recycled as the disaster runs).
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
    // meteorites + explosions: rebuild children each frame (small counts).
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
      {/* tsunami wall */}
      <mesh ref={tsunamiRef} visible={false}>
        <boxGeometry args={[120, 50, 8]} />
        <meshStandardMaterial color="#4a90d9" transparent opacity={0.55} />
      </mesh>
      {/* flood water (a 1-tall unit box scaled up to floodY) */}
      <mesh ref={floodRef} visible={false}>
        <boxGeometry args={[120, 1, 120]} />
        <meshStandardMaterial color="#2c7be0" transparent opacity={0.5} />
      </mesh>
      {/* lava tint over the baseplate */}
      <mesh ref={lavaRef} visible={false} position={[0, 0.55, 0]}>
        <boxGeometry args={[100, 1.1, 100]} />
        <meshStandardMaterial color="#ff3a00" transparent opacity={0.6} emissive="#ff5a1a" emissiveIntensity={0.5} />
      </mesh>
      {/* rain */}
      <points ref={rainRef} geometry={rainGeo} visible={false}>
        <pointsMaterial color="#9fd0ff" size={0.35} transparent opacity={0.8} />
      </points>
      {/* tornado funnel */}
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

/** The placement ghost (place mode) or break highlight (break mode). */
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
      mat.color.set('#ff2a2a'); mat.opacity = 0.35 + g.breakProgress * 0.4;
      m.scale.setScalar(1.02 + g.breakProgress * 0.05);
    } else {
      mat.color.set(g.valid ? '#5fff8a' : '#ff5a5a'); mat.opacity = g.valid ? 0.45 : 0.3;
      m.scale.setScalar(1);
    }
  });
  return (
    <mesh ref={meshRef} visible={false} geometry={geo}>
      <meshStandardMaterial color="#5fff8a" transparent opacity={0.45} depthWrite={false} />
    </mesh>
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
      <DisasterVisuals manager={manager} />
      <PlacementGhost manager={manager} />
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

/** The hammer hotbar + part-menu popup + place/break controls. */
export function BuildToSurviveHud({
  active, manager, snap,
}: { active: boolean; manager: BuildToSurviveManager | null; snap: BtsSnapshot | null }) {
  const [menuOpen, setMenuOpen] = useState(false);

  // keep a local trigger to re-render on rev
  useEffect(() => {
    if (!active) setMenuOpen(false);
  }, [active]);

  if (!active || !manager || !snap) return null;

  const claimed = snap.claimedPlotId;
  const phase = snap.phase;
  const mode = snap.mode;
  const disasterName = snap.disaster.id ? BTS_DISASTER_NAMES[snap.disaster.id as BtsDisasterId] : '';

  const choosePart = (id: string) => {
    manager.selectPart(id);
    setMenuOpen(false);
  };

  return (
    <>
      {/* ── Top-center: phase timer / disaster banner ── */}
      <div className="absolute top-2 left-1/2 -translate-x-1/2 z-30 pointer-events-none flex flex-col items-center gap-1">
        {phase === 'build' && (
          <>
            <div className="px-4 py-1 rounded-full wb-chrome pointer-events-auto" style={{ border: '2px solid #241e63' }}>
              <span className="text-sm font-bold text-[#ffd75e]" style={{ fontFamily: 'var(--font-display)' }}>
                Build · {fmtTime(snap.buildTimer)}
              </span>
            </div>
            <button
              onClick={() => manager.startDisasterNow()}
              className="pointer-events-auto px-3 py-0.5 rounded-full bg-[#ff6b5e] text-white text-[11px] font-bold border-2 border-[#7a1f1a] hover:bg-[#ff8a7e]"
            >
              Start Disaster ▶
            </button>
          </>
        )}
        {phase === 'disaster' && (
          <div className="px-4 py-1.5 rounded-full pointer-events-auto" style={{ background: '#3a0e0e', border: '2px solid #ff5a3c' }}>
            <span className="text-sm font-bold text-[#ffb3a0]" style={{ fontFamily: 'var(--font-display)' }}>
              {disasterName} · survive {fmtTime(snap.disasterT)}
            </span>
          </div>
        )}
      </div>

      {/* ── Top-left: stats ── */}
      <div className="absolute top-2 left-2 z-30 pointer-events-none wb-chrome px-2 py-1 rounded-lg" style={{ border: '2px solid #241e63' }}>
        <div className="text-[10px] text-[#9a90db] font-bold">Round {snap.round}</div>
        <div className="text-[10px] text-[#7fd6ff] font-bold">Survived {snap.player.survived}</div>
        <div className="text-[10px] text-[#ff8a8a] font-bold">Deaths {snap.player.deaths}</div>
        <div className="text-[10px] text-[#9a90db]">HP {snap.player.hp}/{snap.player.max}</div>
      </div>

      {/* ── Plot claim (only in build phase, no plot yet) ── */}
      {phase === 'build' && !claimed && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 pointer-events-auto wb-chrome rounded-xl px-5 py-4 text-center" style={{ border: '3px solid #ffd75e', background: 'rgba(28,24,72,0.96)' }}>
          <div className="text-base font-bold text-[#ffd75e] mb-1" style={{ fontFamily: 'var(--font-display)' }}>Claim a Plot</div>
          <div className="text-[11px] text-[#cfc8f7] mb-3">Walk onto a colored plot slab, then claim it.</div>
          <button
            onClick={() => { const r = manager.claimPlot(); if (!r.ok) { /* toast-ish: flash */ } }}
            className="px-4 py-1.5 rounded-lg bg-gradient-to-b from-[#ffe08a] to-[#ffc93c] text-[#241e63] font-bold border-2 border-[#241e63]"
          >
            Claim This Plot
          </button>
        </div>
      )}

      {/* ── Bottom-center: hammer hotbar + place/break controls ── */}
      {phase === 'build' && claimed && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 pointer-events-auto flex flex-col items-center gap-2">
          {/* place / break action bar */}
          {mode === 'place' && (
            <div className="flex gap-2">
              <button onClick={() => manager.triggerAction()}
                className="px-5 py-2 rounded-lg bg-gradient-to-b from-[#6ff09a] to-[#3ecf6a] text-[#0c2a16] font-bold border-2 border-[#1c5a36]">
                Place Block
              </button>
              <button onClick={() => manager.setMode(null)}
                className="px-4 py-2 rounded-lg bg-[#241e63] text-white font-bold border-2 border-[#4a4288]">
                Cancel
              </button>
            </div>
          )}
          {mode === 'break' && (
            <div className="flex gap-2 items-center">
              <div className="px-3 py-2 rounded-lg bg-[#3a1530] border-2 border-[#ff6b5e] text-[#ffb3a8] text-xs font-bold">
                Hold aim on a block to break ({Math.round((snap.ghost.breakProgress ?? 0) * 100)}%)
              </div>
              <button onClick={() => manager.setMode(null)}
                className="px-4 py-2 rounded-lg bg-[#241e63] text-white font-bold border-2 border-[#4a4288]">
                Stop
              </button>
            </div>
          )}
          {/* the hammer button (opens the part menu) */}
          <button
            onClick={() => setMenuOpen(v => !v)}
            className="wb-btn w-16 h-20 flex flex-col items-center justify-center relative overflow-hidden select-none"
            style={{ touchAction: 'none', background: menuOpen ? 'linear-gradient(#ffe08a,#ffc93c)' : undefined, border: '2px solid #241e63' }}
            title="Hammer (build menu)"
          >
            <span className="absolute top-0.5 left-1 text-[9px] text-[#7a73b5] font-bold">1</span>
            <HammerIcon />
            <span className="text-[9px] mt-0.5 font-bold">Hammer</span>
          </button>
        </div>
      )}

      {/* ── Bottom-left: place/break mode toggles (when a part is selected or breaking) ── */}
      {phase === 'build' && claimed && (
        <div className="absolute bottom-3 right-3 z-30 pointer-events-auto flex flex-col gap-2">
          <button onClick={() => manager.setMode('break')}
            className={`px-3 py-2 rounded-lg text-xs font-bold border-2 ${mode === 'break' ? 'bg-[#ff6b5e] text-white border-[#7a1f1a]' : 'bg-[#241e63] text-[#cfc8f7] border-[#4a4288]'}`}>
            Break
          </button>
        </div>
      )}

      {/* ── Part-menu popup ── */}
      {menuOpen && phase === 'build' && (
        <div className="absolute inset-0 z-40 bg-black/40 flex items-center justify-center" onClick={() => setMenuOpen(false)}>
          <div className="wb-chrome rounded-xl p-3 max-w-[92vw] max-h-[80vh] overflow-y-auto wb-scroll" style={{ border: '3px solid #241e63', background: 'rgba(28,24,72,0.98)' }} onClick={e => e.stopPropagation()}>
            <div className="text-sm font-bold text-[#ffd75e] mb-2 text-center" style={{ fontFamily: 'var(--font-display)' }}>Build Menu</div>
            {BTS_SHAPES.map(shape => (
              <div key={shape} className="mb-2">
                <div className="text-[10px] text-[#9a90db] font-bold mb-1 uppercase tracking-wider">{shape}s</div>
                <div className="grid grid-cols-5 gap-1.5">
                  {BTS_PARTS.filter(p => p.shape === shape).map(p => (
                    <button key={p.id} onClick={() => choosePart(p.id)}
                      className="flex flex-col items-center p-1.5 rounded-lg border-2 transition-all"
                      style={{ borderColor: snap.selectedPartId === p.id ? '#ffd75e' : 'transparent', background: 'rgba(36,30,99,0.6)' }}>
                      <div className="w-7 h-7 rounded" style={{ background: p.color, border: '1px solid #0a0724' }} />
                      <span className="text-[8px] mt-0.5 text-[#cfc8f7] truncate w-full text-center">{p.colorName}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <div className="flex gap-2 mt-2">
              <button onClick={() => { manager.setMode('break'); setMenuOpen(false); }}
                className="flex-1 py-1.5 rounded-lg bg-[#3a1530] border-2 border-[#ff6b5e] text-[#ffb3a8] text-xs font-bold">Break Mode</button>
              <button onClick={() => setMenuOpen(false)}
                className="flex-1 py-1.5 rounded-lg bg-[#241e63] border-2 border-[#4a4288] text-white text-xs font-bold">Close</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** A tiny SVG hammer glyph for the hotbar (the real 3D model is BTS_HAMMER,
 *  kept for a future held-tool render; the hotbar uses a flat icon for size). */
function HammerIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#CCCCCC" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 4l5 5" /><path d="M3 21l9-9" />
      <rect x="13" y="2" width="9" height="6" rx="1" transform="rotate(45 17.5 5)" fill="#888" stroke="#CCCCCC" />
    </svg>
  );
}
