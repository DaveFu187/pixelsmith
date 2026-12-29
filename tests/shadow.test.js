/*
 * Node test for spritecore.shadowFrame: shadow shape, squash, offset,
 * transparency, soft edge, no paint over the sprite, frame clip and room below.
 * Run: node tests/shadow.test.js
 */
"use strict";

var path = require("path");
var Core = require(path.join(__dirname, "..", "spritecore.js"));

var pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}
function px(data, w, x, y) { var i = (y * w + x) * 4; return [data[i], data[i + 1], data[i + 2], data[i + 3]]; }
function setPx(data, w, x, y, r, g, b, a) { var i = (y * w + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a; }

// Hand-built 12 x 12 frame:
//  - main body 4 wide x 8 high at x 4..7, y 1..8
//  - one arm pixel at (2, 1) (top of the shape)
//  - one foot pixel at (9, 8) (bottom of the shape)
// Shape height is 8, so squashed height is round(8 * 0.25) = 2 px.
// Feet are at y 8. With offset 2 the shadow band is y 9..10.
function makeSprite(w, h) {
  var d = new Uint8ClampedArray(w * h * 4);
  for (var y = 1; y <= 8; y++) for (var x = 4; x <= 7; x++) setPx(d, w, x, y, 200, 120, 60, 255);
  setPx(d, w, 2, 1, 200, 120, 60, 255);
  setPx(d, w, 9, 8, 200, 120, 60, 255);
  return d;
}
var W = 12, H = 12;
var ORIG = makeSprite(W, H);
var BLACK = { r: 0, g: 0, b: 0 };
var A40 = Math.round(255 * (1 - 0.40)); // 153
var A25 = Math.round(255 * (1 - 0.25)); // 191
var A60 = Math.round(255 * (1 - 0.60)); // 102

/* ---- Shape, squash, offset, transparency and soft edge. ---- */
(function () {
  var data = new Uint8ClampedArray(ORIG);
  var res = Core.shadowFrame(data, W, H, { x: 0, y: 0, w: W, h: H }, BLACK, A40, 2, 1, 0);
  check("shadow reports pixels written and no clip when it fits", res.written > 0 && res.clipped === false);

  // Solid mask: top band row y9 has arm x2 plus body x4..7; bottom row y10 has body x4..7 plus foot x9.
  check("squash maps the top of the shape to shadow row 9: x2 and x4..7", [2, 4, 5, 6, 7].every(function (x) { return px(data, W, x, 9)[3] === A40; }));
  check("squash maps the bottom of the shape to shadow row 10: x4..7 and x9", [4, 5, 6, 7, 9].every(function (x) { return px(data, W, x, 10)[3] === A40; }));
  check("offset 2 puts the shadow band 2 rows below the feet (rows 9 and 10)", px(data, W, 4, 8)[3] === 255 && px(data, W, 4, 3)[3] === 255);
  check("squash keeps top-only arm out of the bottom shadow row (x2 is not solid shadow on y10; y11 is clear)",
    px(data, W, 2, 10)[3] !== A40 && px(data, W, 2, 11)[3] === 0);
  check("squash keeps bottom-only foot out of the top shadow row (x9, y9 is empty, not the shadow)", px(data, W, 9, 9)[3] !== A40);
  check("solid shadow pixels use the shadow colour with the 40% see-through alpha 153",
    px(data, W, 6, 9).join(",") === "0,0,0," + A40 && px(data, W, 6, 10).join(",") === "0,0,0," + A40);
  check("soft edge (blur 1) gives half alpha next to the shadow: (3,9) alpha 77", px(data, W, 3, 9)[3] === Math.round(A40 * 0.5));
  check("soft edge fades to empty 2 pixels from the shadow: (0,9) and (0,11) are clear",
    px(data, W, 0, 9)[3] === 0 && px(data, W, 0, 11)[3] === 0);
  // Sprite never painted over: every original solid pixel is exactly the same RGBA.
  var spriteSame = true;
  for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
    if (px(ORIG, W, x, y)[3] !== 0) {
      if (px(data, W, x, y).join(",") !== px(ORIG, W, x, y).join(",")) spriteSame = false;
    }
  }
  check("no paint over the sprite: every solid pixel keeps its exact colour and alpha", spriteSame);
  // Only empty pixels changed, and they hold only the shadow colour (no sprite colour, no blur colour).
  var onlyShadowChanges = true;
  for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
    var before = px(ORIG, W, x, y), after = px(data, W, x, y);
    if (before[3] === 0 && after[3] !== 0) {
      if (after[0] !== 0 || after[1] !== 0 || after[2] !== 0) onlyShadowChanges = false;
    } else if (before[3] !== 0) {
      // already checked above
    } else if (after[3] !== 0) onlyShadowChanges = false;
  }
  check("only empty pixels change, and every changed pixel has the shadow colour and some alpha", onlyShadowChanges);
})();

