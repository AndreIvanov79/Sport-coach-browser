import { test } from "node:test"; import assert from "node:assert/strict";
import { createJump } from "../src/ui/jump.ts";
/** A player whose picture is dead until it has been loaded again `cure` times. */
function player(cure: number) {
 const on: Record<string, (() => void)[]> = {}; let frame: ((n: number, m: { mediaTime: number }) => void) | null = null, src: string | null = "blob:x", loads = 0, now = 0;
 const v = { duration: 50, readyState: 2, paused: true, offsetParent: {}, loads: () => loads, getAttribute: () => src, removeAttribute: () => { src = null; }, setAttribute: (_: string, x: string) => { src = x; },
  addEventListener: (k: string, f: () => void) => { (on[k] ??= []).push(f); }, requestVideoFrameCallback: (f: typeof frame) => { frame = f; return 1; },
  load: () => { v.paused = true; now = 0; if (src) { loads++; const f = on.loadedmetadata ?? []; on.loadedmetadata = []; setTimeout(() => f.forEach(x => x()), 5); } }, play: async () => { v.paused = false; }, pause: () => { v.paused = true; },
  get currentTime() { return now; }, set currentTime(t: number) { now = t; if (loads >= cure) setTimeout(() => frame?.(0, { mediaTime: t }), 10); } };
 return v;
}
(globalThis as any).document ??= { hidden: false };
test("a moment of the report: a healthy player just goes there and plays", async () => {
 const v = player(0); let stuck = 0; await createJump(v as any, () => stuck++)(3, true, Promise.resolve()); assert.equal(v.currentTime, 3); assert.equal(v.paused, false); assert.equal(v.loads(), 0); assert.equal(stuck, 0);
});
test("a player with a dead picture is loaded again at the same moment", async () => {
 const v = player(1); let stuck = 0; await createJump(v as any, () => stuck++)(22, true, Promise.resolve()); assert.equal(v.loads(), 1); assert.equal(v.currentTime, 22); assert.equal(v.paused, false); assert.equal(stuck, 0);
 const w = player(9); await createJump(w as any, () => stuck++)(22, true, Promise.resolve()); assert.equal(stuck, 1, "when nothing helps the person is told");
});
