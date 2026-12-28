import type { Sample } from "../src/types.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { makeReport } from "../src/core/report.ts";
import { rank } from "../src/core/findings.ts";
import { parseEmbed } from "../src/handoff/embed.ts";
import { trimEdges, workingSet } from "../src/core/reps.ts";
import { evaluate, metricsOnly, steadiness } from "../src/sports/fitness.ts";
import { combinations } from "../src/sports/punches.ts";
import { findHooks, findBackStrikes, type ArmFrame } from "../src/sports/hooks.ts";
import { KEY_FIGURES, isKey, keyScalars, verdict } from "../src/core/keys.ts";
import { en } from "../src/i18n/en.ts";
import { ru } from "../src/i18n/ru.ts";
import { ro } from "../src/i18n/ro.ts";
import { metricsCsv } from "../src/core/csv.ts";
import { crowdedShots } from "../src/ui/who.ts";
import { dodges } from "../src/sports/defense.ts";
import type { Strike } from "../src/types.ts";
import { guardAtPunches, guardHeight, guardFrom, elbowFrom, handsBetween, inFront, knuckles } from "../src/guard/verdict.ts";
import { extensionEvents, rotationExtent, supportDrive, handTires } from "../src/sports/boxing.ts";
import { recognise, rgFrames, scoreRoutine, splitDeduction } from "../src/sports/rg.ts";
import { buildBody } from "../src/core/body.ts";
import { trackAthlete } from "../src/core/track.ts";
import type { Landmark, Metric, RgEvent } from "../src/types.ts";
import { hide, pose, samples } from "./fixtures.ts";
const m = (id: string, min: number, max: number): Metric => ({ id, unit: "deg", value: (min + max) / 2, min, max, coverage: 1, series: [] });
test("exercise predicates: a squat geometry matches squat only", () => {
 const metrics = [m("leftKnee", 70, 175), m("rightKnee", 72, 176), m("leftHip", 80, 175), m("rightHip", 85, 176), m("leftElbow", 150, 170), m("rightElbow", 150, 170), m("leftShoulder", 10, 30), m("rightShoulder", 10, 30)];
 const s = { standing: 1, trunkLean: 25, trunkRange: 20, bodyHorizontal: 0, hipAsymmetry: 5, footSplit: .3, hold: .5, handsOverhead: -.5, proneSupport: null, wristTravel: .8 };
 const ctx = { metrics, s, driverGroup: "knee" };
 assert.equal(evaluate(ctx, "squat").status, "agree"); assert.equal(evaluate(ctx, "lunge").status, "conflict");
 assert.deepEqual(metricsOnly(ctx)?.element, "squat");
});
test("ambiguous geometry yields candidates instead of a guess (lunge vs split squat)", () => {
 const metrics = [m("leftKnee", 85, 175), m("rightKnee", 88, 175), m("leftHip", 80, 175), m("rightHip", 150, 176)];
 const r = metricsOnly({ metrics, s: { hipAsymmetry: 70, footSplit: 1.2, bodyHorizontal: 0 }, driverGroup: "knee" });
 assert.equal(r?.element, null); assert.deepEqual(r?.candidates, ["lunge", "split_squat"]);
 const named = (footTravel: number) => metricsOnly({ metrics, s: { hipAsymmetry: 70, footSplit: 1.2, bodyHorizontal: 0, footTravel }, driverGroup: "knee" })?.element;
 assert.equal(named(.1), "split_squat"); assert.equal(named(.9), "lunge");
});
test("the set is found among walking, bending and noise; a pause between sets and a slow last repetition are fine", () => {
 const fps = 15, t = Array.from({ length: fps * 46 }, (_, i) => i / fps), noise = (i: number) => 3 * Math.sin(i * 12.9898) , rep = (x: number, len: number) => 170 - 45 * (1 - Math.cos(2 * Math.PI * x / len));
 // 0–6 s walk and bend, 6–20 s seven repetitions, pause, 28–38 s five more, the last one slow; then to the camera.
 const knee = t.map((x, i) => noise(i) + (x < 6 ? 120 + 55 * Math.sin(x * 2.7) * Math.cos(x) : x < 20 ? rep((x - 6) % 2, 2) : x < 28 ? 170 : x < 36 ? rep((x - 28) % 2, 2) : x < 39 ? rep(x - 36, 3) : 165 - 60 * Math.max(0, Math.sin((x - 39) * .9))));
 const trunk = t.map(x => x > 2 && x < 4 || x > 40 ? 85 : 20), w = workingSet([{ id: "leftKnee", series: knee }], t, undefined, trunk);
 assert.equal(w?.cycles.length, 12); assert.equal(w?.inverted, false); assert.ok(w!.cycles[0].start >= 5.5 && w!.cycles[11].end <= 39.5);
 assert.equal(workingSet([{ id: "leftKnee", series: t.map((_, i) => 150 + noise(i)) }], t), null, "standing still is not a set");
 const wander = (seed: number) => { let r = seed, v = 170; const rnd = () => (r = r * 16807 % 2147483647) / 2147483647, out: number[] = []; while (out.length < t.length) { const to = 70 + 105 * rnd(), n = 6 + Math.floor(39 * rnd()); for (let k = 1; k <= n; k++) out.push(v + (to - v) * (1 - Math.cos(Math.PI * k / n)) / 2); v = to; } return out.slice(0, t.length); };
 assert.ok(Array.from({ length: 60 }, (_, k) => workingSet([{ id: "leftKnee", series: wander((k + 1) * 7919) }], t)).filter(Boolean).length <= 9, "random movement is rarely a set");
});
test("strike detection needs extension and retraction", () => {
 const t = Array.from({ length: 60 }, (_, i) => i / 30);
 const punch = t.map(x => { const ph = x % .5; return ph < .15 ? 70 + ph / .15 * 100 : ph < .3 ? 170 - (ph - .15) / .15 * 100 : 70; });
 assert.equal(extensionEvents(punch, t).length, 4);
 const raise = t.map(x => Math.min(170, 70 + x * 200));
 assert.equal(extensionEvents(raise, t).length, 0, "arm raised and kept is not a strike");
});
/** A side view facing right: the hand's reach from the shoulder (torso lengths) and its height, the other arm at guard. */
const sideArm = (reach: number, dy = .02, elbowDrop = .05) => {
 const lm = pose(), at = (k: number, x: number, y: number) => { lm[k] = { ...lm[k], x, y }; };
 at(11, .52, .25); at(12, .48, .25); at(13, .52 + reach * .125, .25 + elbowDrop); at(15, .52 + reach * .25, .25 + dy * .25); at(14, .5, .34); at(16, .56, .24); at(27, .6, .86); at(28, .4, .86);
 return lm;
};
test("punches: the far arm hidden between punches still counts; a resting or hidden arm does not", () => {
 const fps = 30, r = (s: ReturnType<typeof samples>) => makeReport({ sport: "boxing", exercise: "auto", fileName: "b.mp4", samples: s, fps, threshold: .65, elapsedMs: 1, duration: 4 }).strikes!;
 const jabs = r(samples(fps * 4, fps, (_, x) => { const ph = x % 1; return ph > .3 && ph < .55 ? sideArm(.95 - Math.abs(ph - .42) * 2) : hide(sideArm(.3), 13, 15); }));
 assert.equal(jabs.length, 4); assert.ok(jabs.every(s => s.side === "l" && s.kind === "straight" && s.hand === "lead" && s.combo === undefined));
 assert.equal(r(samples(fps * 4, fps, () => hide(sideArm(.9), 13, 15))).length, 0, "never seen");
 assert.equal(r(samples(fps * 4, fps, () => sideArm(.9))).length, 0, "held out, not thrown");
});
test("boxing report: clear strikes only, the punch and hand named, no counts", () => {
 const fps = 30, make = (other: number, blur: boolean) => makeReport({ sport: "boxing", exercise: "auto", fileName: "b.mp4", fps, threshold: .65, elapsedMs: 1, duration: 6, samples: samples(fps * 6, fps, (_, x) => {
  const ph = x % 1, lm = ph > .3 && ph < .55 ? sideArm(.95 - Math.abs(ph - .42) * 2) : sideArm(.3); lm[16] = { ...lm[16], y: other };
  return blur && ph > .43 ? hide(lm, 13, 15) : lm; }) });
 const low = make(.34, false), f = low.findings.find(q => q.code === "guard_drop")!;
 assert.deepEqual([f.params?.on, f.params?.hand], ["jab", "r"]); assert.ok(f.times!.length <= 3);
 assert.equal(low.scalars.find(s => s.id === "guardDrops")?.value, 100); assert.ok(!low.scalars.some(s => s.unit === "count"));
 assert.equal(make(.2, false).scalars.find(s => s.id === "guardDrops")?.value, 0);
 const poor = make(.34, true); assert.ok(poor.strikes!.length >= 5); assert.ok(poor.strikes!.every(s => !s.clear));
 assert.ok(!poor.findings.some(q => q.code === "guard_drop")); assert.ok(poor.findings.some(q => q.code === "few_clear"));
});
const clearArms = (list: Strike[]) => list.filter(q => q.clear && q.limb === "arm");
test("close look: agreeing reads only", () => {
 const at = (...v: number[]) => v.map(y => ({ y, score: .5 }));
 assert.equal(guardHeight(at(.1, .12, .11)), .11); assert.equal(guardHeight(at(.1, .12)), null, "too few"); assert.equal(guardHeight(at(.1, .7, .1, .7)), null, "disagree");
 assert.equal(guardHeight(at(.1, .1, .1).map(r => ({ ...r, score: .1 }))), null, "hand not found");
 const g = (y: number | null, elbow: number | null = null) => [{ time: 1, side: "l" as const, y, elbow }], s = { time: 1.02, side: "l" as const };
 assert.equal(guardFrom(g(.2), s), -.2); assert.equal(guardFrom(g(.5), s), -.5); assert.equal(guardFrom(g(null), s), null); assert.equal(guardFrom(g(.5), { ...s, side: "r" }), null);
 assert.equal(elbowFrom(g(null, -.4), s), -.4); assert.equal(elbowFrom(g(null, 0), s), 0); assert.equal(elbowFrom(g(null, -.2), s), -.2);
 const lm = sideArm(.9); assert.ok(inFront(lm, 1000, 1000, "l", { x: 560, y: 380 })! > .1); assert.ok(inFront(lm, 1000, 1000, "l", { x: 400, y: 380 })! < -.25);
 assert.equal(inFront(sideArm(.2), 1000, 1000, "l", { x: 560, y: 380 }), null, "punch towards the camera");
});
test("close look decides the guard and the elbow in the report", () => {
 const fps = 30, base = { sport: "boxing" as const, exercise: "auto", fileName: "b.mp4", fps, threshold: .65, elapsedMs: 1, duration: 6, samples: samples(fps * 6, fps, (_, x) => { const ph = x % 1; return ph > .3 && ph < .55 ? sideArm(.95 - Math.abs(ph - .42) * 2) : sideArm(.3); }) };
 const first = makeReport(base), looks = clearArms(first.strikes!).map(q => ({ time: q.time, side: q.side, y: .6, elbow: -.4 }));
 const r = makeReport({ ...base, guardLooks: looks }), code = (c: string) => r.findings.find(f => f.code === c);
 assert.equal(code("guard_drop")?.params?.hand, "r"); assert.equal(code("elbow_open")?.params?.on, "jab"); assert.equal(r.scalars.find(q => q.id === "elbowOpen")?.value, 100);
 const good = makeReport({ ...base, guardLooks: looks.map(q => ({ ...q, y: .1, elbow: .05 })) });
 assert.ok(good.findings.some(f => f.code === "guard_held") && good.findings.some(f => f.code === "elbow_closed"));
 const none = makeReport({ ...base, guardLooks: looks.map(q => ({ ...q, y: null, elbow: null })) });
 assert.ok(none.findings.some(f => f.code === "guard_unseen") && !none.findings.some(f => f.code === "guard_drop" || f.code === "elbow_open"));
 const unsure = makeReport({ ...base, guardLooks: looks.map(q => ({ ...q, y: .1, elbow: -.18 })) });
 assert.ok(!unsure.findings.some(f => f.code.startsWith("elbow_")), "between closed and open: neither praise nor fault");
});
test("combinations: strikes with short pauses", () => {
 const at = (...v: number[]) => v.map(time => ({ time }));
 assert.deepEqual(combinations(at(0, .3, .9, 2, 4, 4.5)).map(c => c.length), [3, 2]);
});
test("rotation extent ignores jitter and glitches", () => {
 const t = Array.from({ length: 31 }, (_, i) => i / 30);
 assert.ok(Math.abs(rotationExtent(t.map(x => x * 90), t)! - 90) < 1e-6);
 assert.equal(rotationExtent(t.map((_, i) => (i % 2) * .3), t), 0);
 assert.equal(rotationExtent(t.map((_, i) => i === 10 ? 180 : 0), t), 0);
});
test("boxing: dropped rear hand on most strikes is the focus fault", () => {
 const fps = 30, s = samples(fps * 4, fps, (_, x) => { const ph = x % .8, e = ph < .15 ? 70 + ph / .15 * 100 : ph < .3 ? 170 - (ph - .15) / .15 * 100 : 70; return pose({ elbow: e, elbowR: 40 }); });
 const r = makeReport({ sport: "boxing", exercise: "auto", fileName: "b.mp4", samples: s, fps, threshold: .65, elapsedMs: 1, duration: 4 });
 assert.ok((r.strikes?.length ?? 0) >= 4); const focus = r.findings.find(f => f.focus);
 assert.equal(focus?.code, "guard_drop");
 const held = makeReport({ ...{ sport: "boxing" as const, exercise: "auto", fileName: "b.mp4", fps, threshold: .65, elapsedMs: 1, duration: 4 }, samples: samples(fps * 4, fps, (_, x) => { const ph = x % .8, e = ph < .15 ? 70 + ph / .15 * 100 : ph < .3 ? 170 - (ph - .15) / .15 * 100 : 70; return pose({ elbow: e, elbowR: 40, wristUpR: .25 }); }) });
 assert.ok(held.findings.some(f => f.code === "guard_held"));
});
test("FIG 2.5 split bands and balance profiles", () => {
 assert.equal(splitDeduction(180), null); assert.equal(splitDeduction(172)?.value, .1); assert.equal(splitDeduction(165)?.value, .3); assert.equal(splitDeduction(150)?.value, .5);
 assert.equal(recognise("leap", { split_deg: 175, free_leg_lift_deg: 100, free_knee_deg: 170 }, 0, 0).element, "split_leap");
 assert.equal(recognise("balance", { free_leg_lift_deg: 100, free_knee_deg: 170, foot_above_head_norm: -1 }, 0, 0).element, "arabesque");
 assert.equal(recognise("leap", { split_deg: 60 }, 0, 0).element, "jump");
});
test("partial D/E: unique families, missing groups in routine mode, review deductions kept apart", () => {
 const ev = (id: number, family: string, value: number, deductions: RgEvent["deductions"] = []): RgEvent => ({ id, action: "leap", start: id, end: id + .3, peak: id + .1, element: "split_leap", family, familyTitle: "", baseValue: value, props: {}, turns: null, hold: null, holdBounded: false, checks: [], deductions });
 const s = scoreRoutine([ev(1, "1.210", .3, [{ code: "split_small", value: .1, status: "review" }]), ev(2, "1.210", .3), ev(3, "2.90", .2, [{ code: "balance_short", value: .3, status: "estimated" }])], "routine", 5);
 assert.equal(s.d.value, .5); assert.deepEqual(s.d.missingGroups, ["3"]); assert.equal(s.d.penalty, .3);
 assert.equal(s.e.total, .6); assert.equal(s.e.review, .1); assert.equal(s.e.upper, 9.4);
});
test("findings: max three faults, top fault is the focus", () => {
 const f = (code: string, severity: number, count: number) => ({ code, tone: "attention" as const, kind: "fault" as const, severity, count, total: 10 });
 const r = rank([f("a", 1, 9), f("b", 3, 3), f("c", 2, 5), f("d", 2, 8), null]);
 assert.deepEqual(r.map(x => x.code), ["b", "d", "c"]); assert.equal(r[0].focus, true);
});
test("rg flight: a real jump is a leap, a collapsed-leg artefact is not", () => {
 const run = (air: (lm: Landmark[]) => Landmark[], dy: number) => {
  const s = samples(45, 30, (_, t) => { const inAir = t >= .8 && t < 1.1, lm = pose({ dy: inAir ? dy : 0 }); return inAir ? air(lm) : lm; });
  return rgFrames(buildBody(trackAthlete(s).samples, .65))!.flight.some(Boolean);
 };
 assert.equal(run(lm => lm, -.12), true);
 // Lite-style collapse: the "support" leg folds to a stub under the hip while the other leg is lifted.
 const collapsed = (lm: Landmark[]) => { const c = lm.map(p => ({ ...p })), hy = c[23].y;
  c[25] = { ...c[25], y: hy + .05 }; for (const k of [27, 29, 31]) c[k] = { ...c[k], x: c[23].x, y: hy + .08 };
  c[26] = { ...c[26], x: c[24].x + .15, y: hy - .02 }; for (const k of [28, 30, 32]) c[k] = { ...c[k], x: c[24].x + .32, y: hy - .05 };
  return c; };
 assert.equal(run(collapsed, -.04), false);
});
test("rg rotation: fast turns are counted at 15 fps", () => {
 // Two turns per second on one leg (free knee bent): shoulder and hip widths pass through profile every 0.25 s.
 const turning = (spec: Parameters<typeof pose>[0]) => samples(45, 15, (_, t) => {
  const lm = pose(spec), w = Math.abs(Math.cos(2 * Math.PI * 2 * t + .3)), cx = .5;
  for (const k of [11, 12, 23, 24, 13, 14, 15, 16]) lm[k] = { ...lm[k], x: cx + (lm[k].x - cx) * w };
  return lm;
 });
 const steps = (spec: Parameters<typeof pose>[0]) => rgFrames(buildBody(trackAthlete(turning(spec)).samples, .65))!.steps.length;
 assert.ok(steps({ knee: 60, kneeR: 175 }) >= 6, "half turns on one leg");
 assert.equal(steps({}), 0, "a pivot on two flat feet is not a rotation");
});

