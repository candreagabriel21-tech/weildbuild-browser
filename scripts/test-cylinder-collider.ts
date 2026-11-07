// Verify the corrected cylinder ConvexPolyhedron winding (pass 14 collision fix).
import * as CANNON from 'cannon-es';

function makeCylinder(sides: number, hx: number, hy: number, hz: number) {
  const verts: CANNON.Vec3[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const cx = Math.cos(a) * hx;
    const cz = Math.sin(a) * hz;
    verts.push(new CANNON.Vec3(cx, hy, cz));   // top ring    (2i)
    verts.push(new CANNON.Vec3(cx, -hy, cz));  // bottom ring (2i+1)
  }
  const faces: number[][] = [];
  // Top cap: reversed angle order -> +Y outward
  const top: number[] = [];
  for (let i = sides - 1; i >= 0; i--) top.push(i * 2);
  faces.push(top);
  // Bottom cap: angle order -> -Y outward
  const bottom: number[] = [];
  for (let i = 0; i < sides; i++) bottom.push(i * 2 + 1);
  faces.push(bottom);
  // Side walls: [top_i, top_i+1, bottom_i+1, bottom_i] -> outward
  for (let i = 0; i < sides; i++) {
    const a = i * 2;
    const b = ((i + 1) % sides) * 2;
    faces.push([a, b, b + 1, a + 1]);
  }
  return new CANNON.ConvexPolyhedron({ vertices: verts, faces });
}

const hx = 1, hy = 2, hz = 1;
const shape = makeCylinder(8, hx, hy, hz);

// 1. Every face normal must point OUTWARD (dot with face centroid > 0).
let bad = 0;
for (let f = 0; f < shape.faces.length; f++) {
  const face = shape.faces[f];
  const n = shape.faceNormals[f];
  const c = new CANNON.Vec3();
  for (const vi of face) c.vadd(shape.vertices[vi], c);
  c.scale(1 / face.length, c);
  const d = c.dot(n);
  if (d < 0.001) { bad++; console.log(`face ${f}: inward/zero normal (dot=${d.toFixed(3)})`); }
}
console.log(`outward normals: ${shape.faces.length - bad}/${shape.faces.length} OK`);

// 2. A sphere resting on the cylinder TOP must be supported (cap exists).
function freshWorld() {
  const w = new CANNON.World({ gravity: new CANNON.Vec3(0, -30, 0) });
  w.defaultContactMaterial.restitution = 0;
  w.addBody(new CANNON.Body({ mass: 0, shape }));
  return w;
}
let world = freshWorld();
const ball = new CANNON.Body({ mass: 1, shape: new CANNON.Sphere(0.2), position: new CANNON.Vec3(0, hy + 0.25, 0) });
world.addBody(ball);
for (let i = 0; i < 60; i++) world.step(1 / 60);
console.log(`sphere on top after 1s: y=${ball.position.y.toFixed(3)} (expect ~${(hy + 0.2).toFixed(3)}, resting on the cap)`);
const topSupported = Math.abs(ball.position.y - (hy + 0.2)) < 0.15;

// 3. Side contact: sphere overlapping the side must be pushed OUT radially.
world = freshWorld();
const ball2 = new CANNON.Body({ mass: 1, shape: new CANNON.Sphere(0.2), position: new CANNON.Vec3(hx + 0.19, 0, 0) });
world.addBody(ball2);
for (let i = 0; i < 60; i++) world.step(1 / 60);
const r = Math.hypot(ball2.position.x, ball2.position.z);
console.log(`sphere on side after 1s: r=${r.toFixed(3)} (expect ~${(hx + 0.2).toFixed(3)}, outside the wall)`);
const sideOk = r > hx + 0.1 && r < hx + 0.6;

// 4. Also verify a box resting on the cap (the character stands on cylinders).
world = freshWorld();
const box = new CANNON.Body({ mass: 1, shape: new CANNON.Box(new CANNON.Vec3(0.5, 0.5, 0.5)), position: new CANNON.Vec3(0, hy + 0.8, 0) });
world.addBody(box);
for (let i = 0; i < 60; i++) world.step(1 / 60);
console.log(`box on top after 1s: y=${box.position.y.toFixed(3)} (expect ~${(hy + 0.5).toFixed(3)})`);
const boxOk = Math.abs(box.position.y - (hy + 0.5)) < 0.2;

const pass = bad === 0 && topSupported && sideOk && boxOk;
console.log(pass ? 'PASS: cylinder collider matches the visual (caps + walls, outward)' : 'FAIL');
process.exit(pass ? 0 : 1);
