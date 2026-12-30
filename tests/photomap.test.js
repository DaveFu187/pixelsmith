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


/* ---- 16. Edge cross compass labels and photo map placement (step 35). ---- */
(function () {
  var cts = 8;
  var CGRASS = [90, 180, 70];
  var CDIRT = [150, 105, 60];
  var SHEET_COLS = 6, SHEET_ROWS = 5;
  var SHEET_TILES = SHEET_COLS * SHEET_ROWS;
  var rw = SHEET_COLS * cts, rh = SHEET_ROWS * cts;
  var rdata = new Uint8ClampedArray(rw * rh * 4);
  var cellLabel = [];
  var cellColour = [];
  var labelCell = {};
  function putTile(r, c, label) {
    var idx = r * SHEET_COLS + c;
    cellLabel[idx] = label;
    if (labelCell[label] === undefined) labelCell[label] = idx;
    /* One distinct centre colour per sheet cell, so every placed tile can be traced back. */
    var idCol = [20 + ((idx * 37 + 11) % 200), 25 + ((idx * 53 + 7) % 50), 205 - ((idx * 29) % 150)];
    cellColour[idx] = idCol.join(",");
    var gSides = { N: false, E: false, S: false, W: false };
    var notch = null;
    if (label === "Ground") { gSides.N = gSides.E = gSides.S = gSides.W = true; }
    else if (label === "Fill") { /* plain patch, no edge */ }
    else if (label.indexOf("IN_") === 0) notch = label.slice(3);
    else for (var ch = 0; ch < label.length; ch++) gSides[label.charAt(ch)] = true;
    for (var y = 0; y < cts; y++) {
      for (var x = 0; x < cts; x++) {
        var ground = false;
        if (gSides.N && y < 2) ground = true;
        if (gSides.S && y >= cts - 2) ground = true;
        if (gSides.W && x < 2) ground = true;
        if (gSides.E && x >= cts - 2) ground = true;
        if (notch) {
          var nx = notch === "NW" || notch === "SW" ? x < 3 : x >= cts - 3;
          var ny = notch === "NW" || notch === "NE" ? y < 3 : y >= cts - 3;
          if (nx && ny) ground = true;
        }
        var col = (x >= 3 && x < 5 && y >= 3 && y < 5) ? idCol : (ground ? CDIRT : CGRASS);
        var i = ((r * cts + y) * rw + c * cts + x) * 4;
        rdata[i] = col[0]; rdata[i + 1] = col[1]; rdata[i + 2] = col[2]; rdata[i + 3] = 255;
      }
    }
  }
  /* 5 x 5 dirt ring around a 3 x 3 grass patch. Labels name the side that faces the dirt. */
  var ring = [
    ["Ground", "Ground", "Ground", "Ground", "Ground"],
    ["Ground", "NW", "N", "NE", "Ground"],
    ["Ground", "W", "Fill", "E", "Ground"],
    ["Ground", "SW", "S", "SE", "Ground"],
    ["Ground", "Ground", "Ground", "Ground", "Ground"]
  ];
  for (var rr = 0; rr < 5; rr++) for (var rc = 0; rc < 5; rc++) putTile(rr, rc, ring[rr][rc]);
  /* Inside the same box, the four inner corners (notches) and one more plain ground tile. */
  putTile(0, 5, "IN_NW"); putTile(1, 5, "IN_NE"); putTile(2, 5, "IN_SE"); putTile(3, 5, "IN_SW"); putTile(4, 5, "Ground");

  check("test sheet has one distinct centre colour per tile position",
    cellColour.length === SHEET_TILES && cellColour.every(function (v, i) { return cellColour.indexOf(v) === i; }));

  var cross = PhotoMap.readEdgeCross(rdata, rw, rh, cts, { x: 0, y: 0, w: rw, h: rh });
  check("edge cross box reads all 14 compass labels", cross.ok === true && cross.read === 14);
  check("edge cross result line uses the compass label words",
    cross.text === "Edge cross: 14 tiles read (2 Fill, N, NE, E, SE, S, SW, W, NW, IN_NW, IN_NE, IN_SE, IN_SW)");
  check("edge cross lists no missing labels and keeps the sheet grid",
    cross.missing.length === 0 && cross.cols === SHEET_COLS && cross.rows === SHEET_ROWS);
  var labelOk = true, validIdx = true;
  Object.keys(cross.byLabel).forEach(function (k) {
    var cell = cross.byLabel[k];
    if (cell < 0 || cell >= SHEET_TILES || cell !== Math.floor(cell)) validIdx = false;
    else if (cellLabel[cell] !== k) labelOk = false;
  });
  check("every label stores a valid absolute sheet cell with the same label", labelOk && validIdx && Object.keys(cross.byLabel).length === 14);
  check("compass labels point at the expected ring cells",
    cross.byLabel.N === 1 * SHEET_COLS + 2 && cross.byLabel.NE === 1 * SHEET_COLS + 3 &&
    cross.byLabel.E === 2 * SHEET_COLS + 3 && cross.byLabel.SE === 3 * SHEET_COLS + 3 &&
    cross.byLabel.S === 3 * SHEET_COLS + 2 && cross.byLabel.SW === 3 * SHEET_COLS + 1 &&
    cross.byLabel.W === 2 * SHEET_COLS + 1 && cross.byLabel.NW === 1 * SHEET_COLS + 1 &&
    cross.byLabel.Fill === 2 * SHEET_COLS + 2 &&
    cross.byLabel.IN_NW === 0 * SHEET_COLS + 5 && cross.byLabel.IN_NE === 1 * SHEET_COLS + 5 &&
    cross.byLabel.IN_SE === 2 * SHEET_COLS + 5 && cross.byLabel.IN_SW === 3 * SHEET_COLS + 5);
  check("tooltip words list the same labels",
    /Fill/.test(PhotoMap.CROSS_TIP) && /IN_NW, IN_NE, IN_SE, IN_SW/.test(PhotoMap.CROSS_TIP) && /ground on that side or corner/.test(PhotoMap.CROSS_TIP));

  var rRoles = cellLabel.map(function (lb) { return lb === "Fill" ? "grass-fill" : "dirt-fill"; });
  var rProfiles = PhotoMap.buildTileProfiles(rdata, rw, rh, cts);
  var rDetails = rRoles.map(function (g, i) { return { index: i, edgeSide: null, corner: null, group: g }; });
  var rIndex = MapTiles.buildRoleIndex(rRoles, rDetails);

  /* 7 x 7 picture: grass field with a 3 x 3 dirt patch in the middle. */
  function isDirt(x, y) { return x >= 2 && x <= 4 && y >= 2 && y <= 4; }
  var field = makePhoto(7, 7, function (x, y) { return isDirt(x, y) ? CDIRT : CGRASS; });
  function runCross(photoPic, extra) {
    var opts = {
      photo: photoPic,
      profiles: rProfiles,
      tileSize: cts,
      roles: rRoles,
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
  function expectedLabel(x, y) {
    function dg(ax, ay) { return ax >= 0 && ax < 7 && ay >= 0 && ay < 7 && isDirt(ax, ay); }
    if (dg(x, y)) return "Ground";
    var m = (dg(x, y - 1) ? 1 : 0) | (dg(x + 1, y) ? 2 : 0) | (dg(x, y + 1) ? 4 : 0) | (dg(x - 1, y) ? 8 : 0);
    var names = { 1: "N", 2: "E", 4: "S", 8: "W", 3: "NE", 6: "SE", 12: "SW", 9: "NW" };
    if (m) return names[m];
    var hits = [];
    if (dg(x - 1, y - 1)) hits.push("NW");
    if (dg(x + 1, y - 1)) hits.push("NE");
    if (dg(x + 1, y + 1)) hits.push("SE");
    if (dg(x - 1, y + 1)) hits.push("SW");
    return hits.length === 1 ? "IN_" + hits[0] : "Fill";
  }
  var cres = runCross(field);
  check("edge cross map is 7 x 7 and has no fallback notes", cres.width === 7 && cres.height === 7 && !cres.notes.some(function (n) { return /fallback/.test(n); }));
  var allMatch = true, traceOk = true, firstBad = "";
  for (var my = 0; my < 7; my++) {
    for (var mx = 0; mx < 7; mx++) {
      var t = cres.tiles[my * 7 + mx];
      var want = expectedLabel(mx, my);
      if (!(t >= 0 && t < SHEET_TILES) || cellLabel[t] !== want) {
        allMatch = false;
        if (!firstBad) firstBad = "at " + mx + "," + my + " want " + want + " got " + (t + ":" + cellLabel[t]);
      }
      if (t >= 0 && t < SHEET_TILES) {
        /* Read the centre pixel of the placed tile from the sheet and check its unique colour. */
        var scx = t % SHEET_COLS, scy = Math.floor(t / SHEET_COLS);
        var pi = ((scy * cts + 4) * rw + scx * cts + 4) * 4;
        if ([rdata[pi], rdata[pi + 1], rdata[pi + 2]].join(",") !== cellColour[t]) traceOk = false;
      } else traceOk = false;
    }
  }
  check("every map cell matches the expected compass label" + (firstBad ? " (" + firstBad + ")" : ""), allMatch);
  check("every placed tile traces back by its unique colour to that sheet cell", traceOk);
  check("dirt patch is all plain ground tiles",
    cres.tiles[2 * 7 + 2] === cross.byLabel.Ground && cres.tiles[3 * 7 + 3] === cross.byLabel.Ground && cres.tiles[4 * 7 + 4] === cross.byLabel.Ground);
  check("grass beside the patch uses N, E, S and W edge tiles",
    cres.tiles[1 * 7 + 2] === cross.byLabel.S && cres.tiles[5 * 7 + 2] === cross.byLabel.N &&
    cres.tiles[2 * 7 + 1] === cross.byLabel.E && cres.tiles[2 * 7 + 5] === cross.byLabel.W);
  check("grass corners use the four IN notch tiles",
    cres.tiles[1 * 7 + 1] === cross.byLabel.IN_SE && cres.tiles[1 * 7 + 5] === cross.byLabel.IN_SW &&
    cres.tiles[5 * 7 + 1] === cross.byLabel.IN_NE && cres.tiles[5 * 7 + 5] === cross.byLabel.IN_NW);
  check("grass away from the patch stays Fill", cres.tiles[0] === cross.byLabel.Fill && cres.tiles[6 * 7 + 6] === cross.byLabel.Fill);

  /* Ring only (no IN tiles in the box): the result line names every missing label. */
  var crossRing = PhotoMap.readEdgeCross(rdata, rw, rh, cts, { x: 0, y: 0, w: 5 * cts, h: 5 * cts });
  check("a ring without inner corner tiles reads 10 labels", crossRing.ok === true && crossRing.read === 10);
  check("the result line names the missing inner corner labels",
    crossRing.text === "Edge cross: 10 tiles read (2 Fill, N, NE, E, SE, S, SW, W, NW). Missing: IN_NW, IN_NE, IN_SE, IN_SW.");
  var rFallback = runCross(field, { cross: crossRing });
  var fbOk = rFallback.tiles.length === 49, fbInRange = true;
  for (var fi = 0; fi < rFallback.tiles.length; fi++) {
    if (!(rFallback.tiles[fi] >= 0 && rFallback.tiles[fi] < SHEET_TILES)) fbInRange = false;
  }
  check("missing IN labels fall back and the note names them",
    fbOk && fbInRange && rFallback.notes.some(function (n) { return /4 cells used a fallback/.test(n) && /missing IN_SE/.test(n) && /used Fill/.test(n); }));
  check("fallback still keeps the wanted label for cells that have tiles",
    cellLabel[rFallback.tiles[3 * 7 + 3]] === "Ground" && cellLabel[rFallback.tiles[1 * 7 + 2]] === "S");

  /* Box off the top left corner: indices must be absolute sheet cells, not box cells. */
  var crossOff = PhotoMap.readEdgeCross(rdata, rw, rh, cts, { x: 3 * cts, y: 1 * cts, w: 3 * cts, h: 3 * cts });
  check("box off the origin reads its labels", crossOff.ok === true && crossOff.read === 7);
  check("box off the origin stores absolute sheet indices, not box-relative ones",
    crossOff.byLabel.E === 2 * SHEET_COLS + 3 && crossOff.byLabel.SE === 3 * SHEET_COLS + 3 &&
    crossOff.byLabel.Ground === 1 * SHEET_COLS + 4 && crossOff.byLabel.IN_SE === 2 * SHEET_COLS + 5 &&
    crossOff.byLabel.IN_SW === 3 * SHEET_COLS + 5 && crossOff.byLabel.NE === 1 * SHEET_COLS + 3);
  check("box off the origin result line names its missing labels",
    crossOff.text === "Edge cross: 7 tiles read (Fill, NE, E, SE, IN_NE, IN_SE, IN_SW). Missing: N, S, SW, W, NW, IN_NW.");

  /* A cross read from a different grid must not be used on this sheet. */
  var stale = { ok: true, cols: 99, rows: 99, ground: cross.ground, patch: cross.patch, byLabel: cross.byLabel };
  var staleRes = runCross(field, { cross: stale });
  check("a cross from a different sheet grid is not used, with a clear note",
    staleRes.tiles.length === 49 && staleRes.notes.some(function (n) { return /does not match the loaded sheet grid/.test(n); }));

  /* A label index that is not on the loaded sheet falls back to a real tile. */
  var badLabels = {};
  Object.keys(cross.byLabel).forEach(function (k) { badLabels[k] = cross.byLabel[k]; });
  badLabels.IN_SE = 99999;
  var badCross = { ok: true, cols: cross.cols, rows: cross.rows, ground: cross.ground, patch: cross.patch, byLabel: badLabels };
  var badRes = runCross(field, { cross: badCross });
  var badInRange = true;
  for (var bi2 = 0; bi2 < badRes.tiles.length; bi2++) {
    if (!(badRes.tiles[bi2] >= 0 && badRes.tiles[bi2] < SHEET_TILES)) badInRange = false;
  }
  check("an out-of-sheet tile index falls back to a real sheet tile and names the label",
    badInRange && cellLabel[badRes.tiles[1 * 7 + 1]] === "Fill" &&
    badRes.notes.some(function (n) { return /missing IN_SE/.test(n) && /used Fill/.test(n); }));

  /* A 1-tile-wide grass strip has opposite ground sides: counted fallback with its name. */
  var stripPhoto = makePhoto(7, 7, function (x) { return x === 3 ? CGRASS : CDIRT; });
  var sres = runCross(stripPhoto);
  check("a 1-tile-wide grass strip uses a counted fallback naming the missing label",
    sres.tiles.length === 49 && sres.notes.some(function (n) { return /7 cells used a fallback/.test(n) && /missing E\+W/.test(n); }));

  /* Old behaviour with no cross box: same picture gives the plain colour picks. */
  var noCrossNote = runCross(field, { cross: null });
  check("no cross box keeps the old photo map behaviour without cross notes",
    noCrossNote.tiles.length === 49 && !noCrossNote.notes.some(function (n) { return /fallback|Edge cross/.test(n); }) &&
    cellLabel[noCrossNote.tiles[3 * 7 + 3]] === "Ground" && cellLabel[noCrossNote.tiles[1 * 7 + 2]] !== "S");
  check("no cross box: plain ground boxes only still build the map", noCrossNote.width === 7 && noCrossNote.height === 7 && noCrossNote.grid[0] === 0 && noCrossNote.grid[3 * 7 + 3] === 1);
  check("no cross box: grass cells pick grass tiles and dirt cells pick dirt tiles",
    rRoles[noCrossNote.tiles[0]].indexOf("grass-") === 0 && rRoles[noCrossNote.tiles[3 * 7 + 3]].indexOf("dirt-") === 0);
})();


/* ---- 17. Guide based edge cross and hand-set labels (step 36). ---- */
(function () {
  var ts = 16;
  var NAVY = [28, 42, 74], BEIGE = [232, 226, 214], WHITE = [250, 250, 250], INK = [16, 16, 16];
  var GRASS = [92, 182, 72], DIRT = [152, 106, 62], FLOWER = [242, 222, 84], PEBBLE = [118, 84, 46], SHADE = [64, 132, 56];
  var COLS = 14, ROWS = 13, GX = 8, GY = 7;
  var w = COLS * ts, h = ROWS * ts;
  var data = new Uint8ClampedArray(w * h * 4);
  var cellLabel = [];
  function setPx(x, y, c, a) {
    var i = (y * w + x) * 4;
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = a === undefined ? 255 : a;
  }
  function shapeGround(label, x, y) {
    var thick = 4, notch = 6;
    if (label === "Ground") return true;
    if (label === "Fill") return false;
    if (label.indexOf("extra") === 0) {
      if (label === "extra0") return x + y < 13;
      if (label === "extra1") return (ts - 1 - x) + y < 13;
      if (label === "extra2") return x + (ts - 1 - y) < 13;
      return (ts - 1 - x) + (ts - 1 - y) < 13;
    }
    if (label.indexOf("IN_") === 0) {
      var nm = label.slice(3);
      var nx = nm === "NW" || nm === "SW" ? x < notch : x >= ts - notch;
      var ny = nm === "NW" || nm === "NE" ? y < notch : y >= ts - notch;
      return nx && ny;
    }
    if (label.indexOf("N") >= 0 && y < thick) return true;
    if (label.indexOf("S") >= 0 && y >= ts - thick) return true;
    if (label.indexOf("W") >= 0 && x < thick) return true;
    if (label.indexOf("E") >= 0 && x >= ts - thick) return true;
    return false;
  }
  /* Guide block: dark blue ground, light patch, white tile gaps and black digit marks. */
  function drawGuideTile(tx, ty, name) {
    for (var y = 0; y < ts; y++) {
      for (var x = 0; x < ts; x++) {
        var px = tx * ts + x, py = ty * ts + y;
        if (!name) { setPx(px, py, WHITE); continue; }
        if (x === 0 || y === 0 || x === ts - 1 || y === ts - 1) { setPx(px, py, WHITE); continue; }
        var ground = shapeGround(name, x, y);
        var col = ground ? NAVY : BEIGE;
        if (x >= 5 && x <= 10 && y >= 6 && y <= 9 && ((x + y) % 2 === 0 || (y === 6 && x >= 6) || x === 8)) col = INK;
        setPx(px, py, col);
      }
    }
  }
  /* Terrain tiles: grass patch, dirt ground; clean tiles match the guide shapes, noisy tile does not. */
  function drawTerrainTile(tx, ty, label, noisy) {
    var seed = tx * 7 + ty * 13;
    for (var y = 0; y < ts; y++) {
      for (var x = 0; x < ts; x++) {
        var ground, col;
        if (noisy) {
          var wave = Math.round(1.4 * Math.sin(x * 1.1 + seed) + 0.9 * Math.cos(y * 1.3 + seed));
          ground = false;
          if (label === "Ground") ground = true;
          else if (label === "Fill") ground = false;
          else if (label.indexOf("N") >= 0 && y < 4 + wave) ground = true;
          else if (label.indexOf("S") >= 0 && y >= ts - 4 + wave) ground = true;
          else if (label.indexOf("W") >= 0 && x < 4 + wave) ground = true;
          else if (label.indexOf("E") >= 0 && x >= ts - 4 + wave) ground = true;
          col = ground ? DIRT : GRASS;
          if ((x * 5 + y * 7 + seed) % 9 === 0) col = FLOWER;
          else if ((x * 3 + y * 11 + seed) % 13 === 0) col = PEBBLE;
        } else {
          ground = shapeGround(label, x, y);
          col = ground ? DIRT : GRASS;
          if (!ground && (x * 3 + y * 5 + seed) % 23 === 0) col = SHADE;
          else if (ground && (x * 7 + y * 3 + seed) % 19 === 0) col = PEBBLE;
        }
        setPx(tx * ts + x, ty * ts + y, col);
      }
    }
  }
  var boxLayout = [
    ["Ground", "Ground", "Ground", "Ground", "Ground", "Ground", "Ground"],
    ["Ground", "NW", "N", "N_noisy", "NE", "IN_NW", "Ground"],
    ["Ground", "W", "Fill", "Fill", "E", "IN_NE", "Ground"],
    ["Ground", "IN_SW", "Fill", "Fill", "SE", "extra0", "Ground"],
    ["Ground", "SW", "Fill", "Fill", "S", "IN_SE", "Ground"],
    ["Ground", "Fill", "Fill", "Fill", "Fill", "Fill", "Ground"],
    ["Ground", "Ground", "Ground", "Ground", "Ground", "Ground", "Ground"]
  ];
  var at = {};
  for (var by = 0; by < 7; by++) {
    for (var bx = 0; bx < 7; bx++) {
      var name = boxLayout[by][bx];
      var pure = name === "N_noisy" ? "N" : name;
      cellLabel[by * COLS + bx] = pure;
      if (at[name === "N_noisy" ? "noisyN" : pure] === undefined) at[name === "N_noisy" ? "noisyN" : pure] = by * COLS + bx;
      if (name === "extra0") at.extra = by * COLS + bx;
      if (pure === "Fill") (at.fills = at.fills || []).push(by * COLS + bx);
      drawTerrainTile(bx, by, pure, name === "N_noisy");
    }
  }
  for (var gy = 0; gy < 5; gy++) {
    for (var gx = 0; gx < 5; gx++) {
      drawGuideTile(GX + gx, GY + gy, PhotoMap.CROSS_GUIDE_LAYOUT[gy][gx]);
    }
  }
  var guideFound = PhotoMap.findGuide(data, w, h, ts);
  check("findGuide finds the 5 x 5 guide block on the sheet", !!guideFound && guideFound.gx === GX && guideFound.gy === GY && guideFound.templates.length === 21);
  var gNames = guideFound ? guideFound.templates.map(function (t) { return t.name; }) : [];
  check("guide templates cover the 12 compass shapes and the extra diagonal pieces",
    ["N", "NE", "E", "SE", "S", "SW", "W", "NW", "IN_NW", "IN_NE", "IN_SE", "IN_SW", "extra0", "extra1", "extra2", "extra3"].every(function (n) { return gNames.indexOf(n) >= 0; }));

  var BOX = { x: 0, y: 0, w: 7 * ts, h: 7 * ts };
  var cross = PhotoMap.readEdgeCross(data, w, h, ts, BOX);
  check("guide cross reports the guide it used", cross.guide && cross.guide.found === true && cross.guide.x === GX && cross.guide.y === GY);
  check("guide cross reads all 14 labels with the guide text",
    cross.ok === true && cross.read === 14 &&
    cross.text === "Edge cross: 14 tiles read (2 Fill, N, NE, E, SE, S, SW, W, NW, IN_NW, IN_NE, IN_SE, IN_SW)");
  function labelOf(idx) { return cross.byLabel[idx]; }
  var dirsOk = true, dirsBad = "";
  ["N", "NE", "E", "SE", "S", "SW", "W", "NW", "IN_NW", "IN_NE", "IN_SE", "IN_SW", "Ground"].forEach(function (lb) {
    if (cross.byLabel[lb] !== at[lb]) { dirsOk = false; dirsBad += lb + ":" + cross.byLabel[lb] + "!=" + at[lb] + " "; }
  });
  if (!(typeof cross.byLabel.Fill === "number" && cellLabel[cross.byLabel.Fill] === "Fill")) { dirsOk = false; dirsBad += "Fill "; }
  check("each direction points at its own tile from the guide" + (dirsBad ? " (" + dirsBad + ")" : ""), dirsOk);
  check("the clean N tile beats the noisy N tile and the noisy tile still shows N",
    cross.byLabel.N === at.N && cross.cells[at.noisyN].label === "N" && cross.cells[at.N].manual === false);
  check("extra diagonal tiles are dropped, not named",
    cross.cells[at.extra].label === "" && Object.keys(cross.byLabel).every(function (k) { return cross.byLabel[k] !== at.extra; }));

  /* Hand-set labels: correct one tile, allow a second tile with the same label. */
  var manualOne = {};
  manualOne[String(at.SW)] = "W";
  var crossOne = PhotoMap.readEdgeCross(data, w, h, ts, BOX, { manual: manualOne });
  check("a hand-set label overrides the tile and becomes the W tile",
    crossOne.ok && crossOne.read === 13 && crossOne.cells[at.SW].label === "W" && crossOne.cells[at.SW].manual === true &&
    crossOne.byLabel.W === at.SW && crossOne.cells[at.W].label === "W" && crossOne.cells[at.W].manual === false &&
    crossOne.missing.indexOf("SW") >= 0 && crossOne.missing.indexOf("W") < 0);
  var manualTwo = {};
  manualTwo[String(at.fills[0])] = "N";
  manualTwo[String(at.fills[1])] = "N";
  var crossTwo = PhotoMap.readEdgeCross(data, w, h, ts, BOX, { manual: manualTwo });
  check("two tiles can carry the same hand-set label N",
    crossTwo.cells[at.fills[0]].label === "N" && crossTwo.cells[at.fills[1]].label === "N" && crossTwo.cells[at.fills[0]].manual && crossTwo.cells[at.fills[1]].manual &&
    crossTwo.byLabel.N === at.fills[0] && crossTwo.read === 14 && crossTwo.text.indexOf("Missing") < 0);
  var manualDrop = {};
  manualDrop[String(at.N)] = "drop";
  var crossDrop = PhotoMap.readEdgeCross(data, w, h, ts, BOX, { manual: manualDrop });
  check("ignoring the clean N tile falls back to the noisy N tile",
    crossDrop.cells[at.N].label === "" && crossDrop.cells[at.N].manual === true && crossDrop.byLabel.N === at.noisyN && crossDrop.read === 14);
  var manualBad = {};
  manualBad[String(at.N)] = "Bogus";
  var crossBad = PhotoMap.readEdgeCross(data, w, h, ts, BOX, { manual: manualBad });
  check("an unknown hand label is ignored and the sheet read stays", crossBad.byLabel.N === at.N && crossBad.cells[at.N].manual === false);
  var manualFill = {};
  manualFill[String(at.SW)] = "Fill";
  var crossFill = PhotoMap.readEdgeCross(data, w, h, ts, BOX, { manual: manualFill });
  check("a hand-set Fill tile is used as the Fill tile and its old label is named missing",
    crossFill.byLabel.Fill === at.SW && crossFill.text.indexOf("2 Fill") >= 0 && crossFill.read === 13 && crossFill.missing.indexOf("SW") >= 0);
})();


/* ---- 18. Text and white tiles are rejected; irregular 40 x 30 photo map (step 38). ---- */
(function () {
  var ts = 16;
  var NAVY = [28, 42, 74], BEIGE = [232, 226, 214], WHITE = [250, 250, 250], INK = [16, 16, 16];
  var GRASS = [92, 182, 72], DIRT = [152, 106, 62], PEBBLE = [118, 84, 46], SHADE = [64, 132, 56];
  var ROCK = [136, 136, 136], ROCK_D = [100, 100, 100], ROCK_L = [168, 168, 168];
  var COLS = 14, ROWS = 13, GX = 8, GY = 7;
  var w = COLS * ts, h = ROWS * ts;
  var data = new Uint8ClampedArray(w * h * 4);
  var cellLabel = [];
  function setPx(x, y, c) { var i = (y * w + x) * 4; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255; }
  function shapeGround(label, x, y) {
    var thick = 4, notch = 6;
    if (label === "Ground") return true;
    if (label === "Fill") return false;
    if (label.indexOf("extra") === 0) {
      if (label === "extra0") return x + y < 13;
      if (label === "extra1") return (ts - 1 - x) + y < 13;
      if (label === "extra2") return x + (ts - 1 - y) < 13;
      return (ts - 1 - x) + (ts - 1 - y) < 13;
    }
    if (label.indexOf("IN_") === 0) {
      var nm = label.slice(3);
      var nx = nm === "NW" || nm === "SW" ? x < notch : x >= ts - notch;
      var ny = nm === "NW" || nm === "NE" ? y < notch : y >= ts - notch;
      return nx && ny;
    }
    if (label.indexOf("N") >= 0 && y < thick) return true;
    if (label.indexOf("S") >= 0 && y >= ts - thick) return true;
    if (label.indexOf("W") >= 0 && x < thick) return true;
    if (label.indexOf("E") >= 0 && x >= ts - thick) return true;
    return false;
  }
  function drawTerrainTile(tx, ty, label) {
    var seed = tx * 7 + ty * 13;
    for (var y = 0; y < ts; y++) for (var x = 0; x < ts; x++) {
      var ground = shapeGround(label, x, y);
      var col = ground ? DIRT : GRASS;
      if (!ground && (x * 3 + y * 5 + seed) % 23 === 0) col = SHADE;
      else if (ground && (x * 7 + y * 3 + seed) % 19 === 0) col = PEBBLE;
      setPx(tx * ts + x, ty * ts + y, col);
    }
  }
  function drawTextTile(tx, ty) {
    for (var y = 0; y < ts; y++) for (var x = 0; x < ts; x++) {
      var ink = (y >= 4 && y <= 11 && x >= 2 && x <= 13 && ((y + x) % 2 === 0 || y === 4 || x === 8));
      setPx(tx * ts + x, ty * ts + y, ink ? INK : WHITE);
    }
  }
  function drawRockTile(tx, ty) {
    for (var y = 0; y < ts; y++) for (var x = 0; x < ts; x++) {
      var n = (x * 5 + y * 7 + tx * 3 + ty) % 11;
      var col = n < 3 ? ROCK_D : (n < 8 ? ROCK : ROCK_L);
      setPx(tx * ts + x, ty * ts + y, col);
    }
  }
  /* Half white, half grass: the old reader skipped the white half and saw a clean Fill tile. */
  function drawHalfWhiteTile(tx, ty) {
    for (var y = 0; y < ts; y++) for (var x = 0; x < ts; x++) {
      setPx(tx * ts + x, ty * ts + y, x < ts / 2 ? WHITE : GRASS);
    }
  }
  function drawGuideTile(tx, ty, name) {
    for (var y = 0; y < ts; y++) for (var x = 0; x < ts; x++) {
      var px = tx * ts + x, py = ty * ts + y;
      if (!name || x === 0 || y === 0 || x === ts - 1 || y === ts - 1) { setPx(px, py, WHITE); continue; }
      var col = shapeGround(name, x, y) ? NAVY : BEIGE;
      if (x >= 5 && x <= 10 && y >= 6 && y <= 9 && ((x + y) % 2 === 0 || y === 6 || x === 8)) col = INK;
      setPx(px, py, col);
    }
  }
  var boxLayout = [
    ["Ground", "Ground", "Ground", "Ground", "Ground", "Ground", "Ground"],
    ["Ground", "NW", "N", "NE", "Ground", "IN_NW", "Ground"],
    ["Ground", "W", "Fill", "Fill", "E", "IN_NE", "Ground"],
    ["Ground", "IN_SW", "Fill", "Fill", "SE", "extra0", "Ground"],
    ["Ground", "SW", "Fill", "Fill", "S", "IN_SE", "Ground"],
    ["Ground", "text", "rock", "Fill", "Fill", "halfwhite", "Ground"],
    ["Ground", "Ground", "Ground", "Ground", "Ground", "Ground", "Ground"]
  ];
  var decoys = {}, at = {};
  for (var by = 0; by < 7; by++) for (var bx = 0; bx < 7; bx++) {
    var nm = boxLayout[by][bx], idx = by * COLS + bx;
    if (nm === "text") { drawTextTile(bx, by); cellLabel[idx] = "decoy"; decoys[idx] = true; continue; }
    if (nm === "rock") { drawRockTile(bx, by); cellLabel[idx] = "decoy"; decoys[idx] = true; continue; }
    if (nm === "halfwhite") { drawHalfWhiteTile(bx, by); cellLabel[idx] = "decoy"; decoys[idx] = true; continue; }
    cellLabel[idx] = nm;
    if (at[nm] === undefined) at[nm] = idx;
    if (nm === "extra0") decoys[idx] = true;
    drawTerrainTile(bx, by, nm);
  }
  for (var gy = 0; gy < 5; gy++) for (var gx = 0; gx < 5; gx++) drawGuideTile(GX + gx, GY + gy, PhotoMap.CROSS_GUIDE_LAYOUT[gy][gx]);

  var BOX = { x: 0, y: 0, w: 7 * ts, h: 7 * ts };
  var cross = PhotoMap.readEdgeCross(data, w, h, ts, BOX);
  check("text sheet: guide found and all 14 labels read from the box",
    cross.ok === true && cross.guide.found === true && cross.read === 14 &&
    cross.text === "Edge cross: 14 tiles read (2 Fill, N, NE, E, SE, S, SW, W, NW, IN_NW, IN_NE, IN_SE, IN_SW)");
  check("text sheet: cross result names its box",
    !!cross.box && cross.box.x === 0 && cross.box.y === 0 && cross.box.w === 7 && cross.box.h === 7);
  var decoyOk = true, boxOk = true, bad = "";
  Object.keys(decoys).forEach(function (k) {
    var i = Number(k), c = cross.cells[i];
    if (nm = boxLayout[Math.floor(i / COLS)][i % COLS]) {
      if (c && c.label) { decoyOk = false; bad += "cell " + i + "=" + c.label + " "; }
    }
    Object.keys(cross.byLabel).forEach(function (lb) { if (cross.byLabel[lb] === i) { decoyOk = false; bad += lb + "->decoy " + i + " "; } });
  });
  Object.keys(cross.byLabel).forEach(function (lb) {
    if (cross.byLabel[lb] < 0 || cross.byLabel[lb] >= COLS * ROWS) boxOk = false;
    else {
      var cx = cross.byLabel[lb] % COLS, cy = Math.floor(cross.byLabel[lb] / COLS);
      if (cx < cross.box.x || cx >= cross.box.x + cross.box.w || cy < cross.box.y || cy >= cross.box.y + cross.box.h) boxOk = false;
    }
  });
  check("text sheet: white text tiles, the white half tile, the rock tile and the extra diagonal tile are never named or picked" + (bad ? " (" + bad + ")" : ""), decoyOk);
  check("text sheet: every picked tile index is a sheet cell inside the Edge cross box", boxOk);
  check("text sheet: the Fill tile is the plain patch tile at the middle of the box",
    cross.byLabel.Fill === 3 * COLS + 3 && cellLabel[cross.byLabel.Fill] === "Fill" && cross.cells[cross.byLabel.Fill].label === "Fill");
  check("text sheet: the Ground tile is a plain ground tile",
    cellLabel[cross.byLabel.Ground] === "Ground" && cross.cells[cross.byLabel.Ground].label === "Ground");
  var whitePick = Object.keys(cross.byLabel).some(function (lb) {
    var i = cross.byLabel[lb], tx = i % COLS, ty = Math.floor(i / COLS), wc = 0;
    for (var yy = 0; yy < ts; yy++) for (var xx = 0; xx < ts; xx++) {
      var pi = ((ty * ts + yy) * w + tx * ts + xx) * 4;
      if (data[pi] >= 228 && data[pi + 1] >= 228 && data[pi + 2] >= 228) wc++;
    }
    return wc > 6;
  });
  check("text sheet: no picked tile has more than a few near-white pixels", !whitePick);
  /* crossFindLabel must also skip an index that is outside the box. */
  var outside = 5 * COLS + 5;
  var fakeCross = { ok: true, byLabel: { Ground: outside }, cols: COLS, rows: ROWS, box: { x: 0, y: 0, w: 2, h: 2 } };
  check("crossFindLabel refuses a tile index outside the cross box",
    PhotoMap.crossFindLabel(fakeCross, "Ground", COLS * ROWS) === null);
  var fakeCross2 = { ok: true, byLabel: { Ground: outside, Fill: 0 }, cols: COLS, rows: ROWS, box: { x: 0, y: 0, w: 2, h: 2 } };
  var pickedBox = PhotoMap.crossFindLabel(fakeCross2, "Ground", COLS * ROWS);
  check("crossFindLabel falls back to a box tile when another label sits outside the box",
    !!pickedBox && pickedBox.index === 0 && pickedBox.name === "Fill");

  /* 40 x 30 photo with one large irregular dirt patch: stairs, bites and a bay. */
  function isDirt(x, y) {
    if (x < 6 || x > 33 || y < 5 || y > 24) return false;
    if (x < 8 && y < 7) return false;
    if (x < 7 && y < 9) return false;
    if (x > 31 && y < 8) return false;
    if (x > 32 && y < 11) return false;
    if (x > 31 && y > 21) return false;
    if (x > 29 && y > 23) return false;
    if (x < 8 && y > 22) return false;
    if (x < 7 && y > 20) return false;
    if (x >= 16 && x <= 20 && y <= 8) return false;
    if (x >= 29 && y >= 13 && y <= 16) return false;
    return true;
  }
  var NW = 40, NH = 30;
  function dg(ax, ay) { return ax >= 0 && ax < NW && ay >= 0 && ay < NH && isDirt(ax, ay); }
  var LBL = { Fill: 0, N: 1, NE: 3, E: 2, SE: 6, S: 4, SW: 12, W: 8, NW: 9 };
  function expectedLabel(x, y) {
    if (!dg(x, y)) {
      var m = (dg(x, y - 1) ? 1 : 0) | (dg(x + 1, y) ? 2 : 0) | (dg(x, y + 1) ? 4 : 0) | (dg(x - 1, y) ? 8 : 0);
      var names = { 1: "N", 2: "E", 4: "S", 8: "W", 3: "NE", 6: "SE", 12: "SW", 9: "NW" };
      if (m) return names[m] || "BAD";
      var hits = [];
      if (dg(x - 1, y - 1)) hits.push("NW");
      if (dg(x + 1, y - 1)) hits.push("NE");
      if (dg(x + 1, y + 1)) hits.push("SE");
      if (dg(x - 1, y + 1)) hits.push("SW");
      return hits.length === 1 ? "IN_" + hits[0] : "Fill";
    }
    return "Ground";
  }
  var seenLabels = {};
  for (var py = 0; py < NH; py++) for (var px = 0; px < NW; px++) seenLabels[expectedLabel(px, py)] = (seenLabels[expectedLabel(px, py)] || 0) + 1;
  check("irregular patch uses all 12 directions and Fill without any 3-side cell",
    ["N", "NE", "E", "SE", "S", "SW", "W", "NW", "IN_NW", "IN_NE", "IN_SE", "IN_SW", "Fill"].every(function (k) { return (seenLabels[k] || 0) > 0; }) &&
    !Object.keys(seenLabels).some(function (k) { return k.indexOf("BAD") === 0; }));

  var roles = new Array(COLS * ROWS).fill("transparent");
  for (var ry = 0; ry < 7; ry++) for (var rx = 0; rx < 7; rx++) {
    var li = ry * COLS + rx, ln = boxLayout[ry][rx];
    if (ln === "Fill") roles[li] = "grass-fill";
    else if (ln === "Ground" || ln === "extra0" || ln === "text" || ln === "rock" || ln === "halfwhite") { /* leave decoys and plain ground */ }
    else roles[li] = "dirt-fill";
    if (ln === "Ground") roles[li] = "dirt-fill";
  }
  var rProfiles = PhotoMap.buildTileProfiles(data, w, h, ts);
  var rDetails = roles.map(function (g, i) { return { index: i, edgeSide: null, corner: null, group: g }; });
  var rIndex = MapTiles.buildRoleIndex(roles, rDetails);
  var photo = makePhoto(NW, NH, function (x, y) { return isDirt(x, y) ? DIRT : GRASS; });
  var res = PhotoMap.generatePhotoMap({
    photo: photo, profiles: rProfiles, tileSize: ts, roles: roles, roleIndex: rIndex,
    cellsW: NW, minSide: 8, seed: "1", ground: "grass", path: "dirt",
    layers: "both", blend: "strong", cleanUp: "light", jitter: 0, cross: cross
  });
  check("40 x 30 irregular patch: map size is 40 x 30", res.width === 40 && res.height === 30);
  var gridOk = true, firstGridBad = "";
  for (var y = 0; y < NH; y++) for (var x = 0; x < NW; x++) {
    if ((res.grid[y * NW + x] === 1) !== isDirt(x, y)) { gridOk = false; if (!firstGridBad) firstGridBad = x + "," + y; }
  }
  check("40 x 30 irregular patch: photo grid matches the dirt shape" + (firstGridBad ? " (" + firstGridBad + ")" : ""), gridOk);
  var cellOk = true, firstBad = "", usedDecoy = false, usedOutside = false;
  var labelUse = {};
  for (var y2 = 0; y2 < NH; y2++) for (var x2 = 0; x2 < NW; x2++) {
    var want = expectedLabel(x2, y2), got = res.tiles[y2 * NW + x2];
    var wantIdx = want === "Fill" ? cross.byLabel.Fill : (want === "Ground" ? cross.byLabel.Ground : cross.byLabel[want]);
    if (got !== wantIdx) { cellOk = false; if (!firstBad) firstBad = x2 + "," + y2 + " want " + want + " got " + got + " wantIdx " + wantIdx; }
    if (decoyIdxHas(got)) usedDecoy = true;
    if (!insideBox(got)) usedOutside = true;
    labelUse[want] = (labelUse[want] || 0) + 1;
  }
  function decoyIdxHas(i) { return !!decoys[i] || i === cross.byLabel.Fill && decoys[i]; }
  function insideBox(i) {
    if (typeof i !== "number" || i < 0) return false;
    var cx = i % COLS, cy = Math.floor(i / COLS);
    return cx >= 0 && cx < 7 && cy >= 0 && cy < 7;
  }
  check("40 x 30 irregular patch: every cell lands on the right direction tile" + (firstBad ? " (" + firstBad + ")" : ""), cellOk);
  check("40 x 30 irregular patch: no cell uses a text, white, rock or extra tile, and every tile is inside the box", !usedDecoy && !usedOutside);
  check("40 x 30 irregular patch: no fallback note is shown", !res.notes.some(function (n) { return /fallback|does not match/.test(n); }));
  check("40 x 30 irregular patch: ground cells use the plain Ground tile and flat grass uses Fill",
    res.tiles[14 * NW + 19] === cross.byLabel.Ground && res.tiles[0] === cross.byLabel.Fill && res.tiles[29 * NW + 39] === cross.byLabel.Fill);
  check("40 x 30 irregular patch: corners and notches are all used",
    ["NE", "NW", "SE", "SW", "IN_NW", "IN_NE", "IN_SE", "IN_SW"].every(function (k) { return (labelUse[k] || 0) > 0; }));
})();


/* ---- 19. Stored cross version, stored tile checks, Fill must match the middle tile (step 39). ---- */
(function () {
  var ts = 16;
  var NAVY = [28, 42, 74], BEIGE = [232, 226, 214], WHITE = [250, 250, 250], INK = [16, 16, 16];
  var GRASS = [92, 182, 72], DIRT = [152, 106, 62], PEBBLE = [118, 84, 46], SHADE = [64, 132, 56];
  var WRONG_PATCH = [118, 156, 124];
  var COLS = 14, ROWS = 13, GX = 8, GY = 7;
  var w = COLS * ts, h = ROWS * ts;
  var data = new Uint8ClampedArray(w * h * 4);
  function setPx(x, y, c, a) { var i = (y * w + x) * 4; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = a === undefined ? 255 : a; }
  function shapeGround(label, x, y) {
    var thick = 4, notch = 6;
    if (label === "Ground") return true;
    if (label === "Fill") return false;
    if (label.indexOf("extra") === 0) {
      if (label === "extra0") return x + y < 13;
      if (label === "extra1") return (ts - 1 - x) + y < 13;
      if (label === "extra2") return x + (ts - 1 - y) < 13;
      return (ts - 1 - x) + (ts - 1 - y) < 13;
    }
    if (label.indexOf("IN_") === 0) {
      var nm = label.slice(3);
      var nx = nm === "NW" || nm === "SW" ? x < notch : x >= ts - notch;
      var ny = nm === "NW" || nm === "NE" ? y < notch : y >= ts - notch;
      return nx && ny;
    }
    if (label.indexOf("N") >= 0 && y < thick) return true;
    if (label.indexOf("S") >= 0 && y >= ts - thick) return true;
    if (label.indexOf("W") >= 0 && x < thick) return true;
    if (label.indexOf("E") >= 0 && x >= ts - thick) return true;
    return false;
  }
  function drawTerrainTile(tx, ty, label) {
    var seed = tx * 7 + ty * 13;
    for (var y = 0; y < ts; y++) for (var x = 0; x < ts; x++) {
      var ground = shapeGround(label, x, y);
      var col = ground ? DIRT : GRASS;
      if (!ground && (x * 3 + y * 5 + seed) % 23 === 0) col = SHADE;
      else if (ground && (x * 7 + y * 3 + seed) % 19 === 0) col = PEBBLE;
      setPx(tx * ts + x, ty * ts + y, col);
    }
  }
  function drawGuideTile(tx, ty, name) {
    for (var y = 0; y < ts; y++) for (var x = 0; x < ts; x++) {
      var px = tx * ts + x, py = ty * ts + y;
      if (!name || x === 0 || y === 0 || x === ts - 1 || y === ts - 1) { setPx(px, py, WHITE); continue; }
      var col = shapeGround(name, x, y) ? NAVY : BEIGE;
      if (x >= 5 && x <= 10 && y >= 6 && y <= 9 && ((x + y) % 2 === 0 || y === 6 || x === 8)) col = INK;
      setPx(px, py, col);
    }
  }
  var boxLayout = [
    ["Ground", "Ground", "Ground", "Ground", "Ground", "Ground", "Ground"],
    ["Ground", "NW", "N", "NE", "Ground", "IN_NW", "Ground"],
    ["Ground", "W", "wrongfill", "Fill", "E", "IN_NE", "Ground"],
    ["Ground", "IN_SW", "Fill", "Fill", "SE", "extra0", "Ground"],
    ["Ground", "SW", "Fill", "Fill", "S", "IN_SE", "Ground"],
    ["Ground", "Fill", "Fill", "Fill", "Fill", "Fill", "Ground"],
    ["Ground", "Ground", "Ground", "Ground", "Ground", "Ground", "Ground"]
  ];
  var wrongIdx = 2 * COLS + 2, extraIdx = 3 * COLS + 5;
  var cellLabel = {};
  for (var by = 0; by < 7; by++) for (var bx = 0; bx < 7; bx++) {
    var nm = boxLayout[by][bx], idx = by * COLS + bx;
    if (nm === "wrongfill") {
      cellLabel[idx] = "wrongfill";
      for (var yy = 0; yy < ts; yy++) for (var xx = 0; xx < ts; xx++) setPx(bx * ts + xx, by * ts + yy, WRONG_PATCH);
      continue;
    }
    cellLabel[idx] = nm;
    drawTerrainTile(bx, by, nm);
  }
  for (var gy = 0; gy < 5; gy++) for (var gx = 0; gx < 5; gx++) drawGuideTile(GX + gx, GY + gy, PhotoMap.CROSS_GUIDE_LAYOUT[gy][gx]);

  var cross = PhotoMap.readEdgeCross(data, w, h, ts, { x: 0, y: 0, w: 7 * ts, h: 7 * ts });
  check("Fill: a patch-coloured tile that is far from the middle tile is not named Fill",
    cross.ok && cross.cells[wrongIdx].label === "" && cross.cells[wrongIdx].autoLabel === "" && cross.cells[wrongIdx].clean === false);
  check("Fill: the Fill tile is the plain patch tile at the middle of the box",
    cross.byLabel.Fill === 3 * COLS + 3 && cross.cells[cross.byLabel.Fill].label === "Fill" && Object.keys(cross.byLabel).every(function (k) { return cross.byLabel[k] !== wrongIdx; }));
  check("Fill: the reader reports the middle tile colour for the Fill check", !!cross.mid && typeof cross.mid.r === "number" && typeof cross.mid.g === "number" && typeof cross.mid.b === "number");

  function storedFromCross(cr) {
    var tiles = {}, byLabel = {};
    Object.keys(cr.cells).forEach(function (k) { if (cr.cells[k].label) tiles[String(k)] = cr.cells[k].label; });
    Object.keys(cr.byLabel).forEach(function (lb) { byLabel[lb] = cr.byLabel[lb]; });
    return { v: PhotoMap.CROSS_STORE_VERSION, x: 0, y: 0, w: 7, h: 7, ground: cr.ground, patch: cr.patch, mid: cr.mid, tiles: tiles, byLabel: byLabel };
  }
  function copyCross(c) { return JSON.parse(JSON.stringify(c)); }
  var stored = storedFromCross(cross);
  var vr = PhotoMap.validateStoredCross(data, w, h, ts, stored);
  check("stored cross: a current stored box with its tile labels passes", vr.ok === true && PhotoMap.CROSS_STORE_VERSION === 2);
  var old = copyCross(stored); delete old.v;
  check("stored cross: a box with no version fails", PhotoMap.validateStoredCross(data, w, h, ts, old).ok === false);
  var old2 = copyCross(stored); old2.v = 1;
  check("stored cross: an old version fails", PhotoMap.validateStoredCross(data, w, h, ts, old2).ok === false);
  var outBox = copyCross(stored); outBox.tiles[String(7 * COLS + 7)] = "Fill";
  var vOut = PhotoMap.validateStoredCross(data, w, h, ts, outBox);
  check("stored cross: a tile index outside the box fails with a clear reason",
    vOut.ok === false && /outside the box/.test(vOut.reason));
  var whiteTile = copyCross(stored); whiteTile.tiles[String(1 * COLS + 1)] = "Fill";
  check("stored cross: a stored Fill index on a dark tile fails", PhotoMap.validateStoredCross(data, w, h, ts, whiteTile).ok === false);
  /* Make a real white text tile in the box and store it as Fill. */
  for (var ty2 = 0; ty2 < ts; ty2++) for (var tx2 = 0; tx2 < ts; tx2++) setPx(5 * ts + tx2, 3 * ts + ty2, (tx2 % 3 === 0) ? INK : WHITE);
  var textIdx = 3 * COLS + 5;
  var textStore = copyCross(stored); textStore.tiles[String(textIdx)] = "Fill";
  var vText = PhotoMap.validateStoredCross(data, w, h, ts, textStore);
  check("stored cross: a stored text or white tile fails with a clear reason",
    vText.ok === false && /white|text/.test(vText.reason));
  var badCol = copyCross(stored); badCol.ground = { r: 200, g: 30, b: 200 }; badCol.patch = { r: 20, g: 220, b: 200 };
  check("stored cross: tiles with colours far from the stored ring and patch fail",
    PhotoMap.validateStoredCross(data, w, h, ts, badCol).ok === false);
  var badFill = copyCross(stored); badFill.tiles[String(wrongIdx)] = "Fill";
  var vFill = PhotoMap.validateStoredCross(data, w, h, ts, badFill);
  check("stored cross: a stored Fill tile that does not match the middle tile fails",
    vFill.ok === false && /middle tile/.test(vFill.reason));
  var badGround = copyCross(stored); badGround.tiles[String(1 * COLS + 2)] = "Ground";
  var vGround = PhotoMap.validateStoredCross(data, w, h, ts, badGround);
  check("stored cross: a stored Ground index on an edge tile fails",
    vGround.ok === false && /plain ground/.test(vGround.reason));
  var badBy = copyCross(stored); badBy.byLabel.N = 0;
  var vBy = PhotoMap.validateStoredCross(data, w, h, ts, badBy);
  check("stored cross: a stored label list that disagrees with its tiles fails",
    vBy.ok === false && /does not match/.test(vBy.reason));
  var emptyStore = copyCross(stored); delete emptyStore.tiles;
  check("stored cross: a box with no stored tile labels fails", PhotoMap.validateStoredCross(data, w, h, ts, emptyStore).ok === false);
})();

if (fail) {
  console.log(fail + " check(s) failed.");
  process.exit(1);
}
console.log("All " + pass + " photo map checks passed.");
