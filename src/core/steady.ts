import type { Sample } from "../types.ts";
import { L } from "./landmarks.ts";
const AROUND = .5, SEEN = .8, JUMP = 1.25;
/**
 * The body is followed without breaks around a moment: seen in most frames, its size does not jump. Where other people cover the
 * athlete the skeleton is torn or lands on somebody else, and such leaps look like the fastest strikes and turns.
 */
export function steadyBody(samples: Sample[], at: number): boolean {
 const near = samples.filter(s => Math.abs(s.time - at) <= AROUND), size = near.flatMap(s => {
  const l = s.landmarks; if (!l.length) return [];
  return [Math.hypot((l[L.lShoulder].x + l[L.rShoulder].x - l[L.lHip].x - l[L.rHip].x) / 2 * s.width, (l[L.lShoulder].y + l[L.rShoulder].y - l[L.lHip].y - l[L.rHip].y) / 2 * s.height)];
 });
 if (!near.length || size.length < SEEN * near.length) return false;
 const leaps = size.filter((v, i) => i > 0 && Math.max(v / size[i - 1], size[i - 1] / v) > JUMP).length; return leaps <= 1;
}
