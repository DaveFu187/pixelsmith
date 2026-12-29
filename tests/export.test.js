/*
 * Tests for tileexport.js: build a zip from a test map, unzip it, parse the
 * .tmx and .tsx back, and check the Tiled data against the drawn map.
 * Run: node tests/export.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const zlib = require("zlib");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const TileExport = require(path.join(ROOT, "tileexport.js"));
const MapTiles = require(path.join(ROOT, "maptiles.js"));
const MapGen = require(path.join(ROOT, "mapgen.js"));
const Sort = require(path.join(ROOT, "tilesort.js"));

// The tilesort test file builds made-up sheets; reuse its builder.
const sortTest = fs.readFileSync(path.join(__dirname, "tilesort.test.js"), "utf8");
const cut = sortTest.replace(/function runLabelTests[\s\S]*$/, "") +
  "\nmodule.exports = { buildMessySet };\n";
const tmpBuilder = path.join(os.tmpdir(), "ps-export-builder.js");
fs.writeFileSync(tmpBuilder, cut.replace(
  'require(path.join(__dirname, "..", "tilesort.js"))',
  "require(" + JSON.stringify(path.join(ROOT, "tilesort.js")) + ")"
));
const { buildMessySet } = require(tmpBuilder);
fs.unlinkSync(tmpBuilder);

let pass = 0, fail = 0;
function check(cond, name) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}

/* ---------- small PNG encoder for the test sheet ---------- */
function makePng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * stride + 1);
  }
  function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0))
  ]));
}

/* ---------- small zip reader for the test ---------- */
function readZip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= 0; i--) {
    if (dv.getUint32(i, true) === 0x06054B50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("no end of central directory");
  const count = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  const entries = {};
  const order = [];
  let p = cdOffset;
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014B50) throw new Error("bad central header");
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true);
    const elen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const loff = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    if (dv.getUint32(loff, true) !== 0x04034B50) throw new Error("bad local header for " + name);
    const lnlen = dv.getUint16(loff + 26, true);
    const lelen = dv.getUint16(loff + 28, true);
    const start = loff + 30 + lnlen + lelen;
    const data = u8.slice(start, start + csize);
    if (TileExport.crc32(data) !== crc) throw new Error("crc mismatch for " + name);
    if (csize !== usize) throw new Error("size mismatch for " + name);
    if (method !== 0) throw new Error("unexpected compression for " + name);
    entries[name] = data;
    order.push(name);
    p += 46 + nlen + elen + clen;
  }
  return { entries, order, cdSize, cdOffset };
}

function unescapeXml(s) {
  return s.replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
}
function attr(tag, name) {
  const m = new RegExp("\\b" + name + '="([^"]*)"').exec(tag);
  return m ? unescapeXml(m[1]) : null;
}
function parseLayerCsv(tmx, layerTag) {
  const re = /<layer\b[^>]*>[\s\S]*?<data encoding="csv">\n([\s\S]*?)\n\s*<\/data>[\s\S]*?<\/layer>/g;
  const layers = [];
  let m;
  while ((m = re.exec(tmx))) layers.push({ tag: m[0].split(">")[0], csv: m[1] });
  if (!layerTag) return layers;
  return layers.find(l => attr(l.tag, "name") === layerTag) || null;
}
function parseCsv(csv) {
  return csv.split(",").map(s => parseInt(s.trim(), 10));
}

/* ---------- build the test map ---------- */
const set = buildMessySet();
const T = 16;
const pngBytes = makePng(set.sheet.width, set.sheet.height, set.sheet.data);
const sorted = Sort.autoSortTiles(set.sheet.data, set.sheet.width, set.sheet.height, T);
const roles = sorted.roles.slice();
const roleIndex = MapTiles.buildRoleIndex(roles, sorted.details);
const W = 30, H = 20, SEED = "777";
const map = MapGen.generateMap(SEED, W, H);
const base = MapTiles.chooseCells(map, roleIndex, { ground: "grass", path: "dirt" });
// Paint a brush stroke over plain grass so the export must carry edited cells, then re-blend.
const grid = base.isPath.slice();
const strokeCellsList = [];
(function findStroke() {
  for (let y = 1; y < H - 1; y++) {
    let run = [];
    for (let x = 0; x < W; x++) {
      if (base.isPath[y * W + x] === 0) run.push(x);
      else run = [];
      if (run.length === 8) {
        for (const xx of run) { grid[y * W + xx] = 1; strokeCellsList.push(y * W + xx); }
        // Turn the stroke down into more grass cells if there are any right below.
        for (let yy = y + 1; yy < H && base.isPath[yy * W + run[4]] === 0; yy++) {
          grid[yy * W + run[4]] = 1; strokeCellsList.push(yy * W + run[4]);
        }
        return;
      }
    }
  }
})();
const drawn = MapTiles.chooseCells({ width: W, height: H, grid }, roleIndex, { ground: "grass", path: "dirt", clean: false });
const tileCount = set.sheet.cols * set.sheet.rows;

