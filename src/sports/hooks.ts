import type { HookLook, Sample } from "../types.ts";
import { median, percentile } from "../core/stats.ts";
/**
 * The hook, as the coach describes it. No sign is enough alone; they count together, over the whole punch:
 * - the elbow is bent all the way (in a jab or a cross 90° is one moment on the way out, here it is the start, the middle
 *   and the end), so the arm hardly gets longer and stays clearly shorter than a straight arm: compared with the trunk;
 * - the elbow is up at the shoulder's height, the forearm is level (in an uppercut it stands);
 * - the fist comes to the target from the side, not along the line of the arm.
 * The joints come from the close look at the arms (guard/arms.ts): MediaPipe loses the bent arm in exactly these moments.
 * Long, nearly straight swings are not named: in a flat picture they look like a cross.
 */
type XY = readonly [number, number];
/** One frame: shoulder, elbow, wrist of both arms and the hips in pixels; score is the weakest joint of the arm, 0 when a joint is cut off by the edge. */
export type ArmFrame = { t: number; l: { s: XY; e: XY; w: XY; score: number }; r: { s: XY; e: XY; w: XY; score: number }; hips: XY; /** Looked at only to know where the hands rest. */ rest?: boolean; /** The body pass at that moment: the nose, the trunk. */ sample?: Sample };

const LONGEST = .8, GROWS = .35, OPENS = 125, ALONG = .8, ELBOW_LOW = .4, ELBOW_HIGH = -.35, STANDS = .7, ACROSS = .4, SPEED = 2.5, SLOW = 1.5, SCORE = .45, UNSURE = .35, SHORT = .75, COPIED = .15, MIN_JOINT = .25;
/** An elbow sharper than this is no hook: the fist slides past the target (the coach). Real hooks measure 100-118 here, one 67. */
const SHARPEST = 62;
const AWAY = .2, LEAD_IN = .45, AFTER = .2, SHORTEST = .06, REST_AROUND = 2, SAME = .4;
const ramp = (v: number, one: number, zero: number) => Math.max(0, Math.min(1, (v - zero) / (one - zero)));
const len = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const med3 = (v: number[]) => v.map((x, i) => median([v[Math.max(0, i - 1)], x, v[Math.min(v.length - 1, i + 1)]]));