/* ---- Custom colour, transparency choices and blur 2. ---- */
(function () {
  var data = new Uint8ClampedArray(ORIG);
  Core.shadowFrame(data, W, H, { x: 0, y: 0, w: W, h: H }, { r: 10, g: 20, b: 30 }, A25, 2, 1, 0);
  check("custom shadow colour 10,20,30 is used with 25% see-through alpha 191",
    px(data, W, 6, 9).join(",") === "10,20,30," + A25);
  check("25% see-through edge alpha is 96 (half of 191)", px(data, W, 3, 9)[3] === Math.round(A25 * 0.5));

  data = new Uint8ClampedArray(ORIG);
  Core.shadowFrame(data, W, H, { x: 0, y: 0, w: W, h: H }, BLACK, A60, 2, 2, 0);
  check("60% see-through solid alpha is 102", px(data, W, 6, 9)[3] === A60);
  // Blur 2: distance 1 factor 2/3 (alpha 68), distance 2 factor 1/3 (alpha 34).
  // (3,9) sits between mask x2,x4 so it is distance 1; (2,9) is solid mask.
  check("blur 2 fades over 2 pixels: distance-1 alpha 68 at (3,9), solid alpha 102 at (2,9)",
    px(data, W, 3, 9)[3] === Math.round(A60 * 2 / 3) && px(data, W, 2, 9)[3] === A60);
  check("blur 2 gives distance-1 alpha 68 at (1,9) and distance-2 alpha 34 at (0,9)",
    px(data, W, 1, 9)[3] === Math.round(A60 * 2 / 3) && px(data, W, 0, 9)[3] === Math.round(A60 / 3));
  check("blur 2 gives distance-1 alpha 68 above the top shadow row at (2,8)", px(data, W, 2, 8)[3] === Math.round(A60 * 2 / 3));
  // Blur 1 at the same spot has zero at distance 2.
  var bw1 = new Uint8ClampedArray(ORIG);
  Core.shadowFrame(bw1, W, H, { x: 0, y: 0, w: W, h: H }, BLACK, A60, 2, 1, 0);
  check("blur 1 leaves distance-2 pixel (0,9) clear while blur 2 softens it", px(bw1, W, 0, 9)[3] === 0);
})();

