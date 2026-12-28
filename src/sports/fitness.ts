import type { ExerciseInfo, Finding, Metric, Rep, Scalar } from "../types.ts";
import type { Body } from "../core/body.ts";
import type { Hit, SportContext, SportResult } from "../core/findings.ts";
import { L } from "../core/landmarks.ts";
import { dist, vecAngle, sub, UP } from "../core/geometry.ts";
import { median, percentile } from "../core/stats.ts";
import { seriesOf } from "../core/series.ts";
import { DRIVER_GROUPS, detectCycles, groupOf, inferInverted, pickDriver } from "../core/cycles.ts";
import { trimEdges, workingSet } from "../core/reps.ts";
import { classifyView } from "../core/view.ts";
import { metricsFor } from "../core/series.ts";
import { longestHold } from "../core/segments.ts";
import { consistentStrength, rank, scalar, systematicFault } from "../core/findings.ts";
import { ARM_ROM, ASYMMETRIC, EXPECTATIONS, FALLBACK_EXCLUDED, PRONE, SIDE_VIEW, type Pred } from "./fitness-catalog.ts";
import { assessable, checkOp, coverage, hipMid, metricById, nearThreshold, pairOf, shoulderMid, span, windowValues, type Pair } from "./common.ts";
const HORIZONTAL = 60, PRONE_WRIST_BELOW = .35, GROUNDED_DY = .8, MIN_SHOULDER_W = .35, MAX_STANCE = 3, PAUSE_TOL = 10;
type FitScalars = Record<string, number | null>;
/** Signed hip deviation from the shoulder-ankle line, + = sagging toward the floor (qwen36 hip_sag_ratio). */
function hipSagPair(b: Body, trunk: Pair): Pair {
 const t = b.torso;
 return pairOf(b, (p, i) => {
  const s = shoulderMid(p), h = hipMid(p), la = p(L.lAnkle), ra = p(L.rAnkle);
  if (!t || !s || !h || !la || !ra || (trunk.full[i] ?? 0) <= HORIZONTAL) return null;
  const an = { x: (la.x + ra.x) / 2, y: (la.y + ra.y) / 2 }, a = sub(an, s), len = Math.hypot(a.x, a.y);
  if (len < 1e-6) return null;
  let nx = -a.y / len, ny = a.x / len; if (ny < 0) { nx = -nx; ny = -ny; }
  return ((h.x - s.x) * nx + (h.y - s.y) * ny) / t;
 });
}
export function fitnessScalars(b: Body, metrics: Metric[]): { values: FitScalars; sag: Pair; trunk: Pair } {
 const t = b.torso, out: FitScalars = {};
 const trunk = pairOf(b, p => { const s = shoulderMid(p), h = hipMid(p); return s && h ? vecAngle(sub(s, h), UP) : null; });
 const tm = metricById(metrics, "trunk");
 out.trunkLean = assessable(tm) ? tm.max : null;
 out.trunkRange = assessable(tm) ? tm.max - tm.min : null;
 const tObs = trunk.obs.filter((v): v is number => v !== null);
 out.bodyHorizontal = coverage(trunk.obs) >= .6 && tObs.length ? tObs.filter(v => v > HORIZONTAL).length / tObs.length : null;
 // Prone support: wrists clearly below shoulders while horizontal.
 let horiz = 0, propped = 0, measured = 0;
 b.raw.forEach((r, i) => {
  if ((trunk.full[i] ?? 0) <= HORIZONTAL || !t) return; horiz++;
  const s = shoulderMid(k => r[k]), w = [r[L.lWrist], r[L.rWrist]].filter(Boolean) as { x: number; y: number }[];
  if (!s || !w.length) return; measured++;
  if ((w.reduce((a, q) => a + q.y, 0) / w.length - s.y) / t > PRONE_WRIST_BELOW) propped++;
 });
 out.proneSupport = horiz && measured / horiz >= .6 ? propped / measured : null;
 const travels: number[] = [];
 for (const k of [L.lWrist, L.rWrist]) {
  const pts = b.raw.map(r => r[k]).filter(Boolean) as { x: number; y: number }[];
  if (pts.length >= 5 && t) { const xs = pts.map(q => q.x), ys = pts.map(q => q.y); travels.push(Math.hypot(percentile(xs, .95) - percentile(xs, .05), percentile(ys, .95) - percentile(ys, .05)) / t); }
 }
 out.wristTravel = travels.length ? Math.min(...travels) : null;
 const sag = hipSagPair(b, trunk), sagObs = sag.obs.filter((v): v is number => v !== null);
 out.hipSag = sagObs.length >= 4 ? percentile(sagObs, .98) : null;
 const depth = metricById(metrics, "hipDepth"); out.hipDepth = assessable(depth) ? depth.max : null;
 const hands = pairOf(b, p => { const n = p(L.nose); if (!n || !t) return null; const v = [p(L.lWrist), p(L.rWrist)].filter(Boolean).map(w => (n.y - w!.y) / t); return v.length ? Math.max(...v) : null; });
 const handsObs = hands.obs.filter((v): v is number => v !== null);
 out.handsOverhead = coverage(hands.obs) >= .6 ? percentile(handsObs, .98) : null;
 // Stance width and horizontal foot split over frames with both feet grounded (qwen36 stance/foot_split).
 const stance: number[] = [], split: number[] = [];
 let legsSeen = 0, standing = 0;
 for (const r of b.raw) {
  const la = r[L.lAnkle], ra = r[L.rAnkle], lh = r[L.lHip], rh = r[L.rHip]; if (!t || !la || !ra || !lh || !rh) continue;
  const hy = (lh.y + rh.y) / 2; legsSeen++;
  if (la.y - hy <= GROUNDED_DY * t || ra.y - hy <= GROUNDED_DY * t) continue;
  standing++;
  split.push(Math.abs(la.x - ra.x) / t);
  const ls = r[L.lShoulder], rs = r[L.rShoulder];
  if (ls && rs) { const sw = dist(ls, rs); if (sw > MIN_SHOULDER_W * t) stance.push(dist(la, ra) / sw); }
 }
 const n = b.raw.length || 1;
 out.standing = legsSeen / n >= .5 ? standing / legsSeen : null;
 out.stanceWidth = stance.length / n >= .3 && median(stance) <= MAX_STANCE ? median(stance) : null;
 out.footSplit = split.length / n >= .3 && median(split) <= MAX_STANCE ? median(split) : null;
 const lh = metricById(metrics, "leftHip"), rh = metricById(metrics, "rightHip");
 out.hipAsymmetry = assessable(lh) && assessable(rh) ? Math.abs(lh.min - rh.min) : null;
 const hold = longestHold(b); out.hold = hold ? hold.value : null; out.holdStart = hold ? hold.start : null; out.holdEnd = hold ? hold.end : null;
 return { values: out, sag, trunk };
}
type EvalCtx = { metrics: Metric[]; s: FitScalars; driverGroup: string | null };
function resolve(ctx: EvalCtx, p: Pred): number | string | null {
 if (p.src === "sig") return ctx.driverGroup;
 if (p.src === "scalar") { if (p.metric === "trunkLean" && p.field === "range") return ctx.s.trunkRange; return ctx.s[p.metric] ?? null; }
 const sides = DRIVER_GROUPS[p.group].map(id => metricById(ctx.metrics, id)).filter(assessable);
 if (p.agg === "both" && sides.length < 2) return null;
 if (!sides.length) return null;
 const vals = sides.map(m => p.field === "min" ? m.min : p.field === "max" ? m.max : m.max - m.min);
 if (p.agg === "both") return p.field === "min" ? Math.max(...vals) : Math.min(...vals);
 return p.field === "min" ? Math.min(...vals) : Math.max(...vals);
}
export const predLabel = (p: Pred) => p.src === "sig" ? "driver " + p.op + " " + [p.value].flat().join("|") : p.src === "scalar" ? p.metric + (p.field === "range" ? ".range" : "") + " " + p.op + " " + [p.value].flat().join("..") : p.group + "." + p.field + " " + p.op + " " + [p.value].flat().join("..");
export function evaluate(ctx: EvalCtx, element: string) {
 const preds = EXPECTATIONS[element] ?? [], checks: ExerciseInfo["checks"] = [];
 let sat = 0, vio = 0, unv = 0;
 for (const p of preds) {
  const v = resolve(ctx, p), label = predLabel(p);
  if (v === null) { unv++; checks.push({ check: label, result: "unverified" }); continue; }
  const measured = typeof v === "number" ? Math.round(v * 100) / 100 : v;
  if (checkOp(v, p.op, p.value as never)) { sat++; checks.push({ check: label, result: "ok", measured }); }
  else if (typeof v === "number" && p.src !== "sig" && nearThreshold(v, p.op, p.value as number | [number, number])) { unv++; checks.push({ check: label, result: "borderline", measured }); }
  else { vio++; checks.push({ check: label, result: "violated", measured }); }
 }
 return { element, sat, vio, unv, n: preds.length, checks, status: !preds.length ? "unverified" : vio ? "conflict" : sat ? "agree" : "unverified" };
}
/** From the side the near leg hides the far one when the feet are together; in a lunge both are seen. */
const feetHidden = (ctx: EvalCtx, checks: ExerciseInfo["checks"]) => ctx.s.hipAsymmetry === null && ctx.s.footSplit === null && (ctx.s.standing ?? 1) >= .5 && checks.filter(c => c.result !== "ok").every(c => /^(hipAsymmetry|footSplit|hip\.min)/.test(c.check))
 && ["leftHip", "rightHip"].some(id => { const m = metricById(ctx.metrics, id); return assessable(m) && m.min < 130 && m.max - m.min > 40; });
