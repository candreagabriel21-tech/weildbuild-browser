/** Quick diagnostic: where does Rapier 0.21 actually place a heightfield? */
import RAPIER from '@dimforge/rapier3d-compat';

async function main() {
  await RAPIER.init();
  const w = new RAPIER.World({ x: 0, y: -35, z: 0 });
  w.timestep = 1 / 60;

  const nrows = 8, ncols = 8;
  const heights = new Float32Array((nrows + 1) * (ncols + 1));
  for (let i = 0; i < heights.length; i++) heights[i] = 5; // FLAT at +5 → surface should be unmistakable
  const body = w.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, 0, 0));
  const collider = w.createCollider(
    RAPIER.ColliderDesc.heightfield(nrows, ncols, heights, { x: 10, y: 1, z: 10 }),
    body,
  );

  // Collider AABB - ground truth of where the field lives.
  try {
    const aabb = (collider as any).aabb ? (collider as any).aabb() : (collider as any).computeAABB();
    console.log('collider AABB:', JSON.stringify(aabb));
  } catch (e) { console.log('AABB call failed:', (e as Error).message); }

  // Raycast a grid from y=+50 downward - BEFORE any step...
  console.log('- before any step -');
  for (const [x, z] of [[0, 0], [5, 0], [10, 0], [20, 0]] as const) {
    const ray = new RAPIER.Ray({ x, y: 50, z }, { x: 0, y: -1, z: 0 });
    const hit = w.castRay(ray, 200, true);
    const d = hit ? ((hit as any).timeOfImpact ?? (hit as any).toi) : null;
    console.log(`ray at (${x}, ${z}): ${d === null ? 'NO HIT' : 'hit at y=' + (50 - d).toFixed(2)}`);
  }

  // ...then again AFTER one step (query pipeline refresh).
  w.step();
  console.log('- after one step -');
  for (const [x, z] of [[0, 0], [5, 0], [10, 0], [20, 0], [0, 10], [0, -10], [-20, 0]] as const) {
    const ray = new RAPIER.Ray({ x, y: 50, z }, { x: 0, y: -1, z: 0 });
    const hit = w.castRay(ray, 200, true);
    const d = hit ? ((hit as any).timeOfImpact ?? (hit as any).toi) : null;
    console.log(`ray at (${x}, ${z}): ${d === null ? 'NO HIT' : 'hit at y=' + (50 - d).toFixed(2)}`);
  }

  // Drop a ball dead center.
  const ball = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 15, 0));
  w.createCollider(RAPIER.ColliderDesc.ball(0.5), ball);
  for (let i = 0; i < 180; i++) w.step();
  console.log('ball after 3s:', JSON.stringify(ball.translation()));
}
main().catch((e) => { console.error(e); process.exit(1); });
