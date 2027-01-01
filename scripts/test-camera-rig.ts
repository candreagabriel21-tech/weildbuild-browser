/**
 * test-camera-rig.ts - behavioural proof for THE camera system
 * (src/lib/game-engine/camera-rig.ts), verified in Node with no canvas.
 *
 * Covers the one set of conventions every mode now shares, and the two bugs the
 * rebuild removes by construction:
 *   - first person used to look along the THIRD-person orbit angle, so the view
 *     swung by twice the pitch on every toggle (scenario 4);
 *   - a script camera with no yaw used to fall back to a radian value that was
 *     then read as degrees (scenario 11).
 *
 * Run:  npx tsx scripts/test-camera-rig.ts
 */
import * as THREE from 'three';
import {
  CameraRig, dirFromYawPitch, yawPitchFromDir, wrapAngle, shortestAngleDelta, lerpAngle,
  clampPitch, damp, PITCH_LIMIT, DEG, OCCLUSION_FIRST_PERSON_MARGIN, type OrbitPose,
} from '../src/lib/game-engine/camera-rig';

let pass = 0, fail = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failures.push(`${name}${detail ? ` - ${detail}` : ''}`); console.log(`  ✗ ${name}${detail ? ` - ${detail}` : ''}`); }
}
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const pose: OrbitPose = { position: new THREE.Vector3(), lookAt: new THREE.Vector3(), direction: new THREE.Vector3(), distance: 0 };

// 1. Conventions -----------------------------------------------------------------
console.log('1. Conventions');
{
  const d = dirFromYawPitch(0, 0, new THREE.Vector3());
  check('yaw 0, pitch 0 looks toward -Z', d.equals(v(0, 0, -1)));
  const up = dirFromYawPitch(0, 0.5, new THREE.Vector3());
  check('positive pitch looks UP', up.y > 0 && near(up.y, Math.sin(0.5)));
  const left = dirFromYawPitch(DEG * 90, 0, new THREE.Vector3());
  check('yaw +90deg turns LEFT (toward -X)', left.distanceTo(v(-1, 0, 0)) < 1e-9);
  const rt = yawPitchFromDir(-0.3, 0.5, 0.8, 0);
  const back = dirFromYawPitch(rt.yaw, rt.pitch, new THREE.Vector3()).normalize();
  check('yawPitchFromDir is the inverse of dirFromYawPitch', back.distanceTo(v(-0.3, 0.5, 0.8).normalize()) < 1e-9);
  check('wrapAngle wraps into [-pi, pi]', Math.abs(wrapAngle(3 * Math.PI)) === Math.PI && Math.abs(wrapAngle(-Math.PI)) === Math.PI && near(wrapAngle(0.3), 0.3));
  check('shortestAngleDelta takes the short way', near(shortestAngleDelta(3, -3), 2 * Math.PI - 6) && near(shortestAngleDelta(0.1, 0.2), 0.1));
  check('lerpAngle interpolates through the shortest arc', Math.abs(shortestAngleDelta(lerpAngle(3.0, -3.0, 0.5), 3.0 + (2 * Math.PI - 6) / 2)) < 1e-9);
  check('clampPitch stops just short of straight up/down', clampPitch(10) === PITCH_LIMIT && clampPitch(-10) === -PITCH_LIMIT);
}

// 2. Drag direction: ONE flag, two documented conventions -------------------------
console.log('2. Drag direction');
{
  const play = new CameraRig('orbit', { pitch: 0 });
  play.look(0, 100, 0.005); // drag DOWN 100px
  check('play (dragY -1): dragging down looks DOWN', play.pitch < 0 && near(play.pitch, -0.5));

  const editor = new CameraRig('free', { pitch: 0 });
  editor.dragY = 1;
  editor.look(0, 100, 0.005);
  check('editor (dragY +1): dragging down looks UP (the owner convention)', editor.pitch > 0 && near(editor.pitch, 0.5));

  const right = new CameraRig('free', { yaw: 0 });
  right.dragY = 1;
  right.look(100, 0, 0.005);
  check('dragging RIGHT turns right (yaw decreases) in both modes', right.yaw < 0 && near(right.yaw, -0.5));
  play.look(0, 10000, 0.005);
  check('pitch never passes the limit', play.pitch === -PITCH_LIMIT);
}

