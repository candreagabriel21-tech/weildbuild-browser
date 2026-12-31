// Game runtime end-to-end checks with screenshots. Requires the server on :8000 and the client on :3000.
// Usage: node scripts/e2e-game.mjs   (writes screenshots to test-results/)
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const WEB = process.env.WEB_URL || "http://localhost:3000";
const OUT = path.resolve("test-results");
fs.mkdirSync(OUT, { recursive: true });

const results = [];
async function step(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ok   ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`  FAIL ${name}: ${e?.message || e}`);
  }
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
/** Click Play on a game card in the lobby. */
const playGame = (page, name) => page.locator(".wb-card", { hasText: name }).last().getByRole("button", { name: "Play", exact: true }).click();

async function main() {
  const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text().slice(0, 200)}`); });

  await step("sign in as a guest", async () => {
    await page.goto(WEB, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Continue as Guest" }).click();
    await page.waitForSelector("text=Create Game", { timeout: 20000 });
  });

  await step("open a pre-added solo game from the lobby", async () => {
    await playGame(page, "Tower Sword Fight");
    await page.waitForSelector("text=/player/", { timeout: 40000 });
    await page.waitForTimeout(2500);
    await page.waitForSelector("canvas", { timeout: 10000 });
    await shot(page, "game-01-tower");
  });

  await step("the character walks and jumps", async () => {
    const before = await page.evaluate(() => (window.__wbDebug?.position ?? null));
    await page.keyboard.down("KeyW");
    await page.waitForTimeout(900);
    await page.keyboard.up("KeyW");
    await page.keyboard.press("Space");
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => (window.__wbDebug?.position ?? null));
    if (!before || !after) throw new Error("no debug position exposed");
    const moved = Math.hypot(after.x - before.x, after.z - before.z);
    if (moved < 1) throw new Error(`character did not move (${moved.toFixed(2)})`);
  });

  await step("chat sends and shows", async () => {
    await page.keyboard.press("Enter");
    await page.waitForSelector("input[placeholder='Say something…']", { timeout: 5000 });
    await page.fill("input[placeholder='Say something…']", "hello world");
    await page.keyboard.press("Enter");
    await page.waitForSelector("text=hello world", { timeout: 10000 });
  });

  await step("leaving returns to the lobby and the game can be reopened", async () => {
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("button", { name: "Leave game" }).click();
    await page.waitForSelector("text=Create Game", { timeout: 20000 });
    await playGame(page, "Tower Sword Fight");
    await page.waitForSelector("text=/player/", { timeout: 40000 });
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("button", { name: "Leave game" }).click();
    await page.waitForSelector("text=Create Game", { timeout: 20000 });
  });

  await step("multiplayer pre-added game joins a room and reports the player count", async () => {
    await playGame(page, "Build to Survive");
    await page.waitForSelector("text=/1 player/", { timeout: 40000 });
    await page.waitForTimeout(2500);
    await shot(page, "game-02-build");
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("button", { name: "Leave game" }).click();
    await page.waitForSelector("text=Create Game", { timeout: 20000 });
  });

  await step("two players see each other in the same room", async () => {
    // A separate browser context: another account on the same machine (separate storage).
    const page2 = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    page2.on("pageerror", (e) => errors.push(`page2 pageerror: ${e.message}`));
    // A second, real account (guest sign-ins are rate-limited per network).
    await page2.goto(WEB, { waitUntil: "networkidle" });
    await page2.getByRole("button", { name: "Register", exact: true }).click();
    await page2.fill("input[autocomplete='username']", `u${Date.now().toString(36)}_bob`);
    const pw2 = page2.locator("input[autocomplete='new-password']");
    await pw2.nth(0).fill("password1");
    await pw2.nth(1).fill("password1");
    await page2.locator("input[type=checkbox]").check();
    await page2.click("button:has-text('Create Account')");
    await page2.waitForSelector("text=Create Game", { timeout: 20000 });
    const letsBuild = page2.locator("text=Let's build");
    if (await letsBuild.count()) await letsBuild.first().click();
    await page2.waitForTimeout(500);
    await playGame(page, "Build to Survive");
    await playGame(page2, "Build to Survive");
    await page.waitForSelector("text=/players ·/", { timeout: 40000 });
    await page2.waitForSelector("text=/players ·/", { timeout: 40000 });
    await page.waitForTimeout(1500);
    await shot(page, "game-03-multiplayer");
    await page2.getByRole("button", { name: "Menu" }).click();
    await page2.getByRole("button", { name: "Leave game" }).click();
    await page2.waitForSelector("text=Create Game", { timeout: 20000 });
    await page.waitForFunction(() => /1 player/.test(document.body.innerText), null, { timeout: 15000 });
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("button", { name: "Leave game" }).click();
    await page.waitForSelector("text=Create Game", { timeout: 20000 });
    await page2.close();
  });

  await step("test play from the studio works", async () => {
    await page.goto(`${WEB}/?view=create`, { waitUntil: "networkidle" });
    await page.waitForSelector(".wb-ribbon", { timeout: 30000 });
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: "▶ Play" }).click();
    await page.waitForSelector("text=Test play", { timeout: 30000 });
    await page.waitForTimeout(2500);
    await shot(page, "game-04-testplay");
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("button", { name: "Leave game" }).click();
    // A test play returns to the studio, not the lobby.
    await page.waitForSelector(".wb-ribbon", { timeout: 20000 });
    await page.waitForFunction(() => !/Test play/.test(document.body.innerText), null, { timeout: 10000 });
  });

  const realErrors = errors.filter((e) => !/favicon|React DevTools|webpack-internal|^\[HMR\]|THREE.Clock/.test(e));
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} game steps passed; page errors: ${realErrors.length}`);
  for (const e of realErrors) console.log("  " + e);
  await browser.close();
  process.exit(results.every((r) => r.ok) && realErrors.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
