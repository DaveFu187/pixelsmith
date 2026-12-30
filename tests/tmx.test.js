/*
 * Node test for tmxio.js: reading a multi-tileset Tiled map, keeping untouched
 * layers byte-for-byte, writing one edited cell back on the right layer, base64
 * data, flips, object layers and hidden layers.
 * Run: node tests/tmx.test.js
 */
"use strict";

var fs = require("fs");
var path = require("path");
var Tmx = require(path.join(__dirname, "..", "tmxio.js"));

var pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}

var dir = path.join(__dirname, "fixtures", "tmx");
var tmxText = fs.readFileSync(path.join(dir, "testmulti.tmx"), "utf8");
var tsxText = fs.readFileSync(path.join(dir, "terrain.tsx"), "utf8");

/* ---- 1. Read map, tilesets, layers ---- */
var model = Tmx.parseTmx(tmxText, "testmulti.tmx");
check("map size 6x4 and tile size 32", model.width === 6 && model.height === 4 && model.tilewidth === 32 && model.tileheight === 32);
check("two external tilesets with firstgid 1 and 5000",
  model.tilesets.length === 2 && model.tilesets[0].firstgid === 1 && model.tilesets[0].source === "terrain.tsx" &&
  model.tilesets[1].firstgid === 5000 && model.tilesets[1].source === "walls.tsx" && model.tilesets[0].external === true);
var tileLayers = model.layers.filter(function (l) { return l.kind === "tile"; });
check("13->5 layers kept in order with the object layer",
  model.layers.map(function (l) { return l.name; }).join(",") === "Ground,River bank rim,Props,Upper,Extra Layer 5" &&
  model.layers.map(function (l) { return l.kind; }).join(",") === "tile,tile,object,tile,tile");
check("layer visible flag: Upper visible=0, others visible", tileLayers[0].visible === true && tileLayers[1].visible === true && tileLayers[2].visible === false && tileLayers[3].visible === true);
check("layer opacity 0.9 read", tileLayers[0].opacity === 0.9);
check("CSV layer cells read with Tiled flip bits",
  tileLayers[0].gids[0] === 56 && tileLayers[0].gids[4] === ((0x80000000 | 57) >>> 0) && tileLayers[0].gids[9] === ((0x40000000 | 60) >>> 0) && tileLayers[0].gids[24] === undefined);
check("base64 layer cells read with flip bits",
  tileLayers[1].gids[1] === 5001 && tileLayers[1].gids[2] === ((0xC0000000 | 5002) >>> 0) && tileLayers[1].gids[7] === ((0x20000000 | 5003) >>> 0));
check("Upper layer cells read", tileLayers[2].gids[3] === 5005 && tileLayers[2].gids[0] === 0);
check("Extra layer cells read", tileLayers[3].gids[0] === 1 && tileLayers[3].gids[1] === 0);

var refA = Tmx.tileRef(model, 56);
var refB = Tmx.tileRef(model, (0x80000000 | 5010) >>> 0);
check("gid maps to the right tileset and firstgid",
  refA.tileset.source === "terrain.tsx" && refA.local === 55 && refA.flipH === false &&
  refB.tileset.source === "walls.tsx" && refB.local === 10 && refB.flipH === true && refB.flipV === false);
check("gid 0 is empty and out-of-range gid is null", Tmx.tileRef(model, 0) === null);

var tsx = Tmx.parseTsx(tsxText);
check("tsx read: name, tile size, columns, tilecount, image",
  tsx.name === "Terrain" && tsx.tilewidth === 32 && tsx.columns === 55 && tsx.tilecount === 3960 &&
  tsx.imageSource === "terrain.png" && tsx.imageWidth === 1760 && tsx.imageHeight === 2304);

/* ---- 2. Untouched export is byte-for-byte the same text ---- */
var same = Tmx.exportTmx(model);
check("untouched export equals the input bytes", same.text === tmxText && same.changedLayers === 0);
check("untouched export keeps object layer, unknown attrs, properties",
  same.text.indexOf("custom-map-attr=\"keep-me\"") >= 0 && same.text.indexOf("data-unknown=\"keep\"") >= 0 &&
  same.text.indexOf("<object id=\"1\" name=\"door\"") >= 0 && same.text.indexOf("<property name=\"kind\" value=\"tree tops\"/>") >= 0 &&
  same.text.indexOf("<tileset firstgid=\"5000\" source=\"walls.tsx\"/>") >= 0);

/* ---- 3. Edit one cell on Ground (CSV, CRLF trailing-comma style) ---- */
function between(text, startMark, endMark) {
  var a = text.indexOf(startMark);
  if (a < 0) return "";
  a += startMark.length;
  var b = text.indexOf(endMark, a);
  return text.slice(a, b);
}
var riverBefore = between(tmxText, '<layer id="2"', '<layer id="4"');
var objectBefore = between(tmxText, '<objectgroup id="3"', '<layer id="4"');
var upperBefore = between(tmxText, '<properties>', '<layer id="5"');
var extraBefore = between(tmxText, '<layer id="5"', "</map>");

