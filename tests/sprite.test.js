/*
 * Tests for spritecore.js: PNG writer and patch copy/paste.
 * Builds a small sprite sheet, copies a face patch, pastes it on two frames,
 * undoes one paste, writes the PNG, decodes it with zlib and compares pixels.
 * Run: node tests/sprite.test.js
 */
"use strict";
const zlib = require("zlib");
const path = require("path");
const Core = require(path.join(__dirname, "..", "spritecore.js"));

let pass = 0, fail = 0;
function check(cond, name) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}

/* ---------- PNG reader for the test (8-bit RGBA, filter 0) ---------- */
function decodePng(u8) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (u8[i] !== sig[i]) throw new Error("bad PNG signature");
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let p = 8, w = 0, h = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (p < u8.length) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(u8[p + 4], u8[p + 5], u8[p + 6], u8[p + 7]);
    const data = u8.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      w = dv.getUint32(p + 8); h = dv.getUint32(p + 12);
      bitDepth = data[8]; colorType = data[9];
    } else if (type === "IDAT") idat.push(Buffer.from(data));
    else if (type === "IEND") break;
    p += 12 + len;
  }
  if (bitDepth !== 8 || colorType !== 6) throw new Error("unexpected PNG format");
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * 4 + 1;
  if (raw.length !== stride * h) throw new Error("bad image data length");
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    if (raw[y * stride] !== 0) throw new Error("unexpected filter type");
    for (let x = 0; x < w * 4; x++) out[y * w * 4 + x] = raw[y * stride + 1 + x];
  }
  return { width: w, height: h, data: out };
}

/* ---------- build a test sheet: 4 x 2 frames of 16 x 16 px (64 x 32) ---------- */
const FW = 16, FH = 16, COLS = 4, ROWS = 2, W = FW * COLS, H = FH * ROWS;
function buildSheet() {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let f = 0; f < COLS * ROWS; f++) {
    const ox = (f % COLS) * FW, oy = Math.floor(f / COLS) * FH;
    for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
      const i = ((oy + y) * W + ox + x) * 4;
      // body colour differs per frame; an old face box at (4..10, 3..8)
      const body = { r: 40 + f * 12, g: 90, b: 160 - f * 5, a: 255 };
      const inFace = x >= 4 && x <= 10 && y >= 3 && y <= 8;
      const inEye = inFace && ((x === 5 && y === 5) || (x === 9 && y === 5));
      const c = inEye ? { r: 10, g: 10, b: 10 } : inFace ? { r: 210, g: 160, b: 130 } : body;
      px[i] = c.r; px[i + 1] = c.g; px[i + 2] = c.b; px[i + 3] = c.a;
    }
  }
  return px;
}

