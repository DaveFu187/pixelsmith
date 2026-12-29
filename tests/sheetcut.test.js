/*
 * Node test for sheetcut.js: piece finder, trimming, grid layout, skipping,
 * ordering and the JSON piece list.
 * Run: node tests/sheetcut.test.js
 */
"use strict";

var path = require("path");
var SheetCut = require(path.join(__dirname, "..", "sheetcut.js"));

var pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}

function makeSheet(w, h) { return new Uint8ClampedArray(w * h * 4); }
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
function piece(name, w, h, r, g, b) {
  var pixels = new Uint8ClampedArray(w * h * 4);
  for (var i = 0; i < w * h; i++) {
    pixels[i * 4] = r; pixels[i * 4 + 1] = g; pixels[i * 4 + 2] = b; pixels[i * 4 + 3] = 255;
  }
  return { name: name, w: w, h: h, pixels: pixels };
}

/* ---- 1. Piece finder on a hand built loose sheet. ---- */
(function () {
  // 12 x 8 transparent sheet:
  //  - red 2 x 2 block at (1,1)
  //  - green L shape at (6,1): (6,1),(7,1),(6,2), with (7,2) transparent
  //  - blue diagonal pair at (10,1) and (11,2) (touching by a corner)
  var W = 12, H = 8, data = makeSheet(W, H);
  setPx(data, W, 1, 1, 200, 30, 30, 255); setPx(data, W, 2, 1, 200, 30, 30, 255);
  setPx(data, W, 1, 2, 200, 30, 30, 255); setPx(data, W, 2, 2, 200, 30, 30, 255);
  setPx(data, W, 6, 1, 30, 200, 30, 255); setPx(data, W, 7, 1, 30, 200, 30, 255);
  setPx(data, W, 6, 2, 30, 200, 30, 255);
  setPx(data, W, 10, 1, 30, 30, 200, 255); setPx(data, W, 11, 2, 30, 30, 200, 255);

  var pieces = SheetCut.findPieces(data, W, H);
  check("finder finds 3 separate pieces", pieces.length === 3);
  if (pieces.length !== 3) return;
  check("piece 1 is trimmed to the red 2 x 2 block at (1,1)", pieces[0].x === 1 && pieces[0].y === 1 && pieces[0].w === 2 && pieces[0].h === 2);
  check("piece 1 pixels are the red block", isPx(pieces[0].pixels, 2, 0, 0, 200, 30, 30, 255) && isPx(pieces[0].pixels, 2, 1, 1, 200, 30, 30, 255));
  check("piece 2 is trimmed to the green L at (6,1), 2 x 2", pieces[1].x === 6 && pieces[1].y === 1 && pieces[1].w === 2 && pieces[1].h === 2);
  check("piece 2 keeps its missing corner transparent", isPx(pieces[1].pixels, 2, 0, 0, 30, 200, 30, 255) && isPx(pieces[1].pixels, 2, 1, 1, 0, 0, 0, 0));
  check("piece 3 joins diagonal pixels into one 2 x 2 piece at (10,1)", pieces[2].x === 10 && pieces[2].y === 1 && pieces[2].w === 2 && pieces[2].h === 2);
  check("piece 3 holds only its two diagonal pixels, the rest transparent",
    isPx(pieces[2].pixels, 2, 0, 0, 30, 30, 200, 255) &&
    isPx(pieces[2].pixels, 2, 1, 1, 30, 30, 200, 255) &&
    isPx(pieces[2].pixels, 2, 1, 0, 0, 0, 0, 0) &&
    isPx(pieces[2].pixels, 2, 0, 1, 0, 0, 0, 0));

  check("an empty transparent sheet finds no pieces", SheetCut.findPieces(makeSheet(5, 5), 5, 5).length === 0);
  // A single semi-transparent pixel counts as solid.
  var semi = makeSheet(4, 4);
  setPx(semi, 4, 2, 1, 90, 80, 70, 40);
  var semiPieces = SheetCut.findPieces(semi, 4, 4);
  check("a semi-transparent pixel is found as a piece and keeps its alpha",
    semiPieces.length === 1 && semiPieces[0].w === 1 && semiPieces[0].h === 1 && semiPieces[0].pixels[3] === 40);
})();

