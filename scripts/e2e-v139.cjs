// ═══════════════════════════════════════════════════════════════════
// WeildBuild v13.9 E2E - the new features from the user's request,
// running against the REAL local stack (Main Server :8000 + Postgres).
//
//  1. Inventory ▸ Games tab shows EDIT + DELETE buttons on every card
//  2. Edit opens the studio WITH the published game loaded; Publish
//     UPDATES it (same game id, new name + new objects) — no duplicate
//  3. Delete permanently removes the game (inline confirm + 404 after)
//  4. Admin tab (admins only): search players, WARN (badge count),
//     BAN (badge + login blocked with reason + sessions killed), UNBAN
//  5. Jump is higher than v13.8 (apex > 1.10 studs above start; the old
//     8.6 impulse peaked at ~1.06, the new 9.4 peaks at ~1.26)
// ═══════════════════════════════════════════════════════════════════
const { chromium } = require('playwright');

const BASE = 'http://localhost:3210';
const API = 'http://localhost:8000/api';
const ORIGIN = 'http://localhost:3210';

const PLAYER = 'E2EP' + String(Date.now() % 100000);
const PLAYER_PASS = 'secret123';
const ADMIN = { user: 'WeildBuild', pass: 'WeildBuild2026!' };

const results = [];
function pass(name) { results.push(['PASS', name]); console.log('  ✅ ' + name); }
function fail(name, why) { results.push(['FAIL', name + ' — ' + why]); console.log('  ❌ ' + name + ' — ' + why); }

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', Origin: ORIGIN, ...(opts.headers || {}) };
  const res = await fetch(API + path, { ...opts, headers });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });

  // ══════════════════ PART 1-4: platform flows (logged in) ══════════════════
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 300)));

  // Register the E2E player directly through the API (fast + avoids
  // duplicate UI work; the register rate limit is 5/hour/IP).
  const reg = await api('/auth', { method: 'POST', body: JSON.stringify({ action: 'register', username: PLAYER, password: PLAYER_PASS }) });
  if (!reg.data.success && !(reg.data.error || '').includes('exists')) {
    fail('register E2E player', JSON.stringify(reg.data).slice(0, 120));
  }

  console.log('\n═══ SETUP: UI login as ' + PLAYER + ' ═══');
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  await page.click('nav button:has-text("Login")');
  await page.fill('input[placeholder="Username"]', PLAYER);
  await page.fill('input[placeholder="Password"]', PLAYER_PASS);
  // NOTE: pressing Enter on the password field submits the form directly.
  // (Clicking text "Login" is ambiguous - the dialog's TAB is also "Login".)
  await page.press('input[placeholder="Password"]', 'Enter');
  await page.waitForTimeout(4000);
  const loggedIn = await page.evaluate(() => !!document.querySelector('aside'));
  loggedIn ? pass('logged in via the real UI') : fail('UI login', 'no app sidebar after login');

  // ─── Publish a game through the real studio ───
  console.log('\n═══ 1. Publish "baseplate e2e" from the studio ═══');
  await page.click('aside nav button:has-text("Create")');
  // Hydration-safe mount wait: poll until the store is populated AND
  // settles (first dev compile can leave clicks landing pre-hydration).
  let mounted = false;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(1000);
    const ok = await page.evaluate(() => {
      const st = window.__wbStudio && window.__wbStudio.getState();
      return !!st && st.objects.size > 0;
    });
    if (ok) { mounted = true; break; }
  }
  await page.waitForTimeout(2000);
  mounted ? pass('studio mounted + scene ready') : fail('studio mount', 'store never populated');

  // Click File and VERIFY the tab actually switched (hydration race guard)
  const openFileTab = async () => {
    for (let i = 0; i < 10; i++) {
      await page.click('button:text-is("File")').catch(() => {});
      await page.waitForTimeout(400);
      const tab = await page.evaluate(() => window.__wbStudio.getState().activeTab);
      if (tab === 'File') return true;
    }
    return false;
  };
  const fileOk = await openFileTab();
  fileOk ? pass('File tab active') : fail('File tab', 'activeTab never switched');
  await page.click('button[title="Publish"]');
  await page.waitForTimeout(400);
  await page.fill('.w-80 input >> nth=0', 'baseplate e2e');
  await page.fill('.w-80 textarea', 'my first baseplate');
  await page.click('.w-80 button:text-is("Publish")');
  let published = null;
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(1000);
    const msgs = await page.evaluate(() => window.__wbStudio.getState().consoleMessages.map((m) => m.message));
    const hit = msgs.find((m) => m.startsWith('Published:'));
    if (hit) { published = hit; break; }
  }
  published ? pass('published: ' + published) : fail('publish', 'no success console message');
  const gameId = published ? published.match(/\(([^)]+)\)/)?.[1] : null;

  // Server-side truth: exactly one game by this creator, with studioState
  const gamesAfterPublish = (await api('/games')).data.filter((g) => g.creator === PLAYER);
  gamesAfterPublish.length === 1 && gamesAfterPublish[0].studioState
    ? pass('server has the game (' + gameId + ') with full studioState')
    : fail('server game', JSON.stringify(gamesAfterPublish.map((g) => g.id)));
  const objCountV1 = gamesAfterPublish[0]?.studioState?.objects?.length || 0;

  // ─── Inventory: Edit + Delete buttons ───
  console.log('\n═══ 2. Inventory ▸ Games: Edit + Delete buttons ═══');
  await page.keyboard.press('Escape'); // exit studio → lobby
  await page.waitForTimeout(2000);
  await page.click('aside nav button:has-text("Inventory")');
  await page.waitForTimeout(1000);
  await page.click('button:has-text("Games")');
  await page.waitForTimeout(800);
  const cardVisible = await page.locator('text=baseplate e2e').first().isVisible().catch(() => false);
  const editBtn = await page.locator('button:text-is("Edit")').first().isVisible().catch(() => false);
  const delBtn = await page.locator('button:text-is("Delete")').first().isVisible().catch(() => false);
  cardVisible ? pass('game card shown in Inventory ▸ Games') : fail('game card', 'not visible');
  editBtn ? pass('Edit button under the game') : fail('Edit button', 'not visible');
  delBtn ? pass('Delete button under the game') : fail('Delete button', 'not visible');

  // ─── Edit session: loads the game, publish UPDATES it ───
  console.log('\n═══ 3. Edit → studio loads the game → publish UPDATES ═══');
  await page.click('button:text-is("Edit")');
  await page.waitForTimeout(6000);
  let editSession = null;
  for (let i = 0; i < 15; i++) {
    editSession = await page.evaluate(() => window.__wbStudio.getState().editingPublishedGame);
    if (editSession) break;
    await page.waitForTimeout(1000);
  }
  editSession && editSession.id === gameId
    ? pass('edit session active for the same game id (' + editSession.name + ')')
    : fail('edit session', JSON.stringify(editSession));

  const editMsg = await page.evaluate(() =>
    window.__wbStudio.getState().consoleMessages.some((m) => (m.message || '').includes('Editing "baseplate e2e"')));
  editMsg ? pass('console confirms the loaded game') : fail('edit console message', 'not found');

  // Add one part via the real store API, then Publish (Update)
  await page.evaluate(() => window.__wbStudio.getState().addPart('Block'));
  await page.waitForTimeout(500);
  for (let i = 0; i < 10; i++) {
    await page.click('button:text-is("File")').catch(() => {});
    await page.waitForTimeout(400);
    const tab = await page.evaluate(() => window.__wbStudio.getState().activeTab);
    if (tab === 'File') break;
  }
  await page.click('button[title="Publish"]');
  await page.waitForTimeout(400);
  const dlgTitle = await page.locator('text=Update Published Game').isVisible().catch(() => false);
  dlgTitle ? pass('Publish dialog shows "Update Published Game"') : fail('update dialog', 'title not shown');
  const prefilled = await page.inputValue('.w-80 input >> nth=0');
  prefilled === 'baseplate e2e' ? pass('name prefilled from the published game') : fail('prefill', 'got "' + prefilled + '"');
  await page.fill('.w-80 input >> nth=0', 'baseplate e2e v2'); // rename while updating
  await page.click('.w-80 button:text-is("Update Game")');
  let updated = null;
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(1000);
    const msgs = await page.evaluate(() => window.__wbStudio.getState().consoleMessages.map((m) => m.message));
    const hit = msgs.find((m) => m.startsWith('Updated published game:'));
    if (hit) { updated = hit; break; }
  }
  updated ? pass('publish updated: ' + updated) : fail('update publish', 'no success message');

  const gamesAfterUpdate = (await api('/games')).data.filter((g) => g.creator === PLAYER);
  gamesAfterUpdate.length === 1
    ? pass('still exactly 1 game (no duplicate created)')
    : fail('no duplicates', gamesAfterUpdate.length + ' games!');
  const g2 = gamesAfterUpdate[0];
  const objCountV2 = g2?.studioState?.objects?.length || 0;
  g2 && g2.name === 'baseplate e2e v2'
    ? pass('server name updated to "baseplate e2e v2"')
    : fail('rename on update', 'server name = ' + JSON.stringify(g2 && g2.name));
  objCountV2 === objCountV1 + 1
    ? pass('studioState updated (objects ' + objCountV1 + ' → ' + objCountV2 + ')')
    : fail('objects on update', objCountV1 + ' → ' + objCountV2);

  // ─── Delete flow ───
  console.log('\n═══ 4. Delete (inline confirm + gone from server) ═══');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(2000);
  await page.click('aside nav button:has-text("Inventory")');
  await page.waitForTimeout(1000);
  await page.click('button:has-text("Games")');
  await page.waitForTimeout(800);
  await page.click('button:text-is("Delete")');
  await page.waitForTimeout(400);
  const confirmVisible = await page.locator('text=Delete forever? This cannot be undone.').isVisible().catch(() => false);
  confirmVisible ? pass('inline confirmation shown') : fail('delete confirm', 'not shown');
  await page.click('button:text-is("Yes, delete")');
  await page.waitForTimeout(2500);
  const gamesAfterDelete = (await api('/games')).data.filter((g) => g.creator === PLAYER);
  gamesAfterDelete.length === 0
    ? pass('game permanently deleted from the server')
    : fail('delete', gamesAfterDelete.length + ' games still on the server');
  const gone404 = (await api('/games?id=' + gameId)).status === 404;
  gone404 ? pass('GET by id now 404s') : fail('404 after delete', 'still fetchable');

  // ─── Admin moderation (fresh browser context — the session COOKIE
  // keeps the player logged in even after clearing localStorage) ───
  console.log('\n═══ 5. Admin tab: warn / ban / unban ═══');
  await page.close();
  const adminCtx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const adminPage = await adminCtx.newPage();
  adminPage.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 300)));
  await adminPage.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await adminPage.waitForTimeout(6000);
  await adminPage.click('nav button:has-text("Login")');
  await adminPage.fill('input[placeholder="Username"]', ADMIN.user);
  await adminPage.fill('input[placeholder="Password"]', ADMIN.pass);
  await adminPage.press('input[placeholder="Password"]', 'Enter');
  await adminPage.waitForTimeout(4000);
  const adminItem = await adminPage.locator('aside nav button:has-text("Admin")').isVisible().catch(() => false);
  adminItem ? pass('Admin sidebar item visible for the admin') : fail('admin item', 'not visible');
  await adminPage.click('aside nav button:has-text("Admin")');
  await adminPage.waitForTimeout(2500);
  await adminPage.fill('input[placeholder*="Search players"]', PLAYER);
  await adminPage.click('button:text-is("Search")');
  await adminPage.waitForTimeout(1500);
  const rowVisible = await adminPage.locator('button:has-text("' + PLAYER + '")').first().isVisible().catch(() => false);
  rowVisible ? pass('admin search finds the player') : fail('admin search', PLAYER + ' not listed');

  // Expand the row + WARN
  await adminPage.click('button:has-text("' + PLAYER + '")');
  await adminPage.waitForTimeout(500);
  await adminPage.fill('input[placeholder="Why are you warning this player?"]', 'E2E warning: be nice.');
  await adminPage.click('button:text-is("Warn")');
  await adminPage.waitForTimeout(2500);
  let warnBadge = await adminPage.evaluate((p) => {
    const rows = Array.from(document.querySelectorAll('button'));
    const row = rows.find((b) => b.textContent.includes(p));
    return !!(row && row.textContent.includes('1 warning'));
  }, PLAYER);
  if (!warnBadge) {
    await adminPage.waitForTimeout(1500);
    warnBadge = await adminPage.evaluate((p) => {
      const rows = Array.from(document.querySelectorAll('button'));
      const row = rows.find((b) => b.textContent.includes(p));
      return !!(row && row.textContent.includes('1 warning'));
    }, PLAYER);
  }
  warnBadge ? pass('warning badge shows "1 warning"') : fail('warn badge', 'no count badge');
  const playerNotifs = (await api('/admin/users?search=' + PLAYER, { headers: { 'X-Session-Token': await adminToken() } })).data;
  (playerNotifs.users || [])[0]?.warnings === 1
    ? pass('server counts exactly 1 warning for the player')
    : fail('warning count server', JSON.stringify((playerNotifs.users || [])[0]));

  // BAN (search again so the row is fresh, then expand)
  await adminPage.fill('input[placeholder*="Search players"]', PLAYER);
  await adminPage.click('button:text-is("Search")');
  await adminPage.waitForTimeout(1500);
  await adminPage.click('button:has-text("' + PLAYER + '")');
  await adminPage.waitForTimeout(500);
  await adminPage.fill('input[placeholder*="Reason (shown to the player"]', 'E2E ban: testing.');
  await adminPage.click('button:text-is("Ban")');
  await adminPage.waitForTimeout(2500);
  const bannedBadge = await adminPage.evaluate((p) => {
    const rows = Array.from(document.querySelectorAll('button'));
    const row = rows.find((b) => b.textContent.includes(p));
    return !!(row && row.textContent.includes('Banned'));
  }, PLAYER);
  bannedBadge ? pass('Banned badge shows on the row') : fail('ban badge', 'not shown');
  const bannedLogin = await api('/auth', { method: 'POST', body: JSON.stringify({ action: 'login', username: PLAYER, password: PLAYER_PASS }) });
  bannedLogin.data.error && bannedLogin.data.error.includes('E2E ban: testing.')
    ? pass('banned login shows the exact reason')
    : fail('banned login', JSON.stringify(bannedLogin.data).slice(0, 120));

  // UNBAN
  await adminPage.fill('input[placeholder*="Search players"]', PLAYER);
  await adminPage.click('button:text-is("Search")');
  await adminPage.waitForTimeout(1500);
  await adminPage.click('button:has-text("' + PLAYER + '")');
  await adminPage.waitForTimeout(500);
  await adminPage.click('button:text-is("Unban")');
  await adminPage.waitForTimeout(2500);
  const unbannedLogin = await api('/auth', { method: 'POST', body: JSON.stringify({ action: 'login', username: PLAYER, password: PLAYER_PASS }) });
  unbannedLogin.data.success
    ? pass('unbanned player can log in again')
    : fail('unban login', JSON.stringify(unbannedLogin.data).slice(0, 120));
  await adminCtx.close();

  // Non-admin must NOT see the Admin item (another fresh context)
  console.log('\n═══ 6. Non-admin does NOT get the Admin tab ═══');
  const playerCtx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const playerPage = await playerCtx.newPage();
  playerPage.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 300)));
  await playerPage.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await playerPage.waitForTimeout(6000);
  await playerPage.click('nav button:has-text("Login")');
  await playerPage.fill('input[placeholder="Username"]', PLAYER);
  await playerPage.fill('input[placeholder="Password"]', PLAYER_PASS);
  await playerPage.press('input[placeholder="Password"]', 'Enter');
  await playerPage.waitForTimeout(4000);
  const adminHidden = !(await playerPage.locator('aside nav button:has-text("Admin")').isVisible().catch(() => false));
  adminHidden ? pass('regular player has no Admin tab') : fail('admin visibility', 'Admin visible to non-admin!');
  await playerCtx.close();

  // ══════════════════ PART 5: jump height (studio test play) ══════════════════
  console.log('\n═══ 7. Jump height (apex > 1.10 studs; v13.8 peaked ~1.06) ═══');
  const page2 = await (await browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
  page2.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 300)));
  await page2.goto(BASE + '/studio', { waitUntil: 'domcontentloaded' });
  await page2.waitForTimeout(9000);
  await page2.click('button:has-text("Test")');
  await page2.waitForTimeout(400);
  await page2.click('button[title="Test Play"]');
  let playing = false;
  for (let i = 0; i < 40; i++) {
    await page2.waitForTimeout(1000);
    const st = await page2.evaluate(() => {
      const s = window.__wbStudio.getState();
      return { isPlaying: s.playState.isPlaying, lp: s.loadProgress };
    });
    if (st.isPlaying && !st.lp.active && !st.lp.physicsPending) { playing = true; break; }
  }
  if (!playing) fail('test play', 'never became ready');
  // Let the character settle on the ground
  await page2.waitForTimeout(2500);
  const startY = (await page2.evaluate(() => window.__wbStudio.getState().playState.characterPosition)).y;
  // Repeated jumps + fast sampling of the 4Hz-synced store position
  let maxY = startY;
  const jumpLoop = (async () => {
    for (let j = 0; j < 8; j++) {
      await page2.keyboard.press('Space');
      await page2.waitForTimeout(600);
    }
  })();
  for (let s = 0; s < 110; s++) {
    const y = (await page2.evaluate(() => window.__wbStudio.getState().playState.characterPosition)).y;
    if (y > maxY) maxY = y;
    await page2.waitForTimeout(40);
  }
  await jumpLoop;
  const rise = maxY - startY;
  rise > 1.10 && rise < 2.2
    ? pass('jump apex ' + rise.toFixed(2) + ' studs above start (> 1.10 = higher than v13.8)')
    : fail('jump height', 'rise = ' + rise.toFixed(2) + ' (start ' + startY.toFixed(2) + ', max ' + maxY.toFixed(2) + ')');
  await page2.keyboard.press('Escape').catch(() => {});
  await page2.close();

  // ─── Summary ───
  const fails = results.filter(([s]) => s === 'FAIL').length;
  console.log('\n══════════ v13.9 E2E SUMMARY: ' + (results.length - fails) + '/' + results.length + ' passed ══════════');
  if (pageErrors.length) console.log('⚠ page errors (' + pageErrors.length + '): ' + [...new Set(pageErrors)].slice(0, 5).join(' | '));
  else console.log('✅ zero page errors');
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('E2E crashed:', e); process.exit(1); });

// Login as admin via the API to get a session token (for server-side asserts)
async function adminToken() {
  const r = await api('/auth', { method: 'POST', body: JSON.stringify({ action: 'login', username: ADMIN.user, password: ADMIN.pass }) });
  return r.data.sessionToken || '';
}
