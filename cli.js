#!/usr/bin/env node
/*
 * PixelSmith command line tool. Node only, no browser.
 * All the rules live in the core files:
 *   tilesort.js   tile size detection and tile sorting
 *   mapgen.js     seeded map generator
 *   maptiles.js   tile choice for every map cell (edges and corners)
 *   tileexport.js Tiled export (map.tmx, tileset.tsx, tileset.png in a zip)
 *
 * Commands:
 *   node cli.js sort --tileset art.png --out sort.json
 *   node cli.js map  --tileset art.png --seed 777 --cols 100 --rows 60 --runs 3 --out out/
 *
 * Run "node cli.js --help" for all options.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const MapGen = require(path.join(__dirname, "mapgen.js"));
const Sort = require(path.join(__dirname, "tilesort.js"));
const MapTiles = require(path.join(__dirname, "maptiles.js"));
const TileExport = require(path.join(__dirname, "tileexport.js"));

const USAGE = [
  "PixelSmith command line tool",
  "",
  "Usage:",
  "  node cli.js sort --tileset <art.png> --out <sort.json> [--tile-size <px>]",
  "  node cli.js map  --tileset <art.png> --out <dir> [--seed <text>] [--cols <n>] [--rows <n>]",
  "                   [--runs <1-5>] [--sort <sort.json>] [--tile-size <px>]",
  "                   [--ground grass|dirt] [--path grass|dirt]",
  "",
  "Commands:",
  "  sort  Auto sort the tileset and write the role mapping to a JSON file.",
  "  map   Generate maps and write one Tiled zip per run (map.tmx, tileset.tsx, tileset.png).",
  "",
  "Options:",
  "  --tileset <file>  Tileset PNG (required).",
  "  --out <path>      Output file for sort, output folder for map (required).",
  "  --tile-size <px>  Tile size in pixels. Default: detected from the image.",
  "  --sort <file>     Use the roles from a sort file instead of a new auto sort.",
  "  --seed <text>     Map seed (default: 1). With 2 or more runs, run N uses <seed>-N.",
  "  --cols <n>        Map width in tiles, 8 to 200 (default: 40).",
  "  --rows <n>        Map height in tiles, 8 to 200 (default: 30).",
  "  --runs <n>        Number of maps, 1 to 5 (default: 1).",
  "  --ground <g>      Ground tiles: grass or dirt (default: grass).",
  "  --path <g>        Path tiles: grass or dirt (default: dirt).",
  "",
  "The same tileset and options always give the same files.",
  "On a bad option or a missing file the tool prints an error and exits with code 1."
].join("\n");

function fail(message) {
  console.error("Error: " + message);
  process.exit(1);
}

function addAllowed(allowed, extra) {
  return allowed.concat(extra || []);
}

function parseOptions(args, allowed, command) {
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.slice(0, 2) !== "--") {
      fail('Unexpected argument "' + arg + '" for command "' + command + '".');
    }
    const name = arg.slice(2);
    if (allowed.indexOf(name) === -1) {
      fail('Unknown option "--' + name + '" for command "' + command + '". Allowed options: ' +
        allowed.map(function (n) { return "--" + n; }).join(", ") + ".");
    }
    if (i + 1 >= args.length || args[i + 1].slice(0, 2) === "--") {
      fail('Option "--' + name + '" needs a value.');
    }
    opts[name] = args[++i];
  }
  return opts;
}

function parseWholeNumber(name, text, lo, hi) {
  if (!/^-?\d+$/.test(String(text))) {
    fail('Option "--' + name + '" must be a whole number, got "' + text + '".');
  }
  const n = parseInt(text, 10);
  if (n < lo || n > hi) {
    fail('Option "--' + name + '" must be from ' + lo + " to " + hi + ', got "' + text + '".');
  }
  return n;
}

/* ---------- PNG reader (8-bit and common PNG forms, no interlace) ---------- */

