/*
 * Node test for the PixelSmith map tile chooser (map blending).
 * Run: node tests/maptiles.test.js
 */
"use strict";

var path = require("path");
var MapTiles = require(path.join(__dirname, "..", "maptiles.js"));
var Sort = require(path.join(__dirname, "..", "tilesort.js"));
var MapGen = require(path.join(__dirname, "..", "mapgen.js"));

var fail = 0;
function check(name, cond) {
  console.log((cond ? "PASS " : "FAIL ") + name);
  if (!cond) fail = 1;
}

/* ---- A full set of roles with all 8 directions for both grounds. ---- */
function fullRoles() {
  // 0 grass-fill
  // 1..4 grass-edge top,right,bottom,left
  // 5..8 grass-corner tr,br,bl,tl
  // 9 dirt-fill
  // 10..13 dirt-edge top,right,bottom,left
  // 14..17 dirt-corner tr,br,bl,tl
  // 18..20 transparent
  var roles = [
    "grass-fill",
    "grass-edge", "grass-edge", "grass-edge", "grass-edge",
    "grass-corner", "grass-corner", "grass-corner", "grass-corner",
    "dirt-fill",
    "dirt-edge", "dirt-edge", "dirt-edge", "dirt-edge",
    "dirt-corner", "dirt-corner", "dirt-corner", "dirt-corner",
    "transparent", "transparent", "transparent"
  ];
  var details = roles.map(function (r, i) { return { index: i, edgeSide: null, corner: null, group: r }; });
  ["top", "right", "bottom", "left"].forEach(function (s, k) {
    details[1 + k].edgeSide = s;
    details[10 + k].edgeSide = s;
  });
  ["tr", "br", "bl", "tl"].forEach(function (c, k) {
    details[5 + k].corner = c;
    details[14 + k].corner = c;
  });
  return { roles: roles, details: details };
}

function gridOf(rows) {
  var h = rows.length, w = rows[0].length;
  var grid = new Uint8Array(w * h);
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) grid[y * w + x] = rows[y][x] === "#" ? 1 : 0;
  }
  return { width: w, height: h, grid: grid };
}

/* ---- 1. All 16 neighbour masks map to the right shape and direction. ---- */
(function () {
  var want = {
    0: "fill:", 1: "edge:top", 8: "edge:left", 4: "edge:bottom", 2: "edge:right",
    9: "corner:tl", 3: "corner:tr", 6: "corner:br", 12: "corner:bl",
    5: "edge:top", 10: "edge:right",
    7: "corner:tr", 14: "corner:br", 11: "corner:tr", 13: "corner:bl", 15: "corner:tr"
  };
  var ok = true;
  for (var mask = 0; mask < 16; mask++) {
    var res = MapTiles.maskToShape(mask);
    var got = res.shape + ":" + (res.dir === null ? "" : res.dir);
    if (got !== want[mask]) { ok = false; console.log("  mask " + mask + " wanted " + want[mask] + " got " + got); }
  }
  check("all 16 neighbour masks pick the right shape and direction", ok);
})();

/* ---- 2. 3x3 dirt block in a 7x7 grass map. ---- */
(function () {
  var f = fullRoles();
  var idx = MapTiles.buildRoleIndex(f.roles, f.details);
  var m = gridOf([
    ".......",
    ".......",
    "..###..",
    "..###..",
    "..###..",
    ".......",
    "......."
  ]);
  var res = MapTiles.chooseCells(m, idx, { ground: "grass", path: "dirt" });
  var t = res.tiles;
  var at = function (x, y) { return t[y * m.width + x]; };

  check("no notes when every shape group has tiles", res.notes.length === 0);
  check("dirt centre is dirt fill", at(3, 3) === 9);
  check("dirt edge top/right/bottom/left face out", at(3, 2) === 10 && at(4, 3) === 11 && at(3, 4) === 12 && at(2, 3) === 13);
  check("dirt corners face tl, tr, bl, br",
    at(2, 2) === 17 && at(4, 2) === 14 && at(2, 4) === 16 && at(4, 4) === 15);
  check("grass above the block faces down (edge bottom)", at(3, 1) === 3 && at(2, 1) === 3);
  check("grass beside the block faces in (edge right / left)", at(1, 2) === 2 && at(5, 2) === 4);
  check("grass further away is grass fill", at(3, 0) === 0 && at(0, 0) === 0 && at(6, 6) === 0);
  check("every cell has a tile", Array.prototype.every.call(t, function (v) { return v >= 0 && v <= 17; }));

  // Same map, swapped grounds: grass ground becomes path and dirt becomes ground.
  var swap = MapTiles.chooseCells(m, idx, { ground: "dirt", path: "grass" });
  check("swapped grounds: old dirt centre now uses grass fill", swap.tiles[3 * 7 + 3] === 0);
  check("swapped grounds: old grass above block now uses dirt edge bottom", swap.tiles[1 * 7 + 3] === 12);
})();

