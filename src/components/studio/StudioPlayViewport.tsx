'use client';

/**
 * StudioPlayViewport - The unified game-play renderer.
 *
 * Renders the EXACT same scene the WeildCreate editor uses
 * (PhysicsSimulation, WeildCode engine, SkySystem, TerrainMesh,
 * PartMesh, etc.) for 1:1 editor↔game compatibility.
 *
 * The local player character + camera use a NEW, polished controller
 * that keeps the same core feel (camera fixed on character, zoom
 * in/out, camera-relative movement) but adds a bunch of game-feel
 * improvements:
 *
 *   ── Camera ──
 *   • Spring-damper follow (buttery smooth, no jitter, frame-rate independent)
 *   • Camera collision (raycasts against parts so it never clips through walls)
 *   • FOV kick on sprint (50° → 65° for a sense of speed)
 *   • Camera shake on hard landings & explosions
 *   • First-person toggle (press V) - camera zooms to head, character hidden
 *   • Subtle head bob while walking in first person
 *
 *   ── Movement ──
 *   • Velocity-based horizontal movement with momentum (not instant stop)
 *   • Air control at FULL ground speed with ground like acceleration
 *     (v1.9.4 user request: "make the walking speed when jumping the
 *     normal walking speed")
 *   • Releasing WASD mid air keeps a small fading drift that bleeds off
 *     as you fall forward; airborne walking steers a little slower than
 *     on the ground; ground release still stops almost instantly (v1.9.7)
 *   • Sprint (hold Shift) - 1.7× speed
 *   • Coyote time (100ms grace to jump after leaving a ledge)
 *   • Jump buffering (120ms - press jump early, it queues)
 *   • Squash & stretch on the character (stretch up on jump, squash on land)
 *
 *   ── Physics ──
 *   • Custom AABB resolver with shape-aware surfaces (block/sphere/cylinder/wedge)
 *   • Slope detection + sliding (steep slopes make you slide downhill)
 *   • Smooth step-up (ledges under 0.6 units are walked up, not blocked)
 *   • Ceiling clamp + wall slide (preserve tangential velocity along walls)
 *
 * The studio's PhysicsSimulation runs in parallel for unanchored parts,
 * joints, bodyMovers, and explosions.
 */

