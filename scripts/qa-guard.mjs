// Browser check of the close look at the guard in Boxing Coach (built PWA, real models):
// node scripts/qa-guard.mjs --video <boxing clip, one or two people> [--chrome path]
// It runs after the analysis, is stored in the report, can be stopped, and its failure leaves a usable report.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { server } from "./serve.mjs";
const arg = n => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : undefined; };
const browser = await chromium.launch({ executablePath: arg("chrome"), args: ["--autoplay-policy=no-user-gesture-required"] });
const report = p => p.evaluate(() => { const r = window.__sportCoach.report(); return r && { looks: r.guardLooks ?? null, hooks: r.hookLooks ?? null, named: r.strikes.filter(s => s.kind === 'hook').length, hands: r.handLooks?.length ?? null, clear: r.strikes.filter(s => s.clear && s.limb === "arm").length, codes: r.findings.map(f => f.code) }; });
async function run(prepare, during) {
 const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" }), errors = [], urls = []; page.on("pageerror", e => errors.push(e.message)); page.on("request", r => urls.push(r.url()));
 await page.addInitScript(() => { setInterval(() => document.querySelector("#who:not([hidden]) #who-skip")?.click(), 200) }); await prepare?.(page); await page.goto("http://127.0.0.1:4173/boxing/pwa/?cpu&e2e"); await page.locator("input[type=file]").first().setInputFiles(arg("video")); await page.click("#analyze");
 if (during) { await page.waitForFunction(() => / 2 /.test(document.getElementById("progress-title").textContent.split(/of|из|din/)[0]), null, { timeout: 500000 }); await during(page); }
 await page.waitForSelector("#report-button:not([hidden])", { timeout: 500000 }); await page.waitForFunction(() => !window.__sportCoach.busy());
 assert.ok(urls.every(u => /^(http:\/\/127\.0\.0\.1:4173|blob:|data:)/.test(u)), "external request"); assert.deepEqual(errors, []);
 assert.equal(await page.evaluate(() => document.querySelectorAll("video").length), await page.evaluate(() => document.querySelectorAll("main video").length), "a hidden video was left behind");
 return page;
}
try {
 let page = await run(), r = await report(page);
 assert.ok(r.clear >= 1 && r.looks?.length === r.clear, "every clear punch is looked at: " + JSON.stringify(r)); assert.ok(Array.isArray(r.hooks) && r.named === r.hooks.filter(h => h.hook).length, "every hook of the close look is a punch in the report: " + JSON.stringify(r)); assert.ok(r.hands > 0, "the hands between the punches were seen"); console.log("hands:", r.hands, "hooks:", JSON.stringify(r.hooks)); console.log("close look:", JSON.stringify(r.looks)); await page.close();
 page = await run(undefined, p => p.click("#cancel")); r = await report(page); assert.ok(r.clear >= 1 && r.looks === null && r.hooks === null); console.log("stopped: the report stays, without the close look"); await page.close();
 page = await run(p => p.route("**/rtmpose-s.onnx", q => q.abort())); r = await report(page); assert.ok(r.clear >= 1 && r.looks === null && r.hooks === null); console.log("model not available: the report stays"); await page.close();
 console.log("Close look at the guard: all checks passed");
} finally { await browser.close(); server.close(); }
