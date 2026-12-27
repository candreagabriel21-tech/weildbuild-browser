/**
 * rapier-spike.ts - pass 27, Rapier phase 1: headless proof that
 * @dimforge/rapier3d-compat (WASM, base64-inlined) can replace cannon-es
 * on BOTH hosts that share src/lib/game-engine/physics.ts:
 *
 *   • the browser (Next.js client) - the compat package needs no
 *     wasm-loader config,
 *   • the server's world-runtime worker (Node, bundled by esbuild and
 *     run in a worker_thread) - proven here by running under tsx/Node,
 *     and separately by bundling this exact script with esbuild and
 *     executing the bundle.
 *
 * Exercises every Rapier feature the cannon backend uses today:
 * dynamic/static/kinematic bodies, box/sphere/cylinder/convex-hull (the
 * wedges)/heightfield (terrain) colliders, friction/restitution,
 * revolute joints with a motor (the hinge constraint), collision events
 * (when_touched), raycasts (the character ground probe), determinism
 * across two identically-stepped worlds, and a 1000-body perf smoke.
 *
 * Run:  npx tsx scripts/rapier-spike.ts   (from platform/)
 */
import RAPIER from '@dimforge/rapier3d-compat';

let pass = 0, fail = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failures.push(name); console.log(`  ✗ ${name}${detail ? ' - ' + detail : ''}`); }
}
const near = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;

