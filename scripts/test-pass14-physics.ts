// pass 14: verify the REAL physics.ts shapes (cylinder + character pill).
import { PhysicsWorld, DEFAULT_CHARACTER_HITBOX_SIZE } from '../src/lib/game-engine/physics';
import * as CANNON from 'cannon-es';

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (ok) console.log(`✓ ${label}`);
  else { console.log(`✗ ${label}${detail ? ' — ' + detail : ''}`); failures++; }
};

// ─── Cylinder: sphere + box must rest exactly on the cap ───
{
  const world: any = new PhysicsWorld({ gravity: -30, collisionsEnabled: true, waterForce: 1, waterDirection: { x: 1, y: 0, z: 0 }, experimentalSolver: false });
  const cylPart: any = {
    id: 'cyl1', type: 'Cylinder', name: 'Cyl',
    position: { x: 0, y: 0, z: 0 }, size: { x: 2, y: 4, z: 2 }, rotation: { x: 0, y: 0, z: 0 },
    material: 'Plastic', transparency: 0, reflectance: 0, anchored: true, canCollide: true,
    friction: 0.5, elasticity: 0, density: 1, children: [], parentId: null, bodyMovers: [], effects: [],
  };
  world.addBody(cylPart);
  const cb = world.getCannonBody('cyl1')!;
  check('cylinder body exists', !!cb);
  // Rest a small box exactly on the top cap.
  const box = new CANNON.Body({ mass: 1, shape: new CANNON.Box(new CANNON.Vec3(0.4, 0.4, 0.4)), position: new CANNON.Vec3(0, 2.4, 0) });
  (box as any).collisionFilterGroup = 1; (box as any).collisionFilterMask = -1;
  world.world.addBody(box); // raw cannon body (test-only)
  for (let i = 0; i < 90; i++) world.world.step(1 / 60); // step the raw cannon world
  check('box rests on the cylinder cap (y≈2.4)', Math.abs(box.position.y - 2.4) < 0.05, `y=${box.position.y.toFixed(3)}`);
  // The collider's world AABB must match the visual extents (top at +2).
  cb.updateAABB();
  const aabb = cb.aabb;
  check('cylinder AABB top = visual top (+2)', Math.abs(aabb.upperBound.y - 2) < 0.01, `upper=${aabb.upperBound.y}`);
  check('cylinder AABB bottom = visual bottom (-2)', Math.abs(aabb.lowerBound.y + 2) < 0.01, `lower=${aabb.lowerBound.y}`);
  check('cylinder AABB X extent = visual (±1)', Math.abs(aabb.upperBound.x - 1) < 0.01, `upper=${aabb.upperBound.x}`);
}

// ─── Character pill: arm-span coverage via the real createCharacterPillBody ───
{
  const world: any = new PhysicsWorld({ gravity: -30, collisionsEnabled: true, waterForce: 1, waterDirection: { x: 1, y: 0, z: 0 }, experimentalSolver: false });
  const pill = world.createCharacterPillBody({ x: 0, y: 0, z: 0 });
  // Union bounds over the stacked spheres.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  pill.shapes.forEach((s: any, i: number) => {
    const off = pill.shapeOffsets[i];
    minX = Math.min(minX, off.x - s.radius); maxX = Math.max(maxX, off.x + s.radius);
    minY = Math.min(minY, off.y - s.radius); maxY = Math.max(maxY, off.y + s.radius);
  });
  const span = DEFAULT_CHARACTER_HITBOX_SIZE;
  check(`pill spans the full arm span (${span.x})`, Math.abs((maxX - minX) - span.x) < 0.05, `width=${(maxX - minX).toFixed(3)}`);
  check(`pill height = visual height (${span.y})`, Math.abs((maxY - minY) - span.y) < 0.001, `height=${(maxY - minY).toFixed(3)}`);
  check('pill feet at -H/2', Math.abs(minY + span.y / 2) < 0.001, `minY=${minY.toFixed(3)}`);
  check(`shape count sane (<= ${5 * 12})`, pill.shapes.length <= 60, `shapes=${pill.shapes.length}`);
}

// ─── Baseplate as a plain Block: addBody must give it a real collider ───
{
  const world: any = new PhysicsWorld({ gravity: -30, collisionsEnabled: true, waterForce: 1, waterDirection: { x: 1, y: 0, z: 0 }, experimentalSolver: false });
  const bpPart: any = {
    id: 'bp1', type: 'Block', name: 'Baseplate',
    position: { x: 100, y: 100, z: 100 }, size: { x: 100, y: 1, z: 100 }, rotation: { x: 0, y: 0, z: 0 },
    material: 'Wireframe', transparency: 0, reflectance: 0, anchored: true, canCollide: true,
    friction: 0.5, elasticity: 0, density: 1, children: [], parentId: null, bodyMovers: [], effects: [],
  };
  world.addBody(bpPart);
  const cb = world.getCannonBody('bp1');
  check('moved baseplate gets a collider at its position', !!cb && Math.abs(cb.position.x - 100) < 0.01 && Math.abs(cb.position.z - 100) < 0.01);
  // A sphere dropped above it must land on its top (y=100.5), proving a
  // repositioned baseplate is solid ground exactly where it renders.
  if (cb) {
    const s = new CANNON.Body({ mass: 1, shape: new CANNON.Sphere(0.25), position: new CANNON.Vec3(100, 102, 100) });
    (s as any).collisionFilterGroup = 1; (s as any).collisionFilterMask = -1;
    world.world.addBody(s);
    for (let i = 0; i < 120; i++) world.world.step(1 / 60);
    check('sphere rests on the moved baseplate (y≈100.75)', Math.abs(s.position.y - 100.75) < 0.1, `y=${s.position.y.toFixed(3)}`);
  }
}

console.log('');
if (failures === 0) console.log('✓ pass 14 physics verification: ALL CHECKS PASS');
else { console.log(`✗ ${failures} check(s) FAILED`); process.exit(1); }