/* ---- 3. A stepped path: grass and dirt both get corners, facing right. ---- */
(function () {
  var f = fullRoles();
  var idx = MapTiles.buildRoleIndex(f.roles, f.details);
  var m = gridOf([
    ".......",
    ".......",
    "...##..",
    "..##...",
    ".......",
    ".......",
    "......."
  ]);
  var res = MapTiles.chooseCells(m, idx, { ground: "grass", path: "dirt" });
  var at = function (x, y) { return res.tiles[y * 7 + x]; };
  check("stepped path: dirt corners face tl, tr, br", at(3, 2) === 17 && at(4, 2) === 14 && at(3, 3) === 15);
  check("stepped path: grass corners face br and tl", at(2, 2) === 6 && at(4, 3) === 8);
  check("stepped path: no notes", res.notes.length === 0);
})();

/* ---- 4. Single-tile dots are cleaned: no stray specks or holes. ---- */
(function () {
  var f = fullRoles();
  var idx = MapTiles.buildRoleIndex(f.roles, f.details);

  var speck = gridOf([
    ".....",
    ".....",
    "..#..",
    ".....",
    "....."
  ]);
  var r1 = MapTiles.chooseCells(speck, idx, { ground: "grass", path: "dirt" });
  check("lone dirt tile becomes grass fill (no single dust dot)",
    Array.prototype.every.call(r1.tiles, function (v) { return v === 0; }));

  var hole = gridOf([
    "#####",
    "#####",
    "##.##",
    "#####",
    "#####"
  ]);
  var r2 = MapTiles.chooseCells(hole, idx, { ground: "grass", path: "dirt" });
  check("single grass tile inside dirt becomes dirt fill (no single hole)",
    Array.prototype.every.call(r2.tiles, function (v) { return v === 9; }));

  var edgeSpeck = gridOf([
    ".....",
    ".....",
    ".....",
    "....#",
    "....."
  ]);
  var r3 = MapTiles.chooseCells(edgeSpeck, idx, { ground: "grass", path: "dirt" });
  check("lone dirt tile on the map edge also becomes grass fill",
    Array.prototype.every.call(r3.tiles, function (v) { return v === 0; }));
})();

/* ---- 5. Empty shape group falls back to the fill tile and makes a note. ---- */
(function () {
  var f = fullRoles();
  // no grass corners, no dirt edges
  var roles = f.roles.slice();
  roles[5] = roles[6] = roles[7] = roles[8] = "transparent";
  roles[10] = roles[11] = roles[12] = roles[13] = "transparent";
  var idx = MapTiles.buildRoleIndex(roles, f.details);

  // stepped path needs grass corners and dirt corners
  var stepped = gridOf([
    ".......",
    ".......",
    "...##..",
    "..##...",
    ".......",
    ".......",
    "......."
  ]);
  var r1 = MapTiles.chooseCells(stepped, idx, { ground: "grass", path: "dirt" });
  check("missing grass corner falls back to grass fill", r1.tiles[2 * 7 + 2] === 0 && r1.tiles[3 * 7 + 4] === 0);
  check("dirt corner still works", r1.tiles[2 * 7 + 3] === 17);
  check("note says grass corner is missing", r1.notes.some(function (n) { return /No grass corner tiles/.test(n); }));

  // 3x3 block needs dirt edges
  var block = gridOf([
    ".......",
    ".......",
    "..###..",
    "..###..",
    "..###..",
    ".......",
    "......."
  ]);
  var r2 = MapTiles.chooseCells(block, idx, { ground: "grass", path: "dirt" });
  check("missing dirt edge falls back to dirt fill", r2.tiles[2 * 7 + 3] === 9 && r2.tiles[3 * 7 + 2] === 9 && r2.tiles[3 * 7 + 3] === 9);
  check("note says dirt edge is missing", r2.notes.some(function (n) { return /No dirt edge tiles/.test(n); }));
  check("dirt corners still work around the block", r2.tiles[2 * 7 + 2] === 17 && r2.tiles[2 * 7 + 4] === 14);
  check("grass edges still work around the block", r2.tiles[1 * 7 + 3] === 3);
  check("no grass corner note when corners are not needed", !r2.notes.some(function (n) { return /grass corner/.test(n); }));

  // no grass fill at all: first tile of the sheet is used and a note is made
  var noFill = f.roles.slice();
  noFill[0] = "transparent";
  var idx2 = MapTiles.buildRoleIndex(noFill, f.details);
  var res2 = MapTiles.chooseCells(gridOf(["...", "...", "..."]), idx2, { ground: "grass", path: "dirt" });
  check("missing grass fill uses the first tile of the sheet", res2.tiles[0] === 0);
  check("note says grass fill is missing", res2.notes.some(function (n) { return /No grass fill tiles/.test(n); }));
})();