function decodePng(bytes) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 8) throw new Error("file is too short to be a PNG");
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== sig[i]) throw new Error("not a PNG file (bad signature)");
  }
  let p = 8, w = 0, h = 0, bitDepth = 0, colorType = 0, interlace = 0;
  let palette = null, trns = null;
  const idat = [];
  while (p + 8 <= bytes.length) {
    const len = bytes.readUInt32BE(p);
    const type = bytes.toString("ascii", p + 4, p + 8);
    const start = p + 8;
    if (start + len + 4 > bytes.length) throw new Error("PNG file is cut off");
    const data = bytes.subarray(start, start + len);
    if (type === "IHDR") {
      if (len < 13) throw new Error("PNG size header is too short");
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[10] !== 0 || data[11] !== 0) throw new Error("unsupported PNG compression or filter method");
      interlace = data[12];
    } else if (type === "PLTE") {
      palette = Buffer.from(data);
    } else if (type === "tRNS") {
      trns = Buffer.from(data);
    } else if (type === "IDAT") {
      idat.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }
    p = start + len + 4;
  }
  if (!w || !h) throw new Error("PNG has no size header");
  if (interlace !== 0) throw new Error("interlaced PNG files are not supported; save the tileset without interlacing");
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error("unsupported PNG colour type " + colorType);
  if (colorType === 3 && !palette) throw new Error("PNG palette is missing");
  const greyLike = colorType === 0 || colorType === 3;
  if (greyLike ? [1, 2, 4, 8, 16].indexOf(bitDepth) === -1 : [8, 16].indexOf(bitDepth) === -1) {
    throw new Error("unsupported PNG bit depth " + bitDepth + " for colour type " + colorType);
  }
  if (!idat.length) throw new Error("PNG has no image data");
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat));
  } catch (err) {
    throw new Error("PNG image data is damaged (" + err.message + ")");
  }
  const bitsPerPixel = channels * bitDepth;
  const stride = Math.ceil(w * bitsPerPixel / 8);
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
  if (raw.length < (stride + 1) * h) throw new Error("PNG image data is too short");
  const out = Buffer.alloc(stride * h);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const rowStart = y * (stride + 1);
    const ft = raw[rowStart];
    const line = raw.subarray(rowStart + 1, rowStart + 1 + stride);
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (ft === 1) v += a;
      else if (ft === 2) v += b;
      else if (ft === 3) v += (a + b) >> 1;
      else if (ft === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
      } else if (ft !== 0) {
        throw new Error("bad PNG filter type " + ft + " on row " + y);
      }
      cur[x] = v & 255;
    }
    prev = cur;
  }

  function sample(cur, x, ch) {
    if (bitDepth === 8) return cur[x * channels + ch];
    if (bitDepth === 16) return cur[(x * channels + ch) * 2]; // high byte
    const bitPos = (x * channels + ch) * bitDepth;
    const shift = 8 - bitDepth - (bitPos & 7);
    return (cur[bitPos >> 3] >> shift) & ((1 << bitDepth) - 1);
  }
  function scale(v) {
    return bitDepth === 16 ? v : Math.round(v * 255 / ((1 << bitDepth) - 1));
  }

  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < w; x++) {
      const di = (y * w + x) * 4;
      let r = 0, g = 0, b = 0, a = 255;
      if (colorType === 0) {
        const v = sample(cur, x, 0);
        r = g = b = scale(v);
        if (trns && trns.length >= 2) {
          const key = bitDepth === 16 ? trns.readUInt16BE(0) >> 8 : trns.readUInt16BE(0);
          if (v === key) a = 0;
        }
      } else if (colorType === 2) {
        r = sample(cur, x, 0);
        g = sample(cur, x, 1);
        b = sample(cur, x, 2);
        if (trns && trns.length >= 6) {
          const kr = bitDepth === 16 ? trns.readUInt16BE(0) >> 8 : trns.readUInt16BE(0);
          const kg = bitDepth === 16 ? trns.readUInt16BE(2) >> 8 : trns.readUInt16BE(2);
          const kb = bitDepth === 16 ? trns.readUInt16BE(4) >> 8 : trns.readUInt16BE(4);
          if (r === kr && g === kg && b === kb) a = 0;
        }
      } else if (colorType === 3) {
        const idx = sample(cur, x, 0);
        if (idx * 3 + 2 >= palette.length) throw new Error("PNG palette index out of range");
        r = palette[idx * 3];
        g = palette[idx * 3 + 1];
        b = palette[idx * 3 + 2];
        if (trns && idx < trns.length) a = trns[idx];
      } else if (colorType === 4) {
        const v = sample(cur, x, 0);
        r = g = b = scale(v);
        a = scale(sample(cur, x, 1));
      } else {
        r = sample(cur, x, 0);
        g = sample(cur, x, 1);
        b = sample(cur, x, 2);
        a = sample(cur, x, 3);
      }
      rgba[di] = r;
      rgba[di + 1] = g;
      rgba[di + 2] = b;
      rgba[di + 3] = a;
    }
  }
  return { width: w, height: h, data: rgba };
}

/* ---------- file helpers ---------- */

function readTileset(file) {
  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch (err) {
    if (err.code === "ENOENT") fail("tileset file not found: " + file);
    if (err.code === "EISDIR") fail("tileset path is a folder, not a PNG file: " + file);
    fail("cannot read tileset " + file + ": " + err.message);
  }
  let png;
  try {
    png = decodePng(bytes);
  } catch (err) {
    fail("cannot use " + file + " as a tileset image: " + err.message);
  }
  return { bytes: new Uint8Array(bytes), png: png };
}

