/**
 * verify-physics-rapier.ts — pass 28: the behavioral proof of the Rapier
 * port. Drives the REAL PhysicsWorld (src/lib/game-engine/physics.ts)
 * headless in Node, exactly the way the studio viewports and the server's
 * world-runtime do: addBody/addTerrain/addCharacterBody, step(), the
 * mirror (world.bodies), the neutral accessors and the CharacterBodyView.
 *
 * Scenarios (each maps to a behavior the game relies on):
 *   fall & land · anchored statics · ghost parts · rotation round-trip ·
 *   wedge slope · sphere rolling · impulses · water buoyancy · terrain
 *   height ordering (the asymmetric spike pins the heightfield index
 *   mapping) · character walk / jump / wall-block / frictionless wall
 *   slide · standing friction · named kinematic proxies pushing parts ·
 *   far-body sleep · weld / rope / motor joints · determinism.
 *
 * Run:  npx tsx scripts/verify-physics-rapier.ts   (from platform/)
 */
import {
  PhysicsWorld,
  ensureRapierReady,
  GRAVITY,
  DEFAULT_CHARACTER_HITBOX_SIZE,
} from '../src/lib/game-engine/physics';
import type { StudioPart, PhysicsSettings } from '../src/lib/studio-store';

let pass = 0, fail = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failures.push(name); console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
const near = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;

// ── Test helpers ─────────────────────────────────────────────────────
let partSeq = 0;
function mkPart(over: Partial<StudioPart> & { id: string }): StudioPart {
  return {
    name: over.id,
    type: 'Block',
    position: { x: 0, y: 0, z: 0 },
    size: { x: 1, y: 1, z: 1 },
    rotation: { x: 0, y: 0, z: 0 },
    color: '#888888',
    material: 'Plastic',
    transparency: 0,
    reflectance: 0,
    anchored: false,
    canCollide: true,
    bodyMovers: [],
    ...over,
  } as StudioPart;
}

const SETTINGS = (): PhysicsSettings => ({
  gravity: GRAVITY,
  collisionsEnabled: true,
  waterForce: 0,
  waterDirection: { x: 0, y: 0, z: 0 },
  experimentalSolver: false,
});

/** A fresh world with a big baseplate (the standard play setup). */
function mkWorldWithBaseplate(): { world: PhysicsWorld; baseplate: StudioPart } {
  const world = new PhysicsWorld(SETTINGS());
  const baseplate = mkPart({
    id: 'baseplate',
    position: { x: 0, y: -0.5, z: 0 },
    size: { x: 256, y: 1, z: 256 },
    anchored: true,
  });
  world.addBody(baseplate);
  return { world, baseplate };
}

const stepN = (world: PhysicsWorld, n: number, dt = 1 / 60) => {
  for (let i = 0; i < n; i++) world.step(dt);
};

