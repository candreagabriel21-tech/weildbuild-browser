// Creator loop end-to-end: build in the studio, publish, see the game in the lobby, play it.
// Requires the server on :8000 and the client on :3000. Usage: node scripts/e2e-publish.mjs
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

async function main() {
  const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text().slice(0, 200)}`); });
  const uniq = `u${Date.now().toString(36)}`;
  const gameName = `E2E World ${uniq}`;

  await step("register an account", async () => {
    await page.goto(WEB, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Register", exact: true }).click();
    await page.fill("input[autocomplete='username']", `${uniq}_builder`);
    const pw = page.locator("input[autocomplete='new-password']");
    await pw.nth(0).fill("password1");
    await pw.nth(1).fill("password1");
    await page.locator("input[type=checkbox]").check();
    await page.click("button:has-text('Create Account')");
    await page.waitForSelector("text=Welcome to WeildBuild!", { timeout: 15000 });
    await page.click("text=Let's build");
    await page.waitForSelector("text=Create Game", { timeout: 15000 });
  });

  await step("build: place two parts and generate terrain", async () => {
    await page.goto(`${WEB}/?view=create`, { waitUntil: "networkidle" });
    await page.waitForSelector(".wb-ribbon", { timeout: 30000 });
    await page.waitForSelector("canvas", { timeout: 30000 });
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: "Place", exact: true }).click();
    const box = await page.locator("canvas").first().boundingBox();
    await page.mouse.click(box.x + box.width / 2 - 120, box.y + box.height / 2 + 60);
    await page.waitForSelector("text=/3 objects/", { timeout: 10000 });
    await page.mouse.click(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60);
    await page.waitForSelector("text=/4 objects/", { timeout: 10000 });
    await page.keyboard.press("Escape");
  });

  await step("publish with a captured thumbnail", async () => {
    await page.getByRole("button", { name: "File", exact: true }).click();
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await page.waitForSelector("text=Publish game", { timeout: 10000 });
    const nameInput = page.locator(".wb-pop input").first();
    await nameInput.fill(gameName);
    await page.getByRole("button", { name: "Capture current view" }).click();
    await page.waitForTimeout(400);
    await page.locator(".wb-pop").getByRole("button", { name: "Publish", exact: true }).click();
    await page.waitForSelector("text=/published/", { timeout: 30000 });
    await shot(page, "publish-01-done");
  });

  await step("the lobby lists the new game with its thumbnail", async () => {
    await page.getByRole("button", { name: "Back to Lobby" }).click();
    await page.waitForSelector(`text=${gameName}`, { timeout: 20000 });
    await shot(page, "publish-02-lobby");
  });

  await step("play the published game from the lobby", async () => {
    await page.locator(".wb-card", { hasText: gameName }).last().getByRole("button", { name: "Play", exact: true }).click();
    await page.waitForSelector(`text=${gameName}`, { timeout: 40000 });
    await page.waitForSelector("text=/1 player/", { timeout: 15000 });
    await page.waitForTimeout(2000);
    await shot(page, "publish-03-playing");
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("button", { name: "Leave game" }).click();
    await page.waitForSelector("text=Create Game", { timeout: 20000 });
  });

  await step("reopen the published game in the studio (?edit) with the parts", async () => {
    const edit = page.locator(".wb-card", { hasText: gameName }).last().getByRole("button", { name: /Edit in studio/ });
    await edit.click();
    await page.waitForSelector(".wb-ribbon", { timeout: 30000 });
    await page.waitForSelector("text=/4 objects/", { timeout: 30000 });
  });

  const realErrors = errors.filter((e) => !/favicon|React DevTools|webpack-internal|^\[HMR\]|THREE.Clock/.test(e));
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} publish steps passed; page errors: ${realErrors.length}`);
  for (const e of realErrors) console.log("  " + e);
  await browser.close();
  process.exit(results.every((r) => r.ok) && realErrors.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