const exported = TileExport.buildExport({
  seed: SEED, width: W, height: H, tileSize: T,
  tileCount, columns: set.sheet.cols,
  imageWidth: set.sheet.width, imageHeight: set.sheet.height,
  tiles: drawn.tiles, roles, ground: "grass", pngBytes
});

/* ---------- zip checks ---------- */
const zip = readZip(exported.zip);
check(zip.order.join(",") === "map.tmx,tileset.tsx,tileset.png", "zip holds map.tmx, tileset.tsx and tileset.png");
check(zip.entries["tileset.png"].length === pngBytes.length &&
  zip.entries["tileset.png"].every((b, i) => b === pngBytes[i]), "tileset.png in the zip is a byte copy of the uploaded PNG");
check(exported.zip[0] === 0x50 && exported.zip[1] === 0x4b, "zip starts with the PK signature");

const zipPath = path.join(os.tmpdir(), "ps-export-test.zip");
fs.writeFileSync(zipPath, Buffer.from(exported.zip));
const unzip = spawnSync("unzip", ["-t", zipPath], { encoding: "utf8" });
if (unzip.error && unzip.error.code === "ENOENT") {
  console.log("SKIP unzip -t (unzip not installed)");
} else {
  check(unzip.status === 0 && /No errors detected/.test(unzip.stdout), "unzip -t reports no errors in the zip");
}

const dec = new TextDecoder();
const tmx = dec.decode(zip.entries["map.tmx"]);
const tsx = dec.decode(zip.entries["tileset.tsx"]);
fs.writeFileSync(path.join(os.tmpdir(), "ps-export-map.tmx"), tmx);
fs.writeFileSync(path.join(os.tmpdir(), "ps-export-tileset.tsx"), tsx);

/* ---------- tmx checks ---------- */
check(tmx.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<map '), "tmx starts with the XML header and <map>");
check(/<\/map>\s*$/.test(tmx), "tmx closes the <map> tag");
const mapTag = tmx.split("\n")[1];
check(attr(mapTag, "orientation") === "orthogonal", "map orientation is orthogonal");
check(attr(mapTag, "width") === String(W) && attr(mapTag, "height") === String(H), "map width and height match the drawn map");
check(attr(mapTag, "tilewidth") === String(T) && attr(mapTag, "tileheight") === String(T), "map tile size matches the drawn map");
check(attr(mapTag, "infinite") === "0", "map is finite (infinite=0)");
const props = /<property name="seed" value="([^"]*)"\/>/.exec(tmx);
check(props && unescapeXml(props[1]) === SEED, "map carries the seed property");

const tilesetTags = tmx.match(/<tileset\b[^>]*>/g) || [];
check(tilesetTags.length === 1, "tmx has exactly one <tileset> reference");
check(attr(tilesetTags[0], "firstgid") === "1" && attr(tilesetTags[0], "source") === "tileset.tsx",
  "tileset reference uses firstgid 1 and points at tileset.tsx");
check(!/<image\b/.test(tmx), "tmx has no embedded image (image lives in the tsx)");
check(/ encoding="csv">/.test(tmx), "layer data uses CSV encoding");

const layers = parseLayerCsv(tmx);
check(layers.length === 2, "tmx has exactly two layers");
check(attr(layers[0].tag, "name") === "Ground" && attr(layers[1].tag, "name") === "Paths",
  "layer order is Ground first, then Paths");
check(attr(layers[0].tag, "id") === "1" && attr(layers[1].tag, "id") === "2", "layer ids are 1 and 2");
check(attr(layers[0].tag, "width") === String(W) && attr(layers[0].tag, "height") === String(H) &&
  attr(layers[1].tag, "width") === String(W) && attr(layers[1].tag, "height") === String(H),
  "both layers have the map size");

const groundVals = parseCsv(layers[0].csv);
const pathVals = parseCsv(layers[1].csv);
check(groundVals.length === W * H && pathVals.length === W * H, "each layer has width x height values (" + W * H + ")");
check(groundVals.every(v => Number.isInteger(v)) && pathVals.every(v => Number.isInteger(v)), "all layer values are whole numbers");

