import type { Cycle } from "../types.ts";
import { median, median3, smoothTime } from "./stats.ts";
/**
 * Finds the set in a gym video: a row of alike swings of one joint. People walk to the bar, bend down for the dumbbells and come
 * back to stop the camera; those movements are larger than the repetitions, so the range of the whole video says nothing.
 */
export type WorkingSet = { id: string; inverted: boolean; cycles: Cycle[]; rom: number; /** Seconds of alike work, less for uneven work. */ score: number };
type Swing = { at: number; from: number; to: number; value: number; depth: number };
const LEVELS = [90, 65, 45, 32, 22, 15, 10], MIN_ROM = 25, MIN_REP_S = .5, MAX_HOLE_S = 1.3, SMOOTH_S = .12;
/** Extremes of a curve where every swing is at least `level` high: indices, alternating. */
function turns(v: number[], level: number): { i: number; high: boolean }[] {
 const out: { i: number; high: boolean }[] = []; let hi = 0, lo = 0, up: boolean | null = null;
 for (let i = 1; i < v.length; i++) {
  if (v[i] > v[hi]) hi = i; if (v[i] < v[lo]) lo = i;
  if (up !== false && v[hi] - v[i] >= level) { out.push({ i: hi, high: true }); up = false; lo = i; }
  else if (up !== true && v[i] - v[lo] >= level) { out.push({ i: lo, high: false }); up = true; hi = i; }
 }
 if (up !== null) out.push({ i: up ? hi : lo, high: up });
 return out;
}
const spread = (v: number[]) => { const m = median(v); return m > 0 ? median(v.map(x => Math.abs(x - m))) / m : 1; };
/** The rows of alike swings around one of them, pauses between sets allowed. */
function alike(swings: Swing[], seed: Swing, times: number[]): Swing[][] {
 const near = swings.map(s => ({ ...s })).filter(s => Math.abs(s.value - seed.value) <= .35 * seed.depth && s.depth >= .55 * seed.depth && s.depth <= 1.6 * seed.depth);
 // The net jumps for a moment in the middle of a repetition: two halves too close to each other are one.
 if (near.length >= 5) { const usual = median(near.slice(1).map((s, i) => times[s.at] - times[near[i].at])); for (let i = near.length - 1; i > 0; i--) if (times[near[i].at] - times[near[i - 1].at] < .5 * usual) { near[i - 1].to = Math.max(near[i - 1].to, near[i].to); near.splice(i, 1); } }
 if (near.length < 3) return [];
 const gaps = near.slice(1).map((s, i) => times[s.at] - times[near[i].at]), usual = median(gaps), rows: Swing[][] = [[near[0]]];
 near.slice(1).forEach((s, i) => { if (gaps[i] > Math.max(2.2 * usual, usual + 1.2)) rows.push([s]); else rows[rows.length - 1].push(s); });
 return rows.filter(r => r.length >= 3);
}
function inSignal(id: string, series: (number | null)[], allTimes: number[], prefer: boolean | undefined): WorkingSet | null {
 const smooth = smoothTime(median3(series), allTimes, SMOOTH_S), index: number[] = [];
 smooth.forEach((v, i) => { if (v !== null && Number.isFinite(v) && series[i] !== null) index.push(i); });
 if (index.length < 8) return null;
 const raw = index.map(i => smooth[i]!), times = index.map(i => allTimes[i]);
 const found: WorkingSet[] = [];
 for (const inverted of prefer ? [true, false] : [false, true]) {
  let best: WorkingSet | null = null;
  const v = inverted ? raw.map(x => -x) : raw;
  for (const level of LEVELS) {
   const t = turns(v, level), swings: Swing[] = [];
   for (let k = 1; k < t.length - 1; k++) {
    if (t[k].high) continue;
    const at = t[k].i, l = t[k - 1].i, r = t[k + 1].i, depth = Math.min(v[l], v[r]) - v[at]; if (depth < level) continue;
    // The repetition begins where the joint leaves the resting position, not where it was resting before.
    let from = at, to = at; const rest = v[at] + .85 * depth;
    while (from > l && v[from] < rest) from--; while (to < r && v[to] < rest) to++;
    let hole = 0; for (let i = from + 1; i <= to; i++) hole = Math.max(hole, times[i] - times[i - 1]);
    if (hole <= MAX_HOLE_S && times[to] - times[from] >= MIN_REP_S) swings.push({ at, from, to, value: v[at], depth });
   }
   for (const seed of swings) {
    const span = times[seed.to] - times[seed.from], rows = alike(swings.filter(s => { const d = times[s.to] - times[s.from]; return d >= .5 * span && d <= 2 * span; }), seed, times), all = rows.flat(); if (!all.length) continue;
    const rom = median(all.map(s => s.depth)), gaps = rows.flatMap(r => r.slice(1).map((s, i) => times[s.at] - times[r[i].at])), uneven = spread(gaps) + spread(all.map(s => s.depth)) + spread(all.map(s => times[s.to] - times[s.from]));
    // Other large swings in between: that is walking about, not a set.
    const inside = rows.reduce((n, r) => n + swings.filter(q => q.depth >= .4 * rom && q.at >= r[0].at && q.at <= r[r.length - 1].at).length, 0); if (inside > 1.35 * all.length) continue;
    // A small movement counts as an exercise only when it goes on and on evenly.
    if (rom < MIN_ROM && (all.length < 5 || uneven > .35) || uneven > (all.length < 9 ? .35 : .6)) continue;
    // Three or four alike swings also happen by chance: a short set must repeat the depth closely; the pace may drop at the end.
    if (all.length < 7 && (uneven > .3 || all.some(s => Math.abs(s.depth - rom) > .15 * rom || Math.abs(s.value - median(all.map(q => q.value))) > .12 * rom))) continue;
    const usual = median(all.map(s => times[s.to] - times[s.from])), worked = all.reduce((a, s) => a + Math.min(1.3 * usual, times[s.to] - times[s.from]), 0), score = worked * (1 - uneven) ** 2 * (rom / (rom + 20)) * Math.sqrt(Math.min(1, all.length / 8));
   if (!best || score > best.score * 1.02) best = { id, inverted, rom, score, cycles: all.map(s => ({ start: times[s.from], peak: times[s.at], end: times[s.to] })) };
   }
  }
  if (best) found.push(best);
 }
 if (found.length < 2) return found[0] ?? null;
 // Down and up, or up and down? Counted the wrong way, the set takes the preparation for one more repetition: longer than the rest.
 const [a, b] = found; if (a.score > 1.6 * b.score) return a; if (b.score > 1.6 * a.score) return b;
 const loose = (w: WorkingSet) => { const d = w.cycles.map(c => c.end - c.start), usual = median(d); return [d[0], d[d.length - 1]].filter(x => x > 1.35 * usual).length; };
 const la = loose(a), lb = loose(b), na = a.cycles.length - la, nb = b.cycles.length - lb;
 return nb > na || nb === na && lb < la ? b : a;
}
/**
 * Steps to the bar bend a knee as far as a squat, but the hip does not go with it. So the first and the last repetitions must
 * have a leg (knee and hip together) like a leg of the others; which leg does not matter, a set may change legs half-way.
 */