/** Steps not measured: both names stay possible. */
const stepsUnknown = (checks: ExerciseInfo["checks"]) => checks.filter(c => c.result !== "ok").every(c => c.result === "unverified" && c.check.startsWith("footTravel"));
const predKey = (p: Pred) => JSON.stringify(p);
/** qwen36 _metrics_only_fallback: only fully satisfied, non-dominated catalog entries; ambiguity returns candidates. */
export function metricsOnly(ctx: EvalCtx, pool = Object.keys(EXPECTATIONS)): { element: string | null; candidates: string[] } | null {
 const matches = pool.filter(el => !FALLBACK_EXCLUDED.has(el) && EXPECTATIONS[el]).map(el => ({ el, r: evaluate(ctx, el) }))
  .filter(x => x.r.vio === 0 && (x.r.sat === x.r.n || x.el === "squat" && feetHidden(ctx, x.r.checks) || stepsUnknown(x.r.checks))).map(x => ({ el: x.el, keys: new Set(EXPECTATIONS[x.el].map(predKey)) }));
 if (!matches.length) return null;
 const subset = (a: Set<string>, b: Set<string>) => a.size < b.size && [...a].every(k => b.has(k));
 const maximal = matches.filter(m => !matches.some(o => o !== m && subset(m.keys, o.keys)));
 return maximal.length === 1 ? { element: maximal[0].el, candidates: [maximal[0].el] } : { element: null, candidates: maximal.map(m => m.el).sort() };
}
const PRESS_GROUPS = new Set(["press", "pushup", "extension"]), PRESSES = new Set(["pushup", "bench_press", "chest_press", "overhead_press", "tricep_pushdown", "dip"]);
/** Worth knowing, but not a mistake. */
const observed = (f: Finding | null): Finding | null => f && { ...f, tone: "info", kind: "info", severity: undefined };
const ARM_GROUPS = new Set(["pull", "pullup", "press", "pushup", "curl", "extension"]);
function recognise(ctx: EvalCtx, selected: string, candidates: string[] | undefined): ExerciseInfo {
 if (!candidates) {
  const m = metricsOnly(ctx);
  const detected = m?.element ?? null;
  return { selected, detected, candidates: m?.candidates ?? [], status: "auto", checks: detected ? evaluate(ctx, detected).checks : [] };
 }
 const results = candidates.map(el => evaluate(ctx, el)), agree = results.filter(r => r.status === "agree").sort((a, b) => b.sat - a.sat);
 if (agree.length) return { selected, detected: agree[0].element, candidates: agree.map(r => r.element), status: "agree", checks: agree[0].checks };
 const best = [...results].sort((a, b) => a.vio - b.vio || b.sat - a.sat)[0];
 if (results.every(r => r.status === "conflict")) {
  const m = metricsOnly(ctx);
  return { selected, detected: m?.element ?? null, candidates: m?.candidates ?? [], status: "conflict", checks: best?.checks ?? [] };
 }
 return { selected, detected: null, candidates: [], status: "unverified", checks: best?.checks ?? [] };
}
/**
 * Hip against the knee at the bottom, torso lengths. The net puts the hip point above the real joint: in squats the coach
 * confirmed as parallel it reads -0.13…-0.23 (one athlete from the side, ten repetitions). A full squat puts the joint clearly
 * below the knee, about .17 lower than parallel; no clip with a full squat was available to check it.
 */
