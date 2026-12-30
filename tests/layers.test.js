/*
 * Node test for maplayers.js and the layered Tiled export in tileexport.js.
 * Run: node tests/layers.test.js
 */
"use strict";

var path = require("path");
var Layers = require(path.join(__dirname, "..", "maplayers.js"));
var TileExport = require(path.join(__dirname, "..", "tileexport.js"));

var pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}

function unescapeXml(s) {
  return s.replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
}
function attr(tag, name) {
  var m = new RegExp("\\b" + name + '="([^"]*)"').exec(tag);
  return m ? unescapeXml(m[1]) : null;
}
function parseLayers(tmx) {
  var re = /<layer\b[^>]*>[\s\S]*?<data encoding="csv">\n([\s\S]*?)\n\s*<\/data>[\s\S]*?<\/layer>/g;
  var out = [], m;
  while ((m = re.exec(tmx))) out.push({ tag: m[0].split(">")[0], csv: m[1] });
  return out;
}
function parseCsv(csv) {
  return csv.split(",").map(function (s) { return parseInt(s.trim(), 10); });
}
function sameArr(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/* ---- 1. Default layer names and order, bottom to top. ---- */
var defs = Layers.createDefaultDefs();
check("default layers are Ground, Edges, Props, Upper bottom to top",
  defs.map(function (d) { return d.name; }).join(",") === "Ground,Edges,Props,Upper" &&
  defs.map(function (d) { return d.role; }).join(",") === "ground,edges,props,upper");
check("default layers are visible and have unique ids",
  defs.every(function (d) { return d.visible === true; }) &&
  new Set(defs.map(function (d) { return d.id; })).size === 4);
check("ground layer is Ground and edges layer is Edges",
  Layers.groundDef(defs).name === "Ground" && Layers.edgesDef(defs).name === "Edges");

/* ---- 2. A new map starts with map tiles only on Ground. ---- */
var baseTiles = new Int32Array(6);
for (var i = 0; i < 6; i++) baseTiles[i] = i + 10;
var runLayers = Layers.makeRunLayers(defs, 3, 2, baseTiles, null);
check("Ground gets the base map tiles", sameArr(runLayers[defs[0].id].tiles, baseTiles));
check("Edges, Props and Upper start empty",
  runLayers[defs[1].id].tiles.every(function (t) { return t === -1; }) &&
  runLayers[defs[2].id].tiles.every(function (t) { return t === -1; }) &&
  runLayers[defs[3].id].tiles.every(function (t) { return t === -1; }));

/* ---- 3. Edges conflict rules. ---- */
var groundId = defs[0].id, edgesId = defs[1].id, propsId = defs[2].id, upperId = defs[3].id;
runLayers[edgesId].tiles[4] = 22;   // wall / cliff tile on Edges at cell 4
runLayers[propsId].tiles[5] = 30;   // tree on Props at cell 5
var cPropsOverEdges = Layers.layerConflict(defs, runLayers, propsId, 4);
var cUpperOverEdges = Layers.layerConflict(defs, runLayers, upperId, 4);
var cGroundUnderEdges = Layers.layerConflict(defs, runLayers, groundId, 4);
var cPropsOverGround = Layers.layerConflict(defs, runLayers, propsId, 0);
var cEdgesUnderProps = Layers.layerConflict(defs, runLayers, edgesId, 5);
var cEdgesOverGround = Layers.layerConflict(defs, runLayers, edgesId, 0);
var cEdgesOverEmpty = Layers.layerConflict(defs, runLayers, edgesId, 1);
check("Props cannot paint on an Edges tile", cPropsOverEdges && cPropsOverEdges.kind === "cover" && cPropsOverEdges.otherId === edgesId);
check("Upper cannot paint on an Edges tile", cUpperOverEdges && cUpperOverEdges.kind === "cover");
check("Ground can sit under an Edges tile", cGroundUnderEdges === null);
check("Props can paint over Ground", cPropsOverGround === null);
check("Edges cannot be placed under a Props tile", cEdgesUnderProps && cEdgesUnderProps.kind === "under" && cEdgesUnderProps.otherId === propsId);
check("Edges can paint over Ground", cEdgesOverGround === null);
check("Edges can paint on an empty cell", cEdgesOverEmpty === null);
check("canPaint matches layerConflict",
  Layers.canPaint(defs, runLayers, propsId, 4) === false &&
  Layers.canPaint(defs, runLayers, propsId, 0) === true);

/* ---- 3b. The rule still holds after reordering layers. ---- */
var reordered = defs.slice();
Layers.moveLayer(reordered, propsId, 1); // Props above Upper
check("moveLayer swaps Props and Upper",
  reordered.map(function (d) { return d.name; }).join(",") === "Ground,Edges,Upper,Props");
check("Props still cannot cover Edges after reorder", Layers.layerConflict(reordered, runLayers, propsId, 4) !== null);
check("Upper still cannot cover Edges after reorder", Layers.layerConflict(reordered, runLayers, upperId, 4) !== null);
var movedDown = Layers.moveLayer(reordered, groundId, 1);
check("Ground can move in the layer list", movedDown && reordered[0].id === edgesId);

/* ---- 3c. Removing layers keeps one layer and one ground layer. ---- */
var removeDefs = Layers.createDefaultDefs();
var removed = Layers.removeLayer(removeDefs, removeDefs[2].id);
check("removeLayer removes Props and returns it", removed && removed.name === "Props" && removeDefs.length === 3);
Layers.removeLayer(removeDefs, removeDefs[0].id);
Layers.removeLayer(removeDefs, removeDefs[0].id);
check("removeLayer keeps the last layer", removeDefs.length === 1 && Layers.removeLayer(removeDefs, removeDefs[0].id) === null);
check("groundDef falls back to the bottom layer", Layers.groundDef(removeDefs) === removeDefs[0]);

/* ---- 4. Layer data for a new layer starts empty. ---- */
var added = Layers.addLayerData(runLayers, "layer-5", 3, 2);
check("added layer data starts empty and is stored by id",
  added.tiles.length === 6 && added.tiles.every(function (t) { return t === -1; }) && runLayers["layer-5"] === added);

/* ---- 5. Export layers keep order, names, visibility, tiles and flips. ---- */
var expDefs = Layers.createDefaultDefs();
expDefs[3].visible = false;
expDefs[1].name = "Walls & Cliffs";
var expData = Layers.makeRunLayers(expDefs, 2, 2, new Int32Array([0, 1, -1, 4]), null);
expData[expDefs[1].id].tiles[2] = 7;
expData[expDefs[1].id].flips[2] = 1; // flip left-right
var expLayers = Layers.exportLayers(expDefs, expData, 2, 2);
check("exportLayers keeps bottom-to-top order and names",
  expLayers.map(function (l) { return l.name; }).join(",") === "Ground,Walls & Cliffs,Props,Upper");
check("exportLayers keeps the hidden flag on Upper", expLayers[3].visible === false && expLayers[0].visible === true);
check("exportLayers copies tiles and empty cells as -1",
  sameArr(expLayers[0].tiles, [0, 1, -1, 4]) && expLayers[1].tiles[2] === 7 && expLayers[2].tiles.every(function (t) { return t === -1; }));
check("exportLayers keeps flip codes", expLayers[1].flips[2] === 1 && expLayers[0].flips[0] === 0);

/* ---- 6. Tiled map has one layer per panel layer. ---- */
var tmx = TileExport.makeTmx({
  seed: "s1", width: 2, height: 2, tileSize: 16, columns: 10,
  layers: expLayers
});
var tmxLayers = parseLayers(tmx);
check("tmx has 4 layers in panel order",
  tmxLayers.length === 4 &&
  attr(tmxLayers[0].tag, "name") === "Ground" &&
  attr(tmxLayers[1].tag, "name") === "Walls & Cliffs" &&
  attr(tmxLayers[2].tag, "name") === "Props" &&
  attr(tmxLayers[3].tag, "name") === "Upper");
check("tmx layer ids are 1 to 4 and nextlayerid is 5",
  tmxLayers.map(function (l) { return attr(l.tag, "id"); }).join(",") === "1,2,3,4" &&
  /\bnextlayerid="5"/.test(tmx));
check("tmx hidden Upper layer has visible=\"0\" and shown layers do not",
  attr(tmxLayers[3].tag, "visible") === "0" && attr(tmxLayers[0].tag, "visible") === null);
var g0 = parseCsv(tmxLayers[0].csv), e1 = parseCsv(tmxLayers[1].csv), p2 = parseCsv(tmxLayers[2].csv), u3 = parseCsv(tmxLayers[3].csv);
check("Ground layer gids are sheet index + 1, empty cell 0",
  sameArr(g0, [1, 2, 0, 5]));
check("Edges layer has its own tile with Tiled flip bits and 0 elsewhere",
  e1[0] === 0 && e1[1] === 0 && e1[3] === 0 && ((e1[2] | 0) === ((8 | 0x80000000) | 0)));
check("Props and Upper layers are all empty", p2.every(function (v) { return v === 0; }) && u3.every(function (v) { return v === 0; }));
check("tmx still carries width, height, tile size, seed and tileset",
  /\bwidth="2"/.test(tmx) && /\bheight="2"/.test(tmx) && /\btilewidth="16"/.test(tmx) &&
  tmx.indexOf('property name="seed" value="s1"') >= 0 && tmx.indexOf('<tileset firstgid="1" source="tileset.tsx"/>') >= 0);

/* ---- 7. buildExport with layers writes the zip and keeps cross-table.txt. ---- */
var png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
var built = TileExport.buildExport({
  seed: "s1", width: 2, height: 2, tileSize: 16, tileCount: 10, columns: 5,
  imageWidth: 80, imageHeight: 32, tiles: [0, 1, -1, 4], roles: [], flips: null,
  layers: expLayers, pngBytes: png, crossTable: "Edge ring\nTile table: x"
});
check("buildExport with layers lists map.tmx, tileset.tsx, tileset.png, cross-table.txt",
  built.files.join(",") === "map.tmx,tileset.tsx,tileset.png,cross-table.txt");
check("buildExport tmx has 4 layers and crossTable is kept",
  parseLayers(built.tmx).length === 4 && built.crossTable === "Edge ring\nTile table: x\n");

console.log("");
if (fail) { console.log(fail + " FAILED, " + pass + " passed"); process.exit(1); }
else console.log("ALL PASS (" + pass + " passed, 0 failed)");
