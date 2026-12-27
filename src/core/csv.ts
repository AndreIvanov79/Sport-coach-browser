import type { Report, Strike } from "../types.ts";
const name = (s: Strike) => s.limb === "leg" ? "kick" : s.kind === "straight" ? s.hand === "lead" ? "jab" : s.hand === "rear" ? "cross" : "straight" : s.kind ?? "unnamed";
/**
 * Angles and distances frame by frame. With strikes, two more columns tell which clearly seen strike lands at that frame: the
 * elbow angle alone does not. The rough hand height of the body pass is left out when the hands were looked at closely.
 */
export function metricsCsv(r: Report): string {
 const metrics = r.metrics.filter(m => !(m.id === "guard" && r.guardLooks)), strikes = (r.strikes ?? []).filter(s => s.clear), at = new Map<number, Strike>();
 for (const s of strikes) { let k = 0; r.samples.forEach((q, i) => { if (Math.abs(q.time - s.time) < Math.abs(r.samples[k].time - s.time)) k = i; }); at.set(k, s); }
 const head = ["time_s", ...(r.strikes ? ["strike", "side"] : []), ...metrics.map(m => m.id)];
 return [head.join(","), ...r.samples.map((s, i) => { const q = at.get(i); return [s.time.toFixed(4), ...(r.strikes ? [q ? name(q) : "", q ? q.side === "l" ? "left" : "right" : ""] : []), ...metrics.map(m => m.series[i]?.toFixed(4) ?? "")].join(","); })].join("\n");
}
