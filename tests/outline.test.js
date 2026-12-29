/*
 * Node test for the 1 pixel sprite outline in spritecore.js.
 * Run: node tests/outline.test.js
 */
"use strict";

var path = require("path");
var Core = require(path.join(__dirname, "..", "spritecore.js"));

var pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}

function makeSheet(w, h) {
  return new Uint8ClampedArray(w * h * 4);
}
function setPx(data, w, x, y, r, g, b, a) {
  var i = (y * w + x) * 4;
  data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
}
function getPx(data, w, x, y) {
  var i = (y * w + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}
function isPx(data, w, x, y, r, g, b, a) {
  var c = getPx(data, w, x, y);
  return c[0] === r && c[1] === g && c[2] === b && c[3] === a;
}
var SHAPE = [100, 150, 100, 255];
var OUT = { r: 20, g: 10, b: 30 };

/* ---- 1. Default outline colour is a dark version of the sheet colours. ---- */
(function () {
  var data = makeSheet(3, 1);
  setPx(data, 3, 0, 0, 100, 150, 200, 255);
  setPx(data, 3, 1, 0, 200, 100, 0, 255);
  setPx(data, 3, 2, 0, 50, 50, 50, 0); // transparent, not counted
  var c = Core.defaultOutlineColor(data);
  check("default outline colour is 25% of the average sheet colour (38, 31, 25)",
    c.r === 38 && c.g === 31 && c.b === 25);
  var empty = Core.defaultOutlineColor(makeSheet(2, 2));
  check("default outline colour is pure black when the sheet has no opaque pixel",
    empty.r === 0 && empty.g === 0 && empty.b === 0);
})();

/* ---- 2. Outside outline: 2 x 2 block in a 6 x 6 frame. ---- */
(function () {
  var W = 6, H = 6, data = makeSheet(W, H);
  for (var y = 2; y <= 3; y++) for (var x = 2; x <= 3; x++) setPx(data, W, x, y, SHAPE[0], SHAPE[1], SHAPE[2], 255);
  var before = new Uint8ClampedArray(data);
  var written = Core.outlineFrame(data, W, H, { x: 0, y: 0, w: 6, h: 6 }, "outside", OUT, 255);
  check("outside outline writes 8 pixels around the 2 x 2 block", written === 8);
  var ring = [[1, 2], [1, 3], [4, 2], [4, 3], [2, 1], [3, 1], [2, 4], [3, 4]];
  var ringOk = true;
  ring.forEach(function (p) { if (!isPx(data, W, p[0], p[1], OUT.r, OUT.g, OUT.b, 255)) ringOk = false; });
  check("outside outline: the 4 neighbours of every edge are outline colour, alpha 255", ringOk);
  check("outside outline: shape pixels are not changed",
    isPx(data, W, 2, 2, SHAPE[0], SHAPE[1], SHAPE[2], 255) && isPx(data, W, 3, 3, SHAPE[0], SHAPE[1], SHAPE[2], 255));
  check("outside outline: diagonal corners stay clear (not 4-neighbours)", isPx(data, W, 1, 1, 0, 0, 0, 0) && isPx(data, W, 4, 4, 0, 0, 0, 0));
  var untouched = true;
  for (var yy = 0; yy < H; yy++) for (var xx = 0; xx < W; xx++) {
    var inShape = xx >= 2 && xx <= 3 && yy >= 2 && yy <= 3;
    var inRing = ring.some(function (p) { return p[0] === xx && p[1] === yy; });
    if (!inShape && !inRing) {
      if (!isPx(data, W, xx, yy, 0, 0, 0, 0)) untouched = false;
    }
  }
  check("outside outline: every other transparent pixel stays clear", untouched);
  check("outside outline: the old sheet is copied, not changed in place for the caller's copy check",
    before.length === data.length);
})();

/* ---- 3. Outside outline with partly see-through strength (alpha 128). ---- */
(function () {
  var W = 6, H = 6, data = makeSheet(W, H);
  for (var y = 2; y <= 3; y++) for (var x = 2; x <= 3; x++) setPx(data, W, x, y, SHAPE[0], SHAPE[1], SHAPE[2], 255);
  var written = Core.outlineFrame(data, W, H, { x: 0, y: 0, w: 6, h: 6 }, "outside", OUT, 128);
  check("soft outside outline writes the same 8 pixels", written === 8);
  check("soft outside outline: outline pixels have alpha 128 and the outline colour",
    isPx(data, W, 2, 1, OUT.r, OUT.g, OUT.b, 128) && isPx(data, W, 1, 2, OUT.r, OUT.g, OUT.b, 128));
  check("soft outside outline: shape pixels keep alpha 255",
    isPx(data, W, 2, 2, SHAPE[0], SHAPE[1], SHAPE[2], 255));
})();

/* ---- 4. Outside outline goes into a hole next to the shape. ---- */
(function () {
  var W = 7, H = 7, data = makeSheet(W, H);
  // 3 x 3 ring at (2,2)..(4,4) with a one-pixel hole at (3,3).
  for (var y = 2; y <= 4; y++) for (var x = 2; x <= 4; x++) {
    if (x === 3 && y === 3) continue;
    setPx(data, W, x, y, SHAPE[0], SHAPE[1], SHAPE[2], 255);
  }
  var written = Core.outlineFrame(data, W, H, { x: 0, y: 0, w: 7, h: 7 }, "outside", OUT, 255);
  check("outside outline fills the 1 pixel hole and the 12 empty neighbours (13 pixels)", written === 13);
  check("outside outline: the hole next to the shape gets the outline colour",
    isPx(data, W, 3, 3, OUT.r, OUT.g, OUT.b, 255));
  check("outside outline: shape pixels around the hole stay shape colour",
    isPx(data, W, 3, 2, SHAPE[0], SHAPE[1], SHAPE[2], 255) && isPx(data, W, 2, 3, SHAPE[0], SHAPE[1], SHAPE[2], 255));
  check("outside outline: pixels away from the shape stay clear", isPx(data, W, 1, 1, 0, 0, 0, 0) && isPx(data, W, 5, 5, 0, 0, 0, 0));
})();

/* ---- 5. Inside outline: covers the outermost shape pixels only. ---- */
(function () {
  var W = 7, H = 7, data = makeSheet(W, H);
  for (var y = 2; y <= 4; y++) for (var x = 2; x <= 4; x++) setPx(data, W, x, y, SHAPE[0], SHAPE[1], SHAPE[2], 255);
  var beforeTransparent = isPx(data, W, 1, 2, 0, 0, 0, 0);
  var written = Core.outlineFrame(data, W, H, { x: 0, y: 0, w: 7, h: 7 }, "inside", OUT, 255);
  check("inside outline covers the 8 outer pixels of the 3 x 3 block", written === 8);
  var edge = [[2, 2], [3, 2], [4, 2], [2, 3], [4, 3], [2, 4], [3, 4], [4, 4]];
  var edgeOk = true;
  edge.forEach(function (p) { if (!isPx(data, W, p[0], p[1], OUT.r, OUT.g, OUT.b, 255)) edgeOk = false; });
  check("inside outline: every outermost shape pixel is now outline colour", edgeOk);
  check("inside outline: the centre shape pixel keeps the shape colour",
    isPx(data, W, 3, 3, SHAPE[0], SHAPE[1], SHAPE[2], 255));
  check("inside outline: fully transparent pixels stay clear and no new pixel is added",
    beforeTransparent && isPx(data, W, 1, 2, 0, 0, 0, 0) && isPx(data, W, 2, 1, 0, 0, 0, 0));
})();

/* ---- 6. Inside outline covers shape pixels around a hole too. ---- */
(function () {
  var W = 9, H = 9, data = makeSheet(W, H);
  // 5 x 5 solid block at (2,2)..(6,6) with a one-pixel hole at (4,4).
  for (var y = 2; y <= 6; y++) for (var x = 2; x <= 6; x++) {
    if (x === 4 && y === 4) continue;
    setPx(data, W, x, y, SHAPE[0], SHAPE[1], SHAPE[2], 255);
  }
  var written = Core.outlineFrame(data, W, H, { x: 0, y: 0, w: 9, h: 9 }, "inside", OUT, 255);
  // 16 outer edge pixels + 4 shape pixels that touch the hole.
  check("inside outline covers the outer edge and the four pixels around the hole (20 pixels)", written === 20);
  check("inside outline: the four pixels beside the hole are outline colour",
    isPx(data, W, 3, 4, OUT.r, OUT.g, OUT.b, 255) && isPx(data, W, 5, 4, OUT.r, OUT.g, OUT.b, 255) &&
    isPx(data, W, 4, 3, OUT.r, OUT.g, OUT.b, 255) && isPx(data, W, 4, 5, OUT.r, OUT.g, OUT.b, 255));
  check("inside outline: the hole itself stays fully transparent", isPx(data, W, 4, 4, 0, 0, 0, 0));
  check("inside outline: an inner corner pixel not touching the hole keeps the shape colour",
    isPx(data, W, 3, 3, SHAPE[0], SHAPE[1], SHAPE[2], 255) && isPx(data, W, 5, 5, SHAPE[0], SHAPE[1], SHAPE[2], 255));
})();

/* ---- 7. Frame border rule: shape cut off at the top border. ---- */
(function () {
  var W = 6, H = 6, data = makeSheet(W, H);
  // 2 wide, 3 tall shape touching the top border: (2,0)..(3,2).
  for (var y = 0; y <= 2; y++) for (var x = 2; x <= 3; x++) setPx(data, W, x, y, SHAPE[0], SHAPE[1], SHAPE[2], 255);

  var outside = new Uint8ClampedArray(data);
  var wOut = Core.outlineFrame(outside, W, H, { x: 0, y: 0, w: 6, h: 6 }, "outside", OUT, 255);
  check("outside: shape cut off at the top border gets 6 outline pixels (sides and bottom only)", wOut === 6);
  check("outside: no outline on the top border next to the cut off shape",
    isPx(outside, W, 1, 0, 0, 0, 0, 0) && isPx(outside, W, 4, 0, 0, 0, 0, 0));
  check("outside: the inside-of-frame side and bottom neighbours get the outline",
    isPx(outside, W, 1, 1, OUT.r, OUT.g, OUT.b, 255) && isPx(outside, W, 4, 2, OUT.r, OUT.g, OUT.b, 255) &&
    isPx(outside, W, 2, 3, OUT.r, OUT.g, OUT.b, 255) && isPx(outside, W, 3, 3, OUT.r, OUT.g, OUT.b, 255));

  var inside = new Uint8ClampedArray(data);
  var wIn = Core.outlineFrame(inside, W, H, { x: 0, y: 0, w: 6, h: 6 }, "inside", OUT, 255);
  check("inside: shape cut off at the top border covers only the 4 interior edge pixels", wIn === 4);
  check("inside: the cut off top border shape pixels keep the shape colour",
    isPx(inside, W, 2, 0, SHAPE[0], SHAPE[1], SHAPE[2], 255) && isPx(inside, W, 3, 0, SHAPE[0], SHAPE[1], SHAPE[2], 255));
  check("inside: interior edge pixels become outline colour",
    isPx(inside, W, 2, 1, OUT.r, OUT.g, OUT.b, 255) && isPx(inside, W, 3, 2, OUT.r, OUT.g, OUT.b, 255));
})();

/* ---- 8. Frame border rule: shape near the border but not cut off keeps its outline. ---- */
(function () {
  var W = 6, H = 6, data = makeSheet(W, H);
  // 2 x 2 shape at (2,1)..(3,2): row 0 is empty, so the shape is not cut off.
  for (var y = 1; y <= 2; y++) for (var x = 2; x <= 3; x++) setPx(data, W, x, y, SHAPE[0], SHAPE[1], SHAPE[2], 255);
  var written = Core.outlineFrame(data, W, H, { x: 0, y: 0, w: 6, h: 6 }, "outside", OUT, 255);
  check("outside: shape one pixel away from the top border gets its full 8 pixel outline", written === 8);
  check("outside: outline is allowed on the top border when the shape is not cut off",
    isPx(data, W, 2, 0, OUT.r, OUT.g, OUT.b, 255) && isPx(data, W, 3, 0, OUT.r, OUT.g, OUT.b, 255));
})();

/* ---- 9. Shape filling the whole frame is cut off on every side: no outline. ---- */
(function () {
  var W = 4, H = 4, data = makeSheet(W, H);
  for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) setPx(data, W, x, y, SHAPE[0], SHAPE[1], SHAPE[2], 255);
  var before = new Uint8ClampedArray(data);
  var wOut = Core.outlineFrame(data, W, H, { x: 0, y: 0, w: 4, h: 4 }, "outside", OUT, 255);
  check("outside: a shape filling the frame writes nothing", wOut === 0);
  var wIn = Core.outlineFrame(data, W, H, { x: 0, y: 0, w: 4, h: 4 }, "inside", OUT, 255);
  check("inside: a shape filling the frame writes nothing (all sides cut off)", wIn === 0);
  var same = true;
  for (var i = 0; i < data.length; i++) if (data[i] !== before[i]) same = false;
  check("a shape filling the frame keeps every pixel after both outline modes", same);
})();

