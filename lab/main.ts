import type { Landmark, Report, Sample, Strike } from "../src/types.ts";
import { analyzeVideo, waitFor } from "../src/analyzer.ts";
import { availableModels } from "../src/engine.ts";
import { makeReport } from "../src/core/report.ts";
import { seedAt, type Pin } from "../src/ui/picker.ts";
import { drawLandmarks, prepare, videoBox } from "../src/ui/overlay.ts";
import { RtmPose, type PersonBox } from "./rtmpose.ts";
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>("video"), overlay = $<HTMLCanvasElement>("overlay"), root = new URL(/* @vite-ignore */ "./", import.meta.url).href;
const name = (s: Strike) => s.limb === "leg" ? "нога" : s.kind === "straight" ? s.hand === "lead" ? "джеб" : s.hand === "rear" ? "кросс" : "прямой" : s.kind === "uppercut" ? "апперкот" : "удар";
let file: File | null = null, url = "", pin: Pin | null = null, picking = false, shown: "mp" | "rtm" = "rtm", abort: AbortController | null = null;
let mp: Report | null = null, rtm: Report | null = null, ms = { mp: 0, rtm: 0 }, provider = "", delegate = "";
const status = (text: string) => { $("status").textContent = text; };
const med = (v: number[]) => v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : 0;
function draw() {
 const ctx = prepare(overlay); if (!ctx || !video.videoWidth) return;
 const box = videoBox(overlay, video.videoWidth, video.videoHeight), r = shown === "mp" ? mp : rtm;
 if (r) { const s = nearest(r.samples, video.currentTime); if (s?.landmarks.length) drawLandmarks(ctx, s.landmarks, box, { accent: shown === "mp" ? "#c6ef73" : "#ffb49b", threshold: r.threshold }, { w: video.videoWidth, h: video.videoHeight }); }
 else if (pin) { ctx.beginPath(); ctx.arc(box.ox + pin.x * box.w, box.oy + pin.y * box.h, 16, 0, Math.PI * 2); ctx.strokeStyle = "#ffb49b"; ctx.lineWidth = 4; ctx.stroke(); }
}
function nearest(list: Sample[], time: number): Sample | undefined { let lo = 0, hi = list.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].time < time) lo = m + 1; else hi = m; } const a = list[lo - 1], b = list[lo]; return a && b && time - a.time < b.time - time ? a : b; }
(function loop() { draw(); requestAnimationFrame(loop); })();
const setPicking = (on: boolean) => { picking = on; $("pick").setAttribute("aria-pressed", String(on)); $("stage").classList.toggle("pick", on); if (on) { video.pause(); status("Нажми на спортсмена на видео."); } };
$<HTMLInputElement>("file").onchange = e => {
 const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return; if (url) URL.revokeObjectURL(url);
 file = f; url = URL.createObjectURL(f); video.src = url; pin = null; mp = rtm = null; $("result").hidden = true; setPicking(false);
 $<HTMLButtonElement>("run").disabled = $<HTMLButtonElement>("pick").disabled = false; status("Если в кадре двое, выбери спортсмена. Потом нажми «Сравнить».");
};
$("pick").onclick = () => { mp = rtm = null; $("result").hidden = true; setPicking(!picking); };
overlay.onclick = e => {
 if (!picking) return; const r = overlay.getBoundingClientRect(), b = videoBox(overlay, video.videoWidth, video.videoHeight), x = (e.clientX - r.left - b.ox) / b.w, y = (e.clientY - r.top - b.oy) / b.h;
 if (x < 0 || x > 1 || y < 0 || y > 1) return; pin = { time: video.currentTime, x, y } as Pin; setPicking(false); status("Спортсмен отмечен. Нажми «Сравнить».");
};
const boxOf = (l: Landmark[], w: number, h: number, min: number): PersonBox | null => { const p = l.filter(q => q.visibility >= min); if (p.length < 8) return null; const x = p.map(q => q.x * w), y = p.map(q => q.y * h); return { x0: Math.min(...x), x1: Math.max(...x), y0: Math.min(...y), y1: Math.max(...y) }; };
$("stop").onclick = () => abort?.abort();
$("run").onclick = async () => {
 if (!file) return; const f = file, bar = $<HTMLProgressElement>("bar"); setPicking(false); video.pause(); video.removeAttribute("src"); video.load();
 abort = new AbortController(); const signal = abort.signal; mp = rtm = null; $("result").hidden = true; bar.hidden = $("stop").hidden = false; $<HTMLButtonElement>("run").disabled = $<HTMLButtonElement>("pick").disabled = true;
 const v = document.createElement("video");
 try {
  const model = availableModels().find(m => m.id === "full") ?? availableModels()[0], common = { sport: "boxing" as const, exercise: "auto", fileName: f.name, fps: 30, threshold: .65, elapsedMs: 0 };
  status("Проход 1 из 2: MediaPipe…"); const mpTimes: number[] = [];
  const a = await analyzeVideo(f, { fps: 30, signal, model, progress: p => { bar.value = p.fraction / 2; }, timing: t => mpTimes.push(t) });
  delegate = a.delegate; let r = makeReport({ ...common, samples: a.samples, duration: a.duration });
  const seed = pin ? seedAt(r, pin) : null; if (seed) r = makeReport({ ...common, samples: a.samples, duration: a.duration, seed });
  ms.mp = med(mpTimes);
  status("Проход 2 из 2: загружаю RTMPose (22 МБ)…"); const net = await RtmPose.create(root); provider = net.provider;
  v.muted = true; v.playsInline = true; v.preload = "auto"; v.style.cssText = "position:fixed;width:2px;height:2px;opacity:.01;pointer-events:none"; document.body.append(v);
  const url2 = URL.createObjectURL(f), out: Sample[] = [], times: number[] = [];
  try {
   const ready = waitFor(v, "loadeddata", signal); v.src = url2; await ready; let last: PersonBox | null = null;
   for (const [i, s] of r.samples.entries()) {
    if (signal.aborted) throw new DOMException("", "AbortError");
    // The same person as in pass 1; while MediaPipe has lost the athlete, the box follows RTMPose's own points.
    const box = s.landmarks.length ? boxOf(s.landmarks, s.width, s.height, 0) : last; let lm: Landmark[] = [];
    if (box) {
     const at = Math.min(s.time + .001, v.duration - .001); if (Math.abs(v.currentTime - at) > 1e-4) { const done = waitFor(v, "seeked", signal); v.currentTime = at; await done; }
     const t0 = performance.now(); lm = await net.detect(v, s.width, s.height, box); times.push(performance.now() - t0); last = boxOf(lm, s.width, s.height, .5); if (!last) lm = [];
    }
    out.push({ time: s.time, width: s.width, height: s.height, landmarks: lm, ...(lm.length ? {} : { reason: "no-pose" as const }) });
    if (i % 5 === 0) { bar.value = .5 + i / r.samples.length / 2; status("Проход 2 из 2: RTMPose, кадр " + (i + 1) + " из " + r.samples.length); }
   }
  } finally { v.pause(); v.removeAttribute("src"); v.load(); v.remove(); URL.revokeObjectURL(url2); }
  ms.rtm = med(times); mp = r; rtm = makeReport({ ...common, samples: out, duration: a.duration }); table(); status("Готово. Нажми на удар, чтобы увидеть этот момент.");
 } catch (error) { console.error(error); status(signal.aborted ? "Остановлено." : "Не получилось: " + (error instanceof Error ? error.message : String(error))); }
 finally { abort = null; video.src = url; bar.hidden = $("stop").hidden = true; $<HTMLButtonElement>("run").disabled = $<HTMLButtonElement>("pick").disabled = false; }
};
const seen = (r: Report) => Math.round(100 * r.samples.filter(s => [13, 14, 15, 16].every(k => (s.landmarks[k]?.visibility ?? 0) >= r.threshold)).length / Math.max(1, r.samples.length));
function rows(): [string, string, string][] {
 if (!mp || !rtm) return []; const truth = $<HTMLInputElement>("truth").value, n = (r: Report) => r.strikes?.length ?? 0;
 const kinds = (r: Report) => { const c = new Map<string, number>(); r.strikes?.forEach(s => c.set(name(s), (c.get(name(s)) ?? 0) + 1)); return [...c].map(([k, v]) => k + " " + v).join(", ") || "нет"; };
 const diff = (r: Report) => { const d = n(r) - Number(truth); return d ? (d > 0 ? "лишних " : "не хватает ") + Math.abs(d) : "совпало"; };
 return [["Ударов", String(n(mp)), String(n(rtm))], ...(truth ? [["Против " + truth, diff(mp), diff(rtm)] as [string, string, string]] : []), ["Какие", kinds(mp), kinds(rtm)], ["Обе руки видны", seen(mp) + "% кадров", seen(rtm) + "% кадров"],
  ["Время на кадр", ms.mp.toFixed(0) + " мс (" + delegate + ")", ms.rtm.toFixed(0) + " мс (" + (provider === "webgpu" ? "GPU" : "CPU") + ")"]];
}
function table() {
 if (!mp || !rtm) return; $("rows").replaceChildren(...rows().map(r => { const tr = document.createElement("tr"); r.forEach((c, i) => { const el = document.createElement(i ? "td" : "th"); el.textContent = c; tr.append(el); }); return tr; }));
 const tr = document.createElement("tr"), th = document.createElement("th"); th.textContent = "Моменты"; tr.append(th);
 for (const [k, r] of [["mp", mp], ["rtm", rtm]] as const) { const td = document.createElement("td"), d = document.createElement("div"); d.className = "hits"; for (const s of r.strikes ?? []) { const b = document.createElement("button"); b.textContent = s.time.toFixed(1) + " " + name(s); b.onclick = () => { show(k); video.pause(); video.currentTime = s.time; $("stage").scrollIntoView({ block: "start" }); }; d.append(b); } td.append(d); tr.append(td); }
 $("rows").append(tr); $("result").hidden = false;
}
$("truth").oninput = table;
const show = (k: "mp" | "rtm") => { shown = k; $("show-mp").setAttribute("aria-pressed", String(k === "mp")); $("show-rtm").setAttribute("aria-pressed", String(k === "rtm")); };
$("show-mp").onclick = () => show("mp"); $("show-rtm").onclick = () => show("rtm");
$("copy").onclick = async () => {
 const text = [file?.name ?? "", ...rows().map(r => r[0] + ": MediaPipe " + r[1] + " | RTMPose " + r[2]), "MediaPipe: " + mp?.strikes?.map(s => s.time.toFixed(2) + " " + name(s)).join("; "), "RTMPose: " + rtm?.strikes?.map(s => s.time.toFixed(2) + " " + name(s)).join("; "), navigator.userAgent].join("\n");
 try { await navigator.clipboard.writeText(text); status("Скопировано."); } catch { status("Не удалось скопировать. Выдели таблицу вручную."); }
};
