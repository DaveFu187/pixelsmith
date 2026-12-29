const fs = require("fs");
const path = require("path");

function rep(file, oldText, newText) {
  let s = fs.readFileSync(file, "utf8");
  if (!s.includes(oldText)) throw new Error(file + ": text not found: " + oldText.slice(0, 70));
  s = s.replace(oldText, newText);
  fs.writeFileSync(file, s);
}

// ---- spritecore.js: flipRect ----
rep("spritecore.js",
`  function copyPixels(data) {
    return new Uint8ClampedArray(data);
  }`,
`  function copyPixels(data) {
    return new Uint8ClampedArray(data);
  }

  /*
   * Flip the pixels inside one rectangle left to right (horizontal = true)
   * or up to down (horizontal = false). Pixels outside the rectangle stay.
   */
  function flipRect(data, sheetW, sheetH, x, y, w, h, horizontal) {
    var x0 = Math.max(0, Math.min(sheetW - 1, x | 0));
    var y0 = Math.max(0, Math.min(sheetH - 1, y | 0));
    var x1 = Math.max(0, Math.min(sheetW, (x | 0) + (w | 0)));
    var y1 = Math.max(0, Math.min(sheetH, (y | 0) + (h | 0)));
    var rw = x1 - x0, rh = y1 - y0;
    if (rw < 2 && rh < 2) return;
    var tmp;
    if (horizontal) {
      for (var yy = y0; yy < y1; yy++) {
        for (var a = 0; a < Math.floor(rw / 2); a++) {
          var b = rw - 1 - a;
          for (var k = 0; k < 4; k++) {
            var ia = (yy * sheetW + x0 + a) * 4 + k;
            var ib = (yy * sheetW + x0 + b) * 4 + k;
            tmp = data[ia]; data[ia] = data[ib]; data[ib] = tmp;
          }
        }
      }
    } else {
      for (var xx = x0; xx < x1; xx++) {
        for (var c = 0; c < Math.floor(rh / 2); c++) {
          var d = rh - 1 - c;
          for (var m = 0; m < 4; m++) {
            var ic = ((y0 + c) * sheetW + xx) * 4 + m;
            var id = ((y0 + d) * sheetW + xx) * 4 + m;
            tmp = data[ic]; data[ic] = data[id]; data[id] = tmp;
          }
        }
      }
    }
  }`);
rep("spritecore.js",
`    copyPatch: copyPatch,
    stampPatch: stampPatch,`,
`    copyPatch: copyPatch,
    flipRect: flipRect,
    stampPatch: stampPatch,`);

// ---- index.html: draw controls ----
rep("index.html",
`          <div class="brush-tools" role="group" aria-label="Sprite tool">
            <button type="button" class="tool-btn is-active" data-sf-tool="select" id="sf-tool-select" aria-pressed="true">Select frames</button>
            <button type="button" class="tool-btn" data-sf-tool="copy" id="sf-tool-copy" aria-pressed="false">Copy patch</button>
            <button type="button" class="tool-btn" data-sf-tool="paste" id="sf-tool-paste" aria-pressed="false">Paste patch</button>
          </div>
          <button id="sf-apply-all" class="btn btn-small" type="button">Apply to whole sheet</button>
          <button id="sf-find-all" class="btn btn-small" type="button">Find on all frames</button>
          <button id="sf-undo" class="btn btn-small" type="button" disabled>Undo last patch</button>
          <button id="sf-export" class="btn btn-small" type="button">Export PNG</button>
        </div>
        <p class="tile-note" id="sf-tool-note"></p>`,
`          <div class="brush-tools" role="group" aria-label="Sprite tool">
            <button type="button" class="tool-btn is-active" data-sf-tool="select" id="sf-tool-select" aria-pressed="true">Select frames</button>
            <button type="button" class="tool-btn" data-sf-tool="copy" id="sf-tool-copy" aria-pressed="false">Copy patch</button>
            <button type="button" class="tool-btn" data-sf-tool="paste" id="sf-tool-paste" aria-pressed="false">Paste patch</button>
            <button type="button" class="tool-btn" data-sf-tool="draw" id="sf-tool-draw" aria-pressed="false">Draw</button>
            <button type="button" class="tool-btn" data-sf-tool="erase" id="sf-tool-erase" aria-pressed="false">Eraser</button>
          </div>
          <button id="sf-apply-all" class="btn btn-small" type="button">Apply to whole sheet</button>
          <button id="sf-find-all" class="btn btn-small" type="button">Find on all frames</button>
          <button id="sf-undo" class="btn btn-small" type="button" disabled>Undo</button>
          <button id="sf-redo" class="btn btn-small" type="button" disabled>Redo</button>
          <button id="sf-export" class="btn btn-small" type="button">Export PNG</button>
        </div>
        <div class="sprite-tools sprite-flip-row">
          <span class="sprite-group-label">Flip frame:</span>
          <button id="sf-flip-h" class="btn btn-small" type="button">Flip left-right</button>
          <button id="sf-flip-v" class="btn btn-small" type="button">Flip up-down</button>
          <label class="sprite-check" for="sf-onion">
            <input type="checkbox" id="sf-onion">
            <span>Onion skin</span>
          </label>
        </div>
        <p class="tile-note" id="sf-tool-note"></p>

        <div class="controls sprite-pos sprite-draw">
          <div class="field sprite-palette-field">
            <span class="sprite-group-label">Sheet colours</span>
            <div class="sprite-palette" id="sf-palette" role="group" aria-label="Colours from the sheet"></div>
          </div>
          <div class="field field-num">
            <label for="sf-hex">Colour (hex)</label>
            <input id="sf-hex" type="text" value="#ffffff" maxlength="7" autocomplete="off" spellcheck="false">
          </div>
          <div class="field field-num">
            <label for="sf-brush">Brush (px)</label>
            <select id="sf-brush">
              <option value="1" selected>1</option>
              <option value="2">2</option>
            </select>
          </div>
          <p class="sprite-hint">Draw with the pencil and its colour, or clear pixels with the eraser. Flip acts on the selected frame or frames, inside each frame only. Onion skin shows the frames beside the selected frame faintly behind it.</p>
        </div>`);