/* Expected: the same sheet, but with the new face patch painted on given frames at frame-local x,y. */
function buildExpected(startSheet, newFace, targets) {
  const exp = new Uint8ClampedArray(startSheet);
  for (const t of targets) {
    const f = t.frame, ox = (f % COLS) * FW + t.x, oy = Math.floor(f / COLS) * FH + t.y;
    for (let y = 0; y < newFace.h; y++) for (let x = 0; x < newFace.w; x++) {
      const si = (y * newFace.w + x) * 4;
      if (newFace.pixels[si + 3] === 0) continue;
      const di = ((oy + y) * W + ox + x) * 4;
      exp[di] = newFace.pixels[si]; exp[di + 1] = newFace.pixels[si + 1];
      exp[di + 2] = newFace.pixels[si + 2]; exp[di + 3] = newFace.pixels[si + 3];
    }
  }
  return exp;
}
function same(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/* ---------- PNG writer ---------- */
const sheet = buildSheet();
const png0 = Core.formatPng(sheet, W, H);
const back0 = decodePng(png0);
check(png0[0] === 137 && png0[1] === 80 && png0[2] === 78 && png0[3] === 71, "PNG starts with the PNG signature");
check(back0.width === W && back0.height === H, "PNG keeps the original sheet size " + W + " x " + H);
check(same(back0.data, sheet), "PNG holds the exact sheet pixels (alpha included)");
// Transparency survives the writer.
const alphaSheet = new Uint8ClampedArray(4 * 4 * 4);
alphaSheet[3] = 0; alphaSheet[4] = 255; alphaSheet[7] = 128;
const alphaBack = decodePng(Core.formatPng(alphaSheet, 4, 4));
check(alphaBack.data[3] === 0 && alphaBack.data[4] === 255 && alphaBack.data[7] === 128, "transparent and semi-transparent pixels survive the PNG writer");

/* ---------- the flow: copy patch from frame 0, paste on frames 1 and 2 ---------- */
const work = Core.copyPixels(buildSheet());
// New face: a box on frame 0 (cols 3..11, rows 2..9), with the corners transparent.
const box = { x: 3, y: 2, w: 9, h: 8 };
for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) {
  const i = ((box.y + y) * W + box.x + x) * 4;
  const corner = (x === 0 || x === box.w - 1) && (y === 0 || y === box.h - 1);
  if (corner) { work[i] = 0; work[i + 1] = 0; work[i + 2] = 0; work[i + 3] = 0; }
  else if (x === 4 && (y === 3 || y === 4)) { work[i] = 255; work[i + 1] = 240; work[i + 2] = 40; work[i + 3] = 255; } // bright eyes
  else if (y >= 5 && y <= 6 && x >= 2 && x <= 6) { work[i] = 120; work[i + 1] = 40; work[i + 2] = 30; work[i + 3] = 255; } // mouth
  else { work[i] = 235; work[i + 1] = 190; work[i + 2] = 150; work[i + 3] = 255; } // skin
}
const newFace = Core.copyPatch(work, W, H, box.x, box.y, box.w, box.h);
const FRAMES = COLS * ROWS;
check(FRAMES === 8, "test sheet has 8 frames (setup check)");
check(newFace && newFace.w === 9 && newFace.h === 8 && newFace.x === 3 && newFace.y === 2, "copyPatch takes the box: 9 x 8 px from (3, 2)");
{
  let ok = true;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 9; x++) {
    const si = ((2 + y) * W + 3 + x) * 4, pi = (y * 9 + x) * 4;
    if (newFace.pixels[pi] !== work[si] || newFace.pixels[pi + 3] !== work[si + 3]) ok = false;
  }
  check(ok && newFace.pixels[3] === 0, "patch pixels match the sheet; transparent corner comes along");
}

// A sheet for the paste test: frame 0 has the new face, frames 1..7 keep their old faces.
// Copy frame 0 of the working sheet (which holds the new face) over frame 0 of a plain sheet.
const workSheet = Core.copyPixels(buildSheet());
for (let y = 0; y < 8; y++) for (let x = 0; x < 9; x++) {
  const di = ((2 + y) * W + 3 + x) * 4, si = (y * 9 + x) * 4;
  workSheet[di] = newFace.pixels[si]; workSheet[di + 1] = newFace.pixels[si + 1];
  workSheet[di + 2] = newFace.pixels[si + 2]; workSheet[di + 3] = newFace.pixels[si + 3];
}
const base = workSheet;
const framesTarget = [
  { frame: 1, x: FW, y: 0, w: FW, h: FH },
  { frame: 2, x: 2 * FW, y: 0, w: FW, h: FH }
];

// Paste the same patch on frames 1 and 2 at frame-local (3, 2) and (3, 2): one op over two frames.
const stage = Core.copyPixels(base);
const saved = framesTarget.map(t => Core.saveRect(stage, W, H, t.x, t.y, t.w, t.h));
for (const t of framesTarget) Core.stampPatch(stage, W, H, t.x + 3, t.y + 2, newFace);
// A second paste on frame 1 only, a bit lower (3, 4), then undo it.
const saved2 = Core.saveRect(stage, W, H, FW, 0, FW, FH);
Core.stampPatch(stage, W, H, FW + 3, 0 + 4, newFace);
Core.restoreRect(stage, W, H, saved2); // undo the second paste

