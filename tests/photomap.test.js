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
g = PhotoMap.cellGrid(896, 608, 32, 50);
check("896 x 608 at 50 cells wide makes 50 x 34", g.cols === 50 && g.rows === 34);
g = PhotoMap.cellGrid(896, 608, 32, 20);
check("same 896 x 608 photo at 20 cells wide makes 20 x 14", g.cols === 20 && g.rows === 14);
g = PhotoMap.cellGrid(896, 608, 32, 4);
check("cells wide under 8 is raised to 8", g.cols === 8 && g.rows === 5);
g = PhotoMap.cellGrid(896, 608, 32, 500);
check("cells wide over 200 is capped at 200", g.cols === 200 && g.rows === 136);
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

var tinyPhoto = makePhoto(64, 32, function (x) {
  return x < 32 ? GREEN : BLUE;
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

var res = runPhoto(tinyPhoto, ts, roles2, idx2, { cellsW: 8 });
check("8 cells wide gives an 8 x 4 map", res.width === 8 && res.height === 4 && res.map.width === 8 && res.map.height === 4);
check("left cells pick the green grass tile", res.tiles[0] === 0 && res.tiles[3] === 0);
check("right cells pick the blue dirt tile", res.tiles[4] === 1 && res.tiles[7] === 1);
check("left cells are ground and right cells are path", res.grid[0] === 0 && res.grid[3] === 0 && res.grid[4] === 1 && res.grid[7] === 1);
check("map grid is the same as the returned grid", res.map.grid === res.grid);

res = runPhoto(tinyPhoto, ts, roles2, idx2, { cellsW: 16 });
check("16 cells wide keeps the photo shape: 16 x 8", res.width === 16 && res.height === 8 && res.tiles.length === 128);
var halvesOk = true;
for (var y = 0; y < 8; y++) {
  for (var x = 0; x < 16; x++) {
    var want = x < 8 ? 0 : 1;
    if (res.tiles[y * 16 + x] !== want) halvesOk = false;
  }
}
check("every cell in the left half is green and every right-half cell is blue", halvesOk);

res = runPhoto(tinyPhoto, ts, roles2, idx2, { cellsW: 8, layers: "ground" });
check("Ground only keeps both halves on the grass tile", res.tiles[0] === 0 && res.tiles[7] === 0);
check("Ground only leaves no path cells", res.grid[0] === 0 && res.grid[7] === 0);

/* ---- 2b. A scaled cell colour is the average of its pixels, not one pixel. ---- */
var RED2 = [200, 40, 40];
var BLUE2 = [40, 60, 200];
var PURPLE = [120, 50, 120];
var sheetAvg = makeTileSheet(ts, [RED2, BLUE2, PURPLE]);
var profilesAvg = PhotoMap.buildTileProfiles(sheetAvg.data, sheetAvg.width, sheetAvg.height, ts);
var rolesAvg = ["grass-fill", "grass-fill", "grass-fill"];
var idxAvg = MapTiles.buildRoleIndex(rolesAvg, makeDetails(rolesAvg));
var mixPhoto = makePhoto(16, 16, function (x, yy) {
  return ((x + yy) % 2 === 0) ? RED2 : BLUE2;
});
var avgRes = PhotoMap.generatePhotoMap({
  photo: mixPhoto,
  profiles: profilesAvg,
  tileSize: ts,
  roles: rolesAvg,
  roleIndex: idxAvg,
  cellsW: 8,
  seed: "1",
  ground: "grass",
  path: "dirt",
  layers: "both",
  blend: "off",
  cleanUp: "off",
  jitter: 0
});
check("16 x 16 mixed photo at 8 cells wide makes an 8 x 8 map", avgRes.width === 8 && avgRes.height === 8);
var allPurple = true;
for (var ai = 0; ai < avgRes.tiles.length; ai++) if (avgRes.tiles[ai] !== 2) allPurple = false;
check("each scaled cell averages its 2 x 2 red and blue mix to the purple tile, not one pixel", allPurple);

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
    cellsW: 8,
  seed: "1",
  ground: "grass",
  path: "dirt",
  layers: "both",
  blend: "strong",
  cleanUp: "off",
  jitter: 0
};
  if (extra) Object.keys(extra).forEach(function (k) { opts[k] = extra[k]; });
  return PhotoMap.generatePhotoMap(opts);
}
var off = run4({ blend: "off" });
check("Blend off keeps the plain fill tiles on the join", off.tiles[3] === 0 && off.tiles[4] === 2);
var light = run4({ blend: "light" });
check("Blend light uses edge tiles on the join", light.tiles[3] === 1 && light.tiles[4] === 3);
var strong = run4({ blend: "strong" });
check("Blend strong uses edge tiles on the join", strong.tiles[3] === 1 && strong.tiles[4] === 3);

