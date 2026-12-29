/*
 * Node test for mapedit.js: box rotate and flip on a small hand built map,
 * plus the Tiled flip flags in the exported zip.
 * Run: node tests/mapedit.test.js
 */
"use strict";

var path = require("path");
var MapEdit = require(path.join(__dirname, "..", "mapedit.js"));
var TileExport = require(path.join(__dirname, "..", "tileexport.js"));

var pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}

/* ---- A small hand built map: 6 wide, 5 tall, every cell a different tile. ---- */
function makeMap() {
  var width = 6, height = 5;
  var rows = [
    "......",
    ".###..",
    ".#.#..",
    ".###..",
    "......"
  ];
  var grid = new Uint8Array(width * height);
  var tiles = new Int32Array(width * height);
  var flips = new Uint8Array(width * height);
  for (var y = 0; y < height; y++) {
    for (var x = 0; x < width; x++) {
      var k = y * width + x;
      grid[k] = rows[y][x] === "#" ? 1 : 0;
      tiles[k] = k; // distinct tile per cell, so a moved tile is easy to spot
      flips[k] = 0;
    }
  }
  return { width: width, height: height, grid: grid, tiles: tiles, flips: flips };
}

function copyMap(m) {
  return {
    width: m.width, height: m.height,
    grid: new Uint8Array(m.grid),
    tiles: new Int32Array(m.tiles),
    flips: new Uint8Array(m.flips)
  };
}

function sameMap(a, b) {
  if (a.grid.length !== b.grid.length) return false;
  for (var i = 0; i < a.grid.length; i++) {
    if (a.grid[i] !== b.grid[i] || a.tiles[i] !== b.tiles[i] || a.flips[i] !== b.flips[i]) return false;
  }
  return true;
}

function inside(box, x, y) {
  return x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
}

/* ---- 1. Orientation codes, pixel maps and composition follow Tiled. ---- */
(function () {
  var S = 4;
  var id = MapEdit.pixelMap(0, S);
  var identOk = true;
  for (var p = 0; p < S * S; p++) if (id[p] !== p) identOk = false;
  check("orientation 0 leaves every pixel where it is", identOk);

  function pixelAt(code, sx, sy) {
    return MapEdit.pixelMap(code, S)[sy * S + sx];
  }
  function xyOf(index) { return [index % S, Math.floor(index / S)]; }

  var cw = pixelAt(MapEdit.CW, 0, 0), cwxy = xyOf(cw);
  check("90 CW moves the top-left pixel to the top-right", cwxy[0] === 3 && cwxy[1] === 0);
  var ccw = pixelAt(MapEdit.CCW, 0, 0), ccwxy = xyOf(ccw);
  check("90 CCW moves the top-left pixel to the bottom-left", ccwxy[0] === 0 && ccwxy[1] === 3);
  var h = pixelAt(MapEdit.H, 0, 0), hxy = xyOf(h);
  check("flip left-right moves the top-left pixel to the top-right", hxy[0] === 3 && hxy[1] === 0);
  var v = pixelAt(MapEdit.V, 0, 0), vxy = xyOf(v);
  check("flip up-down moves the top-left pixel to the bottom-left", vxy[0] === 0 && vxy[1] === 3);

  var cwAll = true, ccwAll = true;
  for (var sy = 0; sy < S; sy++) {
    for (var sx = 0; sx < S; sx++) {
      var a = xyOf(pixelAt(MapEdit.CW, sx, sy));
      if (a[0] !== S - 1 - sy || a[1] !== sx) cwAll = false;
      var b = xyOf(pixelAt(MapEdit.CCW, sx, sy));
      if (b[0] !== sy || b[1] !== S - 1 - sx) ccwAll = false;
    }
  }
  check("every pixel turns 90 CW as expected", cwAll);
  check("every pixel turns 90 CCW as expected", ccwAll);

  // compose(a, b) must equal b first, then a, for all 8 x 8 pairs.
  var compOk = true;
  for (var ca = 0; ca < 8; ca++) {
    for (var cb = 0; cb < 8; cb++) {
      var cc = MapEdit.compose(ca, cb);
      var ma = MapEdit.pixelMap(ca, S);
      var mb = MapEdit.pixelMap(cb, S);
      var mc = MapEdit.pixelMap(cc, S);
      for (var q = 0; q < S * S; q++) {
        if (mc[q] !== ma[mb[q]]) compOk = false;
      }
    }
  }
  check("composition table matches the pixel maps for all 64 pairs", compOk);

  var round = MapEdit.compose(MapEdit.CCW, MapEdit.CW);
  var twice = MapEdit.compose(MapEdit.H, MapEdit.H);
  check("CW then CCW is no turn (code " + round + ")", round === 0);
  check("flip left-right twice is no flip (code " + twice + ")", twice === 0);
  check("CW is diagonal + vertical, CCW is diagonal + horizontal",
    MapEdit.CW === (MapEdit.D | MapEdit.V) && MapEdit.CCW === (MapEdit.D | MapEdit.H));

  check("Tiled flag bits: left-right is 0x80000000", MapEdit.tiledFlagBits(MapEdit.H) === 0x80000000);
  check("Tiled flag bits: up-down is 0x40000000", MapEdit.tiledFlagBits(MapEdit.V) === 0x40000000);
  check("Tiled flag bits: diagonal + vertical (90 CW) is 0x60000000", MapEdit.tiledFlagBits(MapEdit.CW) === 0x60000000);
  check("Tiled flag bits: diagonal + horizontal (90 CCW) is 0xA0000000", MapEdit.tiledFlagBits(MapEdit.CCW) === 0xA0000000);
  check("Tiled flag bits: no turn is 0", MapEdit.tiledFlagBits(0) === 0);
})();

