// Browser end-to-end checks with screenshots. Requires the server on :8000 and the client on :3000.
// Usage: node scripts/e2e.mjs            (writes screenshots to test-results/)
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const WEB = process.env.WEB_URL || "http://localhost:3000";
const API = process.env.API_URL || "http://localhost:8000";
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

async function api(p, opts = {}) {
  const r = await fetch(`${API}/api${p}`, { method: opts.method || "GET", headers: { ...(opts.body ? { "content-type": "application/json" } : {}), ...(opts.token ? { "x-session-token": opts.token } : {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}

const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false });

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });

  const uniq = `u${Date.now().toString(36)}`;

  await step("landing page renders the login card with the brand", async () => {
    await page.goto(WEB, { waitUntil: "networkidle" });
    await page.waitForSelector("text=Continue as Guest", { timeout: 20000 });
    await shot(page, "01-landing");
  });

  await step("register a new account from the landing page", async () => {
    await page.getByRole("button", { name: "Register", exact: true }).click();
    await page.fill("input[autocomplete='username']", `${uniq}_alice`);
    const pw = page.locator("input[autocomplete='new-password']");
    await pw.nth(0).fill("password1");
    await pw.nth(1).fill("password1");
    await page.locator("input[type=checkbox]").check();
    await page.click("button:has-text('Create Account')");
    await page.waitForSelector("text=Welcome to WeildBuild!", { timeout: 15000 });
    await shot(page, "02-welcome");
    await page.click("text=Let's build");
  });

  await step("lobby renders: welcome card, pre-added games, featured games", async () => {
    await page.waitForSelector("text=Pre-added Games", { timeout: 20000 });
    await page.waitForSelector("text=Featured Games", { timeout: 20000 });
    await shot(page, "03-lobby");
  });

  await step("guest login works", async () => {
    // second context: a guest
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const p2 = await ctx2.newPage();
    await p2.goto(WEB, { waitUntil: "networkidle" });
    await p2.click("text=Continue as Guest");
    await p2.waitForSelector("text=Pre-added Games", { timeout: 20000 });
    await shot(p2, "04-lobby-guest");
    await ctx2.close();
  });

  await step("no page errors on the platform screens", async () => {
    const real = errors.filter((e) => !/favicon|404|Failed to load resource/.test(e));
    if (real.length) throw new Error(real.join("\n"));
  });

  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} browser steps passed; screenshots in ${OUT}`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
