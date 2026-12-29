/*
 * Build the brick doorway test photo: tests/fixtures/brick-doorway.png (1200 x 1600).
 * Red brick wall, mortar lines, brown wooden door in the middle, grey step at the bottom.
 * Run: node tests/make-brick-doorway.js
 */
"use strict";
const fs = require("fs");
const path = require("path");
const Core = require(path.join(__dirname, "..", "spritecore.js"));

const W = 1200, H = 1600;
const px = new Uint8ClampedArray(W * H * 4);

function hash(x, y) {
  let n = (x * 374761393 + y * 668265263) | 0;
  n = (n ^ (n >>> 13)) * 1274126177 | 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
 }
function clamp(v) { return v < 0 ? 0 : (v > 255 ? 255 : Math.round(v)); }

// Door and step boxes.
const door = { x0: 360, x1: 840, y0: 300, y1: 1280 };
const frame = { x0: 324, x1: 876, y0: 264, y1: 1300 };
const step = { x0: 250, x1: 950, y0: 1300, y1: 1430 };

for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const n = hash(x, y) - 0.5;
    let r, g, b;
    const inFrame = x >= frame.x0 && x < frame.x1 && y >= frame.y0 && y < frame.y1;
    const inDoor = x >= door.x0 && x < door.x1 && y >= door.y0 && y < door.y1;
    const inStep = x >= step.x0 && x < step.x1 && y >= step.y0 && y < step.y1;
    if (inDoor) {
      // Wooden door: vertical planks, recessed panels, dark hinges, brass knob.
      const plank = Math.floor((x - door.x0) / 60);
      const seam = ((x - door.x0) % 60) < 3;
      const panel = x >= door.x0 + 55 && x <= door.x1 - 55 &&
        ((y >= door.y0 + 70 && y <= door.y0 + 420) || (y >= door.y0 + 520 && y <= door.y1 - 70));
      const panelEdge = panel && (x <= door.x0 + 70 || x >= door.x1 - 70 ||
        y <= door.y0 + 85 || y >= door.y0 + 405 ||
        (y >= door.y0 + 520 && y <= door.y0 + 535) || y >= door.y1 - 85);
      const knob = ((x - 760) * (x - 760) + (y - 850) * (y - 850)) < 30 * 30;
      const grain = Math.sin((y + plank * 37) * 0.025 + x * 0.004) * 6;
      if (knob) { r = 190; g = 150; b = 70; }
      else if (seam || panelEdge) { r = 68 + n * 10; g = 38 + n * 8; b = 20 + n * 5; }
      else {
        r = (116 + plank * 8 + grain) + n * 14;
        g = (70 + plank * 4 + grain * 0.6) + n * 10;
        b = (38 + plank * 2) + n * 6;
        if (panel) { r -= 10; g -= 6; b -= 4; }
      }
    } else if (inFrame) {
      const edge = x < frame.x0 + 22 || x >= frame.x1 - 22 || y < frame.y0 + 22;
      r = (edge ? 74 : 58) + n * 12;
      g = (edge ? 48 : 36) + n * 8;
      b = (edge ? 28 : 22) + n * 6;
    } else if (inStep) {
      const top = y < step.y0 + 26;
      const front = y > step.y1 - 34;
      const shade = top ? 1 : (front ? 0.72 : 0.88);
      const speck = n * 16;
      r = 150 * shade + speck; g = 150 * shade + speck; b = 148 * shade + speck;
      if (y % 34 < 2 && x % 90 < 46) { r -= 28; g -= 28; b -= 28; }
    } else {
      // Red brick wall with mortar, running bond and per-brick colour grain.
      const rowH = 46, brickW = 112, joint = 5;
      const row = Math.floor(y / rowH);
      const offset = (row % 2) * (brickW / 2);
      const bx = (x + offset) % brickW;
      const by = y % rowH;
      const mortar = by < joint || bx < joint;
      if (mortar) {
        r = 154 + n * 16; g = 142 + n * 14; b = 130 + n * 12;
      } else {
        const brickId = Math.floor((x + offset) / brickW) + row * 31;
        const tone = (hash(brickId, row * 7) - 0.5) * 34;
        const grain = n * 26 + Math.sin(x * 0.05 + y * 0.013) * 4;
        r = 182 + tone + grain;
        g = 62 + tone * 0.25 + grain * 0.4;
        b = 48 + tone * 0.2 + grain * 0.35;
        if (by < joint + 3 || bx < joint + 3) { r -= 16; g -= 12; b -= 10; }
      }
    }
    // Gentle top-left light falloff so the photo does not look flat.
    const light = 1 - (x / W * 0.10 + y / H * 0.12);
    const i = (y * W + x) * 4;
    px[i] = clamp(r * light);
    px[i + 1] = clamp(g * light);
    px[i + 2] = clamp(b * light);
    px[i + 3] = 255;
  }
}

const out = path.join(__dirname, "fixtures", "brick-doorway.png");
fs.writeFileSync(out, Buffer.from(Core.formatPng(px, W, H)));
console.log("Wrote " + out + " (" + fs.statSync(out).size + " bytes)");