// ---- styles.css: append ----
fs.appendFileSync("styles.css", `
/* ---------- Sprite draw mode (step 13) ---------- */
.sprite-flip-row { margin-top: 0; }
.sprite-group-label { font-size: 13px; color: var(--muted); }
.sprite-draw { flex-wrap: wrap; align-items: flex-end; gap: 12px; margin: 4px 0 8px; }
.sprite-palette-field { min-width: 150px; }
.sprite-palette { display: flex; flex-wrap: wrap; gap: 4px; max-width: 200px; margin-bottom: 6px; }
.sf-swatch {
  width: 20px;
  height: 20px;
  padding: 0;
  border: 2px solid var(--line);
  border-radius: 4px;
  cursor: pointer;
}
.sf-swatch:hover { border-color: var(--accent); }
.sf-swatch.is-active { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
.sprite-flip-row .sprite-check { margin-bottom: 0; }
`);

// ---- README.md ----
rep("README.md",
"Current state: step 11. The Map tab works (tileset loader, seeded map generator, tile sorter, labeling window, blended map drawing, brush fix, Tiled export). The Sprite tab has the manual part swap, the one-press whole-sheet apply, colour matching, a compressed PNG export and the part finder (Find on all frames). A small command line tool (`cli.js`) runs the map and sort core without a browser.",
"Current state: step 13. The Map tab works (tileset loader, seeded map generator, tile sorter, labeling window, blended map drawing, brush fix, Tiled export). The Sprite tab has the manual part swap, the one-press whole-sheet apply, colour matching, a compressed PNG export, the part finder (Find on all frames), a draw mode (pencil, eraser, colour picker, brush 1 or 2 px), frame flip left-right and up-down, onion skin, and undo/redo. A small command line tool (`cli.js`) runs the map and sort core without a browser.");
rep("README.md",
"- **Undo last patch**: puts back the frame pixels saved before the last paste (also undoes a nudge or a colour-match re-paint). Undo works many times, one paste at a time.",
`- **Draw**: pick the **Draw** tool and click and drag on any frame to paint with the pencil. The pencil colour comes from the **Sheet colours** palette (the most common colours of the loaded sheet) or from the **Colour (hex)** box (\`#rgb\` or \`#rrggbb\`). The **Eraser** tool clears pixels to transparent. **Brush (px)** is 1 or 2. A stroke stays inside the frame where it starts, and one drag is one undo step.
- **Flip frame**: select one or more frames, then press **Flip left-right** or **Flip up-down**. Each selected frame is mirrored inside its own frame box only; pixels outside the frames stay the same.
- **Onion skin**: tick the box to draw the previous and next frames faintly behind the selected frame, to line up a part. It changes the view only, not the exported pixels.
- **Undo** and **Redo**: put back or re-apply the last step, for patches, drawing, erasing and flips alike. The tool keeps 100 steps. One stroke is one step.
- **Undo last patch**: puts back the frame pixels saved before the last paste (also undoes a nudge or a colour-match re-paint). Undo works many times, one paste at a time.`);
rep("README.md",
"- `spritecore.js` - sprite pixel tools: copy/stamp/save/restore rectangles and the PNG writer. No DOM, runs in Node too.",
"- `spritecore.js` - sprite pixel tools: copy/stamp/save/restore rectangles, frame flip and the PNG writer. No DOM, runs in Node too.");
rep("README.md",
"- `tests/cli.test.js` - Node test for the command line tool.",
"- `tests/cli.test.js` - Node test for the command line tool.\n- `tests/flip.test.js` - Node test for the frame flip (left-right, up-down, clipping).");
console.log("patched ok");