/* ---- 2. Trim one whole PNG to its solid pixels. ---- */
(function () {
  var W = 8, H = 6, data = makeSheet(W, H);
  setPx(data, W, 2, 3, 10, 20, 30, 255);
  setPx(data, W, 4, 3, 40, 50, 60, 255);
  setPx(data, W, 3, 4, 70, 80, 90, 255); // disconnected pixel inside the same PNG
  var p = SheetCut.trimPiece(data, W, H);
  check("trimPiece returns the bounding box of all solid pixels (x 2, y 3, 3 x 2)", p && p.x === 2 && p.y === 3 && p.w === 3 && p.h === 2);
  check("trimPiece keeps the pixels inside the box and transparent gaps",
    isPx(p.pixels, 3, 0, 0, 10, 20, 30, 255) && isPx(p.pixels, 3, 1, 0, 0, 0, 0, 0) && isPx(p.pixels, 3, 2, 0, 40, 50, 60, 255) && isPx(p.pixels, 3, 1, 1, 70, 80, 90, 255));
  check("trimPiece returns null for a fully transparent image", SheetCut.trimPiece(makeSheet(4, 4), 4, 4) === null);
})();

/* ---- 3. Grid layout with auto cell size, padding, gap and row order. ---- */
(function () {
  // Areas: a=6, b=4, c=4, d=6. Biggest side is c's width 4, so auto cell = 4.
  var pieces = [
    piece("a.png", 3, 2, 200, 0, 0),
    piece("b.png", 2, 2, 0, 200, 0),
    piece("c.png", 4, 1, 0, 0, 200),
    piece("d.png", 2, 3, 200, 200, 0)
  ];
  var res = SheetCut.packSheet(pieces, { cellSize: 0, padding: 1, gap: 2, columns: 0, order: "row" });
  check("auto cell size comes from the biggest piece side (4 px)", res.autoCell === true && res.cellSize === 4);
  check("4 pieces with blank columns make a 2 x 2 grid", res.columns === 2 && res.rows === 2);
  check("sheet size is padding + cells + gaps: 12 x 12", res.width === 12 && res.height === 12);
  check("row order keeps pieces left to right then down",
    res.placed[0].name === "a.png" && res.placed[1].name === "b.png" &&
    res.placed[2].name === "c.png" && res.placed[3].name === "d.png");
  check("placed spots: a(1,1), b(7,1), c(1,7), d(7,7)",
    res.placed[0].x === 1 && res.placed[0].y === 1 &&
    res.placed[1].x === 7 && res.placed[1].y === 1 &&
    res.placed[2].x === 1 && res.placed[2].y === 7 &&
    res.placed[3].x === 7 && res.placed[3].y === 7);
  check("JSON pieces list has name, x, y, width, height only for each piece",
    JSON.stringify(res.json.pieces[0]) === JSON.stringify({ name: "a.png", x: 1, y: 1, width: 3, height: 2 }) &&
    res.json.pieces.every(function (p) { return Object.keys(p).join(",") === "name,x,y,width,height"; }));
  check("JSON sheet fields match the layout",
    res.json.width === 12 && res.json.height === 12 && res.json.cellSize === 4 && res.json.padding === 1 && res.json.gap === 2 && res.json.columns === 2 && res.json.rows === 2);
  // Sheet pixels: padding and gaps transparent, pieces at their spots.
  check("sheet padding pixel (0,0) is clear", isPx(res.pixels, 12, 0, 0, 0, 0, 0, 0));
  check("gap column between cells is clear at (5,1)", isPx(res.pixels, 12, 5, 1, 0, 0, 0, 0));
  check("piece a is drawn red at (1,1) and keeps its size", isPx(res.pixels, 12, 1, 1, 200, 0, 0, 255) && isPx(res.pixels, 12, 3, 2, 200, 0, 0, 255));
  check("piece a does not fill the extra cell space: (4,2) is clear", isPx(res.pixels, 12, 4, 2, 0, 0, 0, 0));
  check("piece c is drawn blue at (1,7)", isPx(res.pixels, 12, 1, 7, 0, 0, 200, 255) && isPx(res.pixels, 12, 4, 7, 0, 0, 200, 255));
  check("piece d is drawn yellow at (7,7)", isPx(res.pixels, 12, 7, 7, 200, 200, 0, 255) && isPx(res.pixels, 12, 8, 9, 200, 200, 0, 255));
})();

