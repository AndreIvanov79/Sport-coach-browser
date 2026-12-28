import { steadyBody } from "../core/steady.ts";
import type { Cycle, Finding, Scalar, Strike } from "../types.ts";
import type { Body } from "../core/body.ts";
import type { SportContext, SportResult } from "../core/findings.ts";
import { L } from "../core/landmarks.ts";
import { derivative, median, median3, percentile, smoothTime } from "../core/stats.ts";
import { wrap180 } from "../core/geometry.ts";
import { consistentStrength, rank, scalar, systematicFault } from "../core/findings.ts";
import { metricById, pairOf, span, windowValues } from "./common.ts";
import { fitnessScalars } from "./fitness.ts";
import { ELBOW_CLOSED, ELBOW_OPEN, elbowFrom, GUARD_DOWN, GUARD_UP, guardFrom, HAND_LOW } from "../guard/verdict.ts";
import type { HookLook } from "../types.ts";
import { buildBody } from "../core/body.ts";
import { dodges } from "./defense.ts";
import { armTrack, combinations, isClear, leadSide, punchEvents, punchKind, type PunchEv } from "./punches.ts";
// Port of qwen36 boxing_metrics / boxing_findings thresholds (coach heuristics, not a rulebook).
/** Wrist from the nose, without the close look; with it the knuckles are measured (guard/verdict.ts). */
const WRIST_DROP = -.30, WRIST_OK = -.25;
/** Elbow, degrees: from here the arm counts as straight. */
export const FULL_EXT = 150;
const STRONG_ROT = 60, STANCE_NARROW = .8, STANCE_WIDE = 2;
/** A standing knee that opens by this much clearly works; what the net shakes by itself stays below 15. */
const KICK_LIFT = .65, SUPPORT_DRIVE = 20, KNEE_MAX_SPEED = 900;
// Conclusions need this many clearly seen strikes; a percentage for progress needs more.
const MIN_CLEAR = 3, MIN_FOR_SHARE = 5, MAX_MOMENTS = 3;
// Hands between the punches: looked at five times a second; at least 2.4 s of a hand, low in a third of them.
/** Seconds of a round worth comparing, and the drop in trunk lengths worth a word. */
const TIRE_ROUND = 60, TIRE = .1;
const MIN_HANDS = 12, HANDS_LOW = .3, HANDS_KEPT = .1;
// 24-25 fps sources (common for phones and broadcast) still resolve a strike extension over 3+ frames.
const MAX_ROT = 300, MIN_VELOCITY_FPS = 20;
type Ev = { peak: number; start: number };
/** Extension events: rise >= minRise within maxRise s to a peak >= minPeak, followed by a retraction (strike-like, not arm raising). */
export function extensionEvents(series: (number | null)[], times: number[], minRise = 35, minPeak = 120, maxRise = .5, minGap = .25): Ev[] {
 const v = median3(series), out: Ev[] = [];
 for (let i = 1; i < v.length - 1; i++) {
  const x = v[i]; if (x === null || x < minPeak) continue;
  if ((v[i - 1] !== null && v[i - 1]! > x) || (v[i + 1] !== null && v[i + 1]! > x)) continue;
  let lo = i, j = i; while (j > 0 && v[j - 1] !== null && times[i] - times[j - 1] <= maxRise) { j--; if (v[j]! < v[lo]!) lo = j; }
  if (x - v[lo]! < minRise) continue;
  let drop = false; for (let k = i + 1; k < v.length && times[k] - times[i] <= .7; k++) { if (v[k] === null) break; if (x - v[k]! >= 20) { drop = true; break; } }
  if (!drop && i < v.length - 2) continue;
  const prev = out[out.length - 1];
  if (prev && times[i] - times[prev.peak] < minGap) { if (x > v[prev.peak]!) out[out.length - 1] = { peak: i, start: lo }; continue; }
  out.push({ peak: i, start: lo });
 }
 return out;
}
/** qwen36 _rotation_extent_deg: net rotation range of a body line with deadband and glitch rejection. */
export function rotationExtent(angles: (number | null)[], times: number[], deadband = 15, glitch = 800): number | null {
 let cum = 0, lo = 0, hi = 0, n = 0;
 for (let i = 1; i < angles.length; i++) {
  const a = angles[i - 1], b = angles[i], dt = times[i] - times[i - 1]; if (a === null || b === null || !(dt > 0)) continue;
  n++; const d = wrap180(b - a), rate = Math.abs(d) / dt; if (rate < deadband || rate > glitch) continue;
  cum += d; lo = Math.min(lo, cum); hi = Math.max(hi, cum);
 }
 return n >= 2 ? hi - lo : null;
}
/** Punches of one arm. Facing the camera the hand barely travels across the picture, so there the elbow rule still helps. */
export function armPunches(b: Body, side: "l" | "r", elbow: (number | null)[], front: boolean, track = armTrack(b, side), hooks: HookLook[] = []) {
 const found = punchEvents(b, side, track);
 if (front) for (const e of extensionEvents(elbow, b.times)) if (!found.some(p => Math.abs(b.times[p.peak] - b.times[e.peak]) < .3)) found.push({ ...e, end: Math.min(b.times.length - 1, e.peak + 1), side });
 // The close look at the arms names the hook, also one that the rule above missed: a bent arm never straightens.
 for (const h of hooks) if (h.side === side) {
  const near = (p: PunchEv) => Math.abs(b.times[p.peak] - h.time), same = found.filter(p => near(p) <= .25);
  // Facing the camera the forearm points at it and every angle looks sharp.
  const strike = h.backfist ? "backfist" : h.elbow ? "elbow" : h.hook && (front || !h.sharp) ? "hook" : null;
  if (strike) {
   const at = b.times.reduce((m, x, i) => Math.abs(x - h.time) < Math.abs(b.times[m] - h.time) ? i : m, 0); if (Math.abs(b.times[at] - h.time) > .2) continue;
   for (const p of same) found.splice(found.indexOf(p), 1);
   found.push({ peak: at, start: Math.max(0, at - 3), end: Math.min(b.times.length - 1, at + 3), side, shape: strike });
  } else for (const p of same) p.shape = null; // some of the signs: neither a hook nor a straight punch by name
 }
 return found.sort((x, y) => x.peak - y.peak);
}
function lineAngle(b: Body, a: number, c: number) {
 return pairOf(b, p => { const A = p(a), C = p(c); if (!A || !C || !b.torso) return null; const dx = C.x - A.x, dy = C.y - A.y; return Math.hypot(dx, dy) < .25 * b.torso ? null : Math.atan2(dy, dx) * 180 / Math.PI; });
}
/**
 * The part the standing leg takes in a kick: it bends a little under the body and straightens on the way to the contact.
 * Not a judgement: a kick from a straight leg is no mistake. Checked on 35 kicks of trained fighters: about 25-55 degrees in
 * single kicks from the stance, 3-15 in a series thrown from one spot and in lead leg front kicks.
 */