import { useRef, useEffect, useMemo, useCallback, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { useStudioStore, isPart } from '@/lib/studio-store';
import {
  PartMesh,
  PhysicsSimulation,
  TerrainMesh,
  JointVisualizer,
  ExplosionVisuals,
  NameLabels,
  ScreenMessageOverlay,
  PartRevealDriver,
  VisibilityManager,
} from '@/components/studio/Viewport3D';
import { SkySystem } from '@/components/studio/SkySystem';
import { WeildBuildCharacter, DEFAULT_AVATAR, getItemColor } from '@/components/shared/WeildBuildCharacter';
import { CharacterPartsRenderer } from '@/components/studio/CharacterPartsRenderer';
import {
  TowerSwordFightScene,
  TowerSwordFightHotbar,
  TowerSwordFightStatus,
  TowerSwordFightCrosshair,
} from '@/components/tower-sword-fight/TowerSwordFightView';
import { TowerSwordFightMusic } from '@/components/tower-sword-fight/TowerSwordFightMusic';
import {
  TowerSwordFightManager,
  TSF_PLAYER_BRIDGE,
  TSF_ARM_OVERRIDE,
  TSF_AIM,
  setTsfAimCamera,
  type TSFSnapshot,
  type TSFToolId,
} from '@/lib/tower-sword-fight';
// v7.1 pass 10: Build to Survive pre-added game.
import {
  BuildToSurviveScene,
  BuildToSurviveHud,
  useBtsSnapshot,
} from '@/components/build-to-survive/BuildToSurviveView';
import { BuildToSurviveMusic } from '@/components/build-to-survive/BuildToSurviveMusic';

// pass 13 (bug 2): render other players' held BTS tools on their fist. The
// model + rig constants live in the BTS view; we mirror the bare minimum
// here so remote players (rendered in this file) can show the tool without
// pulling the whole BTS scene graph.
import { BTS_TOOL_MODELS, type BtsToolId } from '@/data/buildToSurviveItems';
import { ARM_HEIGHT, ARM_WIDTH, ARM_GAP, TORSO_WIDTH, LEG_HEIGHT, TORSO_HEIGHT } from '@/components/shared/WeildBuildCharacter';
import {
  BuildToSurviveManager,
  BTS_PLAYER_BRIDGE,
  BTS_ARM_OVERRIDE,
} from '@/lib/build-to-survive';
import {
  onBtsServerState, onBtsLink, sendBtsAction, isBtsLinked,
} from '@/lib/bts-net';
import {
  mobileInputRef,
  type RemotePlayerData,
  type PlayerAnimState,
  PLAYER_RADIUS,
} from '@/components/app/shared';
import { lerpAngle } from '@/components/app/GameWorld';
import { maxCanvasDpr } from '@/lib/mobile';
import { loadLookSensitivity, VISUAL_SETTINGS_CHANGED, useShadowsEnabled, useRenderDistance } from '@/lib/visual-settings';
import { GameLoadingScreen } from '@/components/app/GameLoadingScreen';
import { playSound, preloadSounds } from '@/lib/sounds';
import { weildCodeEngine } from '@/lib/weildcode-engine';
import { useAuth } from '@/lib/store';
import { generateTreeBlocks } from '@/lib/terrain-v2';
import type { TreeBlock } from '@/lib/terrain-v2';
import type { PhysicsWorld } from '@/lib/game-engine/physics';
import { DEFAULT_CHARACTER_HITBOX_SIZE } from '@/lib/game-engine/physics';

// ─── v13.7: CharacterRoot movement tuning (per SECOND, not per frame) ───
// Gravity is -35 now (v13.7 - the old -9.81 was "moon-like"), so the jump
// speed is retuned to match - snappy, game-like.
// v13.9: jump raised 8.6 → 9.4 (user request "jump a little bit higher"):
// apex ≈ 9.4² / (2·35) ≈ 1.26 units (~19% higher than the old 1.06) - makes
// obby ledges a touch friendlier without turning hops floaty.
// v1.1: the tuning numbers live in lib/game-engine/character-constants.ts
// now - ONE source shared with the server-authoritative gamehost sim, so
// the client prediction and the server authority step identical math.
import {
  CHAR_WALK_SPEED, CHAR_SPRINT_MULT, CHAR_JUMP_SPEED, JUMP_COOLDOWN_SECONDS,
  JUMP_HORIZONTAL_KEEP, AIR_MOVE_FACTOR, AIR_RELEASE_DECAY, createJumpLatch,
} from '@/lib/game-engine/character-constants';
import { reportPlayerState, getSelfCorrection, sampleInterp, serverSnapshotAgeMs, REMOTE_INTERP_DELAY_MS, INTERP_GAP_CAP_MS, INTERP_TELEPORT_STUDS } from '@/lib/netcode-bridge';

// ─── 1.0.1 (user request: "jumping and walking won't shoot the character
// forward") ───
// The old code kept FULL ground walk speed through the whole jump: with
// walk 10.8 u/s, jump speed 11.5 and gravity 35, a running jump covered
// ~7 studs (~3.5 body heights!) - it felt like being launched. Now:
//   • JUMP_HORIZONTAL_KEEP - the moment a jump starts, the current
//     horizontal velocity is scaled down (a hop, not a leap)
//   • AIR_MOVE_FACTOR - while airborne, the walk input steers toward
//     AIR_MOVE_FACTOR of ground speed (0.85 since v1.9.7: slightly slower
//     than ground walking; the old 1.0 felt a touch too fast in the air)
// On landing the normal ground control takes over again at full speed.
// (JUMP_HORIZONTAL_KEEP/AIR_MOVE_FACTOR/AIR_RELEASE_DECAY also live in the
// shared constants module - see the import above.)
// v1.9.4 (user request: "make the walking speed when jumping to be the
// normal walking speed"): airborne walk input steers at FULL ground
// speed. The old 0.6 cap combined with the weak air acceleration is what
// made "jump and then walk" barely move the character.
// v1.9.7 (user: "jumping + walking is a little too fast; on the ground
// there's a small amount of friction but in the air there's none"):
// the target is now 0.85 of ground speed, so holding a direction mid air
// moves a little SLOWER than walking on the ground and the frictionless
// air no longer feels faster than the ground.

// How fast the airborne release drift fades. NOTE this number is the
// FADE RATE of the drift, not its strength: HIGHER = the drift dies
// faster = you carry less. History: 0.12 kept ~1.9 studs of carry
// through a full jump (user: too much); v1.9.5's instant stop (3.5) was
// too strict; 0.25 kept ~1 stud; v1.9.7 (user: "less drift, a slowdown
// on the trajectory") raises it to 0.4: a mid air release glides only
// ~0.6 studs and visibly bleeds off the further you fall forward.

// (PlayerAnimState - the broadcast walk/jump/dying/sprint flags - lives in
// components/app/shared.ts next to RemotePlayerData)

// ─── 1.0: keep the character's physics hitbox ROTATED WITH the character ───
// The visible rig turns toward the movement direction (playerRot), but the
// cannon body's orientation was only set ONCE at spawn. With the default
// arm-span-wide, torso-thin hitbox, walking SIDEWAYS into a cube left a
// ~0.5-stud gap: the box kept its long axis across the approach direction,
// so it touched the wall before the character's body did (front/back
// approaches matched because that axis is only torso-deep).
// fixedRotation only blocks PHYSICS torque - an explicitly set quaternion
// stays put - so we re-apply the visible yaw every frame (and keep the
// interpolation buffers in sync so nothing visually spins up).
function syncHitboxYaw(body: { quaternion: any; previousQuaternion: any; interpolatedQuaternion: any } | null, yaw: number) {
  if (!body) return;
  body.quaternion.setFromEuler(0, yaw, 0);
  body.previousQuaternion.copy(body.quaternion);
  body.interpolatedQuaternion.copy(body.quaternion);
}

// ═══════════════════════════════════════════════════════════════════
// Round 7: character hitbox debug view ("/show char-hitbox" command)
// ═══════════════════════════════════════════════════════════════════
// Draws the REAL physics collider around every character, the same PILL
// (capsule) body physics.ts addCharacterBody() builds: the feet sphere
// extended all the way to the head at the same radius (internally a stack
// of overlapping spheres; the debug view draws the exact capsule shape).
// Green = the local player (live body size + yaw from the physics world),
// cyan = remote players (default hitbox size, remotes don't broadcast a
// custom CharacterRoot size, so the default is the best approximation).
const HITBOX_DEBUG_LOCAL_COLOR = 0x22ff44;   // green, you
const HITBOX_DEBUG_REMOTE_COLOR = '#22d3ee'; // cyan , everyone else

/** Mirror of the pill math in physics.ts addCharacterBody() so the debug
 * wireframe matches the collider exactly for any hitbox size. The capsule
 * is centered on the body's center (bottom pole at -H/2, top at +H/2). */
function hitboxPillMath(size: { x: number; y: number; z: number }) {
  const H = size.y;
  const halfW = size.x / 2;
  const halfD = size.z / 2;
  const R = Math.max(0.05, Math.min(halfW, halfD, H / 2));
  const straight = Math.max(0, H - 2 * R); // cylinder section length
  return { R, straight };
}

/** Tear down + dispose an imperatively-created hitbox debug group. */
function removeHitboxDebugGroup(scene: THREE.Scene, holder: { current: THREE.Group | null }) {
  const dbg = holder.current;
  if (!dbg) return;
  scene.remove(dbg);
  dbg.traverse((o) => {
    const any = o as any;
    if (any.geometry) any.geometry.dispose();
    const mat = any.material;
    if (mat) (Array.isArray(mat) ? mat : [mat]).forEach((m: THREE.Material) => m.dispose());
  });
  holder.current = null;
}

// ─── v13.8: death = EXPLOSION into bits ───
// The old tip-over animation is gone (the user found it unsatisfying):
// when the player dies, the body instantly vanishes in a burst of body-part
// debris (real body parts flying apart + a few extra gibs), the scream
// plays 40% louder, and an explosion booms. All character animation
// (walk swing, squash/stretch, footsteps) is cancelled for the duration.
// DEATH_DURATION: time from death to respawn - long enough to watch the
// bits fly (~1.35s), short enough to keep respawn snappy.
const DEATH_DURATION = 1.35;
const SCREAM_VOLUME = 0.77; // 40% louder than v13.7's 0.55
const DEBRIS_LIFE = 1.15;   // seconds a debris bit flies before fading out

// v7.1 pass 3: scratch vector for the TSF bridge's camera-direction read
// (allocated once; getWorldDirection fills it every frame).
const _tsfCamDir = new THREE.Vector3();
// v7.1 pass 10: scratch vector for the Build to Survive bridge's camera
// direction read (same one-allocation pattern).
const _btsCamDir = new THREE.Vector3();

// ─── v6.2.6: ROBLOX-STYLE NETWORK OWNERSHIP for your own character ───
// The server-side character simulation is DISABLED (saved at
// world-runtime.legacy-player-sim.v625.ts.bak). Instead, exactly like
// Roblox's network ownership:
//   • This client IS the simulation of its own character - the FULL
//     singleplayer path (local pill body, instant input, local walls,
//     local jumps), both in singleplayer AND multiplayer.
//   • A 0.25 s state report (reportPlayerState in netcode-bridge) tells
//     the server where the character is; it relays that to everyone
//     else, who render it with buffered interpolation (sampleInterp at
//     ~300 ms). If someone lags, their character still moves smoothly
//     on every screen.
//   • The server keeps only the LIFE state: hp, the death animation
//     timer, respawn positions, teleport rules, void deaths, and the
//     light checks (a report moving > 500 studs in one period is
//     rejected). Forced positions arrive as one-shot tp flags that
//     teleport the local body (applyServerTeleport).
//   • If the server goes silent > 5 s the character keeps playing
//     locally - only the life-state ownership falls back to the classic
//     singleplayer behavior.

interface DeathBit {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  life: number;
  baseScale: THREE.Vector3; // original proportions (body parts aren't cubes)
}

// ═══════════════════════════════════════════════════════════════════
// PHYSICS - Custom AABB resolver with slope detection + rotation support
// ═══════════════════════════════════════════════════════════════════

/** A part prepared for collision detection (precomputed for performance). */
interface CollisionPart {
  id?: string;                             // part id (for WeildCode when_touched)
  px: number; py: number; pz: number;   // world position
  hw: number; hh: number; hd: number;   // half-extents
  rotY: number;                          // rotation around Y (radians)
  shapeType: string;                     // 'block' | 'sphere' | 'cylinder' | 'wedge' | ...
  /** pass 21 (camera rebuild): true = the camera's occlusion treats this
   *  part as air even though it's solid (the per-part "Camera Can Look
   *  Through" checkbox). Only the CAMERA honors it - physics and
   *  when_touched see the part normally. */
  cameraSeeThrough?: boolean;
}

// ─── v13.4 PERF: cached collision world ───
//
// The old buildCollisionParts() rebuilt a 5,801-entry array (one object per
// part) EVERY FRAME - ~6,000 allocations per frame just for collision, before
// any actual physics math. The new system:
//   - staticParts: anchored parts, rebuilt ONLY when the object list changes
//     (checked cheaply via size + a 1-second timer for rule-created parts)
//   - dynamicParts: unanchored parts, tiny list, positions read live from the
//     physics world each frame (they move!)
//   - nearParts: reused array; each frame only parts within ~10 units of the
//     player are copied in. when_touched + the camera then work on a few dozen
//     instead of thousands.
class CollisionCache {
  staticParts: CollisionPart[] = [];
  dynamicIds: string[] = [];
  private lastObjectCount = -1;
  private lastRebuildAt = 0;
  // pass 13 (rotate hitbox): the partsTransformVersion we last built for. A
  // rotation/size write bumps it, so the wrench rotate tool refreshes a block's
  // collider this frame instead of up to 1s later.
  private lastTransformVersion = -1;
  nearParts: CollisionPart[] = [];
  /** Parts that can't be walked on but CAN be touched (canCollide=false,
   *  e.g. the arena's teleport pads since pass 4). Kept separate from the
   *  collision list - the when_touched probe uses BOTH, the movement/camera
   *  systems use only the collidable set. */
  touchOnlyParts: CollisionPart[] = [];

  rebuildIfNeeded(state: ReturnType<typeof useStudioStore.getState>, physicsWorld: any, force = false) {
    const now = performance.now();
    const countChanged = state.objects.size !== this.lastObjectCount;
    const transformChanged = (state.partsTransformVersion ?? 0) !== this.lastTransformVersion;
    // Rebuild when the object count changed (part added/removed), when a part's
    // rotation/size changed (rotate tool - immediate collider refresh), or once
    // per second (catches rule-driven changes that keep the count identical).
    if (!force && !countChanged && !transformChanged && now - this.lastRebuildAt < 1000) return;
    this.lastObjectCount = state.objects.size;
    this.lastTransformVersion = state.partsTransformVersion ?? 0;
    this.lastRebuildAt = now;

    const staticParts: CollisionPart[] = [];
    const dynamicIds: string[] = [];
    const touchOnly: CollisionPart[] = [];

    state.objects.forEach((obj) => {
      if (!isPart(obj)) return;
      if (obj.isSpawnPoint) return;
      if (obj.isCharacterPart) return;
      // v1.3: the CharacterRoot marker is gone - nothing else to filter.
      if (obj.showInWorld === false) return;

      const shapeType = STUDIO_TYPE_TO_SHAPE[obj.type] || 'block';
      if (NON_SOLID.has(shapeType)) return;

      // v7.1 pass 4: non-colliding parts are not barriers, but they are
      // still TOUCHABLE (the arena's teleport pads run canCollide=false).
      // They go to the touch-only list instead of the collision list.
      if (!obj.canCollide) {
        touchOnly.push({
          id: obj.id,
          px: obj.position.x, py: obj.position.y, pz: obj.position.z,
          hw: obj.size.x / 2, hh: obj.size.y / 2, hd: obj.size.z / 2,
          rotY: obj.rotation.y * Math.PI / 180,
          shapeType,
        });
        return;
      }

      if (obj.anchored) {
        staticParts.push({
          id: obj.id,
          px: obj.position.x, py: obj.position.y, pz: obj.position.z,
          hw: obj.size.x / 2, hh: obj.size.y / 2, hd: obj.size.z / 2,
          rotY: obj.rotation.y * Math.PI / 180,
          shapeType,
          cameraSeeThrough: !!obj.cameraCanLookThrough,
        });
      } else {
        dynamicIds.push(obj.id);
      }
    });

    // Tree blocks are static collision boxes
    if (state.treeInstances.length > 0) {
      for (const tree of state.treeInstances) {
        const blocks: TreeBlock[] = generateTreeBlocks(tree);
        for (const block of blocks) {
          staticParts.push({
            px: block.position.x, py: block.position.y, pz: block.position.z,
            hw: block.size.x / 2, hh: block.size.y / 2, hd: block.size.z / 2,
            rotY: 0,
            shapeType: 'block',
          });
        }
      }
    }

    this.staticParts = staticParts;
    this.dynamicIds = dynamicIds;
    this.touchOnlyParts = touchOnly;
  }

  /** Reused output array - call each frame with the player position.
   * pass 22: `radius` follows the camera distance (default 12, up to 30
   * zoomed out). The old fixed R=10 meant that at the DEFAULT zoom the
   * wall right behind the camera point was never in this list - the
   * occlusion check saw an empty world and never retracted. */
  collectNear(px: number, py: number, pz: number, physicsWorld: any, radius = 10): CollisionPart[] {
    const near = this.nearParts;
    near.length = 0;
    const R = Math.min(40, Math.max(10, radius)); // collision interest radius around the player

    for (let i = 0; i < this.staticParts.length; i++) {
      const p = this.staticParts[i];
      if (Math.abs(p.px - px) > R + p.hw) continue;
      if (Math.abs(p.py - py) > R + p.hh) continue;
      if (Math.abs(p.pz - pz) > R + p.hd) continue;
      near.push(p);
    }

    // Dynamic (unanchored, simulated) parts: read live positions from physics
    for (const id of this.dynamicIds) {
      const body = physicsWorld?.bodies?.get(id);
      if (!body) continue;
      const hw = body.size.x / 2, hh = body.size.y / 2, hd = body.size.z / 2;
      if (Math.abs(body.position.x - px) > R + hw) continue;
      if (Math.abs(body.position.y - py) > R + hh) continue;
      if (Math.abs(body.position.z - pz) > R + hd) continue;
      near.push({
        id,
        px: body.position.x, py: body.position.y, pz: body.position.z,
        hw, hh, hd,
        rotY: body.rotation.y,
        shapeType: 'block',
        cameraSeeThrough: false, // dynamic bodies have no store flag; solid to the camera
      });
    }

    return near;
  }
}

const collisionCache = new CollisionCache();

// Non-solid shape types (triggers, not barriers)
const NON_SOLID = new Set([
  'water', 'checkpoint', 'item_pickup', 'teleporter', 'npc', 'player',
  'spawn_point', 'speed_pad',
]);

// ═══════════════════════════════════════════════════════════════════
// CAMERA COLLISION - Ray vs AABB
// ═══════════════════════════════════════════════════════════════════

function rayVsAABB(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  minX: number, minY: number, minZ: number,
  maxX: number, maxY: number, maxZ: number,
): number | null {
  let tmin = -Infinity, tmax = Infinity;
  // X
  if (Math.abs(dx) < 1e-8) {
    if (ox < minX || ox > maxX) return null;
  } else {
    const t1 = (minX - ox) / dx;
    const t2 = (maxX - ox) / dx;
    tmin = Math.max(tmin, Math.min(t1, t2));
    tmax = Math.min(tmax, Math.max(t1, t2));
  }
  // Y
  if (Math.abs(dy) < 1e-8) {
    if (oy < minY || oy > maxY) return null;
  } else {
    const t1 = (minY - oy) / dy;
    const t2 = (maxY - oy) / dy;
    tmin = Math.max(tmin, Math.min(t1, t2));
    tmax = Math.min(tmax, Math.max(t1, t2));
  }
  // Z
  if (Math.abs(dz) < 1e-8) {
    if (oz < minZ || oz > maxZ) return null;
  } else {
    const t1 = (minZ - oz) / dz;
    const t2 = (maxZ - oz) / dz;
    tmin = Math.max(tmin, Math.min(t1, t2));
    tmax = Math.min(tmax, Math.max(t1, t2));
  }
  if (tmax < tmin) return null;
  // pass 22 (origin-inside fix): tmin < 0 < tmax means the ray STARTS
  // inside the box. The old code returned tmax - the FAR face - so a cast
  // from a torso that is inside a part (low ceiling over the chest, tight
  // corridor) reported the obstruction at the far face and the camera was
  // retracted ONTO THE WRONG SIDE of that part (the "boxed in, watching
  // your character through the wall" lockout, and walls silently stopped
  // occluding). The contact is at the origin: the obstruction starts at
  // distance 0 and the camera may not extend past the anchor at all.
  if (tmin >= 0) return tmin;
  if (tmax >= 0) return 0;
  return null; // box entirely behind the origin
}

// ═══════════════════════════════════════════════════════════════════
// pass 21 CAMERA OCCLUSION - "the camera is a tiny invisible object
// connected by an invisible line to the character's torso"
// ═══════════════════════════════════════════════════════════════════
//
// The owner's model, implemented literally:
//   - The CAMERA POINT is a tiny invisible object/point in the world. It is
//     never rendered (it exists only inside this client's frame loop - no
//     mesh, no store object, nothing replicated to the server) but it has
//     "the same attributes and functions as now" (yaw/pitch/distance, the
//     worldSettings camera flags, per-part cameraCanLookThrough).
//   - An INVISIBLE LINE connects it to the character's torso (chest).
//   - "Can't look through solid objects" becomes two segment tests:
//       1. POINT: if the camera point is inside (or touches) a solid part,
//          it retracts along the line toward the torso until it is clear.
//       2. SEGMENT: if any solid part intersects the torso->camera line
//          ANYWHERE between the two (the camera "bugged beyond" a wall),
//          the camera retracts to just in front of the FIRST obstruction.
//     Retraction is along the torso->camera ray only - the camera can
//     therefore never be pushed through to the far side of a wall, which
//     is exactly what the old push-out code did (see below).
//
// WHY THE v13.10/v13.11 MACHINERY WAS REPLACED: the old approach layered a
// raycast pull-in, a "ground-ride" clamp, an inside-push (pop-to-top /
// least-penetration), an asymmetric spring and three last-resort snaps on
// top of each other. The inside-push pushed the camera along the axis of
// least penetration - which for a camera that had crossed a wall was the
// FAR face - expelling it out the wrong side; the raycast then no longer
// saw the wall (its origin was on the wrong side), so nothing pulled it
// back: the classic "boxed in, watching your character through the wall"
// lockout. Every patch added another special case; the owner asked for the
// model above instead, which has ONE rule with NO exceptions: the camera
// lives on the clear part of the torso->camera segment.
//
// Skips (parts that do NOT occlude):
//   - cameraCanLookThrough parts (the per-part "Camera Can Look Through"
//     checkbox - character parts default to true: the camera orbits its
//     own character and the body must never retract it).
//   - The one genuine floor part the player STANDS ON (top at foot level,
//     horizontally under the player): skipping ONLY that one keeps low
//     camera angles possible without making every nearby wall invisible
//     (v13.10 skipped any low-top part in a 1-unit radius - that was the
//     original boxed-in bug).

const CAM_SURFACE_MARGIN = 0.3; // retract this much short of an obstruction
// (head bob adds ~0.05 and camera shake up to ~0.15 on top of the spring
//  position - the margin keeps the final rendered point clear of the
//  surface even while those effects are active)

// pass 22 (SphereCast): the camera point is a tiny invisible OBJECT with a
// collision radius, not a zero-thickness ray - Check B sweeps the
// ANCHOR->CAMERA segment as a sphere, so a wall that merely grazes the line
// (but would clip the camera's near frame edges) still retracts it.
const CAM_SPHERE_RADIUS = 0.35;

// pass 23 (near-plane clearance): the FINAL camera placement must keep
// every wall surface comfortably in front of the render near plane
// (Canvas near = 0.01). A clearance below the near plane (the pass-22
// validation used 0.001) lets a wall face sit INSIDE the near plane, where
// the renderer clips it away - the wall turns invisible exactly there and
// you see the world through it (the owner's "look through wall corners"
// and "walk into a wall and look through it" reports). 0.06 is 6x the near
// plane and above the 0.05 step of the placement searches.
const CAM_NEAR_CLEARANCE = 0.06;

/** pass 22: does the camera sphere (center x,y,z, radius `radius`, by
 *  default the view-margin sphere CAM_SPHERE_RADIUS) sit inside (or touch
 *  the boundary of) a solid, camera-opaque part? Exact sphere-vs-OBB
 *  overlap, evaluated in the part's local frame so rotY is honored
 *  exactly (pass 21 ignored rotation and used a zero-thickness point).
 *  Pass a small radius (~0) for a pure center-inside-a-solid test. */
function pointInAnySolidPart(
  x: number, y: number, z: number,
  parts: CollisionPart[],
  radius: number = CAM_SPHERE_RADIUS,
): boolean {
  const r = radius;
  for (const part of parts) {
    if (part.cameraSeeThrough) continue;
    const c = Math.cos(part.rotY), s = Math.sin(part.rotY);
    const dx = x - part.px, dy = y - part.py, dz = z - part.pz;
    // world -> part-local (inverse Y rotation)
    const lx = dx * c - dz * s;
    const ly = dy;
    const lz = dx * s + dz * c;
    // closest point on the OBB to the sphere center, local frame
    const cx = Math.max(-part.hw, Math.min(part.hw, lx));
    const cy = Math.max(-part.hh, Math.min(part.hh, ly));
    const cz = Math.max(-part.hd, Math.min(part.hd, lz));
    const ex = lx - cx, ey = ly - cy, ez = lz - cz;
    if (ex * ex + ey * ey + ez * ez <= r * r) return true;
  }
  return false;
}

/** pass 22/23: the distance from the anchor to the FIRST camera-opaque
 *  obstruction along the normalized direction (ndx,ndy,ndz), up to
 *  maxDist, as a SPHERE SWEEP of radius CAM_SPHERE_RADIUS (Check B).
 *  Rotated parts (rotY != 0) are tested exactly, in the part's local
 *  frame. Returns maxDist when the swept segment is fully clear. This is
 *  the ONE occlusion primitive both the desired-position pull-in and the
 *  post-spring clamp use.
 *
 *  pass 23 (initial-overlap rule - real SphereCast semantics): when the
 *  cast STARTS already overlapping a part (the character pressed tight
 *  against a wall - the capsule radius is ~0.24, so the 0.35 anchor
 *  sphere overlaps the wall face while the anchor CENTER is still outside
 *  it), pass 22 reported the contact at t=0, which dragged the camera to
 *  ~0.15 from the chest from EVERY view direction (the owner's "pressed
 *  tight to a wall, no matter where you look, the camera brings you back
 *  to the character"). The contact is now direction-aware:
 *    - center path ENTERS the part anywhere (heading into the wall, or
 *      the anchor is buried inside it): contact at 0 - the camera may not
 *      extend past the body (unchanged, correct).
 *    - only the SPHERE overlaps and the path SEPARATES from the part
 *      within maxDist (looking along/away from the wall): NO contact -
 *      the wall is being un-pressed, never crossed; the camera may extend
 *      freely. */
function cameraSegmentClearDistance(
  ox: number, oy: number, oz: number,   // anchor (segment origin)
  ndx: number, ndy: number, ndz: number, // normalized segment direction
  maxDist: number,
  parts: CollisionPart[],
): number {
  const r = CAM_SPHERE_RADIUS;
  const rr = r * r;
  let clear = maxDist;
  for (const part of parts) {
    if (part.cameraSeeThrough) continue;
    const { px, py, pz, hw, hh, hd, rotY } = part;
    // ── pass 24: NO stood-on-floor exemption. The blanket skip (pass 21:
    // top at foot level AND horizontally under the player) was meant to
    // let the camera skim the ground it stands on, but it exempted the
    // WHOLE part from the sweep in EVERY direction - including steeply
    // DOWN, where the anchor->camera segment runs through the baseplate:
    // the camera glitched under the floor (the owner's "looking right
    // under the character"). The ground is now occluded like every other
    // solid. The flat skim case still works through the rule that already
    // exists: standing on the floor, the anchor center is a full stud
    // above its top face, so a nearly-horizontal segment never enters the
    // part - the pass-23 initial-overlap rule reports no contact and the
    // camera skims freely. Only a segment that actually dips INTO the
    // floor (steep down-looks) gets pulled up short of its top face. This
    // is the standard SphereCast technique (a thick raycast from the
    // anchor toward the desired camera, placed at the hit distance minus
    // a skin margin) with no "floor you may ignore" carve-out - see the
    // Unity docs note on SphereCast initial overlap.

    // ── Exact sphere sweep against this one part, in the PART's local
    // frame (undo rotY - there the part is an axis-aligned box, so the
    // point-to-box distance is three per-axis gaps; exact for any
    // rotation, no corner-AABB over-conservatism).
    const c = Math.cos(rotY), s = Math.sin(rotY);
    const ax = (ox - px) * c - (oz - pz) * s;
    const ay = oy - py;
    const az = (ox - px) * s + (oz - pz) * c;
    const adx = ndx * c - ndz * s;
    const ady = ndy;
    const adz = ndx * s + ndz * c;

    // Squared distance from the sphere center at parameter t to the local
    // AABB. Convex in t (each axis gap is convex piecewise-linear) - the
    // searches below rely on it.
    const distTo2 = (t: number) => {
      const gx = Math.max(Math.abs(ax + adx * t) - hw, 0);
      const gy = Math.max(Math.abs(ay + ady * t) - hh, 0);
      const gz = Math.max(Math.abs(az + adz * t) - hd, 0);
      return gx * gx + gy * gy + gz * gz;
    };

    const d0 = distTo2(0);
    if (d0 > rr) {
      // Clean start outside the part: a wall in the MIDDLE of the segment
      // dips the distance below r^2 even when BOTH endpoints are clear
      // (endpoint-only checks miss exactly those). Locate the valley by
      // ternary search, then bisect the monotone descent for the first
      // crossing.
      let a = 0, b = maxDist;
      for (let i = 0; i < 40; i++) {
        const m1 = a + (b - a) / 3;
        const m2 = b - (b - a) / 3;
        if (distTo2(m1) <= distTo2(m2)) b = m2; else a = m1;
      }
      const tMin = (a + b) / 2;
      if (distTo2(tMin) <= rr) {
        let l = 0, h = tMin;
        for (let i = 0; i < 40; i++) {
          const m = (l + h) / 2;
          if (distTo2(m) <= rr) h = m; else l = m;
        }
        const tHit = h;
        if (tHit < clear) clear = Math.max(0.15, tHit);
      }
      continue;
    }

    // Initial overlap (d0 <= r^2): the cast starts already touching this
    // part (the character pressed tight against a wall - the capsule
    // radius ~0.24 puts the chest 0.24 from the face while the 0.35
    // sphere overlaps it). Rule (pass 23): the contact parameter is where
    // the CENTER path enters the part - the wall face. If the center path
    // NEVER enters within maxDist (sliding along/away from the face, or
    // fully buried with the exit beyond the segment), there is NO
    // contact: pulling the camera to the chest for a wall it never
    // crosses is exactly the gluing the owner reported.
    let a = 0, b = maxDist;
    for (let i = 0; i < 40; i++) {
      const m1 = a + (b - a) / 3;
      const m2 = b - (b - a) / 3;
      if (distTo2(m1) <= distTo2(m2)) b = m2; else a = m1;
    }
    const tMin = (a + b) / 2;
    const dMin = distTo2(tMin);
    if (dMin > 1e-8) {
      // The center path never enters the part: no contact (see the note
      // above) - regardless of whether the sphere separates or stays
      // overlapped along the whole segment (a wall the segment runs
      // parallel to never crosses the line).
      continue;
    }
    // The center path enters: the contact is at the center-entry t (the
    // wall face), found on the monotone descent [0, tMin].
    {
      let l = 0, h = tMin;
      for (let i = 0; i < 40; i++) {
        const m = (l + h) / 2;
        if (distTo2(m) <= 1e-8) h = m; else l = m;
      }
      const tHit = Math.max(0.15, h);
      if (tHit < clear) clear = tHit;
    }
  }
  return clear;
}

/** pass 22/23: retract a camera point to the clear part of the
 *  anchor->camera segment. This is the whole "can't look through solid
 *  objects" rule: sphere-sweep from the anchor toward the point; if
 *  anything camera-opaque blocks the swept segment (or the camera sphere
 *  itself sits inside a solid), pull the point back to just in front of
 *  the first obstruction. The returned point is on the ray from the
 *  anchor, at least CAM_SURFACE_MARGIN short of the first blocker. */
const MIN_CAMERA_DIST = 0.6; // walk-back floor when the camera is inside a solid
function retractCameraToClearSegment(
  camX: number, camY: number, camZ: number,
  ox: number, oy: number, oz: number,   // anchor
  parts: CollisionPart[],
): { x: number; y: number; z: number } {
  const dx = camX - ox, dy = camY - oy, dz = camZ - oz;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return { x: camX, y: camY, z: camZ };
  const ndx = dx / len, ndy = dy / len, ndz = dz / len;
  // Point check first (Check A): a camera sphere sitting inside a solid
  // (it "bugged beyond" the wall - spring overshoot, teleport, rule
  // set_camera_position...) retracts along the line toward the anchor
  // until clear.
  let target = len;
  if (pointInAnySolidPart(camX, camY, camZ, parts)) {
    // Walk back along the segment toward the anchor until outside every
    // solid (any wall thickness is covered by a handful of 0.25 steps).
    let found = false;
    for (let d = len; d > MIN_CAMERA_DIST; d -= 0.25) {
      if (!pointInAnySolidPart(ox + ndx * d, oy + ndy * d, oz + ndz * d, parts)) {
        target = d;
        found = true;
        break;
      }
    }
    // pass 22 (buried anchor): the ANCHOR itself sits inside a solid (a
    // covering wall over the chest, the character clipped into geometry).
    // No clear spot exists between here and the anchor, so "retract
    // toward the character" has nowhere to land - the old code floored at
    // MIN_CAMERA_DIST, leaving the camera INSIDE the covering part for as
    // long as it takes the character to walk out (the boxed-in
    // look-through). Continue OUTWARD instead: the segment exits the
    // covering part at some point; land just short of that exit.
    if (!found) {
      for (let d = MIN_CAMERA_DIST; d < len; d += 0.1) {
        if (!pointInAnySolidPart(ox + ndx * d, oy + ndy * d, oz + ndz * d, parts)) {
          target = d;
          found = true;
          break;
        }
      }
      if (!found) target = len; // buried the whole way out (fully boxed) - the sweep floors it
    }
  }
  // Segment check (Check B): even when the endpoint is clear, anything
  // intersecting the swept anchor->camera volume means the camera is
  // beyond that part - retract to just in front of the FIRST obstruction
  // (the "touching the invisible line" rule from the owner's spec, now
  // with thickness and the pass-23 initial-overlap rule).
  const clear = cameraSegmentClearDistance(ox, oy, oz, ndx, ndy, ndz, target, parts);
  let safe: number;
  if (clear >= target) {
    // Fully clear segment - keep the point exactly where it is (NO margin
    // subtraction: the margin is clearance for a surface we're being pulled
    // IN FRONT of, not a tax on free space).
    safe = target;
  } else {
    // Obstructed: sit just in front of the FIRST blocker, margin short of
    // it. pass 23: the floor is 0.1 (was 0.15) - pressed face-on into a
    // wall, the capsule keeps the anchor ~0.24 from the face; the camera
    // at 0.1 then sits ~0.14 IN FRONT of the face, near-clear of it, with
    // the wall properly in front of the lens (no see-through, and the
    // 0.15 floor would have pushed it 0.06 PAST the face - inside the
    // wall, backfaces culled, invisible from inside: the walk-into-a-wall
    // look-through).
    safe = Math.max(0.1, clear - CAM_SURFACE_MARGIN);
  }
  // ── Final placement validation (pass 24) ──
  // Degenerate geometry (a grazing corner exit, a wall face meeting the
  // segment at a hairline angle) can still land the camera with its
  // CENTER inside a part, or with a wall surface within the RENDER NEAR
  // PLANE (near = 0.01) - a surface inside the near plane is clipped away
  // by the renderer and the wall turns invisible right there (the
  // see-through).
  //
  // pass 24 changed WHERE the rescue searches. The pass-23 rescue scanned
  // from the ANCHOR outward (first clear d from 0.02) - but with the
  // stood-on-floor exemption gone, a steep down-look lands the intended
  // spot ~0.1 above the floor top face, and that spot is what must be
  // KEPT: a from-anchor scan would walk PAST it, up to 2 studs closer to
  // the character's chest (the head/feet eat most of the segment), i.e.
  // re-glue the camera to the character exactly as the owner reported in
  // pass 23. The rescue now NUDGES AROUND the intended spot `safe` (which
  // the sweep already computed as "in front of the first blocker, margin
  // short of it" - a sound base):
  //   1. first check the intended spot's CENTER with the near clearance:
  //      if only the view-margin sphere is tight but the center is clear,
  //      KEEP the spot (a hairline gap to a face renders honestly; pulling
  //      away for it is the gluing);
  //   2. else step AWAY from the intended spot in 0.02 increments -
  //      toward the anchor FIRST (higher, away from the floor face), then
  //      outward if that fails - and take the first spot whose center is
  //      clear at the near clearance;
  //   3. else fall back to the pass-23 from-anchor tiers (fully-buried
  //      segments still need them; see the notes there).
  {
    const clearAt = (d: number, radius: number) =>
      !pointInAnySolidPart(ox + ndx * d, oy + ndy * d, oz + ndz * d, parts, radius);
    if (pointInAnySolidPart(ox + ndx * safe, oy + ndy * safe, oz + ndz * safe, parts, CAM_NEAR_CLEARANCE)) {
      if (!clearAt(safe, 0.001)) {
        // Center inside a solid at the intended spot - nudge around it.
        let placed = -1;
        // Toward the anchor first (up off the floor face, back from a wall).
        for (let step = 1; step <= 25 && placed < 0; step++) {
          const d = safe - 0.02 * step;
          if (d < 0.02) break;
          if (clearAt(d, CAM_NEAR_CLEARANCE)) { placed = d; break; }
        }
        // Still nothing - try outward (some geometries exit a thin slab
        // just past the intended spot).
        if (placed < 0) {
          for (let step = 1; step <= 25 && placed < 0; step++) {
            const d = safe + 0.02 * step;
            if (d > len) break;
            if (clearAt(d, CAM_NEAR_CLEARANCE)) { placed = d; break; }
          }
        }
        if (placed > 0) {
          safe = placed;
        } else {
          // No nudge works - fall back to the from-anchor tiers (pass 23):
          // first near-clear d, else first center-clear d, else 0.1 (fully
          // boxed; it clears the moment the character walks out).
          let nearClearD = -1;
          for (let d = 0.02; d <= len; d += 0.02) {
            if (clearAt(d, CAM_NEAR_CLEARANCE)) { nearClearD = d; break; }
          }
          if (nearClearD > 0) {
            safe = nearClearD;
          } else {
            let centerClearD = -1;
            for (let d = 0.02; d <= len; d += 0.02) {
              if (clearAt(d, 0.001)) { centerClearD = d; break; }
            }
            safe = centerClearD > 0 ? centerClearD : 0.1;
          }
        }
      }
      // else: only the view-margin sphere is tight, the center is clear -
      // keep the intended spot (see tier 1).
    }
  }
  return { x: ox + ndx * safe, y: oy + ndy * safe, z: oz + ndz * safe };
}

// ═══════════════════════════════════════════════════════════════════
// Build collision parts from the studio store + physics world
// ═══════════════════════════════════════════════════════════════════
//
// This gathers ALL collidable parts each frame:
//   - Anchored parts: read directly from the studio store (position, size, rotation)
//   - Unanchored (physics-enabled) parts: read from the studio's PhysicsWorld
//     (stored on window.__weildPhysicsWorld by PhysicsSimulation) so we get
//     their REAL-TIME positions as they fall/bounce/get pushed.
//
// Rotation is converted from degrees (studio) to radians and we only use
// the Y-axis rotation (the editor rotates parts around Y for collision).

const STUDIO_TYPE_TO_SHAPE: Record<string, string> = {
  'Block': 'block',
  'Sphere': 'sphere',
  'Cylinder': 'cylinder',
  'Wedge': 'wedge',
  'Spawn': 'spawn_point',
};

// (v13.4) buildCollisionParts was replaced by the CollisionCache class above -
// it rebuilt a full 5,801-part collision array every single frame.

// ═══════════════════════════════════════════════════════════════════
// Local player character + camera (the polished controller)
// ═══════════════════════════════════════════════════════════════════

function GamePlayerCharacter({
  onPositionUpdate,
  cameraZoomOverride,
  onCameraZoomChange,
  spawnPosition,
  animationsEnabled = true,
  showCharacterHitboxes = false,
  gameMode,
  tsfManager,
}: {
  onPositionUpdate?: (pos: [number, number, number], rot: number, anim?: PlayerAnimState) => void;
  cameraZoomOverride?: number;
  onCameraZoomChange?: (z: number) => void;
  spawnPosition: [number, number, number];
  animationsEnabled?: boolean;
  /** Round 7 "/show char-hitbox": draw the live physics collider (green). */
  showCharacterHitboxes?: boolean;
  /** v7.1: in-game mode tag (Pre-added Games). Activates the embedded
   * combat / NPC / inventory systems for 'tower-sword-fight'. */
  gameMode?: 'tower-sword-fight' | 'build-to-survive';
  /** v7.1: the shared Tower Sword Fight manager (owned by the parent).
   * Unused inside the character controller for now; reserved so future
   * tool animations (arm swing on use) can read/write it. */
  tsfManager?: TowerSwordFightManager;
}) {
  const { gl, camera, scene } = useThree();
  const avatar = useStudioStore((s) => s.avatar);

  // Testability hook: expose the play camera so E2E suites can assert the
  // camera never clips inside solid parts (the v13.10 baseplate fix).
  useEffect(() => {
    (window as any).__wbPlayCamera = camera;
    return () => { delete (window as any).__wbPlayCamera; };
  }, [camera]);

  // ─── Player state ───
  const playerPos = useRef<[number, number, number]>([...spawnPosition]);
  const playerVelX = useRef(0);  // horizontal velocity X (momentum-based)
  const playerVelZ = useRef(0);  // horizontal velocity Z
  const playerVelY = useRef(0);  // vertical velocity
  const playerRot = useRef(0);
  const isGrounded = useRef(true);
  const isJumping = useRef(false);
  const walkPhase = useRef(0);
  const keysDown = useRef<Set<string>>(new Set());
  const wasGroundedRef = useRef(true);
  const prevVelYRef = useRef(0);
  const lastFootstepTime = useRef(0);

  // ─── Coyote time + jump buffer ───
  const coyoteTimer = useRef(0);       // counts down from 0.1 when leaving ground
  const jumpBufferTimer = useRef(0);   // counts down from 0.12 when jump pressed
  // 1.0.1: jump cooldown - a second jump can't start until 0.5s after the
  // last one (Round 7: was 1s, halved per user request; still enough to stop
  // bunny-hop spam, keyboard AND mobile).
  const jumpCooldownTimer = useRef(0);

  // ─── v13.4: physics world handle + when_touched tracking ───
  // Refreshed each frame from window.__weildPhysicsWorld (set by PhysicsSimulation)
  const physicsWorldRef = useRef<any>(null);
  const touchedPartsRef = useRef<Set<string>>(new Set());

  // ─── v13.6: CharacterRoot - the character's REAL physics body ───
  // An invisible box matching the CharacterRoot PART's size (torso-wide,
  // full character height, cylinder sled at the feet), living in the same
  // cannon-es world as every part. The visible body (groupRef) follows it
  // every frame.
  const charBodyRef = useRef<ReturnType<PhysicsWorld['addCharacterBody']> | null>(null);
  const charBodyWorldRef = useRef<PhysicsWorld | null>(null);
  const lastStoreSync = useRef(0);
  // v13.7: the CharacterRoot part drives the hitbox (size + rotation + where
  // you spawn). Read once when the physics world is ready; `spawnRef` is the
  // respawn target for the whole session.
  const spawnRef = useRef<[number, number, number]>([...spawnPosition]);
  const hitboxHRef = useRef(DEFAULT_CHARACTER_HITBOX_SIZE.y);
  // v13.7: death animation state (> 0 while dying)
  const deathTimer = useRef(0);
  // v6.4: brief post-respawn immunity against the local void check. A stale
  // position read in the frames right after a respawn teleport could re-arm
  // the local void death and explode the player a SECOND time at the spawn
  // ("you die again when you respawn"). Every respawn path stamps a short
  // window in which the void check holds fire.
  const voidImmunityUntilRef = useRef(0);
  // v13.8: explosion debris bits (body parts + gibs) + shared unit geometry
  const debrisRef = useRef<DeathBit[]>([]);
  const debrisGeoRef = useRef<THREE.BoxGeometry | null>(null);

  // ─── Camera state ───
  const cameraYaw = useRef(0);
  const cameraPitch = useRef(0.5);
  const cameraDist = useRef(12);
  const cameraDistTarget = useRef(12);
  const isRightDragging = useRef(false);
  const lastMouse = useRef<[number, number]>([0, 0]);
  const firstPersonRef = useRef(false);
  const fpBlendRef = useRef(0);  // 0 = third person, 1 = first person (smooth blend)
  // v7.1 pass 8: look sensitivity multiplier (from Settings > Mobile
  // Controls). The touch + right-mouse orbit read this every event so a
  // mid-session change applies instantly. 1.0 = default feel.
  const lookSensRef = useRef(1);

  // ─── Camera smoothing (spring-damper) ───
  const camPosRef = useRef(new THREE.Vector3(spawnPosition[0] + 10, spawnPosition[1] + 8, spawnPosition[2] + 12));
  const camLookRef = useRef(new THREE.Vector3(...spawnPosition));

  // ─── Camera shake ───
  const shakeAmount = useRef(0);

  // ─── Squash & stretch ───
  const squashRef = useRef(1);  // 1 = normal, >1 = stretched tall, <1 = squashed

  // ─── FOV kick ───
  const currentFOVRef = useRef(50);

  // ─── Reusable vectors (avoid GC pressure) ───
  const _forward = useRef(new THREE.Vector3());
  const _right = useRef(new THREE.Vector3());
  const _desiredCamPos = useRef(new THREE.Vector3());
  const _desiredLook = useRef(new THREE.Vector3());
  const _dir = useRef(new THREE.Vector3());
  const _shake = useRef(new THREE.Vector3());

  const groupRef = useRef<THREE.Group>(null);
  const lastPositionBroadcast = useRef(0);
  const lastHPRef = useRef(100);  // tracks previous health for death detection
  // v7: the last rule-set speed + pendingRespawn counter we saw from the
  // authority (each is applied exactly once per change).
  const lastServerSpdRef = useRef(-1);
  const lastPendingRespawnRef = useRef(0);

  // ─── v1.1 + v6.2.6: multiplayer support ───
  // ROBLOX-STYLE NETWORK OWNERSHIP: this client IS the simulation of its
  // own character (the exact singleplayer path - local body, instant
  // input, local walls and jumps). The server only owns the LIFE state:
  //   • hp (rules modify it) -> the HUD,
  //   • the dying flag (rules + void) -> startDeath on the rising edge,
  //   • one-shot `tp` forced positions (spawn slot, respawn, teleport
  //     rules) -> the local body teleports there,
  // and it relays our 0.25 s state reports (reportPlayerState) to
  // everyone else, who interpolate between them. If the authority goes
  // silent > 5 s (relay-only legacy instances, a dead gamehost) the
  // character keeps playing locally - only the life-state ownership
  // falls back to the classic singleplayer behavior.
  const lastSelfSeqRef = useRef(0);
  const lastServerHpRef = useRef(-1);
  const selfNetRef = useRef<{
    has: boolean;               // a self entry has arrived at least once
    dying: boolean;             // the authority's death flag (latest)
    receivedAt: number;         // performance.now() of the last entry
  }>({ has: false, dying: false, receivedAt: 0 });
  const prevSelfDyingRef = useRef(false);
  // v6.2.6: the jump LATCH for the reported anim flag - exactly one
  // rising edge (the jump) and one falling edge (the landing) per hop,
  // so remote viewers never see the jump animation twice.
  const jumpLatchRef = useRef(createJumpLatch());
  // v1.3 (CharacterRoot removed): only the "root resolved" latch remains
  // (the spawn point + hitbox height are resolved once per physics world -
  // they now come from the spawnPosition prop + the default hitbox size).
  const rootResolvedRef = useRef(false);

  // ─── Round 7: hitbox debug view (/show char-hitbox) ───
  // Mirrored to a ref so the frame loop can create/remove the debug group
  // without re-subscribing; the group itself lives directly in the scene
  // (NOT inside groupRef, the visible body squashes/stretches, the collider
  // doesn't, so it must not inherit that scale).
  const showHitboxRef = useRef(false);
  useEffect(() => { showHitboxRef.current = !!showCharacterHitboxes; }, [showCharacterHitboxes]);
  const hitboxDebugRef = useRef<THREE.Group | null>(null);
  useEffect(() => {
    return () => { removeHitboxDebugGroup(scene, hitboxDebugRef); };
  }, [scene]);

  // Apply external zoom override
  useEffect(() => {
    if (cameraZoomOverride !== undefined && cameraZoomOverride > 0) {
      cameraDistTarget.current = cameraZoomOverride;
    }
  }, [cameraZoomOverride]);

  // Preload sounds
  useEffect(() => {
    preloadSounds();
  }, []);

  // v7.1 pass 8: keep lookSensRef in sync with the device setting, live.
  useEffect(() => {
    lookSensRef.current = loadLookSensitivity();
    const onChanged = () => { lookSensRef.current = loadLookSensitivity(); };
    window.addEventListener(VISUAL_SETTINGS_CHANGED, onChanged);
    return () => window.removeEventListener(VISUAL_SETTINGS_CHANGED, onChanged);
  }, []);

  // ─── Input handlers ───
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable)) {
        return;
      }
      const key = e.key.toLowerCase();
      keysDown.current.add(key);
      if (key === 'arrowup') keysDown.current.add('w');
      if (key === 'arrowdown') keysDown.current.add('s');
      if (key === 'arrowleft') keysDown.current.add('a');
      if (key === 'arrowright') keysDown.current.add('d');

      // Jump (with buffer)
      if (e.key === ' ') {
        jumpBufferTimer.current = 0.12;
        e.preventDefault();
      }

      // First-person toggle
      if (key === 'v') {
        firstPersonRef.current = !firstPersonRef.current;
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      // NOTE: no typing guard on keyup (v13.3), see Viewport3D.tsx for why.
      // Clearing a key on keyup is always safe; guarding it causes stuck keys.
      const key = e.key.toLowerCase();
      keysDown.current.delete(key);
      if (key === 'arrowup') keysDown.current.delete('w');
      if (key === 'arrowdown') keysDown.current.delete('s');
      if (key === 'arrowleft') keysDown.current.delete('a');
      if (key === 'arrowright') keysDown.current.delete('d');
    };
    const handleMouseDown = (e: MouseEvent) => {
      if (e.button === 2) {
        isRightDragging.current = true;
        lastMouse.current = [e.clientX, e.clientY];
      }
    };
    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 2) isRightDragging.current = false;
    };
    const handleMouseMove = (e: MouseEvent) => {
      if (isRightDragging.current) {
        // pass 21: with cameraCanOrbit OFF the camera stays in one place no
        // matter how much the player drags (the look-lock yaw/pitch are
        // frozen; a weildcode rule can still drive them later).
        if (useStudioStore.getState().worldSettings.cameraCanOrbit === false) {
          lastMouse.current = [e.clientX, e.clientY];
          return;
        }
        const s = 0.005 * lookSensRef.current;
        const dx = e.clientX - lastMouse.current[0];
        const dy = e.clientY - lastMouse.current[1];
        cameraYaw.current -= dx * s;
        cameraPitch.current = Math.max(-Math.PI / 2 + 0.05, Math.min(Math.PI / 2 - 0.05, cameraPitch.current + dy * s));
        lastMouse.current = [e.clientX, e.clientY];
      }
    };
    const handleWheel = (e: WheelEvent) => {
      // v2.1 SCROLL FIX: only zoom the camera when the wheel scrolls over
      // the GAME CANVAS itself. The listener lives on window, so without
      // this gate it swallowed (preventDefault) EVERY wheel event on the
      // page, including the ones meant to scroll pop-ups (the player
      // profile modal, in-game settings, the DM card...), which made those
      // unscrollable while a game was running.
      if (e.target !== canvasEl && !(e.target instanceof Node && canvasEl.contains(e.target))) return;
      e.preventDefault();
      // Scroll all the way in → enter first person
      const newDist = Math.max(2, Math.min(30, cameraDistTarget.current + e.deltaY * 0.01));
      cameraDistTarget.current = newDist;
      if (newDist <= 2.5) firstPersonRef.current = true;
      else if (newDist >= 4) firstPersonRef.current = false;
      if (onCameraZoomChange) onCameraZoomChange(Math.round(newDist * 10) / 10);
    };
    // v2.1: same gate for the context menu, right-click stays free inside
    // pop-ups (copy a username, open in new tab...) and is only suppressed
    // over the play canvas, where it used to fight the camera drag.
    const handleContextMenu = (e: MouseEvent) => {
      if (e.target !== canvasEl && !(e.target instanceof Node && canvasEl.contains(e.target as Node))) return;
      e.preventDefault();
    };

    // Touch camera + pinch zoom (v7.1 pass 8). Multi-touch aware: the
    // look finger is tracked by identifier against e.changedTouches (the
    // NEW touches on THIS canvas), so it works at the same time as the
    // on-screen joystick - which holds its own finger on a separate DOM
    // element. (The old guard used `e.touches.length === 1`, which counts
    // every finger on the document, so the joystick finger blocked the
    // camera.) A second finger on the canvas pinches to zoom and pauses
    // orbiting while both fingers are down.
    const canvasEl = gl.domElement;
    const canvasTouches = new Map<number, [number, number]>();
    let lookId: number | null = null;
    let lastLook: [number, number] = [0, 0];
    let pinchDist: number | null = null;

    const handleTouchStart = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        canvasTouches.set(t.identifier, [t.clientX, t.clientY]);
      }
      // Two fingers on the canvas => pinch-to-zoom (priority over look).
      if (canvasTouches.size >= 2) {
        lookId = null;
        const pts = [...canvasTouches.values()];
        pinchDist = Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]);
        return;
      }
      // One finger => orbit, if no look finger is claimed yet.
      if (lookId === null && canvasTouches.size === 1) {
        const first = canvasTouches.entries().next().value;
        if (first) {
          lookId = first[0] as number;
          lastLook = [first[1][0], first[1][1]];
        }
      }
    };
    const handleTouchMove = (e: TouchEvent) => {
      let moved = false;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (canvasTouches.has(t.identifier)) {
          canvasTouches.set(t.identifier, [t.clientX, t.clientY]);
          moved = true;
        }
      }
      if (!moved) return;
      // Pinch zoom with two canvas fingers.
      if (canvasTouches.size >= 2 && pinchDist !== null) {
        const pts = [...canvasTouches.values()];
        const d = Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]);
        if (d > 0 && pinchDist > 0) {
          // Fingers spreading (pinchDist < d) => zoom OUT (distance up);
          // fingers closing (pinchDist > d) => zoom IN (distance down).
          const newDist = Math.max(2, Math.min(30, cameraDistTarget.current * (pinchDist / d)));
          cameraDistTarget.current = newDist;
          if (newDist <= 2.5) firstPersonRef.current = true;
          else if (newDist >= 4) firstPersonRef.current = false;
          if (onCameraZoomChange) onCameraZoomChange(Math.round(newDist * 10) / 10);
        }
        pinchDist = d;
        return;
      }
      // Single-finger orbit (applies the user's look sensitivity).
      // pass 21: frozen when cameraCanOrbit is off (same as mouse-drag).
      if (lookId !== null && canvasTouches.has(lookId)) {
        const p = canvasTouches.get(lookId)!;
        const dx = p[0] - lastLook[0];
        const dy = p[1] - lastLook[1];
        lastLook = [p[0], p[1]];
        if (useStudioStore.getState().worldSettings.cameraCanOrbit === false) return;
        const s = 0.006 * lookSensRef.current;
        cameraYaw.current -= dx * s;
        cameraPitch.current = Math.max(-Math.PI / 2 + 0.05, Math.min(Math.PI / 2 - 0.05, cameraPitch.current + dy * s));
      }
    };
    const handleTouchEnd = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        canvasTouches.delete(e.changedTouches[i].identifier);
      }
      if (lookId !== null && !canvasTouches.has(lookId)) lookId = null;
      if (canvasTouches.size < 2) pinchDist = null;
      // A lifted pinch may leave one finger - hand it the look role so
      // the user keeps orbiting without lifting and re-touching.
      if (canvasTouches.size === 1 && lookId === null) {
        const first = canvasTouches.entries().next().value;
        if (first) {
          lookId = first[0] as number;
          lastLook = [first[1][0], first[1][1]];
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('wheel', handleWheel, { passive: false });
    window.addEventListener('contextmenu', handleContextMenu);
    if (canvasEl) {
      canvasEl.style.touchAction = 'none';
      canvasEl.addEventListener('touchstart', handleTouchStart, { passive: true });
      canvasEl.addEventListener('touchmove', handleTouchMove, { passive: true });
      canvasEl.addEventListener('touchend', handleTouchEnd, { passive: true });
    }
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('contextmenu', handleContextMenu);
      if (canvasEl) {
        canvasEl.removeEventListener('touchstart', handleTouchStart);
        canvasEl.removeEventListener('touchmove', handleTouchMove);
        canvasEl.removeEventListener('touchend', handleTouchEnd);
      }
    };
  }, [gl, onCameraZoomChange]);

  // ─── v13.8: death explosion ───
  // Spawns the body-part debris burst at the character's current position
  // and hides the (soon-invisible) body. Called from the death triggers
  // in the frame loop (void fall / health 0 / the server's dying flag).
  const startDeath = useCallback(() => {
    // v6.4 DOUBLE-DEATH FIX: idempotent. Several triggers can race a
    // single death - a local void/hp trigger and the server's dying flag
    // in the same breath, or a stale replayed flag after a link gap. The
    // FIRST call owns the explosion; every later call until the respawn
    // is ignored. You can only die once per death.
    if (deathTimer.current > 0) return;
    deathTimer.current = DEATH_DURATION;
    playerVelX.current = 0;
    playerVelZ.current = 0;
    walkPhase.current = 0;
    squashRef.current = 1;
    playSound('scream', SCREAM_VOLUME);
    playSound('explosion', 0.5);

    // Explode the ACTUAL body parts: one debris cube per character part at
    // its world position, plus a handful of small gibs for effect.
    if (!debrisGeoRef.current) debrisGeoRef.current = new THREE.BoxGeometry(1, 1, 1);
    const geo = debrisGeoRef.current;
    const rot = playerRot.current;
    const cosR = Math.cos(rot), sinR = Math.sin(rot);
    const feet = playerPos.current;
    const spawnBit = (wx: number, wy: number, wz: number, sx: number, sy: number, sz: number, color: string, boost: number) => {
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.55 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.set(sx, sy, sz);
      mesh.position.set(wx, wy, wz);
      mesh.castShadow = true;
      scene.add(mesh);
      const outward = Math.atan2(wx - feet[0], wz - feet[2]) + (Math.random() - 0.5);
      const speed = 3 + Math.random() * 4 + boost;
      const baseScale = new THREE.Vector3(sx, sy, sz);
      debrisRef.current.push({
        mesh,
        vel: new THREE.Vector3(Math.sin(outward) * speed, 3.5 + Math.random() * 4, Math.cos(outward) * speed),
        angVel: new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14),
        life: DEBRIS_LIFE,
        baseScale,
      });
    };

    const st = useStudioStore.getState();
    st.objects.forEach((obj) => {
      if (!isPart(obj) || !obj.isCharacterPart) return;
      // world position = feet + rotateY(playerRot) * local position
      const wx = feet[0] + obj.position.x * cosR + obj.position.z * sinR;
      const wy = feet[1] + obj.position.y;
      const wz = feet[2] - obj.position.x * sinR + obj.position.z * cosR;
      spawnBit(wx, wy, wz, obj.size.x, obj.size.y, obj.size.z, obj.color, 1.5);
    });
    // extra gibs
    const gibColors = ['#f8ff6d', '#CC0000', '#2196F3', '#ffffff'];
    for (let i = 0; i < 8; i++) {
      spawnBit(
        feet[0] + (Math.random() - 0.5),
        feet[1] + 0.4 + Math.random() * 1.4,
        feet[2] + (Math.random() - 0.5),
        0.12 + Math.random() * 0.16,
        0.12 + Math.random() * 0.16,
        0.12 + Math.random() * 0.16,
        gibColors[i % gibColors.length],
        0,
      );
    }
  }, [scene]);

  // pass 13 (bug 11): "Reset Character" (now in the main menu, under Settings)
  // ACTUALLY kills the player - it drops health to 0 so the full death flow
  // fires (the BTS/TSF manager's onPlayerDie, the WeildCode on_player_died
  // event, the death animation + scream, and the respawn at spawn). The old
  // handler only called startDeath(), which played the anim/sound but did not
  // run the kill rules, so it "wasn't a real kill". Idempotent - startDeath
  // no-ops if a death is already playing.
  useEffect(() => {
    const onReset = () => {
      useStudioStore.getState().setPlayState({ characterHealth: 0 });
      startDeath();
      shakeAmount.current = animationsEnabled ? 0.9 : 0;
      try { weildCodeEngine.handlePlayerDied(weildCodeEngine.getLocalUsername()); } catch { /* rules must never break play */ }
    };
    window.addEventListener("wb:reset-character", onReset);
    return () => window.removeEventListener("wb:reset-character", onReset);
  }, [startDeath, animationsEnabled]);

  // v13.8: clear any leftover debris when the character unmounts (exit play)
  useEffect(() => {
    return () => {
      debrisRef.current.forEach((b) => {
        scene.remove(b.mesh);
        (b.mesh.material as THREE.Material).dispose();
      });
      debrisRef.current = [];
    };
  }, [scene]);

  // ─── v6.2.6: apply a server-forced position to the local body ───
  // Spawn slots, respawns and teleport_player rules arrive as one-shot tp
  // flags in the self entry. The local body teleports there (no glide), the
  // camera snaps (no cross-map swoop), and the jump latch resets so the
  // reported anim state stays coherent.
  const applyServerTeleport = useCallback((target: { x: number; y: number; z: number }) => {
    const world = physicsWorldRef.current as PhysicsWorld | null;
    const body = charBodyRef.current;
    if (body && world) {
      world.teleportCharacterBody(target);
    }
    playerPos.current = [target.x, target.y, target.z];
    playerVelX.current = 0;
    playerVelY.current = 0;
    playerVelZ.current = 0;
    wasGroundedRef.current = true;
    coyoteTimer.current = 0;
    jumpBufferTimer.current = 0;
    walkPhase.current = 0;
    squashRef.current = 1;
    // v6.4: the body is now somewhere safe; give the void check a moment
    // of immunity so no stale read can re-kill us at the spawn.
    voidImmunityUntilRef.current = performance.now() + 400;
    // Snap the follow camera next to the new position (the spring-damper
    // would otherwise swoop across the map).
    camPosRef.current.set(target.x + 10, target.y + 8, target.z + 12);
    camLookRef.current.set(target.x, target.y + 1, target.z);
    useStudioStore.getState().setPlayState({
      characterPosition: { x: target.x, y: target.y, z: target.z },
      characterVelocity: { x: 0, y: 0, z: 0 },
    });
  }, []);

  // ─── Main frame loop ───
  useFrame((state, delta) => {
    const dt = Math.min(delta, 1 / 30);
    const keys = keysDown.current;

    // v13.4: refresh the physics world handle (set by PhysicsSimulation when
    // play mode started; may be null very early or after stop)
    physicsWorldRef.current = (window as any).__weildPhysicsWorld ?? null;

    // Mobile jump (with buffer)
    if (mobileInputRef.jump) {
      jumpBufferTimer.current = 0.12;
      mobileInputRef.jump = false;
    }

    // Tick timers
    coyoteTimer.current -= dt;
    jumpBufferTimer.current -= dt;
    jumpCooldownTimer.current -= dt;
    if (isGrounded.current) coyoteTimer.current = 0.1;

    // ─── v6.2.6: is the SERVER LINKED? ───
    // The local character simulation ALWAYS runs (this client owns its
    // body, Roblox-style). "Linked" only decides who owns the LIFE state
    // (death, respawn, hp, teleports): while the gamehost's snapshots are
    // fresh (it re-keyframes everyone at least every 2s, so 5s of silence
    // = the link is gone) the server's flags drive those; otherwise the
    // classic singleplayer triggers take over.
    const serverModeActive = useStudioStore.getState().netcode.mode === 'server';
    const serverLinked = serverModeActive && selfNetRef.current.has && serverSnapshotAgeMs() < 5000;

    // ─── Movement input (camera-relative) ───
    const forward = _forward.current.set(-Math.sin(cameraYaw.current), 0, -Math.cos(cameraYaw.current));
    const right = _right.current.set(-forward.z, 0, forward.x);

    let inputX = 0, inputZ = 0;
    if (keys.has('w')) { inputX += forward.x; inputZ += forward.z; }
    if (keys.has('s')) { inputX -= forward.x; inputZ -= forward.z; }
    if (keys.has('a')) { inputX -= right.x; inputZ -= right.z; }
    if (keys.has('d')) { inputX += right.x; inputZ += right.z; }

    // Mobile joystick
    const mJoyX = mobileInputRef.moveX;
    const mJoyZ = mobileInputRef.moveZ;
    if (Math.abs(mJoyX) > 0.05 || Math.abs(mJoyZ) > 0.05) {
      inputX += right.x * mJoyX + forward.x * mJoyZ;
      inputZ += right.z * mJoyX + forward.z * mJoyZ;
    }

    // Sprint (keyboard Shift OR the mobile SPRINT button)
    const sprintRequested = keys.has('shift') || mobileInputRef.sprint;
    const isSprinting = sprintRequested && (inputX !== 0 || inputZ !== 0) && isGrounded.current;
    const speedMult = sprintRequested ? CHAR_SPRINT_MULT : 1.0;

    // Normalize input direction (v13.6: speeds are per SECOND now - the old
    // per-frame units made walk speed depend on the frame rate)
    const len = Math.sqrt(inputX * inputX + inputZ * inputZ);
    const isWalking = len > 0.01;

    // ─── v6.2.6: the 0.25 s STATE REPORT (the whole player channel) ───
    // The local character IS the simulation; this just tells the server
    // where it is (the bridge throttles to PLAYER_REPORT_HZ) so it can run
    // its light checks and relay us to everyone else. The jump flag comes
    // from the latch so remote viewers see exactly one hop edge.
    // v6.2.9 VOID DOUBLE-DEATH FIX: while OUR death animation plays with
    // the server linked, the body is frozen AT THE DEATH SPOT - reporting
    // it is pure noise, and the in-flight reports landing after the
    // server's respawn used to re-arm its void check (a SECOND explosion
    // at the spawn point + another full death wait). The server drops
    // below-void reports for a grace window too; this halves the window.
    if (serverModeActive && !(deathTimer.current > 0 && serverLinked)) {
      reportPlayerState({
        x: playerPos.current[0],
        y: playerPos.current[1],
        z: playerPos.current[2],
        yaw: playerRot.current,
        walking: isWalking && isGrounded.current,
        jumping: jumpLatchRef.current.value(),
        sprint: isSprinting,
      });
    }
    jumpLatchRef.current.tick(isGrounded.current, dt);

    // Input is applied to the local body INSTANTLY below (the same code
    // as singleplayer - in multiplayer this client owns its character).
    if (isWalking) {
      // v7: set_player_speed rules write playState.characterSpeed (the
      // gamehost relays its value in the snapshot's spd field); 0 = the
      // default CHAR_WALK_SPEED. A PARAMETER for our sim, never a
      // correction - this client still owns its character.
      const ruleSpeed = useStudioStore.getState().playState.characterSpeed;
      const walkSpeed = ruleSpeed > 0 ? ruleSpeed : CHAR_WALK_SPEED;
      inputX = (inputX / len) * walkSpeed * speedMult;
      inputZ = (inputZ / len) * walkSpeed * speedMult;
    }

    // ─── Velocity-based movement with momentum + air control ───
    // v13.8: STOPPING is now ~12x snappier than accelerating on the ground.
    // The old symmetric 0.28 ramp made you glide ~2.5 studs after releasing
    // the keys - deadly on obby platforms ("you slip off!"). Acceleration
    // keeps the responsive 0.28 ramp; releasing the keys ON THE GROUND
    // still stops you in ~0.1s.
    // v1.9.4: holding a direction in the air accelerates at the SAME rate
    // as on the ground (the old weak 0.12 ramp is why "jump then walk"
    // barely moved the character).
    // v1.9.5 made the airborne release an instant stop; v1.9.6 brought
    // back a soft fading drift at AIR_RELEASE_DECAY; v1.9.7 (user: "less
    // drift, a slowdown on the trajectory") raised the fade to 0.4, so a
    // mid air release glides only ~0.6 studs and visibly slows the
    // further you fall forward. Releasing on the ground is still the
    // snappy instant stop.
    const accelLerp = isGrounded.current ? (isWalking ? 0.28 : 3.5) : (isWalking ? 0.28 : AIR_RELEASE_DECAY);
    const t = 1 - Math.exp(-accelLerp * 30 * dt); // frame-rate independent
    playerVelX.current += (inputX - playerVelX.current) * t;
    playerVelZ.current += (inputZ - playerVelZ.current) * t;

    // Character rotation toward movement
    if (isWalking) {
      const targetRot = Math.atan2(playerVelX.current, playerVelZ.current);
      playerRot.current = lerpAngle(playerRot.current, targetRot, 0.18);
      walkPhase.current += dt * 10 * speedMult;
    } else {
      // Decay walk phase quickly when stopped - combined with the amplitude
      // ramp-down in CharacterPartsRenderer, this gives a smooth stop.
      if (Math.abs(walkPhase.current) < 0.05) walkPhase.current = 0;
      else walkPhase.current *= 0.5; // fast decay so limbs settle quickly
    }

    // ─── v13.6: the character's REAL physics body ───
    // The character is a REAL body in the cannon-es world (an invisible
    // pill hitbox - see physics.ts addCharacterBody). Gravity, walls,
    // ceilings, ramps, collisions with rotated/resized parts, being pushed by
    // objects - all handled by the same physics engine as every part.
    // There is NO special ground for the player anymore: no baseplate means
    // you fall into the void, and a rotated baseplate is a real hill.
    // (Re)create the hitbox when a fresh world is ready (after staging).
    // v1.3 (CharacterRoot removed): the hitbox is the STANDARD size
    // (DEFAULT_CHARACTER_HITBOX_SIZE) and the spawn comes from the
    // spawnPosition prop (computed by findStudioSpawn: Spawn part > world
    // setting).
    const world = physicsWorldRef.current as PhysicsWorld | null;

    if (world && charBodyWorldRef.current !== world) {
      charBodyWorldRef.current = world;
      charBodyRef.current = null;
      rootResolvedRef.current = false;
    }
    // The spawn is resolved in EVERY mode (the camera height and the respawn
    // point must always exist).
    if (world && !rootResolvedRef.current && !useStudioStore.getState().loadProgress.physicsPending) {
      spawnRef.current = [spawnPosition[0], spawnPosition[1], spawnPosition[2]];
      // Mirror the pill height clamp physics.ts applies (camera height +
      // hitbox debug stay correct without a local body existing).
      hitboxHRef.current = DEFAULT_CHARACTER_HITBOX_SIZE.y;
      rootResolvedRef.current = true;
    }
    // v6.2.6: the local character body ALWAYS exists - in multiplayer this
    // client IS the simulation of its own character (Roblox-style network
    // ownership; the exact singleplayer path). The world only simulates
    // static part proxies + this one dynamic body (see Viewport3D).
    if (world && !charBodyRef.current && rootResolvedRef.current
        && !useStudioStore.getState().loadProgress.physicsPending) {
      const feet = { x: spawnRef.current[0], y: spawnRef.current[1], z: spawnRef.current[2] };
      playerPos.current = [feet.x, feet.y, feet.z];
      // v1.3: standard hitbox (no CharacterRoot part driving size/rotation).
      charBodyRef.current = world.addCharacterBody(feet);
      hitboxHRef.current = world.characterHeight;
    }
    if (!world && charBodyRef.current) {
      charBodyRef.current = null;
      charBodyWorldRef.current = null;
    }

    // Nearby parts cache - still used for when_touched + camera collision.
    // pass 22: the interest radius follows the camera distance - the
    // camera point sits cameraDist studs from the player (12 by default,
    // up to 30 zoomed out), so a fixed 10-stud list excluded the very
    // walls the occlusion check exists to see. Take max(smoothed, target)
    // so zooming out covers the DESIRED point too while the spring
    // catches up.
    collisionCache.rebuildIfNeeded(useStudioStore.getState(), world);
    const camInterestRadius = 2 + Math.max(cameraDist.current, cameraDistTarget.current);
    const collisionParts = collisionCache.collectNear(
      playerPos.current[0], playerPos.current[1] + 1, playerPos.current[2],
      world,
      camInterestRadius,
    );

    const body = charBodyRef.current;
    let grounded = false;
    let justLanded = false;
    let landedHard = false;
    let impactSpeed = 0;

    // ─── v13.7: death animation ───
    // While dying: no input control, the hitbox freezes, the visible body
    // tips over, and at the end the player respawns at the spawn point.
    const dying = deathTimer.current > 0;
    if (dying) {
      deathTimer.current -= dt;
      if (body) {
        // Freeze the hitbox in place (gravity sag between steps is negligible).
        body.velocity.set(0, 0, 0);
      }
      playerVelX.current = 0;
      playerVelZ.current = 0;
      if (deathTimer.current <= 0) {
        // Death animation finished - respawn.
        deathTimer.current = 0;
        // v6.2.6: respawn locally whenever the server is NOT linked
        // (singleplayer, relay-only legacy instances, or the link died
        // mid-session). While it IS linked, the server respawns us - the
        // dying falling edge + tp in the self-correction block snaps the
        // body there (doing it locally too would race the teleport).
        if (!serverLinked) {
          // v7: a set_spawn_point rule may have moved OUR spawn.
          const spawnOv = useStudioStore.getState().playState.spawnPointOverride;
          const home: [number, number, number] = spawnOv
            ? [spawnOv.x, spawnOv.y, spawnOv.z]
            : [...spawnRef.current];
          if (body) world!.teleportCharacterBody({ x: home[0], y: home[1], z: home[2] });
          playerPos.current = [...home];
          playerVelY.current = 0;
          // v6.4: same respawn void immunity as the server path.
          voidImmunityUntilRef.current = performance.now() + 400;
          const maxHp = useStudioStore.getState().playState.characterMaxHealth;
          useStudioStore.getState().setPlayState({
            characterHealth: maxHp,
            teleportPosition: null,
          });
        }
        walkPhase.current = 0;
        squashRef.current = 1;
      }
    }

    // ─── v7: respawn_player rules (no death - just send us home) ───
    // The engine bumps playState.pendingRespawn (solo) or the authority
    // respawns us (server, via respawn()). This is the SOLO path: teleport
    // to our (possibly rule-moved) spawn at full health.
    {
      const pendingRespawn = useStudioStore.getState().playState.pendingRespawn;
      if (pendingRespawn !== lastPendingRespawnRef.current) {
        lastPendingRespawnRef.current = pendingRespawn;
        if (deathTimer.current <= 0) {
          const spawnOv = useStudioStore.getState().playState.spawnPointOverride;
          const target = spawnOv
            ? { x: spawnOv.x, y: spawnOv.y, z: spawnOv.z }
            : { x: spawnRef.current[0], y: spawnRef.current[1], z: spawnRef.current[2] };
          applyServerTeleport(target);
          const maxHp = useStudioStore.getState().playState.characterMaxHealth;
          useStudioStore.getState().setPlayState({ characterHealth: maxHp, teleportPosition: null });
        }
      }
    }

    if (body) {
      // 1.0: rotate the hitbox with the character (see syncHitboxYaw).
      // Also exposes the live hitbox/visual yaw for E2E assertions.
      syncHitboxYaw(body, playerRot.current);
      (window as any).__wbCharHitboxYaw = playerRot.current;

      // Ground check (ray straight down, the character's own hitbox ignored)
      grounded = !dying && world!.characterGroundCheck();
      // Round 7 E2E diagnostics: live grounded flag, so the jump-cooldown
      // test can see WHY a buffered jump did (or didn't) fire.
      (window as any).__wbCharGrounded = grounded;

      // Jump (coyote time + jump buffer + 0.5s cooldown) - a real impulse on
      // the body. Disabled while the death animation plays.
      // 1.0.1: the current horizontal velocity is scaled down at jump START
      // so a running jump is a hop, not a forward launch (user request).
      // v6.2.6: the SAME impulse also sets the report latch (exactly one
      // jump rising edge per hop for the remote viewers).
      const canJump = !dying && (grounded || coyoteTimer.current > 0);
      if (jumpBufferTimer.current > 0 && canJump && jumpCooldownTimer.current <= 0) {
        body.velocity.set(
          body.velocity.x * JUMP_HORIZONTAL_KEEP,
          CHAR_JUMP_SPEED,
          body.velocity.z * JUMP_HORIZONTAL_KEEP,
        );
        coyoteTimer.current = 0;
        jumpBufferTimer.current = 0;
        jumpCooldownTimer.current = JUMP_COOLDOWN_SECONDS;
        jumpLatchRef.current.onJump();
        // E2E testability hook (same family as __wbPlayCamera): counts real
        // jumps + stamps when each fired, so the 0.5s cooldown can be
        // asserted by timing presses relative to a REAL jump.
        (window as any).__wbJumpCount = (((window as any).__wbJumpCount) || 0) + 1;
        (window as any).__wbJumpAt = performance.now();
        grounded = false;
        squashRef.current = animationsEnabled ? 1.25 : 1; // stretch up on jump
        playSound('jump', 0.4);
      }

      // Horizontal control: steer the REAL velocity toward the smoothed
      // input (playerVelX/Z above). Responsive on the ground, full control
      // in the air, but the physics solver owns the outcome, so
      // walls/ramps/pushing parts all behave physically.
      // (While dying the input stays zeroed - see above.)
      // v13.8: when there's no walk input on the ground, chase the (rapidly
      // decaying) target FAST so the body actually stops with the input -
      // this second stage used to re-add a full 0.28 ramp of slide. A hard
      // stop below 0.75 u/s kills the last bit of creep completely (a
      // crisp, exact stop - essential for precision platforming).
      // v1.9.4: airborne body steering matches the ground rate while a
      // direction is held (full speed air control).
      // v1.9.7: airborne release follows AIR_RELEASE_DECAY (the soft fade,
      // ~0.6 stud carry). Ground release stays the crisp 3.5 stop.
      const bodyLerp = grounded ? ((!isWalking || dying) ? 3.5 : 0.28) : (isWalking && !dying ? 0.28 : AIR_RELEASE_DECAY);
      const tb = 1 - Math.exp(-bodyLerp * 30 * dt); // frame-rate independent
      // 1.0.1: while AIRBORNE the walk input steers toward AIR_MOVE_FACTOR of
      // ground speed. v1.9.7: that factor is now 0.85 (user request: the
      // air walk felt faster than the ground; it now steers slightly
      // slower). A jump START still scales down the current horizontal
      // velocity (JUMP_HORIZONTAL_KEEP), so a running jump stays a hop,
      // never a launch.
      const airTarget = grounded ? 1 : AIR_MOVE_FACTOR;
      const targetVX = playerVelX.current * airTarget;
      const targetVZ = playerVelZ.current * airTarget;
      body.velocity.x += (targetVX - body.velocity.x) * tb;
      body.velocity.z += (targetVZ - body.velocity.z) * tb;
      // v1.9.6: the hard stop is GROUNDED ONLY again - mid air the soft
      // AIR_RELEASE_DECAY glide must fade on its own (a hard zero mid air
      // would visibly hitch the fade); on landing this kills any residual
      // creep in the first grounded frame.
      if (grounded && !dying && !isWalking) {
        const hSpeed = Math.hypot(body.velocity.x, body.velocity.z);
        if (hSpeed < 0.75 && hSpeed > 0) {
          body.velocity.set(0, body.velocity.y, 0);
        }
      }

      // v13.7: STANDING vs MOVING contact material. The hitbox is normally
      // frictionless (slides along walls and ramps without sticking), but
      // while standing still it swaps to a high-friction material so the
      // character PLANTS on slopes - with 3.5x stronger gravity a standing
      // character would otherwise slide downhill. Classic building game rule: you only move
      // when you push a movement key.
      world!.setCharacterStanding(grounded && !dying && !isWalking);

      // Terminal velocity clamp (v13.6 note: cannon Vec3.set is used instead
      // of direct property assignment - keep the React compiler lint happy)
      if (body.velocity.y < -50) body.velocity.set(body.velocity.x, -50, body.velocity.z);
      if (body.velocity.y > 50) body.velocity.set(body.velocity.x, 50, body.velocity.z);
      // Gravity itself is applied by the physics world step (real -35).

      // Derive the visible state from the body. v13.7 BUZZ FIX: read
      // interpolatedPosition, not position - the world steps at a FIXED 60 Hz
      // and raw `position` only updates in 1/60s quanta, which phase-beats
      // against the render frame rate and made the character stutter back
      // and forth while walking. The interpolated position is smooth.
      prevVelYRef.current = playerVelY.current;
      playerPos.current = [
        body.interpolatedPosition.x,
        body.interpolatedPosition.y - hitboxHRef.current / 2,
        body.interpolatedPosition.z,
      ];
      playerVelY.current = body.velocity.y;
      justLanded = !dying && !wasGroundedRef.current && grounded;
      if (justLanded && prevVelYRef.current < -0.3) {
        landedHard = true;
        impactSpeed = Math.abs(prevVelYRef.current);
      }
      wasGroundedRef.current = grounded;
      isGrounded.current = grounded;
      isJumping.current = !grounded && body.velocity.y > 0;
    } else {
      // Physics world still loading (big map): stand at spawn, hold state.
      playerPos.current = [...spawnPosition];
      playerVelY.current = 0;
      wasGroundedRef.current = true;
      isGrounded.current = true;
      isJumping.current = false;
    }

    // ─── v6.2.6: apply the server's LIFE state for the local player ───
    // The server owns hp, death and forced positions (spawn slot, respawn,
    // teleport rules) - it never drives the movement itself. Events fire
    // exactly once per change; there is no reconciliation because the
    // local body IS the simulation.
    const selfCorr = getSelfCorrection();
    if (selfCorr && selfCorr.seq > lastSelfSeqRef.current) {
      lastSelfSeqRef.current = selfCorr.seq;
      const s = selfNetRef.current;
      s.has = true;
      s.dying = !!selfCorr.dying;
      s.receivedAt = selfCorr.receivedAt;
      // Health is server-owned in multiplayer.
      if (selfCorr.hp !== lastServerHpRef.current) {
        lastServerHpRef.current = selfCorr.hp;
        const maxHp = useStudioStore.getState().playState.characterMaxHealth;
        useStudioStore.getState().setPlayState({
          characterHealth: Math.max(0, Math.min(maxHp, selfCorr.hp)),
        });
      }
      // v7: rule-driven walk speed (set_player_speed) - a PARAMETER from
      // the authority, never a position correction. Applied once per
      // change; our local sim keeps owning the movement itself.
      if (typeof selfCorr.spd === 'number' && selfCorr.spd !== lastServerSpdRef.current) {
        lastServerSpdRef.current = selfCorr.spd;
        useStudioStore.getState().setPlayState({ characterSpeed: selfCorr.spd });
      }
      // The authority healed/respawned mid-death (hp back above 0, dying
      // cleared): cancel the rest of the local death animation.
      if (!selfCorr.dying && selfCorr.hp > 0 && deathTimer.current > 0) {
        deathTimer.current = 0;
        walkPhase.current = 0;
        squashRef.current = 1;
      }

      // ── authority-driven EVENTS (fire exactly once per change) ──
      // A FRESH self entry in hand IS proof the authority is alive (this
      // frame's serverLinked const was captured BEFORE s.has was set, so
      // it would miss the very first entry - and its spawn-slot tp).
      if (serverModeActive) {
        const wasDying = prevSelfDyingRef.current;
        // Death straight from the authority's flag - the SAME startDeath()
        // the singleplayer death uses (debris burst, scream, explosion
        // sound, camera shake): what YOU see is what everyone sees.
        if (selfCorr.dying && !wasDying) {
          // v6.4 STALE-DEATH GUARD: after a >5 s link gap (a free-tier
          // server stall, a throttled tab, a wifi hiccup) TCP replays every
          // buffered snapshot in a burst - including a dying=true that
          // belongs to a death window the LOCAL fallback already handled
          // (the body may even have respawned already). The authority's
          // record of where that death happened is the OLD death spot,
          // nowhere near the live body in exactly that case - so when the
          // flagged position is 100+ studs away while no local death is
          // playing, skip the second explosion. The dying falling edge (and
          // its respawn tp) below still runs, so the state converges either
          // way. A genuine server death always happens where our own
          // reports put us, so real deaths never trip this.
          const sdx = selfCorr.x - playerPos.current[0];
          const sdy = selfCorr.y - playerPos.current[1];
          const sdz = selfCorr.z - playerPos.current[2];
          const staleDeath = deathTimer.current <= 0 && (sdx * sdx + sdy * sdy + sdz * sdz) > 100 * 100;
          if (!staleDeath) {
            startDeath();
            shakeAmount.current = animationsEnabled ? 0.9 : 0;
          }
        }
        // Respawn (the dying falling edge + tp): end the local death state
        // and teleport the body to the server's respawn point.
        if (!selfCorr.dying && wasDying) {
          deathTimer.current = 0;
          walkPhase.current = 0;
          squashRef.current = 1;
          const target = selfCorr.tp
            ? { x: selfCorr.tp.x, y: selfCorr.tp.y, z: selfCorr.tp.z }
            : { x: spawnRef.current[0], y: spawnRef.current[1], z: spawnRef.current[2] };
          applyServerTeleport(target);
        }
        prevSelfDyingRef.current = !!selfCorr.dying;
        // A teleport rule while alive (or the initial spawn slot arriving
        // behind the load curtain): move the local body there. The tp flag
        // rides exactly one snapshot, so this fires once per forced move.
        // v6.4: wasDying guards the respawn path - its tp was just applied
        // above (this used to teleport twice for one respawn).
        if (selfCorr.tp && !wasDying) {
          applyServerTeleport({ x: selfCorr.tp.x, y: selfCorr.tp.y, z: selfCorr.tp.z });
        }
      }
    }

    // Lazily build / tear down the green collider wireframe, then make it
    // follow the physics body exactly (center + yaw + live collider size).
    // E2E hook: window.__wbHitboxDebug mirrors the state for assertions.
    {
      if (showHitboxRef.current && !hitboxDebugRef.current && body && world) {
        const g = new THREE.Group();
        g.name = 'wb-char-hitbox-debug';
        // depthTest:false + high renderOrder = X-RAY: the pill is thinner
        // than the visible character rig, so without this the wireframe
        // would be hidden INSIDE the solid body from most camera angles.
        const pill = new THREE.Mesh(
          new THREE.CapsuleGeometry(1, 1, 6, 16),
          new THREE.MeshBasicMaterial({ color: HITBOX_DEBUG_LOCAL_COLOR, wireframe: true, transparent: true, opacity: 0.85, depthTest: false }),
        );
        pill.name = 'wb-hitbox-pill';
        pill.renderOrder = 999;
        g.add(pill);
        scene.add(g);
        hitboxDebugRef.current = g;
      } else if ((!showHitboxRef.current || !body) && hitboxDebugRef.current) {
        removeHitboxDebugGroup(scene, hitboxDebugRef);
      }
      const dbg = hitboxDebugRef.current;
      if (dbg && world && body) {
        // world.characterSize is the LIVE collider size (set when
        // addCharacterBody ran, includes a custom CharacterRoot).
        const m = hitboxPillMath(world.characterSize);
        const pill = dbg.getObjectByName('wb-hitbox-pill') as THREE.Mesh | null;
        if (pill) {
          // A capsule's radius + length are baked into its geometry (a
          // non-uniform scale would distort the hemispheres), so the geometry
          // is rebuilt when the live collider size changes instead of scaled.
          const key = `${m.R.toFixed(4)}|${m.straight.toFixed(4)}`;
          if (pill.userData.wbPillKey !== key) {
            pill.userData.wbPillKey = key;
            pill.geometry.dispose();
            pill.geometry = new THREE.CapsuleGeometry(m.R, m.straight, 6, 16);
          }
        }
        // The pill is centered exactly on the body center (no offset).
        // v6.2.3: while the authority drives the character there is no local
        // body - the debug pill follows the interpolated server state.
        if (body) {
          dbg.position.set(body.interpolatedPosition.x, body.interpolatedPosition.y, body.interpolatedPosition.z);
          dbg.quaternion.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
        } else {
          dbg.position.set(playerPos.current[0], playerPos.current[1] + hitboxHRef.current / 2, playerPos.current[2]);
          dbg.quaternion.setFromEuler(new THREE.Euler(0, playerRot.current, 0));
        }
        // E2E: expose the debug collider's geometry type (CapsuleGeometry).
        (window as any).__wbHitboxShape = pill ? pill.geometry.type : '';
      }
      (window as any).__wbHitboxDebug = !!hitboxDebugRef.current;
      if (!hitboxDebugRef.current) (window as any).__wbHitboxShape = '';
    }

    // (v13.6: terrain collision is handled by the physics world now - the
    // heightmap is a real cannon heightfield body, so the CharacterRoot
    // collides with it like any other part. The old custom "snap to the
    // terrain height" code was part of the fake-ground problem.)

    // ─── Fire WeildCode when_touched on the parts the PLAYER is touching ───
    // v13.4 FIX: the old code looped over ALL objects every frame to find the
    // character's own body parts and fired when_touched on THOSE - so rules
    // like "when the player steps on this block" (placed on world parts)
    // NEVER fired. Now we fire on the WORLD parts the player overlaps, once
    // per contact (enter fires, leave re-arms).
    // v6.2.5: while the authority is live, when_touched('player') is the
    // SERVER's call (its own touch checks fire the rules engine there);
    // `grounded`/`justLanded` are local-body flags and stay false, so this
    // whole block naturally only runs in local-prediction modes.
    if (grounded || justLanded) {
      const newlyTouched: string[] = [];
      const stillTouched = new Set<string>();
      // v7.1 pass 4: the touch probe covers BOTH the collidable parts
      // AND the touch-only ones (canCollide=false - the teleport pads).
      const touchCandidates: CollisionPart[] = [
        ...collisionParts,
        ...collisionCache.touchOnlyParts,
      ];
      for (const cp of touchCandidates) {
        const r = PLAYER_RADIUS + 0.1;
        if (Math.abs(cp.px - playerPos.current[0]) > r + cp.hw) continue;
        if (Math.abs(cp.pz - playerPos.current[2]) > r + cp.hd) continue;
        const feetY = playerPos.current[1];
        const headY = playerPos.current[1] + hitboxHRef.current;
        if (feetY > cp.py + cp.hh + 0.25) continue;
        if (headY < cp.py - cp.hh) continue;
        // Map back to the part id (stored on the collision part)
        const id = cp.id;
        if (!id) continue;
        stillTouched.add(id);
        if (!touchedPartsRef.current.has(id)) newlyTouched.push(id);
      }
      for (const id of newlyTouched) {
        // v7.1: pass the local username so the new playerNames filter
        // can match against it in Test Play. (In server-authoritative
        // multiplayer this whole block is skipped - the server fires
        // when_touched('player') itself with the touching player's
        // username as actor.)
        weildCodeEngine.handleTouch(id, 'player', weildCodeEngine.getLocalUsername());
      }
      touchedPartsRef.current = stillTouched;
    }

    // ─── Landing feedback ───
    // (Local prediction path only - the authority-driven landing squash +
    // shake fires from the server's jump-latch falling edge in the selfCorr
    // block above.)
    if (justLanded) {
      if (landedHard) {
        shakeAmount.current = animationsEnabled ? Math.min(1, impactSpeed * 2) : 0;
        squashRef.current = animationsEnabled ? 0.75 : 1; // squash on hard land
      } else {
        squashRef.current = animationsEnabled ? 0.9 : 1; // gentle squash on soft land
      }
    }

    // (v13.6: slope sliding is real physics now - the frictionless sled at
    // the feet makes the hitbox slide down steep slopes on its own.)

    // ─── Fall off world / void death ───
    // v13.7: falling into the void now KILLS you (classic building game rule): the death
    // animation + scream play, then you respawn at the spawn point. HP hits
    // 0 for the duration (the HP bar drains) and is restored on respawn.
    // v6.2.6: while the server is LINKED, void deaths are ITS call (it
    // watches the reported position, sets dying, and we startDeath on the
    // rising edge); firing locally too would double-explode the body.
    {
      const voidY = (world as any)?.voidY ?? -50;
      // v6.4: recompute liveness FRESH - the `serverLinked` const at the top
      // of the frame was captured before the self-correction block flipped
      // s.has, so the very first snapshot frame could slip past a linked
      // server and fire a LOCAL void death on top of the server's (a double
      // explosion). The post-respawn immunity window also holds fire for a
      // moment after every respawn teleport.
      const serverLinkedNow = serverModeActive && selfNetRef.current.has && serverSnapshotAgeMs() < 5000;
      if (!serverLinkedNow
        && performance.now() >= voidImmunityUntilRef.current
        && playerPos.current[1] < voidY && body && deathTimer.current <= 0) {
        useStudioStore.getState().setPlayState({ characterHealth: 0 });
        // Pass 6: tell the TSF manager about the void death - it kills
        // the player's live hook + rope (the "string doesn't decay when
        // you die" report) and ticks the DEATHS counter. It also hands
        // back a FRESH random spawn for the respawn teleport. The no-op
        // guard (it returns null while already dead) keeps a double
        // trigger from double-counting.
        {
          const m = (window as any).__tsfManager;
          if (m?.active) {
            const fresh = m.externalDeath();
            if (fresh) {
              useStudioStore.getState().setPlayState({
                spawnPointOverride: { x: fresh.x, y: fresh.y, z: fresh.z },
              });
            }
          }
        }
        startDeath();
        shakeAmount.current = animationsEnabled ? 0.7 : 0;
        // v7: a solo void death fires on_player_died (while the server is
        // linked, ITS void check fires the event for everyone).
        try { weildCodeEngine.handlePlayerDied(weildCodeEngine.getLocalUsername()); } catch { /* rules must never break play */ }
      }
    }

    // ─── Teleport handling ───
    // WeildCode rules (teleport_player, teleport_player_to_part) set
    // playState.teleportPosition to request a teleport. We pick it up here,
    // move the character hitbox to the new position, and clear the request.
    // v6.2.6: while the server is LINKED the rules run THERE (its tp flag
    // comes back through the self entry and applyServerTeleport moves the
    // body); the local request is only honored in local modes.
    {
      const tp = useStudioStore.getState().playState.teleportPosition;
      if (tp && !serverLinked) {
        if (body) world!.teleportCharacterBody({ x: tp.x, y: tp.y, z: tp.z });
        playerPos.current = [tp.x, tp.y, tp.z];
        playerVelX.current = 0;
        playerVelY.current = 0;
        playerVelZ.current = 0;
        useStudioStore.getState().setPlayState({ teleportPosition: null });
      }
    }

    // ─── Death + respawn handling ───
    // When the player's health hits 0 (kill_player or modify_player_health
    // bringing them to 0), play the death animation (tip over + scream) and
    // respawn when it ends. We use a ref to track the previous health so we
    // only trigger once per death (not every frame while HP is 0).
    // v6.2.6: while the server is LINKED, death comes from its dying flag
    // (startDeath on the rising edge in the self-correction block) -
    // firing here too would double-explode the body.
    {
      const currentHp = useStudioStore.getState().playState.characterHealth;
      // v6.4: fresh liveness here too (see the void block above).
      const serverLinkedNow = serverModeActive && selfNetRef.current.has && serverSnapshotAgeMs() < 5000;
      if (!serverLinkedNow && currentHp <= 0 && lastHPRef.current > 0 && deathTimer.current <= 0) {
        // Player just died - explode into bits, respawn when it ends
        startDeath();
        shakeAmount.current = animationsEnabled ? 0.9 : 0;
      }
      lastHPRef.current = currentHp;
    }

    // Walking/sprint for the feedback systems (always the LOCAL input -
    // this client owns its character; the same values are reported to the
    // server for everyone else).
    const effectiveWalking = isWalking;
    const effectiveSprint = isSprinting;

    // ─── Footstep sounds ───
    if (isGrounded.current && effectiveWalking && deathTimer.current <= 0) {
      const now = performance.now();
      const interval = effectiveSprint ? 280 : 400;
      if (now - lastFootstepTime.current > interval) {
        lastFootstepTime.current = now;
        playSound('walk', 0.15);
      }
    }

    // ─── Squash & stretch spring back to 1 ───
    // v13.8: cancelled while dying ("stop ANY kind of animation during death")
    if (deathTimer.current <= 0) {
      squashRef.current += (1 - squashRef.current) * (1 - Math.exp(-12 * dt));
    }

    // ─── Update character visual ───
    if (groupRef.current) {
      groupRef.current.position.set(playerPos.current[0], playerPos.current[1], playerPos.current[2]);
      groupRef.current.rotation.y = playerRot.current;

      // v7.1 pass 3: the Tower Sword Fight bridge. Written EVERY FRAME
      // (the old 4 Hz playState reads made held tools lag behind the
      // player and combat use a stale facing). The camera's world
      // direction is where the player is LOOKING - tools aim along it.
      if (gameMode === 'tower-sword-fight') {
        camera.getWorldDirection(_tsfCamDir);
        TSF_PLAYER_BRIDGE.x = playerPos.current[0];
        TSF_PLAYER_BRIDGE.y = playerPos.current[1];
        TSF_PLAYER_BRIDGE.z = playerPos.current[2];
        TSF_PLAYER_BRIDGE.bodyYaw = playerRot.current;
        TSF_PLAYER_BRIDGE.camX = _tsfCamDir.x;
        TSF_PLAYER_BRIDGE.camY = _tsfCamDir.y;
        TSF_PLAYER_BRIDGE.camZ = _tsfCamDir.z;
        TSF_PLAYER_BRIDGE.camYaw = Math.atan2(_tsfCamDir.x, _tsfCamDir.z); // +Z at 0
        TSF_PLAYER_BRIDGE.grounded = isGrounded.current;
      }
      // v7.1 pass 10: Build to Survive player bridge - same per-frame
      // transform + camera-direction write, read by the BTS manager.
      if (gameMode === 'build-to-survive') {
        camera.getWorldDirection(_btsCamDir);
        BTS_PLAYER_BRIDGE.x = playerPos.current[0];
        BTS_PLAYER_BRIDGE.y = playerPos.current[1];
        BTS_PLAYER_BRIDGE.z = playerPos.current[2];
        BTS_PLAYER_BRIDGE.bodyYaw = playerRot.current;
        BTS_PLAYER_BRIDGE.camDir = [_btsCamDir.x, _btsCamDir.y, _btsCamDir.z];
        BTS_PLAYER_BRIDGE.grounded = isGrounded.current;
      }

      // v13.8: death = explode into bits. The body is HIDDEN instantly (no
      // tip-over animation at all - everything is cancelled), the debris
      // burst flies, and the body reappears at the respawn point.
      // v6.2.6: while the server is LINKED it owns when the death ends (its
      // respawn tp) - the local 1.35s countdown can end a frame before that
      // snapshot lands, and showing the body at the death spot for that gap
      // would flash.
      const dying = deathTimer.current > 0 || (serverLinked && selfNetRef.current.dying);
      groupRef.current.visible = !dying && !firstPersonRef.current;
      groupRef.current.rotation.x = 0;
      groupRef.current.rotation.z = 0;
      const s = squashRef.current;
      groupRef.current.scale.set(2 - s, s, 2 - s);

      // Debris flight: gravity, spin, shrink-fade out at the end of life.
      if (debrisRef.current.length > 0) {
        const bits = debrisRef.current;
        for (let i = bits.length - 1; i >= 0; i--) {
          const bit = bits[i];
          bit.life -= dt;
          if (bit.life <= 0) {
            scene.remove(bit.mesh);
            (bit.mesh.material as THREE.Material).dispose();
            bits.splice(i, 1);
            continue;
          }
          bit.vel.y -= 35 * dt; // same gravity as the world
          bit.mesh.position.x += bit.vel.x * dt;
          bit.mesh.position.y += bit.vel.y * dt;
          bit.mesh.position.z += bit.vel.z * dt;
          bit.mesh.rotation.x += bit.angVel.x * dt;
          bit.mesh.rotation.y += bit.angVel.y * dt;
          bit.mesh.rotation.z += bit.angVel.z * dt;
          // proportional shrink-away in the last 0.35s (keeps body-part shapes)
          const fade = Math.max(0.001, Math.min(1, bit.life / 0.35));
          bit.mesh.scale.set(bit.baseScale.x * fade, bit.baseScale.y * fade, bit.baseScale.z * fade);
        }
      }
    }

    // ─── Broadcast position (throttled ~15Hz) ───
    // 1.0.1: the broadcast now carries the ANIMATION STATE too, so other
    // players see the same walk / jump / death animations (multiplayer
    // body-animation sync - previously only raw position was sent and
    // remote characters had no jump/death animation at all).
    const now = performance.now();
    if (onPositionUpdate && now - lastPositionBroadcast.current > 66) {
      lastPositionBroadcast.current = now;
      onPositionUpdate(playerPos.current, playerRot.current, {
        walking: effectiveWalking && !dying && isGrounded.current,
        jumping: isJumping.current,
        dying,
        sprint: effectiveSprint,
      });
    }

    // ─── v13.6: throttled store sync (~4Hz) ───
    // Keeps playState.characterPosition near-current for the physics sleep
    // range (centered on the player, not the spawn) and WeildCode rules,
    // without per-frame store writes. v6.2.6: the local body is always the
    // simulation, so these are the real velocities in every mode.
    if (now - lastStoreSync.current > 250) {
      lastStoreSync.current = now;
      useStudioStore.getState().setPlayState({
        characterPosition: { x: playerPos.current[0], y: playerPos.current[1], z: playerPos.current[2] },
        characterVelocity: { x: playerVelX.current, y: playerVelY.current, z: playerVelZ.current },
        isGrounded: isGrounded.current,
      });
    }

    // ═══════════════════════════════════════════════════════════════
    // CAMERA - spring-damper follow + collision + shake + FOV kick
    // ═══════════════════════════════════════════════════════════════

    // Blend first-person toggle
    const fpTarget = firstPersonRef.current ? 1 : 0;
    fpBlendRef.current += (fpTarget - fpBlendRef.current) * (1 - Math.exp(-10 * dt));

    // Character center (look target). v13.7: scales with the CharacterRoot
    // hitbox height, so a resized character keeps a correctly-placed camera.
    const charH = hitboxHRef.current;
    const charX = playerPos.current[0];
    const charY = playerPos.current[1] + charH * 0.6; // chest height
    const charZ = playerPos.current[2];

    // Smooth zoom (spring toward target distance)
    cameraDist.current += (cameraDistTarget.current - cameraDist.current) * (1 - Math.exp(-10 * dt));

    // Compute desired camera position (third person)
    const sinYaw = Math.sin(cameraYaw.current);
    const cosYaw = Math.cos(cameraYaw.current);
    const cosPitch = Math.cos(cameraPitch.current);
    const sinPitch = Math.sin(cameraPitch.current);
    const thirdDist = cameraDist.current;

    // First-person: camera at head, looking forward (head height follows
    // the hitbox - works for resized characters too)
    const headY = playerPos.current[1] + charH - 0.2;
    const fpForwardX = -sinYaw * cosPitch;
    const fpForwardY = sinPitch;
    const fpForwardZ = -cosYaw * cosPitch;

    // Desired cam pos (blended)
    const tpX = charX + thirdDist * sinYaw * cosPitch;
    const tpY = charY + thirdDist * sinPitch;
    const tpZ = charZ + thirdDist * cosYaw * cosPitch;

    const fpX = charX + fpForwardX * 0.3;
    const fpY = headY + fpForwardY * 0.3;
    const fpZ = charZ + fpForwardZ * 0.3;

    const blend = fpBlendRef.current;
    const desiredX = tpX * (1 - blend) + fpX * blend;
    const desiredY = tpY * (1 - blend) + fpY * blend;
    const desiredZ = tpZ * (1 - blend) + fpZ * blend;

    _desiredCamPos.current.set(desiredX, desiredY, desiredZ);

    // ─── pass 21 camera rebuild ───
    // The camera is a tiny invisible point on an invisible line to the
    // torso; "can't look through solid objects" = the torso->camera segment
    // must be clear (see retractCameraToClearSegment). The worldSettings
    // flags (cameraFollowCharacter / cameraCharacterLookLock /
    // cameraCanOrbit / cameraCanLookThroughObjects) all default to the
    // classic behaviour, so existing worlds are unchanged.
    const camFlags = useStudioStore.getState().worldSettings;
    const cameraFollow = camFlags.cameraFollowCharacter !== false;
    const cameraLookLock = camFlags.cameraCharacterLookLock !== false;
    const cameraOcclusion = camFlags.cameraCanLookThroughObjects !== false;
    // pass 23: occlusion runs in FIRST PERSON too (the pass-21/22 code
    // gated it to blend < 0.5, so in FP there was NO occlusion at all).
    // The FP camera point sits 0.3 in front of the head; when the
    // character presses into a wall face-on, that point is INSIDE the
    // wall and, with nothing checking it, the wall renders invisible from
    // inside it (the owner's "in first person and pressing into a wall
    // makes it so you can look through that wall"). The same chest-anchored
    // retract covers it: the segment chest->fp-point crosses the wall
    // face, so the point pulls back to just in front of it.
    {
      const feetY = playerPos.current[1];
      if (cameraOcclusion) {
        // Retract the DESIRED point onto the clear part of the segment: if
        // the point itself is inside a solid, or any solid touches the
        // invisible torso->camera line, pull it back to just in front of
        // the first obstruction (never pushed through to a far side).
        const desiredRetracted = retractCameraToClearSegment(
          _desiredCamPos.current.x, _desiredCamPos.current.y, _desiredCamPos.current.z,
          charX, charY, charZ,
          collisionParts,
        );
        _desiredCamPos.current.set(desiredRetracted.x, desiredRetracted.y, desiredRetracted.z);
      }
    }

    // ─── Spring-damper toward desired position (smooth, no jitter) ───
    // ASYMMETRIC (kept from v13.11 - it was the one part of the old
    // machinery that worked): fast when an obstruction pulls the camera in
    // (it never lingers inside a wall), gentle when extending back out (no
    // whip). With cameraFollow off the camera ignores the character
    // entirely: it stays where it is (a rule can still drive it via the
    // placeholder camera_position/camera_yaw actions the owner will wire).
    {
      if (cameraFollow) {
        const curDistToChar = Math.hypot(
          camPosRef.current.x - charX,
          camPosRef.current.y - charY,
          camPosRef.current.z - charZ,
        );
        const desDistToChar = Math.hypot(
          _desiredCamPos.current.x - charX,
          _desiredCamPos.current.y - charY,
          _desiredCamPos.current.z - charZ,
        );
        const pulling = desDistToChar < curDistToChar - 0.001;
        const springT = pulling ? 1 - Math.exp(-40 * dt) : 1 - Math.exp(-18 * dt);
        camPosRef.current.lerp(_desiredCamPos.current, springT);
      }
    }

    if (cameraFollow) {
      const feetY = playerPos.current[1];

      // THE GUARANTEE (pass 21): the camera may never END a frame beyond
      // an obstruction on its own line from the torso. The spring can jump
      // a whole wall in one frame; instead of pushing the camera out along
      // some other axis (the old inside-push, which expelled it through the
      // FAR side and caused the boxed-in lockout), retract it along the
      // torso->camera ray to the provably-clear segment. One rule, no
      // exceptions, both point-in-solid and segment-intersection cases.
      // pass 23: no blend gate - the guarantee holds in first person too.
      if (cameraOcclusion) {
        const retracted = retractCameraToClearSegment(
          camPosRef.current.x, camPosRef.current.y, camPosRef.current.z,
          charX, charY, charZ,
          collisionParts,
        );
        camPosRef.current.set(retracted.x, retracted.y, retracted.z);
      }
    }

    // ─── Look target (blend third-person look at char, first-person look forward) ───
    // pass 21: with cameraCharacterLookLock OFF the camera does NOT track
    // the character - it keeps whatever aim it had (free-look; the owner's
    // placeholder camera_yaw / camera_pitch rules will drive cutscene pans
    // later). The look target then simply stays where it is.
    if (cameraLookLock) {
      const tpLookY = charY;
      const fpLookX = charX + fpForwardX * 5;
      const fpLookY = headY + fpForwardY * 5;
      const fpLookZ = charZ + fpForwardZ * 5;
      _desiredLook.current.set(
        charX * (1 - blend) + fpLookX * blend,
        tpLookY * (1 - blend) + fpLookY * blend,
        charZ * (1 - blend) + fpLookZ * blend,
      );
      camLookRef.current.lerp(_desiredLook.current, 1 - Math.exp(-20 * dt));
    }

    // ─── Head bob in first person ───
    let bobX = 0, bobY = 0;
    if (animationsEnabled && blend > 0.1 && effectiveWalking && isGrounded.current) {
      const bobPhase = walkPhase.current * 0.5;
      bobX = Math.cos(bobPhase) * 0.03;
      bobY = Math.abs(Math.sin(bobPhase)) * 0.05;
    }

    // ─── Camera shake (decays exponentially) ───
    if (shakeAmount.current > 0.01) {
      const sx = (Math.random() - 0.5) * shakeAmount.current * 0.3;
      const sy = (Math.random() - 0.5) * shakeAmount.current * 0.3;
      const sz = (Math.random() - 0.5) * shakeAmount.current * 0.3;
      _shake.current.set(sx, sy, sz);
      shakeAmount.current *= Math.exp(-6 * dt);
    } else {
      _shake.current.set(0, 0, 0);
    }

    // ─── Apply to camera ───
    camera.position.set(
      camPosRef.current.x + _shake.current.x + bobX,
      camPosRef.current.y + _shake.current.y + bobY,
      camPosRef.current.z + _shake.current.z,
    );
    camera.lookAt(
      camLookRef.current.x + _shake.current.x * 0.3,
      camLookRef.current.y + _shake.current.y * 0.3,
      camLookRef.current.z + _shake.current.z * 0.3,
    );

    // ─── FOV kick on sprint (keyboard Shift or mobile SPRINT) ───
    const targetFOV = animationsEnabled && effectiveSprint && effectiveWalking ? 65 : 50;
    currentFOVRef.current += (targetFOV - currentFOVRef.current) * (1 - Math.exp(-6 * dt));
    if ((camera as THREE.PerspectiveCamera).fov !== currentFOVRef.current) {
      (camera as THREE.PerspectiveCamera).fov = currentFOVRef.current;
      (camera as THREE.PerspectiveCamera).updateProjectionMatrix();
    }
  });

  return (
    <group ref={groupRef}>
      <CharacterPartsRenderer
        position={[0, 0, 0]}
        rotationY={0}
        walkPhaseRef={walkPhase}
        isJumpingRef={isJumping}
        playMode={true}
        rightArmRotationRef={gameMode === 'tower-sword-fight' ? TSF_ARM_OVERRIDE : gameMode === 'build-to-survive' ? BTS_ARM_OVERRIDE : undefined}
      />
    </group>
  );
}