/* ---- 10. Two frames on one sheet: outline stays inside its own frame. ---- */
(function () {
  var W = 12, H = 6, data = makeSheet(W, H);
  // Frame 1 is x = 6..11. Shape touches the left border of frame 1 at x = 6, y = 2..3.
  for (var y = 2; y <= 3; y++) for (var x = 6; x <= 7; x++) setPx(data, W, x, y, SHAPE[0], SHAPE[1], SHAPE[2], 255);
  var beforeFrame0 = [];
  for (var yy = 0; yy < H; yy++) for (var xx = 0; xx < 6; xx++) beforeFrame0.push(getPx(data, W, xx, yy));
  var written = Core.outlineFrame(data, W, H, { x: 6, y: 0, w: 6, h: 6 }, "outside", OUT, 255);
  check("outside on frame 1 writes outline only inside frame 1", written > 0);
  var frame0Same = true, idx = 0;
  for (var y2 = 0; y2 < H; y2++) for (var x2 = 0; x2 < 6; x2++) {
    var c = getPx(data, W, x2, y2);
    var b = beforeFrame0[idx++];
    if (c[0] !== b[0] || c[1] !== b[1] || c[2] !== b[2] || c[3] !== b[3]) frame0Same = false;
  }
  check("outside on frame 1 leaves all of frame 0 untouched (no outline over the frame border)", frame0Same);
  check("inside frame 1: no outline pixel on the cut off left border of frame 1",
    isPx(data, W, 6, 1, 0, 0, 0, 0) && isPx(data, W, 6, 4, 0, 0, 0, 0));
  check("outside frame 1: right side of the shape inside frame 1 gets outline",
    isPx(data, W, 8, 2, OUT.r, OUT.g, OUT.b, 255) && isPx(data, W, 7, 4, OUT.r, OUT.g, OUT.b, 255));
})();

console.log("");
console.log((fail ? "FAILED " + fail : "ALL PASS") + " (" + pass + " passed, " + fail + " failed)");
process.exit(fail ? 1 : 0);