// --- hooks: the close look at the arms ---
type P2 = [number, number];
/** Arm frames of 2 s at 30 fps with one move of the left arm at 1 s; `elbow` and `fist` by the fraction of the way, torso = 100 px. */
function armFrames(elbow: (f: number) => P2, fist: (f: number) => P2, score = .8): ArmFrame[] {
 const s: P2 = [300, 200], put = (p: P2): P2 => [s[0] + p[0], s[1] + p[1]];
 return Array.from({ length: 61 }, (_, i) => {
  const t = i / 30, f = Math.max(0, Math.min(1, t < 1.05 ? (t - .85) / .2 : 1 - (t - 1.05) / .25));
  return { t, l: { s, e: put(elbow(f)), w: put(fist(f)), score }, r: { s: [260, 200], e: [250, 250], w: [270, 215], score: .8 }, hips: [280, 300] };
 });
}
const mix = (a: P2, b: P2, f: number): P2 => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
test("a hook: bent all the way, elbow up, fist from the side; a jab with a lifted elbow and an uppercut are not", () => {
 // The bent arm turns as one piece: the fist crosses from the outside to the inside at the shoulder's height.
 const hook = findHooks(armFrames(f => mix([20, 45], [40, 5], f), f => mix([45, 5], [-15, 5], Math.max(0, f))));
 assert.equal(hook.length, 1); assert.equal(hook[0].side, "l"); assert.equal(hook[0].hook, true); assert.ok(Math.abs(hook[0].time - 1.05) < .1);
 const jab = findHooks(armFrames(f => mix([20, 45], [48, 0], f), f => mix([25, 5], [98, 0], f))); assert.ok(!jab.some(h => h.hook), "the arm gets long");
 const upper = findHooks(armFrames(f => mix([15, 48], [30, 42], f), f => mix([30, 20], [45, -8], f))); assert.ok(!upper.some(h => h.hook), "the elbow is low and the forearm stands");
 assert.deepEqual(findHooks(armFrames(f => mix([20, 45], [40, 5], f), f => mix([45, 5], [-15, 5], f), .1)), [], "unseen joints name nothing");
});
test("a strike with the elbow by the rules of the coach: at the jaw, the fist at the own shoulder or over the head; from any side of view", () => {
 const face = { nose: 155, jaw: 185 }, strike = (up: P2, fist: P2) => findHooks(armFrames(f => mix([12, 48], up, f), f => mix([38, 8], fist, f)).map(f => ({ ...f, face })));
 for (const [way, up, fist] of [["folded to the end", [46, -18], [14, -10]], ["not folded, the fist over the head", [44, -26], [2, -76]]] as [string, P2, P2][]) { const e = strike(up, fist); assert.equal(e.filter(x => x.elbow).length, 1, way); }
 assert.ok(!strike([44, -4], [34, -40]).some(x => x.elbow), "an uppercut or a guard: the fist at the face, the elbow below the jaw");
 assert.ok(!strike([44, -18], [40, -52]).some(x => x.elbow), "the fist at the face is no elbow strike even with the elbow up"); assert.ok(!strike([48, 0], [98, 0]).some(x => x.elbow), "a straight arm");
});
test("backfist and elbow thrown back: the chest away from the target, the strike goes outwards; no turn needed", () => {
 // chest: +1 faces the target (to the right), -1 the back is to it. The right arm strikes to the right.
 const film = (o: { chest: number; elbowY: number; straight?: boolean; foot?: boolean; hook?: boolean }) => Array.from({ length: 60 }, (_, i) => { const t = i / 20, hit = t >= 1.2 && t <= 1.4, after = o.hook && t > 1.4 && t < 1.7, l: any[] = Array.from({ length: 33 }, () => ({ x: .5, y: .5, z: 0, visibility: 1 }));
  const put = (k: number, x: number, y: number, z = 0) => { l[k] = { x: x / 400, y: y / 400, z: z / 400, visibility: 1 }; }, d = 20 * o.chest; put(0, 200, 65); put(9, 203, 75); put(10, 197, 75);
  put(11, 205, 100, d); put(12, 195, 100, -d); put(23, 203, 200, d); put(24, 197, 200, -d); put(13, 205, 145); put(15, 205, 105); put(25, 203, 260); put(26, 197, 260); put(27, 203, 320); put(28, 197, o.foot && hit ? 240 : 320);
  if (hit) { put(14, o.straight ? 235 : 245, o.elbowY); put(16, o.straight ? 280 : 215, o.straight ? o.elbowY - 5 : 95); } else if (after) { put(14, 160, 95); put(16, 120, 95); } else { put(14, 195, 145); put(16, 200, 105); } return { time: t, width: 400, height: 400, landmarks: l } as any; });
 const kinds = (o: Parameters<typeof film>[0]) => findBackStrikes(film(o)).map(e => e.side + (e.elbow ? " elbow" : e.backfist ? " backfist" : ""));
 assert.deepEqual(kinds({ chest: -1, elbowY: 84 }), ["r elbow"]); assert.deepEqual(kinds({ chest: -1, elbowY: 95, straight: true }), ["r backfist"]);
 assert.deepEqual(kinds({ chest: 1, elbowY: 84 }), [], "the chest faces the target: an ordinary elbow, not one thrown back"); assert.deepEqual(kinds({ chest: 1, elbowY: 95, straight: true }), [], "a jab or a cross");
 assert.deepEqual(kinds({ chest: -1, elbowY: 95, straight: true, foot: true }), [], "the arm thrown back in a kick"); assert.deepEqual(kinds({ chest: -1, elbowY: 84, hook: true }), [], "the swing before a hook");
});
test("height of a kick, and hands that hang lower at the end of a round", () => {
 const seen = (from: number, to: number) => Array.from({ length: 90 }, (_, i) => ({ time: i * 2, y: from + (to - from) * i / 89 + (i % 3 - 1) * .02 }));
 assert.ok(handTires(seen(.2, .5), 180)! >= 15); assert.equal(handTires(seen(.2, .22), 180), null); assert.equal(handTires(seen(.2, .5), 30), null, "too short to compare");
});
test("the close look names hooks in the report; a doubtful swing is neither a hook nor a jab", () => {
 const fps = 30, base = { sport: "boxing" as const, exercise: "auto", fileName: "b.mp4", fps, threshold: .65, elapsedMs: 1, duration: 6, samples: samples(fps * 6, fps, (_, x) => { const ph = x % 1; return ph > .3 && ph < .55 ? sideArm(.95 - Math.abs(ph - .42) * 2) : sideArm(.3); }) };
 const times = makeReport(base).strikes!.filter(s => s.clear && s.side === "l").map(s => s.time); assert.ok(times.length >= 5);
 const hookLooks = [...times.slice(0, 4).map(time => ({ time, side: "l" as const, hook: true })), { time: times[4], side: "l" as const, hook: false }], r = makeReport({ ...base, hookLooks }), at = (x: number) => r.strikes!.filter(s => s.side === "l" && Math.abs(s.time - x) < .3);
 for (const x of times.slice(0, 4)) { assert.equal(at(x).length, 1); assert.equal(at(x)[0].kind, "hook"); assert.equal(at(x)[0].clear, true); assert.equal(at(x)[0].extension, null); }
 const csv = metricsCsv(r).split("\n"); assert.ok(csv[0].startsWith("time_s,strike,side,")); assert.equal(csv.length, r.samples.length + 1); assert.equal(csv.filter(l => l.includes(",hook,left,")).length, 4);
 // Only straight punches open the elbow: the hooks and the unnamed swing give nothing to these two figures.
 assert.ok(r.strikes!.filter(q => q.limb === "arm" && q.kind !== "straight").every(q => q.extension === null && q.velocity === null)); assert.ok(r.strikes!.some(q => q.kind === "straight" && q.extension !== null));
 assert.equal(makeReport({ ...base, hookLooks: times.map(time => ({ time, side: "l" as const, hook: true })) }).scalars.find(q => q.id === "fullStraights")?.reason, "straights");
 assert.equal(at(times[4])[0].kind, undefined); assert.equal(at(times[4])[0].clear, false);
 const looks = clearArms(r.strikes!).map(q => ({ time: q.time, side: q.side, y: .6, elbow: null }));
 assert.equal(makeReport({ ...base, hookLooks, guardLooks: looks }).findings.find(f => f.code === "guard_drop")?.params?.on, "hook");
});

