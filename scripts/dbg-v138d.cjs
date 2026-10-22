const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.on('console', (m) => { if (m.type() === 'error') console.log('[pageerr]', m.text().slice(0, 150)); });
  await page.goto('http://localhost:3210/studio', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(9000);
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
  const project = async (w) => page.evaluate((w) => {
    const camera = window.__wbCamera;
    const applyM = (m, v) => ({
      x: m.elements[0]*v.x + m.elements[4]*v.y + m.elements[8]*v.z + m.elements[12],
      y: m.elements[1]*v.x + m.elements[5]*v.y + m.elements[9]*v.z + m.elements[13],
      z: m.elements[2]*v.x + m.elements[6]*v.y + m.elements[10]*v.z + m.elements[14],
      w: m.elements[3]*v.x + m.elements[7]*v.y + m.elements[11]*v.z + m.elements[15],
    });
    camera.updateWorldMatrix(true, false);
    const view = camera.matrixWorldInverse || camera.matrixWorld.clone().invert();
    const c1 = applyM(view, w);
    const clip = applyM(camera.projectionMatrix, c1);
    const canvases = Array.from(document.querySelectorAll('canvas'));
    let canvas = null, best = -1;
    canvases.forEach((c) => { const r = c.getBoundingClientRect(); const a = r.width * r.height; if (a > best) { best = a; canvas = c; } });
    const rect = canvas.getBoundingClientRect();
    return { x: Math.round(rect.left + (clip.x/clip.w*0.5+0.5)*rect.width), y: Math.round(rect.top + (-clip.y/clip.w*0.5+0.5)*rect.height), rect: { l: rect.left, t: rect.top, w: rect.width, h: rect.height } };
  }, w);
  const s1 = await project({ x: -4, y: 1, z: -4 });
  const s2 = await project({ x: -1, y: 1, z: -4 });
  console.log('s1', JSON.stringify(s1), 's2', JSON.stringify(s2));
  // click A
  await page.mouse.click(s1.x, s1.y);
  await page.waitForTimeout(300);
  let sel = await page.evaluate(() => [...window.__wbStudio.getState().selectedIds]);
  console.log('after click A:', JSON.stringify(sel), 'A=', twoBlocks[0], 'B=', twoBlocks[1]);
  // ctrl click B
  await page.keyboard.down('Control');
  await page.mouse.click(s2.x, s2.y);
  await page.keyboard.up('Control');
  await page.waitForTimeout(400);
  sel = await page.evaluate(() => [...window.__wbStudio.getState().selectedIds]);
  console.log('after ctrl+click B:', JSON.stringify(sel));
  // raycast at s2 for truth
  const hits = await page.evaluate(({ x, y }) => {
    const THREE = window.__wbTHREE;
    const camera = window.__wbCamera;
    const canvas = Array.from(document.querySelectorAll('canvas')).sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0];
    const rect = canvas.getBoundingClientRect();
    const ndc = { x: ((x - rect.left) / rect.width) * 2 - 1, y: -(((y - rect.top) / rect.height) * 2 - 1) };
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);
    return ray.intersectObjects(window.__wbScene.children, true).slice(0, 3).map((h) => ({ d: +h.distance.toFixed(2), p: { x: +h.point.x.toFixed(2), y: +h.point.y.toFixed(2), z: +h.point.z.toFixed(2) }, t: h.object.type, vis: h.object.visible }));
  }, s2);
  console.log('raycast at s2 page point:', JSON.stringify(hits));
  await browser.close();
})();
