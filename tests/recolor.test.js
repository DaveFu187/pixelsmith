/*
 * Node test for spritecore.js recolour: nearest colour map and ramp (shade) map.
 * Run: node tests/recolor.test.js
 */
"use strict";

var path = require("path");
var Core = require(path.join(__dirname, "..", "spritecore.js"));

var pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}

function px(list) {
  var out = new Uint8ClampedArray(list.length * 4);
  for (var i = 0; i < list.length; i++) {
    out[i * 4] = list[i][0];
    out[i * 4 + 1] = list[i][1];
    out[i * 4 + 2] = list[i][2];
    out[i * 4 + 3] = list[i][3];
  }
  return out;
}
function at(data, i) {
  return [data[i * 4], data[i * 4 + 1], data[i * 4 + 2], data[i * 4 + 3]];
}
function same(a, b) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}
function col(r, g, b) { return { r: r, g: g, b: b }; }

/* ---- 1. Read colours from a small palette strip image. ---- */
(function () {
  var img = px([
    [255, 0, 0, 255],
    [255, 0, 0, 255],
    [0, 0, 255, 255],
    [10, 200, 10, 255],
    [0, 0, 0, 0]
  ]);
  var cols = Core.colorsFromImage(img);
  check("palette image gives each opaque colour once, in image order",
    cols.length === 3 && same([cols[0].r, cols[0].g, cols[0].b, 255], [255, 0, 0, 255]) &&
    same([cols[1].r, cols[1].g, cols[1].b, 255], [0, 0, 255, 255]) &&
    same([cols[2].r, cols[2].g, cols[2].b, 255], [10, 200, 10, 255]));
  check("palette image reader skips fully transparent pixels", cols.length === 3);
  var capped = Core.colorsFromImage(img, 2);
  check("palette image reader can cap the number of colours", capped.length === 2);
})();

/* ---- 2. Plain nearest colour map on a hand built sheet. ---- */
(function () {
  var sheet = px([
    [200, 20, 20, 255],   // red-ish
    [20, 200, 20, 255],   // green-ish
    [20, 20, 200, 255],   // blue-ish
    [120, 130, 125, 255], // grey-ish
    [200, 20, 20, 128],   // red-ish, half alpha
    [250, 250, 250, 0]    // fully transparent
  ]);
  var before = new Uint8ClampedArray(sheet);
  var pal = [col(220, 10, 10), col(10, 220, 10), col(10, 10, 220), col(128, 128, 128)];
  var out = Core.recolorNearest(sheet, pal);
  check("nearest map: red goes to the red palette colour", same(at(out, 0), [220, 10, 10, 255]));
  check("nearest map: green goes to the green palette colour", same(at(out, 1), [10, 220, 10, 255]));
  check("nearest map: blue goes to the blue palette colour", same(at(out, 2), [10, 10, 220, 255]));
  check("nearest map: grey goes to the grey palette colour", same(at(out, 3), [128, 128, 128, 255]));
  check("nearest map: alpha is kept as it was (128)", same(at(out, 4), [220, 10, 10, 128]));
  check("nearest map: fully transparent pixel stays clear", same(at(out, 5), [0, 0, 0, 0]));
  check("nearest map: the old sheet bytes are not changed", sheet.every(function (v, i) { return v === before[i]; }));

  // Ties go to the first palette colour.
  var tie = Core.recolorNearest(px([[10, 10, 10, 255]]), [col(0, 0, 0), col(20, 20, 20)]);
  check("nearest map: a tie picks the first palette colour", same(at(tie, 0), [0, 0, 0, 255]));

  // Partial alpha pixel maps its RGB and keeps alpha.
  var half = Core.recolorNearest(px([[200, 20, 20, 33]]), [col(220, 10, 10)]);
  check("nearest map: RGB maps and alpha 33 stays 33", same(at(half, 0), [220, 10, 10, 33]));

  var empty = Core.recolorNearest(sheet, []);
  check("nearest map with no palette colours leaves every pixel as it was", empty.every(function (v, i) { return v === before[i]; }));
})();