// ═══════════════════════════════════════════════════════════════════
// Remote players (multiplayer)
// ═══════════════════════════════════════════════════════════════════

/** 1.0.1: per-socketId live movement feed (see the MULTIPLAYER LAG FIX in
 * GamePlayer). Remote characters subscribe on mount and receive
 * position/rotation/anim/hp pushes WITHOUT any React re-render.
 * v6.2.6: `tp` marks a server-forced position (spawn slot, respawn,
 * teleport rule) - the interpolation buffer snaps to it instead of
 * gliding across the map. */
export type RemoteUpdateSubscriber = (socketId: string, cb: (d: {
  position: [number, number, number]; rotation: number[]; anim?: RemotePlayerData["anim"]; hp?: number; tp?: boolean;
}) => void) => () => void;

function RemotePlayers({
  players,
  chatBubbles,
  subscribeRemoteUpdates,
  showHitbox,
  showHpBar,
}: {
  players: RemotePlayerData[];
  chatBubbles: Record<string, string>;
  subscribeRemoteUpdates?: RemoteUpdateSubscriber;
  /** Round 7 "/show char-hitbox": draw each remote's collider (cyan). */
  showHitbox?: boolean;
  /** v6.2.2: render the small HP bar above each remote's head. */
  showHpBar?: boolean;
}) {
  return (
    <>
      {players.map((p) => (
        <RemotePlayerCharacter key={p.socketId} player={p} chatBubble={chatBubbles[p.socketId]} subscribeRemoteUpdates={subscribeRemoteUpdates} showHitbox={showHitbox} showHpBar={showHpBar} />
      ))}
    </>
  );
}