async function main() {
  await ensureRapierReady();

  // ═══ 1. Fall & land ══════════════════════════════════════════════
  {
    const { world } = mkWorldWithBaseplate();
    const block = mkPart({ id: 'faller', position: { x: 0, y: 10, z: 0 } });
    world.addBody(block);
    stepN(world, 240);
    const b = world.bodies.get('faller')!;
    check('unanchored block falls onto the baseplate and rests (y ≈ 0.5)', near(b.position.y, 0.5, 0.05), `y=${b.position.y.toFixed(3)}`);
    check('landed block is grounded (isGrounded via the down-ray)', b.isGrounded);
    check('isBodyDynamic true for the unanchored block', world.isBodyDynamic('faller'));
    check('velocity settled to ~0', Math.abs(b.velocity.y) < 0.5, `vy=${b.velocity.y.toFixed(3)}`);
  }

  // ═══ 2. Anchored statics ═════════════════════════════════════════
  {
    const { world } = mkWorldWithBaseplate();
    const floater = mkPart({ id: 'floater', position: { x: 30, y: 5, z: 0 }, anchored: true });
    world.addBody(floater);
    stepN(world, 120);
    const b = world.bodies.get('floater')!;
    check('anchored block never falls (y stays 5)', near(b.position.y, 5, 0.001));
    check('isBodyDynamic false for anchored (the old mass===0 check)', !world.isBodyDynamic('floater'));
    // A dynamic block resting ON the anchored floater.
    const rider = mkPart({ id: 'rider', position: { x: 30, y: 6.2, z: 0 } });
    world.addBody(rider);
    stepN(world, 240);
    check('dynamic block rests on an anchored mid-air block (floater top 5.5 + half 0.5)', near(world.bodies.get('rider')!.position.y, 6.0, 0.05), `y=${world.bodies.get('rider')!.position.y.toFixed(3)}`);
  }

  // ═══ 3. Ghost parts (canCollide=false) ══════════════════════════
  {
    const { world } = mkWorldWithBaseplate();
    const ghost = mkPart({ id: 'ghost', position: { x: 0, y: 5, z: 0 }, canCollide: false });
    const solid = mkPart({ id: 'solidOnGhost', position: { x: 0, y: 5.6, z: 0 } });
    world.addBody(ghost);
    world.addBody(solid);
    stepN(world, 120);
    // The ghost has no collider: the solid falls THROUGH it to the plate
    // (its mirror only moves via movers, exactly like the cannon version).
    check('solid falls through a canCollide=false part', world.bodies.get('solidOnGhost')!.position.y < 2, `y=${world.bodies.get('solidOnGhost')!.position.y.toFixed(2)}`);
    check('ghost mirror is untouched by gravity (no collider, like cannon)', near(world.bodies.get('ghost')!.position.y, 5, 0.001));
  }

  // ═══ 4. Rotation round-trip (store euler ↔ physics quaternion) ══
  {
    const { world } = mkWorldWithBaseplate();
    const rotated = mkPart({
      id: 'rotated',
      position: { x: 40, y: 5, z: 0 },
      rotation: { x: 30, y: 45, z: 60 },
      anchored: true,
    });
    world.addBody(rotated);
    stepN(world, 2);
    const r = world.bodies.get('rotated')!.rotation;
    check('rotated part reads back its store euler (30/45/60)',
      near(r.x, 30, 0.1) && near(r.y, 45, 0.1) && near(r.z, 60, 0.1),
      `(${r.x.toFixed(2)}, ${r.y.toFixed(2)}, ${r.z.toFixed(2)})`);
  }

  // ═══ 5. Wedge slope (1.0.1: the slope is walkable, not a wall) ══
  {
    const { world } = mkWorldWithBaseplate();
    // Tall face at +Z, slope descends toward -Z (createWedgeGeometry).
    const wedge = mkPart({
      id: 'wedge',
      type: 'Wedge',
      position: { x: 60, y: 1, z: 0 },
      size: { x: 4, y: 2, z: 4 },
      anchored: true,
    });
    world.addBody(wedge);
    const ball = mkPart({
      id: 'slopeBall',
      type: 'Sphere',
      position: { x: 60, y: 2.6, z: 0 },   // over the middle of the slope
      size: { x: 1, y: 1, z: 1 },
    });
    world.addBody(ball);
    stepN(world, 300);
    const b = world.bodies.get('slopeBall')!;
    // A real slope: the ball rolls down toward -Z and comes off the back.
    // (If the wedge were a box hitbox - the 1.0.1 bug - the ball would
    // stay parked on the flat top around z ≈ 0, y ≈ 2.5.)
    check('ball rolls down the wedge slope toward -Z (slope is not a wall)', b.position.z < -1.2, `z=${b.position.z.toFixed(2)}, y=${b.position.y.toFixed(2)}`);
    check('ball ends up BELOW the wedge top (followed the slope down)', b.position.y < 2.2, `y=${b.position.y.toFixed(2)}`);
  }

  // ═══ 6. Sphere = ball (pass 15), and it rolls ═══════════════════
  {
    const { world } = mkWorldWithBaseplate();
    const sphere = mkPart({ id: 'sphere', type: 'Sphere', position: { x: -20, y: 3, z: 0 }, size: { x: 2, y: 2, z: 2 } });
    const cube = mkPart({ id: 'cube', type: 'Block', position: { x: -23, y: 3, z: 0 }, size: { x: 2, y: 2, z: 2 } });
    world.addBody(sphere);
    world.addBody(cube);
    stepN(world, 120);
    check('sphere part rests at its radius (y = 1)', near(world.bodies.get('sphere')!.position.y, 1, 0.05), `y=${world.bodies.get('sphere')!.position.y.toFixed(3)}`);
    // Push both with the same impulse: the ball ROLLS (angular velocity),
    // the cube mostly slides.
    world.addImpulse('sphere', { x: 0, y: 0, z: -6 });
    world.addImpulse('cube', { x: 0, y: 0, z: -6 });
    stepN(world, 30);
    const s = world.bodies.get('sphere')!, c = world.bodies.get('cube')!;
    const sSpin = Math.abs(s.angularVelocity.x) + Math.abs(s.angularVelocity.z);
    const cSpin = Math.abs(c.angularVelocity.x) + Math.abs(c.angularVelocity.z);
    check('pushed sphere rolls (spin > cube slide spin)', sSpin > cSpin + 0.5, `sphere=${sSpin.toFixed(2)}, cube=${cSpin.toFixed(2)}`);
    // Stretched sphere stack: a 2x6x2 pill standing on the plate rests at
    // half its HEIGHT (the stack matches the visual ellipsoid).
    const pill = mkPart({ id: 'pill', type: 'Sphere', position: { x: -26, y: 6, z: 0 }, size: { x: 2, y: 6, z: 2 } });
    world.addBody(pill);
    stepN(world, 240);
    check('stretched sphere (ellipsoid stack) rests at half its height', near(world.bodies.get('pill')!.position.y, 3, 0.15), `y=${world.bodies.get('pill')!.position.y.toFixed(3)}`);
    // Cylinder (pass 14): a ball rests on the CAP (the old cannon hull
    // emitted its side walls twice and no caps - nothing could rest on a
    // cylinder).
    world.addBody(mkPart({
      id: 'cyl', type: 'Cylinder',
      position: { x: -30, y: 1, z: 0 }, size: { x: 2, y: 2, z: 2 }, anchored: true,
    }));
    world.addBody(mkPart({ id: 'cylBall', type: 'Sphere', position: { x: -30, y: 4, z: 0 }, size: { x: 1, y: 1, z: 1 } }));
    stepN(world, 240);
    check('ball rests ON a cylinder\'s cap (y ≈ 2.5)', near(world.bodies.get('cylBall')!.position.y, 2.5, 0.1), `y=${world.bodies.get('cylBall')!.position.y.toFixed(3)}`);
  }

  // ═══ 7. Impulses & body movers ══════════════════════════════════
  {
    const { world } = mkWorldWithBaseplate();
    const block = mkPart({ id: 'kicked', position: { x: 0, y: 0.5, z: 0 } });
    world.addBody(block);
    stepN(world, 60); // settle
    world.addImpulse('kicked', { x: 0, y: 12, z: 0 });
    stepN(world, 6);
    const b = world.bodies.get('kicked')!;
    check('addImpulse launches the block upward', b.velocity.y > 3, `vy=${b.velocity.y.toFixed(2)}`);
    // BodyForce mover (the one mover family that reaches the solver).
    const pushed = mkPart({ id: 'pushed', position: { x: 10, y: 0.5, z: 0 } });
    world.addBody(pushed);
    stepN(world, 30);
    world.bodies.get('pushed')!.bodyMovers = [{
      id: 'm1', type: 'BodyForce', enabled: true,
      force: { x: 300, y: 0, z: 0 }, P: 5000,
      maxForce: { x: Infinity, y: Infinity, z: Infinity },
    } as never];
    const x0 = world.bodies.get('pushed')!.position.x;
    stepN(world, 60);
    check('BodyForce mover pushes the part sideways', world.bodies.get('pushed')!.position.x > x0 + 2, `dx=${(world.bodies.get('pushed')!.position.x - x0).toFixed(2)}`);
  }

  // ═══ 8. Water buoyancy ══════════════════════════════════════════
  {
    const world = new PhysicsWorld(SETTINGS());
    // A deep pool floor far below, water surface at y = 0.
    const floor = mkPart({ id: 'poolfloor', position: { x: 0, y: -40, z: 0 }, size: { x: 64, y: 1, z: 64 }, anchored: true });
    world.addBody(floor);
    const block = mkPart({ id: 'floater', position: { x: 0, y: -2, z: 0 }, size: { x: 2, y: 2, z: 2 } });
    world.addBody(block);
    // Drive the water state like PhysicsSimulation does, every frame.
    // Buoyancy is 0.8 g (the game's value): water SLOWS the fall, it does
    // not float the block - net sink accel 0.2 g with the 2/s drag caps
    // the descent at a few studs/s. Parity, not flotation.
    for (let i = 0; i < 300; i++) {
      world.setWaterState('floater', 0);
      world.step(1 / 60);
    }
    const b = world.bodies.get('floater')!;
    // Terminal sink: 0.2 g net / (2/s drag) ~ 3.5-4 studs/s; 5 s of that
    // from y=-2 ends mid-pool (~-19) - FAR above the floor at -39.5.
    // (Free fall would slam the floor within ~1.4 s and rest at -38.5.)
    check('block in water sinks SLOWLY (drag + 0.8 g buoyancy cap the descent)', b.position.y > -30 && Math.abs(b.velocity.y) < 5,
      `y=${b.position.y.toFixed(2)}, vy=${b.velocity.y.toFixed(2)}`);
    check('floater flagged in water', b.isInWater);
  }

  // ═══ 9. Terrain heightfield (index mapping pinned by a plateau) ═
  {
    const world = new PhysicsWorld(SETTINGS());
    // 6x6 cells of 4 = 24x24 world units, all at height 0 except a 2x2
    // POINT plateau (grid points x∈{2,3}, z∈{3,4}) at height 6 - a flat
    // 4x4 mesa a ball can REST on (a single spike point just rolls the
    // ball off before the check; see scripts/terrain-mapping-probe.ts).
    const width = 6, length = 6, cellSize = 4;
    const heights = new Float32Array(width * length);
    for (const px of [2, 3]) for (const pz of [3, 4]) heights[px * length + pz] = 6;
    world.addTerrain({ width, length, cellSize, heights, seed: 1 } as never);
    // The renderer's math: grid POINT i sits at world i*cellSize - half;
    // the plateau spans points 2..3 in X and 3..4 in Z.
    const halfW = (width * cellSize) / 2, halfL = (length * cellSize) / 2;
    const pt = (i: number) => i * cellSize - halfW;
    const plateauX = (pt(2) + pt(3)) / 2; // -2
    const plateauZ = (pt(3) + pt(4)) / 2; // 2
    const dropBall = (id: string, cx: number, cz: number) => {
      world.addBody(mkPart({
        id, type: 'Sphere',
        position: { x: cx, y: 25, z: cz },
        size: { x: 1, y: 1, z: 1 },
      }));
    };
    dropBall('ballOnPlateau', plateauX, plateauZ);
    dropBall('ballOnFlat', 5.5 * cellSize - halfW, 1.5 * cellSize - halfL); // cell (4,1) center - far from the mesa
    stepN(world, 300);
    const onMesa = world.bodies.get('ballOnPlateau')!;
    const onFlat = world.bodies.get('ballOnFlat')!;
    check('ball over the plateau RESTS ON IT at y ≈ 6.5 (heightfield mapping matches the renderer)',
      onMesa.position.y > 5.2 && onMesa.position.y < 7.6, `y=${onMesa.position.y.toFixed(2)}`);
    check('ball over a flat cell lands low', onFlat.position.y < 1.5, `y=${onFlat.position.y.toFixed(2)}`);
  }

  // ═══ 10. Character: land, walk, jump, wall, frictionless slide ══
  {
    const { world } = mkWorldWithBaseplate();
    // A tall wall far enough ahead that the walk test measures FREE
    // walking first (0.75 s at 4.5/s ~ 3.4 studs), then the stop at the
    // wall - and tall enough (y in [0,8]) for the airborne wall-slide
    // test below to press against the wall's FACE, not its top corner
    // (a corner contact is diagonal and legitimately brakes the fall).
    world.addBody(mkPart({
      id: 'wall', position: { x: 6.5, y: 4, z: 0 },
      size: { x: 1, y: 8, z: 4 }, anchored: true,
    }));
    const view = world.addCharacterBody({ x: 0, y: 0.01, z: 0 });
    check('addCharacterBody returns the live view', !!view && view.isValid());
    check('characterBody property exposes the same view', world.characterBody === view);
    stepN(world, 120);
    const H = DEFAULT_CHARACTER_HITBOX_SIZE.y;
    check('character pill lands on the plate (center = feet + H/2)', near(view!.interpolatedPosition.y, H / 2, 0.15), `y=${view!.interpolatedPosition.y.toFixed(3)}`);
    check('characterGroundCheck() true on the plate', world.characterGroundCheck());

    // Walk: the play controller writes velocity through the view every
    // frame (this is exactly what StudioPlayViewport does).
    world.setCharacterStanding(false);
    for (let i = 0; i < 45; i++) { // 0.75 s at walk speed
      view!.velocity.set(4.5, view!.velocity.y, 0);
      world.step(1 / 60);
    }
    check('character walks forward (x advances ~3 studs in 0.75 s)', view!.position.x > 2.5 && view!.position.x < 4.3, `x=${view!.position.x.toFixed(2)}`);
    // Keep walking into the wall: it must stop at face - pill radius
    // (wall face x=6, pillR=0.24 -> ~5.76), never tunnel through.
    for (let i = 0; i < 90; i++) {
      view!.velocity.set(4.5, view!.velocity.y, 0);
      world.step(1 / 60);
    }
    check('character stops at the wall (x ≈ face - radius, no tunneling)', view!.position.x < 5.9 && view!.position.x > 5.3, `x=${view!.position.x.toFixed(2)}`);

    // Frictionless pill: AIRBORNE alongside the wall's face, sliding down
    // - the tangential (Y) velocity must keep building under gravity
    // (near-free fall: -5 - 35*t). 15 steps = 0.25 s from feet y=5
    // (center 6) ends around center 4.9, well above the ground.
    world.teleportCharacterBody({ x: 5.7, y: 5, z: 0 });
    view!.velocity.set(1, -5, 0); // into the wall + downward
    let minVy = 0;
    for (let i = 0; i < 15; i++) {
      view!.velocity.x = 1; // keep pressing into the wall's face
      world.step(1 / 60);
      minVy = Math.min(minVy, view!.velocity.y);
    }
    check('frictionless pill slides down a wall without braking (Min friction rule)', minVy < -12, `minVy=${minVy.toFixed(1)} (free fall ~ -13.8)`);

    // Jump: from the ground with vy = 7 (the play controller's jump).
    stepN(world, 60);
    const grounded = world.characterGroundCheck();
    view!.velocity.set(0, 7, 0);
    let maxY = view!.position.y, leftGround = false;
    for (let i = 0; i < 60; i++) {
      world.step(1 / 60);
      maxY = Math.max(maxY, view!.position.y);
      if (!world.characterGroundCheck()) leftGround = true;
    }
    check('jump: character leaves the ground', leftGround);
    check('jump: peak ≈ v²/2g ≈ 0.7 studs above stand height', maxY > H / 2 + 0.55 && maxY < H / 2 + 1.1, `maxY=${maxY.toFixed(2)} (stand ${H / 2})`);
    check('jump: character lands grounded again', world.characterGroundCheck());

    // Standing friction swap (plants on slopes): the colliders flip to
    // friction 1.0 + Max rule - verified via setCharacterStanding not
    // throwing and the pill staying put on the plate.
    world.setCharacterStanding(true);
    stepN(world, 30);
    check('setCharacterStanding swap runs clean (pill still grounded)', world.characterGroundCheck());
  }

  // ═══ 11. Named kinematic bodies push parts (server proxies) ═════
  {
    const { world } = mkWorldWithBaseplate();
    const ball = mkPart({ id: 'pushball', type: 'Sphere', position: { x: 3, y: 1, z: 0 }, size: { x: 2, y: 2, z: 2 } });
    world.addBody(ball);
    const npcView = world.addNamedCharacterBody('npc1', { x: 0, y: 0.01, z: 0 });
    check('addNamedCharacterBody returns a live view', !!npcView && npcView!.isValid());
    world.setNamedCharacterKinematic('npc1');
    stepN(world, 10);
    // Drive it like the gamehost does: velocity toward the ball.
    for (let i = 0; i < 90; i++) {
      npcView!.velocity.set(6, 0, 0);
      npcView!.wakeUp();
      world.step(1 / 60);
    }
    const ballB = world.bodies.get('pushball')!;
    check('kinematic player proxy WALKS INTO a ball and PUSHES it', ballB.position.x > 4, `ballX=${ballB.position.x.toFixed(2)}`);
    check('kinematic proxy itself never deviates (infinite mass)', npcView!.position.x > 1.5 && near(npcView!.position.y, 1, 0.2), `proxy=(${npcView!.position.x.toFixed(2)}, ${npcView!.position.y.toFixed(2)})`);
    check('getNamedCharacterBody returns the same view', world.getNamedCharacterBody('npc1') === npcView);
    check('namedCharacterGroundCheck works for the proxy', world.namedCharacterGroundCheck('npc1'));
    world.removeNamedCharacterBody('npc1');
    check('removed named body invalidates its view', !npcView!.isValid());
  }

  // ═══ 12. Far-body sleep (v13.4 perf) ════════════════════════════
  {
    const { world } = mkWorldWithBaseplate();
    world.addBody(mkPart({ id: 'sleeper', position: { x: 0, y: 5, z: 0 } }));
    stepN(world, 600); // 10 s - Rapier sleeps resting bodies by itself
    check('resting body eventually sleeps (isBodySleeping)', world.isBodySleeping('sleeper'));
    world.setBodySleeping('sleeper', false);
    check('setBodySleeping(false) wakes it', !world.isBodySleeping('sleeper'));
  }

  // ═══ 13. Joints: weld, rope, motor ══════════════════════════════
  {
    // Weld: two unanchored blocks stuck together mid-air fall as one.
    {
      const world = new PhysicsWorld(SETTINGS());
      world.addBody(mkPart({ id: 'wA', position: { x: 0, y: 8, z: 0 } }));
      world.addBody(mkPart({ id: 'wB', position: { x: 1.2, y: 8.3, z: 0.2 } }));
      world.joints = [{
        id: 'j-weld', type: 'Weld', enabled: true,
        partAId: 'wA', partBId: 'wB', motorSpeed: 0, motorMaxTorque: 0,
      } as never];
      stepN(world, 180);
      const a = world.bodies.get('wA')!, b = world.bodies.get('wB')!;
      const d = Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z);
      check('weld: blocks stay rigidly together while falling (Δ ≈ initial 1.23)', d < 1.45, `Δ=${d.toFixed(3)}`);
      check('weld: the pair actually fell', a.position.y < 4, `y=${a.position.y.toFixed(2)}`);
    }
    // Rope: max-distance only (the v1.3 unilateral rope).
    {
      const world = new PhysicsWorld(SETTINGS());
      world.addBody(mkPart({ id: 'rA', position: { x: 0, y: 12, z: 0 }, anchored: true }));
      world.addBody(mkPart({ id: 'rB', position: { x: 4, y: 11.5, z: 0 } }));
      world.joints = [{
        id: 'j-rope', type: 'Rope', enabled: true,
        partAId: 'rA', partBId: 'rB', length: 5, motorSpeed: 0, motorMaxTorque: 0,
      } as never];
      stepN(world, 300);
      const a = world.bodies.get('rA')!, b = world.bodies.get('rB')!;
      const d = Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z);
      check('rope: free block swings but never passes 5 studs from the anchor', d <= 5.25, `d=${d.toFixed(2)}`);
      check('rope: the free block ended up hanging (below the anchor)', b.position.y < 12, `y=${b.position.y.toFixed(2)}`);
    }
    // Motor: a hinged arm spins at the motor speed.
    {
      const world = new PhysicsWorld(SETTINGS());
      const base = mkPart({ id: 'mA', position: { x: 0, y: 6, z: 0 }, anchored: true });
      const arm = mkPart({ id: 'mB', position: { x: 2, y: 6, z: 0 }, size: { x: 3, y: 0.4, z: 0.4 } });
      world.addBody(base);
      world.addBody(arm);
      world.joints = [{
        id: 'j-motor', type: 'Motor', enabled: true,
        partAId: 'mA', partBId: 'mB', motorSpeed: 4, motorMaxTorque: 10,
        C0: { x: 1.5, y: 0, z: 0 }, C1: { x: -1.5, y: 0, z: 0 },
      } as never];
      stepN(world, 90);
      const b = world.bodies.get('mB')!;
      const spun = Math.abs(b.rotation.y) + Math.abs(b.rotation.x) + Math.abs(b.rotation.z);
      check('motor joint spins the arm (euler changed > 0.5 rad)', spun > 0.5, `rotation sum=${spun.toFixed(2)}`);
    }
  }

  // ═══ 14. Determinism (client/server lockstep precondition) ══════
  {
    const runIdentical = () => {
      const world = new PhysicsWorld(SETTINGS());
      world.addBody(mkPart({ id: 'p0', position: { x: 0, y: -0.5, z: 0 }, size: { x: 128, y: 1, z: 128 }, anchored: true }));
      for (let i = 0; i < 8; i++) {
        world.addBody(mkPart({
          id: `p${i + 1}`,
          type: i % 2 ? 'Sphere' : 'Block',
          position: { x: i * 2 - 7, y: 8 + i, z: (i % 3) * 1.5 },
          size: { x: 1.2, y: 1, z: 0.8 },
          rotation: { x: i * 10, y: i * 15, z: 0 },
        }));
      }
      for (let i = 0; i < 300; i++) world.step(1 / 60);
      const sig: string[] = [];
      for (let i = 1; i <= 8; i++) {
        const b = world.bodies.get(`p${i}`)!;
        sig.push(`${b.position.x.toFixed(6)},${b.position.y.toFixed(6)},${b.position.z.toFixed(6)},${b.rotation.y.toFixed(6)}`);
      }
      return sig.join('|');
    };
    const a = runIdentical();
    const b = runIdentical();
    check('determinism: two identically-driven worlds agree bit-exactly', a === b);
  }

  console.log(`\n${'='.repeat(60)}\n${pass} passed, ${fail} failed — PhysicsWorld (Rapier)`);
  if (fail > 0) {
    console.log('FAILURES:\n' + failures.map((f) => `  - ${f}`).join('\n'));
    process.exit(1);
  }
  process.exit(0);
}

main().catch((e) => { console.error('SUITE CRASHED:', e); process.exit(1); });
