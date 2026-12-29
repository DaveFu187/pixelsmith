/*
 * Node test for cli.js. No browser.
 * Run: node tests/cli.test.js
 *
 * Builds a small tileset PNG, runs "sort" and "map" with the CLI, opens the
 * zip files, and checks the .tmx layers, tile counts and tileset image.
 * Also checks that bad options and missing files fail with an error.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const CLI = path.join(ROOT, "cli.js");
const TileExport = require(path.join(ROOT, "tileexport.js"));
const Core = require(path.join(ROOT, "spritecore.js"));

// The tilesort test file builds a messy sheet; reuse its builder.
const sortTest = fs.readFileSync(path.join(__dirname, "tilesort.test.js"), "utf8");
const cut = sortTest.replace(/function runLabelTests[\s\S]*$/, "") +
  "\nmodule.exports = { buildMessySet };\n";
const tmpBuilder = path.join(os.tmpdir(), "ps-cli-builder.js");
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

function runCli(args) {
  return spawnSync(process.execPath, [CLI].concat(args), { encoding: "utf8" });
}

function unescapeXml(s) {
  return s.replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
}
function attr(tag, name) {
  const m = new RegExp("\\b" + name + '="([^"]*)"').exec(tag);
  return m ? unescapeXml(m[1]) : null;
}

/* ---------- small zip reader ---------- */
function readZip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= 0; i--) {
    if (dv.getUint32(i, true) === 0x06054B50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("no end of central directory");
  const count = dv.getUint16(eocd + 10, true);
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
    if (method !== 0) throw new Error("unexpected compression for " + name);
    entries[name] = data;
    order.push(name);
    p += 46 + nlen + elen + clen;
  }
  return { entries, order };
}

/* ---------- build the test tileset ---------- */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ps-cli-"));
const set = buildMessySet();
const sheet = set.sheet;
const TILE = 16;
const artPath = path.join(dir, "art.png");
const artBytes = Buffer.from(Core.formatPng(sheet.data, sheet.width, sheet.height));
fs.writeFileSync(artPath, artBytes);

/* ---------- sort command ---------- */
const sortPath = path.join(dir, "sort.json");
let res = runCli(["sort", "--tileset", artPath, "--out", sortPath]);
check(res.status === 0, "sort exits 0");
check(fs.existsSync(sortPath), "sort writes sort.json");
let sortObj = null;
try { sortObj = JSON.parse(fs.readFileSync(sortPath, "utf8")); } catch (e) { sortObj = null; }
check(!!sortObj && sortObj.tileSize === TILE, "sort.json has the detected tile size 16 px");
check(!!sortObj && sortObj.columns === sheet.width / TILE && sortObj.rows === sheet.height / TILE,
  "sort.json has the right column and row count (" + (sheet.width / TILE) + " x " + (sheet.height / TILE) + ")");
const tileCount = (sheet.width / TILE) * (sheet.height / TILE);
check(!!sortObj && Array.isArray(sortObj.roles) && sortObj.roles.length === tileCount,
  "sort.json holds one role per tile (" + tileCount + " roles)");
const allowed = ["grass-fill", "grass-edge", "grass-corner", "dirt-fill", "dirt-edge", "dirt-corner", "transparent"];
check(!!sortObj && sortObj.roles.every(r => allowed.indexOf(r) !== -1), "every role is one of the 7 group names");
check(!!sortObj && sortObj.roles.indexOf("grass-fill") !== -1 && sortObj.roles.indexOf("dirt-fill") !== -1 &&
  sortObj.roles.indexOf("grass-edge") !== -1 && sortObj.roles.indexOf("dirt-corner") !== -1,
  "auto sort finds grass and dirt fill, edge and corner tiles");

/* ---------- map command: 3 runs into out/ ---------- */
const outDir = path.join(dir, "out");
res = runCli(["map", "--tileset", artPath, "--seed", "777", "--cols", "100", "--rows", "60", "--runs", "3", "--out", outDir]);
check(res.status === 0, "map exits 0");
const expectedNames = ["pixelsmith-run1-777-1.zip", "pixelsmith-run2-777-2.zip", "pixelsmith-run3-777-3.zip"];
const gotNames = fs.existsSync(outDir) ? fs.readdirSync(outDir).sort() : [];
check(expectedNames.every(n => gotNames.indexOf(n) !== -1) && gotNames.length === 3,
  "map writes 3 zips, one per run: " + expectedNames.join(", "));

