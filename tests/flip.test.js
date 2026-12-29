/*
 * Node test for spritecore.flipRect: flip a frame left-right and up-down.
 * Run: node tests/flip.test.js
 */
"use strict";
const path = require("path");
const Core = require(path.join(__dirname, "..", "spritecore.js"));

let pass = 0, fail = 0;
function check(cond, name) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}

const W = 10, H = 6;
function build() {
  const a = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    a[i] = x * 20 + 3; a[i + 1] = y * 30 + 5; a[i + 2] = x + y * 10; a[i + 3] = 255;
  }
  return a;
}
function same(a, b) { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function px(a, x, y) { const i = (y * W + x) * 4; return [a[i], a[i + 1], a[i + 2], a[i + 3]]; }

const base = build();

// Flip left-right inside rect (2,1,4,3).
let a = new Uint8ClampedArray(base);
Core.flipRect(a, W, H, 2, 1, 4, 3, true);
let ok = true;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const inside = x >= 2 && x < 6 && y >= 1 && y < 4;
  const sx = inside ? 5 - (x - 2) : x;
  const sy = y;
  if (px(a, x, y).join() !== px(base, sx, sy).join()) ok = false;
}
check(ok, "flip left-right mirrors the pixels inside the 4 x 3 rectangle only");
let outside = true;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  if (x >= 2 && x < 6 && y >= 1 && y < 4) continue;
  if (px(a, x, y).join() !== px(base, x, y).join()) outside = false;
}
check(outside, "pixels outside the rectangle do not change");
check(px(a, 2, 1).join() === px(base, 5, 1).join() && px(a, 5, 1).join() === px(base, 2, 1).join(),
  "the left and right edges of the rectangle trade places");
// Flip the same rectangle again: back to the start.
Core.flipRect(a, W, H, 2, 1, 4, 3, true);
check(same(a, base), "flipping left-right twice gives the original pixels");

// Flip up-down inside rect (2,1,4,3).
a = new Uint8ClampedArray(base);
Core.flipRect(a, W, H, 2, 1, 4, 3, false);
ok = true;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const inside = x >= 2 && x < 6 && y >= 1 && y < 4;
  const sx = x;
  const sy = inside ? 3 - (y - 1) : y;
  if (px(a, x, y).join() !== px(base, sx, sy).join()) ok = false;
}
check(ok, "flip up-down mirrors the pixels inside the rectangle only");
check(px(a, 2, 1).join() === px(base, 2, 3).join() && px(a, 2, 3).join() === px(base, 2, 1).join(),
  "the top and bottom rows of the rectangle trade places");
Core.flipRect(a, W, H, 2, 1, 4, 3, false);
check(same(a, base), "flipping up-down twice gives the original pixels");

// A rectangle that runs past the sheet edge is clipped, not an error.
a = new Uint8ClampedArray(base);
Core.flipRect(a, W, H, 8, 4, 5, 5, true);
const clipped = (y, x) => px(a, Math.min(W - 1, x), y).join();
check(a.length === base.length && clipped(4, 8) === px(base, 9, 4).join() && clipped(4, 9) === px(base, 8, 4).join(),
  "a rectangle past the sheet edge clips to the sheet and flips what is inside");
check(px(a, 8, 5).join() === px(base, 9, 5).join(), "the clipped rectangle flips rows inside the sheet edge too");
check(px(a, 7, 4).join() === px(base, 7, 4).join() && px(a, 9, 3).join() === px(base, 9, 3).join(), "pixels outside a clipped rectangle stay the same");

console.log("\n" + (fail ? "FAILED " + fail : "ALL PASS") + " (" + pass + " passed, " + fail + " failed)");
process.exit(fail ? 1 : 0);