const targets1 = [{ frame: 1, x: 3, y: 2 }, { frame: 2, x: 3, y: 2 }];
const expected = buildExpected(base, newFace, targets1);
check(same(stage, expected), "frames 1 and 2 carry the new face at (3, 2); frame 0 shows it; other frames are untouched");

// The patch has transparent corners: they must not erase the old frame pixels.
{
  // Frame 2 sits at sheet x = 2 * FW; its patch top-left is at sheet (2*FW + 3, 2), which is
  // the patch's transparent corner pixel, so the old frame pixel must still be there.
  const di = (2 * W + 2 * FW + 3) * 4;
  check(newFace.pixels[3] === 0 && stage[di] === base[di] && stage[di + 1] === base[di + 1] && stage[di + 2] === base[di + 2],
    "transparent patch pixels let the old frame show through");
}

// Undo the whole first op restores the plain sheet.
for (const s of saved) Core.restoreRect(stage, W, H, s);
check(same(stage, base), "undo puts the saved frame pixels back exactly");

/* ---------- nudge: re-stamp from saved pixels at a new position ---------- */
const nstage = Core.copyPixels(base);
const nsaved = framesTarget.map(t => Core.saveRect(nstage, W, H, t.x, t.y, t.w, t.h));
for (const t of framesTarget) Core.stampPatch(nstage, W, H, t.x + 3, t.y + 2 + 5, newFace); // first try: 5 px too low
for (const sv of nsaved) Core.restoreRect(nstage, W, H, sv); // nudge: put the frames back
for (const t of framesTarget) Core.stampPatch(nstage, W, H, t.x + 3, t.y + 2, newFace); // stamp at the right place
check(same(nstage, expected), "nudging by restoring and re-stamping gives the same result as the right position");

/* ---------- clipping at frame / sheet edges ---------- */
const clipSheet = new Uint8ClampedArray(8 * 8 * 4);
const dot = Core.copyPatch(work, W, H, 6, 6, 4, 4);
const wrote = Core.stampPatch(clipSheet, 8, 8, 6, 6, dot);
check(wrote > 0 && clipSheet.length === 8 * 8 * 4, "stampPatch clips a patch that hangs over the sheet edge without error");
{
  // pixel (6,6) of patch local (0,0) is opaque? check sheet (7,7) got a patch pixel and nothing beyond bounds.
  let opaque = 0;
  for (let i = 3; i < clipSheet.length; i += 4) if (clipSheet[i] !== 0) opaque++;
  check(opaque > 0, "clipped paste still writes the pixels inside the sheet (" + opaque + " px)");
}

/* ---------- export after flow ---------- */
const outPng = Core.formatPng(nstage, W, H);
const outBack = decodePng(outPng);
check(outBack.width === W && outBack.height === H, "exported PNG has the same size as the original (" + W + " x " + H + ")");
check(same(outBack.data, expected), "exported PNG pixels equal the expected patched sheet, frame layout included");
check(outPng.length > 100 && outPng.length < 200000, "exported PNG is a normal size (" + outPng.length + " bytes)");

/* ---------- compressed PNG vs uncompressed PNG ---------- */
const storedPng = Core.formatPngStored(sheet, W, H);
const compPng = Core.formatPng(sheet, W, H);
const storedBack = decodePng(storedPng);
const compBack = decodePng(compPng);
check(storedPng.length === 8292, "uncompressed (stored) PNG of the 64 x 32 sheet is " + storedPng.length + " bytes (setup)");
check(compBack.width === W && compBack.height === H && same(compBack.data, storedBack.data) && same(compBack.data, sheet),
  "compressed PNG decodes to the same pixels as the uncompressed PNG, pixel for pixel");