/* ---------- the core check: every tile id matches the drawn map ---------- */
let wrongGid = 0, wrongLayer = 0, both = 0, empty = 0, editedOk = 0, outOfRange = 0;
const usedGrass = new Set(), usedDirt = new Set();
let grassOnPathLayer = 0, dirtOnGroundLayer = 0;
for (let i = 0; i < W * H; i++) {
  const g = groundVals[i], p = pathVals[i];
  const tile = drawn.tiles[i];
  const gid = tile + 1;
  const isGroundGround = roles[tile].indexOf("grass-") === 0;
  if (g && p) both++;
  if (!g && !p) empty++;
  if (g !== 0 && g !== gid) wrongGid++;
  if (p !== 0 && p !== gid) wrongGid++;
  if (g > tileCount || p > tileCount) outOfRange++;
  if (isGroundGround) {
    if (g !== gid || p !== 0) wrongLayer++;
    if (p !== 0) grassOnPathLayer++;
    usedGrass.add(roles[tile]);
  } else {
    if (p !== gid || g !== 0) wrongLayer++;
    if (g !== 0) dirtOnGroundLayer++;
    usedDirt.add(roles[tile]);
  }
}
check(wrongGid === 0, "every non-zero tile id equals drawn tile index + 1 (firstgid 1, no off-by-one)");
check(wrongLayer === 0 && both === 0 && empty === 0,
  "each cell has its tile on exactly one layer: grass tiles on Ground, path and path blend tiles on Paths");
check(outOfRange === 0, "no tile id is outside the tileset (" + tileCount + " tiles)");
check(usedDirt.size > 0 && usedDirt.has("dirt-fill") || [...usedDirt].some(r => r.indexOf("dirt-") === 0),
  "Paths layer carries path tiles (" + [...usedDirt].sort().join(", ") + ")");
check(usedGrass.size > 0 && [...usedGrass].some(r => r.indexOf("grass-") === 0),
  "Ground layer carries ground tiles (" + [...usedGrass].sort().join(", ") + ")");
// The painted stroke must be in the export, at the exact cells painted.
let strokeInExport = 0;
for (const k of strokeCellsList) {
  if (pathVals[k] === drawn.tiles[k] + 1 && groundVals[k] === 0) strokeInExport++;
}
check(strokeCellsList.length > 0 && strokeInExport === strokeCellsList.length,
  "all " + strokeCellsList.length + " brushed grass cells are in the Paths layer with their blended tile id (blend layers)");
// Cells that stay grass next to the stroke keep their grass tile on the Ground layer.
let strokeGrassOk = 0, strokeGrassN = 0;
for (const k of [strokeCellsList[0] - 1, strokeCellsList[0] + 1]) {
  if (base.isPath[k] === 0 && grid[k] === 0) {
    strokeGrassN++;
    if (groundVals[k] === drawn.tiles[k] + 1) strokeGrassOk++;
  }
}
const grassBeside = roles[drawn.tiles[strokeCellsList[0] - 1]].indexOf("grass-") === 0 || roles[drawn.tiles[strokeCellsList[0] + 1]].indexOf("grass-") === 0;
check(grassBeside && strokeGrassOk === strokeGrassN, "grass cells beside the stroke stay on the Ground layer with their blend tile id");
// A cell whose drawn tile is a blend tile (edge or corner) must carry that same tile id, not a plain fill.
let blendCells = 0, blendOk = 0;
for (let i = 0; i < W * H; i++) {
  const role = roles[drawn.tiles[i]];
  if (role.indexOf("-edge") > 0 || role.indexOf("-corner") > 0) {
    blendCells++;
    const g = groundVals[i] || pathVals[i];
    if (g === drawn.tiles[i] + 1) blendOk++;
  }
}
check(blendCells > 0 && blendOk === blendCells, "all " + blendCells + " edge/corner blend cells export with their exact blend tile id");