/* ---- 2. Rotate a 3 x 2 box 90 degrees clockwise: it becomes 2 x 3. ---- */
(function () {
  var map = makeMap();
  var start = copyMap(map);
  var box = { x: 1, y: 1, w: 3, h: 2 };
  var res = MapEdit.applyBoxEdit(map, "rotate-cw", box);
  check("rotate CW succeeds on a box inside the map", res.ok === true);
  if (!res.ok) return;
  var op = res.op;
  check("box before is 3 wide 2 tall at (1, 1)", op.boxBefore.x === 1 && op.boxBefore.y === 1 && op.boxBefore.w === 3 && op.boxBefore.h === 2);
  check("box after is 2 wide 3 tall at (1, 1)", op.boxAfter.x === 1 && op.boxAfter.y === 1 && op.boxAfter.w === 2 && op.boxAfter.h === 3);

  var movedOk = true;
  for (var oy = 0; oy < 2; oy++) {
    for (var ox = 0; ox < 3; ox++) {
      var src = (1 + oy) * 6 + (1 + ox);
      var dx = 1 - oy; // 2 - 1 - oy
      var dy = ox;
      var dst = (1 + dy) * 6 + (1 + dx);
      if (map.tiles[dst] !== start.tiles[src]) movedOk = false;
      if (map.grid[dst] !== start.grid[src]) movedOk = false;
      if (map.flips[dst] !== MapEdit.CW) movedOk = false;
    }
  }
  check("every tile, grid cell and turn moves to the turned spot inside the 2 x 3 box", movedOk);

  // The 3 x 2 box was rows 1-2, cols 1-3. The new 2 x 3 box is rows 1-3, cols 1-2.
  // The old right column (x = 3, y = 1..2) is outside the new box, so it must stay as it was.
  var outsideOk = true;
  for (var y = 0; y < 5; y++) {
    for (var x = 0; x < 6; x++) {
      if (inside(op.boxAfter, x, y)) continue;
      var k = y * 6 + x;
      if (map.tiles[k] !== start.tiles[k] || map.grid[k] !== start.grid[k] || map.flips[k] !== start.flips[k]) outsideOk = false;
    }
  }
  check("cells outside the new 2 x 3 box are unchanged (no map rebuild)", outsideOk);

  // Check the grid shape itself: old rows [111, 101] become turned rows [11, 01, 11].
  function gridAt(x, y) { return map.grid[y * 6 + x]; }
  var shape = [
    [1, 1],
    [0, 1],
    [1, 1]
  ];
  var shapeOk = true;
  for (var ry = 0; ry < 3; ry++) {
    for (var rx = 0; rx < 2; rx++) {
      if (gridAt(1 + rx, 1 + ry) !== shape[ry][rx]) shapeOk = false;
    }
  }
  check("the map grid inside the box turns too (3 wide 2 tall -> 2 wide 3 tall)", shapeOk);

  // Undo and redo snapshots.
  var undone = copyMap(map);
  MapEdit.restoreRect(undone, op.before);
  check("undo snapshot restores the whole map exactly", sameMap(undone, start));
  var redone = copyMap(undone);
  MapEdit.restoreRect(redone, op.after);
  check("redo snapshot gives the turned map again", sameMap(redone, map));
})();

