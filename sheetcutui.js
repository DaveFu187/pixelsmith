/*
 * PixelSmith Cut & Pack tab. Cuts loose PNGs into pieces, or packs many small
 * PNGs into one sheet, with a JSON piece list. The pixel work is in sheetcut.js.
 */
(function () {
  "use strict";

  var Core = window.PixelSmithSheetCut;
  var PngCore = window.PixelSmithSpriteCore;
  var panel = document.getElementById("panel-cut");
  if (!panel || !Core) return;

  var el = {
    cutZone: document.getElementById("cut-dropzone"),
    packZone: document.getElementById("pack-dropzone"),
    cutInput: document.getElementById("cut-file-input"),
    packInput: document.getElementById("pack-file-input"),
    message: document.getElementById("cut-message"),
    found: document.getElementById("cut-found"),
    warn: document.getElementById("cut-warn"),
    cell: document.getElementById("cut-cell"),
    padding: document.getElementById("cut-padding"),
    gap: document.getElementById("cut-gap"),
    cols: document.getElementById("cut-cols"),
    order: document.getElementById("cut-order"),
    pngBtn: document.getElementById("cut-download-png"),
    jsonBtn: document.getElementById("cut-download-json"),
    previewWrap: document.getElementById("cut-preview-wrap"),
    preview: document.getElementById("cut-preview")
  };

  var state = {
    pieces: [],
    layout: null,
    source: null,
    fileCount: 0,
    fileWarnings: [],
    job: 0
  };

  function setMessage(text, kind) {
    el.message.textContent = text || "";
    el.message.className = "message" + (kind ? " is-" + kind : "");
  }
  function setWarn(text) {
    el.warn.textContent = text || "";
    el.warn.className = "message" + (text ? " is-error" : "");
  }

  function stripExt(name) {
    return (name || "image").replace(/\.[^.]+$/, "") || "image";
  }
  function uniqueName(name, used) {
    if (!used[name]) { used[name] = true; return name; }
    var dot = name.lastIndexOf(".");
    var stem = dot > 0 ? name.slice(0, dot) : name;
    var ext = dot > 0 ? name.slice(dot) : "";
    var i = 2, cand;
    do { cand = stem + "_" + i + ext; i++; } while (used[cand]);
    used[cand] = true;
    return cand;
  }

  /* ---------- reading dropped PNG files ---------- */

  function readFilePixels(file) {
    return new Promise(function (resolve, reject) {
      var name = (file && file.name) || "image.png";
      if (file && file.type && file.type.indexOf("image/") !== 0) {
        reject(new Error("not an image file"));
        return;
      }
      var url;
      try { url = URL.createObjectURL(file); }
      catch (err) { reject(new Error("could not read the file")); return; }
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
          if (!w || !h) { finish(new Error("empty image")); return; }
          var c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          var ctx = c.getContext("2d", { willReadFrequently: true });
          if (!ctx) { finish(new Error("could not read the image")); return; }
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0);
          var id = ctx.getImageData(0, 0, w, h);
          finish(null, { name: name, width: w, height: h, data: id.data });
        } catch (err) {
          finish(new Error("could not read the image pixels"));
        }
      };
      img.onerror = function () { finish(new Error("could not open it as a PNG image")); };
      img.src = url;
    });
  }

  function handleFiles(fileList, mode) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var myJob = ++state.job;
    state.pieces = [];
    state.layout = null;
    state.source = mode;
    state.fileCount = 0;
    state.fileWarnings = [];
    setMessage("", "");
    setWarn("");
    el.found.textContent = "Reading " + files.length + " PNG" + (files.length === 1 ? "" : "s") + "...";
    el.pngBtn.disabled = true;
    el.jsonBtn.disabled = true;
    el.previewWrap.hidden = true;

    var results = [], failed = [];
    var chain = Promise.resolve();
    files.forEach(function (file) {
      chain = chain.then(function () {
        return readFilePixels(file).then(function (img) {
          results.push({ file: file, img: img });
        }, function (err) {
          failed.push({ name: (file && file.name) || "file", reason: (err && err.message) || "could not be read" });
        });
      });
    });
    chain.then(function () {
      if (myJob !== state.job) return;
      finishLoad(results, failed, mode);
    });
  }

  function finishLoad(results, failed, mode) {
    var pieces = [];
    var used = {};
    var warnings = [];
    var goodFiles = 0;

    failed.forEach(function (f) {
      warnings.push(f.name + " was skipped: " + f.reason + ".");
    });

    results.forEach(function (r) {
      var name = r.img.name || "image.png";
      if (mode === "cut") {
        var found = Core.findPieces(r.img.data, r.img.width, r.img.height);
        if (!found.length) {
          warnings.push(name + " was skipped: it has no solid pixels (all pixels are transparent).");
          return;
        }
        goodFiles++;
        var base = stripExt(name);
        found.forEach(function (p, i) {
          p.name = uniqueName(base + "_" + (i + 1) + ".png", used);
          pieces.push(p);
        });
      } else {
        var trimmed = Core.trimPiece(r.img.data, r.img.width, r.img.height);
        if (!trimmed) {
          warnings.push(name + " was skipped: it has no solid pixels (all pixels are transparent).");
          return;
        }
        goodFiles++;
        trimmed.name = uniqueName(name, used);
        pieces.push(trimmed);
      }
    });

    state.pieces = pieces;
    state.fileCount = goodFiles;
    state.fileWarnings = warnings;
    if (!pieces.length) {
      el.found.textContent = "Found 0 pieces.";
      setWarn((warnings.length ? warnings.join(" ") + " " : "") + "No solid pieces were found. Use PNGs with pixels that are not fully transparent.");
      el.pngBtn.disabled = true;
      el.jsonBtn.disabled = true;
      el.previewWrap.hidden = true;
      return;
    }
    rebuild();
  }

  /* ---------- settings and layout ---------- */

  function parseCount(value) {
    var text = String(value === undefined || value === null ? "" : value).trim();
    if (text === "") return 0;
    var n = Math.floor(Number(text));
    return isFinite(n) ? n : 0;
  }

  function rebuild() {
    if (!state.pieces.length) return;
    var cellText = String(el.cell.value === undefined || el.cell.value === null ? "" : el.cell.value).trim();
    var cell = 0;
    var badCell = false;
    if (cellText !== "") {
      cell = parseCount(cellText);
      if (cell < 1) badCell = true;
    }
    el.cell.classList.toggle("is-invalid", badCell);

    var padding = Math.max(0, parseCount(el.padding.value));
    var gap = Math.max(0, parseCount(el.gap.value));
    var cols = parseCount(el.cols.value);
    if (cols < 0) cols = 0;
    var order = el.order.value === "big" ? "big" : "row";

    var layout = Core.packSheet(state.pieces, {
      cellSize: cell,
      padding: padding,
      gap: gap,
      columns: cols,
      order: order
    });
    state.layout = layout;

    var total = state.pieces.length;
    var countText = "Found " + total + " piece" + (total === 1 ? "" : "s") +
      " from " + state.fileCount + " PNG" + (state.fileCount === 1 ? "" : "s") + ".";
    if (layout.placed.length) {
      countText += " Sheet: " + layout.width + " x " + layout.height + " px, " +
        layout.columns + " x " + layout.rows + " cells, cell " + layout.cellSize + " px (" +
        (layout.autoCell ? "auto from the biggest piece" : "set") + "), padding " + layout.padding +
        " px, gap " + layout.gap + " px. Placed " + layout.placed.length + " of " + total + ".";
    }
    el.found.textContent = countText;

    var warnParts = [];
    if (badCell) {
      warnParts.push("Cell size must be a whole number of 1 px or more; the biggest piece size is used instead.");
    }
    if (layout.skipped.length) {
      var list = layout.skipped.map(function (s) {
        return s.name + " (" + s.width + " x " + s.height + ")";
      }).join(", ");
      warnParts.push("Skipped " + layout.skipped.length + " piece" + (layout.skipped.length === 1 ? "" : "s") +
        " too big for cell size " + layout.cellSize + " px: " + list + ". Nothing was resized.");
    }
    if (state.fileWarnings.length) warnParts.push(state.fileWarnings.join(" "));
    if (!layout.placed.length) {
      warnParts.push("No pieces fit this cell size, so there is no sheet to save. Raise the cell size or leave it blank.");
    }
    setWarn(warnParts.join(" "));

    if (layout.placed.length) {
      setMessage("", "");
      el.pngBtn.disabled = false;
      el.jsonBtn.disabled = false;
      drawPreview(layout);
      el.previewWrap.hidden = false;
    } else {
      el.pngBtn.disabled = true;
      el.jsonBtn.disabled = true;
      el.previewWrap.hidden = true;
    }
  }

  function drawPreview(layout) {
    var c = el.preview;
    c.width = layout.width;
    c.height = layout.height;
    var ctx = c.getContext("2d");
    if (!ctx) return;
    var img = ctx.createImageData(layout.width, layout.height);
    if (img && img.data) {
      for (var i = 0; i < layout.pixels.length; i++) img.data[i] = layout.pixels[i];
      ctx.putImageData(img, 0, 0);
    }
  }

  /* ---------- downloads ---------- */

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
    if (!state.layout || !state.layout.placed.length) return;
    var layout = state.layout;
    var png;
    try {
      png = PngCore.formatPng(layout.pixels, layout.width, layout.height);
    } catch (err) {
      setMessage("Could not make the PNG: " + (err && err.message ? err.message : "unknown error") + ".", "error");
      return;
    }
    downloadBlob(new Blob([png], { type: "image/png" }), "pixelsmith-sheet.png");
    setMessage("Downloaded pixelsmith-sheet.png (" + layout.width + " x " + layout.height + " px, " +
      layout.placed.length + " piece" + (layout.placed.length === 1 ? "" : "s") + ").", "ok");
  }

  function downloadJson() {
    if (!state.layout || !state.layout.placed.length) return;
    var layout = state.layout;
    var text = JSON.stringify(layout.json, null, 2);
    downloadBlob(new Blob([text], { type: "application/json" }), "pixelsmith-sheet.json");
    setMessage("Downloaded pixelsmith-sheet.json (" + layout.placed.length + " piece" +
      (layout.placed.length === 1 ? "" : "s") + ").", "ok");
  }

  /* ---------- wiring ---------- */

  function wireDropzone(zone, input, mode) {
    zone.addEventListener("click", function () { input.click(); });
    zone.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        input.click();
      }
    });
    input.addEventListener("change", function () {
      if (input.files && input.files.length) handleFiles(input.files, mode);
      input.value = "";
    });
    ["dragenter", "dragover"].forEach(function (type) {
      zone.addEventListener(type, function (e) {
        e.preventDefault();
        zone.classList.add("is-drag");
      });
    });
    ["dragleave", "dragend"].forEach(function (type) {
      zone.addEventListener(type, function () { zone.classList.remove("is-drag"); });
    });
    zone.addEventListener("drop", function (e) {
      e.preventDefault();
      zone.classList.remove("is-drag");
      var files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) handleFiles(files, mode);
    });
  }

  wireDropzone(el.cutZone, el.cutInput, "cut");
  wireDropzone(el.packZone, el.packInput, "pack");

  [el.cell, el.padding, el.gap, el.cols].forEach(function (input) {
    input.addEventListener("input", rebuild);
    input.addEventListener("change", rebuild);
  });
  el.order.addEventListener("change", rebuild);
  el.pngBtn.addEventListener("click", downloadPng);
  el.jsonBtn.addEventListener("click", downloadJson);

  window.PixelSmithSheetCutUI = { handleFiles: handleFiles };
})();
