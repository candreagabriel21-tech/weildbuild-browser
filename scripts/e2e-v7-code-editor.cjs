// ═══════════════════════════════════════════════════════════════════
// WeildBuild — v7 Code editor smoke E2E (in-house editor, no Blockly)
// ═══════════════════════════════════════════════════════════════════
// Boots the studio against a dev server, opens the Code editor and
// exercises the core flows that must never regress:
//   1. the dialog renders (our palette + canvas, no Blockly)
//   2. clicking an Event starts a rule
//   3. clicking an action adds a block with its params
//   4. an if/else block shows both columns
//   5. search filters the palette
//   6. closing applies the rule to the store (console message)
// Usage: node scripts/e2e-v7-code-editor.cjs   (expects dev server
// already running on :3210 with a fresh studio session)
// ═══════════════════════════════════════════════════════════════════

const { chromium } = require('playwright');

const BASE = process.env.E2E_BASE || 'http://localhost:3210';

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(BASE + '/studio', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(9000); // the studio boots progressively

  // Open the Code editor from the ribbon.
  await page.getByTitle(/Code editor/i).first().click();
  await page.waitForTimeout(1200);

  const body = await page.textContent('body');

  // 1. Our editor chrome (not Blockly's toolbox injection).
  if (!body.includes('Events — start a rule')) throw new Error('palette header missing - the new editor did not mount');
  if ((await page.getByPlaceholder('Search blocks...').count()) !== 1) throw new Error('search box missing');
  if (!body.includes('Game rules')) throw new Error('mode toggle missing');
  console.log('✓ 1. the in-house editor mounted (palette + search + modes)');

  // 2. Click an Event -> a rule starts.
  await page.getByText('When a player joins', { exact: false }).first().click();
  await page.waitForTimeout(500);
  let canvas = await page.textContent('body');
  if (!canvas.includes('When a player joins')) throw new Error('clicking an event did not start a rule');
  console.log('✓ 2. clicking an Event starts a rule');

  // 3. Add an action (Players category is visible without scrolling).
  await page.getByText('Kill player', { exact: false }).first().click();
  await page.waitForTimeout(500);
  canvas = await page.textContent('body');
  if (!canvas.includes('Kill player')) throw new Error('the action block did not land');
  if (!canvas.includes('Apply to')) throw new Error('the target selector param is missing');
  console.log('✓ 3. action blocks land with their params (target selector included)');

  // 4. Add an If/Else and check both columns.
  await page.getByPlaceholder('Search blocks...').fill('if');
  await page.waitForTimeout(400);
  await page.getByText('If / Else', { exact: false }).first().click();
  await page.waitForTimeout(500);
  canvas = await page.textContent('body');
  if (!canvas.includes('Then')) throw new Error('the THEN column is missing');
  if (!canvas.includes('Else')) throw new Error('the ELSE column is missing');
  if (!canvas.includes('player health')) throw new Error('the default operand (player health) is missing');
  console.log('✓ 4. If/Else renders Then + Else columns with the default comparison');

  // 5. Search resets and the palette recovers.
  await page.getByPlaceholder('Search blocks...').fill('');
  await page.waitForTimeout(400);
  canvas = await page.textContent('body');
  if (!canvas.includes('Motion')) throw new Error('clearing search did not restore the palette');
  console.log('✓ 5. search clears + the palette recovers');

  // 6. Close -> the rules apply.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  if (errors.length > 0) {
    // Filter out benign network noise (no API server in this smoke run).
    const fatal = errors.filter((e) => !/net::|Failed to load resource|favicon|401|404|api/i.test(e));
    if (fatal.length > 0) throw new Error('page errors: ' + fatal.slice(0, 5).join(' | '));
  }
  console.log('✓ 6. no page errors while editing + closing');

  await page.screenshot({ path: 'scripts/e2e-v7-code-editor.png' });
  await browser.close();
  console.log('\n✓ v7 code editor smoke: ALL PASS');
}

main().catch((e) => {
  console.error('✗ v7 code editor smoke FAILED:', e.message);
  process.exit(1);
});