/* ---- 6. Same input gives the same tiles; real auto sort + generated map. ---- */
(function () {
  // Build the messy 16 px test sheet from the tile sort test by loading its builders.
  var fs = require("fs");
  var src = fs.readFileSync(path.join(__dirname, "tilesort.test.js"), "utf8");
  var cut = src.replace(/function runLabelTests[\s\S]*$/, "") + "\nmodule.exports = { buildMessySet: buildMessySet };\n";
  var tmp = path.join(require("os").tmpdir(), "pixelsmith-testsets-" + process.pid + ".js");
  fs.writeFileSync(tmp, cut.replace('require(path.join(__dirname, "..", "tilesort.js"))', "require(" + JSON.stringify(path.join(__dirname, "..", "tilesort.js")) + ")"));
  var build = require(tmp).buildMessySet();
  fs.unlinkSync(tmp);

  var sorted = Sort.autoSortTiles(build.sheet.data, build.sheet.width, build.sheet.height, 16);
  var idx = MapTiles.buildRoleIndex(sorted.roles, sorted.details);
  var map = MapGen.generateMap("777", 100, 60);
  var a = MapTiles.chooseCells(map, idx, { ground: "grass", path: "dirt" });
  var b = MapTiles.chooseCells(map, idx, { ground: "grass", path: "dirt" });

  check("same map and sort give the same tiles", a.tiles.join() === b.tiles.join());
  check("auto-sorted sheet draws a 100x60 map with no notes", a.notes.length === 0);

  // Every cell: its chosen tile is in the group the neighbour mask asks for.
  var roles = sorted.roles;
  var bad = 0, edges = 0, corners = 0, fills = 0;
  var w = map.width, h = map.height, t = a.tiles, ip = a.isPath;
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      var k = y * w + x;
      var isP = ip[k] === 1;
      var mask = 0;
      if (y > 0 && (ip[k - w] === 1) !== isP) mask |= 1;
      if (x < w - 1 && (ip[k + 1] === 1) !== isP) mask |= 2;
      if (y < h - 1 && (ip[k + w] === 1) !== isP) mask |= 4;
      if (x > 0 && (ip[k - 1] === 1) !== isP) mask |= 8;
      var want = MapTiles.maskToShape(mask);
      var group = (isP ? "dirt" : "grass") + "-" + want.shape;
      if (roles[t[k]] !== group) bad++;
      if (want.shape === "edge") edges++;
      if (want.shape === "corner") corners++;
      if (want.shape === "fill") fills++;
    }
  }
  check("every one of the 6000 cells uses a tile from the right group (" + fills + " fill, " + edges + " edge, " + corners + " corner)", bad === 0 && fills > 0 && edges > 0 && corners > 0);

  // Hole check on the cleaned map the tiles were drawn from.
  var lone = 0, holes = 0;
  for (y = 0; y < h; y++) {
    for (x = 0; x < w; x++) {
      var c = y * w + x, cnt = 0, tot = 0;
      if (y > 0) { tot++; cnt += ip[c - w]; }
      if (x < w - 1) { tot++; cnt += ip[c + 1]; }
      if (y < h - 1) { tot++; cnt += ip[c + w]; }
      if (x > 0) { tot++; cnt += ip[c - 1]; }
      if (ip[c] === 1 && cnt === 0) lone++;
      if (ip[c] === 0 && tot === 4 && cnt === 4) holes++;
    }
  }
  check("no lone path tiles and no 1-tile ground holes at 100x60 (" + lone + " lone, " + holes + " holes)", lone === 0 && holes === 0);

  // Speed of tile choosing at 100x60.
  var t0 = process.hrtime.bigint();
  for (var i = 0; i < 5; i++) MapTiles.chooseCells(map, idx, { ground: "grass", path: "dirt" });
  var ms = Number(process.hrtime.bigint() - t0) / 1e6 / 5;
  check("choosing tiles for one 100x60 map takes under 10 ms (" + ms.toFixed(2) + " ms)", ms < 10);
})();

