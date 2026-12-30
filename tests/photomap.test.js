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

/* ---- 10. Noisy green field and brown band: no restricted tile in the field. ---- */
var propFar = function (x, yy) {
  return yy === 0 ? [35, 75, 25, 255] : [0, 0, 0, 0];
};
var sheet10 = makeTileSheet(ts, [GREEN7, GREEN7B, BROWN7, DARKGREEN7, propFar]);
var p10 = PhotoMap.buildTileProfiles(sheet10.data, sheet10.width, sheet10.height, ts);
check("far prop tile and dark tile are restricted in the noisy sheet",
  p10[3].restricted && p10[4].restricted && !p10[0].restricted && !p10[2].restricted);
var roles10 = ["grass-fill", "grass-fill", "dirt-fill", "grass-fill", "grass-fill"];
var idx10 = MapTiles.buildRoleIndex(roles10, makeDetails(roles10));

function noisyBandPhoto(w, h) {
  var st = 2463534242;
  function nextNoise() {
    st = (Math.imul(st, 1664525) + 1013904223) >>> 0;
    return ((st >>> 8) % 51) - 25;
  }
  return makePhoto(w, h, function (x, yy) {
    var lineX = yy * w / h;
    if (Math.abs(x - lineX) < 20) return BROWN7;
    function clampByte(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }
    return [
      clampByte(GREEN7[0] + nextNoise()),
      clampByte(GREEN7[1] + nextNoise()),
      clampByte(GREEN7[2] + nextNoise())
    ];
  });
}
function runNoisyBand(cleanUp) {
  return PhotoMap.generatePhotoMap({
    photo: noisyBandPhoto(160, 120),
    profiles: p10,
    tileSize: ts,
    roles: roles10,
    roleIndex: idx10,
    cellsW: 30,
    seed: "1",
    ground: "grass",
    path: "dirt",
    layers: "both",
    blend: "off",
    cleanUp: cleanUp,
    jitter: 20
  });
}
["light", "strong"].forEach(function (mode) {
  var nRes = runNoisyBand(mode);
  var nW = nRes.width, nH = nRes.height;
  var bandOkN = true, fieldOkN = true, noRestrictedN = true, rowsN = 0, varN = 0;
  var coreN = 0, fieldN = 0;
  for (var ny = 0; ny < nH; ny++) {
    var rowPathN = false;
    for (var nx = 0; nx < nW; nx++) {
      var ni2 = ny * nW + nx;
      var nt2 = nRes.tiles[ni2];
      var nxc = (nx + 0.5) * 160 / nW;
      var nyc = (ny + 0.5) * 120 / nH;
      var nd = Math.abs(nxc - nyc * 160 / 120);
      if (p10[nt2].restricted) noRestrictedN = false;
      if (nd < 12) {
        coreN++;
        if (nRes.grid[ni2] !== 1) bandOkN = false;
      } else if (nd > 27) {
        fieldN++;
        if (nRes.grid[ni2] !== 0) fieldOkN = false;
        if (nt2 !== 0 && nt2 !== 1) fieldOkN = false;
        if (nt2 === 1) varN++;
      }
      if (nRes.grid[ni2] === 1) rowPathN = true;
    }
    if (rowPathN) rowsN++;
  }
  check("noisy band with Clean up " + mode + " keeps the path band intact", bandOkN && coreN > 0 && rowsN === nH);
  check("noisy band with Clean up " + mode + " leaves no dark, clear or restricted tile in the field", fieldOkN && fieldN > 0);
  check("noisy band with Clean up " + mode + " has no restricted tile anywhere", noRestrictedN);
  check("noisy band with Clean up " + mode + " adds ground variants in the field", varN > 0 && varN < fieldN / 2);
});

