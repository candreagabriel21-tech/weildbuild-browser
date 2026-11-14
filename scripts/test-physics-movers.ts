// ═══════════════════════════════════════════════════════════════════════
// Physics mover test (WEBUILD MERGE - the "bugged physics" pass)
// ═══════════════════════════════════════════════════════════════════════
// Verifies the four servo BodyMovers actually drive the Rapier world:
//   • BodyVelocity          - the body reaches and holds the target velocity
//   • BodyAngularVelocity   - the body spins at the target rate
//   • BodyPosition          - the PD servo converges onto the target spot
//   • BodyGyro              - the PD servo converges onto the target yaw
// (Before the fix these wrote a JS mirror that the post-step sync
// overwrote, so they never moved collider-backed bodies at all.)

import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsWorld, ensureRapierReady } from '../src/lib/game-engine/physics';
import type { StudioPart } from '../src/lib/studio-store';

let failed = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  PASS  ${name}`);
  else { console.error(`  FAIL  ${name} ${detail}`); failed++; }
}

function makePart(overrides: Partial<StudioPart>): StudioPart {
  return {
    id: 'part_test',
    name: 'Mover Test',
    type: 'Block',
    position: { x: 0, y: 10, z: 0 },
    size: { x: 2, y: 2, z: 2 },
    rotation: { x: 0, y: 0, z: 0 },
    color: '#ffffff',
    material: 'Plastic',
    anchored: false,
    canCollide: true,
    ...overrides,
  } as StudioPart;
}

async function main() {
  await ensureRapierReady();

  console.log('\n=== Physics mover rebuild ===\n');

  // ── 1. BodyVelocity holds a target velocity against gravity ──
  {
    const world = new PhysicsWorld({ gravity: -35 } as any);
    const part = makePart({
      id: 'vel_body',
      bodyMovers: [{ id: 'm1', type: 'BodyVelocity', enabled: true, velocity: { x: 3, y: 0, z: 0 } }],
    } as Partial<StudioPart>);
    const body = world.addBody(part);
    for (let i = 0; i < 120; i++) world.step(1 / 60);
    const vx = body.velocity.x, vy = body.velocity.y, moved = body.position.x;
    check('BodyVelocity: reached target vx (3)', Math.abs(vx - 3) < 0.35, `vx=${vx.toFixed(3)}`);
    check('BodyVelocity: held vy against gravity', Math.abs(vy) < 0.65, `vy=${vy.toFixed(3)}`);
    check('BodyVelocity: actually moved', moved > 5, `x=${moved.toFixed(3)}`);
    void RAPIER; // keep the import meaningful in the type sense
  }

  // ── 2. BodyAngularVelocity spins the body ──
  {
    const world = new PhysicsWorld({ gravity: -35 } as any);
    const part = makePart({
      id: 'spin_body',
      anchored: true,
      bodyMovers: [{ id: 'm2', type: 'BodyAngularVelocity', enabled: true, angularVelocity: { x: 0, y: 2, z: 0 } }],
    } as Partial<StudioPart>);
    const body = world.addBody(part);
    for (let i = 0; i < 60; i++) world.step(1 / 60);
    const wy = body.angularVelocity.y;
    const turned = body.rotation.y;
    check('BodyAngularVelocity: reached target spin (2 rad/s)', Math.abs(wy - 2) < 0.4, `wy=${wy.toFixed(3)}`);
    check('BodyAngularVelocity: actually turned', Math.abs(turned) > 5, `yaw=${turned.toFixed(1)}deg`);
  }

  // ── 3. BodyPosition converges to the target spot ──
  {
    const world = new PhysicsWorld({ gravity: -35 } as any);
    const target = { x: 6, y: 10, z: -4 };
    const part = makePart({
      id: 'pos_body',
      bodyMovers: [{ id: 'm3', type: 'BodyPosition', enabled: true, position: target }],
    } as Partial<StudioPart>);
    const body = world.addBody(part);
    for (let i = 0; i < 240; i++) world.step(1 / 60);
    const d = Math.hypot(target.x - body.position.x, target.y - body.position.y, target.z - body.position.z);
    check('BodyPosition: converged (within 0.6 studs)', d < 0.6, `dist=${d.toFixed(3)}`);
  }

  // ── 4. BodyGyro converges to the target yaw ──
  {
    const world = new PhysicsWorld({ gravity: -35 } as any);
    const part = makePart({
      id: 'gyro_body',
      anchored: true,
      bodyMovers: [{ id: 'm4', type: 'BodyGyro', enabled: true, cframe: { x: 0, y: 90, z: 0 } }],
    } as Partial<StudioPart>);
    const body = world.addBody(part);
    for (let i = 0; i < 240; i++) world.step(1 / 60);
    const dy = Math.abs(((body.rotation.y - 90 + 540) % 360) - 180);
    check('BodyGyro: converged to yaw 90 (within 4 deg)', dy < 4, `yaw=${body.rotation.y.toFixed(1)}`);
  }

  console.log('');
  if (failed > 0) {
    console.error(`=== Physics mover test: ${failed} FAILURE(S) ===`);
    process.exit(1);
  }
  console.log('=== Physics mover test: all green ===');
}

main().catch((e) => { console.error(e); process.exit(1); });
