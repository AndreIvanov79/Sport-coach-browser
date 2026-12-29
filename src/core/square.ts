// A square part of a frame, for looking at a small person closer (src/pair.ts).
import type { Landmark } from "../types.ts";
export type Box = { x: number; y: number; w: number; h: number };
/** The square to look at: twice the person's height, not less than the shorter side of the picture. */
export function around(b: Box, w: number, h: number): { x: number; y: number; size: number } {
 const size = Math.round(Math.min(Math.max(w, h), Math.max(Math.min(w, h), 2 * b.h))), place = (centre: number, all: number) => all <= size ? (all - size) / 2 : Math.min(Math.max(0, centre - size / 2), all - size);
 return { x: place(b.x + b.w / 2, w), y: place(b.y + b.h / 2, h), size };
}
/** From fractions of the square to fractions of the picture; depth is in the same units as x. */
export const back = (lms: Landmark[], c: { x: number; y: number; size: number }, w: number, h: number): Landmark[] => lms.map(p => ({ ...p, x: (p.x * c.size + c.x) / w, y: (p.y * c.size + c.y) / h, z: p.z * c.size / w }));
