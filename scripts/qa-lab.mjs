// Browser check of the pose test page: node scripts/qa-lab.mjs <video.webm> [punches] [tap x,y of the athlete, 0..1]
// (needs npm run build && npm run lab). Prints the table; fails on page errors or an empty result.
import { chromium } from "playwright";
import { server } from "./serve.mjs";
const [file, truth, tap] = process.argv.slice(2);
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), page = await browser.newPage({ viewport: { width: 390, height: 844 } }), errors = [];
page.on("pageerror", e => errors.push(e.message)); page.on("console", m => { if (m.type() === "error" && !/^INFO:/.test(m.text())) errors.push(m.text()); }); page.on("request", r => { if (!/^(http:\/\/127\.0\.0\.1|blob:|data:)/.test(r.url())) errors.push("external " + r.url()); });
try {
 await page.goto("http://127.0.0.1:4173/pose-lab/?cpu"); await page.setInputFiles("#file", file); if (truth) await page.fill("#truth", truth);
 await page.waitForFunction(() => document.getElementById("video").readyState >= 2);
 if (tap) { const [x, y] = tap.split(",").map(Number); await page.click("#pick"); const p = await page.evaluate(([x, y]) => { const v = document.getElementById("video"), r = v.getBoundingClientRect(), k = Math.min(r.width / v.videoWidth, r.height / v.videoHeight), w = v.videoWidth * k, h = v.videoHeight * k; return [r.x + (r.width - w) / 2 + x * w, r.y + (r.height - h) / 2 + y * h]; }, [x, y]); await page.mouse.click(...p); }
 await page.click("#run"); await page.waitForFunction(() => /^(Готово|Не получилось)/.test(document.getElementById("status").textContent), null, { timeout: 600000 });
 console.log(await page.textContent("#status")); console.log(await page.evaluate(() => [...document.querySelectorAll("#rows tr")].map(r => [...r.children].map(c => c.querySelector("button") ? [...c.querySelectorAll("button")].map(b => b.textContent).join("; ") : c.textContent).join(" | ")).join("\n")));
 const hit = page.locator(".hits button").first(); if (await hit.count()) await hit.click(); else errors.push("no punches");
 await page.waitForTimeout(600); await page.screenshot({ path: "artifacts/pose-lab.png", fullPage: true });
 if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) errors.push("page scrolls sideways");
} finally { await browser.close(); server.close(); }
if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
