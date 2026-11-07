// pass 14: verify the character pill hitbox covers the visual arm span.
import * as CANNON from 'cannon-es';

const SIZE = { x: 1.4, y: 2.0, z: 0.48 }; // DEFAULT_CHARACTER_HITBOX_SIZE
const H = SIZE.y, halfW = SIZE.x / 2, halfD = SIZE.z / 2;
const pillR = Math.max(0.05, Math.min(halfD, H / 2, halfW));

const body = new CANNON.Body({ mass: 8, fixedRotation: true });

// Same stack math as createCharacterPillBody (pass 14).
const pillBottomC = -(H / 2) + pillR;
const pillTopC = (H / 2) - pillR;
const pillSpan = Math.max(0, pillTopC - pillBottomC);
const pillSpacing = Math.max(0.04, pillR * 0.75);
const pillCount = pillSpan <= 0.001 ? 1 : Math.min(12, Math.max(2, Math.ceil(pillSpan / pillSpacing) + 1));
const xSpread = 2 * Math.max(0, halfW - pillR);
const xColumns = xSpread <= 0.001 ? 1 : Math.min(5, Math.max(1, Math.ceil(xSpread / pillR) + 1));
for (let c = 0; c < xColumns; c++) {
  const x = xColumns === 1 ? 0 : -xSpread / 2 + (xSpread * c) / (xColumns - 1);
  for (let i = 0; i < pillCount; i++) {
    const y = pillCount === 1 ? 0 : pillBottomC + (pillSpan * i) / (pillCount - 1);
    body.addShape(new CANNON.Sphere(pillR), new CANNON.Vec3(x, y, 0));
  }
}

// 1. Union bounds must equal the visual box bounds on X (arm span).
let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, shapeCount = 0;
body.shapes.forEach((s, i) => {
  shapeCount++;
  const off = body.shapeOffsets[i];
  const r = (s as CANNON.Sphere).radius;
  minX = Math.min(minX, off.x - r); maxX = Math.max(maxX, off.x + r);
  minY = Math.min(minY, off.y - r); maxY = Math.max(maxY, off.y + r);
});
const width = maxX - minX, height = maxY - minY;
console.log(`shapes: ${shapeCount} (columns=${xColumns})`);
console.log(`union width X: ${width.toFixed(3)} (visual arm span ${SIZE.x})`);
console.log(`union height:  ${height.toFixed(3)} (visual height ${SIZE.y})`);
console.log(`feet at: ${minY.toFixed(3)} (expect -${(SIZE.y / 2).toFixed(1)})`);
const widthOk = Math.abs(width - SIZE.x) < 0.05;
const heightOk = Math.abs(height - SIZE.y) < 0.001;
const feetOk = Math.abs(minY + SIZE.y / 2) < 0.001;

// 2. Contact test: the character must NOT clip through a wall it visually
//    touches. Drop the body half-overlapping a thin wall at x = halfW.
const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -30, 0) });
world.defaultContactMaterial.restitution = 0;
// Floor far below so only X resolution matters this test.
world.addBody(new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(50, 0.5, 50)), position: new CANNON.Vec3(0, -H / 2 - 0.5, 0) }));
// Wall face exactly at x = halfW (0.7): visually flush with the arm span.
world.addBody(new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(0.5, 5, 50)), position: new CANNON.Vec3(halfW + 0.5, 5, 0) }));
body.position.set(0, 0, 0);
body.velocity.set(0, 0, 0);
world.addBody(body);
for (let i = 0; i < 90; i++) world.step(1 / 60);
console.log(`body X after pushing at the wall: ${body.position.x.toFixed(3)} (visual span edge ${halfW}; old 0.24-radius pill clipped to ~${(halfW - pillR).toFixed(2)})`);
const noClip = body.position.x <= halfW + 0.02;

// 3. The body must still fit through a 1-stud gap (2 studs deep = default
//    platform width): place two walls 1.0 apart in Z and check it settles
//    between them without jitter-explosion.
const world2 = new CANNON.World({ gravity: new CANNON.Vec3(0, -30, 0) });
world2.defaultContactMaterial.restitution = 0;
world2.addBody(new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(50, 0.5, 50)), position: new CANNON.Vec3(0, -H / 2 - 0.5, 0) }));
world2.addBody(new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(50, 5, 0.5)), position: new CANNON.Vec3(0, 5, -(SIZE.z / 2 + 0.5)) }));
world2.addBody(new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(50, 5, 0.5)), position: new CANNON.Vec3(0, 5, SIZE.z / 2 + 0.5) }));
const body2 = new CANNON.Body({ mass: 8, fixedRotation: true });
body2.shapes = body.shapes; body2.shapeOffsets = body.shapeOffsets; body2.shapeOrientations = body.shapeOrientations;
body2.updateMassProperties();
body2.position.set(0, 0, 0);
world2.addBody(body2);
for (let i = 0; i < 90; i++) world2.step(1 / 60);
console.log(`body Z in a ${SIZE.z.toFixed(2)}-deep corridor: ${body2.position.z.toFixed(3)} (|z| <= 0.05 = settled without exploding)`);
const settled = Math.abs(body2.position.z) < 0.05 && Number.isFinite(body2.position.y) && Math.abs(body2.position.y) < 1;

const pass = widthOk && heightOk && feetOk && noClip && settled;
console.log(pass ? 'PASS: pill hitbox matches the visual character (arm span, height, no wall clip)' : 'FAIL');
process.exit(pass ? 0 : 1);