function writeOut(file, data) {
  try {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, data);
  } catch (err) {
    fail("cannot write " + file + ": " + err.message);
  }
}

function readJsonFile(file, what) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") fail(what + " not found: " + file);
    if (err.code === "EISDIR") fail(what + " path is a folder, not a JSON file: " + file);
    fail("cannot read " + what + " " + file + ": " + err.message);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    fail(what + " " + file + " is not valid JSON: " + err.message);
  }
}

function resolveTileSize(png, explicit) {
  let ts;
  if (explicit !== undefined) {
    ts = parseWholeNumber("tile-size", explicit, 1, Math.max(png.width, png.height));
    if (png.width % ts !== 0 || png.height % ts !== 0) {
      fail("tile size " + ts + " px does not fit the image (" + png.width + " x " + png.height + "); the image width and height must divide by it.");
    }
    return ts;
  }
  const candidates = Sort.detectTileSize(png.data, png.width, png.height);
  ts = Sort.pickTileSize(candidates, png.width, png.height);
  if (!ts || png.width % ts !== 0 || png.height % ts !== 0) {
    fail("could not find a tile size for the image (" + png.width + " x " + png.height + "); pass one with --tile-size.");
  }
  return ts;
}

function checkSortFile(obj, file, tileCount, cols, rows) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    fail("sort file " + file + " must hold a JSON object with a roles list.");
  }
  if (!Array.isArray(obj.roles)) {
    fail("sort file " + file + " has no roles list; make one with: node cli.js sort --tileset <file.png> --out <file.json>.");
  }
  if (obj.roles.length !== tileCount) {
    fail("sort file " + file + " has " + obj.roles.length + " roles, but the tileset has " + tileCount + " tiles (" + cols + " x " + rows + ").");
  }
  for (let i = 0; i < obj.roles.length; i++) {
    if (Sort.GROUP_IDS.indexOf(obj.roles[i]) === -1) {
      fail('sort file ' + file + ' has unknown role "' + obj.roles[i] + '" at tile ' + i + ". Allowed roles: " + Sort.GROUP_IDS.join(", ") + ".");
    }
  }
  return obj.roles;
}

/* ---------- sort command ---------- */

function cmdSort(opts) {
  if (!opts.tileset) fail('Missing required option "--tileset" for command "sort".');
  if (!opts.out) fail('Missing required option "--out" for command "sort".');
  const set = readTileset(opts.tileset);
  const png = set.png;
  const ts = resolveTileSize(png, opts["tile-size"]);
  const cols = png.width / ts;
  const rows = png.height / ts;
  const auto = Sort.autoSortTiles(png.data, png.width, png.height, ts);
  const result = {
    version: 1,
    tileSize: ts,
    columns: cols,
    rows: rows,
    tileCount: cols * rows,
    roles: auto.roles,
    labels: []
  };
  writeOut(opts.out, JSON.stringify(result, null, 2) + "\n");

  const counts = {};
  auto.roles.forEach(function (r) { counts[r] = (counts[r] || 0) + 1; });
  const summary = Sort.GROUP_IDS.filter(function (g) { return counts[g]; })
    .map(function (g) { return counts[g] + " " + g; }).join(", ");
  console.log("Wrote " + opts.out + ": " + cols + " x " + rows + " tiles of " + ts + " px (" + (cols * rows) + " tiles).");
  console.log("Roles: " + (summary || "none") + ".");
}

/* ---------- map command ---------- */