export function findHooks(frames: ArmFrame[]): HookLook[] {
 const n = frames.length; if (n < 8) return [];
 const t = frames.map(f => f.t), found: (HookLook & { value: number })[] = [];
 const trunk = frames.map(f => len([(f.l.s[0] + f.r.s[0]) / 2, (f.l.s[1] + f.r.s[1]) / 2], f.hips));
 // The trunk changes slowly: a jump is a bad frame.
 const T = t.map((x, i) => Math.max(1, median(trunk.filter((_, k) => Math.abs(k - i) <= 7))));
 for (const side of ["l", "r"] as const) {
  const smooth = (j: "s" | "e" | "w") => { const x = med3(frames.map(f => f[side][j][0])), y = med3(frames.map(f => f[side][j][1])); return x.map((v, i) => [v, y[i]] as XY); };
  const S = smooth("s"), E = smooth("e"), W = smooth("w");
  const rel = t.map((_, i) => [(W[i][0] - S[i][0]) / T[i], (W[i][1] - S[i][1]) / T[i]] as XY), reach = rel.map(p => Math.hypot(p[0], p[1]));
  const bend = t.map((_, i) => { const a = [S[i][0] - E[i][0], S[i][1] - E[i][1]], b = [W[i][0] - E[i][0], W[i][1] - E[i][1]]; return Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / Math.max(1e-6, Math.hypot(a[0], a[1]) * Math.hypot(b[0], b[1]))))) * 180 / Math.PI; });
  const low = t.map((_, i) => (E[i][1] - S[i][1]) / T[i]), stands = t.map((_, i) => (E[i][1] - W[i][1]) / Math.max(1e-6, len(E[i], W[i])));
  // Where this fist rests around that time: the middle of the calmer half of its places.
  const resting = frames.map((f, i) => i).filter(i => frames[i].rest || !frames.some(f => f.rest));
  const away = med3(t.map((x, i) => {
   const near = resting.filter(k => Math.abs(t[k] - x) < REST_AROUND); if (near.length < 4) return 0;
   const c: XY = [median(near.map(k => rel[k][0])), median(near.map(k => rel[k][1]))], d = near.map(k => len(rel[k], c)), half = percentile(d, .5), calm = near.filter((_, k) => d[k] <= half);
   return len(rel[i], [median(calm.map(k => rel[k][0])), median(calm.map(k => rel[k][1]))]);
  }));
  for (let i = 1; i < n - 1; i++) {
   if (away[i] < AWAY || away[i] < Math.max(...away.slice(Math.max(0, i - 2), i + 3))) continue;
   let j = i; while (j > 0 && t[i] - t[j - 1] <= LEAD_IN && t[j] - t[j - 1] < .15 && away[j] > .25 * away[i]) j--;
   if (i - j < 2 || t[i] - t[j] < SHORTEST) continue;
   let k = i; while (k + 1 < n && t[k + 1] - t[i] <= AFTER && t[k + 1] - t[k] < .15) k++;
   const way = Array.from({ length: i - j + 1 }, (_, q) => j + q), all = Array.from({ length: k - j + 1 }, (_, q) => j + q), tail = way.slice(-Math.max(3, Math.floor((i - j) / 3) + 1)), last = way.slice(-3);
   if (median(way.map(q => frames[q][side].score)) < MIN_JOINT || way.some(q => frames[q][side].score === 0)) continue;
   // The far arm is hidden and the net has put it on the near one: that is the other arm's punch.
   const copied = last.filter(q => len(frames[q].l.w, frames[q].r.w) < COPIED * T[q] && len(frames[q].l.e, frames[q].r.e) < COPIED * T[q]);
   if (copied.length * 2 > last.length && median(last.map(q => frames[q][side].score)) <= median(last.map(q => frames[q][side === "l" ? "r" : "l"].score))) continue;
   // A camera cut: the whole person jumps.
   if (all.slice(1).some(q => len(frames[q].hips, frames[q - 1].hips) > .5 * T[q] && t[q] - t[q - 1] < .15)) continue;
   const steps = way.slice(1).map(q => len(rel[q], rel[q - 1]) / Math.max(.02, t[q] - t[q - 1])); const speed = percentile(steps, .8); if (speed < SLOW) continue;
   const longest = percentile(all.map(q => reach[q]), .92), grows = longest - Math.min(...way.slice(0, Math.max(2, way.length >> 1)).map(q => reach[q])), opens = percentile(all.map(q => bend[q]), .88);
   const total = len(rel[i], rel[j]), mid = way.reduce((a, b) => Math.abs(len(rel[b], rel[j]) - total / 2) < Math.abs(len(rel[a], rel[j]) - total / 2) ? b : a), along = (reach[i] - reach[mid]) / Math.max(1e-6, len(rel[i], rel[mid]));
   const from = way.find(q => t[i] - t[q] <= .1 + 1e-6) ?? j, back = Math.min(from, Math.max(j, i - 2)), dy = rel[i][1] - rel[back][1], rise = -dy / Math.max(1e-6, len(rel[i], rel[back]));
   const elbow = median(tail.map(q => low[q])), across = Math.max(...way.map(q => rel[q][0])) - Math.min(...way.map(q => rel[q][0]));
   const level = Math.max(ramp(rise, .45, .8), ramp(median(tail.map(q => stands[q])), .45, .85));
   const value = (ramp(longest, .7, 1) + ramp(grows, .2, .55) + ramp(opens, 118, 158) + ramp(along, .4, .95)) / 4 * Math.min(1, .25 + ramp(elbow, .2, .42) * ramp(elbow, -.25, -.45)) * Math.min(1, .2 + level);
   const atEnd = median(last.map(q => low[q])), upright = median(last.map(q => Math.abs(stands[q])));
   const hook = longest < LONGEST && grows < GROWS && opens < OPENS && along < ALONG && atEnd < ELBOW_LOW && atEnd > ELBOW_HIGH && upright < STANDS && across > ACROSS && speed >= SPEED && value >= SCORE;
   // Bent and level, but not every sign: whatever it was, it was not seen to be a straight punch.
   const doubtful = value >= UNSURE || ((longest < SHORT || opens < OPENS) && atEnd < ELBOW_LOW && upright < STANDS && across > ACROSS);
   if (hook || doubtful) found.push({ time: t[i], side, hook, ...(hook && median(last.map(q => bend[q])) < SHARPEST ? { sharp: true } : {}), value });
  }
 }
 // One punch may give several peaks: the surest one stays.
 const out: typeof found = [], elbows = findElbows(frames, T).map(e => { const h = found.find(f => f.hook && f.side === e.side && Math.abs(f.time - e.time) < SAME); return h ? { ...e, hook: true, sharp: true } : e; });
 for (const f of [...found.filter(f => !elbows.some(e => e.side === f.side && Math.abs(e.time - f.time) < SAME))].sort((a, b) => Number(b.hook) - Number(a.hook) || b.value - a.value)) if (!out.some(o => o.side === f.side && Math.abs(o.time - f.time) < SAME)) out.push(f);
 return [...out.map(({ value: _, ...f }) => f), ...elbows].sort((a, b) => a.time - b.time);
}
/**
 * The strike with the elbow, from the side, from below, from above or with a turn: whatever the way, the elbow is bent clearly
 * sharper than 90° and it is the elbow, not the fist, that flies out to the height of the shoulder or over it. Measured on
 * From the front a hook and an uppercut look the same way in a flat picture, so there the name is not given (boxing.ts). Measured on
 * strikes of Muay Thai fighters: 11-77°; at the same place a straight punch has 128-174°, and a hook keeps the elbow lower.
 */
