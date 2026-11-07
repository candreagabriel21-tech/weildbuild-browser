// pass 15: verify the REAL physics.ts shapes (cylinder + character pill +
// sphere). The pill is the ORIGINAL single-column shape (pass-14's X-spread
// widening was reverted on the user's request), and the Sphere part now
// collides as a real sphere (or an ellipsoid-hugging sphere stack when
// stretched) instead of an AABB box.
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

// ─── Character pill: ORIGINAL single-column shape (pass-15 revert) ───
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
  const halfD = span.z / 2;
  const expectedR = Math.max(0.05, Math.min(halfD, span.y / 2, span.x / 2));
  // pass 15: width is 2*R (single column), NOT the arm span.
  check(`pill width = 2*R (${(2 * expectedR).toFixed(2)}, NOT the arm span ${span.x})`, Math.abs((maxX - minX) - 2 * expectedR) < 0.001, `width=${(maxX - minX).toFixed(3)}`);
  check(`pill height = visual height (${span.y})`, Math.abs((maxY - minY) - span.y) < 0.001, `height=${(maxY - minY).toFixed(3)}`);
  check('pill feet at -H/2', Math.abs(minY + span.y / 2) < 0.001, `minY=${minY.toFixed(3)}`);
  check('all shapes at x=0 (single column)', pill.shapes.every((_: any, i: number) => Math.abs(pill.shapeOffsets[i].x) < 1e-6), 'an X-offset is non-zero');
  check(`shape count sane (<= ${12})`, pill.shapes.length <= 12, `shapes=${pill.shapes.length}`);
}

// ─── Baseplate as a plain Block: addBody must give it a real collider ───
{
  const world: any = new PhysicsWorld({ gravity: -30, collisionsEnabled: true, waterForce: 1, waterDirection: { x: 1, y: 0, z: 0 }, experimentalSolver: false });
  const bpPart: any = {
    id: 'bp1', type: 'Block', name: 'Baseplate',
    position: { x: 100, y: 100, z: 100 }, size: { x: 100, y: 1, z: 100 }, rotation: { x: 0, y: 0, z: 0 },
    material: 'Plastic', transparency: 0, reflectance: 0, anchored: true, canCollide: true,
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

// ─── Sphere part: a ball collides as a real sphere (not an AABB box) ───
{
  const world: any = new PhysicsWorld({ gravity: -30, collisionsEnabled: true, waterForce: 1, waterDirection: { x: 1, y: 0, z: 0 }, experimentalSolver: false });
  // Unstretched sphere: a single CANNON.Sphere shape (no box).
  const sphPart: any = {
    id: 'sph1', type: 'Sphere', name: 'Ball',
    position: { x: 0, y: 0, z: 0 }, size: { x: 2, y: 2, z: 2 }, rotation: { x: 0, y: 0, z: 0 },
    material: 'Plastic', transparency: 0, reflectance: 0, anchored: true, canCollide: true,
    friction: 0.5, elasticity: 0, density: 1, children: [], parentId: null, bodyMovers: [], effects: [],
  };
  world.addBody(sphPart);
  const cb = world.getCannonBody('sph1')!;
  check('sphere body exists', !!cb);
  check('unstretched sphere = a single CANNON.Sphere (radius 1.0)', cb.shapes.length === 1 && cb.shapes[0].type === CANNON.Shape.types.SPHERE && Math.abs((cb.shapes[0] as any).radius - 1.0) < 0.001, `shapes=${cb.shapes.length}, type=${cb.shapes[0]?.type}`);
  // A box resting on the sphere must touch at the sphere's TOP pole (y=1),
  // not float on an AABB corner. Drop a small box centered above the pole.
  const box = new CANNON.Body({ mass: 1, shape: new CANNON.Box(new CANNON.Vec3(0.2, 0.2, 0.2)), position: new CANNON.Vec3(0, 1.5, 0) });
  (box as any).collisionFilterGroup = 1; (box as any).collisionFilterMask = -1;
  world.world.addBody(box);
  for (let i = 0; i < 120; i++) world.world.step(1 / 60);
  // Box bottom (y - 0.2) rests on sphere top (y=1) -> box center y=1.2.
  check('box rests on the sphere pole (y≈1.2, true sphere contact)', Math.abs(box.position.y - 1.2) < 0.05, `y=${box.position.y.toFixed(3)}`);

  // Stretched sphere (a pill: 2×6×2): a STACK of spheres along Y, not a box.
  const stretchPart: any = {
    id: 'sph2', type: 'Sphere', name: 'Pill', position: { x: 0, y: 0, z: 0 }, size: { x: 2, y: 6, z: 2 }, rotation: { x: 0, y: 0, z: 0 },
    material: 'Plastic', transparency: 0, reflectance: 0, anchored: true, canCollide: true, friction: 0.5, elasticity: 0, density: 1, children: [], parentId: null, bodyMovers: [], effects: [],
  };
  world.addBody(stretchPart);
  const cb2 = world.getCannonBody('sph2')!;
  check('stretched sphere = a stack of sphere shapes (>= 2)', cb2.shapes.length >= 2 && cb2.shapes.every((s: any) => s.type === CANNON.Shape.types.SPHERE), `shapes=${cb2.shapes.length}`);
  // The stack's union bounds must hug the visual ellipsoid (Y span = 6).
  cb2.updateAABB();
  const aabb2 = cb2.aabb;
  check('stretched sphere AABB Y spans the visual height (±3)', Math.abs(aabb2.upperBound.y - 3) < 0.15 && Math.abs(aabb2.lowerBound.y + 3) < 0.15, `upper=${aabb2.upperBound.y.toFixed(2)}, lower=${aabb2.lowerBound.y.toFixed(2)}`);
  // X/Z extent is the cross-section radius (~1), NOT the AABB box's full 1.
  check('stretched sphere X extent ≈ cross-section (±1)', Math.abs(aabb2.upperBound.x - 1) < 0.15, `upper=${aabb2.upperBound.x.toFixed(2)}`);
}

console.log('');
if (failures === 0) console.log('✓ pass 15 physics verification: ALL CHECKS PASS');
else { console.log(`✗ ${failures} check(s) FAILED`); process.exit(1); }
