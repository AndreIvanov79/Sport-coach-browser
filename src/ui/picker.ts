import type { Report, Seed } from "../types.ts";
import { choosableAthlete, multiPersonFrames, personGeometry } from "../core/track.ts";
/** Frames with more than one detected person, where the athlete can be chosen. */
export const multiFrames = (r: Report) => multiPersonFrames(r.samples);
export const canChoose = (r: Report) => choosableAthlete(r.samples);
/** Index of the currently analysed person among the frame's candidates (the tracker reuses the same array). */
export const currentCandidate = (s: Report["samples"][number]): number | null => { const k = s.candidates?.indexOf(s.landmarks) ?? -1; return s.landmarks.length && k >= 0 ? k : null; };
/** Frames to show for choosing, clearest first: people far apart (little box overlap), large, the analysed person
 * among them; neighbouring picks are at least 0.75 s apart so the list shows different moments. */
export function clearFrames(r: Report, limit = 24): number[] {
 const scored = multiPersonFrames(r.samples).map(i => {
  const s = r.samples[i], boxes = (s.candidates ?? []).map(c => personGeometry(c, s.width, s.height)).filter((g): g is NonNullable<typeof g> => !!g);
  if (boxes.length < 2) return { i, score: -1 };
  let overlap = 0;
  for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
   const A = boxes[a], B = boxes[b], ix = Math.max(0, Math.min(A.maxX, B.maxX) - Math.max(A.minX, B.minX)), iy = Math.max(0, Math.min(A.maxY, B.maxY) - Math.max(A.minY, B.minY));
   const small = Math.min((A.maxX - A.minX) * (A.maxY - A.minY), (B.maxX - B.minX) * (B.maxY - B.minY)); overlap = Math.max(overlap, small > 0 ? ix * iy / small : 1);
  }
  const size = Math.min(...boxes.map(g => g.height)) / s.height;
  // Real people persist: each box has a neighbour-frame box nearby. A one-frame phantom skeleton does not.
  const near = (j: number, g: (typeof boxes)[number]) => (r.samples[j]?.candidates ?? []).some(c => { const q = personGeometry(c, s.width, s.height); return !!q && Math.hypot(q.cx - g.cx, q.cy - g.cy) < .6 * g.scale; });
  const stable = boxes.every(g => near(i - 1, g) && near(i + 1, g));
  return { i, score: (1 - overlap) * 2 + Math.min(1, size / .4) + (currentCandidate(s) !== null ? .5 : 0) + (stable ? 1 : 0) };
 }).sort((a, z) => z.score - a.score);
 const out: number[] = [];
 for (const f of scored) { if (out.length >= limit) break; if (out.every(j => Math.abs(r.samples[j].time - r.samples[f.i].time) >= .75)) out.push(f.i); }
 return out;
}
/** A point the user tapped on the paused video before the analysis: frame time and position as fractions of the frame. */
export type Pin = { time: number; x: number; y: number };

/**
 * The tracked person to start from for a tapped point: in the frames nearest to the tap (within 1 s), the candidate
 * whose body box holds the point, else the one whose torso centre is closest. null when nobody is near the point.
 */
export function seedAt(r: Report, pin: Pin): Seed | null {
 const order = r.samples.map((s, i) => ({ i, d: Math.abs(s.time - pin.time) }))
  .filter(o => o.d <= 1 && (r.samples[o.i].candidates?.length ?? 0) > 0).sort((a, b) => a.d - b.d).slice(0, 15);
 for (const { i } of order) {
  const s = r.samples[i], px = pin.x * s.width, py = pin.y * s.height;
  let best = -1, bestScore = Infinity;
  s.candidates!.forEach((lms, k) => {
   const g = personGeometry(lms, s.width, s.height); if (!g) return;
   const inside = px >= g.minX && px <= g.maxX && py >= g.minY && py <= g.maxY;
   const score = Math.hypot(px - g.cx, py - g.cy) / g.scale - (inside ? 100 : 0);
   if (score < bestScore) { bestScore = score; best = k; }
  });
  if (best >= 0 && bestScore < 2.5) return { index: i, candidate: best };
 }
 return null;
}