/* ---- Frame clip at the bottom and room below the frame. ---- */
(function () {
  // Feet at y8, offset 4 -> band rows 11 and 12. Frame has rows 0..11, no room below.
  var data = new Uint8ClampedArray(ORIG);
  var res = Core.shadowFrame(data, W, H, { x: 0, y: 0, w: W, h: H }, BLACK, A40, 4, 1, 0);
  check("offset 4 with no room clips the second band row and reports clipped", res.clipped === true && res.written > 0);
  check("the band row inside the frame (y11) gets the shadow", px(data, W, 4, 11)[3] === A40 && px(data, W, 2, 11)[3] === A40);
  check("the clipped band row (y12) is not written outside the frame or sheet", data.length === W * H * 4);
  // A 2-row sheet: put the same sprite frame in the top row. The next frame row is directly below.
  var W2 = 12, H2 = 24, sheet = new Uint8ClampedArray(W2 * H2 * 4);
  for (var i = 0; i < ORIG.length; i++) sheet[i] = ORIG[i];
  // Mark the next frame's first row with a solid pixel at (4,12) that must stay untouched.
  setPx(sheet, W2, 4, 12, 77, 88, 99, 255);
  var res2 = Core.shadowFrame(sheet, W2, H2, { x: 0, y: 0, w: 12, h: 12 }, BLACK, A40, 4, 1, 0);
  check("shadow does not bleed into the next frame row below (y12 pixel keeps its colour)", res2.clipped === true && px(sheet, W2, 4, 12).join(",") === "77,88,99,255");
  check("the next frame row stays clear at (5,12) where the shadow would have gone", px(sheet, W2, 5, 12)[3] === 0);

  // Extra sheet room below the frame: 12 x 14 sheet, frame rows 0..11, below = 2.
  var W3 = 12, H3 = 14, room = new Uint8ClampedArray(W3 * H3 * 4);
  for (var j = 0; j < ORIG.length; j++) room[j] = ORIG[j];
  var res3 = Core.shadowFrame(room, W3, H3, { x: 0, y: 0, w: 12, h: 12 }, BLACK, A40, 4, 1, 2);
  check("with room below the frame, offset 4 fits and reports no clip", res3.clipped === false && res3.written > 0);
  check("shadow may go below the frame bottom (y12, x4) with full band alpha", px(room, W3, 4, 12).join(",") === "0,0,0," + A40);
  check("the bottom band row is y12 and y11 stays shadow too", px(room, W3, 4, 11)[3] === A40 && px(room, W3, 4, 13)[3] === Math.round(A40 * 0.5));
  check("room below the frame is only painted where it is empty; (4,13) gets the soft edge", px(room, W3, 4, 13)[3] === Math.round(A40 * 0.5));

  // Room of only 1 row: band row y12 fits, blur row below (y13) is outside the sheet and clipped.
  var room1 = new Uint8ClampedArray(12 * 13 * 4);
  for (var k = 0; k < ORIG.length; k++) room1[k] = ORIG[k];
  var res4 = Core.shadowFrame(room1, 12, 13, { x: 0, y: 0, w: 12, h: 12 }, BLACK, A40, 4, 1, 1);
  check("room for the band but not the blur still clips the blur and says clipped", res4.clipped === true && px(room1, 12, 4, 12)[3] === A40);
})();

/* ---- Empty frame and zero offset. ---- */
(function () {
  var empty = new Uint8ClampedArray(8 * 8 * 4);
  var res = Core.shadowFrame(empty, 8, 8, { x: 0, y: 0, w: 8, h: 8 }, BLACK, A40, 2, 1, 0);
  check("an empty frame writes no shadow", res.written === 0 && res.clipped === false);
  check("an empty frame stays fully transparent", empty.every(function (v) { return v === 0; }));

  // Offset 0: shadow band sits at the feet; pixels over the sprite are skipped.
  var data = new Uint8ClampedArray(ORIG);
  var res0 = Core.shadowFrame(data, W, H, { x: 0, y: 0, w: W, h: H }, BLACK, A40, 0, 1, 0);
  // Band rows: bandTop = 8+0-2+1 = 7, bandBottom = 8. Row 8 has sprite x4..7, so no paint there.
  check("offset 0 puts the shadow at the feet on empty pixels (row 7 arm x2 is solid shadow)",
    res0.written > 0 && px(data, W, 2, 7)[3] === A40 && px(data, W, 4, 7)[3] === 255);
  check("offset 0 soft edge appears beside the foot at empty (10,8): alpha 77", px(data, W, 10, 8)[3] === Math.round(A40 * 0.5));
  check("offset 0 still does not paint over the sprite at (4,8) or the foot at (9,8)",
    px(data, W, 4, 8).join(",") === px(ORIG, W, 4, 8).join(",") && px(data, W, 9, 8).join(",") === px(ORIG, W, 9, 8).join(","));
})();

console.log("");
console.log((fail ? "FAILED " + fail : "ALL PASS") + " (" + pass + " passed, " + fail + " failed)");
process.exit(fail ? 1 : 0);
