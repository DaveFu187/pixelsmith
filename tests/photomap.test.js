/*
 * Node test for the PixelSmith photo to map core (photomap.js).
 * Run: node tests/photomap.test.js
 */
"use strict";

var path = require("path");
var PhotoMap = require(path.join(__dirname, "..", "photomap.js"));
var MapTiles = require(path.join(__dirname, "..", "maptiles.js"));

var pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}

/* ---- Small hand built images. ---- */
function makePhoto(w, h, pixelAt) {
  var data = new Uint8ClampedArray(w * h * 4);
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      var px = pixelAt(x, y);
      var i = (y * w + x) * 4;
      data[i] = px[0];
      data[i + 1] = px[1];
      data[i + 2] = px[2];
      data[i + 3] = px.length > 3 ? px[3] : 255;
    }
  }
  return { data: data, width: w, height: h };
}

/*
 * tiles: one entry per tile, each an [r,g,b] or [r,g,b,a] for a flat tile,
 * or a function (x, y) returning a pixel.
 */
function makeTileSheet(ts, tiles) {
  var cols = tiles.length;
  var w = cols * ts, h = ts;
  var data = new Uint8ClampedArray(w * h * 4);
  for (var ti = 0; ti < tiles.length; ti++) {
    var tile = tiles[ti];
    for (var y = 0; y < ts; y++) {
      for (var x = 0; x < ts; x++) {
        var px = typeof tile === "function" ? tile(x, y) : tile;
        var i = (y * w + ti * ts + x) * 4;
        data[i] = px[0];
        data[i + 1] = px[1];
        data[i + 2] = px[2];
        data[i + 3] = px.length > 3 ? px[3] : 255;
      }
    }
  }
  return { data: data, width: w, height: h };
}

function makeDetails(roles, edgeSides) {
  var details = roles.map(function (r, i) {
    return { index: i, edgeSide: edgeSides && edgeSides[i] || null, corner: null, group: r };
  });
  return details;
}

/* ---- 1. Cell count from a chosen cells wide, keeping photo shape. ---- */
var g = PhotoMap.cellGrid(1600, 960, 32, 50);
check("1600 x 960 at 32 px and 50 cells wide makes 50 x 30", g.cols === 50 && g.rows === 30);
g = PhotoMap.cellGrid(1600, 960, 32, 25);
check("half as wide keeps the shape: 25 x 15", g.cols === 25 && g.rows === 15);
g = PhotoMap.cellGrid(1600, 960, 32);
check("no cells wide set uses one cell per tileset tile: 50 x 30", g.cols === 50 && g.rows === 30);
g = PhotoMap.cellGrid(640, 640, 32, 10);
check("square photo stays square: 10 x 10", g.cols === 10 && g.rows === 10);

/* ---- 2. Flat green left half, blue right half. ---- */
var GREEN = [0, 180, 0];
var BLUE = [40, 90, 200];
var ts = 8;
var sheet = makeTileSheet(ts, [GREEN, BLUE]);
var profiles = PhotoMap.buildTileProfiles(sheet.data, sheet.width, sheet.height, ts);
check("two tiles read from the small sheet", profiles.length === 2);
check("green tile has its colour and no clear pixels",
  profiles[0].colours[0].r === GREEN[0] && profiles[0].colours[0].g === GREEN[1] &&
  profiles[0].colours[0].b === GREEN[2] && profiles[0].clearFraction === 0);
check("blue tile has its colour and no clear pixels",
  profiles[1].colours[0].r === BLUE[0] && profiles[1].colours[0].g === BLUE[1] &&
  profiles[1].colours[0].b === BLUE[2] && profiles[1].clearFraction === 0);

var tinyPhoto = makePhoto(16, 8, function (x) {
  return x < 8 ? GREEN : BLUE;
});
var roles2 = ["grass-fill", "dirt-fill"];
var idx2 = MapTiles.buildRoleIndex(roles2, makeDetails(roles2));

function runPhoto(photo, tileSize, roles, index, extra) {
  var opts = {
    photo: photo,
    profiles: PhotoMap.buildTileProfiles(sheet.data, sheet.width, sheet.height, tileSize),
    tileSize: tileSize,
    roles: roles,
    roleIndex: index,
    seed: "1",
    ground: "grass",
    path: "dirt",
    layers: "both",
    blend: "strong",
    jitter: 0
  };
  if (extra) Object.keys(extra).forEach(function (k) { opts[k] = extra[k]; });
  return PhotoMap.generatePhotoMap(opts);
}

var res = runPhoto(tinyPhoto, ts, roles2, idx2, { cellsW: 2 });
check("2 cells wide gives a 2 x 1 map", res.width === 2 && res.height === 1 && res.map.width === 2 && res.map.height === 1);
check("left cell picks the green grass tile", res.tiles[0] === 0);
check("right cell picks the blue dirt tile", res.tiles[1] === 1);
check("picked tiles match the green and blue halves", res.tiles[0] === 0 && res.tiles[1] === 1);
check("left cell is ground and right cell is path", res.grid[0] === 0 && res.grid[1] === 1);
check("map grid is the same as the returned grid", res.map.grid === res.grid);

res = runPhoto(tinyPhoto, ts, roles2, idx2, { cellsW: 4 });
check("4 cells wide keeps the photo shape: 4 x 2", res.width === 4 && res.height === 2 && res.tiles.length === 8);
var halvesOk = true;
for (var y = 0; y < 2; y++) {
  for (var x = 0; x < 4; x++) {
    var want = x < 2 ? 0 : 1;
    if (res.tiles[y * 4 + x] !== want) halvesOk = false;
  }
}
check("every cell in the left half is green and every right-half cell is blue", halvesOk);