/* ---- 4. Mostly clear prop tiles are kept off flat ground. ---- */
var brightGreen = [0, 180, 0];
var sheetProp = makeTileSheet(ts, [
  [0, 150, 0],
  function (x, yy) { return yy === 0 ? [brightGreen[0], brightGreen[1], brightGreen[2], 255] : [0, 0, 0, 0]; },
  [BLUE[0], BLUE[1], BLUE[2]]
]);
var profilesProp = PhotoMap.buildTileProfiles(sheetProp.data, sheetProp.width, sheetProp.height, ts);
check("prop tile is mostly clear", profilesProp[1].clearFraction > 0.5);
var photoProp = makePhoto(48, 16, function (x) {
  return x < 24 ? brightGreen : BLUE;
});
var rolesProp = ["grass-fill", "grass-fill", "dirt-fill"];
var idxProp = MapTiles.buildRoleIndex(rolesProp, makeDetails(rolesProp));
var propRes = PhotoMap.generatePhotoMap({
  photo: photoProp,
  profiles: profilesProp,
  tileSize: ts,
  roles: rolesProp,
  roleIndex: idxProp,
  cellsW: 8,
  seed: "1",
  ground: "grass",
  path: "dirt",
  layers: "both",
  blend: "off",
  cleanUp: "off",
  jitter: 0
});
check("flat green cell skips the closer mostly clear prop tile", propRes.tiles[0] === 0);
check("green cell near the blue edge snaps to the plain green tile, not the prop", propRes.tiles[3] === 0);
check("blue cell still picks the blue tile", propRes.tiles[7] === 2);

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
    cellsW: 8,
    seed: seed,
    ground: "grass",
    path: "dirt",
    layers: "both",
    blend: "off",
    cleanUp: "off",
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

/* ---- 6. Same picture, two Cells wide values: map size follows. ---- */
var widePhoto = makePhoto(896, 608, function (x) {
  return x < 448 ? GREEN : BLUE;
});
function runWide(cellsW) {
  return PhotoMap.generatePhotoMap({
    photo: widePhoto,
    profiles: profiles,
    tileSize: ts,
    roles: roles2,
    roleIndex: idx2,
    cellsW: cellsW,
    seed: "1",
    ground: "grass",
    path: "dirt",
    layers: "both",
    blend: "off",
    cleanUp: "off",
    jitter: 0
  });
}
var w50 = runWide(50);
check("896 x 608 photo at 50 cells wide makes a 50 x 34 map", w50.width === 50 && w50.height === 34 && w50.tiles.length === 1700);
var w20 = runWide(20);
check("same 896 x 608 photo at 20 cells wide makes a 20 x 14 map", w20.width === 20 && w20.height === 14 && w20.tiles.length === 280);

/* ---- 7. Props, cut-outs and dark outline tiles are marked restricted. ---- */
var GREEN7 = [60, 120, 50];
var GREEN7B = [72, 132, 58];
var BROWN7 = [140, 95, 55];
var DARKGREEN7 = [25, 50, 20];
var propTile7 = function (x, yy) { return yy === 0 ? [60, 120, 50, 255] : [0, 0, 0, 0]; };
var sheet7 = makeTileSheet(ts, [GREEN7, GREEN7B, propTile7, DARKGREEN7, BROWN7]);
var p7 = PhotoMap.buildTileProfiles(sheet7.data, sheet7.width, sheet7.height, ts);
check("plain green tile is not restricted", !p7[0].restricted && p7[0].lowAlpha === false && p7[0].veryDark === false);
check("mostly clear prop tile has under 90% alpha and is restricted", p7[2].alphaFraction < 0.9 && p7[2].lowAlpha === true && p7[2].restricted === true);
check("dark outline tile has brightness under 60 and is restricted", p7[3].lum < 60 && p7[3].veryDark === true && p7[3].restricted === true);
check("brown path tile is not restricted", !p7[4].restricted);

/* A green field with a brown diagonal band, built here pixel by pixel. */
function bandPhoto(w, h) {
  return makePhoto(w, h, function (x, yy) {
    var lineX = yy * w / h;
    return Math.abs(x - lineX) < 20 ? BROWN7 : GREEN7;
  });
}
var fieldPhoto = bandPhoto(160, 120);
var roles7 = ["grass-fill", "grass-fill", "grass-fill", "grass-fill", "dirt-fill"];
var idx7 = MapTiles.buildRoleIndex(roles7, makeDetails(roles7));
var bandRes = PhotoMap.generatePhotoMap({
  photo: fieldPhoto,
  profiles: p7,
  tileSize: ts,
  roles: roles7,
  roleIndex: idx7,
  cellsW: 30,
  seed: "1",
  ground: "grass",
  path: "dirt",
  layers: "both",
  blend: "off",
  cleanUp: "light",
  jitter: 20
});
check("160 x 120 band photo at 30 cells wide makes a 30 x 23 map", bandRes.width === 30 && bandRes.height === 23);
var bandW = bandRes.width, bandH = bandRes.height;
var bandCoreOk = true, fieldOk = true, noDarkAnywhere = true, rowsWithPath = 0, fieldVariants = 0;
var bandCoreCount = 0, fieldCount = 0;
for (var by = 0; by < bandH; by++) {
  var rowHasPath = false;
  for (var bx = 0; bx < bandW; bx++) {
    var idxCell = by * bandW + bx;
    var tileCell = bandRes.tiles[idxCell];
    var xc = (bx + 0.5) * 160 / bandW;
    var yc = (by + 0.5) * 120 / bandH;
    var dist = Math.abs(xc - yc * 160 / 120);
    if (tileCell === 3 || p7[tileCell].restricted) {
      // Restricted tiles may only sit near the band edge.
      if (dist > 27) fieldOk = false;
    }
    if (tileCell === 3) noDarkAnywhere = false;
    if (dist < 12) {
      bandCoreCount++;
      if (bandRes.grid[idxCell] !== 1) bandCoreOk = false;
    } else if (dist > 27) {
      fieldCount++;
      if (bandRes.grid[idxCell] !== 0) fieldOk = false;
      if (tileCell !== 0 && tileCell !== 1) fieldOk = false;
      if (tileCell === 1) fieldVariants++;
    }
    if (bandRes.grid[idxCell] === 1) rowHasPath = true;
  }
  if (rowHasPath) rowsWithPath++;
}
check("the diagonal brown band comes out as ground-layer path tiles", bandCoreOk && bandCoreCount > 0);
check("the field stays ground tiles with no dark, prop or path tiles away from the band", fieldOk && fieldCount > 0);
check("the dark outline tile never appears in the band map", noDarkAnywhere);
check("every map row has a path tile, so the band runs through the map", rowsWithPath === bandH);
check("light clean up adds a few ground variants in the flat field", fieldVariants > 0 && fieldVariants < fieldCount / 2);