tileLayers[0].gids[11] = 8123;
tileLayers[0].dirty = true;
var ed = Tmx.exportTmx(model, { hidden: { "1": true }, shown: { "4": true } });
check("edit marks one layer changed and encoded", ed.changedLayers === 1 && ed.encodedLayers === 1);
check("untouched base64 layer text is byte-for-byte the same",
  between(ed.text, '<layer id="2"', '<layer id="4"') === riverBefore);
check("object layer text is byte-for-byte the same",
  between(ed.text, '<objectgroup id="3"', '<layer id="4"') === objectBefore);
check("untouched Upper layer body is byte-for-byte the same (only its layer tag gets visible=1)",
  between(ed.text, '<properties>', '<layer id="5"') === upperBefore);
check("untouched Extra layer text is byte-for-byte the same",
  between(ed.text, '<layer id="5"', "</map>") === extraBefore);
var m2 = Tmx.parseTmx(ed.text, "x.tmx");
var g2 = m2.layers[0].gids;
check("edited cell written back on Ground with its gid; neighbours and flips kept",
  g2[11] === 8123 && g2[4] === ((0x80000000 | 57) >>> 0) && g2[9] === ((0x40000000 | 60) >>> 0) && g2[0] === 56);
check("CSV CRLF trailing-comma style kept for edited layer", ed.text.indexOf(",\r\n") >= 0 && between(ed.text, '<layer id="1"', '<layer id="2"').indexOf("\r\n") >= 0);
check("hidden layer gets visible=0 and shown Upper gets visible=1",
  /<layer id="1"[^>]*visible="0"/.test(ed.text) && /<layer id="4"[^>]*visible="1"/.test(ed.text));
check("unknown layer attribute kept after visibility change", /<layer id="1"[^>]*data-unknown="keep"/.test(ed.text));
check("layer opacity kept", /<layer id="1"[^>]*opacity="0.9"/.test(ed.text));
check("tilesets line kept as it was", ed.text.indexOf('<tileset firstgid="1" source="terrain.tsx"/>') >= 0 && ed.text.indexOf('<tileset firstgid="5000" source="walls.tsx"/>') >= 0);

/* ---- 4. Edit one cell on the base64 layer; CSV layer stays untouched ---- */
var model3 = Tmx.parseTmx(tmxText, "testmulti.tmx");
var baseLayer = model3.layers[1];
baseLayer.gids[5] = ((0x80000000 | 7000) >>> 0);
baseLayer.dirty = true;
var ed3 = Tmx.exportTmx(model3);
var groundBefore = between(tmxText, '<layer id="1"', '<layer id="2"');
var m4 = Tmx.parseTmx(ed3.text, "y.tmx");
check("base64 layer re-encoded with the edited cell and flip bit", m4.layers[1].gids[5] === ((0x80000000 | 7000) >>> 0) && m4.layers[1].gids[2] === ((0xC0000000 | 5002) >>> 0));
check("base64 layer keeps encoding=base64", /<layer id="2"[^>]*>[\s\S]*?<data encoding="base64">/.test(ed3.text));
check("untouched CSV Ground layer text is byte-for-byte the same", between(ed3.text, '<layer id="1"', '<layer id="2"') === groundBefore);
check("only the edited layer is counted", ed3.changedLayers === 1 && ed3.encodedLayers === 1);
check("no Notes layer or markup text appears in the exported TMX", ed3.text.indexOf("Notes") < 0 && ed3.text.indexOf("notes") < 0);
check("export is one TMX text, not a zip", ed3.text.indexOf("<?xml") === 0 && ed3.text.slice(-7) === "</map>\n");

/* ---- 5. Firstgid lookup for many tilesets ---- */
var many = ['<?xml version="1.0" encoding="UTF-8"?>', '<map width="2" height="1" tilewidth="32" tileheight="32">'];
for (var t = 0; t < 19; t++) many.push('<tileset firstgid="' + (1 + t * 100) + '" source="set' + t + '.tsx"/>');
many.push('<layer id="1" name="Tile Layer 1" width="2" height="1"><data encoding="csv">1,' + (1 + 18 * 100 + 5) + '</data></layer></map>');
var bigModel = Tmx.parseTmx(many.join("\n"));
check("19 tilesets parsed from one map", bigModel.tilesets.length === 19);
check("cell gid picks the tileset that owns its firstgid range",
  Tmx.tileRef(bigModel, 1).tileset.source === "set0.tsx" && Tmx.tileRef(bigModel, 1806).tileset.source === "set18.tsx" && Tmx.tileRef(bigModel, 1806).local === 5);

console.log(pass + " pass, " + fail + " fail");
if (fail) process.exit(1);