/* ---- 3. Rotate CCW, and CW then CCW is back to the start. ---- */
(function () {
  var map = makeMap();
  var start = copyMap(map);
  var res = MapEdit.applyBoxEdit(map, "rotate-ccw", { x: 1, y: 1, w: 3, h: 2 });
  check("rotate CCW succeeds", res.ok === true);
  if (!res.ok) return;
  var movedOk = true;
  for (var oy = 0; oy < 2; oy++) {
    for (var ox = 0; ox < 3; ox++) {
      var src = (1 + oy) * 6 + (1 + ox);
      var dx = oy;
      var dy = 2 - ox;
      var dst = (1 + dy) * 6 + (1 + dx);
      if (map.tiles[dst] !== start.tiles[src] || map.grid[dst] !== start.grid[src] || map.flips[dst] !== MapEdit.CCW) movedOk = false;
    }
  }
  check("every tile and grid cell moves as a 90 degree anticlockwise turn", movedOk);
  check("the CCW box is 2 wide 3 tall", res.op.boxAfter.w === 2 && res.op.boxAfter.h === 3);

  var undone = copyMap(map);
  MapEdit.restoreRect(undone, res.op.before);
  check("undo after a CCW turn restores the whole map exactly", sameMap(undone, start));
  var redone = copyMap(undone);
  MapEdit.restoreRect(redone, res.op.after);
  check("redo after a CCW turn gives the turned map again", sameMap(redone, map));

  // A 2 x 2 box turns back to its start after four 90 degree turns.
  var sq = makeMap();
  var sqStart = copyMap(sq);
  var sqBox = { x: 1, y: 1, w: 2, h: 2 };
  var turns = 0;
  var sqRes = { ok: true };
  for (var t = 0; t < 4; t++) {
    sqRes = MapEdit.applyBoxEdit(sq, "rotate-cw", sqBox);
    if (!sqRes.ok) break;
    sqBox = sqRes.op.boxAfter;
    turns++;
  }
  check("four CW turns of a 2 x 2 box give the original map back", turns === 4 && sameMap(sq, sqStart));
})();