/** Working limits: no source gives a number for any of them (docs/knowledge/decisions.md). */
const PARALLEL = -.25, SHALLOW = -.4, FULL = 0;
const JOINTS = ["leftKnee", "rightKnee", "leftHip", "rightHip", "leftElbow", "rightElbow", "leftShoulder", "rightShoulder"];
/** The set alone, without walking to the bar and back: everything about the exercise is measured inside it. */
function theSet(c: SportContext) {
 const driver = c.profile.exercises.find(e => e.id === c.exercise)?.driver ?? null, posture = metricById(c.metrics, "trunk")?.series, inverted = c.profile.exercises.find(e => e.id === c.exercise)?.inverted;
 const signals = (ids: string[]) => ids.flatMap(id => { const m = metricById(c.metrics, id); return m ? [{ id, series: m.series }] : []; });
 const any = workingSet(signals(JOINTS), c.body.times, inverted, posture), own = driver && DRIVER_GROUPS[driver] ? workingSet(signals(DRIVER_GROUPS[driver]), c.body.times, inverted, posture) : null;
 // The joint of the chosen exercise, unless another one shows clearly more of the set (crunches: the hip barely moves).
 const set = own && (!any || own.cycles.length >= .9 * any.cycles.length) ? own : any;
 const side = (id: string) => metricById(c.metrics, id)?.series ?? [];
 if (set) set.cycles = trimEdges(set.cycles, ["left", "right"].map(j => ({ knee: side(j + "Knee"), hip: side(j + "Hip") })), c.body.times);
 if (!set || set.cycles.length < 3) return null;
 const [i0, i1] = span(c.body.times, set.cycles[0].start, set.cycles[set.cycles.length - 1].end), cut = <T>(v: T[]) => v.slice(i0, i1);
 const body: Body = { ...c.body, times: cut(c.body.times), raw: cut(c.body.raw), pts: cut(c.body.pts), present: cut(c.body.present) };
 return { set, context: { ...c, body, metrics: metricsFor(body, c.metrics.map(m => m.id)), view: classifyView(body) } };
}
/**
 * Where a set of six and more falls apart: from some repetition on the movement stays shorter than at the start. Repetitions are
 * compared only with each other, so the camera angle does not matter. A slower pace alone is not a mistake: the set is hard.
 */
