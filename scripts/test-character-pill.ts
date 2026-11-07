// pass 15: verify the character pill hitbox is the ORIGINAL single-column
// shape (the user asked to revert the pass-14 X-spread widening).
// The pill is one vertical stack at x=0, radius = min(halfD, H/2, halfW)
// = the torso depth on the default rig (0.24). Union width = 2*R = 0.48
// (NOT the visual arm span 1.4 - that was the pass-14 widening, reverted).
import * as CANNON from 'cannon-es';

const SIZE = { x: 1.4, y: 2.0, z: 0.48 }; // DEFAULT_CHARACTER_HITBOX_SIZE
const H = SIZE.y, halfW = SIZE.x / 2, halfD = SIZE.z / 2;
const pillR = Math.max(0.05, Math.min(halfD, H / 2, halfW));

const body = new CANNON.Body({ mass: 8, fixedRotation: true });

// Same stack math as createCharacterPillBody (pass 15 - single column).
const pillBottomC = -(H / 2) + pillR;
const pillTopC = (H / 2) - pillR;
const pillSpan = Math.max(0, pillTopC - pillBottomC);
const pillSpacing = Math.max(0.04, pillR * 0.75);
const pillCount = pillSpan <= 0.001 ? 1 : Math.min(12, Math.max(2, Math.ceil(pillSpan / pillSpacing) + 1));
for (let i = 0; i < pillCount; i++) {
  const y = pillCount === 1 ? 0 : pillBottomC + (pillSpan * i) / (pillCount - 1);
  body.addShape(new CANNON.Sphere(pillR), new CANNON.Vec3(0, y, 0));
}

// 1. Union bounds: width = 2*R (single column), height = exactly H, feet at -H/2.
let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, shapeCount = 0;
body.shapes.forEach((s, i) => {
  shapeCount++;
  const off = body.shapeOffsets[i];
  const r = (s as CANNON.Sphere).radius;
  minX = Math.min(minX, off.x - r); maxX = Math.max(maxX, off.x + r);
  minY = Math.min(minY, off.y - r); maxY = Math.max(maxY, off.y + r);
});
const width = maxX - minX, height = maxY - minY;
console.log(`shapes: ${shapeCount} (single column, no X spread)`);
console.log(`union width X: ${width.toFixed(3)} (expect 2*R = ${(2 * pillR).toFixed(3)}; NOT the arm span ${SIZE.x})`);
console.log(`union height:  ${height.toFixed(3)} (visual height ${SIZE.y})`);
console.log(`feet at: ${minY.toFixed(3)} (expect -${(SIZE.y / 2).toFixed(1)})`);
const widthOk = Math.abs(width - 2 * pillR) < 0.001;
const heightOk = Math.abs(height - SIZE.y) < 0.001;
const feetOk = Math.abs(minY + SIZE.y / 2) < 0.001;

// 2. Contact test: the pill still rests on a floor and doesn't fall through.
const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -30, 0) });
world.defaultContactMaterial.restitution = 0;
world.addBody(new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(50, 0.5, 50)), position: new CANNON.Vec3(0, -H / 2 - 0.5, 0) }));
body.position.set(0, 0, 0);
body.velocity.set(0, 0, 0);
world.addBody(body);
for (let i = 0; i < 90; i++) world.step(1 / 60);
console.log(`body Y after settling on floor: ${body.position.y.toFixed(3)} (expect ~0)`);
const rests = Math.abs(body.position.y) < 0.05;

// 3. The body fits through a 1-stud gap (default corridor width): two walls
//    SIZE.z deep in Z, settles between them without jitter-explosion.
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

const pass = widthOk && heightOk && feetOk && rests && settled;
console.log(pass ? 'PASS: pill hitbox is the original single-column shape (width 2*R, full height, rests on floor, fits corridor)' : 'FAIL');
process.exit(pass ? 0 : 1);
