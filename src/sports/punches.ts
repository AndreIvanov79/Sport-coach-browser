import type { Body } from "../core/body.ts";
import { angle } from "../core/geometry.ts";
import { L } from "../core/landmarks.ts";
import { median, median3 } from "../core/stats.ts";
/**
 * Punches from the hand's travel, not only from the elbow angle.
 *
 * The arm far from the camera is hidden behind the body between punches and appears only for the punch itself, so a rule
 * "bent, then straight, then bent" never sees its start. Here a hidden arm counts as an arm at guard: it is enough that the
 * hand shows up out there quickly and then comes back or hides again. Only observed points are used, never guessed ones.
 */
export type PunchEv = { peak: number; start: number; end: number; side: "l" | "r"; /** Decided from the whole swing; null = looks like a hook, not sure. */ shape?: "hook" | "elbow" | "backfist" | null };
export type ArmTrack = { reach: (number | null)[]; dx: (number | null)[]; dy: (number | null)[]; elbow: (number | null)[]; lift: (number | null)[] };
/** Hand reach (torso lengths). A guard hand sits at .2–.5, a straight punch from the side at .6–1.05. */
const MIN_REACH = .5, MIN_RISE = .2, BACK = .14, OPEN_ELBOW = 105;
const LEAD_IN = .45, LEAD_OUT = .6, MIN_GAP = .2, MIN_SPEED = 1.1;
const ARMS = { l: [L.lShoulder, L.lElbow, L.lWrist], r: [L.rShoulder, L.rElbow, L.rWrist] } as const;
export function armTrack(b: Body, side: "l" | "r"): ArmTrack {
 const [s, e, w] = ARMS[side], t = b.torso, n = b.times.length;
 const out: ArmTrack = { reach: new Array(n).fill(null), dx: new Array(n).fill(null), dy: new Array(n).fill(null), elbow: new Array(n).fill(null), lift: new Array(n).fill(null) };
 if (!t) return out;
 b.raw.forEach((row, i) => {
  const S = row[s], E = row[e], W = row[w]; if (!S || !E || !W) return;
  out.dx[i] = (W.x - S.x) / t; out.dy[i] = (W.y - S.y) / t; out.reach[i] = Math.hypot(W.x - S.x, W.y - S.y) / t;
  out.elbow[i] = angle(S, E, W); out.lift[i] = (E.y - S.y) / t;
 });
 out.reach = median3(out.reach); out.elbow = median3(out.elbow);
 return out;
}
export function punchEvents(b: Body, side: "l" | "r", a = armTrack(b, side)): PunchEv[] {
 const r = a.reach, times = b.times, n = r.length, out: PunchEv[] = [];
 for (let i = 0; i < n; i++) {
  const v = r[i]; if (v === null || v < MIN_REACH) continue;
  let top = true;
  for (let j = i - 1; top && j >= 0 && times[i] - times[j] <= .12; j--) if (r[j] !== null && r[j]! > v) top = false;
  for (let j = i + 1; top && j < n && times[j] - times[i] <= .12; j++) if (r[j] !== null && r[j]! >= v) top = false;
  if (!top || (a.elbow[i] ?? 0) < OPEN_ELBOW) continue;
  // A hand hanging or resting below the chest is not a punch.
  if (a.dy[i] !== null && a.dy[i]! > .45) continue;
  // Way out: the lowest reach shortly before, or the frame where the hidden arm appeared.
  let lo = i, seen = 1, hidden = false;
  for (let j = i - 1; j >= 0 && times[i] - times[j] <= LEAD_IN; j--) {
   if (!b.present[j]) break; if (r[j] === null) { hidden = true; break; }
   seen++; if (r[j]! < r[lo]!) lo = j;
  }
  const rise = v - r[lo]!, dt = times[i] - times[lo];
  const out1 = rise >= MIN_RISE && rise / Math.max(dt, .04) >= MIN_SPEED;
  if (!out1 && !(hidden && times[i] - times[lo] <= .3 && v >= .55)) continue;
  // Way back: retraction, or the arm hides again.
  let hi = i, back = false;
  for (let j = i + 1; j < n && times[j] - times[i] <= LEAD_OUT; j++) {
   if (!b.present[j]) break; if (r[j] === null) { back = j - i >= 2 || seen >= 2; hi = j; break; }
   seen++; hi = j; if (v - r[j]! >= BACK) { back = true; break; }
  }
  if (!back || seen < 2) continue;
  const prev = out[out.length - 1];
  if (prev && times[i] - times[prev.peak] < MIN_GAP) { if (v > r[prev.peak]!) out[out.length - 1] = { peak: i, start: prev.start, end: hi, side }; continue; }
  out.push({ peak: i, start: lo, end: hi, side });
 }
 return out;
}
/**
 * Is the punch seen well enough to judge it? The detector may miss or misread a strike, so conclusions use only those where
 * the whole arm is observed (not filled in) around the peak, the hand is really out and the arm has believable proportions.
 */
