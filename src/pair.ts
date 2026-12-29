// Two people in one video (sparring, pads). The model is made for one person: of two it usually returns only the larger or the
// clearer one, now this one and now that one. So the one already found is painted over and the place around is looked at again.
import type { Landmark } from "./types.ts";
import type { PoseEngine } from "./engine.ts";
import { around, back, type Box } from "./core/square.ts";
import { distinctPoses, personGeometry } from "./core/track.ts";
/** Smaller than this against the other one: somebody in the background, a poster. */
const SMALL = .4;
const boxOf = (lms: Landmark[], w: number, h: number): Box | null => { const g = personGeometry(lms, w, h); return g && { x: g.minX, y: g.minY, w: g.maxX - g.minX, h: g.maxY - g.minY }; };

export class Second {
 private canvas = document.createElement("canvas"); private last: Box | null = null; private broken = false;
 constructor(private engine: PoseEngine) {}
 /** The people of this frame with the one the model has missed, if there is one. */
 async complete(picture: HTMLCanvasElement, poses: Landmark[][]): Promise<Landmark[][]> {
  const w = picture.width, h = picture.height, boxes = distinctPoses(poses, w, h).map(k => boxOf(poses[k], w, h)).filter((b): b is Box => !!b), top = Math.max(0, ...boxes.map(b => b.h));
  const main = boxes.find(b => b.h === top) ?? this.last;
  if (this.broken || !main || boxes.filter(b => b.h >= SMALL * top).length > 1) return poses;
  this.last = main;
  const c = around(main, w, h), ctx = this.canvas.getContext("2d", { alpha: false }); if (!ctx) return poses;
  this.canvas.width = this.canvas.height = c.size; ctx.fillStyle = "#777"; ctx.fillRect(0, 0, c.size, c.size); ctx.drawImage(picture, -c.x, -c.y);
  for (const b of boxes) ctx.fillRect(b.x - c.x, b.y - .03 * b.h - c.y, b.w, 1.06 * b.h);
  let found: Landmark[][];
  try { found = await this.engine.find(await createImageBitmap(this.canvas)); }
  catch (error) { if (this.engine.closed) throw error; console.warn("[sport-coach] the second look failed", error); this.broken = true; return poses; }
  const more = found.map(l => back(l, c, w, h)).filter(l => { const b = boxOf(l, w, h); return !!b && b.h >= SMALL * main.h; }); if (!more.length) return poses;
  const all = [...poses, ...more], keep = distinctPoses(all, w, h);
  return all.filter((_, k) => k < poses.length || keep.includes(k));
 }
}