/* ---- 11. Edge rule: distance over 60, exact side, 3 neighbours share colour. ---- */
var propGreenProp = function (x, yy) {
  return yy === 0 ? [GREEN7[0], GREEN7[1], GREEN7[2], 255] : [0, 0, 0, 0];
};
var sheet11 = makeTileSheet(ts, [propGreenProp, GREEN7, BROWN7]);
var p11 = PhotoMap.buildTileProfiles(sheet11.data, sheet11.width, sheet11.height, ts);
var roles11 = ["grass-edge", "grass-fill", "dirt-fill"];
var idx11 = MapTiles.buildRoleIndex(roles11, makeDetails(roles11, ["right", null, null]));
function runSidePhoto(photo, idxUse, rolesUse, profUse) {
  return PhotoMap.generatePhotoMap({
    photo: photo,
    profiles: profUse,
    tileSize: ts,
    roles: rolesUse,
    roleIndex: idxUse,
    cellsW: 16,
    seed: "1",
    ground: "grass",
    path: "dirt",
    layers: "both",
    blend: "off",
    cleanUp: "off",
    jitter: 0
  });
}
var sidePhotoR = makePhoto(96, 96, function (x) { return x < 48 ? GREEN7 : BROWN7; });
var sideResR = runSidePhoto(sidePhotoR, idx11, roles11, p11);
check("restricted edge tile with side right is allowed on a cell with a strong edge on the right",
  sideResR.tiles[8 * 16 + 7] === 0 && sideResR.grid[8 * 16 + 7] === 0);
var sidePhotoL = makePhoto(96, 96, function (x) { return x < 48 ? BROWN7 : GREEN7; });
var sideResL = runSidePhoto(sidePhotoL, idx11, roles11, p11);
check("same restricted right-edge tile is refused when its only strong edge is on the left",
  sideResL.tiles[8 * 16 + 8] === 1);

var NEARGREEN = [110, 120, 50];
var sheet11b = makeTileSheet(ts, [propGreenProp, GREEN7, NEARGREEN]);
var p11b = PhotoMap.buildTileProfiles(sheet11b.data, sheet11b.width, sheet11b.height, ts);
check("plain near green tile is not restricted", !p11b[2].restricted);
var roles11b = ["grass-fill", "grass-fill", "dirt-fill"];
var idx11b = MapTiles.buildRoleIndex(roles11b, makeDetails(roles11b));
var nearPhoto = makePhoto(96, 96, function (x) { return x < 48 ? GREEN7 : NEARGREEN; });
var nearRes = runSidePhoto(nearPhoto, idx11b, roles11b, p11b);
var noPropNear = true, nearPicked = 0;
for (var qi = 0; qi < nearRes.tiles.length; qi++) {
  if (nearRes.tiles[qi] === 0) noPropNear = false;
  if (nearRes.tiles[qi] === 2) nearPicked++;
}
check("neighbour colours 50 apart do not count as a strong edge, so the prop tile is refused", noPropNear && nearPicked > 0);

var stripesPhoto = makePhoto(96, 96, function (x) {
  var col = Math.floor(x / 6);
  return col % 2 === 0 ? GREEN7 : BROWN7;
});
var stripesRoles = ["grass-fill", "grass-fill", "dirt-fill"];
var stripesIdx = MapTiles.buildRoleIndex(stripesRoles, makeDetails(stripesRoles));
var stripesRes = runSidePhoto(stripesPhoto, stripesIdx, stripesRoles, p11);
var stripeOk = true;
for (var si = 0; si < stripesRes.tiles.length; si++) {
  var scx = si % 16;
  var wantStripe = scx % 2 === 0 ? 1 : 2;
  if (stripesRes.tiles[si] !== wantStripe) stripeOk = false;
}
check("a 1-cell colour stripe has under 3 same-colour neighbours, so the restricted prop tile is refused", stripeOk);

