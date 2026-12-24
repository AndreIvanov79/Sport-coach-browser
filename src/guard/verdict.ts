import type { GuardLook, Landmark, Strike } from "../types.ts";
import { L } from "../core/landmarks.ts";
/**
 * The guard at a punch, from a close look at the head and chest. The wrist's height is measured from the nose in torso
 * lengths, positive down. With the wrist up to .25 below, the knuckles are between the jaw and the eyes; from .38 the fist
 * is clearly under the jaw. Between the two nothing is said.
 */
export const GUARD_UP = .25, GUARD_DOWN = .38;
/** The elbow covers the belly from here up; below ELBOW_OPEN it has clearly left it. */
export const ELBOW_CLOSED = -.1, ELBOW_OPEN = -.25;
export const ELBOW_SCORE = .45;
const MIN_SCORE = .22, MIN_READS = 3, MAX_SPREAD = .2;
export type Read = { y: number; score: number };
/** One value from several frames and crop sizes; null when the joint is not found or the reads disagree. */
export function guardHeight(reads: Read[], minScore = MIN_SCORE): number | null {
 const v = reads.filter(r => r.score >= minScore && Number.isFinite(r.y)).map(r => r.y).sort((a, b) => a - b); if (v.length < MIN_READS) return null;
 const at = (q: number) => { const p = q * (v.length - 1), i = Math.floor(p); return v[i] + (p - i) * ((v[i + 1] ?? v[i]) - v[i]); };
 return at(.75) - at(.25) > MAX_SPREAD ? null : Math.round(at(.5) * 1000) / 1000;
}
const middle = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0; };
/**
 * Height of the guarding wrist. "Dropped" is an accusation, so it needs the whole arm: the wrist and the elbow seen with
 * confidence in most reads. Without this a hand in a mirror behind the boxer or the punching arm was taken for the guard.
 */
export function guardWrist(wrist: Read[], elbow: Read[]): number | null {
 const y = guardHeight(wrist); if (y === null || y < GUARD_DOWN) return y;
 return middle(wrist.map(r => r.score)) >= .3 && middle(elbow.map(r => r.score)) >= (y > .55 ? .5 : .36) ? y : null;
}
/** The value used by the report (negative below the nose), or null inside the grey zone. */
export function guardFrom(looks: GuardLook[], strike: { time: number; side: "l" | "r" }): number | null {
 const q = looks.find(g => g.side === strike.side && Math.abs(g.time - strike.time) < .06);
 return !q || q.y === null || (q.y > GUARD_UP && q.y < GUARD_DOWN) ? null : -q.y;
}
export function elbowFrom(looks: GuardLook[], strike: { time: number; side: "l" | "r" }): number | null {
 return looks.find(g => g.side === strike.side && Math.abs(g.time - strike.time) < .06)?.elbow ?? null;
}
/** Strikes worth a close look; a long video is sampled evenly so that the wait stays short. */
export function strikesToLook(strikes: Strike[], max = 60): Strike[] {
 const list = strikes.filter(s => s.clear && s.limb === "arm");
 return list.length <= max ? list : Array.from({ length: max }, (_, i) => list[Math.floor(i * list.length / max)]);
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
