/*
 * Tests for the face finder in spritecore.js: plain pixel comparison.
 * Builds a made-up 8 frame sheet where the head moves a few px per frame and
 * two frames are turned (so they cannot match). Runs the finder, prints the
 * per frame scores, pastes the patch where the finder chose, and compares the
 * result with the expected sheet.
 * Run: node tests/finder.test.js
 */
"use strict";
const path = require("path");
const Core = require(path.join(__dirname, "..", "spritecore.js"));

let pass = 0, fail = 0;
function check(cond, name) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}

/* ---------- 8 frame test sheet: 4 x 2 frames of 24 x 24 px (96 x 48) ---------- */
const FW = 24, FH = 24, COLS = 4, ROWS = 2, W = FW * COLS, H = FH * ROWS, NF = COLS * ROWS;
const REL = { x: 7, y: 5, w: 10, h: 8 }; // face box inside a frame
// Known head movement per frame (frame index -> [dx, dy]); frames 6 and 7 are turned.
const OFFS = { 1: [1, 0], 2: [-1, 0], 3: [0, 1], 4: [-1, -1], 5: [2, 0] };
const TURNED = { 6: true, 7: true };

function buildSheet() {
  const px = new Uint8ClampedArray(W * H * 4);
  function set(f, x, y, c) {
    const ox = (f % COLS) * FW, oy = Math.floor(f / COLS) * FH;
    const fx = x + ox, fy = y + oy;
    if (fx < ox || fx >= ox + FW || fy < oy || fy >= oy + FH) return;
    const i = (fy * W + fx) * 4;
    px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = c[3];
  }
  function rect(f, x0, y0, x1, y1, c, fn) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { if (fn && !fn(x, y)) continue; set(f, x, y, c); }
  }
  for (let f = 0; f < NF; f++) {
    if (TURNED[f]) {
      // Turned away: bright magenta backdrop, cyan hat, yellow torso, dark blue face.
      rect(f, 0, 0, 23, 23, [255, 0, 255, 255]);
      rect(f, 4, 2, 19, 13, [0, 230, 230, 255]);
      rect(f, 3, 15, 20, 22, [255, 200, 0, 255]);
      rect(f, 8, 6, 15, 13, [0, 0, 120, 255]);
      rect(f, 9, 8, 9, 9, [255, 255, 255, 255]);
      rect(f, 13, 8, 13, 9, [255, 255, 255, 255]);
      rect(f, 10, 11, 13, 12, [255, 0, 0, 255]);
      continue;
    }
    const [dx, dy] = f === 0 ? [0, 0] : OFFS[f];
    // Torso.
    rect(f, 4 + dx, 14 + dy, 19 + dx, 22 + dy, [70, 90, 150, 255]);
    // Hair block with rounded top corners (transparent corners outside it stay transparent).
    rect(f, 4 + dx, 2 + dy, 19 + dx, 13 + dy, [60, 40, 30, 255],
      (x, y) => !(((x === 4 + dx || x === 19 + dx) && (y === 2 + dy || y === 3 + dy))));
    // Neck skin strip.
    rect(f, 8 + dx, 13 + dy, 15 + dx, 14 + dy, [200, 170, 145, 255]);
    const fx = REL.x + dx, fy = REL.y + dy;
    if (f === 0) {
      // Example frame: the NEW face.
      rect(f, fx, fy, fx + REL.w - 1, fy + REL.h - 1, [235, 190, 150, 255]);
      rect(f, fx + 1, fy + 2, fx + 2, fy + 3, [255, 240, 40, 255]);
      rect(f, fx + 7, fy + 2, fx + 8, fy + 3, [255, 240, 40, 255]);
      rect(f, fx + 3, fy + 5, fx + 6, fy + 5, [15, 200, 120, 255]);
      rect(f, fx + 2, fy + 6, fx + 2, fy + 6, [120, 60, 40, 255]);
      rect(f, fx + 7, fy + 6, fx + 7, fy + 6, [120, 60, 40, 255]);
    } else {
      // Other frames: the OLD face (same shape, less bright, darker eyes and mouth).
      rect(f, fx, fy, fx + REL.w - 1, fy + REL.h - 1, [195, 165, 140, 255]);
      rect(f, fx + 1, fy + 2, fx + 2, fy + 3, [25, 25, 30, 255]);
      rect(f, fx + 7, fy + 2, fx + 8, fy + 3, [25, 25, 30, 255]);
      rect(f, fx + 3, fy + 5, fx + 6, fy + 5, [100, 55, 45, 255]);
      rect(f, fx + 2, fy + 6, fx + 2, fy + 6, [100, 55, 45, 255]);
      rect(f, fx + 7, fy + 6, fx + 7, fy + 6, [100, 55, 45, 255]);
    }
  }
  return px;
}