/* ---- 4. Set cell size, columns, padding 0 and gap 1. ---- */
(function () {
  var pieces = [
    piece("a.png", 3, 2, 200, 0, 0),
    piece("b.png", 2, 2, 0, 200, 0),
    piece("c.png", 4, 1, 0, 0, 200),
    piece("d.png", 2, 3, 200, 200, 0)
  ];
  var res = SheetCut.packSheet(pieces, { cellSize: 5, padding: 0, gap: 1, columns: 3, order: "row" });
  check("set cell size 5 is used, not the auto size", res.autoCell === false && res.cellSize === 5);
  check("3 columns makes 3 x 2 cells", res.columns === 3 && res.rows === 2);
  check("sheet size is 3*5 + 2*1 = 17 wide, 2*5 + 1 = 11 tall", res.width === 17 && res.height === 11);
  check("placement with columns 3: a(0,0), b(6,0), c(12,0), d(0,6)",
    res.placed[0].x === 0 && res.placed[0].y === 0 &&
    res.placed[1].x === 6 && res.placed[1].y === 0 &&
    res.placed[2].x === 12 && res.placed[2].y === 0 &&
    res.placed[3].x === 0 && res.placed[3].y === 6);
  check("gap pixels are clear between the cells", isPx(res.pixels, 17, 5, 0, 0, 0, 0, 0) && isPx(res.pixels, 17, 11, 0, 0, 0, 0, 0));
  check("piece a fits at set cell size and is still 3 x 2 in the JSON", res.placed[0].width === 3 && res.placed[0].height === 2);
})();

/* ---- 5. Pieces too big for the cell are skipped with a warning list, never resized. ---- */
(function () {
  var pieces = [
    piece("a.png", 3, 2, 200, 0, 0),
    piece("b.png", 2, 2, 0, 200, 0),
    piece("c.png", 4, 1, 0, 0, 200),
    piece("d.png", 2, 3, 200, 200, 0)
  ];
  var res = SheetCut.packSheet(pieces, { cellSize: 3, padding: 0, gap: 1, columns: 0, order: "row" });
  check("cell 3 keeps a, b and d and skips c (4 wide)", res.placed.length === 3 && res.skipped.length === 1);
  check("skipped list names c.png with its real 4 x 1 size", res.skipped[0].name === "c.png" && res.skipped[0].width === 4 && res.skipped[0].height === 1);
  check("kept pieces are not resized in the JSON (a.png stays 3 x 2)", res.placed[0].name === "a.png" && res.placed[0].width === 3 && res.placed[0].height === 2);
  check("skipped pieces are not in the JSON", res.json.pieces.length === 3 && res.json.pieces.every(function (p) { return p.name !== "c.png"; }));
  check("3 kept pieces with blank columns make 2 columns x 2 rows at cell 3", res.columns === 2 && res.rows === 2 && res.width === 7 && res.height === 7);

  var none = SheetCut.packSheet(pieces, { cellSize: 1, padding: 0, gap: 1, columns: 0, order: "row" });
  check("cell 1 skips all 4 pieces", none.placed.length === 0 && none.skipped.length === 4);
  check("when nothing fits, the sheet is empty and has no pixels", none.width === 0 && none.height === 0 && none.pixels.length === 0 && none.json.pieces.length === 0);
})();

/* ---- 6. Biggest-first order. ---- */
(function () {
  // Areas: a=6, b=4, c=4, d=6. Tie a before d keeps input order.
  var pieces = [
    piece("a.png", 3, 2, 200, 0, 0),
    piece("b.png", 2, 2, 0, 200, 0),
    piece("c.png", 4, 1, 0, 0, 200),
    piece("d.png", 2, 3, 200, 200, 0)
  ];
  var res = SheetCut.packSheet(pieces, { cellSize: 0, padding: 0, gap: 0, columns: 4, order: "big" });
  check("biggest first puts the 6-pixel pieces first, then the 4-pixel pieces (a, d, b, c)",
    res.placed.map(function (p) { return p.name; }).join(",") === "a.png,d.png,b.png,c.png");
  check("biggest first places them left to right at x 0, 4, 8, 12", res.placed.map(function (p) { return p.x; }).join(",") === "0,4,8,12");
  check("biggest first still uses auto cell 4 from the biggest side", res.cellSize === 4 && res.width === 16 && res.height === 4);
})();

console.log("");
console.log((fail ? "FAILED " + fail : "ALL PASS") + " (" + pass + " passed, " + fail + " failed)");
process.exit(fail ? 1 : 0);
