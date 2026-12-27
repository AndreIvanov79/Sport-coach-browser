// The same video must give the same figures every time (built PWA, real model), also on a busy processor:
// node scripts/qa-repeat.mjs --video <clip> [--sport rg] [--times 4] [--chrome path]
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { server } from "./serve.mjs";
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const browser = await chromium.launch({ executablePath: arg("chrome"), args: ["--autoplay-policy=no-user-gesture-required"] });
try {
 let first = null; const times = Number(arg("times", 4));
 for (let i = 0; i < times; i++) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  await page.addInitScript(() => { setInterval(() => document.querySelector("#who:not([hidden]) #who-skip")?.click(), 200); });
  await page.goto("http://127.0.0.1:4173/" + arg("sport", "rg") + "/pwa/?cpu&e2e"); await page.locator("input[type=file]").first().setInputFiles(arg("video"));
  await page.waitForTimeout(500); if (await page.locator("#analyze").isEnabled().catch(() => false)) await page.click("#analyze");
  await page.waitForSelector("#report-button:not([hidden])", { timeout: 500000 }); await page.waitForFunction(() => !window.__sportCoach.busy());
  const r = await page.evaluate(() => { const r = window.__sportCoach.report(); return { times: r.samples.map(s => s.time), x: r.samples.map(s => s.landmarks?.[23]?.x ?? null), scalars: r.scalars.map(s => [s.id, s.value]) }; });
  assert.ok(r.times.length > 10); first ??= r; assert.deepEqual(r, first, "run " + (i + 1) + " differs"); await page.close();
 }
 console.log("Same video, " + times + " runs: the same frames and figures");
} finally { await browser.close(); server.close(); }