/* ---- 12. Denoise: Light and Strong take the median, Off keeps the raw cell. ---- */
var LIGHTGREEN = [130, 190, 110];
var sheet12 = makeTileSheet(ts, [GREEN7, LIGHTGREEN, BROWN7]);
var p12 = PhotoMap.buildTileProfiles(sheet12.data, sheet12.width, sheet12.height, ts);
var roles12 = ["grass-fill", "dirt-fill", "dirt-fill"];
var idx12 = MapTiles.buildRoleIndex(roles12, makeDetails(roles12));
var dotPhoto12 = makePhoto(96, 96, function (x, yy) {
  return (x >= 48 && x < 54 && yy >= 48 && yy < 54) ? LIGHTGREEN : GREEN7;
});
function runDenoise(cleanUp) {
  return PhotoMap.generatePhotoMap({
    photo: dotPhoto12,
    profiles: p12,
    tileSize: ts,
    roles: roles12,
    roleIndex: idx12,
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
var denOff = runDenoise("off");
var denLight = runDenoise("light");
var denStrong = runDenoise("strong");
check("Clean up Off keeps the one-cell light green cell from the raw photo",
  denOff.tiles[8 * 16 + 8] === 1 && denOff.grid[8 * 16 + 8] === 1);
check("Clean up Light takes the 3 x 3 median and removes the one-cell colour",
  denLight.tiles[8 * 16 + 8] === 0 && denLight.grid[8 * 16 + 8] === 0);
check("Clean up Strong takes the 3 x 3 median too",
  denStrong.tiles[8 * 16 + 8] === 0 && denStrong.grid[8 * 16 + 8] === 0);

/* ---- 13. Path stays thin and unbroken, restricted path tiles go to plain path. ---- */
var propBrown = function (x, yy) {
  return yy === 0 ? [BROWN7[0], BROWN7[1], BROWN7[2], 255] : [0, 0, 0, 0];
};
var sheet13 = makeTileSheet(ts, [propBrown, BROWN7, GREEN7]);
var p13 = PhotoMap.buildTileProfiles(sheet13.data, sheet13.width, sheet13.height, ts);
check("brown clear prop is restricted and plain brown path is not", p13[0].restricted && !p13[1].restricted);
var roles13 = ["dirt-fill", "dirt-fill", "grass-fill"];
var idx13 = MapTiles.buildRoleIndex(roles13, makeDetails(roles13));
function thickPathPhoto() {
  return makePhoto(96, 96, function (x, yy) { return (yy >= 48 && yy < 60) ? BROWN7 : GREEN7; });
}
function thinPathPhoto() {
  return makePhoto(96, 96, function (x, yy) { return (yy >= 48 && yy < 54) ? BROWN7 : GREEN7; });
}
function runPath(photo, cleanUp) {
  return PhotoMap.generatePhotoMap({
    photo: photo,
    profiles: p13,
    tileSize: ts,
    roles: roles13,
    roleIndex: idx13,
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
["light", "strong"].forEach(function (mode) {
  var thick = runPath(thickPathPhoto(), mode);
  var thickOk = true, pathCells = 0, plainBrown = 0;
  for (var ty = 0; ty < 16; ty++) {
    for (var tx = 0; tx < 16; tx++) {
      var tii = ty * 16 + tx;
      if (thick.tiles[tii] === 0) thickOk = false;
      var wantPath = ty === 8 || ty === 9;
      if (thick.grid[tii] === 1) pathCells++;
      if (wantPath) {
        if (thick.grid[tii] !== 1 || thick.tiles[tii] !== 1) thickOk = false;
        else plainBrown++;
      } else if (thick.grid[tii] !== 0) thickOk = false;
    }
  }
  check("2-cell path with Clean up " + mode + " swaps restricted path tiles to plain path tiles and keeps the path",
    thickOk && pathCells === 32 && plainBrown === 32);
  var thin = runPath(thinPathPhoto(), mode);
  var thinOk = true, thinPathCells = 0;
  for (var vy2 = 0; vy2 < 16; vy2++) {
    for (var vx2 = 0; vx2 < 16; vx2++) {
      var vii = vy2 * 16 + vx2;
      if (thin.grid[vii] === 1) thinPathCells++;
      if ((vy2 === 8) !== (thin.grid[vii] === 1)) thinOk = false;
      if (vy2 === 8 && thin.tiles[vii] !== 1) thinOk = false;
    }
  }
  check("1-cell path stays thin and unbroken with Clean up " + mode, thinOk && thinPathCells === 16);
});

/* ---- 14. Plain-ground check: grass tiles with dark strands are not plain. ---- */
var strandTile14 = function (x, yy) {
  return ((Math.floor(x / 2) + Math.floor(yy / 2)) % 2 === 0) ? GREEN7 : DARKGREEN7;
};
var sheet14 = makeTileSheet(ts, [GREEN7, GREEN7B, strandTile14, BROWN7]);
var p14 = PhotoMap.buildTileProfiles(sheet14.data, sheet14.width, sheet14.height, ts);
check("flat green tile is plain ground with plainShare 1",
  p14[0].plainGround === true && Math.abs(p14[0].plainShare - 1) < 1e-9);
check("grass tile with dark strands is not plain ground but is not restricted either",
  p14[2].plainGround === false && p14[2].restricted === false && p14[2].plainShare < 0.55);
check("brown path tile is plain ground", p14[3].plainGround === true);
var roles14 = ["grass-fill", "grass-fill", "grass-fill", "dirt-fill"];
var idx14 = MapTiles.buildRoleIndex(roles14, makeDetails(roles14));
var flatField14 = makePhoto(96, 96, function () { return GREEN7; });
function runField14(cleanUp) {
  return PhotoMap.generatePhotoMap({
    photo: flatField14,
    profiles: p14,
    tileSize: ts,
    roles: roles14,
    roleIndex: idx14,
    cellsW: 16,
    seed: "1",
    ground: "grass",
    path: "dirt",
    layers: "both",
    blend: "off",
    cleanUp: cleanUp,
    jitter: 20
  });
}
["off", "light", "strong"].forEach(function (mode) {
  var f14 = runField14(mode);
  var flatOnly = true, plainCount = 0;
  for (var fi = 0; fi < f14.tiles.length; fi++) {
    var ft = f14.tiles[fi];
    if (ft === 2) flatOnly = false;
    if (p14[ft].plainGround) plainCount++;
  }
  check("flat field with Clean up " + mode + " picks only plain ground tiles, never the dark-strand tile",
    flatOnly && plainCount === f14.tiles.length);
});

/* ---- 15. See-through shadow / overlay pixels keep a tile off plain ground. ---- */
var GREEN15 = [74, 192, 53];
var DARKBLUE15 = [36, 51, 76];
// 4 of 64 pixels are dark blue at alpha 50 beside solid green: average alpha stays over 90%.
var shadowPatchTile = function (x, yy) {
  if (yy === 0 && x < 4) return [DARKBLUE15[0], DARKBLUE15[1], DARKBLUE15[2], 50];
  return [GREEN15[0], GREEN15[1], GREEN15[2], 255];
};
var plainGreen15 = [GREEN15[0], GREEN15[1], GREEN15[2]];
var sheet15 = makeTileSheet(ts, [shadowPatchTile, plainGreen15, BROWN7]);
var p15 = PhotoMap.buildTileProfiles(sheet15.data, sheet15.width, sheet15.height, ts);
check("shadow patch tile keeps average alpha over 90% and stays non-restricted",
  p15[0].alphaFraction > 0.9 && p15[0].lowAlpha === false && p15[0].veryDark === false && p15[0].restricted === false);
check("shadow patch tile has over 2% of pixels under alpha 200 and a see-through pixel next to a solid one",
  p15[0].under200Share > 0.02 && p15[0].semiNextSolid === true && p15[0].semiSeeThrough === true);
check("shadow patch tile is not plain ground even though plainShare is high",
  p15[0].plainGround === false && p15[0].plainShare > 0.9);
check("fully solid green tile is plain ground with no see-through pixels",
  p15[1].plainGround === true && p15[1].under200Share === 0 && p15[1].semiSeeThrough === false);
var roles15 = ["grass-fill", "grass-fill", "dirt-fill"];
var idx15 = MapTiles.buildRoleIndex(roles15, makeDetails(roles15));
var flatGreen15 = makePhoto(96, 96, function () { return GREEN15; });
function runShadowField(cleanUp) {
  return PhotoMap.generatePhotoMap({
    photo: flatGreen15,
    profiles: p15,
    tileSize: ts,
    roles: roles15,
    roleIndex: idx15,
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
["off", "light", "strong"].forEach(function (mode) {
  var s15 = runShadowField(mode);
  var noShadow = true;
  for (var s15i = 0; s15i < s15.tiles.length; s15i++) {
    if (s15.tiles[s15i] === 0) noShadow = false;
  }
  check("flat field with Clean up " + mode + " never picks the see-through shadow tile, it picks the plain green tile",
    noShadow && s15.tiles[0] === 1);
});


/* ---- 16. Edge cross from a dirt ring around a grass patch (step 33). ---- */
(function () {
  var cts = 8;
  var CGRASS = [90, 180, 70];
  var CDIRT = [150, 105, 60];
  function ringGround(r, c) {
    if (r < 0 || r > 4 || c < 0 || c > 4) return 0; // outside ring = dirt
    return (r >= 1 && r <= 3 && c >= 1 && c <= 3) ? 1 : 0; // 1 grass, 0 dirt
  }
  function ringPixel(r, c) {
    var centreG = ringGround(r, c) === 1;
    var topG = ringGround(r - 1, c) === 1;
    var botG = ringGround(r + 1, c) === 1;
    var leftG = ringGround(r, c - 1) === 1;
    var rightG = ringGround(r, c + 1) === 1;
    var B = function (g) { return g ? CGRASS : CDIRT; };
    return function (x, y) {
      if (y === 0) return B(topG);
      if (y === cts - 1) return B(botG);
      if (x === 0) return B(leftG);
      if (x === cts - 1) return B(rightG);
      return B(centreG);
    };
  }
  var rw = 5 * cts, rh = 5 * cts;
  var rdata = new Uint8ClampedArray(rw * rh * 4);
  var ringRoles = [];
  for (var rr = 0; rr < 5; rr++) {
    for (var rc = 0; rc < 5; rc++) {
      var fn = ringPixel(rr, rc);
      for (var py = 0; py < cts; py++) {
        for (var px = 0; px < cts; px++) {
          var col = fn(px, py);
          var idx = ((rr * cts + py) * rw + rc * cts + px) * 4;
          rdata[idx] = col[0]; rdata[idx + 1] = col[1]; rdata[idx + 2] = col[2]; rdata[idx + 3] = 255;
        }
      }
      ringRoles.push(ringGround(rr, rc) === 1 ? "grass-fill" : "dirt-fill");
    }
  }
  var cross = PhotoMap.readEdgeCross(rdata, rw, rh, cts, { x: 0, y: 0, w: rw, h: rh });
  check("edge cross box reads clean tiles from the dirt ring", cross.ok === true && cross.read === 14);
  check("edge cross result line counts fill, edges, corners, inner and plain dirt",
    cross.text === "Edge cross: 14 tiles read (1 fill, 4 edges, 4 corners, 4 inner, 1 plain dirt)");
  var wantMasks = [0, 1, 2, 3, 4, 6, 7, 8, 9, 11, 12, 13, 14, 15];
  var maskOk = true;
  wantMasks.forEach(function (m) { if (cross.patterns[m] === undefined) maskOk = false; });
  check("edge cross stores the 14 side patterns from the ring, without the two strip patterns", maskOk && cross.patterns[5] === undefined && cross.patterns[10] === undefined);
  check("fill pattern is a grass-centre tile, plain dirt is a dirt-centre tile",
    cross.tiles[15].index === 12 && cross.kinds[15] === "fill" &&
    cross.kinds[0] === "plain" && cross.tiles[0].index === 0);
  check("one tile per kind: 4 edges, 4 corners, 4 inner",
    cross.kinds[14] === "edge" && cross.kinds[11] === "edge" && cross.kinds[7] === "edge" && cross.kinds[13] === "edge" &&
    cross.kinds[6] === "corner" && cross.kinds[12] === "corner" && cross.kinds[3] === "corner" && cross.kinds[9] === "corner" &&
    cross.kinds[4] === "inner" && cross.kinds[2] === "inner" && cross.kinds[1] === "inner" && cross.kinds[8] === "inner");

  var rProfiles = PhotoMap.buildTileProfiles(rdata, rw, rh, cts);
  var rDetails = ringRoles.map(function (g, i) { return { index: i, edgeSide: null, corner: null, group: g }; });
  var rIndex = MapTiles.buildRoleIndex(ringRoles, rDetails);

  /* 7 x 7 picture: grass field with a 3 x 3 dirt patch in the middle. */
  var field = makePhoto(7, 7, function (x, y) {
    return (x >= 2 && x <= 4 && y >= 2 && y <= 4) ? CDIRT : CGRASS;
  });
  function runCross(photoPic, extra) {
    var opts = {
      photo: photoPic,
      profiles: rProfiles,
      tileSize: cts,
      roles: ringRoles,
      roleIndex: rIndex,
      cellsW: 7,
      minSide: 7,
      seed: "1",
      ground: "grass",
      path: "dirt",
      layers: "both",
      blend: "off",
      cleanUp: "off",
      jitter: 0,
      cross: cross
    };
    if (extra) Object.keys(extra).forEach(function (k) { opts[k] = extra[k]; });
    return PhotoMap.generatePhotoMap(opts);
  }
  var cres = runCross(field);
  check("edge cross map is 7 x 7 and has no fallback notes", cres.width === 7 && cres.height === 7 && !cres.notes.some(function (n) { return /fallback/.test(n); }));
  var ct = cres.tiles;
  var at = function (x, y) { return ct[y * 7 + x]; };
  check("dirt patch centre gets the plain dirt fill tile (fill inside)", at(3, 3) === cross.patterns[0]);
  check("dirt patch corners get corner pattern tiles in all four corners",
    at(2, 2) === cross.patterns[9] && at(4, 2) === cross.patterns[3] &&
    at(2, 4) === cross.patterns[12] && at(4, 4) === cross.patterns[6] &&
    cross.kinds[9] === "corner" && cross.kinds[3] === "corner" && cross.kinds[12] === "corner" && cross.kinds[6] === "corner");
  check("dirt patch sides get the one-grass-side tiles for each side",
    at(3, 2) === cross.patterns[1] && at(2, 3) === cross.patterns[8] &&
    at(4, 3) === cross.patterns[2] && at(3, 4) === cross.patterns[4]);
  check("grass beside the patch gets edge tiles facing the dirt",
    at(3, 1) === cross.patterns[11] && at(3, 5) === cross.patterns[14] &&
    at(1, 3) === cross.patterns[13] && at(5, 3) === cross.patterns[7] &&
    cross.kinds[11] === "edge" && cross.kinds[14] === "edge" && cross.kinds[13] === "edge" && cross.kinds[7] === "edge");
  check("grass away from the patch stays Fill", at(0, 0) === cross.patterns[15] && at(6, 6) === cross.patterns[15] && at(1, 1) === cross.patterns[15]);

  /* A 1-tile-wide grass strip has no cross tile: nearest pattern fallback is counted. */
  var stripPhoto = makePhoto(7, 7, function (x) { return x === 3 ? CGRASS : CDIRT; });
  var sres = runCross(stripPhoto);
  check("a 1-tile-wide grass strip uses a counted fallback",
    sres.tiles.length === 49 && sres.notes.some(function (n) { return /7 cells used a fallback/.test(n); }));

  /* Old behaviour with no cross box: same picture gives the plain colour picks. */
  var noCrossNote = runCross(field, { cross: null });
  check("no cross box keeps the old photo map behaviour without cross notes",
    noCrossNote.tiles.length === 49 && !noCrossNote.notes.some(function (n) { return /fallback|Edge cross/.test(n); }) &&
    noCrossNote.tiles[3 * 7 + 3] === cross.patterns[0] && noCrossNote.tiles[1 * 7 + 3] !== cross.patterns[11]);
  check("no cross box: plain ground boxes only still build the map", noCrossNote.width === 7 && noCrossNote.height === 7 && noCrossNote.grid[0] === 0 && noCrossNote.grid[3 * 7 + 3] === 1);
  check("no cross box: grass cells pick grass tiles and dirt cells pick dirt tiles",
    ringRoles[noCrossNote.tiles[0]].indexOf("grass-") === 0 && ringRoles[noCrossNote.tiles[3 * 7 + 3]].indexOf("dirt-") === 0);
})();

if (fail) {
  console.log(fail + " check(s) failed.");
  process.exit(1);
}
console.log("All " + pass + " photo map checks passed.");