export function isClear(b: Body, a: ArmTrack, e: PunchEv): boolean {
 if (e.shape !== undefined) return e.shape !== null; // the close look has seen the whole arm, or was not sure
 const [s, el, w] = ARMS[e.side], t = b.torso; if (!t) return false;
 let seen = 0, total = 0;
 for (let i = 0; i < b.times.length; i++) {
  if (Math.abs(b.times[i] - b.times[e.peak]) > .09) continue;
  total++;
  const S = b.raw[i][s], E = b.raw[i][el], W = b.raw[i][w]; if (!S || !E || !W) continue;
  const up = Math.hypot(E.x - S.x, E.y - S.y), fore = Math.hypot(W.x - E.x, W.y - E.y);
  if (fore > 0 && up / fore > .5 && up / fore < 2) seen++;
 }
 return seen >= 3 && seen >= .8 * total && (a.reach[e.peak] ?? 0) >= .55 && punchKind(a, e) !== null;
}
/** What the image can honestly tell. The hook comes only from the close look at the arms (hooks.ts). */
export type PunchKind = "straight" | "hook" | "uppercut" | "elbow" | "backfist";
export function punchKind(a: ArmTrack, e: PunchEv): PunchKind | null {
 if (e.shape !== undefined) return e.shape;
 const around = (v: (number | null)[]) => { const q = v.slice(Math.max(e.start, e.peak - 1), Math.min(e.end, e.peak + 1) + 1).filter((x): x is number => x !== null); return q.length ? median(q) : null; };
 const elbow = around(a.elbow), lift = around(a.lift), dy = around(a.dy); if (elbow === null || lift === null || dy === null) return null;
 return elbow < 146 && lift >= .25 && dy >= .15 ? "uppercut" : "straight";
}
/** Lead side: the foot nearer to the target; the target is where the punches go. Null when it is not clear from the image. */
export function leadSide(b: Body, punches: PunchEv[], tracks: { l: ArmTrack; r: ArmTrack }, from = 0, to = b.times.length): "l" | "r" | null {
 const dx = punches.map(p => tracks[p.side].dx[p.peak]).filter((v): v is number => v !== null && Math.abs(v) > .35);
 if (!dx.length || !b.torso) return null;
 const right = dx.filter(v => v > 0).length, dir = right / dx.length >= .75 ? 1 : right / dx.length <= .25 ? -1 : 0; if (!dir) return null;
 const gap: number[] = [];
 for (let i = from; i < to; i++) { const l = b.raw[i][L.lAnkle], r = b.raw[i][L.rAnkle]; if (l && r) gap.push((l.x - r.x) * dir / b.torso); }
 if (gap.length < 5) return null;
 const g = median(gap); return g > .2 ? "l" : g < -.2 ? "r" : null;
}
/** Punches thrown one after another: the pause between them is at most `gap` seconds. */
export function combinations<T extends { time: number }>(list: T[], gap = .7): T[][] {
 const out: T[][] = [];
 for (const s of list) { const c = out[out.length - 1]; if (c && s.time - c[c.length - 1].time <= gap) c.push(s); else out.push([s]); }
 return out.filter(c => c.length > 1);
}
