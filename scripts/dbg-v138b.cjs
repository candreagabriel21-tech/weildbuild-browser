const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.goto('http://localhost:3210/studio', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(8000);
  const before = await page.evaluate(() => {
    const ids = [];
    window.__wbStudio.getState().objects.forEach((o) => ids.push(o.id));
    return ids;
  });
  // replicate TEST 1: rotate root, select every part x 4 tools
  const rig = await page.evaluate(() => {
    const s = window.__wbStudio.getState();
    let root = null; const parts = [];
    s.objects.forEach((o) => { if (o.isCharacterRoot) root = o; if (o.isCharacterPart) parts.push(o.id); });
    window.__wbStudio.getState().updateObject(root.id, { rotation: { x: 0, y: 90, z: 0 } });
    return parts;
  });
  await page.waitForTimeout(500);
  for (const pid of rig) {
    for (const tool of ['Select', 'Move', 'Rotate', 'Scale']) {
      await page.evaluate(({ pid, tool }) => {
        const st = window.__wbStudio.getState();
        st.setActiveTool(tool);
        st.selectObject(pid);
      }, { pid, tool });
      await page.waitForTimeout(250);
    }
  }
  const after = await page.evaluate(() => {
    const list = [];
    window.__wbStudio.getState().objects.forEach((o) => list.push({ id: o.id, name: o.name, pos: o.position, size: o.size, root: !!o.isCharacterRoot, char: !!o.isCharacterPart }));
    return list;
  });
  const newOnes = after.filter((o) => !before.includes(o.id));
  console.log('NEW OBJECTS DURING TEST 1:', JSON.stringify(newOnes, null, 1));
  await browser.close();
})();