check(compPng.length < storedPng.length, "compressed PNG is smaller than the uncompressed one (" + compPng.length + " vs " + storedPng.length + " bytes)");
check(compPng.length < 1500, "compressed PNG of the test sprite sheet is small (" + compPng.length + " bytes)");
// Bigger sheet: 8 x 8 frames of 24 px with repeated body + faces (like a real sheet) compresses well.
{
  const bw = 192, bh = 192, big = new Uint8ClampedArray(bw * bh * 4);
  for (let f = 0; f < 64; f++) {
    const ox = (f % 8) * 24, oy = Math.floor(f / 8) * 24;
    for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) {
      const i = ((oy + y) * bw + ox + x) * 4;
      let c = [0, 0, 0, 0];
      if (x >= 3 && x <= 20 && y >= 3 && y <= 20) c = [60, f % 2 ? 90 : 100, 140, 255];
      if (x >= 7 && x <= 16 && y >= 6 && y <= 14) c = [220, 180, 150, 255];
      if ((x === 9 || x === 14) && y === 9) c = [20, 20, 25, 255];
      big[i] = c[0]; big[i + 1] = c[1]; big[i + 2] = c[2]; big[i + 3] = c[3];
    }
  }
  const bigComp = Core.formatPng(big, bw, bh), bigStored = Core.formatPngStored(big, bw, bh);
  const bigBack = decodePng(bigComp);
  check(same(bigBack.data, big), "192 x 192 sprite sheet: compressed PNG decodes to the exact pixels");
  check(bigComp.length * 4 < bigStored.length, "192 x 192 sprite sheet: compressed PNG is much smaller (" + bigComp.length + " vs " + bigStored.length + " bytes, " + Math.round(bigStored.length / bigComp.length) + "x)");
}
// Noisy pixels: check the deflate stream itself against Node's zlib, and that the output never exceeds stored size.
{
  const noisy = new Uint8ClampedArray(40 * 30 * 4);
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >>> 16; };
  for (let i = 0; i < noisy.length; i++) noisy[i] = rnd() & 255;
  const raw = Buffer.alloc(31 * 30);
  for (let y = 0; y < 30; y++) for (let x = 0; x < 40 * 4; x++) raw[y * 41 + 1 + x] = noisy[y * 160 + x];
  const deflated = Buffer.from(Core.deflateFixed(raw));
  check(zlib.inflateRawSync(deflated).equals(raw), "raw deflate stream (fixed Huffman) inflates back to the input with zlib");
  const nComp = Core.formatPng(noisy, 40, 30), nStored = Core.formatPngStored(noisy, 40, 30);
  check(decodePng(nComp).data.length === noisy.length && same(decodePng(nComp).data, noisy), "noisy image: formatPng decodes to the exact pixels");
  check(nComp.length <= nStored.length, "noisy image: file is never bigger than the stored PNG (" + nComp.length + " <= " + nStored.length + ")");
}