export function steadiness(reps: Pick<Rep, "driverMin" | "driverMax" | "duration" | "peak" | "holes">[]): { reps: number; findings: Finding[] } | null {
 const n = reps.length; if (n < 6 || reps.some(r => r.driverMin === null || r.driverMax === null)) return null;
 const seen = reps.map(r => (r.holes ?? 0) <= .05); if (seen.filter(Boolean).length < .7 * n) return null;
 const rom = reps.map(r => r.driverMax! - r.driverMin!), first = Math.max(3, Math.floor(n / 2)), start = rom.slice(0, first).filter((_, i) => seen[i]); if (start.length < 2) return null;
 const base = median(start), pace = median(reps.slice(0, first).map(r => r.duration));
 let from = n; while (from > 3 && seen[from - 1] && rom[from - 1] < .85 * base) from--;
 // One short last repetition counts only when it is clearly unfinished.
 if (n - from === 1 && rom[n - 1] >= .7 * base) from = n;
 const findings: Finding[] = [];
 if (from < n) findings.push({ code: "set_fades", tone: "attention", kind: "info", count: n - from, total: n, time: reps[from].peak, times: reps.slice(from).map(r => r.peak), params: { from: from + 1, loss: Math.round(100 * (1 - median(rom.slice(from)) / base)) } });
 const slow = median(reps.slice(-2).map(r => r.duration)) / pace;
 if (slow >= 1.4) findings.push({ code: "set_slows", tone: "info", kind: "info", time: reps[n - 2].peak, params: { times: Math.round(slow * 10) / 10 } });
 return { reps: from, findings };
}
export function analyzeFitness(whole: SportContext): SportResult {
 const found = theSet(whole), c = found?.context ?? whole, set = found?.set;
 const b = c.body, times = b.times, ex = c.profile.exercises.find(e => e.id === c.exercise) ?? c.profile.exercises[0];
 const { values: s, sag, trunk } = fitnessScalars(b, c.metrics);
 const setMetric = set ? metricById(c.metrics, set.id) : undefined, auto = pickDriver(c.metrics), chosen = set && setMetric ? { group: groupOf(set.id)!, metric: setMetric, rom: set.rom } : ex.driver ? pickDriver(c.metrics, [ex.driver]) : auto;
 if (set) {
  s.startsBent = set.inverted ? 1 : 0;
  // A set may change legs half-way, so the sides are compared inside each repetition.
  const lowest = (id: string, i0: number, i1: number) => { const v = windowValues(hipObs[id], i0, i1); return v.length >= .5 * (i1 - i0) ? percentile(v, .05) : null; };
  const hipObs: Record<string, (number | null)[]> = { leftHip: seriesOf(b, "leftHip").obs, rightHip: seriesOf(b, "rightHip").obs }, sides: number[] = [], steps: number[] = [];
  for (const cy of set.cycles) {
   const [i0, i1] = span(times, cy.start, cy.end), l = lowest("leftHip", i0, i1), r = lowest("rightHip", i0, i1); if (l !== null && r !== null) sides.push(Math.abs(l - r));
   const xs = b.raw.slice(i0, i1).map(p => p[L.lAnkle] && p[L.rAnkle] ? Math.abs(p[L.lAnkle]!.x - p[L.rAnkle]!.x) : null).filter((v): v is number => v !== null); if (b.torso && xs.length >= .5 * (i1 - i0)) steps.push((percentile(xs, .95) - percentile(xs, .05)) / b.torso);
  }
  s.hipAsymmetry = sides.length >= 3 ? median(sides) : null; s.footTravel = steps.length >= 3 ? median(steps) : null;
 }
 if (c.view.kind === "front") s.footSplit = null; // from the front it is the width of the stance
 const info = recognise({ metrics: c.metrics, s, driverGroup: (set ? groupOf(set.id) : auto?.group) ?? null }, ex.id, ex.candidates);
 const exercise = info.detected;
 const inverted = set ? set.inverted : chosen ? ex.inverted ?? inferInverted(chosen.metric.series) : false;
 const cycles = set ? set.cycles : chosen ? detectCycles(chosen.metric.series, times, inverted) : [];
 const group = chosen ? groupOf(chosen.metric.id) : null;
 const obsCache = new Map<string, (number | null)[]>();
 const obsOf = (id: string) => { if (!obsCache.has(id)) obsCache.set(id, seriesOf(b, id).obs); return obsCache.get(id)!; };
 // Per-repetition facts (each complete observed cycle is one assessable unit).
 const reps: Rep[] = cycles.map((cy, index) => {
  const [i0, i1] = span(times, cy.start, cy.end), drv = chosen!.metric.series;
  let ext = -1; for (let i = i0; i < i1; i++) { const v = drv[i]; if (v !== null && (ext < 0 || (inverted ? v > drv[ext]! : v < drv[ext]!))) ext = i; }
  let a = ext, z = ext;
  if (ext >= 0) { const e = drv[ext]!; while (a > i0 && drv[a - 1] !== null && Math.abs(drv[a - 1]! - e) <= PAUSE_TOL) a--; while (z < i1 - 1 && drv[z + 1] !== null && Math.abs(drv[z + 1]! - e) <= PAUSE_TOL) z++; }
  const obsSides = group ? DRIVER_GROUPS[group].map(id => windowValues(obsOf(id), i0, i1)) : [];
  const full = obsSides.length === 2 && obsSides.every(v => v.length >= .6 * (i1 - i0));
  const extremeOf = (v: number[]) => inverted ? Math.max(...v) : Math.min(...v);
  const elbows = ["leftElbow", "rightElbow"].map(id => windowValues(obsOf(id), i0, i1)).filter(v => v.length >= .6 * (i1 - i0));
  const horizontalShare = windowValues(trunk.full, i0, i1).filter(v => v > HORIZONTAL).length / Math.max(1, i1 - i0);
  const sagW = windowValues(sag.obs, i0, i1), trunkW = windowValues(trunk.obs, i0, i1), drvW = windowValues(drv, i0, i1);
  return {
   index: index + 1, start: cy.start, end: cy.end, peak: cy.peak, duration: cy.end - cy.start,
   toward: ext >= 0 ? times[a] - cy.start : null, pause: ext >= 0 ? times[z] - times[a] : null, away: ext >= 0 ? cy.end - times[z] : null,
   // A hole at the turning point hides how far the joint went.
   holes: 1 - drvW.length / Math.max(1, i1 - i0),
   driverMin: drvW.length ? Math.min(...drvW) : null, driverMax: drvW.length ? Math.max(...drvW) : null,
   asymmetry: full && c.view.kind === "front" ? Math.abs(extremeOf(obsSides[0]) - extremeOf(obsSides[1])) : null,
   hipSag: horizontalShare >= .5 && sagW.length >= 2 ? percentile(sagW, .98) : null,
   elbowMin: elbows.length ? Math.min(...elbows.flat()) : null, elbowMax: elbows.length ? Math.max(...elbows.flat()) : null,
   trunkMax: trunkW.length ? Math.max(...trunkW) : null
  };
 });
 const findings: (Finding | null)[] = [];
 const hits = (pick: (r: Rep) => number | null, test: (v: number) => boolean): Hit[] => reps.filter(r => pick(r) !== null && test(pick(r)!)).map(r => ({ time: r.peak, value: pick(r)! }));
 const measured = (pick: (r: Rep) => number | null) => reps.filter(r => pick(r) !== null).length;
 const prone = exercise ? PRONE.has(exercise) : (s.bodyHorizontal ?? 0) > .5 && (s.proneSupport ?? 0) > .5;
 if (prone && reps.length) {
  const bad = hits(r => r.hipSag, v => v > .15), total = measured(r => r.hipSag);
  findings.push(systematicFault("hip_sag", 3, bad, total, { worst: Math.round(Math.max(0, ...bad.map(h => h.value)) * 100) / 100 }) ?? consistentStrength("body_line_held", hits(r => r.hipSag, v => Math.abs(v) <= .08), total));
 } else if (prone && (s.hold ?? 0) >= 2 && s.holdStart !== null) {
  const [i0, i1] = span(times, s.holdStart!, s.holdEnd!), w = windowValues(sag.obs, i0, i1);
  if (w.length >= 4) {
   const share = w.filter(v => v > .15).length / w.length, ok = w.filter(v => Math.abs(v) <= .08).length / w.length;
   if (share >= .3) findings.push({ code: "hip_sag_hold", tone: "attention", kind: "fault", severity: 3, count: 1, total: 1, time: s.holdStart!, params: { share: Math.round(share * 100) } });
   else if (ok >= .7) findings.push({ code: "body_line_held_hold", tone: "good", kind: "strength", count: 1, total: 1, time: s.holdStart! });
  }
 }
 if (!(exercise && ASYMMETRIC.has(exercise)) && c.view.kind === "front" && reps.length) {
  const total = measured(r => r.asymmetry), bad = hits(r => r.asymmetry, v => v > 20);
  findings.push(observed(systematicFault("asymmetry", 1, bad, total, { worst: Math.round(Math.max(0, ...bad.map(h => h.value))) })) ?? consistentStrength("symmetric", hits(r => r.asymmetry, v => v <= 10), total));
 }
 const armExercise = exercise ? ARM_ROM.has(exercise) : ARM_GROUPS.has(ex.id);
 if (armExercise && reps.length && (group === "elbow" || group === "shoulder")) {
  const total = reps.filter(r => r.elbowMax !== null && r.elbowMin !== null).length;
  const partial = hits(r => r.elbowMax, v => v <= 135);
  // A straight arm means two things. In pulls and curls the muscle is stretched there, and that part is worth keeping; in presses
  // it is shortened, so a press that stops earlier is a fact, not a mistake.
  const params = { typical: Math.round(median(partial.map(h => h.value).concat(partial.length ? [] : [0]))) }, press = exercise ? PRESSES.has(exercise) : PRESS_GROUPS.has(ex.id);
  findings.push((press ? observed(systematicFault("press_not_locked", 1, partial, total, params)) : systematicFault("arms_not_stretched", 1, partial, total, params)) ??
   consistentStrength("full_elbow_rom", reps.filter(r => r.elbowMin !== null && r.elbowMax !== null && (press || r.elbowMin < 70) && r.elbowMax > 150).map(r => ({ time: r.peak, value: r.elbowMax! })), total));
 }
 // Squats only: the hip joint at the height of the knee or lower at the bottom. Heights are true from any side with a level camera.
 const sides = [[L.lHip, L.lKnee], [L.rHip, L.rKnee]].map(([h, k]) => pairOf(b, p => { const H = p(h), K = p(k); return H && K && b.torso ? (H.y - K.y) / b.torso : null; }).full).sort((x, y) => coverage(y) - coverage(x)), depth = sides[0], squats = ex.id === "squat" || ex.id === "squat_full" || exercise === "squat", bottoms: Hit[] = squats ? cycles.flatMap(cy => { const value = depth.reduce<number | null>((m, v, i) => v !== null && b.times[i] >= cy.start && b.times[i] <= cy.end ? Math.max(m ?? -9, v) : m, null); return value === null ? [] : [{ time: cy.peak, value }]; }) : [];
 const share = (from: number) => bottoms.length >= 3 ? 100 * bottoms.filter(h => h.value >= from).length / bottoms.length : null;
 // The full squat is an exercise of its own: chosen by hand, or every repetition goes that deep.
 const fullSquat = ex.id === "squat_full" || ex.id === "auto" && share(FULL) === 100, deep = fullSquat ? null : share(PARALLEL), full = fullSquat ? share(FULL) : null;
 if (fullSquat && info.detected === "squat") info.detected = "squat_full";
 if (deep !== null) {
  const high = bottoms.filter(h => h.value < SHALLOW);
  // Shallower than parallel is a mistake only against a depth the person has chosen.
  findings.push((ex.id === "squat" ? systematicFault("shallow_squat", 2, high, bottoms.length) : observed(systematicFault("squat_above_parallel", 1, high, bottoms.length))) ?? consistentStrength("squat_depth", bottoms.filter(h => h.value >= PARALLEL), bottoms.length));
 }
 if (full !== null) findings.push(systematicFault("not_full_squat", 2, bottoms.filter(h => h.value < FULL), bottoms.length) ?? consistentStrength("full_squat", bottoms.filter(h => h.value >= FULL), bottoms.length));
 // Exercise identification (deterministic predicates; never a guess when ambiguous).
 if (info.status === "agree" && info.detected) findings.push({ code: "exercise_confirmed", tone: "good", kind: "info", params: { exercise: info.detected } });
 else if (info.status === "conflict") findings.push({ code: "exercise_conflict", tone: "attention", kind: "info", params: { selected: ex.id, detected: info.detected ?? "", candidates: info.candidates.join(", ") } });
 else if (info.detected) findings.push({ code: "exercise_detected", tone: "info", kind: "info", params: { exercise: info.detected } });
 else if (info.candidates.length > 1) findings.push({ code: "exercise_ambiguous", tone: "info", kind: "info", params: { candidates: info.candidates.join(", ") } });
 const steady = steadiness(reps); if (steady) findings.push(...steady.findings);
 if (chosen && cycles.length) {
  findings.push({ code: "cycles", tone: "info", kind: "quality", time: cycles[0].peak, params: { count: cycles.length, metric: chosen.metric.id, median: Math.round(median(cycles.map(x => x.end - x.start)) * 100) / 100 } });
  if (cycles.length >= 3) { const d = cycles.map(x => x.end - x.start); if (percentile(d, .9) / Math.max(.1, percentile(d, .1)) > 1.5) findings.push({ code: "tempo_varies", tone: "attention", kind: "info", time: cycles[cycles.length - 1].peak }); }
 } else if (ex.driver || auto) findings.push({ code: "no_cycles", tone: "info", kind: "info" });
 if (!cycles.length && (s.hold ?? 0) < 2 && !findings.some(f => f?.code === "no_cycles" || f?.code === "hold")) findings.push({ code: "no_cycles", tone: "info", kind: "info" });
 if ((s.hold ?? 0) >= 2 && !reps.length) findings.push({ code: "hold", tone: "info", kind: "info", time: s.holdStart ?? undefined, params: { seconds: Math.round(s.hold! * 10) / 10 } });
 if (exercise && SIDE_VIEW.has(exercise) && c.view.kind === "front") findings.push({ code: "view_side_needed", tone: "attention", kind: "quality", params: { exercise } });
 if (c.view.kind === "side" && reps.length && !(exercise && ASYMMETRIC.has(exercise))) findings.push({ code: "view_front_for_symmetry", tone: "info", kind: "quality" });
 const sets = c.segments.filter(sg => sg.kind === "active").map(sg => ({ ...sg, reps: cycles.filter(cy => cy.start >= sg.start - .2 && cy.end <= sg.end + .2).length }));
 if (sets.filter(x => x.reps).length >= 2) findings.push({ code: "sets", tone: "info", kind: "info", time: sets[0].start, params: { count: sets.length, reps: sets.map(x => x.reps).join(" / ") } });
 const med = (pick: (r: Rep) => number | null) => { const v = reps.map(pick).filter((x): x is number => x !== null); return v.length ? median(v) : null; };
 const scalars: Scalar[] = [
  scalar("reps", cycles.length, "count", 0, chosen ? {} : { value: null, reason: "no_driver" }), scalar("deepReps", deep, "pct", 0), scalar("fullReps", full, "pct", 0), scalar("steadyReps", steady?.reps ?? null, "count", 0),
  scalar("cycleTime", med(r => r.duration), "s", 2), scalar("towardTime", med(r => r.toward), "s", 2), scalar("pauseTime", med(r => r.pause), "s", 2), scalar("awayTime", med(r => r.away), "s", 2),
  scalar("hold", (s.hold ?? 0) >= 1 && !set ? s.hold : null, "s", 1), scalar("trunkLean", s.trunkLean, "deg", 0), scalar("trunkRange", s.trunkRange, "deg", 0),
  scalar("hipDepth", s.hipDepth, "torso", 2), scalar("hipSag", s.hipSag, "torso", 2),
  scalar("lrAsymmetry", reps.length && c.view.kind === "front" ? med(r => r.asymmetry) : null, "deg", 0), scalar("hipAsymmetry", s.hipAsymmetry, "deg", 0),
  scalar("stanceWidth", s.stanceWidth, "ratio", 2), scalar("footSplit", s.footSplit, "torso", 2), scalar("handsOverhead", s.handsOverhead, "torso", 2),
  scalar("bodyHorizontal", s.bodyHorizontal === null ? null : s.bodyHorizontal * 100, "pct", 0), scalar("proneSupport", s.proneSupport === null ? null : s.proneSupport * 100, "pct", 0), scalar("wristTravel", s.wristTravel, "torso", 2)
 ];
 return { scalars, findings: rank(findings), cycles, driver: chosen?.metric.id ?? null, exerciseInfo: info, reps, segments: sets };
}
