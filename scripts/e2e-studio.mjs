// Studio end-to-end checks with screenshots. Requires the server on :8000 and the client on :3000.
// Usage: node scripts/e2e-studio.mjs   (writes screenshots to test-results/)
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
  page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });

  await step("sign in as a guest and open the studio", async () => {
    await page.goto(WEB, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Continue as Guest" }).click();
    await page.waitForSelector("text=Create Game", { timeout: 20000 });
    await page.waitForTimeout(500);
    await page.goto(`${WEB}/?view=create`, { waitUntil: "networkidle" });
    await page.waitForSelector("text=Explorer", { timeout: 30000 });
    await page.waitForTimeout(2500);
    await shot(page, "studio-01-open");
  });

  await step("the viewport shows the baseplate world (canvas + object count)", async () => {
    await page.waitForSelector("canvas", { timeout: 30000 });
    await page.waitForSelector("text=/2 objects/", { timeout: 10000 });
  });

  await step("place a part by clicking the ground", async () => {
    await page.getByRole("button", { name: "Place", exact: true }).click();
    const canvas = page.locator("canvas").first();
    const box = await canvas.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + 40);
    await page.waitForSelector("text=/3 objects/", { timeout: 10000 });
    await page.keyboard.press("Escape");
    await shot(page, "studio-02-placed");
  });

  await step("select it, move it with the gizmo tool toggles, undo", async () => {
    await page.waitForSelector("text=/1 selected/");
    await page.keyboard.press("2");
    await page.waitForTimeout(300);
    await page.keyboard.press("1");
    await page.keyboard.press("Control+z");
    await page.waitForSelector("text=/2 objects/", { timeout: 10000 });
    await page.keyboard.press("Control+y");
    await page.waitForSelector("text=/3 objects/", { timeout: 10000 });
  });

  await step("generate terrain and sculpt", async () => {
    await page.getByRole("button", { name: "Terrain" }).click();
    await page.getByRole("button", { name: "Generate", exact: true }).click();
    await page.waitForSelector("text=/Drag on the terrain to sculpt/", { timeout: 10000 });
    const canvas = page.locator("canvas").first();
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 30, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(800);
    await shot(page, "studio-03-terrain");
  });

  await step("add a script and check it", async () => {
    await page.getByRole("button", { name: "Model", exact: true }).click();
    await page.locator(".wb-ribbon").getByRole("button", { name: "+ Script", exact: true }).click();
    await page.waitForSelector("textarea.wb-code", { timeout: 10000 });
    await page.fill("textarea.wb-code", 'wb.box(nil, 6, 2, 6, "#4a86e8", 0, 8, 0)\nprint("studio check")');
    await page.keyboard.press("Control+s");
    await page.getByRole("button", { name: "Check", exact: true }).click();
    await page.waitForSelector("text=/without errors/", { timeout: 20000 });
    await shot(page, "studio-04-code");
  });

  await step("a broken script reports its Lua line", async () => {
    await page.fill("textarea.wb-code", "wb.box(nil, 1, 1, 1, 1, 1, '#fff')\nthis does not parse");
    await page.keyboard.press("Control+s");
    await page.getByRole("button", { name: "Check", exact: true }).click();
    await page.waitForSelector("text=/Script error/", { timeout: 20000 });
  });

  await step("publish dialog opens with name and thumbnail capture", async () => {
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "File", exact: true }).click();
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await page.waitForSelector("text=Publish game", { timeout: 10000 });
    await page.getByRole("button", { name: "Capture current view" }).click();
    await page.waitForTimeout(500);
    await shot(page, "studio-05-publish");
    await page.getByRole("button", { name: "Cancel" }).click();
  });

  const realErrors = errors.filter((e) => !/favicon|Download the React DevTools|webpack-internal|^\[HMR\]/.test(e));
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} studio steps passed; page errors: ${realErrors.length}`);
  for (const e of realErrors) console.log("  " + e);
  await browser.close();
  process.exit(results.every((r) => r.ok) && realErrors.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