export function supportDrive(knee: (number | null)[], times: number[], at: number): number | null {
 const [a, z] = span(times, at - .8, at + .1), v = median3(knee).slice(a, z), ts = times.slice(a, z), seen = v.filter(x => x !== null).length;
 if (v.length < 6 || seen < .8 * v.length || ts[ts.length - 1] - ts[0] < .5) return null;
 // The net sometimes swaps the legs: a knee that jumps faster than any knee moves belongs to the other leg.
 for (let i = 1; i < v.length; i++) if (v[i] !== null && v[i - 1] !== null && Math.abs(v[i]! - v[i - 1]!) / (ts[i] - ts[i - 1]) > KNEE_MAX_SPEED) return null;
 let lo = -1; v.forEach((x, i) => { if (x !== null && ts[i] <= at - .1 && (lo < 0 || x < v[lo]!)) lo = i; }); if (lo < 0) return null;
 return Math.max(0, Math.max(...v.slice(lo).filter((x): x is number => x !== null)) - v[lo]!);
}
/** The toes of the standing foot point to one side before the kick and to the other at the contact. */
function supportTurn(b: Body, side: "l" | "r", at: number): boolean {
 const heel = side === "l" ? L.rHeel : L.lHeel, toe = side === "l" ? L.rFoot : L.lFoot, t = b.torso; if (!t) return false;
 const look = (from: number, to: number) => { const [a, z] = span(b.times, from, to), v = b.pts.slice(a, z).flatMap(p => p[heel] && p[toe] ? [(p[toe]!.x - p[heel]!.x) / t] : []); return v.length >= 3 ? median(v) : 0; };
 const before = look(at - .9, at - .6), after = look(at - .1, at + .1);
 return before * after < 0 && Math.min(Math.abs(before), Math.abs(after)) >= .1;
}
/** How much lower (hundredths of the trunk) a hand rests in the last third of a round than in the first; null when it is not clearly lower. */
export function handTires(seen: { time: number; y: number }[], duration: number): number | null {
 if (duration < TIRE_ROUND || !seen.length) return null; const from = seen[0].time, long = seen[seen.length - 1].time - from; if (long < .6 * duration) return null;
 const first = seen.filter(h => h.time <= from + long / 3).map(h => h.y), last = seen.filter(h => h.time >= from + long * 2 / 3).map(h => h.y); if (first.length < MIN_HANDS || last.length < MIN_HANDS) return null;
 const more = median(last) - median(first);
 // The usual spread of the hand's own height must be smaller than the change.
 const spread = median(first.map(y => Math.abs(y - median(first)))); return more >= TIRE && more >= spread ? Math.round(more * 100) : null;
}
/** How high the foot gets in a kick: over the shoulders, between them and the hips, clearly below the hips. Near a border: null. */
export function kickLevel(b: Body, side: "l" | "r", at: number): "high" | "middle" | "low" | null {
 const [a, z] = span(b.times, at - .15, at + .15), k = side === "l" ? L.lAnkle : L.rAnkle;
 const v = b.pts.slice(a, z).flatMap(p => { const f = p[k], sl = p[L.lShoulder], sr = p[L.rShoulder], hl = p[L.lHip], hr = p[L.rHip]; if (!f || !sl || !sr || !hl || !hr) return []; const hip = (hl.y + hr.y) / 2, h = hip - (sl.y + sr.y) / 2; return h > 0 ? [(hip - f.y) / h] : []; });
 if (v.length < 3) return null; const top = Math.max(...v);
 return top >= 1 ? "high" : top > .1 && top < .95 ? "middle" : top < -.2 ? "low" : null;
}
export function analyzeBoxing(c: SportContext): SportResult {
 const b = c.body, t = b.torso, times = b.times, fps = times.length > 1 ? (times.length - 1) / Math.max(.001, times[times.length - 1] - times[0]) : 0;
 const series = (id: string) => metricById(c.metrics, id)?.series ?? times.map(() => null);
 const wristGuard = (k: number) => pairOf(b, p => { const n = p(L.nose), w = p(k); return n && w && t ? (n.y - w.y) / t : null; });
 const guardL = wristGuard(L.lWrist), guardR = wristGuard(L.rWrist);
 const shoulders = lineAngle(b, L.lShoulder, L.rShoulder);
 const ankleY = (k: number) => b.pts.map(r => r[k]?.y ?? null);
 const strikes: Strike[] = [];
 const add = (side: "l" | "r", limb: "arm" | "leg", ev: Ev, src: (number | null)[], clear: boolean, kind?: Strike["kind"] | null) => {
  const tp = times[ev.peak], [w0, w1] = span(times, tp - .1, tp + .1);
  const ext = windowValues(src, ...span(times, tp - (limb === "leg" ? .15 : .1), tp + (limb === "leg" ? .15 : .1)));
  const guardSrc = limb === "arm" ? [side === "l" ? guardR : guardL] : [guardL, guardR];
  const g = guardSrc.map(s => windowValues(s.obs, w0, w1)).filter(v => v.length);
  // In a fast combination the other hand is itself coming back from a punch: that is not a dropped guard.
  const busy = limb === "arm" && punches[side === "l" ? "r" : "l"].some(p => tp >= times[p.start] - .05 && tp <= times[p.end] + .1);
  const guard = busy ? null : limb === "arm" && c.guardLooks ? guardFrom(c.guardLooks, { time: tp, side }) : g.length === guardSrc.length ? Math.min(...g.flat()) : null;
  const [r0, r1] = span(times, tp - .6, tp + .2), rot = rotationExtent(shoulders.full.slice(r0, r1), times.slice(r0, r1));
  const sm = smoothTime(src, times, .04), dv = derivative(sm, times), vel = windowValues(dv, ev.start, ev.peak + 1);
  const otherKnee = side === "l" ? series("rightKnee") : series("leftKnee");
  const sk = limb === "leg" ? windowValues(otherKnee, w0, w1) : [], drive = limb === "leg" ? supportDrive(otherKnee, times, tp) : null;
  // The elbow opens only in a straight punch (and the knee in a kick): in a hook or an uppercut its angle is kept, and a
  // punch without a name may be either.
  const opens = limb === "leg" || kind === "straight";
  strikes.push({ index: 0, time: tp, side, limb, clear, ...(kind ? { kind } : {}), ...(limb === "arm" && c.guardLooks ? { elbow: busy ? null : elbowFrom(c.guardLooks, { time: tp, side }) } : {}),
   extension: opens && ext.length ? Math.max(...ext) : null,
   velocity: opens && fps >= MIN_VELOCITY_FPS && vel.length && Math.max(...vel) > 0 ? Math.max(...vel) : null, guard,
   rotation: rot !== null && rot <= MAX_ROT ? rot : null, standingKnee: sk.length ? median(sk) : null,
   ...(limb === "leg" ? { level: kickLevel(b, side, tp), supportDrive: drive, supportTurn: drive !== null && supportTurn(b, side, tp) } : {}) });
 };
 const tracks = { l: armTrack(b, "l"), r: armTrack(b, "r") }, front = c.view.kind === "front";
 const punches = { l: armPunches(b, "l", series("leftElbow"), front, tracks.l, c.hookLooks), r: armPunches(b, "r", series("rightElbow"), front, tracks.r, c.hookLooks) };
 for (const side of ["l", "r"] as const) {
  const elbow = series(side === "l" ? "leftElbow" : "rightElbow");
  for (const ev of punches[side]) add(side, "arm", ev, elbow, isClear(b, tracks[side], ev), punchKind(tracks[side], ev));
  const knee = series(side === "l" ? "leftKnee" : "rightKnee"), own = ankleY(side === "l" ? L.lAnkle : L.rAnkle), other = ankleY(side === "l" ? L.rAnkle : L.lAnkle);
  for (const ev of extensionEvents(knee, times, 35, 140)) {
   const [r0, r1] = span(times, times[ev.peak] - .1, times[ev.peak] + .1), lift = own.slice(r0, r1).flatMap((y, i) => y !== null && other[r0 + i] !== null ? [other[r0 + i]! - y] : []);
   // A step lifts the foot too, up to .6 of the trunk on the videos checked; kicks start at .7.
   const raised = t && lift.length > 0 && median(lift) > KICK_LIFT * t;
   if (raised && steadyBody(c.samples, times[ev.peak])) add(side, "leg", ev, knee, true);
  }
 }
 // The arms swing during a kick: that is neither a punch nor a guard to judge.
 const kicks = strikes.filter(s => s.limb === "leg");
 for (const s of strikes) if (s.limb === "arm" && kicks.some(k => Math.abs(k.time - s.time) < .5)) s.clear = false;
 strikes.sort((a, z) => a.time - z.time).forEach((s, i) => s.index = i + 1);
 // Stance may change during the video, so the lead hand is decided around each punch.
 const all = [...punches.l, ...punches.r];
 for (const s of strikes) if (s.limb === "arm") {
  const near = all.filter(p => Math.abs(times[p.peak] - s.time) <= 1.5), [w0, w1] = span(times, s.time - 1, s.time + 1), lead = leadSide(b, near, tracks, w0, w1);
  if (lead) s.hand = lead === s.side ? "lead" : "rear";
 }
 combinations(strikes).forEach((q, i) => q.forEach(s => { s.combo = i + 1; }));
 // The detector can miss a strike, so the report never tells how many there were: everything below uses the clearly seen ones.
 const clear = strikes.filter(s => s.clear), arm = clear.filter(s => s.limb === "arm"), leg = clear.filter(s => s.limb === "leg");
 const moments = (f: Finding | null): Finding | null => f && { ...f, times: f.times?.slice(0, MAX_MOMENTS) };
 const findings: (Finding | null)[] = [];
 const H = (list: Strike[], pick: (s: Strike) => number | null, test: (v: number) => boolean) => list.filter(s => pick(s) !== null && test(pick(s)!)).map(s => ({ time: s.time, value: pick(s)! }));
 /** A repeated fault, naming the punch where it happens most ("on jabs the right hand drops"), else strikes in general. */
 const punchOf = (s: Strike) => s.limb === "arm" && s.kind ? (s.kind !== "straight" ? s.kind : s.hand === "lead" ? "jab" : s.hand === "rear" ? "cross" : "") + "." + s.side : "";
 const byPunch = (code: string, severity: number, list: Strike[], pick: (s: Strike) => number | null, bad: (v: number) => boolean): Finding | null => {
  const groups = [...new Set(list.map(punchOf))].filter(k => /^\w/.test(k)).map(k => { const all = list.filter(s => punchOf(s) === k); return { k, n: all.length, hits: H(all, pick, bad) }; })
   .filter(q => q.n >= MIN_CLEAR && q.hits.length >= 2 && q.hits.length / q.n >= .5).sort((x, y) => y.hits.length / y.n - x.hits.length / x.n || y.n - x.n);
  const lead = groups[0], hits = lead?.hits ?? H(list, pick, bad);
  const fault: Finding | null = lead ? { code, tone: "attention", kind: "fault", severity, count: lead.hits.length, total: lead.n, params: { on: lead.k.split(".")[0], hand: lead.k.endsWith(".l") ? "r" : "l" } } : systematicFault(code, severity, hits, list.length);
  if (!fault) return null;
  const worst = [...hits].sort((x, y) => x.value - y.value).slice(0, MAX_MOMENTS).sort((x, y) => x.time - y.time);
  return { ...fault, times: worst.map(h => h.time), time: worst[0].time };
 };
 /** Praise only for a kind of punch most of which could be judged: silence about the hidden ones must not read as "fine". */
 const heldOn = (code: string, list: Strike[], pick: (s: Strike) => number | null, good: (v: number) => boolean): Finding | null => {
  const groups = [...new Set(list.map(punchOf))].filter(k => /^\w/.test(k)).map(k => ({ k, all: arm.filter(s => punchOf(s) === k).length, seen: list.filter(s => punchOf(s) === k) })).map(q => ({ ...q, hits: H(q.seen, pick, good) }))
   .filter(q => q.seen.length >= MIN_CLEAR && q.seen.length >= .6 * q.all && q.hits.length >= .7 * q.seen.length).sort((x, y) => y.hits.length - x.hits.length);
  const g = groups[0]; if (!g) return list.length >= .6 * arm.length ? moments(consistentStrength(code, H(list, pick, good), list.length)) : null;
  return { code, tone: "good", kind: "strength", count: g.hits.length, total: g.seen.length, times: g.hits.slice(0, MAX_MOMENTS).map(h => h.time), time: g.hits[0].time, params: { on: g.k.split(".")[0], hand: g.k.endsWith(".l") ? "r" : "l" } };
 };
 // Arms swing during a kick, so the guard is judged at punches only.
 const guarded = arm.filter(s => s.guard !== null), GUARD_DROP = c.guardLooks ? -GUARD_DOWN : WRIST_DROP, GUARD_OK = c.guardLooks ? -GUARD_UP : WRIST_OK;
 if (guarded.length >= MIN_CLEAR) {
  findings.push(byPunch("guard_drop", 3, guarded, s => s.guard, v => v < GUARD_DROP) ?? heldOn("guard_held", guarded, s => s.guard, v => v >= GUARD_OK));
 } else {
  // Side view: the body hides the other hand, so nothing is said about the guard at the punch.
  if (arm.length >= MIN_CLEAR) findings.push({ code: "guard_unseen", tone: "info", kind: "info" });
  const g = c.handLooks ? undefined : metricById(c.metrics, "guard"), obs = g ? g.series : [];
  const vals = obs.filter((v): v is number => v !== null);
  if (arm.length < MIN_CLEAR && g && g.value !== null && vals.length >= .6 * times.length) {
   const low = vals.filter(v => v < GUARD_DROP).length / vals.length;
   let worst = 0; obs.forEach((v, i) => { const cur = obs[worst]; if (v !== null && (cur === null || v < cur)) worst = i; });
   if (low >= .3) findings.push({ code: "guard_low", tone: "attention", kind: "fault", severity: 3, count: 1, total: 1, time: times[worst], params: { share: Math.round(low * 100) } });
   else if (low <= .1) findings.push({ code: "guard_kept", tone: "good", kind: "strength", count: 1, total: 1 });
  }
 }
 // Between the punches the same rule holds for both hands: the fist belongs at the face.
 const hands = (["l", "r"] as const).map(hand => { const seen = (c.handLooks ?? []).filter(h => h[hand] !== null).map(h => ({ time: h.time, y: h[hand]! })), low = seen.filter(h => h.y >= HAND_LOW); return { hand, seen, low, share: seen.length ? low.length / seen.length : 0 }; })
  .filter(h => h.seen.length >= MIN_HANDS).sort((x, y) => y.share - x.share), lowest = hands[0];
 if (lowest && lowest.share >= HANDS_LOW) {
  const times: number[] = []; for (const h of [...lowest.low].sort((x, y) => y.y - x.y)) if (times.length < MAX_MOMENTS && times.every(q => Math.abs(q - h.time) > 1)) times.push(h.time);
  times.sort((x, y) => x - y);
  findings.push({ code: "guard_low", tone: "attention", kind: "fault", severity: 3, count: 1, total: 1, times, time: times[0], params: { hand: lowest.hand, share: Math.round(100 * lowest.share) } });
 } else if (hands.length === 2 && lowest.share <= HANDS_KEPT) findings.push({ code: "guard_kept", tone: "good", kind: "strength", count: 1, total: 1, params: { hand: "l" } });
 // Tired hands: the same hand hangs lower at the end of the round than at its start. Shown, not judged: it is seen in winners too.
 const tired = hands.map(h => handTires(h.seen, times[times.length - 1] - times[0])).filter((v): v is number => v !== null).sort((x, y) => y - x)[0];
 if (tired !== undefined) findings.push({ code: "hands_tire", tone: "info", kind: "info", params: { more: tired } });
 // The elbow of the guarding arm must cover the belly from uppercuts to the body.
 const elbows = arm.filter(s => s.elbow !== null && s.elbow !== undefined);
 if (elbows.length >= MIN_CLEAR) findings.push(byPunch("elbow_open", 2, elbows, s => s.elbow!, v => v <= ELBOW_OPEN) ?? heldOn("elbow_closed", elbows, s => s.elbow!, v => v >= ELBOW_CLOSED));
 // The standing leg is measured and shown but never a fault: no source was found that a straight one is a mistake.
 const stood = leg.filter(s => typeof s.supportDrive === "number"), driven = stood.filter(s => s.supportDrive! >= SUPPORT_DRIVE);
 if (driven.length >= 2 && driven.length >= .5 * stood.length) findings.push({ code: "support_leg", tone: "good", kind: "strength", count: driven.length, total: stood.length, times: driven.slice(0, MAX_MOMENTS).map(s => s.time), time: driven[0].time, params: { turn: driven.filter(s => s.supportTurn).length >= 2 ? 1 : 0 } });
 if (c.exercise === "straight") { const m = arm.filter(s => s.extension !== null); if (m.length >= MIN_CLEAR) findings.push(moments(systematicFault("incomplete_extension", 2, H(m, s => s.extension, v => v < FULL_EXT), m.length))); }
 const strong = H(clear, s => s.rotation, v => v >= STRONG_ROT);
 if (strong.length >= 2) findings.push({ code: "strong_rotation", tone: "good", kind: "strength", count: strong.length, total: clear.filter(s => s.rotation !== null).length, times: strong.slice(0, MAX_MOMENTS).map(h => h.time), time: strong[0].time, params: { best: Math.round(Math.max(...strong.map(h => h.value))) } });
 const fs = fitnessScalars(b, c.metrics).values, stance = fs.stanceWidth;
 if (stance !== null && stance > STANCE_WIDE) findings.push({ code: "stance_too_wide", tone: "attention", kind: "fault", severity: 1, count: 1, total: 1, params: { ratio: Math.round(stance * 100) / 100 } });
 if (stance !== null && stance < STANCE_NARROW) findings.push({ code: "stance_too_narrow", tone: "attention", kind: "fault", severity: 1, count: 1, total: 1, params: { ratio: Math.round(stance * 100) / 100 } });
 const head = metricById(c.metrics, "headOffset"), headVals = (head?.series ?? []).filter((v): v is number => v !== null).map(Math.abs);
 const headMove = head && head.value !== null && headVals.length ? percentile(headVals, .98) : null;
 // The head leaves the line: found by the whole move, so points seen less surely are enough.
 const side = c.samples.reduce((sum, s) => sum + (s.landmarks.length > 8 ? Math.sign(s.landmarks[L.nose].x - (s.landmarks[L.lEar].x + s.landmarks[L.rEar].x) / 2) : 0), 0);
 const away = dodges(buildBody(c.samples, Math.min(.5, b.threshold)), strikes.filter(s => s.limb === "arm").map(s => s.time), strikes.filter(s => s.limb === "leg").map(s => s.time), Math.sign(side) || 1, front);
 if (away.length >= 2) findings.push({ code: "head_moves", tone: "good", kind: "strength", count: away.length, total: away.length, times: away.slice(0, MAX_MOMENTS).map(d => d.time), time: away[0].time, params: { answer: away.filter(d => d.counter).length >= 2 ? 1 : 0 } });
 else if (!away.length && headMove !== null && c.exercise === "defense" && headMove < .1) findings.push({ code: "head_static", tone: "attention", kind: "info" });
 if (clear.length >= MIN_CLEAR) findings.push({ code: "strikes", tone: "info", kind: "quality" });
 else if (strikes.length) findings.push({ code: "few_clear", tone: "info", kind: "info" });
 else findings.push({ code: "no_strikes", tone: "info", kind: "info" });
 if (fps && fps < MIN_VELOCITY_FPS && arm.length) findings.push({ code: "speed_needs_30fps", tone: "info", kind: "quality" });
 const med = (list: Strike[], pick: (s: Strike) => number | null) => { const v = list.map(pick).filter((x): x is number => x !== null); return v.length ? median(v) : null; };
 const best = (list: Strike[], pick: (s: Strike) => number | null) => { const v = list.map(pick).filter((x): x is number => x !== null); return v.length ? Math.max(...v) : null; };
 const straights = arm.filter(s => s.extension !== null), fastest = straights.filter(s => s.velocity !== null).sort((x, y) => y.velocity! - x.velocity!)[0];
 const scalars: Scalar[] = [
  // Share of clearly seen strikes with the other hand below the chin: comparable between videos, unlike a count.
  scalar("guardDrops", guarded.length >= MIN_FOR_SHARE ? 100 * guarded.filter(s => s.guard! < GUARD_DROP).length / guarded.length : null, "pct", 0, guarded.length >= MIN_FOR_SHARE ? {} : { reason: clear.length >= MIN_FOR_SHARE ? "hidden" : "few" }),
  scalar("elbowOpen", elbows.length >= MIN_FOR_SHARE ? 100 * elbows.filter(s => s.elbow! <= ELBOW_OPEN).length / elbows.length : null, "pct", 0, elbows.length >= MIN_FOR_SHARE ? {} : { reason: clear.length >= MIN_FOR_SHARE ? "hidden" : "few" }),
  scalar("handsLow", lowest ? 100 * lowest.share : null, "pct", 0, lowest ? {} : { reason: "hidden" }),
  // A straight arm stays straight in any projection, so "not to the end" is certain and "to the end" is likely.
  scalar("fullStraights", straights.length >= MIN_CLEAR ? 100 * straights.filter(s => s.extension! >= FULL_EXT).length / straights.length : null, "pct", 0, straights.length >= MIN_CLEAR ? {} : { reason: "straights" }),
  scalar("punchSpeed", fastest?.velocity ?? null, "dps", 0, fps && fps < MIN_VELOCITY_FPS ? { reason: "fps" } : fastest ? { time: fastest.time } : { reason: "straights" }),
  scalar("supportLeg", med(leg, s => s.supportDrive ?? null), "deg", 0, stood.length || !leg.length ? {} : { reason: "support" }),
  scalar("extension", med(straights, s => s.extension), "deg", 0),
  scalar("rotationBest", best(clear, s => s.rotation), "deg", 0), scalar("stanceWidth", stance, "ratio", 2, stance === null ? { reason: "feet" } : {})
 ];
 const cycles: Cycle[] = strikes.map(s => ({ start: Math.max(0, s.time - .25), peak: s.time, end: s.time + .1, side: s.side }));
 return { scalars, findings: rank(findings), cycles, driver: null, strikes, dodges: away };
}
