const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.goto('http://localhost:3210/studio', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(8000);
  const info = await page.evaluate(() => {
    const st = window.__wbStudio.getState();
    const list = [];
    st.objects.forEach((o) => {
      list.push({ id: o.id, name: o.name, type: o.type, pos: o.position, flags: { base: o.isBaseplate, char: o.isCharacterPart, root: o.isCharacterRoot, spawn: o.isSpawnPoint } });
    });
    return list;
  });
  console.log(JSON.stringify(info, null, 1));
  await browser.close();
})();