function frameRect(f) { return { x: (f % COLS) * FW, y: Math.floor(f / COLS) * FH, w: FW, h: FH }; }
function same(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const sheet = buildSheet();
const patch = Core.copyPatch(sheet, W, H, REL.x, REL.y, REL.w, REL.h);

function run(opts) {
  return Core.findBestSpots(Object.assign({
    data: sheet, width: W, height: H, fw: FW, fh: FH, cols: COLS, rows: ROWS,
    exampleFrame: 0, relX: REL.x, relY: REL.y, patchW: REL.w, patchH: REL.h,
    radius: 6, threshold: Core.FACE_WEAK_SCORE
  }, opts || {}));
}

const results = run();
console.log("\nFinder scores (radius 6 px, weak under " + Math.round(Core.FACE_WEAK_SCORE * 100) + "%):");
results.forEach((r) => {
  const trueOff = r.frame === 0 ? [0, 0] : OFFS[r.frame];
  const right = r.example ? "-" : (trueOff && r.x === REL.x + trueOff[0] && r.y === REL.y + trueOff[1]) ? "right" : (TURNED[r.frame] ? "turned" : "wrong");
  console.log("  frame " + (r.frame + 1) + ": pos " + r.x + "," + r.y + " (dx " + r.dx + ", dy " + r.dy + ")  score " +
    Math.round(r.score * 100) + "%  " + (r.example ? "example (not searched)" : r.placed ? "placed" : "WEAK, left alone") + "  [" + right + "]");
});
console.log("");

/* ---------- finder results ---------- */
check(results.length === NF, "finder returns a result for all " + NF + " frames");
check(results[0].example === true && results[0].placed === false && results[0].x === REL.x && results[0].y === REL.y,
  "example frame is not searched and keeps its copied spot");
let placedRight = 0, weakFlagged = 0, wrong = 0;
for (let f = 1; f < NF; f++) {
  const r = results[f];
  if (TURNED[f]) {
    if (r.weak && !r.placed && r.score < Core.FACE_WEAK_SCORE) weakFlagged++;
  } else {
    const [dx, dy] = OFFS[f];
    if (r.placed && !r.weak && r.x === REL.x + dx && r.y === REL.y + dy) placedRight++;
    else wrong++;
  }
}
check(placedRight === 5 && wrong === 0, "placed right on all 5 moving frames (of 7 searched): " + placedRight + "/5");
check(weakFlagged === 2, "both turned frames flagged weak and not placed: " + weakFlagged + "/2");
check(results.filter((r) => r.placed).length === 5, "exactly 5 frames are marked placed");
check(results.filter((r) => r.weak).length === 2, "exactly 2 frames are marked weak");
check(results[1].score > 0.85 && results[1].score < 1, "moving frame score is high and below 1 (face area differs, head matches): " + results[1].score.toFixed(3));
check(results[6].score < 0.6 && Math.abs(results[6].score - results[7].score) < 1e-9, "turned frames score under 60% and equal each other: " + results[6].score.toFixed(3));

/* ---------- paste at the found spots ---------- */
function buildExpected(match) {
  const exp = new Uint8ClampedArray(sheet);
  for (const r of results) {
    if (!r.placed) continue;
    const fr = frameRect(r.frame);
    const shift = match ? Core.colourShift(sheet, W, H, fr, r.x, r.y, patch) : 0;
    for (let y = 0; y < patch.h; y++) for (let x = 0; x < patch.w; x++) {
      const si = (y * patch.w + x) * 4;
      if (patch.pixels[si + 3] === 0) continue;
      const di = ((fr.y + r.y + y) * W + fr.x + r.x + x) * 4;
      exp[di] = Core.clampByte(patch.pixels[si] + shift);
      exp[di + 1] = Core.clampByte(patch.pixels[si + 1] + shift);
      exp[di + 2] = Core.clampByte(patch.pixels[si + 2] + shift);
      exp[di + 3] = patch.pixels[si + 3];
    }
  }
  return exp;
}
function pasteFound(match) {
  const work = Core.copyPixels(sheet);
  const saved = [];
  for (const r of results) {
    if (!r.placed) continue;
    const fr = frameRect(r.frame);
    saved.push(Core.saveRect(work, W, H, fr.x, fr.y, fr.w, fr.h));
    const shift = match ? Core.colourShift(work, W, H, fr, r.x, r.y, patch) : 0;
    for (let y = 0; y < patch.h; y++) for (let x = 0; x < patch.w; x++) {
      const si = (y * patch.w + x) * 4;
      if (patch.pixels[si + 3] === 0) continue;
      const di = ((fr.y + r.y + y) * W + fr.x + r.x + x) * 4;
      work[di] = Core.clampByte(patch.pixels[si] + shift);
      work[di + 1] = Core.clampByte(patch.pixels[si + 1] + shift);
      work[di + 2] = Core.clampByte(patch.pixels[si + 2] + shift);
      work[di + 3] = patch.pixels[si + 3];
    }
  }
  return { work, saved };
}
{
  const off = pasteFound(false);
  check(same(off.work, buildExpected(false)), "paste at found spots (Match colours off) equals the expected sheet: new face at the moved head spot on frames 2-6, turned frames untouched");
  // Turned frames 7 and 8 keep their old pixels.
  const t7 = frameRect(6), t8 = frameRect(7);
  let turnedSame = true;
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
    const a = ((t7.y + y) * W + t7.x + x) * 4, b = ((t8.y + y) * W + t8.x + x) * 4;
    for (let k = 0; k < 4; k++) if (off.work[a + k] !== sheet[a + k] || off.work[b + k] !== sheet[b + k]) turnedSame = false;
  }
  check(turnedSame, "turned frames (7 and 8) are byte-identical to the original: left for the user");
  // One undo: restore every saved frame in one go.
  for (const sv of off.saved) Core.restoreRect(off.work, W, H, sv);
  check(same(off.work, sheet), "one undo of the whole find (restore all saved frames) gives the original sheet back");

  const on = pasteFound(true);
  check(same(on.work, buildExpected(true)), "paste at found spots with Match colours on equals the expected shifted sheet");
  let onOff = 0;
  for (let i = 0; i < on.work.length; i++) if (on.work[i] !== buildExpected(false)[i]) onOff++;
  check(onOff > 0, "Match colours changes the result on " + onOff + " bytes");
  const shifts = results.filter((r) => r.placed).map((r) => {
    const fr = frameRect(r.frame);
    return Core.colourShift(sheet, W, H, fr, r.x, r.y, patch);
  });
  check(shifts.every((s) => s < 0), "on this sheet the old faces are darker than the new face, so every shift is negative: " + shifts.join(", "));
}