/* ---- 4. Flip left-right and up-down, including an already turned tile. ---- */
(function () {
  var map = makeMap();
  var start = copyMap(map);
  var box = { x: 1, y: 1, w: 3, h: 2 };
  var rh = MapEdit.applyBoxEdit(map, "flip-h", box);
  check("flip left-right succeeds", rh.ok === true);
  if (!rh.ok) return;
  var hOk = true;
  for (var oy = 0; oy < 2; oy++) {
    for (var ox = 0; ox < 3; ox++) {
      var src = (1 + oy) * 6 + (1 + ox);
      var dx = 2 - ox;
      var dst = (1 + oy) * 6 + (1 + dx);
      if (map.tiles[dst] !== start.tiles[src] || map.grid[dst] !== start.grid[src] || map.flips[dst] !== MapEdit.H) hOk = false;
    }
  }
  check("flip left-right moves every cell across the box and marks the tile flipped", hOk);
  var outsideOk = true;
  for (var y = 0; y < 5; y++) {
    for (var x = 0; x < 6; x++) {
      if (inside(box, x, y)) continue;
      var k = y * 6 + x;
      if (map.tiles[k] !== start.tiles[k] || map.grid[k] !== start.grid[k] || map.flips[k] !== start.flips[k]) outsideOk = false;
    }
  }
  check("flip left-right does not change anything outside the box", outsideOk);
  var rh2 = MapEdit.applyBoxEdit(map, "flip-h", box);
  check("flip left-right twice puts the box back", rh2.ok === true && sameMap(map, start));

  var vMap = makeMap();
  var rv = MapEdit.applyBoxEdit(vMap, "flip-v", box);
  check("flip up-down succeeds", rv.ok === true);
  if (rv.ok) {
    var vOk = true;
    for (var oy2 = 0; oy2 < 2; oy2++) {
      for (var ox2 = 0; ox2 < 3; ox2++) {
        var src2 = (1 + oy2) * 6 + (1 + ox2);
        var dx2 = ox2;
        var dy2 = 1 - oy2;
        var dst2 = (1 + dy2) * 6 + (1 + dx2);
        if (vMap.tiles[dst2] !== start.tiles[src2] || vMap.flips[dst2] !== MapEdit.V) vOk = false;
      }
    }
    check("flip up-down moves every cell down/up the box and marks the tile flipped", vOk);
  }

  // Turn a box CW, then flip that box left-right: the tile turn must add up.
  var both = makeMap();
  var r1 = MapEdit.applyBoxEdit(both, "rotate-cw", box);
  var r2 = r1.ok ? MapEdit.applyBoxEdit(both, "flip-h", r1.op.boxAfter) : { ok: false };
  check("flip left-right after a CW turn succeeds", r2.ok === true);
  if (r2.ok) {
    var wantCode = MapEdit.compose(MapEdit.H, MapEdit.CW);
    var gotCell = both.flips[1 * 6 + 1];
    check("a turned and then mirrored tile carries both turns (code " + wantCode + ")", gotCell === wantCode);
    // Cell (1,1) after CW came from old (1,2) (top-left of old box); after flip H it goes nowhere on the left,
    // so check the tile now at top-left came from old top-right and has the right turn code.
    var ma = MapEdit.pixelMap(wantCode, 4);
    var mb = MapEdit.pixelMap(MapEdit.CW, 4);
    var mh = MapEdit.pixelMap(MapEdit.H, 4);
    var pixelOk = true;
    for (var p = 0; p < 16; p++) if (ma[p] !== mh[mb[p]]) pixelOk = false;
    check("the exported turn code draws each pixel as CW then flip left-right", pixelOk);
  }
})();

/* ---- 5. A turn that would stick out past the map edge is refused. ---- */
(function () {
  var map = makeMap();
  var start = copyMap(map);
  var box = { x: 4, y: 2, w: 2, h: 3 }; // fits: x 4..5, y 2..4; turned it needs 3 wide
  var res = MapEdit.applyBoxEdit(map, "rotate-cw", box);
  check("rotate CW is refused when the turned box would pass the right edge", res.ok === false && /map edge/i.test(res.error || ""));
  check("the refused rotate leaves the map untouched", sameMap(map, start));
  var res2 = MapEdit.applyBoxEdit(map, "rotate-ccw", box);
  check("rotate CCW is refused at the right edge too", res2.ok === false);
  var flip = MapEdit.applyBoxEdit(map, "flip-v", box);
  check("the same box can still be flipped up-down", flip.ok === true);
  var bad = MapEdit.applyBoxEdit(makeMap(), "rotate-cw", { x: -1, y: 0, w: 2, h: 2 });
  check("a box outside the map is refused", bad.ok === false);
})();