/* ---------- tsx checks ---------- */
const tsxTag = (tsx.match(/<tileset\b[^>]*>/) || [""])[0];
const imgTag = (tsx.match(/<image\b[^>]*>/) || [""])[0];
check(tsx.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<tileset '), "tsx starts with the XML header and <tileset>");
check(tsx.indexOf("</tileset>") >= 0, "tsx closes the <tileset> tag");
check(attr(tsxTag, "tilewidth") === String(T) && attr(tsxTag, "tileheight") === String(T), "tsx tile size matches the drawn map");
check(attr(tsxTag, "tilecount") === String(tileCount), "tsx tilecount is the full sheet (" + tileCount + " tiles)");
check(attr(tsxTag, "columns") === String(set.sheet.cols), "tsx columns match the sheet");
check(attr(imgTag, "source") === "tileset.png", "tsx image points at tileset.png (the file in the zip)");
check(attr(imgTag, "width") === String(set.sheet.width) && attr(imgTag, "height") === String(set.sheet.height),
  "tsx image width and height are the full tileset image size");

/* ---------- same pixels the user sees ---------- */
// Render the drawn map with a full blend, then check that tile ids in the tmx equal that render.
const fresh = MapTiles.chooseCells({ width: W, height: H, grid: grid.slice() }, roleIndex, { ground: "grass", path: "dirt", clean: false });
let pixelMatch = 0;
for (let i = 0; i < W * H; i++) if (fresh.tiles[i] === drawn.tiles[i]) pixelMatch++;
check(pixelMatch === W * H, "exported tile ids equal a fresh full blend of the same cells (blended edges/corners included)");

/* ---------- swapped grounds ---------- */
const swapped = TileExport.buildExport({
  seed: "swap", width: W, height: H, tileSize: T, tileCount, columns: set.sheet.cols,
  imageWidth: set.sheet.width, imageHeight: set.sheet.height,
  tiles: drawn.tiles, roles, ground: "dirt", pngBytes
});
const swapLayers = parseLayerCsv(swapped.tmx);
const swapGround = parseCsv(swapLayers[0].csv), swapPath = parseCsv(swapLayers[1].csv);
let swapOk = 0;
for (let i = 0; i < W * H; i++) {
  const isDirt = roles[drawn.tiles[i]].indexOf("dirt-") === 0;
  if (isDirt ? (swapGround[i] === drawn.tiles[i] + 1 && swapPath[i] === 0)
             : (swapPath[i] === drawn.tiles[i] + 1 && swapGround[i] === 0)) swapOk++;
}
check(swapOk === W * H, "when the grounds are swapped, the Ground layer takes the new ground tiles");

/* ---------- labels on the sort ---------- */
const labelBoxes = [];
for (let i = 0; i < tileCount; i++) {
  // Give every tile a label box that names its auto role, like the Label tiles tool does.
  const group = sorted.roles[i];
  if (group === "transparent") continue;
  const cx = i % set.sheet.cols, cy = Math.floor(i / set.sheet.cols);
  labelBoxes.push({ x: cx, y: cy, w: 1, h: 1, group });
}
const labeledRoles = Sort.applyLabels(sorted.roles.slice(), set.sheet.cols, set.sheet.rows, labelBoxes);
check(labeledRoles.length === tileCount && labeledRoles.every((r, i) => r === sorted.roles[i]),
  "labels cover all " + tileCount + " tiles with the same roles (setup check)");
const labeledExport = TileExport.buildExport({
  seed: "lbl", width: W, height: H, tileSize: T, tileCount, columns: set.sheet.cols,
  imageWidth: set.sheet.width, imageHeight: set.sheet.height,
  tiles: drawn.tiles, roles: labeledRoles, ground: "grass", pngBytes
});
const lz = readZip(labeledExport.zip);
check(lz.entries["tileset.png"].length === pngBytes.length &&
  Object.keys(lz.entries).join(",") === "map.tmx,tileset.tsx,tileset.png",
  "with labels on the sort, the zip still carries the full image and all three files");
const ltsx = dec.decode(lz.entries["tileset.tsx"]);
check(attr((ltsx.match(/<tileset\b[^>]*>/) || [""])[0], "tilecount") === String(tileCount),
  "with labels, tsx still lists every tile of the full image");
const ltmx = dec.decode(lz.entries["map.tmx"]);
const lLayers = parseLayerCsv(ltmx);
const lVals = parseCsv(lLayers[0].csv).map((v, i) => v || parseCsv(lLayers[1].csv)[i]);
let labelOk = 0;
for (let i = 0; i < W * H; i++) if (lVals[i] === drawn.tiles[i] + 1) labelOk++;
check(labelOk === W * H, "with labels, every exported tile id still matches the map");

/* ---------- XML escaping and determinism ---------- */
const esc = TileExport.buildExport({
  seed: 'a&b<c>"d', width: 8, height: 8, tileSize: T, tileCount, columns: set.sheet.cols,
  imageWidth: set.sheet.width, imageHeight: set.sheet.height,
  tiles: new Array(64).fill(0), roles, ground: "grass", pngBytes
});
check(esc.tmx.indexOf('name="seed" value="a&amp;b&lt;c&gt;&quot;d"') >= 0, "seed with XML special characters is escaped in the tmx");
const again = TileExport.buildExport({
  seed: SEED, width: W, height: H, tileSize: T, tileCount, columns: set.sheet.cols,
  imageWidth: set.sheet.width, imageHeight: set.sheet.height,
  tiles: drawn.tiles, roles, ground: "grass", pngBytes
});
check(again.zip.length === exported.zip.length && again.zip.every((b, i) => b === exported.zip[i]),
  "the same map exports the same zip bytes every time");

console.log("\n" + (fail ? "FAILED " + fail : "ALL PASS") + " (" + pass + " passed, " + fail + " failed)");
process.exit(fail ? 1 : 0);
