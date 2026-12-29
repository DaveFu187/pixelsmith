/*
 * PixelSmith Tile Maker tab. Drop one square tile, pick 3 to 6 variants, see
 * the original, the variants and a 6 x 4 random tiled preview, then download
 * the row sheet PNG and its JSON. Pixel work is in tilemaker.js.
 */
(function () {
  "use strict";

  var Core = window.PixelSmithTileMaker;
  var PngCore = window.PixelSmithSpriteCore;
  var panel = document.getElementById("panel-tilemaker");
  if (!panel || !Core || !PngCore) return;

  var el = {
    zone: document.getElementById("tm-dropzone"),
    input: document.getElementById("tm-file-input"),
    count: document.getElementById("tm-count"),
    message: document.getElementById("tm-message"),
    info: document.getElementById("tm-info"),
    pngBtn: document.getElementById("tm-download-png"),
    jsonBtn: document.getElementById("tm-download-json"),
    previews: document.getElementById("tm-previews"),
    original: document.getElementById("tm-original"),
    origLabel: document.getElementById("tm-orig-label"),
    variants: document.getElementById("tm-variants"),
    test: document.getElementById("tm-test")
  };

  var state = {
    size: 0,
    orig: null,
    result: null,
    baseName: ""
  };

  function setMessage(text, kind) {
    el.message.textContent = text || "";
    el.message.className = "message" + (kind ? " is-" + kind : "");
  }

  function drawPixels(canvas, pixels, w, h) {
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext("2d");
    if (!ctx) return;
    var img = ctx.createImageData(w, h);
    if (img && img.data) {
      for (var i = 0; i < pixels.length; i++) img.data[i] = pixels[i];
      ctx.putImageData(img, 0, 0);
    }
  }

  function readTileFile(file) {
    return new Promise(function (resolve, reject) {
      if (!file) { reject(new Error("No file.")); return; }
      if (file.type && file.type.indexOf("image/") !== 0) {
        reject(new Error("That file is not an image. Drop a PNG tile."));
        return;
      }
      var url;
      try { url = URL.createObjectURL(file); }
      catch (err) { reject(new Error("Could not read the file.")); return; }
      var img = new Image();
      var done = false;
      function finish(err, res) {
        if (done) return;
        done = true;
        try { URL.revokeObjectURL(url); } catch (e) {}
        if (err) reject(err);
        else resolve(res);
      }
      img.onload = function () {
        try {
          var w = img.naturalWidth || img.width || 0;
          var h = img.naturalHeight || img.height || 0;
          if (!w || !h) { finish(new Error("The image is empty.")); return; }
          if (w !== h) {
            finish(new Error("The tile must be square. This PNG is " + w + " x " + h + " px."));
            return;
          }
          if (w < Core.MIN_SIZE) {
            finish(new Error("The tile must be at least " + Core.MIN_SIZE + " x " + Core.MIN_SIZE + " px."));
            return;
          }
          var c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          var ctx = c.getContext("2d", { willReadFrequently: true });
          if (!ctx) { finish(new Error("Could not read the image.")); return; }
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0);
          var id = ctx.getImageData(0, 0, w, h);
          finish(null, { size: w, data: new Uint8ClampedArray(id.data) });
        } catch (err) {
          finish(new Error("Could not read the tile pixels."));
        }
      };
      img.onerror = function () { finish(new Error("Could not open that file as a PNG image.")); };
      img.src = url;
    });
  }

  function onTileFile(file) {
    readTileFile(file).then(function (res) {
      state.size = res.size;
      state.orig = res.data;
      state.result = null;
      rebuild();
    }, function (err) {
      setMessage((err && err.message) || "Could not load that tile.", "error");
    });
  }

  function rebuild() {
    if (!state.orig) return;
    var count = parseInt(el.count.value, 10) || 4;
    var result;
    try {
      result = Core.makeVariants(state.orig, state.size, count);
    } catch (err) {
      state.result = null;
      el.pngBtn.disabled = true;
      el.jsonBtn.disabled = true;
      el.previews.hidden = true;
      setMessage((err && err.message) || "Could not make variants.", "error");
      return;
    }
    state.result = result;
    state.baseName = "pixelsmith-tiles-" + state.size + "px-x" + count;
    setMessage("", "");

    el.origLabel.textContent = "(" + state.size + " x " + state.size + " px)";
    drawPixels(el.original, state.orig, state.size, state.size);

    el.variants.innerHTML = "";
    result.variants.forEach(function (v, i) {
      var wrap = document.createElement("div");
      wrap.className = "tm-variant";
      var c = document.createElement("canvas");
      c.setAttribute("data-variant", String(i + 1));
      drawPixels(c, v, state.size, state.size);
      var label = document.createElement("span");
      label.textContent = "Variant " + (i + 1);
      wrap.appendChild(c);
      wrap.appendChild(label);
      el.variants.appendChild(wrap);
    });

    drawTestPreview(result);

    el.info.textContent = "Tile: " + state.size + " x " + state.size + " px. Made " + result.variants.length +
      " variants. The outer " + Core.RING + " px edge ring is unchanged from the original tile; only inner pixels changed " +
      "by copying clumps and spots from inside the tile. No colour was changed.";
    el.pngBtn.disabled = false;
    el.jsonBtn.disabled = false;
    el.previews.hidden = false;
  }

  function drawTestPreview(result) {
    var cols = 6, rows = 4, size = result.size, count = result.variants.length;
    var W = cols * size, H = rows * size;
    var out = new Uint8ClampedArray(W * H * 4);
    var grid = [];
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        var banned = {};
        if (c > 0) banned[grid[r * cols + c - 1]] = true;
        if (r > 0) banned[grid[(r - 1) * cols + c]] = true;
        var choices = [];
        for (var k = 0; k < count; k++) if (!banned[k]) choices.push(k);
        if (!choices.length) for (var k2 = 0; k2 < count; k2++) choices.push(k2);
        var pick = choices[Math.floor(Math.random() * choices.length)];
        grid.push(pick);
        var v = result.variants[pick];
        for (var y = 0; y < size; y++) {
          for (var x = 0; x < size; x++) {
            var si = (y * size + x) * 4;
            var di = ((r * size + y) * W + (c * size + x)) * 4;
            out[di] = v[si]; out[di + 1] = v[si + 1]; out[di + 2] = v[si + 2]; out[di + 3] = v[si + 3];
          }
        }
      }
    }
    drawPixels(el.test, out, W, H);
  }

  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  function downloadPng() {
    if (!state.result) return;
    var result = state.result;
    var name = state.baseName + ".png";
    var png;
    try {
      png = PngCore.formatPng(result.sheet, result.json.width, result.json.height);
    } catch (err) {
      setMessage("Could not make the PNG: " + (err && err.message ? err.message : "unknown error") + ".", "error");
      return;
    }
    downloadBlob(new Blob([png], { type: "image/png" }), name);
    setMessage("Downloaded " + name + " (" + result.json.width + " x " + result.json.height + " px, " +
      result.count + " tiles of " + result.size + " px in one row).", "ok");
  }

  function downloadJson() {
    if (!state.result) return;
    var name = state.baseName + ".json";
    var text = JSON.stringify(state.result.json, null, 2);
    downloadBlob(new Blob([text], { type: "application/json" }), name);
    setMessage("Downloaded " + name + " (tileSize " + state.result.json.tileSize + ", count " + state.result.json.count + ").", "ok");
  }

  /* ---------- wiring ---------- */

  el.zone.addEventListener("click", function () { el.input.click(); });
  el.zone.addEventListener("keydown", function (e) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      el.input.click();
    }
  });
  el.input.addEventListener("change", function () {
    if (el.input.files && el.input.files[0]) onTileFile(el.input.files[0]);
    el.input.value = "";
  });
  ["dragenter", "dragover"].forEach(function (type) {
    el.zone.addEventListener(type, function (e) {
      e.preventDefault();
      el.zone.classList.add("is-drag");
    });
  });
  ["dragleave", "dragend"].forEach(function (type) {
    el.zone.addEventListener(type, function () { el.zone.classList.remove("is-drag"); });
  });
  el.zone.addEventListener("drop", function (e) {
    e.preventDefault();
    el.zone.classList.remove("is-drag");
    var files = e.dataTransfer && e.dataTransfer.files;
    if (files && files[0]) onTileFile(files[0]);
  });
  el.count.addEventListener("change", rebuild);
  el.pngBtn.addEventListener("click", downloadPng);
  el.jsonBtn.addEventListener("click", downloadJson);

  window.PixelSmithTileMakerUI = { onTileFile: onTileFile };
})();
