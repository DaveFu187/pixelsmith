/*
 * Node test for spriteanim.js: frame order and frame pick from a grid.
 * Run: node tests/spriteanim.test.js
 */
"use strict";

var path = require("path");
var Anim = require(path.join(__dirname, "..", "spriteanim.js"));

var pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}

/* ---- Frame order: all frames, left to right then down. ---- */
(function () {
  var seq = Anim.frameSequence(4, 3, "all", []);
  check("all frames in a 4 x 3 grid are 0 to 11 left to right then down",
    seq.join(",") === "0,1,2,3,4,5,6,7,8,9,10,11");
  var seq2 = Anim.frameSequence(8, 2, "all", [3]);
  check("all frames ignores selection and gives 0 to 15 for 8 x 2", seq2.length === 16 && seq2[0] === 0 && seq2[15] === 15);
  var seq3 = Anim.frameSequence(1, 8, "all", []);
  check("single column all frames gives 0 to 7", seq3.join(",") === "0,1,2,3,4,5,6,7");
  check("all frames with a bad grid is empty", Anim.frameSequence(0, 3, "all", []).length === 0 && Anim.frameSequence(4, 0, "all", []).length === 0);
})();

/* ---- Frame order: selected frame row. ---- */
(function () {
  check("selected frame 5 in a 4 x 3 grid plays row 2: frames 4,5,6,7",
    Anim.frameSequence(4, 3, "row", [5]).join(",") === "4,5,6,7");
  check("selected frame 0 plays row 1: frames 0,1,2,3",
    Anim.frameSequence(4, 3, "row", [0]).join(",") === "0,1,2,3");
  check("selected frame 11 plays row 3: frames 8,9,10,11",
    Anim.frameSequence(4, 3, "row", [11]).join(",") === "8,9,10,11");
  check("selected frame 4 at the row start plays that row",
    Anim.frameSequence(4, 3, "row", [4]).join(",") === "4,5,6,7");
  check("selected frame 7 at the row end plays that row",
    Anim.frameSequence(4, 3, "row", [7]).join(",") === "4,5,6,7");
  check("row order follows the grid columns, not the sheet flat list after a row wrap",
    Anim.frameSequence(5, 2, "row", [8]).join(",") === "5,6,7,8,9");
  check("several selected frames on one row play that whole row",
    Anim.frameSequence(4, 3, "row", [6, 4, 5]).join(",") === "4,5,6,7");
  check("several rows selected uses the lowest selected frame's row (frames 5 and 9 -> row 2)",
    Anim.frameSequence(4, 3, "row", [9, 5]).join(",") === "4,5,6,7");
  check("no selected frame falls back to all frames in order",
    Anim.frameSequence(4, 3, "row", []).join(",") === "0,1,2,3,4,5,6,7,8,9,10,11");
  check("out of range selected frames fall back to all frames in order",
    Anim.frameSequence(4, 3, "row", [99, -2]).join(",") === "0,1,2,3,4,5,6,7,8,9,10,11");
  check("row mode on a single column grid plays the one selected frame",
    Anim.frameSequence(1, 8, "row", [6]).join(",") === "6");
  check("row mode on a single row grid plays all frames",
    Anim.frameSequence(8, 1, "row", [3]).join(",") === "0,1,2,3,4,5,6,7");
  check("row mode with a bad grid is empty", Anim.frameSequence(0, 3, "row", [0]).length === 0);
})();

/* ---- Frame pick from a grid. ---- */
(function () {
  // 4 x 3 grid, frames 16 x 24 px: sheet would be 64 x 72.
  check("frame 0 is at x 0, y 0, 16 x 24",
    JSON.stringify(Anim.frameRect(0, 4, 3, 16, 24)) === JSON.stringify({ index: 0, col: 0, row: 0, x: 0, y: 0, w: 16, h: 24 }));
  check("frame 5 is row 2, column 2 of 4: at x 16, y 24",
    JSON.stringify(Anim.frameRect(5, 4, 3, 16, 24)) === JSON.stringify({ index: 5, col: 1, row: 1, x: 16, y: 24, w: 16, h: 24 }));
  check("frame 11 is row 3, column 4: at x 48, y 48",
    JSON.stringify(Anim.frameRect(11, 4, 3, 16, 24)) === JSON.stringify({ index: 11, col: 3, row: 2, x: 48, y: 48, w: 16, h: 24 }));
  check("frame rectangle out of range gives null",
    Anim.frameRect(-1, 4, 3, 16, 24) === null && Anim.frameRect(12, 4, 3, 16, 24) === null);
  check("frame rectangle with a bad grid gives null", Anim.frameRect(0, 0, 3, 16, 24) === null);

  var cols = 4, rows = 3, fw = 16, fh = 16;
  check("pixel (0,0) picks frame 0", Anim.pickFrame(0, 0, cols, rows, fw, fh) === 0);
  check("pixel (15,15) is still frame 0", Anim.pickFrame(15, 15, cols, rows, fw, fh) === 0);
  check("pixel (16,0) starts frame 1", Anim.pickFrame(16, 0, cols, rows, fw, fh) === 1);
  check("pixel (5,17) is row 2, column 1: frame 4", Anim.pickFrame(5, 17, cols, rows, fw, fh) === 4);
  check("pixel (35,39) is row 3, column 3: frame 10", Anim.pickFrame(35, 39, cols, rows, fw, fh) === 10);
  check("last pixel (63,47) is frame 11", Anim.pickFrame(63, 47, cols, rows, fw, fh) === 11);
  check("pixel just past the right edge gives -1", Anim.pickFrame(64, 0, cols, rows, fw, fh) === -1);
  check("pixel just past the bottom edge gives -1", Anim.pickFrame(0, 48, cols, rows, fw, fh) === -1);
  check("negative pixel gives -1", Anim.pickFrame(-1, 0, cols, rows, fw, fh) === -1 && Anim.pickFrame(0, -1, cols, rows, fw, fh) === -1);
  check("pick with a bad grid gives -1", Anim.pickFrame(0, 0, 0, 3, 16, 16) === -1);

  // Every frame's top-left and bottom-right pixel pick that frame back.
  var allMatch = true;
  for (var i = 0; i < cols * rows; i++) {
    var r = Anim.frameRect(i, cols, rows, fw, fh);
    if (Anim.pickFrame(r.x, r.y, cols, rows, fw, fh) !== i) allMatch = false;
    if (Anim.pickFrame(r.x + r.w - 1, r.y + r.h - 1, cols, rows, fw, fh) !== i) allMatch = false;
  }
  check("pickFrame(frameRect) round-trips on the top-left and bottom-right pixel of every frame", allMatch);
})();

console.log("");
console.log((fail ? "FAILED " + fail : "ALL PASS") + " (" + pass + " passed, " + fail + " failed)");
process.exit(fail ? 1 : 0);