/* ---- 3. Ramp (shade) map: two sheet ramps to two palette ramps. ---- */
(function () {
  // Three green shades (dark to light) and three brown shades (dark to light).
  var G_D = col(30, 80, 30), G_M = col(60, 140, 50), G_L = col(110, 190, 80);
  var B_D = col(80, 50, 30), B_M = col(130, 85, 45), B_L = col(180, 130, 80);
  // Palette: a warm brown ramp and a cold blue ramp.
  var W_D = col(70, 45, 25), W_M = col(120, 85, 50), W_L = col(175, 135, 90);
  var I_D = col(20, 40, 90), I_M = col(50, 80, 150), I_L = col(110, 150, 210);
  var pal = [W_D, W_M, W_L, I_D, I_M, I_L];

  var sheet = px([
    [G_D.r, G_D.g, G_D.b, 255], [G_M.r, G_M.g, G_M.b, 255], [G_L.r, G_L.g, G_L.b, 255],
    [B_D.r, B_D.g, B_D.b, 255], [B_M.r, B_M.g, B_M.b, 255], [B_L.r, B_L.g, B_L.b, 255],
    [G_M.r, G_M.g, G_M.b, 180],
    [200, 120, 30, 0]
  ]);
  var out = Core.recolorRamp(sheet, pal);
  check("ramp map: dark green goes to the dark blue shade", same(at(out, 0), [I_D.r, I_D.g, I_D.b, 255]));
  check("ramp map: mid green goes to the mid blue shade", same(at(out, 1), [I_M.r, I_M.g, I_M.b, 255]));
  check("ramp map: light green goes to the light blue shade", same(at(out, 2), [I_L.r, I_L.g, I_L.b, 255]));
  check("ramp map: dark brown goes to the dark brown palette shade", same(at(out, 3), [W_D.r, W_D.g, W_D.b, 255]));
  check("ramp map: mid brown goes to the mid brown palette shade", same(at(out, 4), [W_M.r, W_M.g, W_M.b, 255]));
  check("ramp map: light brown goes to the light brown palette shade", same(at(out, 5), [W_L.r, W_L.g, W_L.b, 255]));
  check("ramp map: alpha 180 is kept on a ramped pixel", same(at(out, 6), [I_M.r, I_M.g, I_M.b, 180]));
  check("ramp map: fully transparent pixel stays clear", same(at(out, 7), [0, 0, 0, 0]));

  var ramps = Core.buildRamps([G_D, G_M, G_L, B_D, B_M, B_L]);
  check("ramp grouping puts the greens in one ramp and the browns in another", ramps.length === 2);
  check("ramp grouping sorts every ramp dark to light",
    ramps.every(function (r) { return r.colors.length === 3 && Core.colorsFromImage(px([[r.colors[0].r, r.colors[0].g, r.colors[0].b, 255]])).length === 1; }) &&
    ramps.some(function (r) { return r.colors[0].r === G_D.r && r.colors[2].r === G_L.r; }) &&
    ramps.some(function (r) { return r.colors[0].r === B_D.r && r.colors[2].r === B_L.r; }));
})();

/* ---- 4. Ramp map handles a different number of shade steps. ---- */
(function () {
  // Two green shades map to the darkest and lightest of a three-step blue ramp.
  var gD = col(30, 80, 30), gL = col(110, 190, 80);
  var pD = col(20, 40, 90), pM = col(50, 80, 150), pL = col(110, 150, 210);
  var two = Core.recolorRamp(px([[gD.r, gD.g, gD.b, 255], [gL.r, gL.g, gL.b, 255]]), [pD, pM, pL]);
  check("ramp map with 2 sheet steps and 3 palette steps: dark -> darkest", same(at(two, 0), [pD.r, pD.g, pD.b, 255]));
  check("ramp map with 2 sheet steps and 3 palette steps: light -> lightest", same(at(two, 1), [pL.r, pL.g, pL.b, 255]));

  // Four green shades map to steps 0, 1, 1, 2 of a three-step blue ramp (rounded position).
  var g1 = col(30, 80, 30), g2 = col(55, 105, 40), g3 = col(80, 140, 55), g4 = col(110, 190, 80);
  var four = Core.recolorRamp(px([
    [g1.r, g1.g, g1.b, 255], [g2.r, g2.g, g2.b, 255], [g3.r, g3.g, g3.b, 255], [g4.r, g4.g, g4.b, 255]
  ]), [pD, pM, pL]);
  check("ramp map with 4 sheet steps and 3 palette steps keeps dark and light ends",
    same(at(four, 0), [pD.r, pD.g, pD.b, 255]) && same(at(four, 3), [pL.r, pL.g, pL.b, 255]));
  check("ramp map with 4 sheet steps: both middle steps land on the middle palette step",
    same(at(four, 1), [pM.r, pM.g, pM.b, 255]) && same(at(four, 2), [pM.r, pM.g, pM.b, 255]));

  // One green colour maps to the blue palette step nearest in brightness.
  var one = Core.recolorRamp(px([[50, 100, 50, 255]]), [pD, pM, pL]);
  check("ramp map with one sheet colour picks the palette step nearest in brightness",
    same(at(one, 0), [pM.r, pM.g, pM.b, 255]));
})();

/* ---- 5. Ramp map keeps a grey ramp neutral. ---- */
(function () {
  var k = col(20, 20, 20), g = col(128, 128, 128), w = col(230, 230, 230);
  var pd = col(40, 40, 40), pm = col(140, 140, 140), pl = col(240, 240, 240);
  var out = Core.recolorRamp(px([
    [k.r, k.g, k.b, 255], [g.r, g.g, g.b, 255], [w.r, w.g, w.b, 255]
  ]), [pd, pm, pl]);
  check("ramp map: dark grey goes to dark grey",
    same(at(out, 0), [pd.r, pd.g, pd.b, 255]));
  check("ramp map: mid grey goes to mid grey",
    same(at(out, 1), [pm.r, pm.g, pm.b, 255]));
  check("ramp map: light grey goes to light grey",
    same(at(out, 2), [pl.r, pl.g, pl.b, 255]));
})();

console.log("");
console.log((fail ? "FAILED " + fail : "ALL PASS") + " (" + pass + " passed, " + fail + " failed)");
process.exit(fail ? 1 : 0);