// 3. Third person sits BEHIND the look direction --------------------------------
console.log('3. Orbit geometry');
{
  const r = new CameraRig('orbit', { yaw: 0, pitch: -0.5 });
  r.distance = 10; r.distanceTarget = 10;
  r.setSubject(v(0, 5, 0), v(0, 6.5, 0));
  r.orbitPose(pose);
  check('looking down: the camera is ABOVE the subject', pose.position.y > 5);
  check('the camera is BEHIND (toward +Z when looking toward -Z)', pose.position.z > 0);
  check('the camera is at the requested distance', near(pose.distance, 10));
  check('third person looks at the subject', pose.lookAt.equals(v(0, 5, 0)));
  const flat = new CameraRig('orbit', { yaw: 0, pitch: 0 });
  flat.distance = 12; flat.setSubject(v(0, 5, 0), v(0, 6.5, 0)); flat.orbitPose(pose);
  check('level: the camera sits at the subject height straight behind', near(pose.position.y, 5) && near(pose.position.z, 12) && near(pose.position.x, 0));
}

// 4. First person shares the look direction (the old pitch-flip bug) ---------------
console.log('4. First person consistency');
{
  const r = new CameraRig('orbit', { yaw: 0, pitch: -0.5 }); // looking down
  r.distance = 10; r.firstPerson = true;
  r.setSubject(v(0, 5, 0), v(0, 6.5, 0));
  let lastLookY = Infinity, monotone = true;
  for (const blend of [0, 0.25, 0.5, 0.75, 1]) {
    r.firstPersonBlend = blend;
    r.orbitPose(pose);
    if (pose.lookAt.y > lastLookY + 1e-9) monotone = false;
    lastLookY = pose.lookAt.y;
  }
  check('blending into first person keeps looking DOWN the whole way (never flips up)', monotone && lastLookY < 6.5);
  check('in first person the camera sits at the eye', pose.position.distanceTo(v(0, 6.5, 0)) < 0.31);
  check('in first person the aim carries the same pitch', near(pose.lookAt.y - pose.position.y, Math.sin(-0.5) * 5 - Math.sin(-0.5) * 0.3, 1e-6));
}

// 5. Zoom + first-person hysteresis -------------------------------------------------
console.log('5. Zoom');
{
  const r = new CameraRig('orbit');
  r.setDistance(100); check('zoom clamps to maxDistance', r.distanceTarget === 30 && r.firstPerson === false);
  r.setDistance(0);   check('zoom clamps to minDistance', r.distanceTarget === 2 && r.firstPerson === true);
  r.setDistance(2.5); check('inside the hysteresis band the mode does not flicker', r.firstPerson === true);
  r.setDistance(2.9); check('past the exit threshold it returns to third person', r.firstPerson === false);
  r.setFirstPerson(true); const fpOn: boolean = r.firstPerson; check('setFirstPerson(true) zooms fully in', fpOn === true && r.distanceTarget === 2);
  r.setFirstPerson(false); const fpOff: boolean = r.firstPerson; check('setFirstPerson(false) backs out to a usable distance', fpOff === false && r.distanceTarget >= 4);
  r.dolly(-300); check('wheel up (negative deltaY) zooms IN', r.distanceTarget < 30);
  r.pinch(1.5); check('fingers spreading (ratio > 1) zooms OUT', r.distanceTarget > 2);
  r.distance = 30; r.update(0.016); check('distance eases toward its target', r.distance < 30 && r.distance > r.distanceTarget);
}

// 6. Free-fly -----------------------------------------------------------------------
console.log('6. Free-fly');
{
  const r = new CameraRig('free', { yaw: 0, pitch: 0, position: v(0, 0, 0) });
  r.moveSmoothing = 1000; // effectively instant for this check
  for (let i = 0; i < 60; i++) r.update(1 / 60, { forward: 1, strafe: 0, up: 0 });
  check('W flies toward -Z at moveSpeed studs/s', near(r.position.z, -20, 0.5) && near(r.position.x, 0) && near(r.position.y, 0));
  for (let i = 0; i < 60; i++) r.update(1 / 60, { forward: 0, strafe: 1, up: 0 });
  check('D strafes toward +X (screen right)', r.position.x > 15);
  for (let i = 0; i < 60; i++) r.update(1 / 60, { forward: 0, strafe: 0, up: 1 });
  check('up input flies along world +Y', r.position.y > 15);
  const z = r.position.z;
  r.dolly(-100); check('wheel dollies ALONG the look direction', r.position.z < z);
  const before = r.position.clone();
  r.pan(100, 0); check('pan right moves the camera LEFT (the world follows the drag)', r.position.x < before.x);
  const by = r.position.y;
  r.pan(0, 50); check('pan down moves the camera UP on screen', r.position.y > by);
}