export function trimEdges(cycles: Cycle[], legs: { knee: (number | null)[]; hip: (number | null)[] }[], times: number[]): Cycle[] {
 if (cycles.length < 5) return cycles;
 const looks = cycles.map(c => { const i = times.indexOf(c.peak); return legs.flatMap(l => { const k = l.knee[i] ?? null, h = l.hip[i] ?? null; return k === null || h === null ? [] : [[k, h]]; }); });
 const apart = (a: number[][], b: number[][]) => Math.min(...a.flatMap(p => b.map(q => (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1])) / 2)));
 const odd = looks.map((x, i) => { const others = looks.filter((y, k) => k !== i && y.length); return x.length > 0 && others.length >= .5 * cycles.length && median(others.map(y => apart(x, y))) > 28; });
 // A step is rarely the only one: what lies outside an odd one near the edge goes with it.
 const near = Math.min(3, Math.floor(cycles.length / 4)), head = odd.slice(0, near).lastIndexOf(true) + 1, tail = odd.slice(cycles.length - near).indexOf(true), a = head, z = tail < 0 ? cycles.length : cycles.length - near + tail;
 if (z - a < 3) return cycles;
 return cycles.slice(a, z);
}
/**
 * `signals` are tried one by one; both sides together too, because in profile the net swaps the far and the near leg.
 * `posture` (trunk) tells a repetition from bending down for the weights.
 */
export function workingSet(signals: { id: string; series: (number | null)[] }[], times: number[], inverted?: boolean, posture?: (number | null)[]): WorkingSet | null {
 const pairs = signals.filter(s => s.id.startsWith("left")).flatMap(l => { const r = signals.find(s => s.id === l.id.replace("left", "right")); return r ? [{ l, r }] : []; });
 const both = pairs.map(({ l, r }) => ({ id: l.id, series: l.series.map((v, i) => v !== null && r.series[i] !== null ? (v + r.series[i]!) / 2 : null) }));
 const best = [...signals, ...both].map(s => inSignal(s.id, s.series, times, inverted)).reduce<WorkingSet | null>((a, b) => b && (!a || b.score > a.score) ? b : a, null);
 if (!best || !posture) return best;
 const at = best.cycles.map(c => { const i = times.indexOf(c.peak); return posture[i] ?? null; }), seen = at.filter((v): v is number => v !== null); if (seen.length < 3) return best;
 const usual = median(seen); return { ...best, cycles: best.cycles.filter((_, i) => at[i] === null || Math.abs(at[i]! - usual) <= 30) };
}
