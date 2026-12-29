/*
 * PixelSmith sprite tab: manual part swap.
 * Load a sprite sheet, guess/change the frame grid, select frames, copy a
 * patch from one frame, paste it on other frames, nudge it, undo, export.
 */
(function () {
  "use strict";

  var Core = window.PixelSmithSpriteCore;
  var Anim = window.PixelSmithSpriteAnim;
  var Convert = window.PixelSmithSpriteConvert;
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
    targetPalette: [], // colours for Recolour sheet: [{ r, g, b }]
    recolorBefore: null, // sheet pixels just before the last recolour (preview "Before")
    outlineColor: { r: 0, g: 0, b: 0 }, // colour used by the Outline buttons
    shadowColor: { r: 0, g: 0, b: 0 }, // colour used by the Shadow button
    redo: []          // ops taken back by undo, ready to redo
  };

  /* Preview panel state. This view only reads the sheet pixels. */
  var anim = {
    fw: 16,
    fh: 16,
    cols: 1,
    rows: 1,
    sequence: [],
    key: "",
    pos: 0,
    fps: 8,
    playing: false,
    timer: null,
    bgMode: "checker",
    bgColor: { r: 128, g: 128, b: 128 }
  };

  function setMessage(text, kind) {
    if (!el.msg) return;
    el.msg.textContent = text || "";
    el.msg.classList.remove("is-error", "is-ok");
    if (kind === "error") el.msg.classList.add("is-error");
    if (kind === "ok") el.msg.classList.add("is-ok");
  }

  function setRecolorNote(text, kind) {
    if (!el.rNote) return;
    el.rNote.textContent = text || "";
    el.rNote.classList.remove("is-error", "is-ok");
    if (kind === "error") el.rNote.classList.add("is-error");
    if (kind === "ok") el.rNote.classList.add("is-ok");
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
      state.recolorBefore = null;
      state.outlineColor = Core.defaultOutlineColor(state.pixels);
      if (el.outlineHex) el.outlineHex.value = hexOf(state.outlineColor);
      state.shadowColor = { r: 0, g: 0, b: 0 };
      if (el.shadowHex) el.shadowHex.value = "#000000";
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
      renderRecolorPreview();
      renderConvert();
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
    syncAnimGridFromSheet();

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

  /* ---------- sheet recolour to a target palette ---------- */

  function renderTargetPalette() {
    if (!el.rPalette) return;
    el.rPalette.innerHTML = "";
    if (!state.targetPalette.length) {
      var empty = document.createElement("span");
      empty.className = "sf-empty";
      empty.textContent = "No target colours yet.";
      el.rPalette.appendChild(empty);
      return;
    }
    state.targetPalette.forEach(function (c) {
      var sw = document.createElement("span");
      sw.className = "sf-swatch";
      sw.style.background = hexOf(c);
      sw.title = hexOf(c);
      sw.setAttribute("aria-label", "Palette colour " + hexOf(c));
      el.rPalette.appendChild(sw);
    });
  }

  function loadPaletteFile(file) {
    if (!file || !file.type || file.type.indexOf("image/") !== 0) {
      setRecolorNote("That file is not an image. Drop a palette .png file.", "error");
      return;
    }
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      if (!img.naturalWidth || !img.naturalHeight) {
        setRecolorNote("Could not read the palette image size.", "error");
        return;
      }
      var imageData;
      try {
        imageData = readPixels(img);
      } catch (err) {
        setRecolorNote("Could not read the palette image pixels. The browser blocked it.", "error");
        return;
      }
      var cols = Core.colorsFromImage(imageData.data, 256);
      if (!cols.length) {
        setRecolorNote("No opaque colours were found in that palette image.", "error");
        return;
      }
      state.targetPalette = cols;
      renderTargetPalette();
      renderRecolorPreview();
      renderConvert();
      setRecolorNote("Read " + cols.length + " " + (cols.length === 1 ? "colour" : "colours") + " from the palette image.", "ok");
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      setRecolorNote("Could not open that palette image.", "error");
    };
    img.src = url;
  }

  function addTargetColor() {
    var c = parseHex(el.rHex.value);
    if (!c) {
      setRecolorNote("Enter a colour as #rgb or #rrggbb, for example #ffcc00.", "error");
      return;
    }
    var hex = hexOf(c);
    var already = state.targetPalette.some(function (x) { return hexOf(x) === hex; });
    if (already) {
      setRecolorNote(hex + " is already in the target palette.", "");
      return;
    }
    state.targetPalette.push(c);
    renderTargetPalette();
    renderRecolorPreview();
    renderConvert();
    setRecolorNote("Added " + hex + " to the target palette (" + state.targetPalette.length + " " + (state.targetPalette.length === 1 ? "colour" : "colours") + ").", "ok");
  }

  function drawScaledPreview(canvas, data) {
    if (!canvas) return;
    var W = state.sheetW, H = state.sheetH;
    var z = Math.floor(Math.min(280 / W, 180 / H));
    if (z < 1) z = 1;
    if (z > 4) z = 4;
    canvas.width = W * z;
    canvas.height = H * z;
    var ctx = canvas.getContext("2d");
    var img = ctx.createImageData(W * z, H * z);
    var out = img.data;
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) {
        var si = (y * W + x) * 4;
        for (var dy = 0; dy < z; dy++) {
          for (var dx = 0; dx < z; dx++) {
            var di = ((y * z + dy) * W * z + (x * z + dx)) * 4;
            out[di] = data[si];
            out[di + 1] = data[si + 1];
            out[di + 2] = data[si + 2];
            out[di + 3] = data[si + 3];
          }
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function renderRecolorPreview() {
    if (!el.rBefore || !el.rAfter) return;
    if (!state.loaded) {
      el.rBefore.hidden = true;
      el.rAfter.hidden = true;
      el.rEmpty.hidden = false;
      return;
    }
    drawScaledPreview(el.rBefore, state.recolorBefore || state.pixels);
    el.rBefore.hidden = false;
    var after = null;
    if (state.targetPalette.length) {
      try {
        after = (el.rRamp && el.rRamp.checked) ? Core.recolorRamp(state.pixels, state.targetPalette) : Core.recolorNearest(state.pixels, state.targetPalette);
      } catch (err) {
        after = null;
      }
    }
    if (after) {
      drawScaledPreview(el.rAfter, after);
      el.rAfter.hidden = false;
      el.rEmpty.hidden = true;
    } else {
      el.rAfter.hidden = true;
      el.rEmpty.hidden = false;
    }
  }

  function runRecolor() {
    if (!state.loaded) {
      setRecolorNote("Load a sheet first.", "error");
      return;
    }
    if (!state.targetPalette.length) {
      setRecolorNote("Add palette colours first: drop a palette image or add a hex colour.", "error");
      return;
    }
    var ramp = !!(el.rRamp && el.rRamp.checked);
    var before = Core.copyPixels(state.pixels);
    var result;
    try {
      result = ramp ? Core.recolorRamp(state.pixels, state.targetPalette) : Core.recolorNearest(state.pixels, state.targetPalette);
    } catch (err) {
      setRecolorNote("Recolour failed: " + (err && err.message ? err.message : "unknown error") + ".", "error");
      return;
    }
    var saved = [{ frame: 0, rect: Core.saveRect(state.pixels, state.sheetW, state.sheetH, 0, 0, state.sheetW, state.sheetH) }];
    var after = [{ frame: 0, rect: Core.saveRect(result, state.sheetW, state.sheetH, 0, 0, state.sheetW, state.sheetH) }];
    state.pixels = result;
    state.recolorBefore = before;
    state.findInfo = null;
    var frames = [];
    for (var i = 0; i < state.frames; i++) frames.push(i);
    pushOp({ kind: "recolor", frames: frames, saved: saved, after: after, patch: null, ramp: ramp });
    setRecolorNote("Recoloured the sheet to " + state.targetPalette.length + " palette " + (state.targetPalette.length === 1 ? "colour" : "colours") + " (" + (ramp ? "ramp mode" : "nearest mode") + "). One undo puts the old sheet back.", "ok");
    renderAll();
    renderRecolorPreview();
  }

  /* ---------- 1 pixel outline on frames or the whole sheet ---------- */

  function onOutlineHexChange() {
    var c = parseHex(el.outlineHex.value);
    if (!c) {
      setMessage("Enter outline colour as #rgb or #rrggbb, for example #000000.", "error");
      el.outlineHex.value = hexOf(state.outlineColor);
      return;
    }
    state.outlineColor = c;
    el.outlineHex.value = hexOf(c);
  }

  /*
   * Press Outline outside/inside. Selected frames are outlined when there are
   * any; with no frame selected the whole sheet is outlined.
   */
  function outlineFrames(mode) {
    if (!state.loaded) {
      setMessage("Load a sheet first.", "error");
      return;
    }
    var c = parseHex(el.outlineHex.value);
    if (!c) {
      setMessage("Enter outline colour as #rgb or #rrggbb, for example #000000.", "error");
      el.outlineHex.value = hexOf(state.outlineColor);
      return;
    }
    state.outlineColor = c;
    el.outlineHex.value = hexOf(c);
    var strength = el.outlineStrength && el.outlineStrength.value === "soft" ? 128 : 255;

    var frames = state.selected.slice().filter(function (f) { return f >= 0 && f < state.frames; });
    var wholeSheet = false;
    if (!frames.length) {
      wholeSheet = true;
      for (var i = 0; i < state.frames; i++) frames.push(i);
    }
    if (!frames.length) {
      setMessage("There are no frames to outline.", "error");
      return;
    }

    var saved = frames.map(function (f) {
      var r = frameRect(f);
      return { frame: f, rect: Core.saveRect(state.pixels, state.sheetW, state.sheetH, r.x, r.y, r.w, r.h) };
    });
    var written = 0;
    frames.forEach(function (f) {
      var r = frameRect(f);
      written += Core.outlineFrame(state.pixels, state.sheetW, state.sheetH, r, mode, state.outlineColor, strength);
    });
    if (!written) {
      setMessage("No outline pixels were " + (mode === "inside" ? "covered" : "added") + ". There is no empty pixel next to the shape inside the frame border.", "");
      renderAll();
      renderRecolorPreview();
      return;
    }
    var after = frames.map(function (f) {
      var r = frameRect(f);
      return { frame: f, rect: Core.saveRect(state.pixels, state.sheetW, state.sheetH, r.x, r.y, r.w, r.h) };
    });
    pushOp({
      kind: mode === "inside" ? "outline-inside" : "outline-outside",
      frames: frames,
      saved: saved,
      after: after,
      patch: null
    });
    state.findInfo = null;
    var what = wholeSheet
      ? "the whole sheet (" + frames.length + (frames.length === 1 ? " frame" : " frames") + ")"
      : frames.length === 1 ? "frame " + (frames[0] + 1) : frames.length + " frames";
    setMessage("Outlined " + what + " " + (mode === "inside" ? "inside" : "outside") + " (" + (strength === 255 ? "full opaque" : "partly see-through") + "). One undo takes the outline back.", "ok");
    renderAll();
    renderRecolorPreview();
  }

  /* ---------- soft drop shadow on frames or the whole sheet ---------- */

  function onShadowHexChange() {
    var c = parseHex(el.shadowHex.value);
    if (!c) {
      setMessage("Enter shadow colour as #rgb or #rrggbb, for example #000000.", "error");
      el.shadowHex.value = hexOf(state.shadowColor);
      return;
    }
    state.shadowColor = c;
    el.shadowHex.value = hexOf(c);
  }

  /*
   * Press Add shadow. Selected frames get the shadow when there are any;
   * with no frame selected the whole sheet does. One press is one undo step.
   * The shadow is built from each frame's own shape, squashed flat and moved
   * down by the offset. It is only painted on empty pixels. In the last frame
   * row it may go below the frame into extra sheet rows; elsewhere it clips.
   */
  function shadowFrames() {
    if (!state.loaded) {
      setMessage("Load a sheet first.", "error");
      return;
    }
    var c = parseHex(el.shadowHex.value);
    if (!c) {
      setMessage("Enter shadow colour as #rgb or #rrggbb, for example #000000.", "error");
      el.shadowHex.value = hexOf(state.shadowColor);
      return;
    }
    state.shadowColor = c;
    el.shadowHex.value = hexOf(c);
    var offset = toInt(el.shadowOffset.value, 0, 32, 2);
    el.shadowOffset.value = String(offset);
    var see = parseInt(el.shadowSeethrough.value, 10);
    if (see !== 25 && see !== 40 && see !== 60) see = 40;
    var alpha = Math.round(255 * (1 - see / 100));
    var blur = toInt(el.shadowBlur.value, 1, 2, 1);
    el.shadowBlur.value = String(blur);

    var frames = state.selected.slice().filter(function (f) { return f >= 0 && f < state.frames; });
    var wholeSheet = false;
    if (!frames.length) {
      wholeSheet = true;
      for (var i = 0; i < state.frames; i++) frames.push(i);
    }
    if (!frames.length) {
      setMessage("There are no frames to add a shadow to.", "error");
      return;
    }

    // Extra sheet rows below the last frame row are the only room below a frame.
    var areas = frames.map(function (f) {
      var r = frameRect(f);
      var row = Math.floor(f / state.cols);
      var below = row === state.rows - 1 ? Math.max(0, state.sheetH - (r.y + r.h)) : 0;
      var h = Math.min(state.sheetH - r.y, r.h + below);
      return { frame: f, below: below, rect: { x: r.x, y: r.y, w: r.w, h: h } };
    });
    var saved = areas.map(function (a) {
      return { frame: a.frame, rect: Core.saveRect(state.pixels, state.sheetW, state.sheetH, a.rect.x, a.rect.y, a.rect.w, a.rect.h) };
    });

    var written = 0, clippedFrames = [];
    frames.forEach(function (f, idx) {
      var r = frameRect(f);
      var res = Core.shadowFrame(state.pixels, state.sheetW, state.sheetH, r, state.shadowColor, alpha, offset, blur, areas[idx].below);
      written += res.written;
      if (res.clipped) clippedFrames.push(f);
    });
    if (!written) {
      setMessage("No shadow pixels were added. The target frames have no solid pixels or no empty pixels under the shape.", "");
      renderAll();
      renderRecolorPreview();
      return;
    }

    var after = areas.map(function (a) {
      return { frame: a.frame, rect: Core.saveRect(state.pixels, state.sheetW, state.sheetH, a.rect.x, a.rect.y, a.rect.w, a.rect.h) };
    });
    pushOp({ kind: "shadow", frames: frames, saved: saved, after: after, patch: null });
    state.findInfo = null;

    var what = wholeSheet
      ? "the whole sheet (" + frames.length + (frames.length === 1 ? " frame" : " frames") + ")"
      : frames.length === 1 ? "frame " + (frames[0] + 1) : frames.length + " frames";
    var msg = "Added shadow to " + what + " (" + see + "% see-through, " + blur + " px soft edge, " + offset + " px below the shape).";
    if (clippedFrames.length) {
      var clipWhat = clippedFrames.length === frames.length
        ? (frames.length === 1 ? "frame " + (frames[0] + 1) : "all " + frames.length + " frames")
        : clippedFrames.map(function (f) { return "frame " + (f + 1); }).join(", ");
      msg += " Shadow was clipped at the bottom of " + clipWhat + " because there is no room below the frame.";
    }
    msg += " One undo takes the shadow back.";
    setMessage(msg, clippedFrames.length ? "" : "ok");
    renderAll();
    renderRecolorPreview();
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
    state.ops.forEach(function (op) {
      if (op.kind === "recolor" || op.kind === "shadow") return;
      op.frames.forEach(function (f) { patched[f] = true; });
    });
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
    renderAnim();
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
    if (op.kind === "recolor") return "the sheet recolour";
    if (op.kind === "newsheet") return "the new sheet";
    if (op.kind === "outline-outside" || op.kind === "outline-inside") return "the last outline on " + what;
    if (op.kind === "shadow") return "the last shadow on " + what;
    return "the last patch on " + what;
  }

  function undoLast() {
    if (!state.ops.length) return;
    var op = state.ops.pop();
    if (op.kind === "newsheet") {
      applySheetSnapshot(op.prev);
    } else {
      restoreOp(op);
      if (op.kind === "find") state.findInfo = null;
    }
    state.redo.push(op);
    setMessage("Undid " + describeOp(op) + ".", "ok");
    renderAll();
    renderRecolorPreview();
  }

  function redoLast() {
    if (!state.redo.length) return;
    var op = state.redo.pop();
    if (op.kind === "newsheet") {
      applySheetSnapshot(op.next);
    } else if (typeof op.kind === "string" && (op.kind === "draw" || op.kind === "erase" || op.kind === "flip-h" || op.kind === "flip-v" || op.kind === "recolor" || op.kind === "outline-outside" || op.kind === "outline-inside" || op.kind === "shadow")) {
      op.after.forEach(function (s) { Core.restoreRect(state.pixels, state.sheetW, state.sheetH, s.rect); });
    } else {
      stampOp(op);
    }
    state.ops.push(op);
    setMessage("Redid " + describeOp(op) + ".", "ok");
    renderAll();
    renderRecolorPreview();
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

  /* ---------- animation preview (view only, no sheet changes) ---------- */

  function syncAnimGridFromSheet() {
    if (!el.animFw || !Anim) return;
    stopAnimTimer();
    anim.fw = state.fw;
    anim.fh = state.fh;
    anim.cols = state.cols;
    anim.rows = state.rows;
    el.animFw.value = String(state.fw);
    el.animFh.value = String(state.fh);
    el.animCols.value = String(state.cols);
    el.animRows.value = String(state.rows);
    anim.key = "";
    anim.pos = 0;
  }

  function applyAnimGridInputs() {
    if (!state.loaded || !el.animFw || !Anim) return;
    anim.fw = toInt(el.animFw.value, 1, 512, anim.fw || 16);
    anim.fh = toInt(el.animFh.value, 1, 512, anim.fh || 16);
    anim.cols = toInt(el.animCols.value, 1, 64, anim.cols || 1);
    anim.rows = toInt(el.animRows.value, 1, 64, anim.rows || 1);
    if (anim.cols * anim.rows > 512) anim.rows = Math.max(1, Math.floor(512 / anim.cols));
    el.animFw.value = String(anim.fw);
    el.animFh.value = String(anim.fh);
    el.animCols.value = String(anim.cols);
    el.animRows.value = String(anim.rows);
    anim.key = "";
    anim.pos = 0;
    renderAnim();
  }

  function stopAnimTimer() {
    if (anim.timer) { clearInterval(anim.timer); anim.timer = null; }
    anim.playing = false;
    if (el.animPlay) el.animPlay.textContent = "Play";
  }

  function animTick() {
    if (!anim.sequence.length) return;
    anim.pos = (anim.pos + 1) % anim.sequence.length;
    drawAnimFrame();
  }

  function startAnimTimer() {
    stopAnimTimer();
    if (!anim.sequence || anim.sequence.length < 2) return;
    anim.playing = true;
    if (el.animPlay) el.animPlay.textContent = "Pause";
    anim.timer = setInterval(animTick, Math.max(16, 1000 / anim.fps));
  }

  function toggleAnim() {
    if (!state.loaded) return;
    if (anim.playing) stopAnimTimer();
    else startAnimTimer();
  }

  function onAnimFpsChange() {
    if (!el.animFps) return;
    var v = parseInt(el.animFps.value, 10);
    if (!isFinite(v)) v = 8;
    v = Math.max(1, Math.min(60, v));
    anim.fps = v;
    el.animFps.value = String(v);
    if (anim.playing) {
      if (anim.timer) clearInterval(anim.timer);
      anim.timer = setInterval(animTick, Math.max(16, 1000 / anim.fps));
    }
    if (state.loaded) renderAnim();
  }

  function onAnimScrub() {
    if (!anim.sequence.length) return;
    var p = parseInt(el.animScrub.value, 10);
    if (!isFinite(p)) p = 0;
    anim.pos = Math.max(0, Math.min(anim.sequence.length - 1, p));
    stopAnimTimer();
    drawAnimFrame();
  }

  function onAnimBgChange() {
    anim.bgMode = el.animBg && el.animBg.value === "flat" ? "flat" : "checker";
    if (el.animBgColor) {
      var c = parseHex(el.animBgColor.value);
      if (c) anim.bgColor = c;
    }
    if (state.loaded) renderAnim();
  }

  function paintFrame(canvas, fr, scale) {
    var outW = fr.w * scale, outH = fr.h * scale;
    canvas.width = outW;
    canvas.height = outH;
    var ctx = canvas.getContext("2d");
    if (!ctx) return;
    var img = ctx.createImageData(outW, outH);
    if (!img || !img.data) return;
    var out = img.data;
    var px = state.pixels, W = state.sheetW, H = state.sheetH;
    var flat = anim.bgColor;
    var flatOn = anim.bgMode === "flat";
    for (var oy = 0; oy < outH; oy++) {
      var sy = fr.y + Math.floor(oy / scale);
      for (var ox = 0; ox < outW; ox++) {
        var sx = fr.x + Math.floor(ox / scale);
        var sr = 0, sg = 0, sb = 0, sa = 0;
        if (sx >= 0 && sy >= 0 && sx < W && sy < H) {
          var si = (sy * W + sx) * 4;
          sr = px[si]; sg = px[si + 1]; sb = px[si + 2]; sa = px[si + 3];
        }
        var br, bg, bb;
        if (flatOn) { br = flat.r; bg = flat.g; bb = flat.b; }
        else if (((Math.floor(ox / 8) + Math.floor(oy / 8)) & 1) === 0) { br = 204; bg = 208; bb = 214; }
        else { br = 148; bg = 154; bb = 164; }
        var di = (oy * outW + ox) * 4;
        if (sa === 255) { out[di] = sr; out[di + 1] = sg; out[di + 2] = sb; }
        else if (sa === 0) { out[di] = br; out[di + 1] = bg; out[di + 2] = bb; }
        else {
          var inv = 255 - sa;
          out[di] = Math.round((sr * sa + br * inv) / 255);
          out[di + 1] = Math.round((sg * sa + bg * inv) / 255);
          out[di + 2] = Math.round((sb * sa + bb * inv) / 255);
        }
        out[di + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function buildAnimStrip() {
    if (!el.animStrip) return;
    el.animStrip.innerHTML = "";
    var total = anim.cols * anim.rows;
    var s = Math.max(1, Math.min(4, Math.floor(64 / Math.max(anim.fw, anim.fh))));
    for (var i = 0; i < total; i++) {
      var fr = Anim.frameRect(i, anim.cols, anim.rows, anim.fw, anim.fh);
      if (!fr) continue;
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sf-anim-frame";
      btn.setAttribute("data-frame", String(i));
      btn.title = "Frame " + (i + 1) + " (row " + (fr.row + 1) + ", column " + (fr.col + 1) + ")";
      var c = document.createElement("canvas");
      paintFrame(c, fr, s);
      var label = document.createElement("span");
      label.textContent = String(i + 1);
      btn.appendChild(c);
      btn.appendChild(label);
      btn.addEventListener("click", function () {
        var fi = parseInt(this.getAttribute("data-frame"), 10);
        var at = anim.sequence.indexOf(fi);
        if (at < 0) return;
        stopAnimTimer();
        anim.pos = at;
        drawAnimFrame();
      });
      el.animStrip.appendChild(btn);
    }
  }

  function drawAnimFrame() {
    if (!state.loaded || !Anim || !el.animMain || !anim.sequence.length) return;
    var fr = Anim.frameRect(anim.sequence[anim.pos], anim.cols, anim.rows, anim.fw, anim.fh);
    if (!fr) return;
    var z = Math.max(1, state.zoom || 1);
    paintFrame(el.animMain, fr, z);
    if (el.animScrub) el.animScrub.value = String(anim.pos);
    if (el.animFrameLabel) {
      el.animFrameLabel.textContent = "Frame " + (anim.pos + 1) + " of " + anim.sequence.length +
        " (sheet frame " + (fr.index + 1) + ")";
    }
    if (el.animStrip) {
      Array.prototype.forEach.call(el.animStrip.children, function (btn) {
        var fi = parseInt(btn.getAttribute("data-frame"), 10);
        var at = anim.sequence.indexOf(fi);
        btn.classList.toggle("is-current", at === anim.pos);
        btn.classList.toggle("is-outside", at < 0);
      });
    }
  }

  function renderAnim() {
    if (!state.loaded || !Anim || !el.animMain) return;
    var mode = el.animRange ? el.animRange.value : "all";
    var seq = Anim.frameSequence(anim.cols, anim.rows, mode, state.selected);
    var key = anim.fw + "x" + anim.fh + ":" + anim.cols + "x" + anim.rows + ":" + mode + ":" + seq.join(",");
    if (key !== anim.key) {
      anim.key = key;
      anim.pos = 0;
    }
    anim.sequence = seq;
    if (!seq.length) {
      anim.pos = 0;
      stopAnimTimer();
      if (el.animStrip) el.animStrip.innerHTML = "";
      if (el.animFrameLabel) el.animFrameLabel.textContent = "No frames";
      if (el.animNote) el.animNote.textContent = "The preview grid has no frames. Set frame width, height, columns and rows.";
      if (el.animScrub) { el.animScrub.max = "0"; el.animScrub.value = "0"; el.animScrub.disabled = true; }
      if (el.animPlay) el.animPlay.disabled = true;
      el.animMain.width = 0;
      el.animMain.height = 0;
      return;
    }
    if (anim.pos >= seq.length) anim.pos = 0;
    if (seq.length < 2) stopAnimTimer();

    if (el.animScrub) {
      el.animScrub.max = String(seq.length - 1);
      el.animScrub.value = String(anim.pos);
      el.animScrub.disabled = seq.length < 2;
    }
    if (el.animPlay) el.animPlay.disabled = seq.length < 2;

    var total = anim.cols * anim.rows;
    var hasSel = state.selected.some(function (f) { return f >= 0 && f < total; });
    var note;
    if (mode === "row") {
      if (hasSel) {
        var row = Math.floor(seq[0] / anim.cols);
        note = "Playing row " + (row + 1) + " (frames " + (seq[0] + 1) + "-" + (seq[seq.length - 1] + 1) +
          ") on a loop at " + anim.fps + " fps";
      } else {
        note = "No frame selected, so all " + seq.length + " frames play in order on a loop at " + anim.fps + " fps";
      }
    } else {
      note = "Playing all " + seq.length + " frames in order on a loop at " + anim.fps + " fps";
    }
    note += "; background: " + (anim.bgMode === "checker" ? "checkerboard" : "flat colour") +
      ". The big frame uses the sheet scale (" + (state.zoom || 1) + "x) with no smoothing.";
    if (el.animNote) el.animNote.textContent = note;

    buildAnimStrip();
    drawAnimFrame();
  }

  /* ---------- photo or sketch to pixel sprite ---------- */

  var conv = {
    loaded: false,
    fileName: "",
    width: 0,
    height: 0,
    pixels: null,
    image: null,
    pickBg: false,
    crop: { x: 0, y: 0, w: 0, h: 0 },
    drag: null,
    timer: null,
    result: null
  };

  function setConvMessage(text, kind) {
    if (!el.psMsg) return;
    el.psMsg.textContent = text || "";
    el.psMsg.classList.remove("is-error", "is-ok");
    if (kind === "error") el.psMsg.classList.add("is-error");
    if (kind === "ok") el.psMsg.classList.add("is-ok");
  }

  function edgeWord(keep) {
    if (keep >= 100) return "no blur";
    if (keep >= 60) return "light blur";
    if (keep >= 30) return "medium blur";
    return "strong blur";
  }

  /* Rebuild the Colours list: True colours, Photo palette, and Loaded palette when one is loaded. */
  function syncConvPaletteOptions() {
    if (!el.psPaletteSource) return;
    var hasRecolour = !!(state.targetPalette && state.targetPalette.length);
    var hasSheet = !!(state.loaded && state.palette && state.palette.length);
    var loadedLabel = "Loaded palette (none loaded)";
    if (hasRecolour) loadedLabel = "Loaded palette (recolour palette, " + state.targetPalette.length + " colours)";
    else if (hasSheet) loadedLabel = "Loaded palette (sheet colours, " + state.palette.length + " colours)";
    var list = [
      { value: "true", label: "True colours" },
      { value: "photo", label: "Photo palette (" + (Convert ? Convert.PALETTE_COLOURS : 16) + ")" },
      { value: "loaded", label: loadedLabel, disabled: !hasRecolour && !hasSheet }
    ];
    var cur = el.psPaletteSource.value || "true";
    var found = false;
    for (var i = 0; i < list.length; i++) if (list[i].value === cur && !list[i].disabled) found = true;
    if (!found) cur = "true";
    el.psPaletteSource.innerHTML = "";
    for (var j = 0; j < list.length; j++) {
      var opt = document.createElement("option");
      opt.value = list[j].value;
      opt.textContent = list[j].label;
      if (list[j].disabled) opt.disabled = true;
      el.psPaletteSource.appendChild(opt);
    }
    el.psPaletteSource.value = cur;
  }

  function convPalette(cropped) {
    var pick = el.psPaletteSource ? el.psPaletteSource.value : "true";
    if (pick === "loaded") {
      if (state.targetPalette && state.targetPalette.length) {
        return {
          trueColours: false,
          palette: state.targetPalette,
          label: "Loaded palette: the recolour palette (" + state.targetPalette.length + " " +
            (state.targetPalette.length === 1 ? "colour" : "colours") + ")"
        };
      }
      if (state.loaded && state.palette && state.palette.length) {
        return {
          trueColours: false,
          palette: state.palette,
          label: "Loaded palette: the sheet colours (" + state.palette.length + " " +
            (state.palette.length === 1 ? "colour" : "colours") + ")"
        };
      }
    }
    if (pick === "photo") {
      var pal = Convert ? Convert.extractPalette(cropped.data, cropped.width, cropped.height, Convert.PALETTE_COLOURS) : [];
      if (!pal.length && Convert) pal = Convert.DEFAULT_PALETTE;
      return {
        trueColours: false,
        palette: pal,
        label: "Photo palette: " + pal.length + " " + (pal.length === 1 ? "colour" : "colours")
      };
    }
    return { trueColours: true, palette: [], label: "True colours: no palette snap" };
  }

  function convSettings() {
    var width = toInt(el.psWidth.value, 16, 128, 32);
    el.psWidth.value = String(width);
    var contrast = toInt(el.psContrast.value, -100, 100, 0);
    var tol = toInt(el.psTol.value, 0, 128, 40);
    var keep = toInt(el.psEdge ? el.psEdge.value : 75, 0, 100, 75);
    var zoom = toInt(el.psZoom ? el.psZoom.value : 1, 1, 8, 1);
    if (el.psContrastVal) el.psContrastVal.textContent = (contrast > 0 ? "+" : "") + contrast;
    if (el.psTolVal) el.psTolVal.textContent = String(tol);
    if (el.psEdgeVal) el.psEdgeVal.textContent = keep + ", " + edgeWord(keep);
    if (el.psZoomVal) el.psZoomVal.textContent = zoom + "x";
    return {
      outWidth: width,
      mode: el.psMode.value === "sketch" ? "sketch" : "photo",
      contrast: contrast,
      keepEdges: keep,
      zoom: zoom,
      fit: !el.psFit || el.psFit.checked,
      removeBg: !!(el.psRembg && el.psRembg.checked),
      bgColor: parseHex(el.psBgColor.value) || { r: 255, g: 255, b: 255 },
      bgTolerance: tol,
      outline: !!(el.psOutline && el.psOutline.checked)
    };
  }

  function fullCrop() {
    return { x: 0, y: 0, w: conv.width, h: conv.height };
  }

  /* Clamp the crop box to the picture and keep a small minimum size. */
  function clampConvCrop(c) {
    var minSide = Math.min(8, conv.width, conv.height);
    var w = Math.max(minSide, Math.min(conv.width, Math.round(c.w)));
    var h = Math.max(minSide, Math.min(conv.height, Math.round(c.h)));
    var x = Math.max(0, Math.min(conv.width - w, Math.round(c.x)));
    var y = Math.max(0, Math.min(conv.height - h, Math.round(c.y)));
    return { x: x, y: y, w: w, h: h };
  }

  function scheduleConvert() {
    if (conv.timer) clearTimeout(conv.timer);
    conv.timer = setTimeout(function () {
      conv.timer = null;
      renderConvert();
    }, 120);
  }

  /* Draw pixels on a canvas with nearest neighbour (no smoothing), at the given target size. */
  function drawNearest(canvas, data, w, h, tw, th, bgMode) {
    if (!canvas) return;
    canvas.width = tw;
    canvas.height = th;
    var ctx = canvas.getContext("2d");
    if (!ctx) return;
    var img = ctx.createImageData(tw, th);
    if (!img || !img.data) return;
    var out = img.data;
    for (var y = 0; y < th; y++) {
      var sy = Math.min(h - 1, Math.floor(y * h / th));
      for (var x = 0; x < tw; x++) {
        var sx = Math.min(w - 1, Math.floor(x * w / tw));
        var si = (sy * w + sx) * 4;
        var sr = data[si], sg = data[si + 1], sb = data[si + 2], sa = data[si + 3];
        var br, bg, bb;
        if (bgMode === "grass") { br = 88; bg = 160; bb = 72; }
        else if (((Math.floor(x / 8) + Math.floor(y / 8)) & 1) === 0) { br = 204; bg = 208; bb = 214; }
        else { br = 148; bg = 154; bb = 164; }
        var di = (y * tw + x) * 4;
        if (sa === 255) { out[di] = sr; out[di + 1] = sg; out[di + 2] = sb; }
        else if (sa === 0) { out[di] = br; out[di + 1] = bg; out[di + 2] = bb; }
        else {
          var inv = 255 - sa;
          out[di] = Math.round((sr * sa + br * inv) / 255);
          out[di + 1] = Math.round((sg * sa + bg * inv) / 255);
          out[di + 2] = Math.round((sb * sa + bb * inv) / 255);
        }
        out[di + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function convHex(c) {
    function h(v) { return (v < 16 ? "0" : "") + v.toString(16); }
    return "#" + h(c.r) + h(c.g) + h(c.b);
  }

  function renderConvSwatches(pal) {
    if (!el.psSwatches) return;
    el.psSwatches.innerHTML = "";
    for (var i = 0; i < pal.length; i++) {
      var sw = document.createElement("span");
      sw.className = "ps-swatch";
      sw.style.backgroundColor = convHex(pal[i]);
      sw.title = convHex(pal[i]);
      el.psSwatches.appendChild(sw);
    }
    if (pal.length) {
      var count = document.createElement("span");
      count.className = "ps-swatch-count";
      count.textContent = pal.length + (pal.length === 1 ? " colour" : " colours");
      el.psSwatches.appendChild(count);
    }
  }

  /* Draw the full picture at the chosen zoom, with the crop box on top. */
  function drawSourceView() {
    if (!el.psSource || !conv.loaded) return;
    var sw = conv.width, sh = conv.height;
    var maxSide = Math.max(sw, sh);
    var zoom = toInt(el.psZoom ? el.psZoom.value : 1, 1, 8, 1);
    var base;
    if (maxSide <= 280) {
      base = Math.max(1, Math.floor(320 / maxSide));
    } else {
      base = 420 / maxSide;
    }
    var scale = base * zoom;
    if (maxSide * scale > 1600) scale = 1600 / maxSide;
    var dW = Math.max(1, Math.round(sw * scale));
    var dH = Math.max(1, Math.round(sh * scale));
    if (conv.image) {
      el.psSource.width = dW;
      el.psSource.height = dH;
      var ctx = el.psSource.getContext("2d");
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(conv.image, 0, 0, dW, dH);
      }
    } else {
      drawNearest(el.psSource, conv.pixels, sw, sh, dW, dH, "checker");
    }
    var ctx2 = el.psSource.getContext("2d");
    if (!ctx2) return;
    var c = clampConvCrop(conv.crop);
    var x0 = c.x / sw * dW, y0 = c.y / sh * dH;
    var x1 = (c.x + c.w) / sw * dW, y1 = (c.y + c.h) / sh * dH;
    if (typeof ctx2.save === "function" && typeof ctx2.strokeRect === "function") {
    ctx2.save();
    ctx2.fillStyle = "rgba(0, 0, 0, 0.5)";
    if (x0 > 0) ctx2.fillRect(0, 0, x0, dH);
    if (x1 < dW) ctx2.fillRect(x1, 0, dW - x1, dH);
    if (y0 > 0) ctx2.fillRect(x0, 0, x1 - x0, y0);
    if (y1 < dH) ctx2.fillRect(x0, y1, x1 - x0, dH - y1);
    ctx2.strokeStyle = "#ffb347";
    ctx2.lineWidth = 2;
    ctx2.strokeRect(x0 + 1, y0 + 1, Math.max(1, x1 - x0 - 2), Math.max(1, y1 - y0 - 2));
    var hs = 6;
    var corners = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]];
    for (var k = 0; k < corners.length; k++) {
      var hx = Math.max(hs, Math.min(dW - hs, corners[k][0]));
      var hy = Math.max(hs, Math.min(dH - hs, corners[k][1]));
      ctx2.fillStyle = "#ffffff";
      ctx2.fillRect(hx - hs, hy - hs, hs * 2, hs * 2);
      ctx2.strokeStyle = "#b35c00";
      ctx2.lineWidth = 1;
      ctx2.strokeRect(hx - hs + 0.5, hy - hs + 0.5, hs * 2 - 1, hs * 2 - 1);
    }
    ctx2.restore();
    }
  }

  /* Center the scroll box on the crop box (used after a zoom change). */
  function centerSourceOnCrop() {
    if (!el.psSourceWrap || !el.psSource) return;
    var c = clampConvCrop(conv.crop);
    var wrap = el.psSourceWrap;
    var cx = (c.x + c.w / 2) / conv.width * el.psSource.width;
    var cy = (c.y + c.h / 2) / conv.height * el.psSource.height;
    wrap.scrollLeft = Math.max(0, Math.round(cx - wrap.clientWidth / 2));
    wrap.scrollTop = Math.max(0, Math.round(cy - wrap.clientHeight / 2));
  }

  function renderConvert() {
    if (!el.psSource || !el.psPreviews) return;
    syncConvPaletteOptions();
    var s = convSettings();
    el.psSource.classList.toggle("is-pick", !!(conv.pickBg && conv.loaded));
    if (el.psPick) {
      el.psPick.classList.toggle("is-active", !!conv.pickBg);
      el.psPick.setAttribute("aria-pressed", conv.pickBg ? "true" : "false");
    }
    if (!conv.loaded || !Convert) {
      conv.result = null;
      el.psPreviews.hidden = true;
      el.psEmpty.hidden = false;
      el.psEmpty.textContent = "Drop a picture to see it beside the pixel sprite.";
      el.psMeta.textContent = "";
      renderConvSwatches([]);
      el.psSend.disabled = true;
      el.psDownload.disabled = true;
      return;
    }
    if (!conv.crop.w || !conv.crop.h) conv.crop = fullCrop();
    conv.crop = clampConvCrop(conv.crop);
    var box = s.fit ? clampConvCrop(conv.crop) : fullCrop();
    var cropped = Convert.cropPixels(conv.pixels, conv.width, conv.height, box);
    var palInfo = convPalette(cropped);
    var res;
    try {
      res = Convert.convert({
        data: cropped.data, width: cropped.width, height: cropped.height,
        outWidth: s.outWidth, mode: s.mode, trueColours: palInfo.trueColours, palette: palInfo.palette,
        keepEdges: s.keepEdges,
        contrast: s.contrast, removeBg: s.removeBg, bgColor: s.bgColor, bgTolerance: s.bgTolerance,
        outline: s.outline
      });
    } catch (err) {
      conv.result = null;
      el.psPreviews.hidden = true;
      el.psEmpty.hidden = false;
      el.psEmpty.textContent = "Could not make the sprite: " + (err && err.message ? err.message : "unknown error") + ".";
      el.psMeta.textContent = "";
      renderConvSwatches([]);
      el.psSend.disabled = true;
      el.psDownload.disabled = true;
      return;
    }
    conv.result = res;
    el.psPreviews.hidden = false;
    el.psEmpty.hidden = true;
    el.psSend.disabled = false;
    el.psDownload.disabled = false;

    drawSourceView();
    renderConvSwatches(palInfo.trueColours ? [] : (res.palette || []));

    // Sprite preview: always a whole-number pixel scale.
    var rw = res.width, rh = res.height;
    var rmax = Math.max(rw, rh);
    var z = Math.max(1, Math.min(16, Math.floor(256 / rmax)));
    drawNearest(el.psSprite, res.pixels, rw, rh, rw * z, rh * z, "checker");

    // Small copy on a grass green background.
    var gmax = Math.max(rw, rh), gtW, gtH;
    if (gmax <= 96) {
      var gz = Math.max(1, Math.floor(96 / gmax));
      gtW = rw * gz; gtH = rh * gz;
    } else {
      var gf = 96 / gmax;
      gtW = Math.max(1, Math.round(rw * gf));
      gtH = Math.max(1, Math.round(rh * gf));
    }
    drawNearest(el.psGrass, res.pixels, rw, rh, gtW, gtH, "grass");

    var note = "Sprite " + rw + " x " + rh + " px from a " + cropped.width + " x " + cropped.height +
      " px " + (s.fit ? "crop" : "full picture") + " of " + conv.width + " x " + conv.height +
      " px. Box: " + box.x + "," + box.y + " " + box.w + " x " + box.h + " px." +
      (s.fit ? " Fit to box on." : " Fit to box off, full picture used.") +
      " Mode: " + (res.mode === "sketch" ? "Sketch" : "Photo") +
      ". Keep edges " + s.keepEdges + " (" + edgeWord(s.keepEdges) + ")." +
      " Colours: " + palInfo.label + ".";
    if (s.removeBg) note += " Background near " + hexOf(s.bgColor) + " is cleared (colour range " + s.bgTolerance + ").";
    if (s.outline) note += " 1 px outline added.";
    el.psMeta.textContent = note;
  }

  function convSourcePoint(e) {
    var rect = el.psSource.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: (e.clientX - rect.left) * conv.width / rect.width,
      y: (e.clientY - rect.top) * conv.height / rect.height
    };
  }

  function convCornerAt(p) {
    var rect = el.psSource.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    var c = conv.crop;
    var tol = 14 * conv.width / rect.width;
    var pts = [
      { name: "nw", x: c.x, y: c.y },
      { name: "ne", x: c.x + c.w, y: c.y },
      { name: "sw", x: c.x, y: c.y + c.h },
      { name: "se", x: c.x + c.w, y: c.y + c.h }
    ];
    var best = null, bestD = tol;
    for (var i = 0; i < pts.length; i++) {
      var dx = p.x - pts[i].x, dy = p.y - pts[i].y;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d <= bestD) { bestD = d; best = pts[i].name; }
    }
    return best;
  }

  function onConvertSourceDown(e) {
    if (!conv.loaded || conv.pickBg) return;
    if (e.button !== undefined && e.button !== 0) return;
    if (e.preventDefault) e.preventDefault();
    var p = convSourcePoint(e);
    if (!p) return;
    var zoom = toInt(el.psZoom ? el.psZoom.value : 1, 1, 8, 1);
    var c = conv.crop;
    var corner = convCornerAt(p);
    var inside = p.x >= c.x && p.x <= c.x + c.w && p.y >= c.y && p.y <= c.y + c.h;
    var full = c.x === 0 && c.y === 0 && c.w === conv.width && c.h === conv.height;
    var mode;
    if (corner) mode = "resize";
    else if (inside && !(full && zoom > 1)) mode = "move";
    else if (zoom > 1) mode = "pan";
    else mode = "new";
    conv.drag = {
      mode: mode, corner: corner, sx: p.x, sy: p.y,
      lastX: e.clientX, lastY: e.clientY,
      orig: { x: c.x, y: c.y, w: c.w, h: c.h }
    };
    if (el.psSource.setPointerCapture && e.pointerId !== undefined) {
      try { el.psSource.setPointerCapture(e.pointerId); } catch (err) {}
    }
  }

  function onConvertSourceMove(e) {
    if (!conv.drag) return;
    if (e.preventDefault) e.preventDefault();
    var d = conv.drag;
    if (d.mode === "pan") {
      var wrap = el.psSourceWrap;
      if (wrap) {
        wrap.scrollLeft -= e.clientX - d.lastX;
        wrap.scrollTop -= e.clientY - d.lastY;
      }
      d.lastX = e.clientX; d.lastY = e.clientY;
      return;
    }
    var p = convSourcePoint(e);
    if (!p) return;
    var o = d.orig, next;
    if (d.mode === "move") {
      next = { x: o.x + (p.x - d.sx), y: o.y + (p.y - d.sy), w: o.w, h: o.h };
    } else if (d.mode === "new") {
      next = { x: Math.min(d.sx, p.x), y: Math.min(d.sy, p.y), w: Math.abs(p.x - d.sx), h: Math.abs(p.y - d.sy) };
    } else {
      var ax = o.x, ay = o.y;
      if (d.corner === "nw") { ax = o.x + o.w; ay = o.y + o.h; }
      else if (d.corner === "ne") { ax = o.x; ay = o.y + o.h; }
      else if (d.corner === "sw") { ax = o.x + o.w; ay = o.y; }
      next = { x: Math.min(ax, p.x), y: Math.min(ay, p.y), w: Math.abs(p.x - ax), h: Math.abs(p.y - ay) };
    }
    conv.crop = clampConvCrop(next);
    drawSourceView();
    scheduleConvert();
  }

  function onConvertSourceUp(e) {
    if (!conv.drag) return;
    conv.drag = null;
    if (conv.timer) { clearTimeout(conv.timer); conv.timer = null; }
    renderConvert();
  }

  function resetConvCrop() {
    if (!conv.loaded) return;
    conv.crop = fullCrop();
    renderConvert();
    if (el.psSourceWrap) { el.psSourceWrap.scrollLeft = 0; el.psSourceWrap.scrollTop = 0; }
  }

  function loadConvertFile(file) {
    if (!file || !file.type || file.type.indexOf("image/") !== 0) {
      setConvMessage("That file is not an image. Drop a photo or sketch picture file.", "error");
      return;
    }
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      if (!img.naturalWidth || !img.naturalHeight) { setConvMessage("Could not read the picture size.", "error"); return; }
      if (img.naturalWidth > 8192 || img.naturalHeight > 8192) { setConvMessage("This picture is too big. Use one no bigger than 8192 x 8192.", "error"); return; }
      var imageData;
      try {
        imageData = readPixels(img);
      } catch (err) {
        setConvMessage("Could not read the picture pixels. The browser blocked it.", "error");
        return;
      }
      conv.loaded = true;
      conv.fileName = file.name || "picture.png";
      conv.width = img.naturalWidth;
      conv.height = img.naturalHeight;
      conv.pixels = new Uint8ClampedArray(imageData.data);
      conv.image = img;
      conv.crop = { x: 0, y: 0, w: conv.width, h: conv.height };
      conv.drag = null;
      if (conv.timer) { clearTimeout(conv.timer); conv.timer = null; }
      conv.pickBg = false;
      if (el.psZoom) el.psZoom.value = "1";
      if (el.psFit) el.psFit.checked = true;
      if (el.psPaletteSource) el.psPaletteSource.value = "true";
      renderConvert();
      setConvMessage("Loaded " + conv.fileName + " (" + conv.width + " x " + conv.height + " px). This is a pixel converter, not an AI model: it shrinks the picture, snaps colours to the palette and cleans up, and cannot invent detail.", "ok");
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      setConvMessage("Could not open that picture.", "error");
    };
    img.src = url;
  }

  function onConvertPickClick() {
    if (!conv.loaded) { setConvMessage("Drop a picture first.", "error"); return; }
    conv.pickBg = !conv.pickBg;
    renderConvert();
    if (conv.pickBg) setConvMessage("Click the picture to pick the background colour. Pixels near that colour are cleared.", "");
    else setConvMessage("Background colour picking is off.", "");
  }

  function onConvertSourceClick(e) {
    if (!conv.loaded || !conv.pickBg) return;
    var rect = el.psSource.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    var fx = (e.clientX - rect.left) / rect.width;
    var fy = (e.clientY - rect.top) / rect.height;
    var x = Math.max(0, Math.min(conv.width - 1, Math.floor(fx * conv.width)));
    var y = Math.max(0, Math.min(conv.height - 1, Math.floor(fy * conv.height)));
    var c = Convert.sampleColor(conv.pixels, conv.width, conv.height, x, y);
    if (!c) return;
    el.psBgColor.value = hexOf(c);
    if (el.psRembg) el.psRembg.checked = true;
    conv.pickBg = false;
    renderConvert();
    setConvMessage("Picked " + hexOf(c) + " from the picture at x " + x + ", y " + y + ". Pixels near that colour are cleared.", "ok");
  }

  function sendConvertToSprite() {
    if (!conv.result) { setConvMessage("Drop a picture first.", "error"); return; }
    var res = conv.result;
    var base = (conv.fileName || "picture").replace(/\.[^.]+$/, "") || "picture";
    var name = base + "-sprite.png";
    loadNewSheet(res.pixels, res.width, res.height, name, "Sent the " + res.width + " x " + res.height + " px sprite to the Sprite sheet. The sheet tools work on it. One undo puts the old sheet back.");
    var tab = document.getElementById("tab-sprite");
    if (tab) tab.click();
  }

  function downloadConvert() {
    if (!conv.result) return;
    var res = conv.result, png;
    try {
      png = Core.formatPng(res.pixels, res.width, res.height);
    } catch (err) {
      setConvMessage("Download failed: " + (err && err.message ? err.message : "unknown error") + ".", "error");
      return;
    }
    var base = (conv.fileName || "picture").replace(/\.[^.]+$/, "") || "picture";
    var name = base + "-sprite.png";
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
    setConvMessage("Downloaded " + name + " (" + res.width + " x " + res.height + " px, transparent background where clear).", "ok");
  }

  /* ---------- new sheet from the converter (one undo step on the Sprite tab) ---------- */

  function sheetSnapshot() {
    return {
      loaded: state.loaded,
      fileName: state.fileName,
      sheetW: state.sheetW,
      sheetH: state.sheetH,
      pixels: state.pixels ? new Uint8ClampedArray(state.pixels) : null,
      fw: state.fw,
      fh: state.fh,
      cols: state.cols,
      targetPalette: state.targetPalette.map(function (c) { return { r: c.r, g: c.g, b: c.b }; }),
      recolorBefore: state.recolorBefore ? new Uint8ClampedArray(state.recolorBefore) : null,
      outlineColor: { r: state.outlineColor.r, g: state.outlineColor.g, b: state.outlineColor.b },
      shadowColor: { r: state.shadowColor.r, g: state.shadowColor.g, b: state.shadowColor.b },
      ops: state.ops.slice(),
      redo: state.redo.slice()
    };
  }

  function applySheetSnapshot(s) {
    state.loaded = s.loaded;
    state.fileName = s.fileName;
    state.sheetW = s.sheetW;
    state.sheetH = s.sheetH;
    state.pixels = s.pixels ? new Uint8ClampedArray(s.pixels) : null;
    state.selected = [];
    state.patch = null;
    state.findInfo = null;
    state.copyBox = null;
    state.drag = null;
    state.pastePos = { x: 0, y: 0 };
    state.ops = s.ops.slice();
    state.redo = s.redo.slice();
    state.targetPalette = s.targetPalette.map(function (c) { return { r: c.r, g: c.g, b: c.b }; });
    state.recolorBefore = s.recolorBefore ? new Uint8ClampedArray(s.recolorBefore) : null;
    state.outlineColor = { r: s.outlineColor.r, g: s.outlineColor.g, b: s.outlineColor.b };
    state.shadowColor = { r: s.shadowColor.r, g: s.shadowColor.g, b: s.shadowColor.b };
    if (el.outlineHex) el.outlineHex.value = hexOf(state.outlineColor);
    if (el.shadowHex) el.shadowHex.value = hexOf(state.shadowColor);
    renderTargetPalette();
    if (state.loaded) {
      el.section.hidden = false;
      el.fw.value = String(s.fw);
      el.fh.value = String(s.fh);
      el.cols.value = String(s.cols);
      buildPalette();
      applyGrid(false);
      setTool("select");
      renderRecolorPreview();
      renderAll();
    } else {
      state.frames = 0;
      state.fw = 16;
      state.fh = 16;
      state.cols = 1;
      state.rows = 1;
      state.palette = [];
      renderPalette();
      el.section.hidden = true;
      el.preview.innerHTML = "";
      if (el.canvas) { el.canvas.width = 0; el.canvas.height = 0; }
      stopAnimTimer();
      if (el.animStrip) el.animStrip.innerHTML = "";
      renderRecolorPreview();
      renderButtons();
    }
    renderConvert();
  }

  /* Put a new one-frame sheet in the Sprite tab. One undo step puts the old sheet back. */
  function loadNewSheet(pixels, w, h, name, message) {
    var prev = sheetSnapshot();
    state.loaded = true;
    state.fileName = name;
    state.sheetW = w;
    state.sheetH = h;
    state.pixels = new Uint8ClampedArray(pixels);
    state.selected = [];
    state.patch = null;
    state.findInfo = null;
    state.copyBox = null;
    state.drag = null;
    state.pastePos = { x: 0, y: 0 };
    state.recolorBefore = null;
    state.ops = [];
    state.redo = [];
    state.outlineColor = Core.defaultOutlineColor(state.pixels);
    if (el.outlineHex) el.outlineHex.value = hexOf(state.outlineColor);
    state.shadowColor = { r: 0, g: 0, b: 0 };
    if (el.shadowHex) el.shadowHex.value = "#000000";
    buildPalette();
    el.section.hidden = false;
    el.fw.value = String(w);
    el.fh.value = String(h);
    el.cols.value = "1";
    applyGrid(false);
    var next = sheetSnapshot();
    pushOp({ kind: "newsheet", frames: [], saved: [], patch: null, prev: prev, next: next });
    setTool("select");
    setMessage(message, "ok");
    renderRecolorPreview();
    renderAll();
    renderConvert();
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
    el.rDrop = document.getElementById("sf-recolor-drop");
    el.rFile = document.getElementById("sf-recolor-file");
    el.rHex = document.getElementById("sf-recolor-hex");
    el.rAdd = document.getElementById("sf-recolor-add");
    el.rPalette = document.getElementById("sf-recolor-palette");
    el.rRun = document.getElementById("sf-recolor-run");
    el.rRamp = document.getElementById("sf-recolor-ramp");
    el.rNote = document.getElementById("sf-recolor-note");
    el.rBefore = document.getElementById("sf-recolor-before");
    el.rAfter = document.getElementById("sf-recolor-after");
    el.rEmpty = document.getElementById("sf-recolor-empty");
    el.outlineHex = document.getElementById("sf-outline-hex");
    el.outlineStrength = document.getElementById("sf-outline-strength");
    el.outlineOutside = document.getElementById("sf-outline-outside");
    el.outlineInside = document.getElementById("sf-outline-inside");
    el.shadowHex = document.getElementById("sf-shadow-hex");
    el.shadowOffset = document.getElementById("sf-shadow-offset");
    el.shadowSeethrough = document.getElementById("sf-shadow-seethrough");
    el.shadowBlur = document.getElementById("sf-shadow-blur");
    el.shadowAdd = document.getElementById("sf-shadow-add");
    el.animFw = document.getElementById("sf-anim-fw");
    el.animFh = document.getElementById("sf-anim-fh");
    el.animCols = document.getElementById("sf-anim-cols");
    el.animRows = document.getElementById("sf-anim-rows");
    el.animUseGrid = document.getElementById("sf-anim-use-grid");
    el.animRange = document.getElementById("sf-anim-range");
    el.animFps = document.getElementById("sf-anim-fps");
    el.animPlay = document.getElementById("sf-anim-play");
    el.animBg = document.getElementById("sf-anim-bg");
    el.animBgColor = document.getElementById("sf-anim-bg-color");
    el.animScrub = document.getElementById("sf-anim-scrub");
    el.animFrameLabel = document.getElementById("sf-anim-frame-label");
    el.animNote = document.getElementById("sf-anim-note");
    el.animMain = document.getElementById("sf-anim-main");
    el.animStrip = document.getElementById("sf-anim-strip");
    el.psDrop = document.getElementById("ps-drop");
    el.psInput = document.getElementById("ps-input");
    el.psMsg = document.getElementById("ps-message");
    el.psWidth = document.getElementById("ps-width");
    el.psMode = document.getElementById("ps-mode");
    el.psContrast = document.getElementById("ps-contrast");
    el.psContrastVal = document.getElementById("ps-contrast-val");
    el.psRembg = document.getElementById("ps-rembg");
    el.psBgColor = document.getElementById("ps-bg-color");
    el.psPick = document.getElementById("ps-pick");
    el.psTol = document.getElementById("ps-tol");
    el.psTolVal = document.getElementById("ps-tol-val");
    el.psOutline = document.getElementById("ps-outline");
    el.psEdge = document.getElementById("ps-edge");
    el.psEdgeVal = document.getElementById("ps-edge-val");
    el.psZoom = document.getElementById("ps-zoom");
    el.psZoomVal = document.getElementById("ps-zoom-val");
    el.psFit = document.getElementById("ps-fit");
    el.psCropReset = document.getElementById("ps-crop-reset");
    el.psPaletteSource = document.getElementById("ps-palette-source");
    el.psSwatches = document.getElementById("ps-swatches");
    el.psSourceWrap = document.getElementById("ps-source-wrap");
    el.psMeta = document.getElementById("ps-meta");
    el.psEmpty = document.getElementById("ps-empty");
    el.psPreviews = document.getElementById("ps-previews");
    el.psSource = document.getElementById("ps-source");
    el.psSprite = document.getElementById("ps-sprite");
    el.psGrass = document.getElementById("ps-grass");
    el.psSend = document.getElementById("ps-send");
    el.psDownload = document.getElementById("ps-download");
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

    if (el.rDrop && el.rFile) {
      el.rDrop.addEventListener("click", function () { el.rFile.click(); });
      el.rDrop.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); el.rFile.click(); }
      });
      ["dragenter", "dragover"].forEach(function (type) {
        el.rDrop.addEventListener(type, function (e) { e.preventDefault(); el.rDrop.classList.add("is-drag"); });
      });
      ["dragleave", "dragend"].forEach(function (type) {
        el.rDrop.addEventListener(type, function () { el.rDrop.classList.remove("is-drag"); });
      });
      el.rDrop.addEventListener("drop", function (e) {
        e.preventDefault();
        el.rDrop.classList.remove("is-drag");
        var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) loadPaletteFile(file);
      });
      el.rFile.addEventListener("change", function () {
        if (el.rFile.files && el.rFile.files[0]) loadPaletteFile(el.rFile.files[0]);
        el.rFile.value = "";
      });
    }
    if (el.rAdd && el.rHex) {
      el.rAdd.addEventListener("click", addTargetColor);
      el.rHex.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); addTargetColor(); }
      });
    }
    if (el.rRamp) el.rRamp.addEventListener("change", function () { renderRecolorPreview(); });
    if (el.rRun) el.rRun.addEventListener("click", runRecolor);
    if (el.outlineHex) {
      el.outlineHex.value = hexOf(state.outlineColor);
      el.outlineHex.addEventListener("change", onOutlineHexChange);
      el.outlineHex.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); onOutlineHexChange(); }
      });
    }
    if (el.outlineOutside) el.outlineOutside.addEventListener("click", function () { outlineFrames("outside"); });
    if (el.outlineInside) el.outlineInside.addEventListener("click", function () { outlineFrames("inside"); });
    if (el.shadowHex) {
      el.shadowHex.addEventListener("change", onShadowHexChange);
      el.shadowHex.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); onShadowHexChange(); }
      });
    }
    if (el.shadowAdd) el.shadowAdd.addEventListener("click", shadowFrames);
    if (el.animFw) {
      [el.animFw, el.animFh, el.animCols, el.animRows].forEach(function (input) {
        input.addEventListener("change", applyAnimGridInputs);
      });
      if (el.animUseGrid) {
        el.animUseGrid.addEventListener("click", function () {
          if (!state.loaded) return;
          syncAnimGridFromSheet();
          renderAnim();
        });
      }
      if (el.animRange) el.animRange.addEventListener("change", renderAnim);
      if (el.animFps) {
        el.animFps.value = "8";
        el.animFps.addEventListener("change", onAnimFpsChange);
      }
      if (el.animPlay) el.animPlay.addEventListener("click", toggleAnim);
      if (el.animScrub) el.animScrub.addEventListener("input", onAnimScrub);
      if (el.animBg) el.animBg.addEventListener("change", onAnimBgChange);
      if (el.animBgColor) {
        el.animBgColor.addEventListener("input", onAnimBgChange);
        el.animBgColor.addEventListener("change", onAnimBgChange);
      }
    }
    if (el.psDrop && el.psInput) {
      el.psDrop.addEventListener("click", function () { el.psInput.click(); });
      el.psDrop.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); el.psInput.click(); }
      });
      el.psInput.addEventListener("change", function () {
        if (el.psInput.files && el.psInput.files[0]) loadConvertFile(el.psInput.files[0]);
        el.psInput.value = "";
      });
      ["dragenter", "dragover"].forEach(function (type) {
        el.psDrop.addEventListener(type, function (e) { e.preventDefault(); el.psDrop.classList.add("is-drag"); });
      });
      ["dragleave", "dragend"].forEach(function (type) {
        el.psDrop.addEventListener(type, function () { el.psDrop.classList.remove("is-drag"); });
      });
      el.psDrop.addEventListener("drop", function (e) {
        e.preventDefault();
        el.psDrop.classList.remove("is-drag");
        var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) loadConvertFile(file);
      });
    }
    if (el.psWidth) {
      el.psWidth.addEventListener("change", renderConvert);
      el.psWidth.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); renderConvert(); }
      });
    }
    [el.psMode, el.psRembg, el.psBgColor, el.psOutline, el.psFit, el.psPaletteSource].forEach(function (inp) {
      if (!inp) return;
      inp.addEventListener("change", renderConvert);
      if (inp.type === "color") inp.addEventListener("input", renderConvert);
    });
    [el.psContrast, el.psTol].forEach(function (inp) {
      if (inp) inp.addEventListener("input", renderConvert);
    });
    if (el.psEdge) {
      el.psEdge.addEventListener("input", function () {
        var keep = toInt(el.psEdge.value, 0, 100, 75);
        if (el.psEdgeVal) el.psEdgeVal.textContent = keep + ", " + edgeWord(keep);
        scheduleConvert();
      });
      el.psEdge.addEventListener("change", renderConvert);
    }
    if (el.psZoom) {
      el.psZoom.addEventListener("input", function () {
        var zoom = toInt(el.psZoom.value, 1, 8, 1);
        if (el.psZoomVal) el.psZoomVal.textContent = zoom + "x";
        drawSourceView();
        centerSourceOnCrop();
      });
    }
    if (el.psCropReset) el.psCropReset.addEventListener("click", resetConvCrop);
    if (el.psPick) el.psPick.addEventListener("click", onConvertPickClick);
    if (el.psSource) {
      el.psSource.addEventListener("click", onConvertSourceClick);
      el.psSource.addEventListener("pointerdown", onConvertSourceDown);
      el.psSource.addEventListener("pointermove", onConvertSourceMove);
      el.psSource.addEventListener("pointerup", onConvertSourceUp);
      el.psSource.addEventListener("pointercancel", onConvertSourceUp);
    }
    if (el.psSend) el.psSend.addEventListener("click", sendConvertToSprite);
    if (el.psDownload) el.psDownload.addEventListener("click", downloadConvert);

    renderTargetPalette();
    renderRecolorPreview();
    renderConvert();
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