// 7. One-shot animations ------------------------------------------------------------
console.log('7. Animations');
{
  const r = new CameraRig('free', { yaw: 0, pitch: 0, position: v(4, 4, 4) });
  const p0 = r.position.clone();
  r.lookAlong(1, 0, 0); // turn to face +X
  check('lookAlong starts an animation', r.animating);
  for (let i = 0; i < 30; i++) r.update(1 / 60);
  const d = dirFromYawPitch(r.yaw, r.pitch, new THREE.Vector3());
  check('lookAlong ends facing +X', d.distanceTo(v(1, 0, 0)) < 1e-6);
  check('lookAlong never moves the position', r.position.equals(p0) && !r.animating);
  r.flyTo(v(0, 2, 10), v(0, 2, 0));
  for (let i = 0; i < 60; i++) r.update(1 / 60);
  check('flyTo ends at the target position', r.position.distanceTo(v(0, 2, 10)) < 1e-6);
  const d2 = dirFromYawPitch(r.yaw, r.pitch, new THREE.Vector3());
  check('flyTo ends facing the look target', d2.distanceTo(v(0, 0, -1)) < 1e-6);
  r.lookAlong(0, 0, 1); r.look(1, 1, 0.01);
  check('input cancels a running animation', !r.animating);
}

// 8. Frame-rate independence --------------------------------------------------------
console.log('8. Frame-rate independence');
{
  check('damp over two half steps equals one full step', near(damp(damp(0, 10, 5, 0.5), 10, 5, 0.5), damp(0, 10, 5, 1)));
  const a = new CameraRig('free', { position: v(0, 0, 0) });
  const b = new CameraRig('free', { position: v(0, 0, 0) });
  for (let i = 0; i < 60; i++) a.update(1 / 60, { forward: 1, strafe: 0, up: 0 });
  for (let i = 0; i < 30; i++) b.update(1 / 30, { forward: 1, strafe: 0, up: 0 });
  check('one second of flight is the same at 60 fps and 30 fps', near(a.position.z, b.position.z, 1e-3));
  const c = new CameraRig('free', { position: v(0, 0, 0) });
  c.update(10, { forward: 1, strafe: 0, up: 0 });
  check('a huge delta (tab refocus) cannot teleport the camera', Math.abs(c.position.z) < 20 * 0.1 + 0.01);
}

// 9. Effects ------------------------------------------------------------------------
console.log('9. Effects');
{
  const cam = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
  const r = new CameraRig('orbit');
  r.shake = 1; r.update(1 / 60); r.applyEffects(cam, {}, 1 / 60);
  check('shake decays', r.shake < 1 && r.shake > 0);
  for (let i = 0; i < 600; i++) r.update(1 / 60);
  check('shake reaches zero', r.shake === 0);
  for (let i = 0; i < 120; i++) r.applyEffects(cam, { sprinting: true }, 1 / 60);
  check('sprint kicks the FOV toward sprintFov', near(cam.fov, 65, 0.5));
  for (let i = 0; i < 120; i++) r.applyEffects(cam, { sprinting: false }, 1 / 60);
  check('stopping returns the FOV to base', near(cam.fov, 50, 0.5));
}

// 10. followSubject / teleport -------------------------------------------------------
console.log('10. Free camera and teleport');
{
  const r = new CameraRig('orbit');
  r.setSubject(v(0, 5, 0), v(0, 6.5, 0));
  r.followSubject = false;
  r.setSubject(v(100, 5, 0), v(100, 6.5, 0));
  check('with followSubject off the camera keeps its subject', r.subject.x === 0);
  r.snapTo(v(7, 5, 0), v(7, 6.5, 0));
  check('snapTo moves the subject at once and resumes following', r.subject.x === 7 && !!r.followSubject);
}

// 11. Script camera: degrees on the API, never mixed with radians ---------------------
console.log('11. Script camera');
{
  const cam = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
  const r = new CameraRig('free', { yaw: 0.4, pitch: -0.2 });
  r.applyScriptOverride(cam, { position: v(1, 2, 3), yaw: null, pitch: null });
  const keep = dirFromYawPitch(r.yaw, r.pitch, new THREE.Vector3());
  const got = cam.getWorldDirection(new THREE.Vector3());
  check('a shot without angles keeps the rig yaw/pitch (no degree mix-up)', got.distanceTo(keep) < 1e-6);
  r.applyScriptOverride(cam, { position: v(1, 2, 3), yaw: 90, pitch: 0 });
  const face = cam.getWorldDirection(new THREE.Vector3());
  check('yaw 90 (degrees) faces -X', face.distanceTo(v(-1, 0, 0)) < 1e-6);
  check('the shot position is applied', cam.position.equals(v(1, 2, 3)));
  r.applyScriptOverride(cam, { position: null, yaw: 0, pitch: 80 });
  const steep = cam.getWorldDirection(new THREE.Vector3());
  check('pitch 80 (degrees) looks steeply up', steep.y > 0.98);
}

