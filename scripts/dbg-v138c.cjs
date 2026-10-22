const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.goto('http://localhost:3210/studio', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(9000);
  // create two blocks like the e2e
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
  await page.evaluate((id) => window.__wbStudio.getState().requestCameraFocus(id), twoBlocks[0]);
  await page.waitForTimeout(1200);
  // project B and raycast at that pixel
  const out = await page.evaluate(({ bx, bz, bid }) => {
    const THREE = window.__wbTHREE;
    const camera = window.__wbCamera;
    const scene = window.__wbScene;
    const w = new THREE.Vector3(bx, 1, bz);
    camera.updateWorldMatrix(true, false);
    const view = camera.matrixWorldInverse || camera.matrixWorld.clone().invert();
    const applyM = (m, v) => ({
      x: m.elements[0]*v.x + m.elements[4]*v.y + m.elements[8]*v.z + m.elements[12],
      y: m.elements[1]*v.x + m.elements[5]*v.y + m.elements[9]*v.z + m.elements[13],
      z: m.elements[2]*v.x + m.elements[6]*v.y + m.elements[10]*v.z + m.elements[14],
      w: m.elements[3]*v.x + m.elements[7]*v.y + m.elements[11]*v.z + m.elements[15],
    });
    const c1 = applyM(view, w);
    const clip = applyM(camera.projectionMatrix, c1);
    const ndc = { x: clip.x / clip.w, y: clip.y / clip.w };
    const px = { x: Math.round((ndc.x * 0.5 + 0.5) * 1600), y: Math.round((-ndc.y * 0.5 + 0.5) * 900) };
    // raycast through that pixel
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);
    const hits = ray.intersectObjects(scene.children, true).slice(0, 5).map((h) => ({
      dist: +h.distance.toFixed(2),
      obj: h.object.type,
      worldPos: { x: +h.point.x.toFixed(2), y: +h.point.y.toFixed(2), z: +h.point.z.toFixed(2) },
      visible: h.object.visible,
      parentVisible: h.object.parent ? h.object.parent.visible : null,
    }));
    // where is B's mesh? find registered mesh
    const st = window.__wbStudio.getState();
    const bObj = st.objects.get(bid);
    return { px, hits, bStorePos: bObj ? bObj.position : null, camPos: { x: +camera.position.x.toFixed(1), y: +camera.position.y.toFixed(1), z: +camera.position.z.toFixed(1) } };
  }, { bx: -1, bz: -4, bid: twoBlocks[1] });
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})();
