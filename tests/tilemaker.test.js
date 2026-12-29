/*
 * Node test for tilemaker.js: edge rule across joins, count, palette and
 * clear differences between variants.
 * Run: node tests/tilemaker.test.js
 */
"use strict";

var path = require("path");
var TileMaker = require(path.join(__dirname, "..", "tilemaker.js"));

var pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}

var SIZE = 32;
var palette = [
  [58, 122, 52, 255],
  [86, 154, 68, 255],
  [112, 180, 82, 255],
  [42, 92, 44, 255],
  [138, 118, 70, 255]
];

function makeGrassTile(size) {
  var d = new Uint8ClampedArray(size * size * 4);
  for (var y = 0; y < size; y++) {
    for (var x = 0; x < size; x++) {
      var idx = (x * 7 + y * 13 + ((x * y) % 5) + ((x * x + y * y) % 3)) % palette.length;
      var c = palette[idx];
      var i = (y * size + x) * 4;
      d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c[3];
    }
  }
  return d;
}
function px(data, size, x, y) {
  var i = (y * size + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}
function pxStr(data, size, x, y) { return px(data, size, x, y).join(","); }
function paletteKey(c) { return c.join(","); }
function paletteOf(data) {
  var set = {};
  for (var i = 0; i < data.length; i += 4) set[data[i] + "," + data[i + 1] + "," + data[i + 2] + "," + data[i + 3]] = true;
  return Object.keys(set).sort();
}
function innerDiff(a, b, size) {
  var n = 0;
  for (var y = 2; y < size - 2; y++) for (var x = 2; x < size - 2; x++) {
    if (pxStr(a, size, x, y) !== pxStr(b, size, x, y)) n++;
  }
  return n;
}

var TILE = makeGrassTile(SIZE);
var ORIG_PALETTE = paletteOf(TILE);

/* ---- Run for counts 3 to 6. ---- */
var result4 = null;
[3, 4, 5, 6].forEach(function (count) {
  var res = TileMaker.makeVariants(TILE, SIZE, count);
  if (count === 4) result4 = res;
  check("count " + count + ": makes exactly " + count + " variants at " + SIZE + " x " + SIZE,
    res.variants.length === count && res.variants.every(function (v) { return v.length === SIZE * SIZE * 4; }));
  check("count " + count + ": sheet is " + (SIZE * count) + " x " + SIZE + " with all variants in one row",
    res.json.width === SIZE * count && res.json.height === SIZE && res.sheet.length === SIZE * count * SIZE * 4);
  check("count " + count + ": JSON has tileSize " + SIZE + " and count " + count,
    res.json.tileSize === SIZE && res.json.count === count && res.json.columns === count && res.json.rows === 1);
  var sheetOk = true;
  for (var k = 0; k < count && sheetOk; k++) {
    for (var y = 0; y < SIZE && sheetOk; y++) for (var x = 0; x < SIZE; x++) {
      var si = (y * SIZE + x) * 4;
      var di = (y * (SIZE * count) + k * SIZE + x) * 4;
      if (res.sheet[di] !== res.variants[k][si] || res.sheet[di + 1] !== res.variants[k][si + 1] ||
          res.sheet[di + 2] !== res.variants[k][si + 2] || res.sheet[di + 3] !== res.variants[k][si + 3]) { sheetOk = false; break; }
    }
  }
  check("count " + count + ": sheet pixels hold each variant in its own column", sheetOk);
});

var variants = result4.variants;

/* ---- Edge ring is the original tile on every variant. ---- */
var allEdgesOriginal = true;
variants.forEach(function (v, vi) {
  for (var y = 0; y < SIZE; y++) {
    for (var x = 0; x < SIZE; x++) {
      if (x >= 2 && x < SIZE - 2 && y >= 2 && y < SIZE - 2) continue;
      if (pxStr(v, SIZE, x, y) !== pxStr(TILE, SIZE, x, y)) {
        allEdgesOriginal = false;
        console.log("  edge changed in variant " + (vi + 1) + " at " + x + "," + y);
      }
    }
  }
});
check("all variants keep the outer 2 pixel ring (left, right, top, bottom edges) exactly as the original", allEdgesOriginal);

/* ---- Edge rule across joins: left matches right neighbour requirement, top matches bottom. ---- */
function leftEdge(data) { var a = []; for (var y = 0; y < SIZE; y++) a.push(pxStr(data, SIZE, 0, y)); return a; }
function rightEdge(data) { var a = []; for (var y = 0; y < SIZE; y++) a.push(pxStr(data, SIZE, SIZE - 1, y)); return a; }
function topEdge(data) { var a = []; for (var x = 0; x < SIZE; x++) a.push(pxStr(data, SIZE, x, 0)); return a; }
function bottomEdge(data) { var a = []; for (var x = 0; x < SIZE; x++) a.push(pxStr(data, SIZE, x, SIZE - 1)); return a; }
function eqList(a, b) { return a.length === b.length && a.every(function (s, i) { return s === b[i]; }); }

check("every variant's left edge pixels equal the original's left edge (the same neighbour requirement)",
  variants.every(function (v) { return eqList(leftEdge(v), leftEdge(TILE)); }));
check("every variant's right edge pixels equal the original's right edge",
  variants.every(function (v) { return eqList(rightEdge(v), rightEdge(TILE)); }));
check("every variant's top edge pixels equal the original's top edge",
  variants.every(function (v) { return eqList(topEdge(v), topEdge(TILE)); }));
check("every variant's bottom edge pixels equal the original's bottom edge",
  variants.every(function (v) { return eqList(bottomEdge(v), bottomEdge(TILE)); }));

// Any piece can sit next to any other piece (including the original) on the
// left/right and top/bottom joins. Check the two-pixel pair across every join
// equals the original tile's own join pair.
var pieces = [TILE].concat(variants);
var verticalJoinsOk = true, horizontalJoinsOk = true;
for (var a = 0; a < pieces.length; a++) {
  for (var b = 0; b < pieces.length; b++) {
    for (var y = 0; y < SIZE; y++) {
      var rightOfA = pxStr(pieces[a], SIZE, SIZE - 1, y);
      var leftOfB = pxStr(pieces[b], SIZE, 0, y);
      if (rightOfA !== pxStr(TILE, SIZE, SIZE - 1, y) || leftOfB !== pxStr(TILE, SIZE, 0, y)) verticalJoinsOk = false;
    }
    for (var x = 0; x < SIZE; x++) {
      var bottomOfA = pxStr(pieces[a], SIZE, x, SIZE - 1);
      var topOfB = pxStr(pieces[b], SIZE, x, 0);
      if (bottomOfA !== pxStr(TILE, SIZE, x, SIZE - 1) || topOfB !== pxStr(TILE, SIZE, x, 0)) horizontalJoinsOk = false;
    }
  }
}
check("every left/right join between any two variants matches the original tile's own wrap join (no seam)", verticalJoinsOk);
check("every top/bottom join between any two variants matches the original tile's own wrap join (no seam)", horizontalJoinsOk);

/* ---- Palette is unchanged. ---- */
var newColours = {};
variants.forEach(function (v) {
  var set = paletteOf(v);
  set.forEach(function (key) { if (ORIG_PALETTE.indexOf(key) < 0) newColours[key] = true; });
});
check("no variant adds a new colour or alpha value (palette is a subset of the original palette)", Object.keys(newColours).length === 0);
var sheetPalette = paletteOf(result4.sheet);
check("sheet uses only original tile colours", sheetPalette.every(function (key) { return ORIG_PALETTE.indexOf(key) >= 0; }));

/* ---- Variants are clearly different from the original and from each other. ---- */
var origDiffs = variants.map(function (v) { return innerDiff(v, TILE, SIZE); });
check("each variant changes a clear inner area of the original (at least 6% of inner pixels): " + origDiffs.join(", "),
  origDiffs.every(function (n) { return n >= Math.ceil(28 * 28 * 0.06); }));
var pairDiffs = [];
for (var i = 0; i < variants.length; i++) {
  for (var j = i + 1; j < variants.length; j++) pairDiffs.push(innerDiff(variants[i], variants[j], SIZE));
}
check("each pair of variants also differs clearly (at least 4% of inner pixels): " + pairDiffs.join(", "),
  pairDiffs.every(function (n) { return n >= Math.ceil(28 * 28 * 0.04); }));
check("no variant is identical to the original", variants.every(function (v) { return innerDiff(v, TILE, SIZE) > 0; }));

/* ---- Same tile gives the same variants (stable output). ---- */
var again = TileMaker.makeVariants(TILE, SIZE, 4);
check("same tile and count give the same variants", again.variants.every(function (v, k) { return innerDiff(v, variants[k], SIZE) === 0; }));

/* ---- Another colour family (dirt style) works the same way. ---- */
var dirtPalette = [[110, 82, 56, 255], [132, 99, 67, 255], [90, 66, 45, 255], [150, 116, 80, 255]];
var dirt = new Uint8ClampedArray(SIZE * SIZE * 4);
for (var dy = 0; dy < SIZE; dy++) for (var dx = 0; dx < SIZE; dx++) {
  var c = dirtPalette[(dx * 5 + dy * 11 + ((dx * dy) % 4)) % dirtPalette.length];
  var di = (dy * SIZE + dx) * 4;
  dirt[di] = c[0]; dirt[di + 1] = c[1]; dirt[di + 2] = c[2]; dirt[di + 3] = c[3];
}
var dirtRes = TileMaker.makeVariants(dirt, SIZE, 5);
var dirtSet = paletteOf(dirt);
var dirtNoNew = true;
dirtRes.variants.forEach(function (v) { paletteOf(v).forEach(function (key) { if (dirtSet.indexOf(key) < 0) dirtNoNew = false; }); });
check("a dirt-style tile also makes 5 distinct variants with edges kept and palette unchanged",
  dirtRes.variants.length === 5 && dirtNoNew && dirtRes.variants.every(function (v) { return innerDiff(v, dirt, SIZE) >= Math.ceil(28 * 28 * 0.06); }) &&
  dirtRes.variants.every(function (v) { return eqList(leftEdge(v), leftEdge(dirt)) && eqList(rightEdge(v), rightEdge(dirt)) && eqList(topEdge(v), topEdge(dirt)) && eqList(bottomEdge(v), bottomEdge(dirt)); }));

/* ---- A small 8 x 8 tile works and a bad count or small size is refused. ---- */
var small = makeGrassTile(8);
var smallRes = TileMaker.makeVariants(small, 8, 4);
check("8 x 8 tile makes 4 variants with edges kept", smallRes.variants.length === 4 &&
  smallRes.variants.every(function (v) {
    for (var k = 0; k < 8; k++) {
      if (pxStr(v, 8, 0, k) !== pxStr(small, 8, 0, k) || pxStr(v, 8, 7, k) !== pxStr(small, 8, 7, k) ||
          pxStr(v, 8, k, 0) !== pxStr(small, 8, k, 0) || pxStr(v, 8, k, 7) !== pxStr(small, 8, k, 7)) return false;
    }
    return innerDiff(v, small, 8) > 0;
  }));
function throws(fn) { try { fn(); return false; } catch (e) { return true; } }
check("count below 3 is refused", throws(function () { TileMaker.makeVariants(TILE, SIZE, 2); }));
check("count above 6 is refused", throws(function () { TileMaker.makeVariants(TILE, SIZE, 7); }));
check("tile smaller than 8 px is refused", throws(function () { TileMaker.makeVariants(makeGrassTile(6), 6, 4); }));

console.log("");
console.log((fail ? "FAILED " + fail : "ALL PASS") + " (" + pass + " passed, " + fail + " failed)");
process.exit(fail ? 1 : 0);