// 12. Occlusion first person (report: "camera bugs when I push a box") --------------
// When the occlusion clamp pulls the camera all the way up to the character
// (a crate pressed against it, a wall corner), the camera becomes FIRST PERSON:
// it sits at the eye and the body is hidden, instead of parking inside the
// torso where it showed the inside of the character.
console.log('12. Occlusion first person');
{
  const r = new CameraRig('orbit', { yaw: 0, pitch: -0.5 });
  r.setSubject(v(0, 1.2, 0), v(0, 1.8, 0)); // chest, head: eye 0.6 above the chest
  const limit = 0.6 + OCCLUSION_FIRST_PERSON_MARGIN;
  const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.01, 1000);
  const settle = (allowed: number) => { for (let i = 0; i < 60; i++) { r.noteOcclusion(allowed, 1 / 60); } };

  settle(12);
  r.orbitPose(pose);
  r.placeOrbit(cam, pose, 12, 1 / 60);
  const third = cam.position.clone();
  check('free view: third person, blend 0', r.occlusionBlend === 0 && !r.inFirstPerson && near(third.distanceTo(v(0, 1.2, 0)), 12, 1e-6));

  settle(3);
  check('a partial pull-in (3 studs) stays third person', r.occlusionBlend === 0 && !r.inFirstPerson, `blend=${r.occlusionBlend}`);

  settle(limit + 0.01);
  check('just above the threshold: still third person', r.occlusionBlend < 1e-3, `blend=${r.occlusionBlend.toFixed(3)}`);

  // A crate pressed against the character: the clamp allows ~0.15 studs.
  settle(0.15);
  check('full pop: first person (body hidden by inFirstPerson)', r.inFirstPerson && r.occlusionBlend > 0.99, `blend=${r.occlusionBlend.toFixed(3)}`);
  for (let i = 0; i < 90; i++) { r.orbitPose(pose); r.placeOrbit(cam, pose, 0.15, 1 / 60); } // the aim eases over a few frames
  const eyePos = v(0, 1.8, 0).add(dirFromYawPitch(0, -0.5, new THREE.Vector3()).multiplyScalar(0.3));
  check('camera sits at the eye, not inside the torso', cam.position.distanceTo(eyePos) < 1e-3, cam.position.toArray().join(','));
  const look = cam.getWorldDirection(new THREE.Vector3());
  const want = dirFromYawPitch(0, -0.5, new THREE.Vector3());
  check('and looks along the player\'s look direction', look.distanceTo(want) < 1e-3, look.toArray().map((n) => n.toFixed(3)).join(','));

  // Free again: eases back to third person.
  for (let i = 0; i < 60; i++) { r.noteOcclusion(12, 1 / 60); r.orbitPose(pose); r.placeOrbit(cam, pose, 12, 1 / 60); }
  check('view free again: back to third person', r.occlusionBlend === 0 && !r.inFirstPerson, `blend=${r.occlusionBlend.toFixed(3)}`);

  // Zoom first person and occlusion first person are one state for the body.
  r.setFirstPerson(true);
  for (let i = 0; i < 60; i++) r.update(1 / 60);
  r.noteOcclusion(12, 1 / 60);
  check('zoomed first person counts as first person too', r.inFirstPerson && r.occlusionBlend === 0);

  // A non-finite clamp value (a corrupt frame) never forces first person.
  const q = new CameraRig('orbit');
  q.setSubject(v(0, 1.2, 0), v(0, 1.8, 0));
  q.noteOcclusion(NaN, 1 / 60);
  check('NaN allowed distance is ignored (no forced first person)', q.occlusionBlend === 0);
}

console.log(`\n${'='.repeat(60)}\n${pass} passed, ${fail} failed`);
if (fail > 0) { console.log('FAILURES:\n' + failures.map((f) => `  - ${f}`).join('\n')); }
process.exit(fail > 0 ? 1 : 0);
