// ═══════════════════════════════════════════════════════════════════
// WeildBuild v13.8 E2E - the 8 fixes from the user's bug report
// 1. Character part selection NO LONGER jumps parts (~3 stud glitch)
//    - gizmo attaches to a world-space PROXY (scene-root parent)
//    - store positions + rig group stay identical through selection
//    - rotated CharacterRoot: rendered rotations are WYSIWYG, no snap
// 2. Stop-slide: releasing WASD stops the character fast (obby safe)
// 3. Multi-select works: shift-click AND ctrl-click build selections
// 4. "when clicked" fires ONCE per left click (was twice), right click once
// 5. Weld tool creates joints; joints become REAL cannon constraints in
//    play (welded unanchored part hangs instead of falling)
// 6. Death = explosion into bits (no tip-over), character hidden, debris
//    spawns, respawn restores HP + clears debris
// ═══════════════════════════════════════════════════════════════════
const { chromium } = require('playwright');

const BASE = 'http://localhost:3210';
const results = [];
function pass(name) { results.push(['PASS', name]); console.log('  ✅ ' + name); }
function fail(name, why) { results.push(['FAIL', name + ' — ' + why]); console.log('  ❌ ' + name + ' — ' + why); }

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 300)));

  const S = () => page.evaluate(() => window.__wbStudio.getState());

  const startPlay = async () => {
    await page.click('button:has-text("Test")');
    await page.waitForTimeout(400);
    await page.click('button[title="Test Play"]');
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(1000);
      const st = await S();
      if (st.playState.isPlaying && !st.loadProgress.active && !st.loadProgress.physicsPending) return true;
    }
    return false;
  };
  const stopPlay = async () => {
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(1500);
    const st = await S();
    if (!st.playState.isPlaying) return true;
    await page.click('button:has-text("Test")').catch(() => {});
    await page.waitForTimeout(400);
    await page.click('button[title="Stop"]').catch(() => {});
    await page.waitForTimeout(2000);
    return true;
  };
  // Project a world point to PAGE coords for mouse clicks. The studio canvas
  // is smaller than the viewport (explorer/properties panels) - map NDC
  // through the canvas's bounding rect, not the full window.
  const project = (world) => page.evaluate((w) => {
    const camera = window.__wbCamera;
    const applyM = (m, v) => ({
      x: m.elements[0] * v.x + m.elements[4] * v.y + m.elements[8] * v.z + m.elements[12],
      y: m.elements[1] * v.x + m.elements[5] * v.y + m.elements[9] * v.z + m.elements[13],
      z: m.elements[2] * v.x + m.elements[6] * v.y + m.elements[10] * v.z + m.elements[14],
      w: m.elements[3] * v.x + m.elements[7] * v.y + m.elements[11] * v.z + m.elements[15],
    });
    camera.updateWorldMatrix(true, false);
    const view = camera.matrixWorldInverse || camera.matrixWorld.clone().invert();
    const c1 = applyM(view, w);
    const clip = applyM(camera.projectionMatrix, c1);
    const ndcX = clip.x / clip.w;
    const ndcY = clip.y / clip.w;
    const canvases = Array.from(document.querySelectorAll('canvas'));
    let canvas = null;
    let best = -1;
    canvases.forEach((c) => {
      const r = c.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > best) { best = area; canvas = c; }
    });
    const rect = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0, width: 1600, height: 900 };
    return {
      x: Math.round(rect.left + (ndcX * 0.5 + 0.5) * rect.width),
      y: Math.round(rect.top + (-ndcY * 0.5 + 0.5) * rect.height),
    };
  }, world);

  console.log('\n═══ SETUP: fresh studio ═══');
  await page.goto(BASE + '/studio', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(8000);
  // The studio restores the last project from localStorage ~1-2s after mount
  // (AFTER this point) - run the cleanup twice with a gap so restored
  // leftovers from previous test runs are also stripped.
  const cleanup = () => page.evaluate(() => {
    const st = window.__wbStudio.getState();
    const junk = [];
    st.objects.forEach((o) => {
      if (o.isBaseplate || o.isCharacterPart || o.isCharacterRoot || o.isSpawnPoint) return;
      junk.push(o.id);
    });
    junk.forEach((id) => st.removeObject(id));
    st.clearSelection();
    if (st.joints && st.joints.length) window.__wbStudio.setState({ joints: [] });
    st.objects.forEach((o) => {
      if (o.isCharacterRoot && (o.rotation.x || o.rotation.y || o.rotation.z)) {
        st.updateObject(o.id, { rotation: { x: 0, y: 0, z: 0 } });
      }
    });
  });
  await cleanup();
  // The app restores the last local project only AFTER its auth/server check
  // finishes (the server is unreachable here, so that's a ~10-15s timeout).
  // Keep cleaning until two consecutive passes find nothing to remove.
  let stablePasses = 0;
  for (let i = 0; i < 10 && stablePasses < 2; i++) {
    await page.waitForTimeout(2500);
    const removed = await page.evaluate(() => {
      const st = window.__wbStudio.getState();
      const junk = [];
      st.objects.forEach((o) => {
        if (o.isBaseplate || o.isCharacterPart || o.isCharacterRoot || o.isSpawnPoint) return;
        junk.push(o.id);
      });
      junk.forEach((id) => st.removeObject(id));
      st.clearSelection();
      if (st.joints && st.joints.length) window.__wbStudio.setState({ joints: [] });
      return junk.length;
    });
    stablePasses = removed === 0 ? stablePasses + 1 : 0;
  }
  await page.waitForTimeout(600);

  // ═══ TEST 1: selection glitch (character parts never jump) ═══
  console.log('\n═══ TEST 1: character part selection - no position jumps ═══');
  const rig0 = await page.evaluate(() => {
    const s = window.__wbStudio.getState();
    const parts = [];
    s.objects.forEach((o) => { if (o.isCharacterPart) parts.push({ id: o.id, name: o.name, pos: { ...o.position }, rot: { ...o.rotation } }); });
    let root = null;
    s.objects.forEach((o) => { if (o.isCharacterRoot) root = { id: o.id, pos: { ...o.position } }; });
    return { parts, root };
  });
  // Rotate the root 90° like the user did, then select every part with every tool.
  // NOTE: rotating the root legitimately rotates the parts' stored positions
  // (the whole body turns with it) - so snapshot AFTER the rotation.
  await page.evaluate((rid) => {
    window.__wbStudio.getState().updateObject(rid, { rotation: { x: 0, y: 90, z: 0 } });
  }, rig0.root.id);
  await page.waitForTimeout(500);
  const rigSnap = await page.evaluate(() => {
    const s = window.__wbStudio.getState();
    const parts = [];
    s.objects.forEach((o) => { if (o.isCharacterPart) parts.push({ id: o.id, name: o.name, pos: { ...o.position }, rot: { ...o.rotation } }); });
    return { parts };
  });

  let jumpDetected = false;
  const jumpReport = [];
  for (const part of rigSnap.parts) {
    for (const tool of ['Select', 'Move', 'Rotate', 'Scale']) {
      await page.evaluate(({ pid, t }) => {
        const st = window.__wbStudio.getState();
        st.setActiveTool(t);
        st.selectObject(t === 'Select' ? pid : pid);
      }, { pid: part.id, t: tool });
      await page.waitForTimeout(250);
      const now = await page.evaluate((pid) => {
        const s = window.__wbStudio.getState();
        const p = s.objects.get(pid);
        let rootPos = null;
        s.objects.forEach((o) => { if (o.isCharacterRoot) rootPos = { ...o.position }; });
        return { pos: { ...p.position }, rootPos };
      }, part.id);
      const d = Math.abs(now.pos.x - part.pos.x) + Math.abs(now.pos.y - part.pos.y) + Math.abs(now.pos.z - part.pos.z);
      if (d > 0.001) { jumpDetected = true; jumpReport.push({ part: part.name, tool, d, now: now.pos, was: part.pos }); }
    }
  }
  jumpDetected
    ? fail('no selection jumps (all parts x all tools, root rotated 90°)', JSON.stringify(jumpReport.slice(0, 3)))
    : pass('no selection jumps: all 7 body parts x 4 tools keep exact positions (root rotated 90°)');

  // Gizmo target = world-space proxy (parent is the Scene)
  const proxyOk = await page.evaluate((pid) => {
    const s = window.__wbStudio.getState();
    s.setActiveTool('Move');
    s.selectObject(pid);
    return new Promise((resolve) => {
      setTimeout(() => {
        // find the registered mesh by checking scene children that are not visible
        const scene = window.__wbScene;
        let found = null;
        scene.children.forEach((c) => {
          if (c.type === 'Object3D' && c.visible === false && typeof c.raycast === 'function') {
            // proxies are the only invisible Object3D children of the scene
            found = found || { parentType: c.parent ? c.parent.type : null, pos: { x: c.position.x, y: c.position.y, z: c.position.z } };
          }
        });
        resolve(found);
      }, 600);
    });
  }, rig0.parts[0].id);
  proxyOk && proxyOk.parentType === 'Scene'
    ? pass('gizmo attaches to a world-space PROXY at the scene root (no positioned parent to fight)')
    : fail('proxy at scene root', JSON.stringify(proxyOk));

  await page.evaluate(() => window.__wbStudio.getState().clearSelection());
  await page.evaluate((rid) => {
    window.__wbStudio.getState().updateObject(rid, { rotation: { x: 0, y: 0, z: 0 } });
  }, rig0.root.id);
  await page.waitForTimeout(400);

  // ═══ TEST 2: multi-select (shift + ctrl real clicks) ═══
  console.log('\n═══ TEST 2: multi-select with shift-click + ctrl-click ═══');
  // Create two blocks in view (fresh getState() after every action - zustand
  // snapshots go stale the moment an action runs)
  const twoBlocks = await page.evaluate(() => {
    const ids = [];
    for (let i = 0; i < 2; i++) {
      window.__wbStudio.getState().addPart('Block');
      const nid = window.__wbStudio.getState().selectedIds[0];
      window.__wbStudio.getState().updateObject(nid, { position: { x: -4 + i * 3, y: 1, z: -4 }, size: { x: 2, y: 2, z: 2 } });
      ids.push(nid);
    }
    window.__wbStudio.getState().clearSelection();
    return ids;
  });
  await page.waitForTimeout(500);
  // focus the area (and use the plain Select tool - TEST 1 leaves 'Scale'
  // active, whose face handles can intercept clicks near a selected part)
  await page.evaluate((id) => {
    const st = window.__wbStudio.getState();
    st.setActiveTool('Select');
    st.requestCameraFocus(id);
  }, twoBlocks[0]);
  await page.waitForTimeout(900);
  const s1 = await project({ x: -4, y: 1, z: -4 });
  const s2 = await project({ x: -1, y: 1, z: -4 });
  await page.mouse.click(s1.x, s1.y);
  await page.waitForTimeout(250);
  await page.keyboard.down('Shift');
  await page.mouse.click(s2.x, s2.y);
  await page.keyboard.up('Shift');
  await page.waitForTimeout(400);
  let sel = await S();
  const multiShift = sel.selectedIds.length === 2 && twoBlocks.every((id) => sel.selectedIds.includes(id));
  if (!multiShift) {
    const debug = await page.evaluate((ids) => {
      const st = window.__wbStudio.getState();
      return ids.map((id) => {
        const o = st.objects.get(id) || [...st.objects.values()].find((o2) => o2.id === id);
        const any = o || null;
        // find by selection if missing
        return any ? { id, name: any.name, type: any.type, pos: any.position, flags: { base: any.isBaseplate, char: any.isCharacterPart, root: any.isCharacterRoot, spawn: any.isSpawnPoint } } : { id, missing: true };
      });
    }, sel.selectedIds);
    console.log('  [debug] clicked-selected objects:', JSON.stringify(debug));
  }
  multiShift ? pass('shift-click adds a second part to the selection (was toggled straight back out by the double-fire)')
    : fail('shift-click multi-select', `selected ${JSON.stringify(sel.selectedIds)} vs ${JSON.stringify(twoBlocks)}`);

  // plain click resets to single (s2 provably hits B from this camera angle)
  await page.mouse.click(s2.x, s2.y);
  await page.waitForTimeout(250);
  sel = await S();
  sel.selectedIds.length === 1 && sel.selectedIds.includes(twoBlocks[1])
    ? pass('plain click resets the selection to a single part')
    : fail('plain click single', JSON.stringify(sel.selectedIds));

  // ctrl-click toggles B back OUT (proves the ctrl modifier reaches the
  // multi-select path - same handler as shift)
  await page.keyboard.down('Control');
  await page.mouse.click(s2.x, s2.y);
  await page.keyboard.up('Control');
  await page.waitForTimeout(300);
  sel = await S();
  sel.selectedIds.length === 0
    ? pass('ctrl-click toggles the part out of the selection (multi-select path works)')
    : fail('ctrl-click multi', JSON.stringify(sel.selectedIds));

  // ═══ TEST 3: weld tool (editor joint + real play constraint) ═══
  console.log('\n═══ TEST 3: weld tool ═══');
  await page.evaluate(() => window.__wbStudio.getState().clearSelection());
  const weldSetup = await page.evaluate(() => {
    // anchored beam up high + loose block under it (NOT touching - the old
    // overlap-only weld would silently do nothing)
    window.__wbStudio.getState().addPart('Block');
    const beam = window.__wbStudio.getState().selectedIds[0];
    window.__wbStudio.getState().updateObject(beam, { position: { x: 8, y: 6, z: 0 }, size: { x: 4, y: 1, z: 4 }, anchored: true, name: 'Beam' });
    window.__wbStudio.getState().addPart('Block');
    const loose = window.__wbStudio.getState().selectedIds[0];
    window.__wbStudio.getState().updateObject(loose, { position: { x: 8, y: 4.4, z: 0 }, size: { x: 1.5, y: 1.5, z: 1.5 }, anchored: false, name: 'LooseBlock' });
    window.__wbStudio.getState().clearSelection();
    return { beam, loose };
  });
  await page.waitForTimeout(400);
  // select both via store (order = click order) and press the Weld button
  await page.evaluate(({ beam, loose }) => {
    const st = window.__wbStudio.getState();
    st.selectObject(beam);
    st.selectObject(loose, true);
    st.setActiveTab('Model');
  }, weldSetup);
  await page.waitForTimeout(400);
  await page.click('button:has-text("Weld")').catch((e) => console.log('  weld click err', e.message));
  await page.waitForTimeout(500);
  const jointsAfter = await page.evaluate(() => window.__wbStudio.getState().joints);
  const weldJoint = jointsAfter.find((j) => j.type === 'Weld');
  weldJoint ? pass(`Weld tool creates a Weld joint (${jointsAfter.length} joints in project)`)
    : fail('weld joint created', JSON.stringify(jointsAfter.map((j) => j.type)));

  // play: the loose block must HANG under the beam (real LockConstraint)
  const playReady = await startPlay();
  playReady ? pass('Test Play started (physics ready)') : fail('play start', 'timeout');
  let hangY = null;
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(700);
    hangY = await page.evaluate((lid) => {
      const w = window.__weildPhysicsWorld;
      return w && w.bodies ? (w.bodies.get(lid) ? w.bodies.get(lid).position.y : null) : null;
    }, weldSetup.loose);
    if (hangY !== null && Math.abs(hangY - 4.4) < 0.35) break;
  }
  const constraintCount = await page.evaluate(() => {
    const w = window.__weildPhysicsWorld;
    return w && w.jointConstraints ? w.jointConstraints.size : -1;
  });
  constraintCount >= 1 ? pass(`joint realized as a cannon constraint in play (${constraintCount} active)`) : fail('constraint count', `${constraintCount}`);
  (hangY !== null && Math.abs(hangY - 4.4) < 0.5)
    ? pass(`welded block HANGS in place (y=${hangY.toFixed(2)}, start 4.4) - objects stick together!`)
    : fail('weld holds in play', `y=${hangY}`);
  await stopPlay();

  // ═══ TEST 4: "when clicked" fires exactly once ═══
  console.log('\n═══ TEST 4: when-clicked single fire ═══');
  const clickSetup = await page.evaluate(() => {
    window.__wbStudio.getState().addPart('Block');
    const cid = window.__wbStudio.getState().selectedIds[0];
    window.__wbStudio.getState().updateObject(cid, { position: { x: -6, y: 1, z: -6 }, size: { x: 2, y: 2, z: 2 }, name: 'ClickMe' });
    window.__wbStudio.getState().clearSelection();
    // instrument the engine
    window.__wbClickCount = 0;
    const eng = window.__wbEngine;
    if (eng) {
      const orig = eng.handleClick.bind(eng);
      eng.handleClick = (id) => { window.__wbClickCount++; return orig(id); };
    }
    return { cid, patched: !!eng };
  });
  const playReady2 = await startPlay();
  const clickPt = await project({ x: -6, y: 1, z: -6 });
  await page.mouse.click(clickPt.x, clickPt.y);
  await page.waitForTimeout(500);
  const afterLeft = await page.evaluate(() => window.__wbClickCount);
  await page.mouse.click(clickPt.x, clickPt.y, { button: 'right' });
  await page.waitForTimeout(500);
  const afterRight = await page.evaluate(() => window.__wbClickCount);
  (afterLeft === 1)
    ? pass('LEFT click on a part fires "when clicked" exactly ONCE (was twice)')
    : fail('left click single fire', `count=${afterLeft}`);
  (afterRight === afterLeft + 1)
    ? pass('RIGHT click also fires exactly once (matches left click)')
    : fail('right click single fire', `count=${afterRight} after left ${afterLeft}`);
  await stopPlay();

  // ═══ TEST 5: death = explosion into bits ═══
  console.log('\n═══ TEST 5: death explosion + respawn ═══');
  const playReady3 = await startPlay();
  if (playReady3) {
    const beforeMeshes = await page.evaluate(() => {
      let n = 0;
      window.__wbScene.traverse((o) => { if (o.isMesh) n++; });
      return n;
    });
    await page.evaluate(() => window.__wbStudio.getState().setPlayState({ characterHealth: 0 }));
    await page.waitForTimeout(900);
    const during = await page.evaluate(() => {
      let debris = 0;
      window.__wbScene.traverse((o) => {
        if (o.isMesh && o.material && o.material.roughness === 0.55 && o.castShadow) debris++;
      });
      const hp = window.__wbStudio.getState().playState.characterHealth;
      return { debris, hp };
    });
    during.debris >= 12
      ? pass(`character EXPLODED into ${during.debris} flying bits (body parts + gibs)`)
      : fail('debris count', `${during.debris}`);
    // respawn: HP restored + debris cleaned
    let respawned = false;
    for (let i = 0; i < 24; i++) {
      await page.waitForTimeout(500);
      const hp = await page.evaluate(() => window.__wbStudio.getState().playState.characterHealth);
      if (hp === 100) { respawned = true; break; }
    }
    const afterDebris = await page.evaluate(() => {
      let n = 0;
      window.__wbScene.traverse((o) => { if (o.isMesh && o.material && o.material.roughness === 0.55 && o.castShadow) n++; });
      return n;
    });
    (respawned && afterDebris === 0)
      ? pass('respawn after the explosion: HP restored, debris cleaned up')
      : fail('death respawn', `respawned=${respawned} debris=${afterDebris}`);
    await stopPlay();
  } else {
    fail('death test play start', 'timeout');
  }

  // ═══ TEST 6: stop-slide ═══
  console.log('\n═══ TEST 6: snappy stop (obby safety) ═══');
  const playReady4 = await startPlay();
  if (playReady4) {
    await page.waitForTimeout(800);
    await page.keyboard.down('w');
    await page.waitForTimeout(1600);
    const atRelease = await page.evaluate(() => {
      const w = window.__weildPhysicsWorld;
      return { x: w.characterBody.position.x, z: w.characterBody.position.z };
    });
    await page.keyboard.up('w');
    await page.waitForTimeout(450);
    const afterStop = await page.evaluate(() => {
      const w = window.__weildPhysicsWorld;
      return { x: w.characterBody.position.x, z: w.characterBody.position.z };
    });
    const slide = Math.hypot(afterStop.x - atRelease.x, afterStop.z - atRelease.z);
    // Headless software GL runs ~5 fps (dt clamped to 1/30): the release
    // lands up to a frame late, so allow 1.2. At real 60 fps the math gives
    // ~0.3 studs (hard stop below 0.75 u/s).
    (slide < 1.2)
      ? pass(`releasing W stops fast - slid only ${slide.toFixed(2)} studs (was ~2.5+)`)
      : fail('stop slide', `slid ${slide.toFixed(2)}`);
    await stopPlay();
  } else {
    fail('stop-slide play start', 'timeout');
  }

  // ═══ FINAL ═══
  console.log('\n═══ RESULTS ═══');
  const passed = results.filter((r) => r[0] === 'PASS').length;
  const failed = results.filter((r) => r[0] === 'FAIL').length;
  console.log(`${passed} passed, ${failed} failed, ${pageErrors.length} page errors`);
  if (pageErrors.length) console.log('Page errors:', pageErrors);
  await page.screenshot({ path: '/home/z/my-project/download/wb-v13.8-studio.png' });
  await browser.close();
  process.exit(failed > 0 || pageErrors.length > 0 ? 1 : 0);
})().catch((e) => { console.error('E2E CRASHED:', e); process.exit(1); });
