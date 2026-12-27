import type { Body } from "../core/body.ts";
import { L } from "../core/landmarks.ts";
import { median, percentile } from "../core/stats.ts";
import type { Dodge } from "../types.ts";
/**
 * Head movement as a defence: the head leaves its place over
 * the body and comes back to it. A slip is often made with a step, then the place in the gym is a new one: only the place over
 * the feet counts:
 * - duck: the head goes down and the hips go down with it (the knees bend);
 * - sway back: the head goes back behind its place over the feet;
 * - slip: the head goes aside (or down and forward, seen from the side) while the hips stay.
 * The trunk turns the same way in a punch, so (the coach's rule) the only further condition is that there is no punch at that
 * moment. What the boxer dodged is not known, that would need the partner's punch.
 */
const WINDOW = 2.5, DROP = .24, DUCK_HIPS = .2, DUCK_SHARE = .5, BACK = .35, SIDE = .3, SIDE_LEAN = .18, SLIP_HIPS = .17, OUT = 1.2, HOME = 2.2, HALF = .5, OWN = .3, GAP = .9, SEEN = .7, JUMP = .45, WALK = .18, TOGETHER = .55, DEEPEST = 1, LIFTED = .55, HAND_MOVES = .45, HAND_OUT = .6;
type Row = { t: number; head: number; hips: number; x: number; lean: number; fx: number; fy: number; torso: number; /** One foot higher than the other: a kick, not a deep duck. */ lifted: number; /** Hands from their shoulders. */ hands: ({ x: number; y: number } | null)[] };
export function dodges(b: Body, punches: number[], kicks: number[], facing: number, front: boolean): Dodge[] {
 const n = b.times.length; if (!b.torso || n < 10) return [];
 const line = b.pts.map(p => { const q = [L.lShoulder, L.rShoulder, L.lHip, L.rHip].map(k => p[k]); return q.every(Boolean) ? Math.hypot(q[0]!.x + q[1]!.x - q[2]!.x - q[3]!.x, q[0]!.y + q[1]!.y - q[2]!.y - q[3]!.y) / 2 : null; });
 const rows: (Row | null)[] = b.times.map((t, i) => {
  const p = b.pts[i], mid = (a: number, c: number) => p[a] && p[c] ? { x: (p[a]!.x + p[c]!.x) / 2, y: (p[a]!.y + p[c]!.y) / 2 } : null;
  const head = mid(L.lEar, L.rEar) ?? p[L.nose], hips = mid(L.lHip, L.rHip), feet = mid(L.lAnkle, L.rAnkle); if (!head || !hips || !feet) return null;
  // The boxer comes nearer or goes away: the size is taken around the moment, from the straightest trunk.
  const near: number[] = []; for (let k = i; k >= 0 && t - b.times[k] < WINDOW; k--) if (line[k]) near.push(line[k]!); for (let k = i + 1; k < n && b.times[k] - t < WINDOW; k++) if (line[k]) near.push(line[k]!);
  const T = near.length ? percentile(near, .75) : b.torso!;
  return { t, head: (feet.y - head.y) / T, hips: (feet.y - hips.y) / T, x: (head.x - feet.x) / T, lean: (head.x - hips.x) / T, fx: feet.x, fy: feet.y, torso: T, lifted: Math.abs(p[L.lAnkle]!.y - p[L.rAnkle]!.y) / T,
   hands: ([[L.lWrist, L.lShoulder], [L.rWrist, L.rShoulder]] as const).map(([w, o]) => p[w] && p[o] ? { x: (p[w]!.x - p[o]!.x) / T, y: (p[w]!.y - p[o]!.y) / T } : null) };
 });
 const smooth = (k: "head" | "hips" | "x" | "lean") => rows.map((r, i) => { if (!r) return null; const v = rows.slice(Math.max(0, i - 2), i + 3).filter((q): q is Row => !!q).map(q => q[k]); return median(v); });
 const head = smooth("head"), hips = smooth("hips"), x = smooth("x"), lean = smooth("lean");
 const around = (v: (number | null)[], i: number) => { const out: number[] = []; for (let k = i; k >= 0 && b.times[i] - b.times[k] < WINDOW; k--) if (v[k] !== null) out.push(v[k]!); for (let k = i + 1; k < n && b.times[k] - b.times[i] < WINDOW; k++) if (v[k] !== null) out.push(v[k]!); return out; };
 // Standing height: high in the window; the place of the head over the feet: its usual one.
 const drop = head.map((v, i) => v === null ? 0 : percentile(around(head, i), .8) - v), sink = hips.map((v, i) => v === null ? 0 : percentile(around(hips, i), .8) - v);
 const shift = x.map((v, i) => v === null ? 0 : v - median(around(x, i))), tilt = lean.map((v, i) => v === null ? 0 : v - median(around(lean, i)));
const stance = b.pts.map(p => p[L.lAnkle] && p[L.rAnkle] ? Math.hypot(p[L.lAnkle]!.x - p[L.rAnkle]!.x, p[L.lAnkle]!.y - p[L.rAnkle]!.y) : null), usual = median(stance.filter((v): v is number => v !== null));
 const before = (v: number[], i: number, a: number) => v[i] - v[a], found: (Dodge & { size: number })[] = [];
 /** One way to see a move: how far the head is out at every moment, 1 = enough. */
 const scan = (size: number[], name: (i: number, a: number) => Dodge["kind"] | null) => {
  for (let i = 1; i < n - 1; i++) {
   if (size[i] < 1 || !rows[i] || size[i] < size[i - 1] || size[i] <= size[i + 1]) continue;
   // Out and back: half of the way undone on both sides in a short time.
   let a = i, z = i; while (a > 0 && size[a] > HALF * size[i] && b.times[i] - b.times[a] <= OUT) a--; while (z < n - 1 && size[z] > HALF * size[i] && b.times[z] - b.times[i] <= HOME) z++;
   if (size[a] > HALF * size[i] || size[z] > HALF * size[i]) continue;
   // The whole way out starts a little earlier than its half.
   while (a > 0 && size[a - 1] < size[a] && b.times[i] - b.times[a] <= OUT) a--;
   const span = rows.slice(a, z + 1), feet = span.filter((q): q is Row => !!q); if (feet.length < SEEN * span.length || !rows[a]) continue;
   // A step with the slip is good boxing: the head comes back over the body, not to the same place in the gym. Only a jump
   // of the net to another person (the feet are elsewhere in the next frame) and a kick are thrown out.
   const T = rows[i]!.torso; if (feet.some((q, k) => k && Math.hypot(q.fx - feet[k - 1].fx, q.fy - feet[k - 1].fy) > JUMP * T * Math.max(1, (q.t - feet[k - 1].t) * 30)) || drop[i] > DEEPEST || percentile(feet.map(q => q.lifted), .9) > LIFTED) continue;
   if (kicks.some(t => t > b.times[a] - .2 && t < b.times[z] + .2)) continue;
   const trunk = (k: number) => { const v = line.filter((q, j): q is number => q !== null && Math.abs(b.times[j] - b.times[k]) < .15); return v.length ? median(v) : T; };
   // Only a long walk to or from the camera is no slip; with the feet together at the lowest point it
   // is a turn (the coach's No 5). On the way they may meet, that is a step.
   if (Math.abs(trunk(z) / trunk(a) - 1) > WALK || (stance[i] ?? usual) < TOGETHER * usual) continue;
   // No punch at that moment: neither found by the punch detector nor an arm thrown out of its place.
   if (punches.some(t => t > b.times[a] && t < b.times[i] + OWN)) continue;
   const out = rows.slice(a, i + 1).filter((q): q is Row => !!q), thrown = [0, 1].some(h => { const v = out.flatMap(q => q.hands[h] ? [q.hands[h]!] : []); return v.length >= 3 && percentile(v.map(q => Math.hypot(q.x - v[0].x, q.y - v[0].y)), .9) > HAND_MOVES && percentile(v.map(q => Math.hypot(q.x, q.y)), .9) > HAND_OUT; });
   if (thrown) continue;
   const kind = name(i, a); if (!kind) continue;
   const counter = punches.some(t => t >= b.times[i] + OWN && t < b.times[z] + 1);
   const next = { time: b.times[i], start: b.times[a], end: b.times[z], kind, drop: drop[i], shift: before(shift, i, a) * facing, counter, size: size[i] }, same = found.findIndex(q => next.start < q.end && q.start < next.end || Math.abs(q.time - next.time) < GAP);
   if (same < 0) found.push(next); else if (next.size > found[same].size) found[same] = next;
  }
 };
 scan(drop.map(v => v / DROP), (i, a) => {
  const forward = before(shift, i, a) * facing, down = sink[i] >= DUCK_HIPS && sink[i] >= DUCK_SHARE * drop[i];
  return !front && forward <= -BACK ? "sway" : down ? "duck" : sink[i] < SLIP_HIPS && (front || forward > 0) ? "slip" : null;
 });
 // From the front a slip is seen aside, even without going down.
 if (front) scan(shift.map(v => Math.abs(v) / SIDE), (i, a) => Math.abs(before(tilt, i, a)) >= SIDE_LEAN && sink[i] < SLIP_HIPS ? "slip" : null);
 found.sort((p, q) => p.time - q.time);
 return found.map(({ size: _, ...d }) => d);
}