/* ---- 7. Incremental re-blend (brush) gives the same tiles as a full re-blend. ---- */
(function () {
  var fs = require("fs");
  var src = fs.readFileSync(path.join(__dirname, "tilesort.test.js"), "utf8");
  var cut = src.replace(/function runLabelTests[\s\S]*$/, "") + "\nmodule.exports = { buildMessySet: buildMessySet };\n";
  var tmp = path.join(require("os").tmpdir(), "pixelsmith-testsets2-" + process.pid + ".js");
  fs.writeFileSync(tmp, cut.replace('require(path.join(__dirname, "..", "tilesort.js"))', "require(" + JSON.stringify(path.join(__dirname, "..", "tilesort.js")) + ")"));
  var build = require(tmp).buildMessySet();
  fs.unlinkSync(tmp);

  var sorted = Sort.autoSortTiles(build.sheet.data, build.sheet.width, build.sheet.height, 16);
  var idx = MapTiles.buildRoleIndex(sorted.roles, sorted.details);
  var opts = { ground: "grass", path: "dirt" };
  var map = MapGen.generateMap("777", 40, 30);
  var w = map.width, h = map.height;
  var full = MapTiles.chooseCells(map, idx, opts);
  var grid = full.isPath.slice();
  var tiles = full.tiles.slice();

  function markAffected(set, k) {
    set.add(k);
    var x = k % w, y = Math.floor(k / w);
    if (x > 0) set.add(k - 1);
    if (x < w - 1) set.add(k + 1);
    if (y > 0) set.add(k - w);
    if (y < h - 1) set.add(k + w);
  }

  // Paint a 2x2 brush line across the top-left grass area, the way a drag does.
  var affected = new Set();
  var changed = 0;
  for (var cx = 2; cx <= 16; cx++) {
    for (var ox = 0; ox <= 1; ox++) {
      for (var oy = 0; oy <= 1; oy++) {
        var k = (2 + oy) * w + (cx + ox);
        if (grid[k] === 1) continue;
        grid[k] = 1;
        changed++;
        markAffected(affected, k);
      }
    }
  }
  affected.forEach(function (k) {
    tiles[k] = MapTiles.chooseCellAt(grid, w, h, k % w, Math.floor(k / w), idx, opts);
  });

  var after = MapTiles.chooseCells({ width: w, height: h, grid: grid }, idx, { ground: "grass", path: "dirt", clean: false });
  var same = true, outsideChanged = 0;
  for (var i = 0; i < tiles.length; i++) {
    if (tiles[i] !== after.tiles[i]) same = false;
    if (!affected.has(i) && tiles[i] !== full.tiles[i]) outsideChanged++;
  }
  check("painting changed " + changed + " cells", changed > 0);
  check("incremental re-blend matches a full re-blend for every cell", same);
  check("cells outside the painted area and their neighbours did not change", outsideChanged === 0);

  // Painted cells with grass neighbours must use edges or corners, not bare fill.
  var edgeOk = true;
  for (var x = 2; x <= 17; x++) {
    var y = 2;
    var kk = y * w + x;
    var group = sorted.roles[after.tiles[kk]];
    var grassBelow = grid[(y + 1) * w + x] === 0;
    if (grassBelow && x >= 3 && x <= 16 && !(grid[(y - 1) * w + x] === 0)) {
      // dirt tile with grass on one side only -> dirt edge bottom (top + left + right are also painted for x 3..15)
      if (x >= 4 && x <= 15 && group !== "dirt-edge") edgeOk = false;
    }
  }
  check("painted path edge uses edge tiles", edgeOk);
})();

console.log("");
console.log(fail ? "Some checks failed." : "All map tile checks passed.");
process.exit(fail);