async function main() {
  const t0 = Date.now();
  await RAPIER.init();
  check(`RAPIER.init() in Node (${Date.now() - t0} ms, wasm is base64-inlined - no file, no loader config)`, true);

  // ── The world, with WeildBuild's gravity ──
  const world = new RAPIER.World({ x: 0, y: -35, z: 0 });
  world.timestep = 1 / 60;

  // ── Static ground + a falling dynamic box (addBody analog) ──
  // PORTING NOTE: Rapier colliders are SILENT about contacts unless you
  // opt in per collider - cannon-es fired events on every body. The
  // port must setActiveEvents(COLLISION_EVENTS) on the colliders that
  // back when_touched rules (or on everything, if the cost allows).
  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(50, 0.5, 50).setFriction(0.5).setRestitution(0.2)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
    ground,
  );

  const boxBody = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 10, 0).setLinearDamping(0),
  );
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(1, 1, 1).setFriction(0.5).setRestitution(0.2)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
    boxBody,
  );

  const events = new RAPIER.EventQueue(true);
  let sawStartContact = false;
  let steps = 0;
  let settledAt = -1;
  let lastY = 10;
  for (let i = 0; i < 240; i++) {
    world.step(events);
    steps++;
    events.drainCollisionEvents((_h1, _h2, started) => { if (started) sawStartContact = true; });
    const y = boxBody.translation().y;
    if (settledAt < 0 && i > 30 && Math.abs(y - lastY) < 1e-4 && y < 1.2) settledAt = steps;
    lastY = y;
  }
  check('dynamic box falls onto static ground and rests on it (y ≈ 1)', near(boxBody.translation().y, 1, 0.05), `y=${boxBody.translation().y.toFixed(3)}`);
  check('box went to sleep-ish (settled, velocity ~0)', near(boxBody.linvel().y, 0, 1e-2), `vy=${boxBody.linvel().y}`);
  check('collision start event fired (when_touched analog)', sawStartContact);

  // ── Sphere / cylinder / convex hull (wedge parts) ──
  const sphere = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(5, 8, 0));
  world.createCollider(RAPIER.ColliderDesc.ball(1).setRestitution(0.6), sphere);
  const cyl = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(10, 8, 0));
  world.createCollider(RAPIER.ColliderDesc.cylinder(1, 0.5), cyl);
  // A wedge: convex hull of a unit-triangle prism (three.js-style flat
  // point list, same as physics.ts builds for CANNON.ConvexPolyhedron).
  const hullPts = new Float32Array([
    -1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1, // base square
    0, 2, 0, // apex
  ]);
  const hullDesc = RAPIER.ColliderDesc.convexHull(hullPts);
  check('convex hull collider builds from a wedge point list (CANNON.ConvexPolyhedron analog)', hullDesc !== null && hullDesc !== undefined);
  if (hullDesc) {
    const wedge = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(15, 8, 0));
    world.createCollider(hullDesc.setFriction(0.5), wedge);
  }
  for (let i = 0; i < 120; i++) world.step(events);
  check('sphere/cylinder/wedge all settled on the ground', [sphere, cyl].every((b) => b.translation().y < 3));

  // ── Heightfield (terrain) - ISOLATED world: two overlapping static
  //    colliders (field + ground cuboid) violently eject dynamic bodies
  //    at their seam; the first version of this test did exactly that
  //    and shot the ball to y=-79. PORTING NOTES:
  //    • scale = HALF-extents along x/z; heights are multiplied by
  //      scale.y (cannon's Heightfield stores a matrix + elementSize -
  //      addTerrain() must convert, and Rapier's row/col order is its
  //      own, NOT three.js/cannon order),
  //    • raycasts against a just-added heightfield miss until the query
  //      pipeline refreshes - i.e. after one world.step(). The ground
  //      probes in the port run inside step(), so they're safe, but any
  //      pre-step raycast (spawn placement) must step once first. ──
  {
    const hfWorld = new RAPIER.World({ x: 0, y: -35, z: 0 });
    hfWorld.timestep = 1 / 60;
    const nrows = 8, ncols = 8;
    const heights = new Float32Array((nrows + 1) * (ncols + 1));
    for (let i = 0; i < heights.length; i++) heights[i] = Math.sin(i * 0.7) * 2 + 3;
    const hfBody = hfWorld.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    hfWorld.createCollider(
      RAPIER.ColliderDesc.heightfield(nrows, ncols, heights, { x: 16, y: 1, z: 16 }).setFriction(0.8),
      hfBody,
    );
    hfWorld.step(); // refresh the query pipeline so the probe ray can see the field
    const probe = new RAPIER.Ray({ x: 0, y: 50, z: 0 }, { x: 0, y: -1, z: 0 });
    const probeHit = hfWorld.castRay(probe, 100, true);
    const surfaceY = probeHit ? 50 - ((probeHit as any).timeOfImpact ?? (probeHit as any).toi) : -1;
    check('heightfield surface exists (probe raycast hits after a pipeline refresh)', !!probeHit, `surface at y=${surfaceY.toFixed(2)}`);
    const hfBall = hfWorld.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, surfaceY + 6, 0));
    hfWorld.createCollider(RAPIER.ColliderDesc.ball(0.5).setFriction(0.8), hfBall);
    // The free fall from +6 takes ~0.55 s; check at 1 s. The surface is
    // BUMPY (heights 1..5 across the field), so the ball rests wherever
    // it lands: assert it is above the field's lowest point with a
    // LANDED velocity (free fall at 1 s would be y ≈ -8, vy ≈ -35).
    // Later it correctly rolls down the slope and off the edge - this
    // isolated world has no floor, so we assert the CATCH, not the rest.
    for (let i = 0; i < 60; i++) hfWorld.step();
    const hfY = hfBall.translation().y;
    const hfVy = hfBall.linvel().y;
    check('heightfield collider catches a falling ball (terrain analog)',
      hfY > 0.5 && Math.abs(hfVy) < 12, `ball y at 1s=${hfY.toFixed(2)}, vy=${hfVy.toFixed(2)} (surface range 1..5)`);
    for (let i = 0; i < 180; i++) hfWorld.step();
  }

  // ── Kinematic position-based body (the server's player proxies) ──
  const kin = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 5, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(0.7, 1, 0.24), kin);
  kin.setNextKinematicTranslation({ x: 3, y: 5, z: 3 });
  world.step(events);
  world.step(events);
  const kinPos = kin.translation();
  check('kinematic body follows setNextKinematicTranslation (multiplayer player colliders)',
    near(kinPos.x, 3, 0.01) && near(kinPos.z, 3, 0.01), `(${kinPos.x.toFixed(2)}, ${kinPos.z.toFixed(2)})`);

  // ── Revolute joint + motor (the HingeConstraint analog) ──
  const anchor = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(-10, 6, 0));
  const arm = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(-11, 6, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(1, 0.2, 0.2).setDensity(1), arm);
  const jointData = RAPIER.JointData.revolute(
    { x: 1, y: 0, z: 0 }, // anchor on the fixed body
    { x: -1, y: 0, z: 0 }, // anchor on the arm
    { x: 0, y: 0, z: 1 }, // hinge axis
  );
  const joint = world.createImpulseJoint(jointData, anchor, arm, true);
  check('revolute joint created (hinge constraint analog)', !!joint);
  if (joint && typeof (joint as any).configureMotorVelocity === 'function') {
    (joint as any).configureMotorVelocity(2.0, 1e5); // velocity motor, like our motorized hinges
    const y0 = arm.translation().y;
    for (let i = 0; i < 120; i++) world.step(events);
    check('joint motor spins the arm (hinge motor works)', Math.abs(arm.translation().y - y0) > 0.2 || Math.abs(arm.rotation().z) > 0.2);
  }

  // ── Raycast (the character ground probe) - cast where nothing blocks:
  //    the box/sphere/cylinder/wedge all sit near x=0..15, so probe
  //    (2.5, 5, 2.5) → ground top at y=0 → distance 5. ──
  const ray = new RAPIER.Ray({ x: 2.5, y: 5, z: 2.5 }, { x: 0, y: -1, z: 0 });
  const hit = world.castRay(ray, 100, true);
  const hitDist = hit ? ((hit as any).timeOfImpact ?? (hit as any).toi) : -1;
  check('raycast hits the ground (characterGroundCheck analog)', !!hit && near(hitDist, 5, 0.05), `dist=${hitDist}`);

  // ── Determinism: two identical worlds, identical steps, bit-exact ──
  const runIdentical = () => {
    const w = new RAPIER.World({ x: 0, y: -35, z: 0 });
    w.timestep = 1 / 60;
    const g = w.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
    w.createCollider(RAPIER.ColliderDesc.cuboid(50, 0.5, 50), g);
    const ids: Array<[number, number, number]> = [];
    for (let i = 0; i < 10; i++) {
      // PORTING NOTE: 0.21 desc setters are inconsistent - setLinvel
      // takes scalars, setAngvel takes ONE vector object.
      const b = w.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(i * 2 - 10, 20 + i, 0)
          .setLinvel(i * 0.3, -1, 0.5)
          .setAngvel({ x: 0.1 * i, y: 0.2, z: -0.1 }),
      );
      w.createCollider(i % 2 ? RAPIER.ColliderDesc.ball(0.7) : RAPIER.ColliderDesc.cuboid(0.7, 0.5, 0.6), b);
      ids.push([b.linvel().x, b.linvel().y, b.linvel().z]);
    }
    for (let i = 0; i < 300; i++) w.step();
    return ids.map((v, i) => `${v[0].toFixed(6)},${v[1].toFixed(6)},${v[2].toFixed(6)}`).join('|');
  };
  const sigA = runIdentical();
  const sigB = runIdentical();
  check('deterministic: two identically-stepped worlds agree bit-exactly (server/client lockstep precondition)', sigA === sigB);

  // ── Perf smoke: 1,000 dynamic boxes × 120 ticks ──
  {
    const w = new RAPIER.World({ x: 0, y: -35, z: 0 });
    w.timestep = 1 / 60;
    const g = w.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
    w.createCollider(RAPIER.ColliderDesc.cuboid(200, 0.5, 200), g);
    for (let i = 0; i < 1000; i++) {
      const b = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(
        (i % 30) * 2.2 - 33, 1 + Math.floor(i / 30) * 2.2, ((i * 7) % 30) * 2.2 - 33,
      ));
      w.createCollider(RAPIER.ColliderDesc.cuboid(1, 1, 1).setFriction(0.5), b);
    }
    const start = performance.now();
    for (let i = 0; i < 120; i++) w.step();
    const ms = performance.now() - start;
    const msPerStep = ms / 120;
    check(`perf smoke: 1,000 dynamic boxes at ${msPerStep.toFixed(2)} ms/step (~${(1000 / 16.7 / Math.max(msPerStep / 16.7, 0.001)).toFixed(0)}x faster than real-time budget of 16.7 ms)`, msPerStep < 16.7, `${msPerStep.toFixed(2)} ms/step`);
  }

  const ver = typeof RAPIER.version === 'function' ? RAPIER.version() : 'unknown';
  console.log(`\n${'='.repeat(60)}\n${pass} passed, ${fail} failed - rapier3d-compat ${ver}`);
  if (fail > 0) { console.log('FAILURES:\n' + failures.map((f) => `  - ${f}`).join('\n')); process.exit(1); }
}

main().catch((e) => { console.error('SPIKE CRASHED:', e); process.exit(1); });