test("the guard from the close frames: knuckles, not the wrist; a hand put on the other arm is not judged", () => {
 // Nose at y 200, torso 100 px (shoulders 230, hips 330).
 const lm = Array.from({ length: 33 }, () => ({ x: .3, y: .5, z: 0, visibility: .9 })); lm[0] = { ...lm[0], y: .2 }; for (const k of [11, 12]) lm[k] = { ...lm[k], y: .23 }; for (const k of [23, 24]) lm[k] = { ...lm[k], y: .33 };
 const sample = { time: 0, width: 1000, height: 1000, landmarks: lm }, arm = (e: P2, w: P2, score = .6) => ({ s: [300, 230] as P2, e, w, score });
 const frame = (t: number, r: ReturnType<typeof arm>): ArmFrame => ({ t, l: arm([350, 235], [400, 235]), r, hips: [300, 330], rest: true, sample });
 const up = arm([290, 280], [300, 235]), down = arm([290, 280], [320, 275]);
 assert.ok(Math.abs(knuckles(frame(1, up), "r")! - .17) < .01, "the wrist is .35 below the nose, the knuckles are at the jaw");
 assert.equal(knuckles(frame(1, arm([352, 236], [398, 236])), "r"), null); assert.equal(knuckles(frame(1, arm([290, 280], [300, 235], .1)), "r"), null);
 const at = (r: ReturnType<typeof arm>) => [.94, .97, 1, 1.03, 1.06].map(t => frame(t, r)), punch = [{ time: 1, side: "l", limb: "arm", clear: true } as Strike];
 assert.ok(guardAtPunches(at(up), punch)[0].y! < .2); assert.ok(guardAtPunches(at(down), punch)[0].y! > .5); assert.equal(guardAtPunches(at(arm([290, 280], [320, 275], .27)), punch)[0].y, null, "an accusation needs a hand seen well");
 const rest = Array.from({ length: 40 }, (_, i) => frame(i * .2, down)), hands = handsBetween(rest, punch, [2.5]);
 assert.ok(hands.every(h => Math.abs(h.time - 1) < 2 && Math.abs(h.time - 2.5) >= .5 && h.r! > .6)); assert.ok(hands.every(h => h.l === null || Math.abs(h.time - 1) >= .4), "the punching hand is not a dropped hand");
});
test("hands low between the punches: named, with the moments; a few looks say nothing", () => {
 const fps = 30, base = { sport: "boxing" as const, exercise: "auto", fileName: "b.mp4", fps, threshold: .65, elapsedMs: 1, duration: 6, samples: samples(fps * 6, fps, (_, x) => { const ph = x % 1; return ph > .3 && ph < .55 ? sideArm(.95 - Math.abs(ph - .42) * 2) : sideArm(.3); }) };
 const hands = (r: number, n = 20) => Array.from({ length: n }, (_, i) => ({ time: i * .2, l: .1, r })), find = (h: ReturnType<typeof hands>) => makeReport({ ...base, guardLooks: [], handLooks: h });
 const low = find(hands(.8)), f = low.findings.find(q => q.code === "guard_low")!; assert.deepEqual(f.params, { hand: "r", share: 100 }); assert.ok(f.times!.length <= 3); assert.equal(low.scalars.find(s => s.id === "handsLow")?.value, 100);
 assert.ok(find(hands(.1)).findings.some(q => q.code === "guard_kept")); assert.ok(!find(hands(.8, 8)).findings.some(q => q.code.startsWith("guard_low")));
});
test("who is the athlete: asked only when two people of a similar size are there", () => {
 const man = (x: number, k: number) => sideArm(.3).map(p => ({ ...p, x: x + (p.x - .5) * k, y: .5 + (p.y - .5) * k })), image = { width: 1000, height: 1000 } as HTMLCanvasElement, shot = (...people: ReturnType<typeof man>[]) => ({ time: 1, image, people });
 assert.equal(crowdedShots([shot(man(.3, .5), man(.7, .5)), shot(man(.3, .5), man(.7, .5))]).length, 2);
 assert.equal(crowdedShots([shot(man(.3, .5), man(.7, .5)), shot(man(.3, .5))]).length, 0, "one still only"); assert.equal(crowdedShots([shot(man(.3, .8), man(.8, .1)), shot(man(.3, .8), man(.8, .1))]).length, 0, "somebody far behind");
});

