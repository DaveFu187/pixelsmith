/*
 * Node test for the PixelSmith tile sorter.
 * Run: node tests/tilesort.test.js
 *
 * It builds 3 made-up tilesets as raw pixels, runs the sorter on each,
 * and compares the result with the known right answer.
 */
"use strict";

var path = require("path");
var Sort = require(path.join(__dirname, "..", "tilesort.js"));

var T = 16; // tile size used by all test sets

var GRASS = { r: 80, g: 150, b: 65 };
var DIRT = { r: 150, g: 110, b: 62 };
var OUTLINE = { r: 22, g: 20, b: 28 };

/* Small deterministic random, so every run of the test is the same. */
function makeRng(seed) {
  var a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function Sheet(cols, rows) {
  this.cols = cols;
  this.rows = rows;
  this.ts = T;
  this.width = cols * T;
  this.height = rows * T;
  this.data = new Uint8ClampedArray(this.width * this.height * 4);
}

Sheet.prototype.set = function (x, y, r, g, b, a) {
  var i = (y * this.width + x) * 4;
  this.data[i] = r;
  this.data[i + 1] = g;
  this.data[i + 2] = b;
  this.data[i + 3] = a === undefined ? 255 : a;
};

/* Fill one tile with a colour, plus a little pixel noise (optional). */
Sheet.prototype.fill = function (index, color, rng, noise) {
  var cx = index % this.cols;
  var cy = Math.floor(index / this.cols);
  var ox = cx * T, oy = cy * T;
  var n = noise === undefined ? 0 : noise;
  for (var y = 0; y < T; y++) {
    for (var x = 0; x < T; x++) {
      var d = n ? Math.round((rng() * 2 - 1) * n) : 0;
      this.set(ox + x, oy + y, color.r + d, color.g + d, color.b + d);
    }
  }
};

/* Paint a rectangle inside one tile. */
Sheet.prototype.rect = function (index, x0, y0, w, h, color, rng, noise) {
  var cx = index % this.cols;
  var cy = Math.floor(index / this.cols);
  var ox = cx * T, oy = cy * T;
  var n = noise === undefined ? 0 : noise;
  for (var y = y0; y < y0 + h; y++) {
    for (var x = x0; x < x0 + w; x++) {
      var d = n ? Math.round((rng() * 2 - 1) * n) : 0;
      this.set(ox + x, oy + y, color.r + d, color.g + d, color.b + d);
    }
  }
};

/* Draw a 1 px dark outline around one tile. */
Sheet.prototype.outline = function (index) {
  var cx = index % this.cols;
  var cy = Math.floor(index / this.cols);
  var ox = cx * T, oy = cy * T;
  for (var y = 0; y < T; y++) {
    for (var x = 0; x < T; x++) {
      if (x === 0 || y === 0 || x === T - 1 || y === T - 1) {
        this.set(ox + x, oy + y, OUTLINE.r, OUTLINE.g, OUTLINE.b);
      }
    }
  }
};

Sheet.prototype.clear = function (index) {
  var cx = index % this.cols;
  var cy = Math.floor(index / this.cols);
  var ox = cx * T, oy = cy * T;
  for (var y = 0; y < T; y++) {
    for (var x = 0; x < T; x++) {
      this.set(ox + x, oy + y, 0, 0, 0, 0);
    }
  }
};

/* Shade a ground colour a little. */
function shade(c, d) {
  return { r: c.r + d, g: c.g + d, b: c.b + d };
}

/* ---- Set 1: plain 3 x 3 block set. 9 grass fills, a few green shades. ---- */
function buildPlainSet() {
  var s = new Sheet(3, 3);
  var rng = makeRng(101);
  var truth = [];
  for (var i = 0; i < 9; i++) {
    var shadeStep = (i % 3) * 5 + Math.floor(i / 3) * 4;
    s.fill(i, shade(GRASS, shadeStep), rng, 6);
    truth.push("grass-fill");
  }
  return { name: "Plain 3x3 block set", sheet: s, truth: truth };
}

/* ---- Set 2: grass-to-dirt fills, edges and corners, no outline. ---- */
function buildTransitionSet() {
  var s = new Sheet(4, 4);
  var rng = makeRng(202);
  var truth = [];
  for (var i = 0; i < 16; i++) truth.push("?");

  var band = 4; // dirt band thickness; less than half, so grass stays the main ground

  // 0..2: grass fills
  s.fill(0, GRASS, rng, 5); truth[0] = "grass-fill";
  s.fill(1, shade(GRASS, 14), rng, 8); truth[1] = "grass-fill";
  s.fill(2, shade(GRASS, -11), rng, 7); truth[2] = "grass-fill";

  // 3..5: dirt fills
  s.fill(3, DIRT, rng, 5); truth[3] = "dirt-fill";
  s.fill(4, shade(DIRT, 14), rng, 8); truth[4] = "dirt-fill";
  s.fill(5, shade(DIRT, -11), rng, 7); truth[5] = "dirt-fill";

  // 6..9: grass edges (dirt band on one side)
  s.fill(6, GRASS, rng, 5); s.rect(6, 0, 0, T, band, DIRT, rng, 5); truth[6] = "grass-edge";      // top
  s.fill(7, GRASS, rng, 5); s.rect(7, 0, T - band, T, band, DIRT, rng, 5); truth[7] = "grass-edge"; // bottom
  s.fill(8, GRASS, rng, 5); s.rect(8, 0, 0, band, T, DIRT, rng, 5); truth[8] = "grass-edge";      // left
  s.fill(9, GRASS, rng, 5); s.rect(9, T - band, 0, band, T, DIRT, rng, 5); truth[9] = "grass-edge"; // right

  // 10: grass edge with a thick top band (6 px)
  s.fill(10, GRASS, rng, 5); s.rect(10, 0, 0, T, 6, DIRT, rng, 5); truth[10] = "grass-edge";

  // 11..14: grass corners (dirt on two sides that touch)
  function corner(idx, sides) {
    s.fill(idx, GRASS, rng, 5);
    if (sides.indexOf("t") >= 0) s.rect(idx, 0, 0, T, band, DIRT, rng, 5);
    if (sides.indexOf("b") >= 0) s.rect(idx, 0, T - band, T, band, DIRT, rng, 5);
    if (sides.indexOf("l") >= 0) s.rect(idx, 0, 0, band, T, DIRT, rng, 5);
    if (sides.indexOf("r") >= 0) s.rect(idx, T - band, 0, band, T, DIRT, rng, 5);
    truth[idx] = "grass-corner";
  }
  corner(11, "tl");
  corner(12, "tr");
  corner(13, "bl");
  corner(14, "br");

  // 15: transparent
  s.clear(15); truth[15] = "transparent";

  return { name: "Grass-to-dirt edges and corners", sheet: s, truth: truth };
}

/* ---- Set 3: messy set, 1 px dark outline on every tile, extra speckle. ---- */
function buildMessySet() {
  var s = new Sheet(5, 3);
  var rng = makeRng(303);
  var truth = [];
  for (var i = 0; i < 15; i++) truth.push("?");

  var band = 4;

  function speckle(idx, color) {
    // a few darker and lighter specks, like hand placed pixel texture
    for (var k = 0; k < 18; k++) {
      var px = 2 + Math.floor(rng() * (T - 4));
      var py = 2 + Math.floor(rng() * (T - 4));
      var d = rng() < 0.5 ? -12 : 12;
      s.rect(idx, px, py, 1 + (k % 2), 1, shade(color, d), null, 0);
    }
  }

  // 0..1: grass fills
  s.fill(0, GRASS, rng, 7); speckle(0, GRASS); s.outline(0); truth[0] = "grass-fill";
  s.fill(1, shade(GRASS, 10), rng, 5); s.outline(1); truth[1] = "grass-fill";

  // 2..3: dirt fills
  s.fill(2, DIRT, rng, 7); speckle(2, DIRT); s.outline(2); truth[2] = "dirt-fill";
  s.fill(3, shade(DIRT, 10), rng, 5); s.outline(3); truth[3] = "dirt-fill";

  // 4..7: grass edges (dirt band inside the outline)
  s.fill(4, GRASS, rng, 6); s.rect(4, 1, 1, T - 2, band, DIRT, rng, 6); s.outline(4); truth[4] = "grass-edge";               // top
  s.fill(5, GRASS, rng, 6); s.rect(5, 1, T - 1 - band, T - 2, band, DIRT, rng, 6); s.outline(5); truth[5] = "grass-edge";  // bottom
  s.fill(6, GRASS, rng, 6); s.rect(6, 1, 1, band, T - 2, DIRT, rng, 6); s.outline(6); truth[6] = "grass-edge";            // left
  s.fill(7, GRASS, rng, 6); s.rect(7, T - 1 - band, 1, band, T - 2, DIRT, rng, 6); s.outline(7); truth[7] = "grass-edge"; // right

  // 8..11: grass corners (dirt on two touching sides, inside the outline)
  s.fill(8, GRASS, rng, 6); s.rect(8, 1, 1, T - 2, band, DIRT, rng, 6); s.rect(8, 1, 1, band, T - 2, DIRT, rng, 6); s.outline(8); truth[8] = "grass-corner"; // top + left
  s.fill(9, GRASS, rng, 6); s.rect(9, 1, 1, T - 2, band, DIRT, rng, 6); s.rect(9, T - 1 - band, 1, band, T - 2, DIRT, rng, 6); s.outline(9); truth[9] = "grass-corner"; // top + right
  s.fill(10, GRASS, rng, 6); s.rect(10, 1, T - 1 - band, T - 2, band, DIRT, rng, 6); s.rect(10, 1, 1, band, T - 2, DIRT, rng, 6); s.outline(10); truth[10] = "grass-corner"; // bottom + left
  s.fill(11, GRASS, rng, 6); s.rect(11, 1, T - 1 - band, T - 2, band, DIRT, rng, 6); s.rect(11, T - 1 - band, 1, band, T - 2, DIRT, rng, 6); s.outline(11); truth[11] = "grass-corner"; // bottom + right

  // 12: dirt edge (grass band on top, dirt stays the main ground)
  s.fill(12, DIRT, rng, 6); s.rect(12, 1, 1, T - 2, band, GRASS, rng, 6); s.outline(12); truth[12] = "dirt-edge";

  // 13: dirt corner (grass block in the top-left corner, dirt stays the main ground)
  s.fill(13, DIRT, rng, 6); s.rect(13, 1, 1, 5, 5, GRASS, rng, 6); s.outline(13); truth[13] = "dirt-corner";

  // 14: transparent
  s.clear(14); truth[14] = "transparent";

  return { name: "Messy set with dark borders", sheet: s, truth: truth };
}

/* ---- Run the sorter on each set and report. ---- */
function runSet(set) {
  var result = Sort.autoSortTiles(set.sheet.data, set.sheet.width, set.sheet.height, T);
  var right = 0;
  var misses = [];
  for (var i = 0; i < set.truth.length; i++) {
    if (result.roles[i] === set.truth[i]) {
      right++;
    } else {
      misses.push({ tile: i, expected: set.truth[i], got: result.roles[i], inset: result.details[i].inset });
    }
  }
  return { name: set.name, total: set.truth.length, right: right, misses: misses };
}

/* ---- Label tests: boxes override the guess, unlabeled tiles stay guessed. ---- */
function runLabelTests() {
  console.log("Label boxes");
  var fails = 0;

  function check(name, cond) {
    console.log((cond ? "PASS " : "FAIL ") + name);
    if (!cond) fails++;
  }

  // A: plain 3x3 sheet, auto says grass-fill for every tile.
  var plain = buildPlainSet();
  var plainAuto = Sort.autoSortTiles(plain.sheet.data, plain.sheet.width, plain.sheet.height, T).roles;
  var boxes = [
    { x: 0, y: 0, w: 3, h: 1, group: "dirt-fill" },      // top row -> dirt fill
    { x: 1, y: 1, w: 2, h: 2, group: "grass-corner" }    // bottom right 2x2 -> grass corner
  ];
  var autoCopy = plainAuto.slice();
  var labeled = Sort.applyLabels(plainAuto, 3, 3, boxes);

  check("auto roles are not changed", plainAuto.join() === autoCopy.join());
  check("top row takes the box name (dirt-fill), not the guess (grass-fill)",
    labeled[0] === "dirt-fill" && labeled[1] === "dirt-fill" && labeled[2] === "dirt-fill");
  check("bottom right 2x2 takes grass-corner",
    labeled[4] === "grass-corner" && labeled[5] === "grass-corner" &&
    labeled[7] === "grass-corner" && labeled[8] === "grass-corner");
  check("tiles outside the boxes keep the auto guess (grass-fill)",
    labeled[3] === "grass-fill" && labeled[6] === "grass-fill");

  var inBoxRight = 0, inBoxAll = 0;
  for (var b = 0; b < boxes.length; b++) {
    var bx = boxes[b];
    for (var y = bx.y; y < bx.y + bx.h; y++) {
      for (var x = bx.x; x < bx.x + bx.w; x++) {
        inBoxAll++;
        if (labeled[y * 3 + x] === bx.group) inBoxRight++;
      }
    }
  }
  check("100% of tiles inside labeled boxes have the box name (" + inBoxRight + "/" + inBoxAll + ")", inBoxRight === inBoxAll);

  // B: two boxes on top of each other: the later box wins.
  var overlap = Sort.applyLabels(plainAuto, 3, 3, [
    { x: 0, y: 0, w: 2, h: 1, group: "grass-fill" },
    { x: 1, y: 0, w: 1, h: 1, group: "transparent" }
  ]);
  check("later box wins on overlap", overlap[0] === "grass-fill" && overlap[1] === "transparent" && overlap[2] === "grass-fill");

  // C: real transition sheet: label one row, the rest must still be auto sorted right.
  var trans = buildTransitionSet();
  var transAuto = Sort.autoSortTiles(trans.sheet.data, trans.sheet.width, trans.sheet.height, T).roles;
  var mixed = Sort.applyLabels(transAuto, 4, 4, [{ x: 0, y: 0, w: 4, h: 1, group: "grass-fill" }]);
  var rowRight = true, restRight = true;
  for (var i = 0; i < 16; i++) {
    if (i < 4) {
      if (mixed[i] !== "grass-fill") rowRight = false; // includes tile 3, which auto said dirt-fill
    } else if (mixed[i] !== trans.truth[i]) {
      restRight = false;
    }
  }
  check("labeled row overrides a tile the guess had as dirt-fill", rowRight);
  check("unlabeled tiles on the same sheet are still guessed right", restRight);

  return fails;
}

/* ---- Edge and corner direction, used by map blending. ---- */
function runOrientationTests() {
  console.log("Edge and corner direction");
  var fails = 0;
  function check(name, cond) {
    console.log((cond ? "PASS " : "FAIL ") + name);
    if (!cond) fails++;
  }

  var b = buildTransitionSet();
  var dB = Sort.autoSortTiles(b.sheet.data, b.sheet.width, b.sheet.height, T).details;
  check("set B edge tiles face top, bottom, left, right",
    dB[6].edgeSide === "top" && dB[7].edgeSide === "bottom" && dB[8].edgeSide === "left" && dB[9].edgeSide === "right");
  check("set B corner tiles face tl, tr, bl, br",
    dB[11].corner === "tl" && dB[12].corner === "tr" && dB[13].corner === "bl" && dB[14].corner === "br");

  var c = buildMessySet();
  var dC = Sort.autoSortTiles(c.sheet.data, c.sheet.width, c.sheet.height, T).details;
  check("messy set edge tiles face top, bottom, left, right",
    dC[4].edgeSide === "top" && dC[5].edgeSide === "bottom" && dC[6].edgeSide === "left" && dC[7].edgeSide === "right");
  check("messy set corner tiles face tl, tr, bl, br",
    dC[8].corner === "tl" && dC[9].corner === "tr" && dC[10].corner === "bl" && dC[11].corner === "br");
  check("messy dirt edge and dirt corner face the right way",
    dC[12].edgeSide === "top" && dC[13].corner === "tl");

  return fails;
}

function main() {
  var sets = [buildPlainSet(), buildTransitionSet(), buildMessySet()];
  var totalRight = 0;
  var totalAll = 0;
  var failed = false;

  console.log("PixelSmith tile sort test");
  console.log("");
  sets.forEach(function (set) {
    var r = runSet(set);
    totalRight += r.right;
    totalAll += r.total;
    var pct = Math.round((r.right / r.total) * 100);
    console.log(r.name + ": " + r.right + "/" + r.total + " right (" + pct + "%)");
    r.misses.forEach(function (m) {
      console.log("  tile " + m.tile + ": expected " + m.expected + ", got " + m.got + " (outline inset " + m.inset + ")");
    });
    if (r.misses.length) failed = true;
  });

  console.log("");
  console.log("All sets: " + totalRight + "/" + totalAll + " right (" + Math.round((totalRight / totalAll) * 100) + "%)");
  console.log("");

  var labelFails = runLabelTests();
  console.log("");
  var orientFails = runOrientationTests();
  process.exit(failed || labelFails || orientFails ? 1 : 0);
}

main();