/* ---------- Search radius limits the search ---------- */
{
  const tight = run({ radius: 0 });
  const r5 = tight[5], r1 = tight[1];
  check(r1.x === REL.x && r1.y === REL.y && r1.score < results[1].score - 0.05 && r1.dx === 0 && r1.dy === 0,
    "radius 0 cannot reach the moved head on frame 2: it stays at the copied spot with a lower score (" + r1.score.toFixed(3) + " vs " + results[1].score.toFixed(3) + ")");
  check(r5.placed === true || r5.weak === true, "radius 0 still returns a clear placed/weak result for frame 6 (placed=" + r5.placed + ")");
  const narrow = run({ radius: 1 });
  let rightNarrow = 0;
  for (const r of narrow) {
    if (r.example || TURNED[r.frame]) continue;
    const [dx, dy] = OFFS[r.frame];
    if (r.x === REL.x + dx && r.y === REL.y + dy) rightNarrow++;
  }
  check(rightNarrow === 4, "radius 1 finds the 4 frames that moved 1 px or less, and misses the frame that moved 2 px (" + rightNarrow + "/5)");
  check(Math.abs(results[5].score - results[1].score) < 1e-9, "all five moving frames score the same when the head matches (" + results[5].score.toFixed(3) + ")");
}

/* ---------- fully transparent pixels are ignored ---------- */
{
  // Transparent sheet: no pixels to compare, every frame scores 0 and is weak.
  const clear = new Uint8ClampedArray(W * H * 4);
  const clearRes = Core.findBestSpots({
    data: clear, width: W, height: H, fw: FW, fh: FH, cols: COLS, rows: ROWS,
    exampleFrame: 0, relX: REL.x, relY: REL.y, patchW: REL.w, patchH: REL.h, radius: 6, threshold: Core.FACE_WEAK_SCORE
  });
  check(clearRes.filter((r) => !r.example).every((r) => r.score === 0 && r.weak && !r.placed),
    "all-transparent sheet: score 0 on every searched frame, all weak, none placed");
  // Same frame as the example but with transparent pixels where the example is opaque: those pixels are skipped, so the score stays 1.
  const copy = Core.copyPixels(sheet);
  const fr1 = frameRect(1), fr0 = frameRect(0);
  // Make frame 1's pixels outside the face area transparent, and put the example's face at the example spot
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
    const inPatch = x >= REL.x && x < REL.x + REL.w && y >= REL.y && y < REL.y + REL.h;
    const di = ((fr1.y + y) * W + fr1.x + x) * 4, si = ((fr0.y + y) * W + fr0.x + x) * 4;
    if (inPatch) { for (let k = 0; k < 4; k++) copy[di + k] = copy[si + k]; } // same new face as the example
    else { copy[di] = copy[di + 1] = copy[di + 2] = copy[di + 3] = 0; } // transparent everywhere else
  }
  const ex = { x: fr0.x, y: fr0.y, w: FW, h: FH }, tg = { x: fr1.x, y: fr1.y, w: FW, h: FH };
  const s = Core.scoreAt(copy, W, H, ex, REL.x, REL.y, tg, REL.x, REL.y, REL.w, REL.h, 2);
  check(s === 1, "transparent pixels are skipped in the score (frame with only the face left scores " + s.toFixed(3) + " against the example)");
  // A fully identical frame scores exactly 1.
  const twin = Core.copyPixels(sheet);
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
    const si = ((fr0.y + y) * W + fr0.x + x) * 4, di = ((fr1.y + y) * W + fr1.x + x) * 4;
    for (let k = 0; k < 4; k++) twin[di + k] = twin[si + k];
  }
  const s1 = Core.scoreAt(twin, W, H, ex, REL.x, REL.y, tg, REL.x, REL.y, REL.w, REL.h, 2);
  check(s1 === 1, "an identical frame scores 1.0 at the same spot");
  // Tie-break: an identical frame is placed at the copied spot (closest to it), not some other equal-scoring shift.
  const tie = Core.findBestSpots({
    data: twin, width: W, height: H, fw: FW, fh: FH, cols: COLS, rows: ROWS,
    exampleFrame: 0, relX: REL.x, relY: REL.y, patchW: REL.w, patchH: REL.h, radius: 6, threshold: Core.FACE_WEAK_SCORE
  });
  check(tie[1].x === REL.x && tie[1].y === REL.y && tie[1].dx === 0 && tie[1].dy === 0 && Math.abs(tie[1].score - 1) < 1e-12,
    "an identical frame is placed at the copied spot itself (tie goes to the closest spot)");
}

console.log("\n" + (fail ? "FAILED " + fail : "ALL PASS") + " (" + pass + " passed, " + fail + " failed)");
process.exit(fail ? 1 : 0);
