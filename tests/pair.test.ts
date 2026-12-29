import { test } from "node:test";
import assert from "node:assert/strict";
import { around, back } from "../src/core/square.ts";
import type { Landmark } from "../src/types.ts";

test("the place around a person is looked at large, and the points come back to their places", () => {
 // Small fighters in an upright picture: the square is the width of the picture, at their height.
 const c = around({ x: 40, y: 360, w: 100, h: 200 }, 474, 854);
 assert.equal(c.size, 474); assert.equal(c.x, 0); assert.equal(c.y, 460 - 237);
 // At the edge the square stays inside; a picture narrower than the square is centred in it.
 assert.equal(around({ x: 900, y: 100, w: 60, h: 300 }, 960, 540).x, 960 - 600);
 const tall = around({ x: 100, y: 100, w: 200, h: 400 }, 474, 854); assert.equal(tall.size, 800); assert.equal(tall.x, (474 - 800) / 2);
 const at = { x: 300, y: 500 }, p = { x: (at.x - c.x) / c.size, y: (at.y - c.y) / c.size, z: .1, visibility: 1 } as Landmark, [q] = back([p], c, 474, 854);
 assert.ok(Math.abs(q.x * 474 - at.x) < 1e-6 && Math.abs(q.y * 854 - at.y) < 1e-6);
});