test("head off the line: no punch at that moment; a step with it is fine, a walk to the camera is not", () => {
 const fps = 30, x = (n: number) => .5 + n / 1000, y = (n: number) => n / 1000;
 // Front view: shoulders at y 300, hips 420 (torso 120), ankles 660; the move is at 2 s, `side`/`down` in px at its peak.
 const clip = (side: number, down: number, hips: number, hand = 0, step = 0, nearer = 0) => Array.from({ length: fps * 5 }, (_, i) => {
  const time = i / fps, f = Math.max(0, 1 - Math.abs(time - 2) / .4), lm = Array.from({ length: 33 }, () => ({ x: x(0), y: y(250), z: 0, visibility: .9 })), set = (k: number, a: number, b: number) => { lm[k] = { ...lm[k], x: x(a), y: y(b) }; };
  set(0, side * f, 250 + down * f); set(7, 15 + side * f, 250 + down * f); set(8, -15 + side * f, 250 + down * f);
  for (const [k, s] of [[11, 1], [12, -1]] as const) { set(k, 45 * s + .7 * side * f, 300 + down * f); set(k + 2, 50 * s + .7 * side * f, 350 + down * f); set(k + 4, 25 * s + .7 * side * f + (s > 0 ? hand * f : 0), 285 + down * f); set(k + 12, 30 * s, 420 + hips * f); set(k + 14, 55 * s, 540 + hips * f / 2); set(k + 16, 70 * s, 660); }
  // The step: the whole body moves aside during the slip and stays there. The walk: everything grows around the head.
  const went = Math.max(0, Math.min(1, (time - 1.7) / .6)), k = 1 + nearer * went;
  return { time, width: 1000, height: 1000, landmarks: lm.map(p => ({ ...p, x: .5 + (p.x - .5) * k + step * went / 1000, y: .25 + (p.y - .25) * k })) };
 });
 const find = (c: ReturnType<typeof clip>, punches: number[] = []) => dodges(buildBody(c, .5), punches, [], 1, true);
 assert.deepEqual(find(clip(60, 10, 0)).map(d => d.kind), ["slip"]); assert.deepEqual(find(clip(0, 60, 50)).map(d => d.kind), ["duck"]);
 assert.equal(find(clip(60, 10, 0), [2.1]).length, 0, "together with a punch"); assert.equal(find(clip(60, 10, 0, 130)).length, 0, "an arm thrown out is a punch");
 assert.deepEqual(find(clip(60, 10, 0, 0, 110)).map(d => d.kind), ["slip"], "with a step"); assert.equal(find(clip(0, 60, 50, 0, 0, .4)).length, 0, "walking to the camera");
 assert.equal(find(clip(60, 10, 0), [2.8])[0].counter, true); assert.equal(find(clip(12, 5, 0)).length, 0, "a small sway of the stance");
});

