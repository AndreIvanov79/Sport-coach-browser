// Several people in the frame: the app asks once who the athlete is, before the long part, and then runs to the end.
// After the analysis another person can be chosen on the paused video. Checks there is one question at most, the report
// follows the tapped person, what is shown when, and that the player keeps presenting frames afterwards.
// Usage: npm run build && node scripts/qa-athlete.mjs [--clip work/fixtures/chunk_001.webm] [--sport boxing] [--chrome path]
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright";
const arg = (name, fallback) => { const i = process.argv.indexOf("--" + name); return i > 0 ? process.argv[i + 1] : fallback; };
const dist = path.resolve("dist"), clip = path.resolve(arg("clip", "work/fixtures/chunk_001.webm")), sport = arg("sport", "boxing");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png" };
const server = http.createServer(async (req, res) => { try { let f = path.join(dist, decodeURIComponent(new URL(req.url, "http://x").pathname)); if (!f.startsWith(dist)) throw 0; if ((await fs.stat(f)).isDirectory()) f = path.join(f, "index.html"); res.writeHead(200, { "Content-Type": types[path.extname(f)] ?? "application/octet-stream" }).end(await fs.readFile(f)); } catch { res.writeHead(404).end(); } });
await new Promise(r => server.listen(0, "127.0.0.1", r));
const origin = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch({ executablePath: arg("chrome", undefined), args: ["--autoplay-policy=no-user-gesture-required"] });
// Count <video> elements created after the page starts: the analysis makes its own, nothing else should.
const countVideos = () => { const make = Document.prototype.createElement; window.__videos = 0; Document.prototype.createElement = function (tag, ...rest) { if (String(tag).toLowerCase() === "video") window.__videos++; return make.call(this, tag, ...rest); }; };
async function open() {
 const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: "en-US" });
 await ctx.addInitScript(countVideos);
 const page = await ctx.newPage(), errors = [];
 page.on("pageerror", e => errors.push(String(e)));
 await page.goto(origin + "/" + sport + "/pwa/?e2e&cpu");
 await page.evaluate(() => localStorage.setItem("sport-coach-lang", "en")); await page.reload();
 await page.setInputFiles("#file-input", clip);
 await page.click("#menu"); await page.selectOption("#fps", "15"); await page.click("#menu-close");
 return { page, errors };
}
const done = page => page.waitForFunction(() => !window.__sportCoach.busy() && (window.__sportCoach.report() || !document.getElementById("error").hidden), null, { timeout: 900000, polling: 500 });
const shown = (page, ...ids) => page.evaluate(ids => ids.filter(id => { const e = document.getElementById(id); return e && e.offsetParent !== null; }), ids);
const TOOLS = ["analyze", "report-button", "pick-mode", "player-tools", "show-skeleton", "who", "progress-section"];
async function framesWhilePlaying(page, ms = 2500) {
 return page.evaluate(async ms => {
  const v = document.getElementById("player"); let frames = 0; const cb = () => { frames++; v.requestVideoFrameCallback(cb); }; v.requestVideoFrameCallback(cb);
  const t0 = v.currentTime; await v.play(); await new Promise(r => setTimeout(r, ms)); v.pause();
  return { frames, clock: v.currentTime - t0 };
 }, ms);
}

const first = await open(); let p = first.page;
assert.deepEqual(await shown(p, ...TOOLS), ["analyze", "player-tools"], "before the analysis: only Analyse and the player");
await p.click("#analyze"); await p.waitForSelector("#who:not([hidden])", { timeout: 120000 });
const asked = Date.now(); assert.deepEqual(await shown(p, ...TOOLS), ["analyze", "who"], "the question alone, no progress, no player tools");
const n = await p.locator("#who .pick-person").count(); assert.ok(n >= 2, "everyone in the still can be tapped");
await p.screenshot({ path: "artifacts/athlete-who.png" });
// The smaller one: not the automatic pick.
await p.locator("#who .pick-person").nth(1).click();
let questions = 0; const watch = setInterval(async () => { try { if (await p.isVisible("#who")) questions++; } catch { /* closed */ } }, 700);
await done(p); clearInterval(watch); await p.waitForTimeout(600);
assert.equal(questions, 0, "asked once"); assert.deepEqual(await shown(p, ...TOOLS), ["report-button", "pick-mode", "player-tools", "show-skeleton"], "after it: Report, the tools, another athlete; no Analyse");
const chosen = await p.evaluate(() => { const r = window.__sportCoach.report(); return { selection: r.athlete.selection, seed: r.athlete.seed, hands: r.handLooks?.length ?? null, guard: r.guardLooks?.length ?? null }; });
assert.equal(chosen.selection, "user");
console.log("asked once, then to the end: " + JSON.stringify(chosen) + ", " + Math.round((Date.now() - asked) / 1000) + " s");
// Another athlete: outlines on the paused video, only the close look again.
await p.click("#pick-mode"); await p.waitForSelector("#pick-layer .pick-person"); await p.screenshot({ path: "artifacts/athlete-after.png" });
await p.locator("#pick-layer .pick-person").first().click(); await done(p); await p.waitForTimeout(500);
assert.ok(!(await p.isVisible("#pick-hint"))); const other = await p.evaluate(() => window.__sportCoach.report().athlete.seed); assert.notDeepEqual(other, chosen.seed);
// New settings: the report is no longer theirs, Analyse comes back.
await p.click("#menu"); await p.selectOption("#fps", "10"); await p.click("#menu-close"); assert.equal(await p.textContent("#analyze span"), "Analyse again"); assert.ok(await p.isVisible("#analyze"));
await p.click("#menu"); await p.selectOption("#fps", "15"); await p.click("#menu-close"); assert.ok(!(await p.isVisible("#analyze")));
assert.equal(await p.evaluate(() => [...document.querySelectorAll("video")].filter(v => !v.closest("main")).length), 0, "no hidden copy is left");
await p.waitForFunction(() => document.getElementById("player").readyState >= 2, null, { timeout: 20000 });
const play = await framesWhilePlaying(p); assert.ok(play.frames >= 15 && play.clock > 1.5, "the player keeps presenting frames: " + JSON.stringify(play));
assert.deepEqual(first.errors, []); await p.context().close();
// Cancelling at the question, then "the largest one".
const second = await open(); p = second.page; await p.click("#analyze"); await p.waitForSelector("#who:not([hidden])", { timeout: 120000 }); await p.click("#who-cancel");
await p.waitForFunction(() => !window.__sportCoach.busy()); assert.ok(!(await p.isVisible("#who"))); assert.ok(await p.isVisible("#analyze"));
await p.click("#analyze"); await p.waitForSelector("#who:not([hidden])", { timeout: 120000 }); await p.click("#who-skip"); await done(p);
assert.equal(await p.evaluate(() => window.__sportCoach.report().athlete.selection), "auto"); assert.deepEqual(second.errors, []);
await browser.close(); server.close();
console.log("Athlete choice: all checks passed.");
