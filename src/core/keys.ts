import type { Report, Scalar, Sport } from "../types.ts";
/**
 * What the athlete and the coach see first, in this order. A figure is here only when it says what to work on or whether it got
 * better since last time; everything else stays in the report under "For specialists". `better` is the way to go.
 */
export type KeyFigure = { better: "up" | "down" | null; /** A smaller change is within what the camera and the net give by themselves. */ step: number };
export const KEY_FIGURES: Record<Sport, Record<string, KeyFigure>> = {
 boxing: { guardDrops: { better: "down", step: 10 }, handsLow: { better: "down", step: 10 }, elbowOpen: { better: "down", step: 10 }, fullStraights: { better: "up", step: 10 }, punchSpeed: { better: "up", step: 150 }, supportLeg: { better: null, step: 10 } },
 fitness: { reps: { better: "up", step: 1 }, deepReps: { better: "up", step: 10 }, fullReps: { better: "up", step: 10 }, steadyReps: { better: "up", step: 1 }, hold: { better: "up", step: 2 }, cycleTime: { better: null, step: .3 }, lrAsymmetry: { better: "down", step: 5 } },
 rg: { maxSplit: { better: "up", step: 5 }, maxLegLift: { better: "up", step: 5 }, longestBalance: { better: "up", step: .3 }, rotationTurns: { better: "up", step: .5 }, dBody: { better: "up", step: .1 }, eDeductions: { better: "down", step: .1 } }
};
export const isKey = (sport: Sport, id: string): boolean => id in KEY_FIGURES[sport];
export const keyScalars = (r: Pick<Report, "sport" | "scalars">): Scalar[] => Object.keys(KEY_FIGURES[r.sport]).flatMap(id => r.scalars.filter(s => s.id === id));
/** Better or worse than before; null when the change is too small to tell or has no good direction. */
export function verdict(f: KeyFigure | undefined, before: number, after: number): "better" | "worse" | null {
 const d = after - before; if (!f?.better || Math.abs(d) < f.step - 1e-9) return null;
 return (d > 0) === (f.better === "up") ? "better" : "worse";
}
