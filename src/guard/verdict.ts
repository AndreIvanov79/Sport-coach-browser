import type { GuardLook, HandLook, Landmark, Strike } from "../types.ts";
import type { ArmFrame } from "../sports/hooks.ts";
import { L } from "../core/landmarks.ts";
/**
 * The guard as the coach defines it: the knuckles between the jaw and the cheekbone. The net gives the wrist, so the
 * knuckles are put FIST of the forearm further along it. Height in torso lengths from the nose, positive down: up to
 * GUARD_UP is a guard, from GUARD_DOWN the fist is clearly under the chin, between the two is neither.
 */
export const GUARD_UP = .2, GUARD_DOWN = .5;
/** Between the punches the accusation is stricter: a big glove at the chin has its wrist, and so this point, much lower. */
export const HAND_LOW = .6;
const FIST = .4;
/** The elbow covers the belly from here up; below ELBOW_OPEN it has clearly left it. */
export const ELBOW_CLOSED = -.1, ELBOW_OPEN = -.25;
export const ELBOW_SCORE = .45;
const MIN_SCORE = .25, SURE = .3, MIN_READS = 3, MAX_SPREAD = .2, AROUND = .1, COPIED = .15;
export type Read = { y: number; score: number };
/** One value from several frames and crop sizes; null when the joint is not found or the reads disagree. */
export function guardHeight(reads: Read[], minScore = MIN_SCORE): number | null {
 const v = reads.filter(r => r.score >= minScore && Number.isFinite(r.y)).map(r => r.y).sort((a, b) => a - b); if (v.length < MIN_READS) return null;
 const at = (q: number) => { const p = q * (v.length - 1), i = Math.floor(p); return v[i] + (p - i) * ((v[i + 1] ?? v[i]) - v[i]); };
 return at(.75) - at(.25) > MAX_SPREAD ? null : Math.round(at(.5) * 1000) / 1000;
}
/** The value used by the report (negative below the nose); null when the hand was not seen. */
export function guardFrom(looks: GuardLook[], strike: { time: number; side: "l" | "r" }): number | null {
 const q = looks.find(g => g.side === strike.side && Math.abs(g.time - strike.time) < .06);
 return !q || q.y === null ? null : -q.y;
}
export function elbowFrom(looks: GuardLook[], strike: { time: number; side: "l" | "r" }): number | null {
 return looks.find(g => g.side === strike.side && Math.abs(g.time - strike.time) < .06)?.elbow ?? null;
}
type XY = readonly [number, number];
const gap = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** Knuckles of one hand below the nose. Null when the hand is not seen or the net has put it on the other arm. */
export function knuckles(f: ArmFrame, hand: "l" | "r", minScore = MIN_SCORE): number | null {
 const s = f.sample, h = f[hand], o = f[hand === "l" ? "r" : "l"]; if (!s || h.score < minScore) return null;
 const a = headAnchor(s.landmarks, s.width, s.height); if (!a || gap(h.e, o.e) < COPIED * a.torso) return null;
 return (h.w[1] + FIST * (h.w[1] - h.e[1]) - a.y) / a.torso;
}
/** The other hand and its elbow at each punch, from the frames around it. */
export function guardAtPunches(frames: ArmFrame[], strikes: Strike[]): GuardLook[] {
 return strikes.filter(s => s.limb === "arm" && s.clear).map(s => {
  const hand = s.side === "l" ? "r" : "l", near = frames.filter(f => Math.abs(f.t - s.time) <= AROUND), reads: Read[] = [], elbows: Read[] = [];
  for (const f of near) {
   const y = knuckles(f, hand); if (y === null) continue;
   reads.push({ y, score: f[hand].score });
   const e = inFront(f.sample!.landmarks, f.sample!.width, f.sample!.height, s.side, { x: f[hand].e[0], y: f[hand].e[1] }); if (e !== null) elbows.push({ y: e, score: f[hand].score });
  }
  // "Dropped" is an accusation: it needs the hand seen with more confidence.
  const y = guardHeight(reads), sure = reads.filter(r => r.score >= SURE).length * 2 >= reads.length;
  return { time: s.time, side: s.side, y: y !== null && y >= GUARD_DOWN && !sure ? null : y, elbow: guardHeight(elbows, ELBOW_SCORE) };
 });
}
/** While the boxer works (a punch within ACTIVE seconds): where each hand is when it is not punching. */
const ACTIVE = 2, OWN = .4, KICK = .5;
export function handsBetween(frames: ArmFrame[], strikes: Strike[], kicks: number[]): HandLook[] {
 const arm = strikes.filter(s => s.limb === "arm"), near = (list: number[], t: number, d: number) => list.some(x => Math.abs(x - t) < d), all = arm.map(s => s.time);
 const own = { l: arm.filter(s => s.side === "l").map(s => s.time), r: arm.filter(s => s.side === "r").map(s => s.time) };
 return frames.filter(f => f.rest && near(all, f.t, ACTIVE) && !near(kicks, f.t, KICK)).map(f => {
  const y = (h: "l" | "r") => { if (near(own[h], f.t, OWN)) return null; const v = knuckles(f, h, SURE); return v === null ? null : Math.round(v * 1000) / 1000; };
  return { time: f.t, l: y("l"), r: y("r") };
 }).filter(h => h.l !== null || h.r !== null);
}
/**
 * Position of a point (pixels) in front of the trunk's middle line, towards where the punching hand is, in torso lengths.
 * Null when the punch goes towards the camera: "in front" is then not visible.
 */
export function inFront(lm: Landmark[], w: number, h: number, side: "l" | "r", p: { x: number; y: number }): number | null {
 const a = headAnchor(lm, w, h); if (!a) return null;
 const m = (i: number, j: number) => ({ x: (lm[i].x + lm[j].x) / 2 * w, y: (lm[i].y + lm[j].y) / 2 * h }), up = m(L.lShoulder, L.rShoulder), low = m(L.lHip, L.rHip);
 const reach = (lm[side === "l" ? L.lWrist : L.rWrist].x * w - up.x) / a.torso; if (Math.abs(reach) < .35 || Math.abs(low.y - up.y) < .4 * a.torso) return null;
 const f = Math.max(0, Math.min(1, (p.y - up.y) / (low.y - up.y)));
 return (p.x - up.x - (low.x - up.x) * f) * Math.sign(reach) / a.torso;
}
/** Nose and torso length in pixels of the frame. */
export function headAnchor(lm: Landmark[], w: number, h: number): { x: number; y: number; torso: number } | null {
 if (lm.length < 25) return null;
 const x = (lm[L.lShoulder].x + lm[L.rShoulder].x - lm[L.lHip].x - lm[L.rHip].x) / 2 * w, y = (lm[L.lShoulder].y + lm[L.rShoulder].y - lm[L.lHip].y - lm[L.rHip].y) / 2 * h, torso = Math.hypot(x, y);
 return torso > 20 ? { x: lm[L.nose].x * w, y: lm[L.nose].y * h, torso } : null;
}
