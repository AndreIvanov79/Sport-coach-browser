import type { HookLook, Landmark, Report, Sample } from "../types.ts";
import { L } from "../core/landmarks.ts";
import { faceOf, findHooks, findTurnedElbows, type ArmFrame } from "../sports/hooks.ts";
import { CROP, type Arms, type Eye, type Joint } from "./look.ts";
/**
 * Where the arms move fast, RTMPose looks at the upper body 30 times a second and hooks.ts decides about hooks. Between
 * the punches a frame every .2 s shows where the hands are. The guard is judged from the same frames (verdict.ts).
 */
const STEP = 1 / 30, REST_EVERY = .2, FAST = 7, BEFORE = .3, AFTER = .2, MAX_FRAMES = 1500, SLICE = 5, EDGE = .01, KNEE_UP = .38, KICK_NEAR = .5;
type Body = { x: number; y: number; torso: number };
const mid = (lm: Landmark[], a: number, b: number, w: number, h: number) => ({ x: (lm[a].x + lm[b].x) / 2 * w, y: (lm[a].y + lm[b].y) / 2 * h });
function bodyOf(s: Sample): Body | null {
 if (s.landmarks.length < 29) return null;
 const up = mid(s.landmarks, L.lShoulder, L.rShoulder, s.width, s.height), low = mid(s.landmarks, L.lHip, L.rHip, s.width, s.height), torso = Math.hypot(up.x - low.x, up.y - low.y);
 return torso > 20 ? { ...up, torso: Math.max(torso, .08 * s.height) } : null;
}
/** Moments of a lifted knee: the arms swing in a kick, that is not a hook. */
export const kneeUp = (samples: Sample[]): number[] => samples.filter(s => {
 const b = bodyOf(s); if (!b) return false;
 return ([[L.lKnee, L.lHip], [L.rKnee, L.rHip]] as const).some(([k, h]) => Math.min(s.landmarks[k].visibility ?? 0, s.landmarks[h].visibility ?? 0) > .5 && (s.landmarks[k].y - s.landmarks[h].y) * s.height < KNEE_UP * b.torso);
}).map(s => s.time);
/** What to look at: every 1/30 s around fast hands and punches already found, every .2 s elsewhere. A long video is cut into slices, evenly chosen. */
export function plan(samples: Sample[], punches: number[] = []): { t: number; rest: boolean }[] {
 const hot: number[] = [];
 for (let i = 1; i < samples.length; i++) {
  const a = samples[i - 1], c = samples[i], p = bodyOf(a), q = bodyOf(c), dt = c.time - a.time; if (!p || !q || dt > .25 || !(dt > 0)) continue;
  const fast = ([[L.lWrist, L.lShoulder], [L.rWrist, L.rShoulder]] as const).some(([w, s]) => {
   const rel = (m: Sample, b: Body) => [(m.landmarks[w].x - m.landmarks[s].x) * m.width / b.torso, (m.landmarks[w].y - m.landmarks[s].y) * m.height / b.torso], u = rel(a, p), v = rel(c, q);
   const moved = Math.hypot(u[0] - v[0], u[1] - v[1]); return moved / dt > FAST || moved > FAST * STEP; // the same way between two frames of a slower analysis
  });
  if (fast) hot.push(c.time);
 }
 hot.push(...punches); hot.sort((a, b) => a - b);
 const last = samples.at(-1)?.time ?? 0, out: { t: number; rest: boolean }[] = []; let h = 0, rested = -1;
 for (let n = 0; n * STEP <= last; n++) {
  const t = n * STEP; while (h < hot.length && hot[h] < t - AFTER) h++;
  const near = h < hot.length && hot[h] <= t + BEFORE, rest = t - rested >= REST_EVERY - 1e-6; if (rest) rested = t;
  if (near || rest) out.push({ t, rest });
 }
 if (out.length <= MAX_FRAMES) return out;
 const slices = Math.ceil((last + STEP) / SLICE), keep = Math.max(1, Math.floor(slices * MAX_FRAMES / out.length)), chosen = new Set(Array.from({ length: keep }, (_, i) => Math.floor(i * slices / keep)));
 return out.filter(f => chosen.has(Math.floor(f.t / SLICE)));
}
export async function lookAtArms(eye: Eye, r: Report, progress: (fraction: number) => void): Promise<{ frames: ArmFrame[]; hooks: HookLook[]; kicks: number[] } | undefined> {
 const samples = r.samples, want = plan(samples, (r.strikes ?? []).filter(s => s.limb === "arm").map(s => s.time)); if (want.length < 8) return undefined;
 const jobs: Promise<ArmFrame>[] = []; let k = 0, ready = 0, failed: unknown;
 for (const f of want) {
  while (k + 1 < samples.length && Math.abs(samples[k + 1].time - f.t) <= Math.abs(samples[k].time - f.t)) k++;
  const s = samples[k], b = Math.abs(s.time - f.t) < .2 ? bodyOf(s) : null; if (!b) continue;
  const z = CROP.h / (3 * b.torso), left = CROP.w / 2 - b.x * z, top = CROP.h / 2 - (b.y + .35 * b.torso) * z;
  const at = (j: Joint) => [(j.x - left) / z, (j.y - top) / z] as const, inside = (p: readonly [number, number]) => p[0] > EDGE * s.width && p[0] < (1 - EDGE) * s.width && p[1] > EDGE * s.height && p[1] < (1 - EDGE) * s.height;
  const arm = (a: Arms["l"]) => { const p = { s: at(a.shoulder), e: at(a.elbow), w: at(a.wrist) }; return { ...p, score: inside(p.s) && inside(p.e) && inside(p.w) ? Math.min(a.shoulder.score, a.elbow.score, a.wrist.score) : 0 }; };
  if (failed) throw failed;
  const { done } = await eye.post(f.t, z, left, top, s.width, s.height);
  const job = done.then((q): ArmFrame => { const l = at(q.l.hip), rr = at(q.r.hip); progress(++ready / want.length); return { t: f.t, l: arm(q.l), r: arm(q.r), hips: [(l[0] + rr[0]) / 2, (l[1] + rr[1]) / 2], rest: f.rest, face: faceOf(s.landmarks, s.height), sample: s }; });
  job.catch(e => { failed = e; }); jobs.push(job);
 }
 const frames = await Promise.all(jobs);
 const kicks = kneeUp(samples), turned = findTurnedElbows(samples), hooks = [...findHooks(frames).filter(h => !turned.some(e => e.side === h.side && Math.abs(e.time - h.time) < .3)), ...turned].filter(h => !kicks.some(t => Math.abs(t - h.time) < KICK_NEAR));
 // A punch in a slice that was skipped is not called a jab only because nobody looked.
 const unseen = (r.strikes ?? []).filter(s => s.limb === "arm" && !frames.some(f => Math.abs(f.t - s.time) <= REST_EVERY)).map(s => ({ time: s.time, side: s.side, hook: false }));
 return { frames, hooks: [...hooks, ...unseen].sort((a, b) => a.time - b.time), kicks };
}
