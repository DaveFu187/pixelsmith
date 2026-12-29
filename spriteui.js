/*
 * PixelSmith sprite tab: manual part swap.
 * Load a sprite sheet, guess/change the frame grid, select frames, copy a
 * patch from one frame, paste it on other frames, nudge it, undo, export.
 */
(function () {
  "use strict";

  var Core = window.PixelSmithSpriteCore;
  var deps = { detectTileSize: null, fallbackTileSize: null };

  var el = {};
  var state = {
    loaded: false,
    fileName: "",
    sheetW: 0,
    sheetH: 0,
    pixels: null,     // working pixels (patches are painted here)
    zoom: 1,
    fw: 16,
    fh: 16,
    cols: 1,
    rows: 1,
    frames: 0,
    tool: "select",
    selected: [],     // frame indices
    patch: null,      // { w, h, pixels, home: { frame, x, y, relX, relY } } (x/y = sheet pixels, relX/relY = inside the frame)
    pastePos: { x: 0, y: 0 }, // patch top-left inside a frame
    ops: [],          // paste ops for undo: { frames, x, y, patch, saved: [{ frame, rect }] }
    drag: null,
    copyBox: null,    // { frame, x0, y0, x1, y1 } in sheet pixels while dragging
    findInfo: null,   // last "Find on all frames" run: { radius, threshold, results: [...] }
    palette: [],      // most common sheet colours: [{ r, g, b }]
    color: { r: 255, g: 255, b: 255 },
    redo: []          // ops taken back by undo, ready to redo
  };

  function setMessage(text, kind) {
    if (!el.msg) return;
    el.msg.textContent = text || "";
    el.msg.classList.remove("is-error", "is-ok");
    if (kind === "error") el.msg.classList.add("is-error");
    if (kind === "ok") el.msg.classList.add("is-ok");
  }

  /* ---------- load ---------- */

  function readPixels(img) {
    var c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    var ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, 0, c.width, c.height);
  }

  function loadFile(file) {
    if (!file.type || file.type.indexOf("image/") !== 0) {
      setMessage("That file is not an image. Please drop a .png file.", "error");
      return;
    }
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      if (!img.naturalWidth || !img.naturalHeight) {
        setMessage("Could not read the image size.", "error");
        return;
      }
      if (img.naturalWidth > 8192 || img.naturalHeight > 8192) {
        setMessage("This image is too big. Use a sprite sheet no bigger than 8192 x 8192.", "error");
        return;
      }
      var imageData;
      try {
        imageData = readPixels(img);
      } catch (err) {
        setMessage("Could not read the image pixels. The browser blocked it.", "error");
        return;
      }
      state.loaded = true;
      state.fileName = file.name || "sheet.png";
      state.sheetW = img.naturalWidth;
      state.sheetH = img.naturalHeight;
      state.pixels = new Uint8ClampedArray(imageData.data);
      state.selected = [];
      state.patch = null;
      state.ops = [];
      state.redo = [];
      state.findInfo = null;
      state.copyBox = null;
      state.drag = null;
      state.pastePos = { x: 0, y: 0 };
      buildPalette();

      // Guess the frame grid with the same tile size detector the Map tab uses.
      var guess = 16, how = "guessed";
      if (deps.detectTileSize) {
        var cands = deps.detectTileSize(state.pixels, state.sheetW, state.sheetH);
        var best = cands.length ? cands[0] : null;
        if (best && best.score >= 1.25) guess = best.size;
        else if (deps.fallbackTileSize) { guess = deps.fallbackTileSize(state.sheetW, state.sheetH); how = "guessed (fallback)"; }
      }
      guess = Math.max(1, Math.min(guess, state.sheetW, state.sheetH));
      el.fw.value = String(guess);
      el.fh.value = String(guess);
      el.cols.value = String(Math.max(1, Math.floor(state.sheetW / guess)));

      el.section.hidden = false;
      setMessage("Loaded " + state.fileName + " (" + state.sheetW + " x " + state.sheetH + " px). Frame grid " + how + ": " + guess + " px. Change the numbers and press Apply grid if it is wrong.", "ok");
      applyGrid(false);
      setTool("select");
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      setMessage("Could not open that image.", "error");
    };
    img.src = url;
  }

  /* ---------- grid ---------- */

  function toInt(v, min, max, dflt) {
    var n = parseInt(v, 10);
    if (!isFinite(n)) n = dflt;
    n = Math.round(n);
    if (n < min) n = min;
    if (n > max) n = max;
    return n;
  }

  function frameRect(i) {
    var c = i % state.cols, r = Math.floor(i / state.cols);
    return { x: c * state.fw, y: r * state.fh, w: state.fw, h: state.fh };
  }

  function applyGrid(announce) {
    if (!state.loaded) return;
    var W = state.sheetW, H = state.sheetH;
    var fw = toInt(el.fw.value, 1, Math.min(512, W), 16);
    var fh = toInt(el.fh.value, 1, Math.min(512, H), 16);
    var cols = toInt(el.cols.value, 1, Math.max(1, Math.floor(W / fw)), 1);
    var rows = Math.max(1, Math.floor(H / fh));
    state.fw = fw;
    state.fh = fh;
    state.cols = cols;
    state.rows = rows;
    state.frames = cols * rows;
    el.fw.value = String(fw);
    el.fh.value = String(fh);
    el.cols.value = String(cols);

    state.selected = [];
    state.patch = null;
    state.findInfo = null;
    state.copyBox = null;
    state.drag = null;
    el.px.value = "0";
    el.py.value = "0";
    state.pastePos = { x: 0, y: 0 };

    var note = "Sheet " + W + " x " + H + " px: " + cols + " columns x " + rows + " rows = " + state.frames + " frames of " + fw + " x " + fh + " px.";
    if ((W % fw !== 0) || (H % fh !== 0)) {
      note += " The sheet size is not a whole number of frames. Pixels past the last full frame are left out of the grid.";
    }
    el.gridNote.textContent = note;
    if (announce) setMessage("Applied frame grid: " + cols + " x " + rows + " frames of " + fw + " x " + fh + " px.", "ok");
    renderAll();
  }

  /* ---------- drawing ---------- */

  function blendPixel(out, idx, r, g, b, a) {
    var dr = out[idx], dg = out[idx + 1], db = out[idx + 2];
    out[idx] = Math.round(dr + (r - dr) * a);
    out[idx + 1] = Math.round(dg + (g - dg) * a);
    out[idx + 2] = Math.round(db + (b - db) * a);
    out[idx + 3] = 255;
  }
  function setPixel(out, idx, r, g, b) {
    out[idx] = r; out[idx + 1] = g; out[idx + 2] = b; out[idx + 3] = 255;
  }

  /* ---------- draw colour and palette ---------- */

  function hexOf(c) {
    function two(v) { var s = Math.max(0, Math.min(255, v | 0)).toString(16); return s.length < 2 ? "0" + s : s; }
    return "#" + two(c.r) + two(c.g) + two(c.b);
  }

  function parseHex(text) {
    var s = String(text || "").trim();
    if (s.charAt(0) === "#") s = s.slice(1);
    if (/^[0-9a-fA-F]{3}$/.test(s)) {
      return { r: parseInt(s[0] + s[0], 16), g: parseInt(s[1] + s[1], 16), b: parseInt(s[2] + s[2], 16) };
    }
    if (/^[0-9a-fA-F]{6}$/.test(s)) {
      return { r: parseInt(s.slice(0, 2), 16), g: parseInt(s.slice(2, 4), 16), b: parseInt(s.slice(4, 6), 16) };
    }
    return null;
  }

  /* Most common colours in the loaded sheet, for the quick palette. */
  function buildPalette() {
    var counts = {};
    var px = state.pixels;
    for (var i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 128) continue;
      var key = (px[i] << 16) | (px[i + 1] << 8) | px[i + 2];
      counts[key] = (counts[key] || 0) + 1;
    }
    var keys = Object.keys(counts).map(Number).sort(function (a, b) { return counts[b] - counts[a]; });
    state.palette = keys.slice(0, 16).map(function (k) {
      return { r: (k >> 16) & 255, g: (k >> 8) & 255, b: k & 255 };
    });
    renderPalette();
  }

  function renderPalette() {
    if (!el.palette) return;
    el.palette.innerHTML = "";
    state.palette.forEach(function (c) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "sf-swatch" + (hexOf(c) === hexOf(state.color) ? " is-active" : "");
      b.style.background = hexOf(c);
      b.title = hexOf(c);
      b.setAttribute("aria-label", "Colour " + hexOf(c));
      b.addEventListener("click", function () {
        setColor(c, true);
        if (state.tool !== "draw") setTool("draw");
      });
      el.palette.appendChild(b);
    });
  }

  function setColor(c, redraw) {
    state.color = { r: c.r, g: c.g, b: c.b };
    if (el.hex) el.hex.value = hexOf(state.color);
    if (redraw !== false) renderPalette();
  }

  function onHexChange() {
    var c = parseHex(el.hex.value);
    if (!c) {
      setMessage("Enter a colour as #rgb or #rrggbb, for example #ffcc00.", "error");
      el.hex.value = hexOf(state.color);
      return;
    }
    setColor(c);
    setMessage("Pencil colour set to " + hexOf(c) + ".", "ok");
  }

  /* ---------- onion skin and drawing on the sheet ---------- */

  function frameAtPixel(x, y) {
    var c = Math.floor(x / state.fw), r = Math.floor(y / state.fh);
    if (c < 0 || c >= state.cols || r < 0 || r >= state.rows) return -1;
    return r * state.cols + c;
  }

  /* Frames that get onion skin: each selected frame, with its neighbours. */
  function onionFrames() {
    if (!el.onion || !el.onion.checked || !state.selected.length || state.frames < 2) return null;
    var map = {};
    state.selected.forEach(function (fi) {
      if (fi < 0 || fi >= state.frames) return;
      map[fi] = { prev: fi > 0 ? fi - 1 : -1, next: fi < state.frames - 1 ? fi + 1 : -1 };
    });
    return Object.keys(map).length ? map : null;
  }

  /* One sheet pixel with the previous and next frames faintly behind it. */
  function onionPixel(x, y, of, px, W) {
    var lx = x % state.fw, ly = y % state.fh;
    var gr = 0, gg = 0, gb = 0, ga = 0;
    [of.prev, of.next].forEach(function (sf) {
      if (sf < 0) return;
      var r = frameRect(sf);
      var si = ((r.y + ly) * W + (r.x + lx)) * 4;
      var sa = (px[si + 3] / 255) * 0.35;
      if (sa <= 0) return;
      var na = sa + ga * (1 - sa);
      gr = (px[si] * sa + gr * ga * (1 - sa)) / na;
      gg = (px[si + 1] * sa + gg * ga * (1 - sa)) / na;
      gb = (px[si + 2] * sa + gb * ga * (1 - sa)) / na;
      ga = na;
    });
    var ci = (y * W + x) * 4;
    var ca = px[ci + 3] / 255;
    var oa = ca + ga * (1 - ca);
    if (oa <= 0) return [0, 0, 0, 0];
    return [
      Math.round((px[ci] * ca + gr * ga * (1 - ca)) / oa),
      Math.round((px[ci + 1] * ca + gg * ga * (1 - ca)) / oa),
      Math.round((px[ci + 2] * ca + gb * ga * (1 - ca)) / oa),
      Math.round(oa * 255)
    ];
  }

  function paintAt(x, y, erase) {
    var f = frameAtPixel(x, y);
    if (f < 0) return;
    var fr = frameRect(f);
    var size = el.brush ? toInt(el.brush.value, 1, 2, 1) : 1;
    for (var dy = 0; dy < size; dy++) {
      for (var dx = 0; dx < size; dx++) {
        var px = x + dx, py = y + dy;
        if (px < fr.x || px >= fr.x + fr.w || py < fr.y || py >= fr.y + fr.h) continue;
        var i = (py * state.sheetW + px) * 4;
        if (erase) {
          state.pixels[i] = 0; state.pixels[i + 1] = 0; state.pixels[i + 2] = 0; state.pixels[i + 3] = 0;
        } else {
          state.pixels[i] = state.color.r; state.pixels[i + 1] = state.color.g;
          state.pixels[i + 2] = state.color.b; state.pixels[i + 3] = 255;
        }
      }
    }
  }

  /* Paint every pixel on the line from (x0, y0) to (x1, y1), so fast drags have no gaps. */
  function paintLine(x0, y0, x1, y1, erase) {
    var dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    var dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    var err = dx + dy;
    var guard = 0;
    for (;;) {
      paintAt(x0, y0, erase);
      if (x0 === x1 && y0 === y1) break;
      if (++guard > 100000) break;
      var e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  function renderSheet() {
    if (!state.loaded) return;
    var W = state.sheetW, H = state.sheetH, px = state.pixels;
    var z = Math.floor(Math.min(880 / W, 460 / H));
    if (z < 1) z = 1;
    if (z > 8) z = 8;
    state.zoom = z;
    var outW = W * z, outH = H * z;
    el.canvas.width = outW;
    el.canvas.height = outH;
    var ctx = el.canvas.getContext("2d");
    var img = ctx.createImageData(outW, outH);
    var out = img.data;

    var onion = onionFrames();
    var rowBuf = new Uint8ClampedArray(outW * 4);
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) {
        var si = (y * W + x) * 4, dx = x * z * 4;
        var col = null;
        if (onion) {
          var of = onion[frameAtPixel(x, y)];
          if (of) col = onionPixel(x, y, of, px, W);
        }
        for (var k = 0; k < z; k++) {
          rowBuf[dx + k * 4] = col ? col[0] : px[si];
          rowBuf[dx + k * 4 + 1] = col ? col[1] : px[si + 1];
          rowBuf[dx + k * 4 + 2] = col ? col[2] : px[si + 2];
          rowBuf[dx + k * 4 + 3] = col ? col[3] : px[si + 3];
        }
      }
      for (var dy = 0; dy < z; dy++) out.set(rowBuf, (y * z + dy) * outW * 4);
    }

    // Frame grid lines.
    var fwz = state.fw * z, fhz = state.fh * z;
    for (var gy = 0; gy < outH; gy++) {
      var onH = (gy % fhz === 0);
      for (var gx = 0; gx < outW; gx++) {
        if (onH || gx % fwz === 0) blendPixel(out, (gy * outW + gx) * 4, 111, 208, 140, 0.45);
      }
    }

    // Selected frames: inner border.
    var bt = Math.max(2, Math.min(4, z));
    state.selected.forEach(function (fi) {
      var fr = frameRect(fi);
      var x0 = fr.x * z, y0 = fr.y * z, x1 = x0 + fr.w * z, y1 = y0 + fr.h * z;
      for (var yy = y0; yy < y1; yy++) {
        for (var xx = x0; xx < x1; xx++) {
          if (xx - x0 < bt || x1 - 1 - xx < bt || yy - y0 < bt || y1 - 1 - yy < bt) {
            setPixel(out, (yy * outW + xx) * 4, 111, 208, 140);
          }
        }
      }
    });

    // Patch box: where it was copied from, or the box being dragged now.
    var box = state.copyBox;
    if (!box && state.patch) {
      var h = state.patch.home;
      box = { x0: h.x, y0: h.y, x1: h.x + state.patch.w - 1, y1: h.y + state.patch.h - 1 };
    }
    if (box) {
      var bx0 = box.x0 * z, by0 = box.y0 * z, bx1 = (box.x1 + 1) * z, by1 = (box.y1 + 1) * z;
      var bt2 = Math.max(1, Math.min(3, z));
      for (var py = by0; py < by1; py++) {
        for (var pxx = bx0; pxx < bx1; pxx++) {
          if (pxx < 0 || py < 0 || pxx >= outW || py >= outH) continue;
          if (pxx - bx0 < bt2 || bx1 - 1 - pxx < bt2 || py - by0 < bt2 || by1 - 1 - py < bt2) {
            setPixel(out, (py * outW + pxx) * 4, 255, 205, 80);
          }
        }
      }
    }

    ctx.putImageData(img, 0, 0);
  }

  function renderPreview() {
    if (!state.loaded) return;
    el.preview.innerHTML = "";
    var patched = {};
    state.ops.forEach(function (op) { op.frames.forEach(function (f) { patched[f] = true; }); });
    var scores = {};
    var weak = {};
    if (state.findInfo) {
      state.findInfo.results.forEach(function (r) {
        if (r.example) return;
        scores[r.frame] = Math.round(r.score * 100);
        if (r.weak) weak[r.frame] = true;
      });
    }
    var all = {};
    Object.keys(patched).forEach(function (k) { all[k] = true; });
    Object.keys(weak).forEach(function (k) { all[k] = true; });
    var list = Object.keys(all).map(Number).sort(function (a, b) { return a - b; });
    if (!list.length) {
      var empty = document.createElement("span");
      empty.className = "sf-empty";
      empty.textContent = "No patched frames yet.";
      el.preview.appendChild(empty);
      return;
    }
    list.forEach(function (fi) {
      var fr = frameRect(fi);
      var z = 2;
      if (fr.w * z > 160 || fr.h * z > 160) z = 1;
      var wrap = document.createElement("div");
      wrap.className = "sf-thumb" + (weak[fi] ? " is-weak" : "");
      var c = document.createElement("canvas");
      c.width = fr.w * z;
      c.height = fr.h * z;
      c.setAttribute("data-frame", String(fi + 1));
      var ctx = c.getContext("2d");
      var img = ctx.createImageData(fr.w * z, fr.h * z);
      for (var y = 0; y < fr.h; y++) {
        for (var x = 0; x < fr.w; x++) {
          var si = ((fr.y + y) * state.sheetW + fr.x + x) * 4;
          for (var dy = 0; dy < z; dy++) {
            for (var dx = 0; dx < z; dx++) {
              var di = ((y * z + dy) * fr.w * z + x * z + dx) * 4;
              img.data[di] = state.pixels[si];
              img.data[di + 1] = state.pixels[si + 1];
              img.data[di + 2] = state.pixels[si + 2];
              img.data[di + 3] = state.pixels[si + 3];
            }
          }
        }
      }
      ctx.putImageData(img, 0, 0);
      var label = document.createElement("span");
      label.className = "sf-thumb-label";
      label.textContent = "Frame " + (fi + 1);
      wrap.appendChild(c);
      wrap.appendChild(label);
      if (scores[fi] !== undefined) {
        var sc = document.createElement("span");
        sc.className = "sf-thumb-score" + (weak[fi] ? " is-weak" : "");
        sc.textContent = scores[fi] + "%" + (weak[fi] ? " - weak" : "");
        wrap.appendChild(sc);
      }
      el.preview.appendChild(wrap);
    });
  }

  function renderSelectionNote() {
    var list = state.selected.slice().sort(function (a, b) { return a - b; });
    var text = list.length === 0 ? "No frame selected." :
      list.length === 1 ? "Selected: frame " + (list[0] + 1) + "." :
      "Selected " + list.length + " frames: " + list.map(function (f) { return f + 1; }).join(", ") + ".";
    if (state.patch) {
      text += " Patch ready: " + state.patch.w + " x " + state.patch.h + " px (from frame " + (state.patch.home.frame + 1) + ").";
    }
    el.selNote.textContent = text;
  }

  function renderToolNote() {
    var t = state.tool;
    var text;
    if (t === "select") text = "Select frames: click a frame or drag over several frames.";
    else if (t === "copy") text = "Copy patch: drag a box on one frame to take that part (for example a new face, arm or weapon).";
    else if (t === "draw") text = "Draw: click and drag on a frame to paint with the pencil colour. Pick a colour from the sheet palette or type a hex value. Brush size is 1 or 2 px.";
    else if (t === "erase") text = "Eraser: click and drag on a frame to clear pixels to transparent. Brush size is 1 or 2 px.";
    else text = state.patch
      ? "Paste patch: click on a selected frame where the patch top-left should go. It is painted on all selected frames. Arrow keys or the x/y boxes nudge the last patch by 1 px."
      : "Paste patch: first copy a patch with the Copy patch tool.";
    el.toolNote.textContent = text;
  }

  function renderButtons() {
    el.undo.disabled = state.ops.length === 0;
    if (el.redo) el.redo.disabled = state.redo.length === 0;
    Array.prototype.forEach.call(el.toolBtns, function (b) {
      var on = b.getAttribute("data-sf-tool") === state.tool;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function renderAll() {
    renderSheet();
    renderPreview();
    renderSelectionNote();
    renderToolNote();
    renderButtons();
  }

  function setTool(name) {
    if (name !== "select" && name !== "copy" && name !== "paste" && name !== "draw" && name !== "erase") return;
    state.tool = name;
    state.copyBox = null;
    state.drag = null;
    renderToolNote();
    renderButtons();
    renderSheet();
  }

  /* ---------- pointer events on the sheet ---------- */

  function imagePos(e) {
    var rect = el.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    var fx = (e.clientX - rect.left) / rect.width;
    var fy = (e.clientY - rect.top) / rect.height;
    var x = Math.floor(fx * state.sheetW);
    var y = Math.floor(fy * state.sheetH);
    x = Math.max(0, Math.min(state.sheetW - 1, x));
    y = Math.max(0, Math.min(state.sheetH - 1, y));
    return { x: x, y: y, fx: fx, fy: fy };
  }

  function frameAt(x, y) {
    var c = Math.floor(x / state.fw), r = Math.floor(y / state.fh);
    if (c < 0 || c >= state.cols || r < 0 || r >= state.rows) return -1;
    return r * state.cols + c;
  }

  function framesInRange(a, b) {
    var ac = a % state.cols, ar = Math.floor(a / state.cols);
    var bc = b % state.cols, br = Math.floor(b / state.cols);
    var c0 = Math.min(ac, bc), c1 = Math.max(ac, bc);
    var r0 = Math.min(ar, br), r1 = Math.max(ar, br);
    var out = [];
    for (var r = r0; r <= r1; r++) for (var c = c0; c <= c1; c++) out.push(r * state.cols + c);
    return out;
  }

  /*
   * Paint the patch inside one frame at frame-local (px, py).
   * With match = true, the patch colours are shifted by one whole-number
   * brightness offset so the patch mean brightness sits on the brightness of
   * the frame area it covers (measured before this stamp).
   */
  function stampOnFrame(frameIndex, px, py, patch, match) {
    var fr = frameRect(frameIndex);
    var shift = match ? Core.colourShift(state.pixels, state.sheetW, state.sheetH, fr, px, py, patch) : 0;
    var wrote = 0;
    for (var row = 0; row < patch.h; row++) {
      var fy = fr.y + py + row;
      if (fy < fr.y || fy >= fr.y + fr.h) continue;
      for (var col = 0; col < patch.w; col++) {
        var fx = fr.x + px + col;
        if (fx < fr.x || fx >= fr.x + fr.w) continue;
        var si = (row * patch.w + col) * 4;
        if (patch.pixels[si + 3] === 0) continue;
        var di = (fy * state.sheetW + fx) * 4;
        state.pixels[di] = shift ? Core.clampByte(patch.pixels[si] + shift) : patch.pixels[si];
        state.pixels[di + 1] = shift ? Core.clampByte(patch.pixels[si + 1] + shift) : patch.pixels[si + 1];
        state.pixels[di + 2] = shift ? Core.clampByte(patch.pixels[si + 2] + shift) : patch.pixels[si + 2];
        state.pixels[di + 3] = patch.pixels[si + 3];
        wrote++;
      }
    }
    return wrote;
  }

  function onPointerDown(e) {
    if (!state.loaded) return;
    var p = imagePos(e);
    if (!p) return;
    if (e.preventDefault) e.preventDefault();
    if (state.tool === "select") {
      var f = frameAt(p.x, p.y);
      if (f < 0) return;
      state.drag = { mode: "select", start: f };
      state.selected = [f];
      renderAll();
    } else if (state.tool === "copy") {
      var cf = frameAt(p.x, p.y);
      if (cf < 0) return;
      state.drag = { mode: "copy", frame: cf };
      state.copyBox = { frame: cf, x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      renderSheet();
    } else if (state.tool === "paste") {
      var pf = frameAt(p.x, p.y);
      if (pf < 0) return;
      pasteAt(p.x, p.y, pf);
    } else if (state.tool === "draw" || state.tool === "erase") {
      var df = frameAt(p.x, p.y);
      if (df < 0) return;
      var dfr = frameRect(df);
      var savedRect = Core.saveRect(state.pixels, state.sheetW, state.sheetH, dfr.x, dfr.y, dfr.w, dfr.h);
      state.drag = { mode: "draw", frame: df, saved: savedRect, lastX: p.x, lastY: p.y, erase: state.tool === "erase" };
      paintAt(p.x, p.y, state.drag.erase);
      renderSheet();
    }
  }

  function onPointerMove(e) {
    if (!state.loaded || !state.drag) return;
    var p = imagePos(e);
    if (!p) return;
    if (state.drag.mode === "select") {
      var f = frameAt(p.x, p.y);
      if (f < 0) return;
      state.selected = framesInRange(state.drag.start, f);
      renderAll();
    } else if (state.drag.mode === "copy") {
      var fr = frameRect(state.drag.frame);
      var x = Math.max(fr.x, Math.min(fr.x + fr.w - 1, p.x));
      var y = Math.max(fr.y, Math.min(fr.y + fr.h - 1, p.y));
      state.copyBox.x1 = x;
      state.copyBox.y1 = y;
      renderSheet();
    } else if (state.drag.mode === "draw") {
      paintLine(state.drag.lastX, state.drag.lastY, p.x, p.y, state.drag.erase);
      state.drag.lastX = p.x;
      state.drag.lastY = p.y;
      renderSheet();
    }
  }

  function onPointerUp(e) {
    if (!state.loaded || !state.drag) return;
    var drag = state.drag;
    // Use the pointer-up position too, so a drag that ends without a move still counts.
    var up = e && e.clientX !== undefined ? imagePos(e) : null;
    if (drag.mode === "select" && up) {
      var uf = frameAt(up.x, up.y);
      if (uf >= 0) state.selected = framesInRange(drag.start, uf);
    } else if (drag.mode === "copy" && up && state.copyBox) {
      var ufr = frameRect(drag.frame);
      state.copyBox.x1 = Math.max(ufr.x, Math.min(ufr.x + ufr.w - 1, up.x));
      state.copyBox.y1 = Math.max(ufr.y, Math.min(ufr.y + ufr.h - 1, up.y));
    } else if (drag.mode === "draw" && up) {
      paintLine(drag.lastX, drag.lastY, up.x, up.y, drag.erase);
      drag.lastX = up.x;
      drag.lastY = up.y;
    }
    state.drag = null;
    if (drag.mode === "draw") {
      finishStroke(drag);
      return;
    }
    if (drag.mode === "select") {
      renderAll();
      return;
    }
    if (drag.mode === "copy" && state.copyBox) {
      var box = state.copyBox;
      state.copyBox = null;
      var x0 = Math.min(box.x0, box.x1), y0 = Math.min(box.y0, box.y1);
      var x1 = Math.max(box.x0, box.x1), y1 = Math.max(box.y0, box.y1);
      var fr = frameRect(box.frame);
      var patch = Core.copyPatch(state.pixels, state.sheetW, state.sheetH, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
      if (!patch) { setMessage("The patch box is empty. Drag a box on one frame.", "error"); renderSheet(); return; }
      patch.home = { frame: box.frame, x: patch.x, y: patch.y, relX: patch.x - fr.x, relY: patch.y - fr.y };
      state.patch = patch;
      state.findInfo = null;
      state.pastePos = { x: patch.home.relX, y: patch.home.relY };
      el.px.value = String(patch.home.relX);
      el.py.value = String(patch.home.relY);
      setTool("paste");
      setMessage("Patch " + patch.w + " x " + patch.h + " px copied from frame " + (box.frame + 1) + ". Pick target frames with Select frames and paste, press Apply to whole sheet, or press Find on all frames. Match colours is " + (el.match.checked ? "on" : "off") + ".", "ok");
      renderAll();
    }
  }

  /* ---------- paste, nudge, undo ---------- */

  function pushOp(op) {
    state.ops.push(op);
    if (state.ops.length > 100) state.ops.shift();
    state.redo = [];
  }

  /* One draw stroke is one undo step: save the frame before and after. */
  function finishStroke(drag) {
    var fr = frameRect(drag.frame);
    var after = Core.saveRect(state.pixels, state.sheetW, state.sheetH, fr.x, fr.y, fr.w, fr.h);
    pushOp({
      kind: drag.erase ? "erase" : "draw",
      frames: [drag.frame],
      saved: [{ frame: drag.frame, rect: drag.saved }],
      after: [{ frame: drag.frame, rect: after }],
      patch: null
    });
    state.findInfo = null;
    setMessage((drag.erase ? "Erased" : "Drew") + " on frame " + (drag.frame + 1) + ". One undo takes the stroke back.", "ok");
    renderAll();
  }

  /* Flip every selected frame left to right or up to down, inside each frame only. */
  function flipSelected(horizontal) {
    if (!state.loaded) return;
    var frames = state.selected.slice().filter(function (f) { return f >= 0 && f < state.frames; });
    if (!frames.length) {
      setMessage("Select a frame first (Select frames), then press Flip.", "error");
      return;
    }
    var saved = frames.map(function (f) {
      var r = frameRect(f);
      return { frame: f, rect: Core.saveRect(state.pixels, state.sheetW, state.sheetH, r.x, r.y, r.w, r.h) };
    });
    frames.forEach(function (f) {
      var r = frameRect(f);
      Core.flipRect(state.pixels, state.sheetW, state.sheetH, r.x, r.y, r.w, r.h, horizontal);
    });
    var after = frames.map(function (f) {
      var r = frameRect(f);
      return { frame: f, rect: Core.saveRect(state.pixels, state.sheetW, state.sheetH, r.x, r.y, r.w, r.h) };
    });
    pushOp({
      kind: horizontal ? "flip-h" : "flip-v",
      frames: frames,
      saved: saved,
      after: after,
      patch: null
    });
    state.findInfo = null;
    var what = frames.length === 1 ? "frame " + (frames[0] + 1) : frames.length + " frames";
    setMessage("Flipped " + what + " " + (horizontal ? "left to right" : "up to down") + ". One undo takes the flip back.", "ok");
    renderAll();
  }

  function clampPos(x, y) {
    var p = state.patch || (state.ops.length && state.ops[state.ops.length - 1].patch ? state.ops[state.ops.length - 1].patch : null);
    if (!p) return { x: x, y: y };
    return {
      x: Math.max(-(p.w - 1), Math.min(state.fw - 1, Math.round(x))),
      y: Math.max(-(p.h - 1), Math.min(state.fh - 1, Math.round(y)))
    };
  }

  function restoreOp(op) {
    op.saved.forEach(function (s) { Core.restoreRect(state.pixels, state.sheetW, state.sheetH, s.rect); });
  }

  function stampOp(op) {
    op.frames.forEach(function (f, i) {
      var x = op.x, y = op.y;
      if (op.spots && op.spots[i]) { x = op.spots[i].x; y = op.spots[i].y; }
      stampOnFrame(f, x, y, op.patch, op.match);
    });
  }

  function pasteAt(sheetX, sheetY, clickedFrame) {
    if (!state.patch) {
      setMessage("Copy a patch first with the Copy patch tool.", "error");
      return;
    }
    var frames = state.selected.length ? state.selected.slice() : [clickedFrame];
    frames = frames.filter(function (f) { return f >= 0 && f < state.frames; });
    if (!frames.length) { setMessage("Select a target frame first.", "error"); return; }
    var fr = frameRect(clickedFrame);
    var pos = clampPos(sheetX - fr.x, sheetY - fr.y);
    if (state.selected.length === 0) state.selected = [clickedFrame];

    var saved = frames.map(function (f) {
      var r = frameRect(f);
      return { frame: f, rect: Core.saveRect(state.pixels, state.sheetW, state.sheetH, r.x, r.y, r.w, r.h) };
    });
    state.findInfo = null;
    var op = { frames: frames, x: pos.x, y: pos.y, patch: state.patch, saved: saved, match: !!el.match.checked, all: false, kind: "paste" };
    stampOp(op);
    pushOp(op);
    state.pastePos = { x: pos.x, y: pos.y };
    el.px.value = String(pos.x);
    el.py.value = String(pos.y);
    setMessage((frames.length === 1 ? "Patched frame " + (frames[0] + 1) : "Patched " + frames.length + " frames") +
      " with the patch at x " + pos.x + ", y " + pos.y + ".", "ok");
    renderAll();
  }

  function applyToWholeSheet() {
    if (!state.loaded) return;
    if (!state.patch) {
      setMessage("Copy a patch first with the Copy patch tool, then press Apply to whole sheet.", "error");
      return;
    }
    var p = state.patch;
    var pos = clampPos(p.home.relX, p.home.relY);
    var frames = [];
    for (var i = 0; i < state.frames; i++) frames.push(i);
    var saved = frames.map(function (f) {
      var r = frameRect(f);
      return { frame: f, rect: Core.saveRect(state.pixels, state.sheetW, state.sheetH, r.x, r.y, r.w, r.h) };
    });
    state.findInfo = null;
    var op = { frames: frames, x: pos.x, y: pos.y, patch: p, saved: saved, match: !!el.match.checked, all: true, kind: "all" };
    stampOp(op);
    pushOp(op);
    state.pastePos = { x: pos.x, y: pos.y };
    el.px.value = String(pos.x);
    el.py.value = String(pos.y);
    setMessage("Applied the patch to all " + frames.length + " frames at x " + pos.x + ", y " + pos.y +
      ", colours " + (op.match ? "matched to each frame" : "unchanged") + ". One undo takes it all back.", "ok");
    renderAll();
  }

  /* Tick or untick Match colours: re-paint the last patch with the new setting so the two can be compared. */
  function onMatchChange() {
    if (!state.loaded) return;
    var on = !!el.match.checked;
    if (!state.ops.length) {
      renderToolNote();
      return;
    }
    var op = state.ops[state.ops.length - 1];
    if (!op || !op.patch) {
      renderToolNote();
      return;
    }
    op.match = on;
    restoreOp(op);
    stampOp(op);
    var what = op.frames.length === 1 ? "frame " + (op.frames[0] + 1) : op.frames.length + " frames";
    setMessage("Last patch on " + what + " re-painted with Match colours " + (on ? "on" : "off") + ".", "ok");
    renderAll();
  }

  /*
   * Find the patch spot on every other frame, plain pixel comparison, and paste
   * it on the frames that score at or above the threshold. Weak frames are
   * marked in the preview strip and left alone. One undo op for the whole run.
   */
  function findOnAllFrames() {
    if (!state.loaded) return;
    if (!state.patch) {
      setMessage("Copy a patch first with the Copy patch tool, then press Find on all frames.", "error");
      return;
    }
    var radius = toInt(el.radius.value, 0, 32, 6);
    el.radius.value = String(radius);
    var p = state.patch;
    var results = Core.findBestSpots({
      data: state.pixels,
      width: state.sheetW,
      height: state.sheetH,
      fw: state.fw,
      fh: state.fh,
      cols: state.cols,
      rows: state.rows,
      exampleFrame: p.home.frame,
      relX: p.home.relX,
      relY: p.home.relY,
      patchW: p.w,
      patchH: p.h,
      radius: radius,
      threshold: Core.FACE_WEAK_SCORE
    });
    var placed = results.filter(function (r) { return r.placed; });
    var weak = results.filter(function (r) { return r.weak; });
    var searched = results.length - 1;
    state.findInfo = { radius: radius, threshold: Core.FACE_WEAK_SCORE, results: results };

    if (placed.length) {
      var saved = placed.map(function (r) {
        var fr = frameRect(r.frame);
        return { frame: r.frame, rect: Core.saveRect(state.pixels, state.sheetW, state.sheetH, fr.x, fr.y, fr.w, fr.h) };
      });
      var op = {
        frames: placed.map(function (r) { return r.frame; }),
        spots: placed.map(function (r) { return { frame: r.frame, x: r.x, y: r.y }; }),
        x: p.home.relX, y: p.home.relY,
        patch: p, saved: saved, match: !!el.match.checked, all: false, kind: "find"
      };
      stampOp(op);
      pushOp(op);
    }
    var pct = Math.round(Core.FACE_WEAK_SCORE * 100);
    var msg = "Searched " + searched + (searched === 1 ? " frame" : " frames") + " within " + radius + " px. Placed the patch on " + placed.length + " of " + searched + ".";
    if (weak.length) {
      msg += " " + weak.length + (weak.length === 1 ? " frame" : " frames") + " scored under " + pct + "% and " + (weak.length === 1 ? "was" : "were") +
        " left for you to place by hand: " + weak.map(function (r) { return "frame " + (r.frame + 1) + " (" + Math.round(r.score * 100) + "%)"; }).join(", ") + ".";
    } else {
      msg += " All searched frames scored " + pct + "% or higher.";
    }
    if (placed.length) msg += " One undo takes the find and paste back.";
    setMessage(msg, weak.length ? "" : "ok");
    renderAll();
  }

  function moveLastOp(nx, ny) {
    if (!state.ops.length) {
      var p = clampPos(nx, ny);
      state.pastePos = p;
      el.px.value = String(p.x);
      el.py.value = String(p.y);
      return;
    }
    var op = state.ops[state.ops.length - 1];
    if (!op || !op.patch) {
      // The last step is a draw stroke or a flip, not a patch: arrows and x/y boxes leave it alone.
      el.px.value = String(state.pastePos.x);
      el.py.value = String(state.pastePos.y);
      return;
    }
    if (op.spots) {
      // A finder op places each frame at its own spot; arrows and x/y boxes do not move it.
      el.px.value = String(state.pastePos.x);
      el.py.value = String(state.pastePos.y);
      return;
    }
    var pos = clampPos(nx, ny);
    restoreOp(op);
    op.x = pos.x;
    op.y = pos.y;
    stampOp(op);
    state.pastePos = { x: pos.x, y: pos.y };
    el.px.value = String(pos.x);
    el.py.value = String(pos.y);
    renderAll();
  }

  function describeOp(op) {
    var what = op.frames.length === 1 ? "frame " + (op.frames[0] + 1) : op.frames.length + " frames";
    if (op.kind === "draw" || op.kind === "erase") return "the last draw on " + what;
    if (op.kind === "flip-h" || op.kind === "flip-v") return "the last flip on " + what;
    return "the last patch on " + what;
  }

  function undoLast() {
    if (!state.ops.length) return;
    var op = state.ops.pop();
    restoreOp(op);
    if (op.kind === "find") state.findInfo = null;
    state.redo.push(op);
    setMessage("Undid " + describeOp(op) + ".", "ok");
    renderAll();
  }

  function redoLast() {
    if (!state.redo.length) return;
    var op = state.redo.pop();
    if (typeof op.kind === "string" && (op.kind === "draw" || op.kind === "erase" || op.kind === "flip-h" || op.kind === "flip-v")) {
      op.after.forEach(function (s) { Core.restoreRect(state.pixels, state.sheetW, state.sheetH, s.rect); });
    } else {
      stampOp(op);
    }
    state.ops.push(op);
    setMessage("Redid " + describeOp(op) + ".", "ok");
    renderAll();
  }

  /* ---------- export ---------- */

  function exportPng() {
    if (!state.loaded) return;
    var png;
    try {
      png = Core.formatPng(state.pixels, state.sheetW, state.sheetH);
    } catch (err) {
      setMessage("Export failed: " + (err && err.message ? err.message : "unknown error") + ".", "error");
      return;
    }
    var base = (state.fileName || "sheet").replace(/\.[^.]+$/, "") || "sheet";
    var name = base + "-patched.png";
    var blob = new Blob([png], { type: "image/png" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    setMessage("Exported " + name + " (" + state.sheetW + " x " + state.sheetH + " px, same size and layout as the original).", "ok");
  }

  /* ---------- keyboard nudge ---------- */

  function onKeyDown(e) {
    var tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : "";
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    if (!state.loaded || !state.ops.length) return;
    var dx = 0, dy = 0;
    if (e.key === "ArrowLeft") dx = -1;
    else if (e.key === "ArrowRight") dx = 1;
    else if (e.key === "ArrowUp") dy = -1;
    else if (e.key === "ArrowDown") dy = 1;
    else return;
    if (e.preventDefault) e.preventDefault();
    var op = state.ops[state.ops.length - 1];
    if (!op || !op.patch) return;
    moveLastOp(op.x + dx, op.y + dy);
  }

  /* ---------- init ---------- */

  function init(options) {
    if (options) {
      deps.detectTileSize = options.detectTileSize || null;
      deps.fallbackTileSize = options.fallbackTileSize || null;
    }
    el.msg = document.getElementById("sprite-message");
    el.section = document.getElementById("sprite-section");
    el.dropzone = document.getElementById("sprite-dropzone");
    el.fileInput = document.getElementById("sprite-file-input");
    el.fw = document.getElementById("sf-w");
    el.fh = document.getElementById("sf-h");
    el.cols = document.getElementById("sf-cols");
    el.applyGridBtn = document.getElementById("sf-apply-grid");
    el.gridNote = document.getElementById("sf-grid-note");
    el.canvas = document.getElementById("sf-canvas");
    el.toolNote = document.getElementById("sf-tool-note");
    el.toolBtns = document.querySelectorAll("[data-sf-tool]");
    el.undo = document.getElementById("sf-undo");
    el.exportBtn = document.getElementById("sf-export");
    el.px = document.getElementById("sf-px");
    el.py = document.getElementById("sf-py");
    el.match = document.getElementById("sf-match");
    el.applyAll = document.getElementById("sf-apply-all");
    el.findAll = document.getElementById("sf-find-all");
    el.radius = document.getElementById("sf-radius");
    el.selNote = document.getElementById("sf-selection-note");
    el.preview = document.getElementById("sf-preview");
    el.panel = document.getElementById("panel-sprite");
    el.redo = document.getElementById("sf-redo");
    el.flipH = document.getElementById("sf-flip-h");
    el.flipV = document.getElementById("sf-flip-v");
    el.onion = document.getElementById("sf-onion");
    el.palette = document.getElementById("sf-palette");
    el.hex = document.getElementById("sf-hex");
    el.brush = document.getElementById("sf-brush");
    if (!el.msg || !el.canvas) return;

    el.dropzone.addEventListener("click", function () { el.fileInput.click(); });
    el.dropzone.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        el.fileInput.click();
      }
    });
    el.fileInput.addEventListener("change", function () {
      if (el.fileInput.files && el.fileInput.files[0]) loadFile(el.fileInput.files[0]);
      el.fileInput.value = "";
    });
    ["dragenter", "dragover"].forEach(function (type) {
      el.dropzone.addEventListener(type, function (e) {
        e.preventDefault();
        el.dropzone.classList.add("is-drag");
      });
    });
    ["dragleave", "dragend"].forEach(function (type) {
      el.dropzone.addEventListener(type, function () { el.dropzone.classList.remove("is-drag"); });
    });
    el.dropzone.addEventListener("drop", function (e) {
      e.preventDefault();
      el.dropzone.classList.remove("is-drag");
      var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) loadFile(file);
    });

    el.applyGridBtn.addEventListener("click", function () { applyGrid(true); });
    [el.fw, el.fh, el.cols].forEach(function (inp) {
      inp.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); applyGrid(true); }
      });
    });

    Array.prototype.forEach.call(el.toolBtns, function (b) {
      b.addEventListener("click", function () { setTool(b.getAttribute("data-sf-tool")); });
    });

    el.canvas.addEventListener("pointerdown", onPointerDown);
    el.canvas.addEventListener("pointermove", onPointerMove);
    el.canvas.addEventListener("pointerup", onPointerUp);
    el.canvas.addEventListener("pointercancel", onPointerUp);
    el.undo.addEventListener("click", undoLast);
    if (el.redo) el.redo.addEventListener("click", redoLast);
    if (el.flipH) el.flipH.addEventListener("click", function () { flipSelected(true); });
    if (el.flipV) el.flipV.addEventListener("click", function () { flipSelected(false); });
    if (el.onion) el.onion.addEventListener("change", function () { renderSheet(); });
    if (el.hex) {
      el.hex.value = hexOf(state.color);
      el.hex.addEventListener("change", onHexChange);
      el.hex.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); onHexChange(); }
      });
    }
    if (el.brush) el.brush.addEventListener("change", function () { renderToolNote(); });
    el.exportBtn.addEventListener("click", exportPng);
    el.applyAll.addEventListener("click", applyToWholeSheet);
    el.findAll.addEventListener("click", findOnAllFrames);
    el.match.addEventListener("change", onMatchChange);
    el.panel.addEventListener("keydown", onKeyDown);

    function onPosInput() {
      var x = parseInt(el.px.value, 10), y = parseInt(el.py.value, 10);
      if (!isFinite(x)) x = state.pastePos.x;
      if (!isFinite(y)) y = state.pastePos.y;
      moveLastOp(x, y);
    }
    el.px.addEventListener("change", onPosInput);
    el.py.addEventListener("change", onPosInput);
  }

  window.PixelSmithSpriteUI = { init: init };
})();