/* ---- 8. Restricted tiles are allowed only on a strong colour edge. ---- */
var sheet8 = makeTileSheet(ts, [propTile7, GREEN7, BROWN7]);
var p8 = PhotoMap.buildTileProfiles(sheet8.data, sheet8.width, sheet8.height, ts);
var roles8 = ["grass-fill", "grass-fill", "dirt-fill"];
var idx8 = MapTiles.buildRoleIndex(roles8, makeDetails(roles8));
var edgePhoto8 = makePhoto(96, 96, function (x) { return x < 48 ? GREEN7 : BROWN7; });
var edgeRes8 = PhotoMap.generatePhotoMap({
  photo: edgePhoto8,
  profiles: p8,
  tileSize: ts,
  roles: roles8,
  roleIndex: idx8,
  cellsW: 16,
  seed: "1",
  ground: "grass",
  path: "dirt",
  layers: "both",
  blend: "off",
  cleanUp: "off",
  jitter: 0
});
var flatGreenOk = true;
for (var ey = 0; ey < edgeRes8.height; ey++) {
  for (var ex = 0; ex < 7; ex++) {
    if (edgeRes8.tiles[ey * 16 + ex] !== 1) flatGreenOk = false;
  }
}
check("flat green cells reject the lower-index clear prop tile", flatGreenOk);
check("a green cell on the strong colour edge may use the restricted prop tile", edgeRes8.tiles[7] === 0);
check("brown cells still pick the brown path tile", edgeRes8.tiles[8] === 2 && edgeRes8.grid[8] === 1);

/* ---- 9. Clean up swaps a lone stray cell to the majority tile. ---- */
function dotPhoto() {
  return makePhoto(96, 96, function (x, yy) {
    return (x >= 48 && x < 54 && yy >= 48 && yy < 54) ? BROWN7 : GREEN7;
  });
}
function runDot(cleanUp) {
  return PhotoMap.generatePhotoMap({
    photo: dotPhoto(),
    profiles: p7,
    tileSize: ts,
    roles: roles7,
    roleIndex: idx7,
    cellsW: 16,
    seed: "1",
    ground: "grass",
    path: "dirt",
    layers: "both",
    blend: "off",
    cleanUp: cleanUp,
    jitter: 0
  });
}
var dotOff = runDot("off");
var dotLight = runDot("light");
var dotStrong = runDot("strong");
check("Clean up Off keeps the lone brown path dot", dotOff.width === 16 && dotOff.grid[8 * 16 + 8] === 1 && dotOff.tiles[8 * 16 + 8] === 4);
check("Clean up Light swaps the lone dot to the ground tile", dotLight.grid[8 * 16 + 8] === 0 && (dotLight.tiles[8 * 16 + 8] === 0 || dotLight.tiles[8 * 16 + 8] === 1));
check("Clean up Strong swaps the lone dot too", dotStrong.grid[8 * 16 + 8] === 0);
var offVariants = 0, lightVariants = 0;
for (var di = 0; di < dotOff.tiles.length; di++) {
  if (dotOff.tiles[di] === 1) offVariants++;
  if (dotLight.tiles[di] === 1) lightVariants++;
}
check("Clean up Off adds no ground variants", offVariants === 0);
check("Clean up Light adds a few ground variants in flat ground", lightVariants > 0 && lightVariants < dotLight.tiles.length / 2);
var noRestrictedLight = true;
for (var li = 0; li < dotLight.tiles.length; li++) {
  if (p7[dotLight.tiles[li]].restricted) noRestrictedLight = false;
}
check("clean up never keeps a clear or dark restricted tile in the field", noRestrictedLight);

if (fail) {
  console.log(fail + " check(s) failed.");
  process.exit(1);
}
console.log("All " + pass + " photo map checks passed.");
