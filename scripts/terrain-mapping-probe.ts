/** Probe: which world cell does Rapier's heightfield put OUR spike grid (x,z) in?
 *  Drops balls at all candidate locations; the one that lands high pins the mapping. */
import { PhysicsWorld, ensureRapierReady, GRAVITY } from '../src/lib/game-engine/physics';
import type { StudioPart, PhysicsSettings } from '../src/lib/studio-store';

function mkPart(over: Partial<StudioPart> & { id: string }): StudioPart {
  return {
    name: over.id, type: 'Block', position: { x: 0, y: 0, z: 0 }, size: { x: 1, y: 1, z: 1 },
    rotation: { x: 0, y: 0, z: 0 }, color: '#888', material: 'Plastic', transparency: 0,
    reflectance: 0, anchored: false, canCollide: true, bodyMovers: [], ...over,
  } as StudioPart;
}

async function main() {
  await ensureRapierReady();
  const world = new PhysicsWorld({
    gravity: GRAVITY, collisionsEnabled: true, waterForce: 0,
    waterDirection: { x: 0, y: 0, z: 0 }, experimentalSolver: false,
  } as PhysicsSettings);

  const width = 6, length = 6, cellSize = 4;
  const heights = new Float32Array(width * length);
  // A 2x2 POINT plateau at grid points x∈{2,3}, z∈{3,4} (a flat 4x4
  // world-unit mesa the ball can REST on - a single spike point just
  // rolls the ball off before the check).
  for (const px of [2, 3]) for (const pz of [3, 4]) heights[px * length + pz] = 6;
  world.addTerrain({ width, length, cellSize, heights, seed: 1 } as never);

  // The plateau's world center IF the mapping is exact: points i sit at
  // world i*c-half; points {2,3} -> x∈[-4,0] center -2; {3,4} -> z∈[0,4] center 2.
  const halfW = (width * cellSize) / 2, halfL = (length * cellSize) / 2;
  const pt = (i: number) => i * cellSize - halfW;
  const cc = (x: number, z: number) => [((x + 0.5) * cellSize - halfW).toFixed(1), ((z + 0.5) * cellSize - halfL).toFixed(1)];
  const candidates: Array<[string, number, number]> = [
    ['exact pt-plateau', (pt(2) + pt(3)) / 2, (pt(3) + pt(4)) / 2],
    ['transposed', (pt(3) + pt(4)) / 2, (pt(2) + pt(3)) / 2],
    ['z-mirror', (pt(2) + pt(3)) / 2, -(pt(3) + pt(4)) / 2],
    ['x-mirror', -(pt(2) + pt(3)) / 2, (pt(3) + pt(4)) / 2],
    ['both', -(pt(2) + pt(3)) / 2, -(pt(3) + pt(4)) / 2],
    ['cell-center exact', ...cc(2, 4)].map(Number) as [number, number],
  ] as Array<[string, number, number]>;
  for (const [name, x, z] of candidates) {
    world.addBody(mkPart({ id: name, type: 'Sphere', position: { x, y: 25, z }, size: { x: 1, y: 1, z: 1 } }));
  }
  for (let i = 0; i < 300; i++) world.step(1 / 60);
  for (const [name] of candidates) {
    console.log(`${name.padEnd(20)} @ (${world.bodies.get(name)!.position.x.toFixed(1)}, ${world.bodies.get(name)!.position.z.toFixed(1)}) -> y = ${world.bodies.get(name)!.position.y.toFixed(2)}`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