// ─── 1.0.1: remote death debris (the "explode into bits" burst) ───
// Mirrors the LOCAL startDeath() explosion so observers see the same thing
// when another player dies: the body vanishes in a burst of body-part
// debris + gibs, then reappears at the respawn point.
const REMOTE_DEBRIS_LIFE = 1.15;
const REMOTE_DEATH_DURATION = 1.35;
interface RemoteDeathBit {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  life: number;
  baseScale: THREE.Vector3;
}

// pass 13 (bug 2): the BTS tool a REMOTE player holds, glued to their right
// fist (the same Roblox-style raised-arm hold the local player uses). The
// parent group already carries the remote's position + yaw, so this just
// mounts the model at the right-shoulder and tilts it forward (ARM_HOLD).
const REMOTE_ARM_HOLD = -Math.PI / 2;
// A stable ref whose value is the raised-arm hold angle; passed to
// WeildBuildCharacter so a remote holding a BTS tool raises its right arm.
const REMOTE_TOOL_ARM_REF = { current: REMOTE_ARM_HOLD as number | null };
function RemoteBtsHeldTool({ tool }: { tool: BtsToolId }) {
  const fistRef = useRef<THREE.Group>(null);
  const model = BTS_TOOL_MODELS[tool];
  const scale = model.handScale ?? 1;
  // Right-arm shoulder pivot matches WeildBuildCharacter's right arm (right = -X).
  const shoulderX = -(TORSO_WIDTH / 2 + ARM_WIDTH / 2 + ARM_GAP);
  const shoulderY = LEG_HEIGHT + TORSO_HEIGHT;
  const handLen = ARM_HEIGHT - 0.08;
  const theta = REMOTE_ARM_HOLD;
  useFrame(() => {
    const fg = fistRef.current;
    if (!fg) return;
    // Fist position for the raised-arm hold (mirrors tsfFistLocal).
    fg.position.set(shoulderX, shoulderY - handLen * Math.cos(theta), -handLen * Math.sin(theta));
    fg.rotation.x = theta + Math.PI / 2;
  });
  return (
    <group ref={fistRef}>
      <group scale={[scale, scale, scale]}>
        {model.parts.map((part) => (
          <mesh key={part.name} position={part.pos} castShadow>
            <boxGeometry args={part.size} />
            <meshStandardMaterial color={part.color} roughness={0.55} metalness={0.15} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

function RemotePlayerCharacter({
  player,
  chatBubble,
  subscribeRemoteUpdates,
  showHitbox,
  showHpBar,
}: {
  player: RemotePlayerData;
  chatBubble?: string;
  subscribeRemoteUpdates?: RemoteUpdateSubscriber;
  /** Round 7: cyan collider wireframe (default hitbox size). */
  showHitbox?: boolean;
  /** v6.2.2: small HP bar above the head (fed by the live subscription). */
  showHpBar?: boolean;
}) {
  const { scene, camera } = useThree();
  const groupRef = useRef<THREE.Group>(null);
  const walkPhaseRef = useRef(0);
  const isJumpingRef = useRef(false);
  // pass 15 (user request): only OTHER players get distance-culled - the
  // LOCAL player's body is exempt (handled in VisibilityManager). Subscribe
  // to the live setting so a slider change applies without a remount.
  const renderDistance = useRenderDistance();
  const renderDistanceSqRef = useRef(renderDistance * renderDistance);
  useEffect(() => { renderDistanceSqRef.current = renderDistance * renderDistance; }, [renderDistance]);

  // v6.2.5: TRUE buffered interpolation. Every network push lands in a
  // timestamped buffer; the frame loop samples it at now -
  // REMOTE_INTERP_DELAY_MS and linearly interpolates between the two
  // surrounding samples. The old exponential chase (12/s toward the latest
  // target) fought the snapshot cadence and produced a subtle speed
  // sawtooth; sampling a fixed delay behind a 30 Hz stream is smooth by
  // construction, no matter the arrival jitter.
  const interpBuf = useRef<Array<{ t: number; x: number; y: number; z: number; yaw: number }>>([]);

  // Smooth-interpolation target (the LATEST push - kept for the death
  // respawn snap + the legacy anim fallback below).
  const targetPos = useRef(new THREE.Vector3(...player.position));
  const targetRotY = useRef(player.rotation[1] || 0);

  // Fallback movement inference (only used when the anim state is missing,
  // e.g. an older game host that doesn't broadcast animation state yet).
  const prevPosRef = useRef<[number, number, number]>([...player.position] as [number, number, number]);
  const lastMoveTimeRef = useRef(0);

  // Remote death animation state
  const dyingRef = useRef(false);
  const deathTimerRef = useRef(0);
  const debrisRef = useRef<RemoteDeathBit[]>([]);
  const debrisGeoRef = useRef<THREE.BoxGeometry | null>(null);

  // ─── Round 7: hitbox debug geometry (/show char-hitbox) ───
  // Remote players don't broadcast a custom CharacterRoot size, so their
  // collider is drawn at the DEFAULT hitbox size (the approximation used
  // everywhere a remote's exact hitbox is unknowable client-side).
  const hitboxMath = useMemo(() => hitboxPillMath(DEFAULT_CHARACTER_HITBOX_SIZE), []);

  // ── v6.2.2: remote HP (for the bar above the head) ──
  // hp arrives with the ~15 Hz subscription pushes; the bar's inner div is
  // nudged directly from useFrame (no React re-render), exactly like the
  // movement refs.
  const hpRef = useRef<number>(player.hp ?? -1);
  const hpFillRef = useRef<HTMLDivElement | null>(null);
  const lastHpPctRef = useRef<number>(-1);

  // New position/rotation/anim/hp arrived from the server. 1.0.1: these now
  // arrive EITHER through the live subscription (no re-render - the normal
  // ~15Hz movement path) or through the player prop (join / full players
  // snapshot / late mount). Both funnel into the same refs.
  const animRef = useRef(player.anim);
  const btsToolRef = useRef<'hammer' | 'pickaxe' | 'wrench' | null | undefined>(player.btsTool);
  const applyRemoteUpdate = useCallback((d: {
    position: [number, number, number] | number[]; rotation: number[]; anim?: RemotePlayerData["anim"]; hp?: number; tp?: boolean; btsTool?: 'hammer' | 'pickaxe' | 'wrench' | null;
  }) => {
    // v6.2.6: append to the interpolation buffer. A time gap larger than
    // the cap (the player went idle - delta snapshots skip unchanged
    // players - or a packet hole) drops the stale samples so the render
    // picks up the FRESH position instead of creeping between two distant
    // points; a teleport-class distance or a server tp flag (respawn /
    // teleport rule / spawn slot) clears it to snap immediately.
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const prev = interpBuf.current[interpBuf.current.length - 1];
    if (prev) {
      const dxT = d.position[0] - prev.x, dyT = d.position[1] - prev.y, dzT = d.position[2] - prev.z;
      if (
        d.tp ||
        now - prev.t > INTERP_GAP_CAP_MS ||
        dxT * dxT + dyT * dyT + dzT * dzT > INTERP_TELEPORT_STUDS * INTERP_TELEPORT_STUDS
      ) {
        interpBuf.current = [];
      }
    }
    interpBuf.current.push({
      t: now,
      x: d.position[0], y: d.position[1], z: d.position[2],
      yaw: d.rotation?.[1] || 0,
    });
    if (interpBuf.current.length > 48) interpBuf.current.splice(0, interpBuf.current.length - 48);

    targetPos.current.set(d.position[0], d.position[1], d.position[2]);
    targetRotY.current = d.rotation?.[1] || 0;
    if (d.anim) animRef.current = d.anim;
    if (typeof d.hp === 'number') hpRef.current = d.hp;
    // pass 13 (bug 2): the held BTS tool rides the snapshot so we render it on
    // this remote player's fist (null = none, undefined = unchanged).
    if (d.btsTool !== undefined) btsToolRef.current = d.btsTool;

    // ── Remote death transitions (moved here from the old prop effect):
    // explode into bits when anim.dying turns on, snap-clean on respawn ──
    const wantsDeath = d.anim?.dying === true;
    if (wantsDeath && !dyingRef.current) startRemoteDeathRef.current?.();
    if (!wantsDeath && dyingRef.current) {
      clearRemoteDeathRef.current?.();
      if (groupRef.current) {
        groupRef.current.position.set(d.position[0], d.position[1], d.position[2]);
      }
      targetPos.current.set(d.position[0], d.position[1], d.position[2]);
      prevPosRef.current = [d.position[0], d.position[1], d.position[2]] as [number, number, number];
    }
  }, []);

  // Live movement feed: ~15Hz pushes straight into refs - NO re-render.
  useEffect(() => {
    if (!subscribeRemoteUpdates) return;
    return subscribeRemoteUpdates(player.socketId, applyRemoteUpdate);
  }, [subscribeRemoteUpdates, player.socketId, applyRemoteUpdate]);

  // pass 13 (bug 2): the held BTS tool, polled from the ref into React state
  // so the held-tool mount swaps when it changes. Only Build to Survive sends
  // btsTool; everywhere else it stays undefined and nothing renders.
  const [btsTool, setBtsTool] = useState<'hammer' | 'pickaxe' | 'wrench' | null | undefined>(player.btsTool);
  useEffect(() => {
    let last = btsToolRef.current;
    const iv = setInterval(() => {
      if (btsToolRef.current !== last) { last = btsToolRef.current; setBtsTool(last); }
    }, 120);
    return () => clearInterval(iv);
  }, []);

  // Prop-driven updates (join snapshot / late mount) go through the same path
  useEffect(() => {
    applyRemoteUpdate({ position: player.position, rotation: player.rotation, anim: player.anim, btsTool: player.btsTool });
  }, [player.position[0], player.position[1], player.position[2], player.rotation[1], player.anim, player.btsTool, applyRemoteUpdate]);

  // ── Remote death: explode into bits when anim.dying turns on ──
  // Uses the avatar's own colors (skin / shirt / pants) so the debris
  // matches the character that just died.
  // 1.0.1: exposed through startRemoteDeathRef so applyRemoteUpdate (which
  // runs outside the React render cycle) can trigger the transitions too.
  const startRemoteDeathRef = useRef<(() => void) | null>(null);
  const clearRemoteDeathRef = useRef<(() => void) | null>(null);
  const startRemoteDeath = useCallback(() => {
    dyingRef.current = true;
    deathTimerRef.current = REMOTE_DEATH_DURATION;
    // v6.2.3: the same audio the dying player hears for themselves
    // (startDeath) - so a death sounds identical for everyone in the room
    // instead of exploding in silence for the observers.
    playSound('scream', SCREAM_VOLUME);
    playSound('explosion', 0.5);
    if (!debrisGeoRef.current) debrisGeoRef.current = new THREE.BoxGeometry(1, 1, 1);
    const geo = debrisGeoRef.current;
    const feet = groupRef.current?.position ?? new THREE.Vector3(...player.position);
    const av = player.avatar || DEFAULT_AVATAR;
    const skinColor = av.skin || '#f8ff6d';
    const shirtColor = av.shirt ? getItemColor(av.shirt) : skinColor;
    const pantsColor = av.left_leg ? getItemColor(av.left_leg) : skinColor;
    // Body-part-ish bits (head/torso/limbs) + small gibs, colored to match
    const bits: Array<[number, number, number, string]> = [
      [0.5, 0.5, 0.5, skinColor],   // head
      [0.7, 0.8, 0.45, shirtColor], // torso
      [0.35, 0.8, 0.4, skinColor],  // arm
      [0.35, 0.8, 0.4, skinColor],  // arm
      [0.35, 0.7, 0.4, pantsColor], // leg
      [0.35, 0.7, 0.4, pantsColor], // leg
      [0.14, 0.14, 0.14, skinColor],
      [0.14, 0.14, 0.14, shirtColor],
      [0.14, 0.14, 0.14, pantsColor],
      [0.14, 0.14, 0.14, skinColor],
    ];
    for (const [sx, sy, sz, color] of bits) {
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.55 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.set(sx, sy, sz);
      mesh.position.set(feet.x + (Math.random() - 0.5) * 0.6, feet.y + 0.3 + Math.random() * 1.4, feet.z + (Math.random() - 0.5) * 0.6);
      mesh.castShadow = true;
      scene.add(mesh);
      const outward = Math.random() * Math.PI * 2;
      const speed = 3 + Math.random() * 4;
      debrisRef.current.push({
        mesh,
        vel: new THREE.Vector3(Math.sin(outward) * speed, 3.5 + Math.random() * 4, Math.cos(outward) * speed),
        angVel: new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14),
        life: REMOTE_DEBRIS_LIFE,
        baseScale: new THREE.Vector3(sx, sy, sz),
      });
    }
  }, [scene, player.avatar, player.position]);
  startRemoteDeathRef.current = startRemoteDeath;

  const clearRemoteDeath = useCallback(() => {
    dyingRef.current = false;
    deathTimerRef.current = 0;
    debrisRef.current.forEach((b) => {
      scene.remove(b.mesh);
      (b.mesh.material as THREE.Material).dispose();
    });
    debrisRef.current = [];
  }, [scene]);
  clearRemoteDeathRef.current = clearRemoteDeath;

  // Clean up debris on unmount (also drops the live-update subscription)
  useEffect(() => {
    return () => { clearRemoteDeath(); debrisGeoRef.current?.dispose(); debrisGeoRef.current = null; };
  }, [clearRemoteDeath]);

  useFrame((_, delta) => {
    const g = groupRef.current;
    if (!g) return;

    // ── Position: TRUE interpolation from the timestamped buffer ──
    // Render at a fixed delay behind arrival; holes and teleports hold
    // then snap (see sampleInterp). Falls back to the old exponential
    // chase only if the buffer is somehow empty (first frame).
    const sample = sampleInterp(
      interpBuf.current,
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - REMOTE_INTERP_DELAY_MS,
      INTERP_GAP_CAP_MS,
      INTERP_TELEPORT_STUDS,
    );
    if (sample) {
      // Never streak across the map (teleport snaps land here as a jump).
      if (g.position.distanceTo(targetPos.current) > 20) {
        g.position.copy(targetPos.current);
      } else {
        g.position.set(sample.x, sample.y, sample.z);
      }
      g.rotation.y = sample.yaw;
    } else {
      if (g.position.distanceTo(targetPos.current) > 20) {
        g.position.copy(targetPos.current);
      } else {
        g.position.lerp(targetPos.current, 1 - Math.exp(-12 * delta));
      }
      const diff = targetRotY.current - g.rotation.y;
      const wrapped = Math.atan2(Math.sin(diff), Math.cos(diff));
      g.rotation.y += wrapped * Math.min(1, delta * 12);
    }

    // ── Walk / jump animation state ──
    // Prefer the broadcast anim state (server v1.4.5+, fed by the live
    // subscription); fall back to inferring movement from position deltas
    // for older hosts.
    const anim = animRef.current;
    let walking: boolean;
    if (anim && typeof anim.walking === 'boolean') {
      walking = anim.walking;
    } else {
      const prev = prevPosRef.current;
      const cur = targetPos.current;
      const dx = cur.x - prev[0];
      const dz = cur.z - prev[2];
      const moved = Math.hypot(dx, dz) > 0.01;
      if (moved) lastMoveTimeRef.current = performance.now();
      walking = moved || performance.now() - lastMoveTimeRef.current < 300;
      prevPosRef.current = [cur.x, cur.y, cur.z];
    }

    // Jump pose straight from the broadcast flag (no more "character shot
    // upwards with no animation" - observers see the same jump pose).
    isJumpingRef.current = anim?.jumping === true && !dyingRef.current;

    if (walking && !isJumpingRef.current && !dyingRef.current) {
      walkPhaseRef.current += delta * (anim?.sprint ? 17 : 10);
    } else if (!walking || isJumpingRef.current || dyingRef.current) {
      if (Math.abs(walkPhaseRef.current) < 0.05) walkPhaseRef.current = 0;
      else walkPhaseRef.current *= 0.85;
    }

    // ── Death: hide the body while the debris flies, respawn after ──
    // ── pass 15: also hide the whole rig when the remote player is beyond
    //    the render distance (only OTHER players cull - the local player's
    //    body is exempt in VisibilityManager). A dying remote stays hidden
    //    by the death branch; a living remote is hidden only by distance. ──
    const feet = g.position;
    const rdx = feet.x - camera.position.x;
    const rdy = feet.y - camera.position.y;
    const rdz = feet.z - camera.position.z;
    const remoteFar = (rdx * rdx + rdy * rdy + rdz * rdz) > renderDistanceSqRef.current;

    if (dyingRef.current) {
      deathTimerRef.current -= delta;
      g.visible = false;
      if (deathTimerRef.current <= 0) {
        // Safety net: server stopped sending dying (or lagged) - restore
        clearRemoteDeath();
        g.visible = !remoteFar;
      }
    } else {
      g.visible = !remoteFar;
    }

    // ── v6.2.2: HP bar fill (direct DOM nudge, zero re-renders) ──
    if (showHpBar && hpFillRef.current) {
      const maxHp = useStudioStore.getState().playState.characterMaxHealth || 100;
      const pct = Math.max(0, Math.min(100, Math.round((hpRef.current < 0 ? maxHp : hpRef.current) / maxHp * 100)));
      if (pct !== lastHpPctRef.current) {
        lastHpPctRef.current = pct;
        hpFillRef.current.style.width = `${pct}%`;
        // Same color steps as the corner HUD bar.
        hpFillRef.current.style.background = pct > 60 ? '#22c55e' : pct > 30 ? '#eab308' : '#ef4444';
      }
    }

    // Debris flight: gravity, spin, shrink-fade (mirrors the local version)
    const bits = debrisRef.current;
    for (let i = bits.length - 1; i >= 0; i--) {
      const bit = bits[i];
      bit.life -= delta;
      if (bit.life <= 0) {
        scene.remove(bit.mesh);
        (bit.mesh.material as THREE.Material).dispose();
        bits.splice(i, 1);
        continue;
      }
      bit.vel.y -= 35 * delta;
      bit.mesh.position.x += bit.vel.x * delta;
      bit.mesh.position.y += bit.vel.y * delta;
      bit.mesh.position.z += bit.vel.z * delta;
      bit.mesh.rotation.x += bit.angVel.x * delta;
      bit.mesh.rotation.y += bit.angVel.y * delta;
      bit.mesh.rotation.z += bit.angVel.z * delta;
      const fade = Math.max(0.001, Math.min(1, bit.life / 0.35));
      bit.mesh.scale.set(bit.baseScale.x * fade, bit.baseScale.y * fade, bit.baseScale.z * fade);
    }
  });

  return (
    <group ref={groupRef} position={player.position} rotation={[0, player.rotation[1] || 0, 0]}>
      <WeildBuildCharacter
        avatar={player.avatar || DEFAULT_AVATAR}
        animate
        walkPhaseRef={walkPhaseRef}
        isJumpingRef={isJumpingRef}
        // pass 13 (bug 2): raise the right arm to hold the tool when this
        // remote is holding a BTS tool (mirrors the local player's hold).
        rightArmRotationRef={btsTool ? REMOTE_TOOL_ARM_REF : undefined}
      />
      {/* pass 13 (bug 2): the held BTS tool on a remote player's fist. */}
      {btsTool && <RemoteBtsHeldTool tool={btsTool} />}
      {/* Round 7 /show char-hitbox: the remote collider (cyan), a child of
          the feet-positioned group, so it inherits position + yaw. The pill
          spans the full default hitbox height, centered at its middle. */}
      {showHitbox && (
        <group position={[0, DEFAULT_CHARACTER_HITBOX_SIZE.y / 2, 0]}>
          {/* depthTest:false + renderOrder = x-ray (the pill is thinner
              than the visible rig - see the local debug block above). */}
          <mesh renderOrder={999}>
            <capsuleGeometry args={[hitboxMath.R, hitboxMath.straight, 6, 16]} />
            <meshBasicMaterial color={HITBOX_DEBUG_REMOTE_COLOR} wireframe transparent opacity={0.85} depthTest={false} />
          </mesh>
        </group>
      )}
      <Html position={[0, 2.4, 0]} center distanceFactor={10} style={{ pointerEvents: 'none' }}>
        <div
          style={{
            background: 'rgba(0,0,0,0.7)',
            color: '#fff',
            padding: '2px 8px',
            borderRadius: '6px',
            fontSize: '12px',
            whiteSpace: 'nowrap',
            userSelect: 'none',
            fontFamily: 'Inter, sans-serif',
          }}
        >
          {player.username}
        </div>
      </Html>
      {/* v6.2.2: the HP bar above the head (between the head and the
          name tag). Small, dark, with the same green/amber/red steps the
          corner HUD uses. The fill width is nudged from useFrame. */}
      {showHpBar && (
        <Html position={[0, 2.06, 0]} center distanceFactor={10} style={{ pointerEvents: 'none' }}>
          <div
            style={{
              width: '54px',
              height: '7px',
              background: 'rgba(0,0,0,0.55)',
              border: '1px solid rgba(255,255,255,0.35)',
              borderRadius: '4px',
              padding: '1px',
              boxSizing: 'border-box',
              overflow: 'hidden',
            }}
          >
            <div
              ref={hpFillRef}
              style={{
                height: '100%',
                width: '100%',
                borderRadius: '2.5px',
                background: '#22c55e',
                transition: 'width 0.2s ease, background-color 0.2s ease',
              }}
            />
          </div>
        </Html>
      )}
      {chatBubble && (
        <Html position={[0, 3.0, 0]} center distanceFactor={10} style={{ pointerEvents: 'none' }}>
          {/* 1.0.1 CHAT BUBBLE WIDTH FIX: drei's <Html> mounts its content
              inside a zero-width absolutely-positioned wrapper, so a normal
              (shrink-to-fit) div collapses to ONE CHARACTER per row ("h / e /
              l / l / o"). width:'max-content' makes the bubble take its
              natural text width, capped by maxWidth - short messages are one
              straight line, long ones wrap at 220px. */}
          <div
            style={{
              background: 'rgba(255,255,255,0.95)',
              color: '#000',
              padding: '4px 10px',
              borderRadius: '12px',
              fontSize: '13px',
              width: 'max-content',
              maxWidth: '220px',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
              fontFamily: 'Inter, sans-serif',
            }}
          >
            {chatBubble}
          </div>
        </Html>
      )}
    </group>
  );
}

// ═══════════════════════════════════════════════════════════════════
// v7.1 pass 7: TSF click-aim bridge.
// The bazooka + grappling hook fire toward the world point under the
// cursor (not the screen-center crosshair). Converting a screen click to
// a world aim needs the live R3F camera + the canvas DOM element, both of
// which only exist INSIDE the Canvas (useThree). This component runs in
// the Canvas, grabs them once on mount, and hands them to the manager via
// the TSF_AIM singleton so the OUT-of-Canvas mousedown listener (which
// calls playerUseTool) can build the click NDC and raycast through it.
// ═══════════════════════════════════════════════════════════════════
function TsfAimSync() {
  const { camera, gl } = useThree();
  useEffect(() => {
    setTsfAimCamera(camera, gl.domElement);
    return () => setTsfAimCamera(null, null);
  }, [camera, gl]);
  return null;
}

// ═══════════════════════════════════════════════════════════════════
// Play Scene
// ═══════════════════════════════════════════════════════════════════

function PlayScene({
  onPositionUpdate,
  remotePlayers,
  chatBubbles,
  subscribeRemoteUpdates,
  cameraZoomOverride,
  onCameraZoomChange,
  spawnPosition,
  animationsEnabled,
  showCharacterHitboxes,
  showRemoteHpBars,
  gameMode,
  tsfManager,
}: {
  onPositionUpdate?: (pos: [number, number, number], rot: number, anim?: PlayerAnimState) => void;
  remotePlayers: RemotePlayerData[];
  chatBubbles: Record<string, string>;
  subscribeRemoteUpdates?: RemoteUpdateSubscriber;
  cameraZoomOverride?: number;
  onCameraZoomChange?: (z: number) => void;
  spawnPosition: [number, number, number];
  animationsEnabled: boolean;
  /** Round 7 "/show char-hitbox": collider wireframes on every character. */
  showCharacterHitboxes?: boolean;
  /** v6.2.2: floating HP bars over remote players' heads. */
  showRemoteHpBars?: boolean;
  /** v7.1: in-game mode tag (Pre-added Games). 'tower-sword-fight'
   * activates the embedded combat / NPC / inventory systems. */
  gameMode?: 'tower-sword-fight' | 'build-to-survive';
  /** v7.1: the shared Tower Sword Fight manager instance (owned by the
   * parent so the in-Canvas scene + out-of-Canvas HUD share it). */
  tsfManager?: TowerSwordFightManager;
}) {
  const objects = useStudioStore((s) => s.objects);
  // v13.4: progressive mount for big maps + distance culling during play
  const partRevealLimit = useStudioStore((s) => s.partRevealLimit);

  const parts = useMemo(() => {
    const result: Array<{ id: string }> = [];
    objects.forEach((obj) => {
      if (!isPart(obj)) return;
      // Character parts are rendered by CharacterPartsRenderer, NOT here.
      // If we don't filter them, they appear as a "ghost character" at origin.
      if (obj.isCharacterPart) return;
      // v1.3: the CharacterRoot marker is gone.
      // Hidden parts (showInWorld=false) don't render in play mode
      if (obj.showInWorld === false) return;
      result.push({ id: obj.id });
    });
    return result;
  }, [objects]);

  const visibleParts = useMemo(
    () => (partRevealLimit === Infinity ? parts : parts.slice(0, partRevealLimit)),
    [parts, partRevealLimit],
  );

  return (
    <>
      {/* v13.6: sky follows the camera in play mode - you can never walk
          out of the skybox sphere, and clouds/sun/moon stay around you */}
      <SkySystem followCamera />

      {/* v13.4: batch-mount big projects + distance cull far parts */}
      <PartRevealDriver />
      <VisibilityManager />

      <group>
        {visibleParts.map((p) => (
          <PartMesh key={p.id} partId={p.id} isSelected={false} isGroupModeHighlighted={false} />
        ))}
      </group>

      <TerrainMesh />

      {/* Physics for unanchored parts, joints, bodyMovers, explosions */}
      <PhysicsSimulation orbitControlsRef={{ current: null } as any} />

      {/* Local player character + camera (polished controller) */}
      <GamePlayerCharacter
        onPositionUpdate={onPositionUpdate}
        cameraZoomOverride={cameraZoomOverride}
        onCameraZoomChange={onCameraZoomChange}
        spawnPosition={spawnPosition}
        animationsEnabled={animationsEnabled}
        showCharacterHitboxes={showCharacterHitboxes}
        gameMode={gameMode}
        tsfManager={tsfManager ?? undefined}
      />

      <RemotePlayers players={remotePlayers} chatBubbles={chatBubbles} subscribeRemoteUpdates={subscribeRemoteUpdates} showHitbox={showCharacterHitboxes} showHpBar={showRemoteHpBars} />

      {/* v7.1: Tower Sword Fight embedded game mode. Renders NPCs +
          the player's held sword. Inert (null) when gameMode is off so
          normal user-built games are completely unaffected. */}
      {gameMode === 'tower-sword-fight' && tsfManager && (
        <>
          <TsfAimSync />
          <TowerSwordFightScene active manager={tsfManager} />
        </>
      )}

      {/* v7.1 pass 10: Build to Survive embedded game mode. Renders the
          zombies, the 7 disaster visuals, and the placement ghost. The
          manager instance is stashed on window.__btsManager by the parent
          export, read here so it doesn't need prop threading through
          PlayScene. Inert when gameMode is off. */}
      {gameMode === 'build-to-survive' && (() => {
        const m = (window as any).__btsManager as BuildToSurviveManager | null;
        return m ? <BuildToSurviveScene active manager={m} /> : null;
      })()}

      <JointVisualizer />
      <ExplosionVisuals />
      <NameLabels />
    </>
  );
}

// ═══════════════════════════════════════════════════════════════════
// Main export
// ═══════════════════════════════════════════════════════════════════

export interface StudioPlayViewportProps {
  onPositionUpdate?: (pos: [number, number, number], rot: number, anim?: PlayerAnimState) => void;
  remotePlayers?: RemotePlayerData[];
  /** 1.0.1: live per-player movement feed (multiplayer lag fix - see
   * GamePlayer). Position/anim updates reach remote characters without
   * re-rendering the React tree. */
  subscribeRemoteUpdates?: RemoteUpdateSubscriber;
  chatBubbles?: Record<string, string>;
  cameraZoomOverride?: number;
  onCameraZoomChange?: (z: number) => void;
  onHPChange?: (hp: number, max: number) => void;
  gameVolume?: number;
  spawnPosition?: [number, number, number];
  /** When false, disables camera shake, squash & stretch, FOV kick, head bob. */
  animationsEnabled?: boolean;
  /** 1.0.1: title on the game loading screen (defaults to "world"). */
  loadingTitle?: string;
  /** 1.0.1: subtitle ("By <creator>") on the loading screen. */
  loadingSubtitle?: string;
  /** v6.2.4: small status line on the loading screen (e.g. the multiplayer
   * connection progress) - the connect starts the moment the curtain
   * appears, and this tells the player it is happening. */
  loadingStatus?: string;
  /** v6.2.7: gate the loading curtain on the multiplayer join handshake.
   * False keeps the curtain up ("until the player fully loads the server")
   * - GamePlayer passes it true once the server is connected, the roster
   * + the player's own entry have arrived, and the live world state was
   * synced (or skipped on a fresh instance). Defaults to true (singleplayer
   * / Test Play / solo fallback never wait on a server). */
  serverReady?: boolean;
  /** Round 7 admin command "/show char-hitbox": draw the physics collider
   * (box + sled sphere) around every character, green for the local
   * player, cyan for remotes. */
  showCharacterHitboxes?: boolean;
  /** v6.2.2: show a small HP bar above every OTHER player's head in
   * multiplayer (user setting; your own HP stays in the corner HUD). */
  showRemoteHpBars?: boolean;
  /** v2.1: the loading curtain's X button, quit the game BEFORE it
   * finishes loading (a stuck/slow server, or you changed your mind).
   * The parent's exit path unmounts the player, which leaves the
   * instance and closes the socket, the player leaves completely. */
  onQuitLoading?: () => void;
  /** v7.1: an in-game mode tag for Pre-added Games. When set, the play
   * viewport activates the matching embedded game system. Currently only
   * 'tower-sword-fight' is supported (combat + NPCs + inventory + teams).
   * Undefined = plain world, no special behavior. */
  gameMode?: 'tower-sword-fight' | 'build-to-survive';
}

export function StudioPlayViewport({
  onPositionUpdate,
  remotePlayers = [],
  subscribeRemoteUpdates,
  chatBubbles = {},
  cameraZoomOverride,
  onCameraZoomChange,
  onHPChange,
  gameVolume,
  spawnPosition = [0, 3, 0],
  animationsEnabled = true,
  loadingTitle,
  loadingSubtitle,
  loadingStatus,
  serverReady = true,
  showCharacterHitboxes = false,
  showRemoteHpBars = true,
  onQuitLoading,
  gameMode,
}: StudioPlayViewportProps) {
  // ─── Wire the HP bar to the real play state ───
  // The HP bar in GamePlayer reads from onHPChange(hp, max). Previously this
  // was hardcoded to (100, 100) - so the bar always showed full even when
  // WeildCode rules (modify_player_health, kill_player, heal_player) changed
  // the player's health. Now we subscribe to playState.characterHealth and
  // characterMaxHealth from the studio store and report the real values.
  const characterHealth = useStudioStore((s) => s.playState.characterHealth);
  const characterMaxHealth = useStudioStore((s) => s.playState.characterMaxHealth);
  // v7: our username powers the rules engine ($(username), "this player"
  // targeting and the solo damage/died events).
  const { user: authUser } = useAuth();
  useEffect(() => {
    try { weildCodeEngine.setLocalUsername(authUser?.username); } catch { /* ignore */ }
    // pass 11: the BTS manager uses the same username for the plot-claim labels.
    try { btsManagerRef.current?.setLocalUsername(authUser?.username || 'You'); } catch { /* ignore */ }
  }, [authUser?.username]);
  useEffect(() => {
    if (onHPChange) onHPChange(characterHealth, characterMaxHealth);
  }, [onHPChange, characterHealth, characterMaxHealth]);

  // v7.1: Tower Sword Fight. The manager is owned HERE (the export) so
  // the in-Canvas <PlayScene> (NPCs + player sword) and the out-of-Canvas
  // HUD (hotbar + team badge) + the use-tool input all share one instance.
  // Only created when gameMode is 'tower-sword-fight'; otherwise the ref
  // stays null and every TSF hook/component is inert.
  const tsfActive = gameMode === 'tower-sword-fight';
  const tsfManagerRef = useRef<TowerSwordFightManager | null>(null);
  if (tsfActive && tsfManagerRef.current === null) {
    tsfManagerRef.current = new TowerSwordFightManager();
    // Debug/live-test handle (matches __weildPhysicsWorld's pattern).
    (window as any).__tsfManager = tsfManagerRef.current;
  }

  // v7.1 pass 10: Build to Survive. Same ownership pattern as TSF: the
  // manager is created here and stashed on window.__btsManager so the
  // in-Canvas scene (PlayScene) + this HUD share one instance without
  // threading it through PlayScene's props.
  const btsActive = gameMode === 'build-to-survive';
  const btsManagerRef = useRef<BuildToSurviveManager | null>(null);
  if (btsActive && btsManagerRef.current === null) {
    btsManagerRef.current = new BuildToSurviveManager();
    (window as any).__btsManager = btsManagerRef.current;
  }
  // Snapshot for the out-of-Canvas HUD (polled at 10 Hz inside the hook).
  const btsSnap = useBtsSnapshot(btsActive, btsManagerRef.current);

  // Snapshot for the HUD (mirrors the in-Canvas hook's rev-bumped state).
  const [tsfSnap, setTsfSnap] = useState<TSFSnapshot | null>(null);
  useEffect(() => {
    if (!tsfActive) { setTsfSnap(null); return; }
    const m = tsfManagerRef.current;
    if (!m) return;
    // Poll the manager's last snapshot (written by SnapshotSync inside the
    // Canvas) at ~10 Hz for the HUD. Cheap: it's a ref read + a shallow
    // compare on rev.
    let lastRev = -1;
    const iv = setInterval(() => {
      const s = (m as any)._lastSnap as TSFSnapshot | undefined;
      if (s && s.rev !== lastRev) { lastRev = s.rev; setTsfSnap(s); }
    }, 100);
    return () => clearInterval(iv);
  }, [tsfActive]);
  // Stop the manager on unmount (exit the game) so a fresh session starts clean.
  useEffect(() => {
    return () => {
      tsfManagerRef.current?.stop();
      delete (window as any).__tsfManager;
    };
  }, []);
  const tsfManager = tsfManagerRef.current;
  // Tool selection callback for the hotbar + number keys. Declared
  // BEFORE the input-handler effect that uses it.
  const tsfSelectTool = useCallback((tool: TSFToolId | null) => {
    tsfManagerRef.current?.selectTool(tool);
  }, []);
  // Wire the manager's player callbacks to the studio store: NPC damage
  // to the player writes through to characterHealth (the corner HP bar
  // reads it), death picks a RANDOM spawn point (pass 4: no teams) and
  // points the existing respawn flow at it, and the initial spawn does
  // the same (findSpawnPosition alone would always land the player at
  // the arena's first Spawn part).
  useEffect(() => {
    if (!tsfActive || !tsfManager) return;
    tsfManager.onPlayerHurt((hp, _max) => {
      useStudioStore.getState().setPlayState({ characterHealth: Math.max(0, hp) });
    });
    tsfManager.onPlayerDie(() => {
      if (!tsfManager.active) return;
      // The existing GamePlayerCharacter flow watches characterHealth;
      // it plays the death animation + respawns. Revive NOW (inside the
      // manager) and set spawnPointOverride to a RANDOM spawn so the
      // existing respawn lands the player there.
      tsfManager.respawnPlayerEarly();
      const spawn = tsfManager.getRandomRespawn();
      useStudioStore.getState().setPlayState({
        characterHealth: 0,
        spawnPointOverride: { x: spawn.x, y: spawn.y, z: spawn.z },
      });
    });
    // Initial spawn: wait for the LAZY start (the arena's Spawn parts
    // must be in the store before the spawns resolve). Then teleport
    // ONCE at a RANDOM spawn. Pass 6: this used to re-roll a DIFFERENT
    // random spawn every 100ms for ~3s "until the body exists" - the
    // player was dragged across the map through all four spawns on
    // entering the game (the owner's report). Now the point is rolled
    // ONCE (on the first active tick - the spawns array is empty before
    // the lazy start, so it can't be rolled earlier) and only the
    // DELIVERY retries; the retry stops once the teleport lands.
    let spawn: { x: number; y: number; z: number } | null = null;
    let tries = 0;
    const iv = setInterval(() => {
      if (!tsfManager.active) return; // lazy start hasn't happened yet
      // Roll ONCE, the first time the manager is live.
      if (!spawn) spawn = tsfManager.getRandomRespawn();
      tries++;
      const world = (window as any).__weildPhysicsWorld;
      // Body exists: deliver the teleport and stop.
      if (world?.characterBody) {
        useStudioStore.getState().setPlayState({
          teleportPosition: { x: spawn.x, y: spawn.y, z: spawn.z },
          spawnPointOverride: { x: spawn.x, y: spawn.y, z: spawn.z },
        });
        clearInterval(iv);
        return;
      }
      // No body yet (world still loading): hold the point ready so the
      // world's spawn uses it the moment it exists. Retry ~3s total.
      useStudioStore.getState().setPlayState({
        spawnPointOverride: { x: spawn.x, y: spawn.y, z: spawn.z },
      });
      if (tries > 30) clearInterval(iv); // ~3s at 100ms
    }, 100);
    return () => clearInterval(iv);
  }, [tsfActive, tsfManager]);

  // v7.1 pass 10: Build to Survive player callbacks (hurt + die) + sim
  // start. Mirrors the TSF effect above: damage writes characterHealth so
  // the existing death animation fires; on death, revive inside the
  // manager + point the respawn flow at the player's plot (or map spawn).
  useEffect(() => {
    if (!btsActive || !btsManagerRef.current) return;
    const m = btsManagerRef.current;
    m.onPlayerHurt((hp, _max) => {
      useStudioStore.getState().setPlayState({ characterHealth: Math.max(0, hp) });
    });
    m.onPlayerDie(() => {
      if (!m.active) return;
      m.revivePlayer();
      const s = m.getRespawnPoint();
      useStudioStore.getState().setPlayState({
        characterHealth: 0,
        spawnPointOverride: { x: s[0], y: s[1], z: s[2] },
      });
    });
    // Wire the sound sink (the manager calls playSoundCb for place/break/
    // zombie/disaster cues) + start the build phase now callbacks are live.
    m.setPlaySound((name, vol) => { void playSound(name, vol); });
    // pass 12 (fix 3): multiplayer. While a gamehost session is live the
    // manager runs from the server's bts:state snapshots and forwards
    // place/break/rotate/claim requests (see lib/bts-net). Test Play and
    // offline sessions stay on the full local simulation.
    const unsubState = onBtsServerState((s) => m.applyServerState(s));
    const unsubLink = onBtsLink((linked) => m.setNetwork(linked ? sendBtsAction : null));
    m.setNetwork(isBtsLinked() ? sendBtsAction : null);
    m.tryStart();
    return () => {
      unsubState();
      unsubLink();
      m.setNetwork(null);
      m.stop();
      delete (window as any).__btsManager;
    };
  }, [btsActive]);

  // Use-tool input: E key + left mouse click in the world (pass 4: the
  // rope-slide hold is GONE - the button always fires the tool).
  useEffect(() => {
    if (!tsfActive || !tsfManager) return;
    const isTyping = (e: Event) => {
      const t = e.target as HTMLElement | null;
      return !!t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e) || e.repeat) return;
      if (e.key === 'e' || e.key === 'E') {
        // v7.1 pass 7: the E key has no click position, so the bazooka +
        // hook fall back to the camera view direction (playerUseTool's
        // null default). Clicks pass a real NDC below.
        tsfManager.playerUseTool(null);
        return;
      }
      // Number keys select tools (1-5).
      const n = parseInt(e.key, 10);
      if (n >= 1 && n <= 5) {
        tsfSelectTool((['sword', 'bomb', 'bazooka', 'staff', 'hook'] as const)[n - 1]);
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      // Left click in the play canvas. Ignore clicks on HUD elements
      // (buttons, inputs) - they have their own handlers.
      if (e.button !== 0) return;
      const t = e.target as HTMLElement;
      if (t.closest('button') || t.closest('input') || t.closest('a')) return;
      // v7.1 pass 7: the bazooka + grappling hook fire toward the world
      // point under the cursor. Hand the manager the click's NDC on the
      // canvas; it raycasts through the live camera (TSF_AIM) and aims at
      // the clicked spot. Non-aiming tools ignore the NDC.
      let clickNdc: { x: number; y: number } | null = null;
      const dom = TSF_AIM.dom;
      if (dom) {
        const rect = dom.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          clickNdc = {
            x: ((e.clientX - rect.left) / rect.width) * 2 - 1,
            y: -((e.clientY - rect.top) / rect.height) * 2 + 1,
          };
        }
      }
      tsfManager.playerUseTool(clickNdc);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onMouseDown);
    };
  }, [tsfActive, tsfManager, tsfSelectTool]);
  // v7.1 pass 4: grappling-hook drag. The manager owns no player body;
  // it computes the drag step each frame and we apply it directly to the
  // shared world's character body (mid-air pull toward the hook).
  // v7.1 pass 3: blast knockback on the PLAYER (unchanged).
  useEffect(() => {
    if (!tsfActive || !tsfManager) return;
    tsfManager.onPlayerDrag((x, y, z) => {
      const world = (window as any).__weildPhysicsWorld;
      if (world?.characterBody) {
        // Set, not add: the drag is a velocity toward the anchor, so it
        // must own the motion (gravity is overridden mid-drag).
        world.characterBody.velocity.set(
          (x - TSF_PLAYER_BRIDGE.x) * 60,
          (y - TSF_PLAYER_BRIDGE.y) * 60,
          (z - TSF_PLAYER_BRIDGE.z) * 60,
        );
      }
    });
    tsfManager.onPlayerKnockback((from, radius, dist) => {
      const world = (window as any).__weildPhysicsWorld;
      const p = TSF_PLAYER_BRIDGE;
      // Direction away from the blast, horizontal + up.
      let dx = p.x - from.x, dz = p.z - from.z;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len; dz /= len;
      const strength = Math.max(0, Math.min(1, 1 - dist / radius));
      const vy = 8 + 8 * strength;
      const vh = 6 + 10 * strength;
      if (world?.characterBody) {
        world.characterBody.velocity.x += dx * vh;
        world.characterBody.velocity.z += dz * vh;
        world.characterBody.velocity.y += vy;
      } else {
        // Fallback (body not ready): queue it through the store so the
        // next frame's GamePlayerCharacter read applies it to the body.
        useStudioStore.getState().setPlayState({
          characterVelocity: { x: dx * vh, y: vy, z: dz * vh },
        });
      }
    });
  }, [tsfActive, tsfManager]);

  // v13.4: loading overlay while a big map mounts progressively
  const loadProgress = useStudioStore((s) => s.loadProgress);

  // 1.0.1: the ONE loading screen. The old translucent "Loading world…"
  // spinner overlay (which showed the canvas mounting at its default
  // 300x150 size and snapping to full - the "it tries to resize" glitch,
  // and had no fade) is gone. Every play path now gets the classic
  // curtain: opaque from the first frame (hides the canvas resize), the
  // spinning cube on its own GPU layer, a fade-in on mount and a fade-out
  // when the world + physics are ready.
  // v6.2.7: in multiplayer the curtain ALSO waits for the server handshake
  // (serverReady) - connected + roster + our own entry + the live world
  // state synced (or skipped on a fresh instance) - so the first thing the
  // player sees is the world as it actually is, not a stale snapshot.
  const [loadingDone, setLoadingDone] = useState(false);
  const loadReady = !loadProgress.active && !loadProgress.physicsPending && serverReady;
  // pass 13 (perf): honor the Shadows setting (Settings → Graphics) on the
  // play-mode Canvas too - Off disables the shadow map renderer entirely.
  const shadowsEnabled = useShadowsEnabled();

  return (
    <div className="w-full h-full relative">
      <Canvas
        shadows={shadowsEnabled}
        camera={{ position: [10, 8, 12], fov: 50, near: 0.01, far: 100000 }}
        // 1.0.3 PERF (mobile lag): the DPR is CAPPED now. R3F defaults to
        // window.devicePixelRatio, which on a modern phone is ~3 - the
        // WebView then shades ~3x the pixels per frame it needs to and the
        // game turns into a slideshow. maxCanvasDpr() returns 1.5 on touch
        // devices (visually still clean) and 2 on desktop.
        dpr={[1, maxCanvasDpr()]}
        // v13.4 PERF: preserveDrawingBuffer was REMOVED - nothing ever reads
        // this canvas (avatar thumbnails use their own small canvases), and it
        // forces a full-frame GPU readback every frame ("GPU stall due to
        // ReadPixels" in the console). It was a major play-mode frame cost.
        // 1.0.3: powerPreference high-performance - asks the WebView for the
        // discrete/faster GPU where the system has a choice.
        gl={{ antialias: true, alpha: false, powerPreference: 'high-performance' }}
        onCreated={({ gl }) => {
          gl.setClearColor(new THREE.Color('#87CEEB'));
        }}
      >
        <PlayScene
          onPositionUpdate={onPositionUpdate}
          remotePlayers={remotePlayers}
          chatBubbles={chatBubbles}
          subscribeRemoteUpdates={subscribeRemoteUpdates}
          cameraZoomOverride={cameraZoomOverride}
          onCameraZoomChange={onCameraZoomChange}
          spawnPosition={spawnPosition}
          animationsEnabled={animationsEnabled}
          showCharacterHitboxes={showCharacterHitboxes}
          showRemoteHpBars={showRemoteHpBars}
          gameMode={gameMode}
          tsfManager={tsfManager ?? undefined}
        />
      </Canvas>
      <ScreenMessageOverlay />

      {/* v7.1: Tower Sword Fight HUD overlays (hotbar + status). Rendered
          OUTSIDE the Canvas as DOM so they use normal events + the platform's
          retro styles. Inert when gameMode is off (the components return null). */}
      {tsfActive && (
        <>
          {/* Pass 5: status (kills + shield/respawn) at the LEFT MIDDLE of
              the screen, per the owner's spec. The music cluster stays
              top-middle (inside the music component). */}
          <div className="absolute left-3 top-1/2 -translate-y-1/2 z-30 pointer-events-none">
            <TowerSwordFightStatus active={tsfActive} snap={tsfSnap} />
          </div>
          <TowerSwordFightCrosshair active={tsfActive} snap={tsfSnap} />
          <TowerSwordFightHotbar
            active={tsfActive}
            snap={tsfSnap}
            onSelectTool={tsfSelectTool}
          />
          <TowerSwordFightMusic active={tsfActive} />
        </>
      )}

      {/* v7.1 pass 10: Build to Survive HUD (hammer hotbar + part-menu
          popup + place/break controls + plot claim + build timer +
          disaster banner). Out-of-Canvas DOM; returns null when inactive.
          pass 11: + background music player (mirrors TowerSwordFightMusic). */}
      {btsActive && (
        <>
          <BuildToSurviveHud active={btsActive} manager={btsManagerRef.current} snap={btsSnap} />
          <BuildToSurviveMusic active={btsActive} />
        </>
      )}

      {/* 1.0.1: the classic game loading curtain - the ONLY loading screen
          now (the old translucent "Loading world…" overlay was removed: it
          showed the canvas mounting at 300x150 and snapping to size (the
          "resize" glitch) and had no fade). Opaque from the first frame,
          cube spinning on its own GPU layer, fades in AND out. Stays up
          until BOTH the parts are mounted AND the physics world is built
          (staged in batches) - and, in multiplayer, until the server has
          been fully loaded (v6.2.7) - so nothing pops in or lags after it
          fades. */}
      {!loadingDone && (
        <GameLoadingScreen
          gameName={loadingTitle || 'world'}
          creator={loadingSubtitle}
          statusLine={loadingStatus}
          ready={loadReady}
          onDone={() => setLoadingDone(true)}
          onCancel={onQuitLoading}
        />
      )}
    </div>
  );
}

// Re-export MobileControls from GameWorld for backwards compat
export { MobileControls } from '@/components/app/GameWorld';