test("key figures: the straights thrown to the end, the fastest one with its moment; better or worse by the figure's own direction", () => {
 const fps = 30, r = makeReport({ sport: "boxing", exercise: "auto", fileName: "b.mp4", fps, threshold: .65, elapsedMs: 1, duration: 6, samples: samples(fps * 6, fps, (_, x) => { const ph = x % 1; return ph > .3 && ph < .55 ? sideArm(.95 - Math.abs(ph - .42) * 2) : sideArm(.3); }) });
 const keys = keyScalars(r), get = (id: string) => keys.find(s => s.id === id), straights = r.strikes!.filter(s => s.kind === "straight" && s.clear && s.extension !== null);
 assert.equal(get("fullStraights")?.value, 100 * straights.filter(s => s.extension! >= 150).length / straights.length);
 assert.equal(get("punchSpeed")?.time, straights.find(s => s.velocity === get("punchSpeed")!.value)?.time);
 assert.ok(keys.every(s => isKey("boxing", s.id))); assert.ok(!isKey("boxing", "rotationBest"));
 const k = KEY_FIGURES.boxing; assert.equal(verdict(k.guardDrops, 60, 30), "better"); assert.equal(verdict(k.guardDrops, 30, 60), "worse"); assert.equal(verdict(k.fullStraights, 50, 90), "better"); assert.equal(verdict(k.handsLow, 30, 35), null);
 for (const sport of ["boxing", "fitness", "rg"] as const) for (const id of Object.keys(KEY_FIGURES[sport])) for (const l of [en, ru, ro]) { assert.ok(("s." + id) in l, id); assert.ok(("sd." + id) in l, id); }
});
test("squats to parallel: only for squats, by the hip against the knee", () => {
 const fps = 15, squat = (deep: number) => samples(fps * 12, fps, (_, t) => { const p = pose({ knee: 125 + deep * Math.cos(2 * Math.PI * t / 2) }); return p; });
 const make = (exercise: string) => makeReport({ sport: "fitness", exercise, fileName: "s.mp4", fps, threshold: .65, elapsedMs: 1, duration: 12, samples: squat(50) });
 const v = make("squat").scalars.find(s => s.id === "deepReps")?.value; assert.ok(v !== null && v !== undefined && v >= 0 && v <= 100);
 assert.equal(make("curl").scalars.find(s => s.id === "deepReps")?.value, null);
});
test("full-depth squat is an exercise of its own: the hips must go below the knees", () => {
 // Side view: the shin upright, the thigh turned by `down` degrees below the horizontal at the bottom.
 const fps = 15, clip = (down: number) => samples(fps * 14, fps, (_, t) => { const a = (90 + down) * (1 - Math.cos(2 * Math.PI * t / 2)) / 2 * Math.PI / 180, p = pose(), set = (i: number, x: number, y: number) => { p[i] = { ...p[i], x, y, visibility: 1, presence: 1 }; };
  const kx = .45, ky = .7, hx = kx + .2 * Math.sin(a), hy = ky - .2 * Math.cos(a);
  for (const d of [0, 1]) { set(27 + d, .47, .9); set(25 + d, kx, ky); set(23 + d, hx, hy); set(11 + d, hx - .08 * Math.sin(a), hy - .25); }
  return p; });
 const run = (exercise: string, down: number) => { const r = makeReport({ sport: "fitness", exercise, fileName: "s.mp4", fps, threshold: .65, elapsedMs: 1, duration: 14, samples: clip(down) }); return { r, codes: r.findings.map(f => f.code), v: (id: string) => r.scalars.find(s => s.id === id)?.value ?? null }; };
 const low = run("squat_full", 30), par = run("squat_full", -5), plain = run("squat", -5);
 assert.equal(low.v("fullReps"), 100); assert.equal(low.v("deepReps"), null); assert.ok(low.codes.includes("full_squat"));
 assert.equal(par.v("fullReps"), 0); assert.ok(par.codes.includes("not_full_squat"));
 assert.equal(plain.v("deepReps"), 100); assert.equal(plain.v("fullReps"), null); assert.ok(plain.codes.includes("squat_depth"));
});
test("where a set breaks: shorter reps from the 8th on; one slightly short last rep, a slower pace and hidden turning points are not that", () => {
 const reps = (rom: number[], duration = rom.map(() => 2), holes = rom.map(() => 0)) => rom.map((r, i) => ({ driverMin: 60, driverMax: 60 + r, duration: duration[i], peak: i * 2, holes: holes[i] }));
 const w = steadiness(reps([100, 101, 99, 100, 98, 100, 97, 78, 75, 70])); assert.equal(w?.reps, 7); assert.equal(w?.findings[0].params?.from, 8); assert.equal(w?.findings[0].count, 3);
 assert.equal(steadiness(reps([100, 100, 100, 100, 100, 100, 80]))?.reps, 7); assert.equal(steadiness(reps([100, 100, 100, 100, 100, 100, 50]))?.reps, 6);
 const slow = steadiness(reps(Array(8).fill(100), [2, 2, 2, 2, 2, 2.2, 3, 3.4])); assert.equal(slow?.reps, 8); assert.deepEqual(slow?.findings.map(f => f.code), ["set_slows"]);
 assert.equal(steadiness(reps([100, 100, 100, 100, 100, 100, 60, 60], undefined, [0, 0, 0, 0, 0, 0, .2, .2]))?.reps, 8); assert.equal(steadiness(reps([100, 100, 100, 60, 60])), null);
});
test("inside the Mini App: only the known fields of the fragment", () => {
 assert.deepEqual(parseEmbed("#embed=1&act=camera&e=press&l=ru"), { camera: true, exercise: "press", lang: "ru" });
 assert.deepEqual(parseEmbed("#embed=1&e=<b>&l=xx"), { camera: false, exercise: null, lang: null }); assert.equal(parseEmbed("#coach=1&ret=x"), null);
});
test("steps to the bar at the edges of a set are not repetitions; a set that changes legs stays whole", () => {
 const times = Array.from({ length: 9 }, (_, i) => i * 2), cycles = times.map(x => ({ start: x - .5, peak: x, end: x + .5 })), all = (v: number) => times.map(() => v);
 const first = (a: number, b: number, rest: number) => times.map((_, i) => i === 0 ? a : i === 1 ? b : rest);
 const squat = [{ knee: first(100, 33, 66), hip: first(106, 167, 70) }, { knee: first(128, 172, 68).map((v, i) => i < 2 ? v : null), hip: first(144, 171, 70).map((v, i) => i < 2 ? v : null) }];
 assert.equal(trimEdges(cycles, squat, times).length, 7); assert.equal(trimEdges(cycles, [{ knee: all(66), hip: all(70) }], times).length, 9);
 const half = (a: number, b: number) => times.map((_, i) => i < 5 ? a : b), lunge = [{ knee: half(75, 80), hip: half(80, 160) }, { knee: half(80, 75), hip: half(160, 80) }]; assert.equal(trimEdges(cycles, lunge, times).length, 9);
});
test("a punch bag that looks like a large person now and then does not take the athlete's place", () => {
 const man = pose({}).map(p => ({ ...p, x: .5 + (p.x - .5) * .5, y: .45 + p.y * .4 })), bag = pose({}).map(p => ({ ...p, x: .5 + (p.x - .5) * .8, y: p.y * .6 }));
 const clip: Sample[] = Array.from({ length: 60 }, (_, i) => ({ time: i / 15, width: 720, height: 1280, landmarks: [], candidates: i % 3 === 0 ? [bag, man] : [man], people: 1 }) as Sample);
 const t = trackAthlete(clip); assert.ok(t.samples.filter(s => s.landmarks === man).length >= 58); assert.equal(t.athlete.selection, "auto");
 assert.equal(trackAthlete(clip, { index: 0, candidate: 0 }).samples[0].landmarks, bag, "the person's own choice stays");
});
test("the standing leg in a kick: straightening before the contact is measured, a swap of the legs is not", () => {
 const t = Array.from({ length: 45 }, (_, i) => i / 30), knee = (f: (x: number) => number) => t.map(f);
 assert.ok(Math.abs(supportDrive(knee(x => x < .7 ? 135 : Math.min(175, 135 + (x - .7) * 200)), t, 1)! - 40) <= 6);
 assert.equal(supportDrive(knee(() => 172), t, 1), 0, "a leg that stays straight is measured as such");
 assert.ok(supportDrive(knee(x => x < .8 ? 172 : 130), t, 1) === null, "a jump of the angle is the other leg");
 assert.equal(supportDrive(t.map(x => x > .6 ? null : 150), t, 1), null, "a hidden leg is not judged");
});