/* ---------- colour match ---------- */
{
  // Patch with bright skin (lum about 190). Frame area is dark blue (lum about 67). Shift must be negative.
  const darkSheet = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    darkSheet[i] = 20; darkSheet[i + 1] = 80; darkSheet[i + 2] = 100; darkSheet[i + 3] = 255;
  }
  const fr1 = { x: 0, y: 0, w: FW, h: FH }; // paint into frame 0 at frame-local (3, 2)
  const bright = Core.copyPatch(work, W, H, box.x, box.y, box.w, box.h); // new face, bright skin
  const pb = Core.patchBrightness(bright);
  const ab = Core.coveredBrightness(darkSheet, W, H, fr1, 3, 2, bright);
  const shift = Core.colourShift(darkSheet, W, H, fr1, 3, 2, bright);
  check(pb !== null && ab !== null && Math.abs(pb - 190) < 25, "patch brightness is the mean of its visible pixels (" + pb.toFixed(1) + ")");
  check(Math.abs(ab - 66) < 3, "covered area brightness is the mean of the sheet pixels under the patch (" + ab.toFixed(1) + ")");
  check(shift === Math.round(ab - pb) && shift < -50, "colour shift is the rounded brightness difference (" + shift + ")");

  // Stamp with that shift on frame 1 of the dark sheet; the patch's mean brightness must land on the dark area's mean.
  const staged = Core.copyPixels(darkSheet);
  const savedD = Core.saveRect(staged, W, H, fr1.x, fr1.y, fr1.w, fr1.h);
  for (let y = 0; y < bright.h; y++) for (let x = 0; x < bright.w; x++) {
    const si = (y * bright.w + x) * 4;
    if (bright.pixels[si + 3] === 0) continue;
    const di = ((2 + y) * W + 3 + x) * 4;
    staged[di] = Core.clampByte(bright.pixels[si] + shift);
    staged[di + 1] = Core.clampByte(bright.pixels[si + 1] + shift);
    staged[di + 2] = Core.clampByte(bright.pixels[si + 2] + shift);
    staged[di + 3] = bright.pixels[si + 3];
  }
  const afterAB = Core.coveredBrightness(staged, W, H, fr1, 3, 2, bright);
  check(afterAB !== null && afterAB < pb - 60 && Math.abs(afterAB - ab) < 12,
    "after the shift the patch mean brightness moves to the covered area's, near it after clamping (" + afterAB.toFixed(1) + " vs target " + ab.toFixed(1) + ")");
  // Mid-tone pixels that do not clamp land right on the target mean.
  {
    const mid = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      mid[i] = 110; mid[i + 1] = 100; mid[i + 2] = 90; mid[i + 3] = 255; // lum about 101.7
    }
    const smallPatch = { w: 2, h: 2, pixels: new Uint8ClampedArray([
      150, 150, 150, 255, 160, 160, 160, 255,
      150, 150, 150, 255, 160, 160, 160, 255 // lum about 155
    ]) };
    const before = Core.coveredBrightness(mid, W, H, fr1, 3, 2, smallPatch);
    const sh = Core.colourShift(mid, W, H, fr1, 3, 2, smallPatch);
    const midStage = Core.copyPixels(mid);
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
      const si = (y * 2 + x) * 4, di = ((2 + y) * W + 3 + x) * 4;
      for (let k = 0; k < 3; k++) midStage[di + k] = Core.clampByte(smallPatch.pixels[si + k] + sh);
    }
    const after = Core.coveredBrightness(midStage, W, H, fr1, 3, 2, smallPatch);
    check(Math.abs(before - 101.7) < 1 && Math.abs(after - before) <= 1, "mid-tone patch lands on the covered area mean within 1 (" + after.toFixed(2) + " vs " + before.toFixed(2) + ")");
  }
  // Transparent patch pixels and pixels outside the patch are untouched; alpha is kept.
  const cornerIdx = ((2 + 0) * W + 3 + 0) * 4;
  check(staged[cornerIdx] === darkSheet[cornerIdx] && staged[cornerIdx + 3] === 255, "transparent patch pixels leave the frame pixels alone");
  const opaqueSi = (1 * bright.w + 1) * 4; // patch local (1,1) is opaque
  const opaqueDi = ((2 + 1) * W + 3 + 1) * 4;
  check(bright.pixels[opaqueSi + 3] === 255 && staged[opaqueDi + 3] === 255 && staged[opaqueDi] !== darkSheet[opaqueDi], "an opaque patch pixel is shifted in place and keeps its alpha");
  // Clamping keeps channels in 0..255.
  check(Core.clampByte(-20) === 0 && Core.clampByte(300) === 255 && Core.clampByte(127.6) === 128, "channel shift clamps to 0..255");
  // Undo restores the dark frame.
  Core.restoreRect(staged, W, H, savedD);
  check(same(staged, darkSheet), "saved frame restore puts the pre-patch pixels back");
  // Shift is 0 when the covered area has no visible pixels to compare (transparent frame).
  const clearSheet = new Uint8ClampedArray(W * H * 4);
  check(Core.colourShift(clearSheet, W, H, fr1, 3, 2, bright) === 0, "no shift when the covered area is fully transparent");
}

console.log("\n" + (fail ? "FAILED " + fail : "ALL PASS") + " (" + pass + " passed, " + fail + " failed)");
process.exit(fail ? 1 : 0);