const W = 100, H = 60;
const seeds = ["777-1", "777-2", "777-3"];
let zipBytes = [];
for (let r = 0; r < expectedNames.length; r++) {
  const file = path.join(outDir, expectedNames[r]);
  let zip = null;
  try { zip = readZip(new Uint8Array(fs.readFileSync(file))); } catch (e) { zip = null; }
  check(!!zip, expectedNames[r] + " is a readable zip");
  if (!zip) continue;
  zipBytes.push(fs.readFileSync(file));
  check(zip.order.join(",") === "map.tmx,tileset.tsx,tileset.png", "run " + (r + 1) + " zip holds map.tmx, tileset.tsx, tileset.png");
  check(zip.entries["tileset.png"].length === artBytes.length &&
    Buffer.from(zip.entries["tileset.png"]).equals(artBytes), "run " + (r + 1) + " tileset.png is a byte copy of the input PNG");

  const dec = new TextDecoder();
  const tmx = dec.decode(zip.entries["map.tmx"]);
  const tsx = dec.decode(zip.entries["tileset.tsx"]);
  const mapTag = (tmx.match(/<map\b[^>]*>/) || [""])[0];
  check(attr(mapTag, "width") === String(W) && attr(mapTag, "height") === String(H) &&
    attr(mapTag, "tilewidth") === String(TILE) && attr(mapTag, "tileheight") === String(TILE),
    "run " + (r + 1) + " tmx is " + W + " x " + H + " tiles of " + TILE + " px");
  const seedProp = /<property name="seed" value="([^"]*)"\/>/.exec(tmx);
  check(!!seedProp && unescapeXml(seedProp[1]) === seeds[r], "run " + (r + 1) + " tmx has seed " + seeds[r]);

  const layerRe = /<layer\b[^>]*>[\s\S]*?<data encoding="csv">\n([\s\S]*?)\n\s*<\/data>[\s\S]*?<\/layer>/g;
  const layers = [];
  let m;
  while ((m = layerRe.exec(tmx))) layers.push({ tag: m[0].split(">")[0], csv: m[1] });
  check(layers.length === 2, "run " + (r + 1) + " tmx has exactly two layers");
  check(layers.length === 2 && attr(layers[0].tag, "name") === "Ground" && attr(layers[1].tag, "name") === "Paths",
    "run " + (r + 1) + " layer names are Ground and Paths, in that order");
  const groundVals = layers.length ? layers[0].csv.split(",").map(s => parseInt(s.trim(), 10)) : [];
  const pathVals = layers.length ? layers[1].csv.split(",").map(s => parseInt(s.trim(), 10)) : [];
  check(groundVals.length === W * H && pathVals.length === W * H,
    "run " + (r + 1) + " each layer has " + (W * H) + " tile values");
  check(groundVals.every(v => Number.isInteger(v) && v >= 0 && v <= tileCount) &&
    pathVals.every(v => Number.isInteger(v) && v >= 0 && v <= tileCount),
    "run " + (r + 1) + " every tile id is in range 0.." + tileCount);
  let oneLayer = 0, both = 0, empty = 0, groundUsed = 0, pathUsed = 0;
  for (let i = 0; i < W * H; i++) {
    const g = groundVals[i], p = pathVals[i];
    if (g && p) both++;
    if (!g && !p) empty++;
    if ((g !== 0) !== (p !== 0)) oneLayer++;
    if (g) groundUsed++;
    if (p) pathUsed++;
  }
  check(oneLayer === W * H && both === 0 && empty === 0,
    "run " + (r + 1) + " every cell has its tile on exactly one layer");
  check(groundUsed > 0 && pathUsed > 0, "run " + (r + 1) + " both Ground and Paths layers carry tiles (" + groundUsed + " / " + pathUsed + ")");

  const tsxTag = (tsx.match(/<tileset\b[^>]*>/) || [""])[0];
  const imgTag = (tsx.match(/<image\b[^>]*>/) || [""])[0];
  check(attr(tsxTag, "tilecount") === String(tileCount) && attr(tsxTag, "columns") === String(sheet.width / TILE),
    "run " + (r + 1) + " tsx lists " + tileCount + " tiles in " + (sheet.width / TILE) + " columns");
  check(attr(imgTag, "source") === "tileset.png" &&
    attr(imgTag, "width") === String(sheet.width) && attr(imgTag, "height") === String(sheet.height),
    "run " + (r + 1) + " tsx image points at tileset.png with the tileset size");
}

/* ---------- one run, then map with --sort sort.json ---------- */
const outOne = path.join(dir, "out-one");
res = runCli(["map", "--tileset", artPath, "--seed", "777", "--cols", "100", "--rows", "60", "--out", outOne]);
const oneZip = path.join(outOne, "pixelsmith-run1-777.zip");
check(res.status === 0 && fs.existsSync(oneZip), "map with 1 run writes pixelsmith-run1-777.zip (seed 777, no -1 suffix)");
const oneBytes = fs.existsSync(oneZip) ? fs.readFileSync(oneZip) : null;
const outDir2 = path.join(dir, "out-sort");
res = runCli(["map", "--tileset", artPath, "--seed", "777", "--cols", "100", "--rows", "60", "--runs", "1", "--sort", sortPath, "--out", outDir2]);
check(res.status === 0, "map with --sort exits 0");
const sortedZip = path.join(outDir2, "pixelsmith-run1-777.zip");
check(!!oneBytes && fs.existsSync(sortedZip) && fs.readFileSync(sortedZip).equals(oneBytes),
  "map with --sort sort.json gives the same zip as the auto sort");

