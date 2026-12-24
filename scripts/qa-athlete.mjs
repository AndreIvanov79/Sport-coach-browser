// Choosing the athlete on the video (several people in the frame): before the analysis by tapping the person on the
// paused video, after it by tapping a dashed outline. Checks there is no dialog, no second decoding of the video, the
// report follows the tapped person, and the player keeps presenting frames afterwards.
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
const analyse = async page => {
 await page.click("#analyze");
 await page.waitForFunction(() => !window.__sportCoach.busy() && (window.__sportCoach.report() || !document.getElementById("error").hidden), null, { timeout: 900000, polling: 500 });
 await page.waitForTimeout(800);
 assert.equal(await page.evaluate(() => !!document.querySelector("dialog[open]")), false, "no dialog after the analysis");
};
// Screen point of a candidate's torso in a given sample.
const pointOf = (page, index, k) => page.evaluate(([i, k]) => {
 const r = window.__sportCoach.report(), s = r.samples[i], lms = s.candidates[k];
 const pts = [11, 12, 23, 24].map(j => lms[j]).filter(p => p && p.visibility > .3);
 const x = pts.reduce((a, p) => a + p.x, 0) / pts.length, y = pts.reduce((a, p) => a + p.y, 0) / pts.length;
 const c = document.getElementById("pose-overlay"), rect = c.getBoundingClientRect(), v = document.getElementById("player");
 const scale = Math.min(rect.width / v.videoWidth, rect.height / v.videoHeight), w = v.videoWidth * scale, h = v.videoHeight * scale;
 return { x: rect.left + (rect.width - w) / 2 + x * w, y: rect.top + (rect.height - h) / 2 + y * h, time: s.time };
}, [index, k]);
async function framesWhilePlaying(page, ms = 2500) {
 return page.evaluate(async ms => {
  const v = document.getElementById("player"); let frames = 0; const cb = () => { frames++; v.requestVideoFrameCallback(cb); }; v.requestVideoFrameCallback(cb);
  const t0 = v.currentTime; await v.play(); await new Promise(r => setTimeout(r, ms)); v.pause();
  return { frames, clock: v.currentTime - t0 };
 }, ms);
}

// 1. Without a tap: the largest person; a notice, not a dialog. Then switch on the video.
const first = await open();
let p = first.page;
await analyse(p);
const auto = await p.evaluate(() => { const r = window.__sportCoach.report(); const i = r.samples.findIndex(s => (s.candidates?.length ?? 0) > 1 && s.candidates.indexOf(s.landmarks) >= 0); const s = r.samples[i]; return { i, current: s.candidates.indexOf(s.landmarks), n: s.candidates.length, selection: r.athlete.selection, people: r.athlete.people }; });
assert.ok(auto.i >= 0 && auto.n > 1, "the clip has several people: " + JSON.stringify(auto));
assert.match(await p.textContent("#toast"), /Several people/);
const before = await p.evaluate(() => window.__videos);
await p.click("#pick-mode");
assert.ok(await p.isVisible("#pick-hint"));
await p.waitForSelector(".pick-person");
const target = await p.evaluate(() => { const r = window.__sportCoach.report(); return r.athlete.seed ?? null; });
await p.click(".pick-person >> nth=0");
await p.waitForTimeout(400);
assert.ok(!(await p.isVisible("#pick-hint")), "picking ends after the tap");
assert.equal(await p.evaluate(() => window.__sportCoach.report().athlete.selection), "user");
assert.match(await p.textContent("#toast"), /not processed again/);
// Boxing looks at the new person's punches once more: one short-lived copy while the player is suspended, then none.
await p.waitForFunction(() => !window.__sportCoach.busy(), null, { timeout: 300000 });
assert.ok(await p.evaluate(() => window.__videos) <= before + (sport === "boxing" ? 1 : 0), "no extra copy of the video was opened");
assert.equal(await p.evaluate(() => [...document.querySelectorAll("video")].filter(v => !v.closest("main")).length), 0, "no hidden copy is left");
await p.waitForFunction(() => document.getElementById("player").readyState >= 2, null, { timeout: 20000 });
const play1 = await framesWhilePlaying(p);
assert.ok(play1.frames >= 15 && play1.clock > 1.5, "the player keeps presenting frames: " + JSON.stringify(play1));
await p.screenshot({ path: "artifacts/athlete-after.png" }).catch(() => {});
console.log("after the analysis: notice, switch by a tap on the outline, frames while playing " + JSON.stringify(play1));
// The other person (the one not analysed by default) for step 2.
const other = auto.current === 0 ? 1 : 0;
const spot = await pointOf(p, auto.i, other);
assert.deepEqual(first.errors, []);
await p.context().close();

// 2. Tap the other person before the analysis: the report follows them from the start.
const second = await open(); p = second.page;
await p.evaluate(t => { const v = document.getElementById("player"); v.pause(); v.currentTime = t; }, spot.time);
await p.waitForTimeout(600);
await p.click("#pick-mode");
assert.match(await p.textContent("#pick-hint"), /Tap the athlete/);
await p.mouse.click(spot.x, spot.y);
assert.ok(await p.isVisible("#athlete-pin"), "the tapped point is marked");
assert.equal(await p.getAttribute("#pick-mode", "aria-pressed"), "true");
await p.screenshot({ path: "artifacts/athlete-pin.png" }).catch(() => {});
await analyse(p);
const chosen = await p.evaluate(i => { const r = window.__sportCoach.report(); const s = r.samples[i]; return { selection: r.athlete.selection, current: s.candidates?.indexOf(s.landmarks) }; }, auto.i);
assert.equal(chosen.selection, "user", "the tapped person, not the automatic pick");
assert.equal(chosen.current, other, "the person under the tap is the one analysed");
assert.equal(await p.textContent("#toast").then(t => /Several people/.test(t)), false, "no 'several people' notice when the athlete was tapped");
const play2 = await framesWhilePlaying(p);
assert.ok(play2.frames >= 15, "frames while playing: " + JSON.stringify(play2));
assert.deepEqual(second.errors, []);
console.log("before the analysis: tapped person analysed (" + JSON.stringify(chosen) + "), frames while playing " + JSON.stringify(play2));
await browser.close(); server.close();
console.log("Athlete choice: all checks passed.");