function cmdMap(opts) {
  if (!opts.tileset) fail('Missing required option "--tileset" for command "map".');
  if (!opts.out) fail('Missing required option "--out" for command "map".');
  const seed = opts.seed === undefined ? "1" : opts.seed;
  if (!String(seed).length) fail('Option "--seed" must not be empty.');
  const cols = opts.cols === undefined ? 40 : parseWholeNumber("cols", opts.cols, MapGen.MIN_SIDE, MapGen.MAX_SIDE);
  const rows = opts.rows === undefined ? 30 : parseWholeNumber("rows", opts.rows, MapGen.MIN_SIDE, MapGen.MAX_SIDE);
  const runs = opts.runs === undefined ? 1 : parseWholeNumber("runs", opts.runs, 1, 5);
  const ground = opts.ground === undefined ? "grass" : opts.ground;
  const pathGround = opts.path === undefined ? "dirt" : opts.path;
  if (ground !== "grass" && ground !== "dirt") fail('Option "--ground" must be "grass" or "dirt", got "' + ground + '".');
  if (pathGround !== "grass" && pathGround !== "dirt") fail('Option "--path" must be "grass" or "dirt", got "' + pathGround + '".');
  if (ground === pathGround) fail('Options "--ground" and "--path" must be different (one grass, one dirt), both are "' + ground + '".');

  let sortObj = null;
  if (opts.sort !== undefined) {
    sortObj = readJsonFile(opts.sort, "sort file");
  }

  const set = readTileset(opts.tileset);
  const png = set.png;

  let ts;
  let explicit = opts["tile-size"];
  if (explicit === undefined && sortObj && typeof sortObj === "object" && sortObj.tileSize !== undefined) {
    explicit = sortObj.tileSize;
  }
  ts = resolveTileSize(png, explicit === undefined ? undefined : String(explicit));
  if (sortObj && typeof sortObj === "object" && sortObj.tileSize !== undefined && Number(sortObj.tileSize) !== ts) {
    fail("sort file " + opts.sort + " has tile size " + sortObj.tileSize + " px, but the map uses " + ts + " px.");
  }
  const tileCols = png.width / ts;
  const tileRows = png.height / ts;
  const tileCount = tileCols * tileRows;

  const auto = Sort.autoSortTiles(png.data, png.width, png.height, ts);
  let roles = auto.roles.slice();
  if (sortObj) {
    const fileRoles = checkSortFile(sortObj, opts.sort, tileCount, tileCols, tileRows);
    roles = fileRoles.slice();
    if (Array.isArray(sortObj.labels) && sortObj.labels.length) {
      roles = Sort.applyLabels(roles, tileCols, tileRows, sortObj.labels);
    }
  }

  const roleIndex = MapTiles.buildRoleIndex(roles, auto.details);
  const notes = [];
  const seenNote = {};
  const written = [];

  try {
    fs.mkdirSync(opts.out, { recursive: true });
  } catch (err) {
    fail("cannot make output folder " + opts.out + ": " + err.message);
  }

  for (let r = 0; r < runs; r++) {
    const runSeed = runs === 1 ? seed : seed + "-" + (r + 1);
    const map = MapGen.generateMap(runSeed, cols, rows);
    const choice = MapTiles.chooseCells(map, roleIndex, { ground: ground, path: pathGround });
    choice.notes.forEach(function (note) {
      if (!seenNote[note]) { seenNote[note] = true; notes.push(note); }
    });
    let res;
    try {
      res = TileExport.buildExport({
        seed: runSeed,
        width: map.width,
        height: map.height,
        tileSize: ts,
        tileCount: tileCount,
        columns: tileCols,
        imageWidth: png.width,
        imageHeight: png.height,
        tiles: choice.tiles,
        roles: roles,
        ground: ground,
        pngBytes: set.bytes
      });
    } catch (err) {
      fail("export failed for run " + (r + 1) + ": " + err.message);
    }
    const safeSeed = String(runSeed).replace(/[^a-z0-9_-]+/gi, "_").replace(/^_+|_+$/g, "").slice(0, 24) || "map";
    const name = "pixelsmith-run" + (r + 1) + "-" + safeSeed + ".zip";
    const outFile = path.join(opts.out, name);
    writeOut(outFile, Buffer.from(res.zip));
    written.push(outFile);
    console.log("Wrote " + outFile + " (seed " + runSeed + "; map.tmx, tileset.tsx, tileset.png).");
  }

  console.log("Map: " + cols + " x " + rows + " tiles of " + ts + " px; ground: " + ground + ", path: " + pathGround +
    "; tiles: " + tileCount + " (" + tileCols + " x " + tileRows + "); " + (opts.sort ? "roles from " + opts.sort : "roles from auto sort") + ".");
  notes.forEach(function (note) { console.log("Note: " + note); });
  return written;
}

/* ---------- main ---------- */

function main(argv) {
  if (!argv.length) {
    console.error(USAGE);
    process.exit(1);
  }
  if (argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help") {
    console.log(USAGE);
    return;
  }
  const command = argv[0];
  const rest = argv.slice(1);
  if (command === "sort") {
    cmdSort(parseOptions(rest, ["tileset", "out", "tile-size"], "sort"));
  } else if (command === "map") {
    cmdMap(parseOptions(rest, ["tileset", "out", "seed", "cols", "rows", "runs", "sort", "tile-size", "ground", "path"], "map"));
  } else {
    fail('Unknown command "' + command + '". Use "sort" or "map". Run "node cli.js --help" for help.');
  }
}

if (require.main === module) {
  main(process.argv.slice(2));
}

module.exports = { decodePng: decodePng };