/* ---------- a changed sort file changes the map ---------- */
const changed = JSON.parse(fs.readFileSync(sortPath, "utf8"));
for (let i = 0; i < changed.roles.length; i++) {
  if (changed.roles[i] === "dirt-fill") changed.roles[i] = "dirt-edge";
  else if (changed.roles[i] === "dirt-edge") changed.roles[i] = "dirt-fill";
}
const changedPath = path.join(dir, "sort-changed.json");
fs.writeFileSync(changedPath, JSON.stringify(changed));
const outDir3 = path.join(dir, "out-changed");
res = runCli(["map", "--tileset", artPath, "--seed", "777", "--cols", "100", "--rows", "60", "--sort", changedPath, "--out", outDir3]);
const changedZip = path.join(outDir3, "pixelsmith-run1-777.zip");
check(res.status === 0 && !!oneBytes && fs.existsSync(changedZip) && !fs.readFileSync(changedZip).equals(oneBytes),
  "map uses the roles from --sort: a changed sort file gives a different map zip");

/* ---------- bad input and errors ---------- */
res = runCli(["map", "--tileset", path.join(dir, "missing.png"), "--out", path.join(dir, "e1")]);
check(res.status !== 0 && /not found/.test(res.stderr) && res.stderr.indexOf("missing.png") !== -1,
  "missing tileset file: exits non-zero and names the file");
res = runCli(["map", "--tileset", artPath, "--out", path.join(dir, "e2"), "--bogus", "1"]);
check(res.status !== 0 && /Unknown option/.test(res.stderr) && /--bogus/.test(res.stderr),
  "unknown option: exits non-zero and names the option");
res = runCli(["map", "--tileset", artPath]);
check(res.status !== 0 && /--out/.test(res.stderr), "missing --out: exits non-zero and names the option");
res = runCli(["map", "--tileset", artPath, "--out", path.join(dir, "e3"), "--runs", "9"]);
check(res.status !== 0 && /--runs/.test(res.stderr), "bad --runs value: exits non-zero and names the option");
res = runCli(["map", "--tileset", artPath, "--out", path.join(dir, "e4"), "--cols", "abc"]);
check(res.status !== 0 && /--cols/.test(res.stderr), "bad --cols value: exits non-zero and names the option");
res = runCli(["map", "--tileset", artPath, "--out", path.join(dir, "e5"), "--ground", "sand"]);
check(res.status !== 0 && /--ground/.test(res.stderr), "bad --ground value: exits non-zero and names the option");
res = runCli(["map", "--tileset", artPath, "--out", path.join(dir, "e6"), "--tile-size", "7"]);
check(res.status !== 0 && /--tile-size|tile size/.test(res.stderr), "tile size that does not fit the image: exits non-zero with a clear error");
res = runCli(["map", "--tileset", artPath, "--out", path.join(dir, "e7"), "--sort", path.join(dir, "nope.json")]);
check(res.status !== 0 && /not found/.test(res.stderr) && /nope\.json/.test(res.stderr),
  "missing sort file: exits non-zero and names the file");
const badSort = path.join(dir, "bad-sort.json");
fs.writeFileSync(badSort, JSON.stringify({ roles: ["grass-fill", "not-a-role"] }));
res = runCli(["map", "--tileset", artPath, "--out", path.join(dir, "e8"), "--sort", badSort]);
check(res.status !== 0 && /roles/.test(res.stderr) && /tileset has \d+ tiles/.test(res.stderr),
  "sort file with too few roles: exits non-zero and says how many tiles the tileset has");
const badRole = path.join(dir, "bad-role.json");
const badRoles = [];
for (let i = 0; i < tileCount; i++) badRoles.push(i === 1 ? "not-a-role" : "grass-fill");
fs.writeFileSync(badRole, JSON.stringify({ roles: badRoles }));
res = runCli(["map", "--tileset", artPath, "--out", path.join(dir, "e9"), "--sort", badRole]);
check(res.status !== 0 && /unknown role/.test(res.stderr) && /not-a-role/.test(res.stderr),
  "sort file with an unknown role: exits non-zero and names the role and tile");
const notPng = path.join(dir, "notes.txt");
fs.writeFileSync(notPng, "this is not an image\n");
res = runCli(["sort", "--tileset", notPng, "--out", path.join(dir, "x.json")]);
check(res.status !== 0 && /PNG/.test(res.stderr), "non-PNG tileset file: exits non-zero with a clear error");
res = runCli(["sort", "--tileset", path.join(dir, "missing.png"), "--out", path.join(dir, "x.json")]);
check(res.status !== 0 && /not found/.test(res.stderr), "sort with a missing tileset: exits non-zero and names the file");
res = runCli(["dance"]);
check(res.status !== 0 && /Unknown command/.test(res.stderr), "unknown command: exits non-zero with a clear error");
res = runCli(["--help"]);
check(res.status === 0 && /node cli\.js map/.test(res.stdout) && /node cli\.js sort/.test(res.stdout),
  "--help exits 0 and shows both commands");

fs.rmSync(dir, { recursive: true, force: true });

console.log("\n" + (fail ? "FAILED " + fail : "ALL PASS") + " (" + pass + " passed, " + fail + " failed)");
process.exit(fail ? 1 : 0);