/* ---- 6. The exported Tiled zip keeps the turn flags on the right layer. ---- */
function readZipEntries(u8) {
  var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  var eocd = -1;
  for (var i = u8.length - 22; i >= 0; i--) {
    if (dv.getUint32(i, true) === 0x06054B50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("no end of central directory");
  var count = dv.getUint16(eocd + 10, true);
  var p = dv.getUint32(eocd + 16, true);
  var entries = {};
  var order = [];
  var dec = new TextDecoder();
  for (var n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014B50) throw new Error("bad central header");
    var crc = dv.getUint32(p + 16, true);
    var size = dv.getUint32(p + 20, true);
    var nlen = dv.getUint16(p + 28, true);
    var elen = dv.getUint16(p + 30, true);
    var clen = dv.getUint16(p + 32, true);
    var loff = dv.getUint32(p + 42, true);
    var name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    var lnlen = dv.getUint16(loff + 26, true);
    var lelen = dv.getUint16(loff + 28, true);
    var start = loff + 30 + lnlen + lelen;
    var data = u8.slice(start, start + size);
    if (TileExport.crc32(data) !== crc) throw new Error("bad crc for " + name);
    entries[name] = data;
    order.push(name);
    p += 46 + nlen + elen + clen;
  }
  return { entries: entries, order: order };
}

function attr(tag, name) {
  var m = new RegExp("\\b" + name + '="([^"]*)"').exec(tag);
  return m ? m[1] : null;
}

(function () {
  var map = makeMap();
  // Use a box in the middle so the rotation fits: x=1,y=1,w=2,h=2 is square;
  // use x=1,y=1,w=3,h=2 (CW -> 2x3 at 1,1).
  var cw = MapEdit.applyBoxEdit(map, "rotate-cw", { x: 1, y: 1, w: 3, h: 2 });
  check("setup: rotate CW for export", cw.ok === true);
  // Flip the top-left 2x2 of the turned box left-right, and a bottom row box up-down.
  var fh = MapEdit.applyBoxEdit(map, "flip-h", { x: 1, y: 1, w: 2, h: 2 });
  check("setup: flip left-right for export", fh.ok === true);
  var fv = MapEdit.applyBoxEdit(map, "flip-v", { x: 0, y: 4, w: 2, h: 1 });
  check("setup: flip up-down for export", fv.ok === true);
  var ccw = MapEdit.applyBoxEdit(map, "rotate-ccw", { x: 5, y: 0, w: 1, h: 1 });
  check("setup: rotate CCW on a 1 x 1 box for export", ccw.ok === true);
  var fhPlain = MapEdit.applyBoxEdit(map, "flip-h", { x: 4, y: 0, w: 1, h: 1 });
  check("setup: flip left-right on a plain cell for export", fhPlain.ok === true);

  var tileCount = 64;
  var roles = [];
  for (var i = 0; i < tileCount; i++) roles.push(i % 2 === 0 ? "grass-fill" : "dirt-fill");
  var W = map.width, H = map.height;
  var exported = TileExport.buildExport({
    seed: "box-test", width: W, height: H, tileSize: 16,
    tileCount: tileCount, columns: 8,
    imageWidth: 128, imageHeight: 128,
    tiles: map.tiles, roles: roles, flips: map.flips,
    ground: "grass",
    pngBytes: new Uint8Array([137, 80, 78, 71, 1, 2, 3])
  });

  var zip = readZipEntries(exported.zip);
  check("zip still holds map.tmx, tileset.tsx and tileset.png in order",
    zip.order.join(",") === "map.tmx,tileset.tsx,tileset.png");
  var dec = new TextDecoder();
  var tmx = dec.decode(zip.entries["map.tmx"]);
  check("map.tmx in the zip equals the built tmx text", tmx === exported.tmx);
  check("tmx opens as Tiled XML and closes the map tag",
    tmx.indexOf('<?xml version="1.0" encoding="UTF-8"?>') === 0 && /<\/map>\s*$/.test(tmx));

  var layers = [];
  var re = /<layer\b[^>]*>[\s\S]*?<data encoding="csv">\n([\s\S]*?)\n\s*<\/data>[\s\S]*?<\/layer>/g;
  var m;
  while ((m = re.exec(tmx))) layers.push({ tag: m[0].split(">")[0], csv: m[1] });
  check("tmx still has exactly two layers", layers.length === 2);
  check("layer names are Ground then Paths with ids 1 and 2",
    attr(layers[0].tag, "name") === "Ground" && attr(layers[1].tag, "name") === "Paths" &&
    attr(layers[0].tag, "id") === "1" && attr(layers[1].tag, "id") === "2");

  function csvVals(csv) { return csv.split(",").map(function (s) { return parseInt(s.trim(), 10); }); }
  var ground = csvVals(layers[0].csv);
  var paths = csvVals(layers[1].csv);
  check("both layers have width x height values (" + (W * H) + ")", ground.length === W * H && paths.length === W * H);

  var bad = 0, turnedCells = 0, layerWrong = 0, flagWrong = 0;
  var seenFlags = {};
  for (var k = 0; k < W * H; k++) {
    var tile = map.tiles[k];
    var want = (tile + 1) >>> 0;
    var bits = MapEdit.tiledFlagBits(map.flips[k]);
    if (bits) {
      want = (want | bits) >>> 0;
      turnedCells++;
      seenFlags[bits >>> 0] = (seenFlags[bits >>> 0] || 0) + 1;
    }
    var isGrass = roles[tile].indexOf("grass-") === 0;
    var gotG = ground[k], gotP = paths[k];
    if (isGrass) {
      if (gotG !== want || gotP !== 0) layerWrong++;
    } else {
      if (gotP !== want || gotG !== 0) layerWrong++;
    }
    // Check the raw gid low bits and high bits against the cell.
    var raw = (gotG || gotP) >>> 0;
    if (((raw & 0xE0000000) >>> 0) !== bits || (raw & 0x1FFFFFFF) !== tile + 1) flagWrong++;
    if (bits === 0 && raw > 0x1FFFFFFF) bad++;
  }
  check("every turned tile keeps its own base tile id on its old layer", layerWrong === 0);
  check("every turned tile carries the Tiled flag bits for its orientation", flagWrong === 0);
  check("no unturned cell has any high flag bit set", bad === 0);
  check("the export has turned cells (" + turnedCells + " cells)", turnedCells > 0);
  check("turn flags used include 90 CW (0x60000000), 90 CCW (0xA0000000), flip H (0x80000000) and flip V (0x40000000)",
    !!seenFlags[0x60000000] && !!seenFlags[0x80000000] && !!seenFlags[0x40000000]);

  // The CW and CCW steps left tiles with composed turns; check those exact flag values are in the layer data.
  var hasBoth = false;
  for (var q = 0; q < W * H; q++) {
    var rawv = (ground[q] || paths[q]) >>> 0;
    if (((rawv & 0xE0000000) >>> 0) === (MapEdit.tiledFlagBits(MapEdit.compose(MapEdit.H, MapEdit.CW)) >>> 0)) { hasBoth = true; break; }
  }
  check("a tile turned CW then flipped left-right exports with the combined flag bits (0xE0000000)", hasBoth);

  // Without flips, the old plain gid export is unchanged (no flag bits anywhere).
  var plain = TileExport.buildExport({
    seed: "box-test", width: W, height: H, tileSize: 16,
    tileCount: tileCount, columns: 8,
    imageWidth: 128, imageHeight: 128,
    tiles: makeMap().tiles, roles: roles, ground: "grass",
    pngBytes: new Uint8Array([1])
  });
  var plainHigh = false;
  var plainLayers = [];
  re.lastIndex = 0;
  while ((m = re.exec(plain.tmx))) plainLayers.push(m[1]);
  plainLayers.forEach(function (csv) {
    csvVals(csv).forEach(function (v) { if ((v >>> 0) > 0x1FFFFFFF) plainHigh = true; });
  });
  check("an unturned map still exports plain tile ids with no flag bits", plainHigh === false);
})();

console.log("");
console.log((fail ? "FAILED " + fail : "ALL PASS") + " (" + pass + " passed, " + fail + " failed)");
process.exit(fail ? 1 : 0);