res = runPhoto(tinyPhoto, ts, roles2, idx2, { cellsW: 2, layers: "ground" });
check("Ground only keeps both cells on the grass tile", res.tiles[0] === 0 && res.tiles[1] === 0);
check("Ground only leaves no path cells", res.grid[0] === 0 && res.grid[1] === 0);

/* ---- 3. Blend pass: edge tiles on the join. ---- */
var sheet4 = makeTileSheet(ts, [GREEN, GREEN, BLUE, BLUE]);
var profiles4 = PhotoMap.buildTileProfiles(sheet4.data, sheet4.width, sheet4.height, ts);
var roles4 = ["grass-fill", "grass-edge", "dirt-fill", "dirt-edge"];
var idx4 = MapTiles.buildRoleIndex(roles4, makeDetails(roles4, [null, "right", null, "left"]));

function run4(extra) {
  var opts = {
    photo: tinyPhoto,
    profiles: profiles4,
    tileSize: ts,
    roles: roles4,
    roleIndex: idx4,
    cellsW: 2,
    seed: "1",
    ground: "grass",
    path: "dirt",
    layers: "both",
    blend: "strong",
    jitter: 0
  };
  if (extra) Object.keys(extra).forEach(function (k) { opts[k] = extra[k]; });
  return PhotoMap.generatePhotoMap(opts);
}
var off = run4({ blend: "off" });
check("Blend off keeps the plain fill tiles on the join", off.tiles[0] === 0 && off.tiles[1] === 2);
var light = run4({ blend: "light" });
check("Blend light uses edge tiles on the join", light.tiles[0] === 1 && light.tiles[1] === 3);
var strong = run4({ blend: "strong" });
check("Blend strong uses edge tiles on the join", strong.tiles[0] === 1 && strong.tiles[1] === 3);

/* ---- 4. Mostly clear prop tiles are kept off flat ground. ---- */
var brightGreen = [0, 180, 0];
var sheetProp = makeTileSheet(ts, [
  [0, 150, 0],
  function (x, yy) { return yy === 0 ? [brightGreen[0], brightGreen[1], brightGreen[2], 255] : [0, 0, 0, 0]; },
  [BLUE[0], BLUE[1], BLUE[2]]
]);
var profilesProp = PhotoMap.buildTileProfiles(sheetProp.data, sheetProp.width, sheetProp.height, ts);
check("prop tile is mostly clear", profilesProp[1].clearFraction > 0.5);
var photoProp = makePhoto(24, 8, function (x) {
  return x < 16 ? brightGreen : BLUE;
});
var rolesProp = ["grass-fill", "grass-fill", "dirt-fill"];
var idxProp = MapTiles.buildRoleIndex(rolesProp, makeDetails(rolesProp));
var propRes = PhotoMap.generatePhotoMap({
  photo: photoProp,
  profiles: profilesProp,
  tileSize: ts,
  roles: rolesProp,
  roleIndex: idxProp,
  cellsW: 3,
  seed: "1",
  ground: "grass",
  path: "dirt",
  layers: "both",
  blend: "off",
  jitter: 0
});
check("flat green cell skips the closer mostly clear prop tile", propRes.tiles[0] === 0);
check("green cell near the blue edge may use the prop tile", propRes.tiles[1] === 1);
check("blue cell still picks the blue tile", propRes.tiles[2] === 2);

/* ---- 5. Seed and jitter give different tile choices. ---- */
var sheetDup = makeTileSheet(ts, [GREEN, GREEN, GREEN]);
var profilesDup = PhotoMap.buildTileProfiles(sheetDup.data, sheetDup.width, sheetDup.height, ts);
var rolesDup = ["grass-fill", "grass-fill", "grass-fill"];
var idxDup = MapTiles.buildRoleIndex(rolesDup, makeDetails(rolesDup));
var flatPhoto = makePhoto(32, 8, function () { return GREEN; });

function runSeed(seed, jitter) {
  return PhotoMap.generatePhotoMap({
    photo: flatPhoto,
    profiles: profilesDup,
    tileSize: ts,
    roles: rolesDup,
    roleIndex: idxDup,
    cellsW: 4,
    seed: seed,
    ground: "grass",
    path: "dirt",
    layers: "both",
    blend: "off",
    jitter: jitter
  });
}
var a1 = runSeed("alpha", 35);
var a2 = runSeed("alpha", 35);
check("same seed and jitter gives the same tiles", Array.prototype.join.call(a1.tiles, ",") === Array.prototype.join.call(a2.tiles, ","));
var patterns = {};
["alpha", "beta", "gamma", "delta", "epsilon", "zeta"].forEach(function (s) {
  patterns[Array.prototype.join.call(runSeed(s, 35).tiles, ",")] = true;
});
check("different seeds with jitter give different tile choices", Object.keys(patterns).length > 1);
var noJitter = runSeed("beta", 0);
var allFirst = true;
for (var ni = 0; ni < noJitter.tiles.length; ni++) if (noJitter.tiles[ni] !== 0) allFirst = false;
check("jitter 0 and equal colours picks the first tile in the sheet", allFirst);

if (fail) {
  console.log(fail + " check(s) failed.");
  process.exit(1);
}
console.log("All " + pass + " photo map checks passed.");