const ELBOW_UP = .1, ELBOW_OUT = .3, ELBOW_RISE = .15, ELBOW_BEND = 75, ELBOW_SEEN = .35;
function findElbows(frames: ArmFrame[], T: number[]): HookLook[] {
 const t = frames.map(f => f.t), out: (HookLook & { rise: number })[] = [];
 for (const side of ["l", "r"] as const) {
  const arm = frames.map(f => f[side]), out3 = (g: (a: typeof arm[number], i: number) => number) => med3(arm.map(g));
  const x = out3((a, i) => (a.e[0] - a.s[0]) / T[i]), y = out3((a, i) => (a.e[1] - a.s[1]) / T[i]);
  const bend = out3(a => { const u = [a.s[0] - a.e[0], a.s[1] - a.e[1]], v = [a.w[0] - a.e[0], a.w[1] - a.e[1]]; return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / Math.max(1e-6, Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]))))) * 180 / Math.PI; });
  for (let i = 1; i < t.length - 1; i++) {
   if (y[i] > ELBOW_UP || Math.abs(x[i]) < ELBOW_OUT || y[i] > Math.min(...y.slice(Math.max(0, i - 2), i + 3))) continue;
   const near = t.flatMap((v, k) => Math.abs(v - t[i]) <= .1 ? [k] : []), before = t.flatMap((v, k) => v < t[i] && t[i] - v <= LEAD_IN ? [k] : []); if (near.length < 3 || before.length < 3) continue;
   const rise = Math.max(...before.map(k => y[k])) - y[i];
   if (rise < ELBOW_RISE || median(near.map(k => bend[k])) > ELBOW_BEND || median(near.map(k => arm[k].score)) < ELBOW_SEEN || near.some(k => arm[k].score === 0)) continue;
   out.push({ time: t[i], side, hook: false, elbow: true, rise });
  }
 }
 const kept: typeof out = [];
 for (const e of [...out].sort((a, b) => b.rise - a.rise)) if (!kept.some(k => Math.abs(k.time - e.time) < SAME && k.side === e.side)) kept.push(e);
 return kept.map(({ rise: _, ...e }) => e);
}
