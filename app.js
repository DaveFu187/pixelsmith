/* PixelSmith - step 2: app shell, tileset load, seeded map generator. */
(function () {
  "use strict";

  var MapGen = window.PixelSmithMap;
  var Sort = window.PixelSmithSort;
  var MapTiles = window.PixelSmithMapTiles;
  var MapLayers = window.PixelSmithMapLayers;
  var MapEdit = window.PixelSmithMapEdit;
  var TileExport = window.PixelSmithTileExport;
  var PhotoMap = window.PixelSmithPhotoMap;
  var Tmx = window.PixelSmithTmx;

  var state = {
    image: null,
    fileName: "",
    fileBytes: null,  // the uploaded PNG bytes, kept for the Tiled export zip
    candidates: [],
    tileSize: 0,
    detected: 0,
    cols: 0,
    rows: 0,
    sheet: null,      // ImageData of the whole tileset, kept for map and sort
    sheetSrc: null,   // Uint32Array view of the sheet pixels
    sheetHash: 0,
    brush: { tool: "dirt", size: 1 },
    mapTool: "brush", // "brush" paints tiles, "box" drags a selection box
    layerDefs: null,  // map layers bottom to top, shared by runs (build 47)
    activeLayerId: "",
    layerSeq: 5,
    paintTile: -1,
    paintPick: false,
    markup: { on: false, color: "red", shape: "circle", sig: "", activeRun: 0, nextId: 1 }, // notes tool state
    notesVisible: true, // Notes layer eye (build 48)
    notesKey: "",       // store key of the notes loaded for this map
    focusLayer: true,   // greys other layers on screen only (build 48)
    tmx: null,          // opened Tiled map model (build 48)
    tmxRuntime: null,   // loaded tileset images and missing files
    tmxPaint: null,     // { ti, local, gid } tile chosen for painting a Tiled map
    sort: null,       // { key, ts, roles, selected, els }
    runs: [],         // { seed, map, canvas, panel }
    runCount: 0,
    photo: null,      // { img, data, width, height, name }
    photoActive: false,
    tileProfiles: null,
    tileProfilesKey: ""
  };

  /* STEP 41: build stamp. The page shows the build that is actually loaded. */
  var buildMetaEl = document.querySelector('meta[name="pixelsmith-build"]');
  var BUILD_NO = buildMetaEl && buildMetaEl.getAttribute("content") ? buildMetaEl.getAttribute("content") : "?";
  var buildStampEl = document.getElementById("build-stamp");
  var buildLineEl = document.getElementById("build-line");
  if (buildStampEl) buildStampEl.textContent = "Build " + BUILD_NO;
  if (buildLineEl) buildLineEl.textContent = "PixelSmith build " + BUILD_NO + " is loaded.";

  /* ---------- Tabs ---------- */

  var tabs = document.querySelectorAll(".tab");
  var panels = {
    map: document.getElementById("panel-map"),
    sprite: document.getElementById("panel-sprite"),
    cut: document.getElementById("panel-cut"),
    tilemaker: document.getElementById("panel-tilemaker")
  };

  tabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      var name = tab.getAttribute("data-tab");
      tabs.forEach(function (t) {
        var active = t === tab;
        t.classList.toggle("is-active", active);
        t.setAttribute("aria-selected", active ? "true" : "false");
      });
      Object.keys(panels).forEach(function (key) {
        var p = panels[key];
        var active = key === name;
        p.classList.toggle("is-active", active);
        p.hidden = !active;
      });
      if (name === "map") layoutMaps();
    });
  });

  /* ---------- Drop zone and file input ---------- */

  var dropzone = document.getElementById("dropzone");
  var fileInput = document.getElementById("file-input");
  var messageEl = document.getElementById("message");

  dropzone.addEventListener("click", function () {
    fileInput.click();
  });
  dropzone.addEventListener("keydown", function (e) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.click();
    }
  });
  function hasTmxFile(files) {
    for (var i = 0; i < files.length; i++) {
      if (/\.tmx$/i.test(files[i].name || "")) return true;
    }
    return false;
  }
  fileInput.addEventListener("change", function () {
    var files = fileInput.files ? Array.prototype.slice.call(fileInput.files) : [];
    if (hasTmxFile(files)) openTmxFiles(files);
    else if (files[0]) loadFile(files[0]);
    fileInput.value = "";
  });

  ["dragenter", "dragover"].forEach(function (type) {
    dropzone.addEventListener(type, function (e) {
      e.preventDefault();
      dropzone.classList.add("is-drag");
    });
  });
  ["dragleave", "dragend"].forEach(function (type) {
    dropzone.addEventListener(type, function () {
      dropzone.classList.remove("is-drag");
    });
  });
  dropzone.addEventListener("drop", function (e) {
    e.preventDefault();
    dropzone.classList.remove("is-drag");
    var files = e.dataTransfer && e.dataTransfer.files ? Array.prototype.slice.call(e.dataTransfer.files) : [];
    if (hasTmxFile(files)) openTmxFiles(files);
    else if (files[0]) loadFile(files[0]);
  });

  /* Build 48: Open .tmx button. Pick the .tmx with its .tsx and .png files. */
  var tmxOpenBtn = document.getElementById("tmx-open-btn");
  var tmxInput = document.getElementById("tmx-input");
  if (tmxOpenBtn && tmxInput) {
    tmxOpenBtn.addEventListener("click", function () { tmxInput.click(); });
    tmxInput.addEventListener("change", function () {
      var files = tmxInput.files ? Array.prototype.slice.call(tmxInput.files) : [];
      if (files.length) openTmxFiles(files);
      tmxInput.value = "";
    });
  }

  /* Also accept a drop anywhere on the window, so a miss does nothing bad. */
  window.addEventListener("dragover", function (e) { e.preventDefault(); });
  window.addEventListener("drop", function (e) { e.preventDefault(); });

  /* ---------- Load ---------- */

  function setMessage(el, text, kind) {
    el.textContent = text || "";
    el.classList.remove("is-error", "is-ok");
    if (kind === "error") el.classList.add("is-error");
    if (kind === "ok") el.classList.add("is-ok");
  }

  function loadFile(file) {
    if (!file.type || file.type.indexOf("image/") !== 0) {
      setMessage(messageEl, "That file is not an image. Please drop a .png file.", "error");
      return;
    }
    if (file.type !== "image/png") {
      setMessage(messageEl, "This is not a PNG. PixelSmith expects a .png tileset, but will try it anyway.");
    } else {
      setMessage(messageEl, "");
    }

    state.fileBytes = null;
    readFileBytes(file, function (bytes) { state.fileBytes = bytes; });

    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      if (!img.naturalWidth || !img.naturalHeight) {
        setMessage(messageEl, "Could not read the image size.", "error");
        return;
      }
      if (img.naturalWidth > 8192 || img.naturalHeight > 8192) {
        setMessage(messageEl, "This image is too big. Use a tileset no bigger than 8192 x 8192.", "error");
        return;
      }
      exitTmxMode();
      state.image = img;
      state.fileName = file.name || "tileset";
      state.runs = [];
      state.runCount = 0;
      runsGrid.innerHTML = "";
      state.markup.on = false;
      state.markup.color = "red";
      state.markup.shape = "circle";
      state.markup.sig = "";
      state.markup.activeRun = 0;
      state.markup.nextId = 1;
      state.notesVisible = true;
      state.notesKey = "";
      resetLayerDefs();
      analyzeAndShow();
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      setMessage(messageEl, "Could not open that image.", "error");
    };
    img.src = url;
  }

  function readFileBytes(file, done) {
    try {
      if (file && typeof file.arrayBuffer === "function") {
        file.arrayBuffer().then(function (buf) { done(new Uint8Array(buf)); }, function () { done(null); });
      } else if (typeof FileReader !== "undefined") {
        var fr = new FileReader();
        fr.onload = function () { done(new Uint8Array(fr.result)); };
        fr.onerror = function () { done(null); };
        fr.readAsArrayBuffer(file);
      } else {
        done(null);
      }
    } catch (err) {
      done(null);
    }
  }

  /* ---------- Tile size detection ---------- */

  function readPixels(img) {
    var c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    var ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, 0, c.width, c.height);
  }

  /* ---------- Analyze and show ---------- */

  function analyzeAndShow() {
    var img = state.image;
    var w = img.naturalWidth;
    var h = img.naturalHeight;
    var imageData;
    try {
      imageData = readPixels(img);
    } catch (err) {
      setMessage(messageEl, "Could not read the image pixels. The browser blocked it.", "error");
      return;
    }
    state.sheet = imageData;
    state.sheetSrc = null;
    state.sheetW = w;
    state.sheetHash = hashPixels(imageData.data);

    var candidates = Sort.detectTileSize(imageData.data, w, h);
    state.candidates = candidates;

    var detected = Sort.pickTileSize(candidates, w, h);
    state.detected = detected;
    state.tileSize = detected;

    renderResult(detected);
    showMapSection();
  }

  function renderResult(size) {
    var img = state.image;
    var w = img.naturalWidth, h = img.naturalHeight;
    var cols = Math.max(1, Math.floor(w / size));
    var rows = Math.max(1, Math.floor(h / size));
    state.cols = cols;
    state.rows = rows;
    if (pickerTileSizeInput) {
      pickerTileSizeInput.value = String(size);
      pickerTileSizeInput.classList.remove("is-invalid");
    }
    updatePickerSummary();
    setupSort();
  }

  function updatePickerSummary() {
    if (!pickerSummaryEl) return;
    if (!state.image || !state.sheet) { pickerSummaryEl.textContent = "-"; return; }
    pickerSummaryEl.textContent = (state.fileName || "tileset") + " · " + state.sheet.width + " x " + state.sheet.height +
      " px · Tile " + state.tileSize + " px · " + state.cols + " x " + state.rows + " tiles (" + (state.cols * state.rows) + ")";
  }

  /* ---------- Sheet labels and Edge ring ---------- */

  var sortNote = document.getElementById("picker-message");
  var pickerSummaryEl = document.getElementById("picker-summary");
  var pickerTileSizeInput = document.getElementById("picker-tile-size");
  var pickerClearLabelsBtn = document.getElementById("picker-clear-labels");
  var pickerStatusEl = document.getElementById("picker-status");
  var labelSection = document.getElementById("label-section");
  var labelWrap = document.getElementById("label-wrap");
  var labelCanvas = document.getElementById("label-canvas");
  var labelBoxesEl = document.getElementById("label-boxes");
  var labelDrag = null;
  var previewBoxEl = null;
  var previewRaf = 0;
  var labelSheetCache = { key: "", base: null };
  var SORT_STORE_PREFIX = "pixelsmith.sort.v1:";
  var CROSS_VERSION = (typeof PhotoMap !== "undefined" && PhotoMap.CROSS_STORE_VERSION) ? PhotoMap.CROSS_STORE_VERSION : 2;
  var SORT_STORE_VERSION = 6; // step 41: old v5 sorts and label boxes are cleared on load
  var CROSS_LABEL_NAMES = ["Fill", "Ground", "N", "NE", "E", "SE", "S", "SW", "W", "NW", "IN_NW", "IN_NE", "IN_SE", "IN_SW"];

  function hashPixels(data) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < data.length; i++) {
      h ^= data[i];
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function sortKeyForCurrentSheet() {
    return SORT_STORE_PREFIX + state.sheet.width + "x" + state.sheet.height + ":" + state.tileSize + ":" + state.sheetHash.toString(16);
  }

  function sanitizeLabels(raw, cols, rows) {
    if (!Array.isArray(raw)) return [];
    var out = [];
    raw.forEach(function (b) {
      if (!b || typeof b !== "object") return;
      if (Sort.GROUP_IDS.indexOf(b.group) === -1) return;
      var x = Math.floor(Number(b.x)), y = Math.floor(Number(b.y));
      var w = Math.floor(Number(b.w)), h = Math.floor(Number(b.h));
      if (!isFinite(x) || !isFinite(y) || !isFinite(w) || !isFinite(h) || w < 1 || h < 1) return;
      var x0 = Math.max(0, Math.min(cols - 1, x));
      var y0 = Math.max(0, Math.min(rows - 1, y));
      var x1 = Math.max(x0, Math.min(cols - 1, x + w - 1));
      var y1 = Math.max(y0, Math.min(rows - 1, y + h - 1));
      out.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, group: b.group });
    });
    return out;
  }

  function loadSavedSort(key, count, cols, rows) {
    try {
      var raw = window.localStorage.getItem(key);
      if (!raw) return null;
      var obj = JSON.parse(raw);
      if (!obj || !Array.isArray(obj.roles) || obj.roles.length !== count) return null;
      if (obj.v !== SORT_STORE_VERSION) {
        /* Step 41: old saved sorts (v5 and older) hold old tile picks, label
         * boxes and tile tiles. Clear all of them and show a visible line. */
        return {
          oldSort: true, roles: null, labels: [], cross: null, crossLabels: {},
          crossNotice: "Old saved sort picks and label boxes cleared. Press Draw Edge ring box again."
        };
      }
      for (var i = 0; i < count; i++) {
        if (Sort.GROUP_IDS.indexOf(obj.roles[i]) === -1) return null;
      }
      var crossLabels = sanitizeCrossLabels(obj.crossLabels, count);
      var cross = null, crossNotice = "";
      if (obj.cross) {
        if (!obj.cross.v || obj.cross.v !== CROSS_VERSION) {
          /* Cross boxes saved before step 39 have no version or per-tile labels.
           * Step 45: keep any hand-set labels, because they work without a box. */
          crossNotice = "Old Edge ring box cleared, press Draw Edge ring box again";
        } else {
          cross = sanitizeCross(obj.cross, cols, rows);
          if (!cross) { crossNotice = "Saved Edge ring box cleared, press Draw Edge ring box again"; }
        }
      }
      return { roles: obj.roles, labels: sanitizeLabels(obj.labels, cols, rows), cross: cross, crossLabels: crossLabels, crossNotice: crossNotice };
    } catch (err) {
      return null;
    }
  }

  function safeRgb(c) {
    if (!c || typeof c !== "object") return null;
    var r = Number(c.r), g = Number(c.g), b = Number(c.b);
    if (!isFinite(r) || !isFinite(g) || !isFinite(b)) return null;
    function clamp(v) { return Math.max(0, Math.min(255, Math.round(v))); }
    return { r: clamp(r), g: clamp(g), b: clamp(b) };
  }

  function sanitizeCross(raw, cols, rows) {
    if (!raw || typeof raw !== "object" || raw.v !== CROSS_VERSION) return null;
    var x = Number(raw.x), y = Number(raw.y), w = Number(raw.w), h = Number(raw.h);
    if (!isFinite(x) || !isFinite(y) || !isFinite(w) || !isFinite(h) ||
      x !== Math.floor(x) || y !== Math.floor(y) || w !== Math.floor(w) || h !== Math.floor(h) ||
      x < 0 || y < 0 || w < 1 || h < 1 || x + w > cols || y + h > rows) return null;
    var ground = safeRgb(raw.ground), patch = safeRgb(raw.patch);
    if (!ground || !patch) return null;
    var tiles = {};
    if (raw.tiles && typeof raw.tiles === "object") {
      for (var k in raw.tiles) {
        if (!Object.prototype.hasOwnProperty.call(raw.tiles, k)) continue;
        var idx = Number(k);
        if (!isFinite(idx) || idx !== Math.floor(idx) || idx < 0 || idx >= cols * rows) continue;
        if (typeof raw.tiles[k] !== "string" || CROSS_LABEL_NAMES.indexOf(raw.tiles[k]) === -1) continue;
        tiles[String(idx)] = raw.tiles[k];
      }
    }
    var byLabel = {};
    if (raw.byLabel && typeof raw.byLabel === "object") {
      for (var lb in raw.byLabel) {
        if (!Object.prototype.hasOwnProperty.call(raw.byLabel, lb)) continue;
        var bidx = Number(raw.byLabel[lb]);
        if (!isFinite(bidx) || bidx !== Math.floor(bidx) || bidx < 0 || bidx >= cols * rows) continue;
        if (CROSS_LABEL_NAMES.indexOf(lb) === -1) continue;
        byLabel[lb] = bidx;
      }
    }
    return { v: CROSS_VERSION, x: x, y: y, w: w, h: h, ground: ground, patch: patch, mid: safeRgb(raw.mid), tiles: tiles, byLabel: byLabel };
  }

  function sanitizeCrossLabels(raw, count) {
    var out = {};
    if (!raw || typeof raw !== "object") return out;
    var allowed = ["Fill", "Ground", "N", "NE", "E", "SE", "S", "SW", "W", "NW", "IN_NW", "IN_NE", "IN_SE", "IN_SW", "drop"];
    for (var k in raw) {
      if (!Object.prototype.hasOwnProperty.call(raw, k)) continue;
      var idx = Number(k);
      if (!isFinite(idx) || idx !== Math.floor(idx) || idx < 0 || idx >= count) continue;
      if (typeof raw[k] !== "string" || allowed.indexOf(raw[k]) === -1) continue;
      out[String(idx)] = raw[k];
    }
    return out;
  }

  function saveSort() {
    if (!state.sort) return false;
    try {
      var labels = state.sort.labels.map(function (b) {
        return { x: b.x, y: b.y, w: b.w, h: b.h, group: b.group };
      });
      window.localStorage.setItem(state.sort.key, JSON.stringify({ v: SORT_STORE_VERSION, roles: state.sort.roles, labels: labels, cross: state.sort.cross || null, crossLabels: state.sort.crossLabels || {} }));
      return true;
    } catch (err) {
      return false;
    }
  }

  function defaultRoles(count) {
    var out = new Array(count);
    for (var i = 0; i < count; i++) out[i] = "transparent";
    return out;
  }

  function setupSort() {
    if (!state.sheet) return;
    var ts = state.tileSize;
    var cols = state.cols, rows = state.rows;
    var count = cols * rows;
    var key = sortKeyForCurrentSheet();
    var saved = loadSavedSort(key, count, cols, rows);

    /* Step 46: the tile sorter is gone. Do not run the auto sorter on load or
     * on every change. Old saved roles are kept only so old saves still load. */
    var oldSortCleared = !!(saved && saved.oldSort);
    var roles = (saved && !oldSortCleared && saved.roles) ? saved.roles.slice() : defaultRoles(count);

    var crossNotice = saved && saved.crossNotice ? saved.crossNotice : "";
    state.sort = {
      key: key,
      ts: ts,
      cols: cols,
      rows: rows,
      autoRoles: roles.slice(),
      autoDetails: null,
      roles: roles,
      labels: [],
      nextBoxId: 1,
      selectedBoxId: null,
      pendingBox: null,
      selected: -1,
      els: [],
      toolOn: true,
      cross: saved && !oldSortCleared && saved.cross ? saved.cross : null,
      crossLabels: saved && !oldSortCleared && saved.crossLabels ? saved.crossLabels : {},
      crossMode: false,
      crossNotice: crossNotice,
      sortNotice: oldSortCleared ? saved.crossNotice : ""
    };
    /* Check the stored cross against this sheet before it is used. */
    if (state.sort.cross && !crossNotice && PhotoMap && PhotoMap.validateStoredCross) {
      var crossCheck = PhotoMap.validateStoredCross(state.sheet.data, state.sheet.width, state.sheet.height, ts, state.sort.cross);
      if (!crossCheck.ok) {
        crossNotice = "Saved Edge ring box cleared: " + crossCheck.reason + ". Press Draw Edge ring box again.";
      }
    }
    if (crossNotice) {
      state.sort.cross = null;
      /* Step 45: hand labels are kept when a saved box is cleared. */
      state.sort.crossNotice = crossNotice;
      saveSort();
    }
    labelDrag = null;
    removePreviewBox();
    labelSheetCache.key = "";
    pickerCache.key = "";
    if (pickerTileSizeInput) {
      pickerTileSizeInput.value = String(ts);
      pickerTileSizeInput.classList.remove("is-invalid");
    }
    updatePickerSummary();
    labelSection.hidden = false;
    labelBoxesEl.classList.add("is-tool-on");

    if (crossNotice) setMessage(sortNote, crossNotice, "error");
    else setMessage(sortNote, saved ? "Loaded your saved labels for this tileset." : "", saved ? "ok" : "");
    renderLabelSheet();
    updateCrossUI();
    renderLabelBoxes();
  }

  function groupLabel(id) {
    for (var i = 0; i < Sort.GROUPS.length; i++) {
      if (Sort.GROUPS[i].id === id) return Sort.GROUPS[i].label;
    }
    return id;
  }

  /* ---------- Label tiles: sheet with grid, drag boxes, name them ---------- */

  function renderLabelSheet(force) {
    if (!state.sheet || !state.sort) return;
    var sheetW = state.sheet.width, sheetH = state.sheet.height;
    var ts = state.sort.ts;
    var availW = Math.max(240, labelWrap.clientWidth || 900);
    var maxH = 460;
    var zoom = Math.floor(Math.min(availW / sheetW, maxH / sheetH));
    if (zoom < 1) zoom = 1;
    if (zoom > 12) zoom = 12;
    var cw = sheetW * zoom, ch = sheetH * zoom;
    var key = [state.sheetHash, ts, state.sort.cols, state.sort.rows, zoom, cw, ch].join(":");

    // Step 46: draw the sheet and its grid once into a cached bitmap. Label
    // chips and boxes are DOM layers, so a label change never redraws this.
    if (!force && labelSheetCache.key === key && labelSheetCache.base) {
      if (labelCanvas.width !== cw || labelCanvas.height !== ch) {
        labelCanvas.width = cw;
        labelCanvas.height = ch;
        labelCanvas.getContext("2d").drawImage(labelSheetCache.base, 0, 0);
      }
      return;
    }
    var base = labelSheetCache.base || document.createElement("canvas");
    labelSheetCache.base = base;
    base.width = cw;
    base.height = ch;
    var bctx = base.getContext("2d");
    bctx.imageSmoothingEnabled = false;
    bctx.clearRect(0, 0, cw, ch);
    bctx.drawImage(state.image, 0, 0, sheetW, sheetH, 0, 0, cw, ch);
    var cols = state.sort.cols, rows = state.sort.rows;
    var stepX = ts * zoom, stepY = ts * zoom;
    bctx.fillStyle = "rgba(255,255,255,0.32)";
    for (var c = 1; c < cols; c++) bctx.fillRect(Math.round(c * stepX), 0, 1, ch);
    for (var r = 1; r < rows; r++) bctx.fillRect(0, Math.round(r * stepY), cw, 1);
    bctx.fillStyle = "rgba(255,255,255,0.5)";
    bctx.fillRect(0, 0, cw, 1);
    bctx.fillRect(0, ch - 1, cw, 1);
    bctx.fillRect(0, 0, 1, ch);
    bctx.fillRect(cw - 1, 0, 1, ch);

    labelCanvas.width = cw;
    labelCanvas.height = ch;
    labelCanvas.style.width = cw <= availW ? cw + "px" : "100%";
    var ctx = labelCanvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(base, 0, 0);
    labelSheetCache.key = key;
  }

  function boxStyle(el, box) {
    var cols = state.sort.cols, rows = state.sort.rows;
    el.style.left = (box.x / cols * 100) + "%";
    el.style.top = (box.y / rows * 100) + "%";
    el.style.width = (box.w / cols * 100) + "%";
    el.style.height = (box.h / rows * 100) + "%";
  }

  function renderLabelBoxes() {
    if (!state.sort) return;
    labelBoxesEl.innerHTML = "";
    previewBoxEl = null;

    if (state.sort.cross) {
      var crossBox = state.sort.cross;
      var cd = document.createElement("div");
      cd.className = "label-box is-cross";
      cd.setAttribute("data-cross", "1");
      boxStyle(cd, crossBox);
      var ct = document.createElement("span");
      ct.className = "label-tag";
      ct.textContent = "Edge ring";
      cd.appendChild(ct);
      var crossRes = currentCross();
      var grid = document.createElement("div");
      grid.className = "cross-grid";
      grid.style.gridTemplateColumns = "repeat(" + crossBox.w + ", minmax(0, 1fr))";
      grid.style.gridTemplateRows = "repeat(" + crossBox.h + ", minmax(0, 1fr))";
      for (var ry = 0; ry < crossBox.h; ry++) {
        for (var rx = 0; rx < crossBox.w; rx++) {
          var cIdx = (crossBox.y + ry) * state.sort.cols + (crossBox.x + rx);
          var cInfo = crossRes && crossRes.cells ? crossRes.cells[cIdx] : null;
          var cellEl = document.createElement("div");
          cellEl.className = "cross-cell";
          cellEl.setAttribute("data-index", String(cIdx));
          var cUnc = !!(cInfo && cInfo.uncertain && !cInfo.manual);
          cellEl.title = "Sheet tile " + cIdx + ": " + (cInfo && cInfo.label ? cInfo.label + (cUnc ? "?" : "") : "no label") +
            (cInfo && cInfo.manual ? " (set by hand)" : "") + (cUnc ? " (check this label by hand)" : "") +
            ". Click or right-click to set the label.";
          if (cInfo && cInfo.label) {
            if (cUnc) cellEl.classList.add("is-uncertain");
            if (labelBoxesEl.clientWidth / state.sort.cols < 12) {
              /* Too small for text on the sheet: show a dot; the zoom box below has the labels. */
              cellEl.classList.add("has-label");
              if (cInfo.manual) cellEl.classList.add("is-manual");
            } else {
              var chip = document.createElement("span");
              chip.className = "cross-label" + (cUnc ? " is-uncertain" : "");
              chip.textContent = cInfo.label + (cUnc ? "?" : "");
              if (cInfo.manual) cellEl.classList.add("is-manual");
              cellEl.appendChild(chip);
            }
          }
          grid.appendChild(cellEl);
        }
      }
      cd.appendChild(grid);
      labelBoxesEl.appendChild(cd);
    }

    /* Step 45: show hand-set labels on any sheet tile outside the ring box. */
    var manualMap = state.sort.crossLabels || {};
    var mcols = state.sort.cols, mrows = state.sort.rows, cbox = state.sort.cross;
    Object.keys(manualMap).forEach(function (mk) {
      var midx = Number(mk), mlab = manualMap[mk];
      if (!isFinite(midx) || midx < 0 || midx >= mcols * mrows) return;
      var mx = midx % mcols, my = Math.floor(midx / mcols);
      if (cbox && mx >= cbox.x && mx < cbox.x + cbox.w && my >= cbox.y && my < cbox.y + cbox.h) return;
      var cell = document.createElement("div");
      cell.className = "sheet-label-cell" + (mlab === "drop" ? " is-ignore" : "");
      boxStyle(cell, { x: mx, y: my, w: 1, h: 1 });
      var chip = document.createElement("span");
      chip.className = "cross-label is-manual";
      chip.textContent = mlab === "drop" ? "Ignore" : mlab;
      cell.appendChild(chip);
      labelBoxesEl.appendChild(cell);
    });
  }

  /* Step 46: the picker is the full sheet grid in its original layout. One
   * cached canvas holds the sheet tiles. A second canvas holds the labels, so
   * a label change never moves or redraws a tile. */
  var tilePickerEl = document.getElementById("tile-picker");
  var tilePickerGridEl = document.getElementById("tile-picker-grid");
  var tilePickerCanvas = document.getElementById("tile-picker-canvas");
  var pickerLabelsCanvas = document.getElementById("tile-picker-labels");
  var pickerCache = { key: "", cell: 0, cols: 0, rows: 0, labels: {} };
  var pickerHoverEvent = null;
  var pickerHoverRaf = 0;

  function pickerCellSize(cols) {
    var avail = (tilePickerEl ? tilePickerEl.clientWidth : 900) - 16;
    if (avail < 64) avail = 880;
    var cell = Math.floor(avail / cols);
    if (cell < 16) cell = 16;
    if (cell > 32) cell = 32;
    return cell;
  }

  function pickerKey(cols, rows, cell) {
    return [state.sheetHash, state.tileSize, cols, rows, cell, state.sheet.width, state.sheet.height].join(":");
  }

  /* Draw the cached tile grid, then the label layer in one pass. */
  function renderTilePicker(force, skipLabels) {
    if (!tilePickerEl || !tilePickerGridEl || !tilePickerCanvas || !pickerLabelsCanvas) return;
    if (!state.sort || !state.sheet || !state.image) return;
    var cols = state.sort.cols, rows = state.sort.rows, ts = state.sort.ts;
    var cell = pickerCellSize(cols);
    var key = pickerKey(cols, rows, cell);
    if (force || pickerCache.key !== key) {
      pickerCache.key = key;
      pickerCache.cell = cell;
      pickerCache.cols = cols;
      pickerCache.rows = rows;
      var w = cols * cell, h = rows * cell;
      tilePickerCanvas.width = w;
      tilePickerCanvas.height = h;
      pickerLabelsCanvas.width = w;
      pickerLabelsCanvas.height = h;
      var cssW = w + "px", cssH = h + "px";
      tilePickerCanvas.style.width = cssW;
      tilePickerCanvas.style.height = cssH;
      pickerLabelsCanvas.style.width = cssW;
      pickerLabelsCanvas.style.height = cssH;
      tilePickerGridEl.style.width = cssW;
      tilePickerGridEl.style.height = cssH;
      var ctx = tilePickerCanvas.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, w, h);
      /* One scaled copy of the sheet keeps every column and row in place. */
      ctx.drawImage(state.image, 0, 0, cols * ts, rows * ts, 0, 0, w, h);
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      for (var c = 1; c < cols; c++) ctx.fillRect(Math.round(c * cell), 0, 1, h);
      for (var r = 1; r < rows; r++) ctx.fillRect(0, Math.round(r * cell), w, 1);
      tilePickerEl.setAttribute("data-cols", String(cols));
      tilePickerEl.setAttribute("data-rows", String(rows));
      tilePickerEl.setAttribute("data-tile-size", String(ts));
      tilePickerEl.setAttribute("data-cell", String(cell));
    }
    if (skipLabels) return;
    renderPickerLabels();
  }

  function pickerLabelMap() {
    var out = {};
    var res = state.sort.cross ? currentCross() : manualLabelsCross();
    if (res && res.cells) {
      for (var k in res.cells) {
        if (!Object.prototype.hasOwnProperty.call(res.cells, k)) continue;
        var c = res.cells[k];
        if (c && c.label) {
          out[k] = {
            text: c.label + (c.uncertain && !c.manual ? "?" : ""),
            manual: !!c.manual,
            uncertain: !!(c.uncertain && !c.manual),
            ignore: false
          };
        }
      }
    }
    var manual = state.sort.crossLabels || {};
    var keys = Object.keys(manual);
    for (var i = 0; i < keys.length; i++) {
      var mk = keys[i], lab = manual[mk];
      out[mk] = { text: lab === "drop" ? "Ignore" : lab, manual: true, uncertain: false, ignore: lab === "drop" };
    }
    return out;
  }

  function fitPickerText(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    var t = text;
    while (t.length > 1 && ctx.measureText(t + "…").width > maxW) t = t.slice(0, -1);
    return t + "…";
  }

  function drawPickerBadge(ctx, idx, info, cell, cols) {
    if (!info) return;
    var x = (idx % cols) * cell, y = Math.floor(idx / cols) * cell;
    var fontPx = cell >= 28 ? 10 : cell >= 20 ? 9 : 8;
    ctx.font = "700 " + fontPx + "px system-ui, -apple-system, Segoe UI, Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    var pad = cell >= 24 ? 2 : 1;
    var bh = Math.min(cell - 2, Math.max(10, Math.round(cell * 0.62)));
    var by = y + cell - bh - (cell >= 24 ? 2 : 1);
    var bx = x + pad, bw = cell - pad * 2;
    if (info.manual) ctx.fillStyle = info.ignore ? "#6b7280" : "#ffd166";
    else if (info.uncertain) ctx.fillStyle = "#3a2a12";
    else ctx.fillStyle = "rgba(16,18,23,0.88)";
    ctx.fillRect(bx, by, bw, bh);
    if (info.uncertain) {
      ctx.strokeStyle = "#ffb347";
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, Math.max(1, bw - 1), Math.max(1, bh - 1));
    }
    ctx.fillStyle = info.manual ? "#101217" : info.uncertain ? "#ffb347" : "#9ee6b0";
    ctx.save();
    ctx.beginPath();
    ctx.rect(bx, by, bw, bh);
    ctx.clip();
    ctx.fillText(fitPickerText(ctx, info.text, Math.max(4, bw - 2)), x + cell / 2, by + bh / 2 + 0.5);
    ctx.restore();
  }

  /* Full label pass: clear once, then draw every label in one loop. */
  function renderPickerLabels() {
    if (!pickerLabelsCanvas || !pickerCache.cell || !state.sort) return;
    var cell = pickerCache.cell, cols = pickerCache.cols, rows = pickerCache.rows;
    var w = cols * cell, h = rows * cell;
    var ctx = pickerLabelsCanvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);
    var labels = pickerLabelMap();
    pickerCache.labels = labels;
    var keys = Object.keys(labels);
    for (var i = 0; i < keys.length; i++) {
      var idx = Number(keys[i]);
      if (!isFinite(idx) || idx < 0 || idx >= cols * rows) continue;
      drawPickerBadge(ctx, idx, labels[keys[i]], cell, cols);
    }
  }

  /* Changed-cell redraw: clear and redraw only one picker tile label. */
  function renderPickerCell(idx) {
    if (!pickerLabelsCanvas || !pickerCache.cell || !state.sort) return;
    var cols = pickerCache.cols, rows = pickerCache.rows, cell = pickerCache.cell;
    if (!isFinite(idx) || idx < 0 || idx >= cols * rows) return;
    var labels = pickerLabelMap();
    pickerCache.labels = labels;
    var x = (idx % cols) * cell, y = Math.floor(idx / cols) * cell;
    var ctx = pickerLabelsCanvas.getContext("2d");
    ctx.clearRect(x, y, cell, cell);
    var info = labels[String(idx)];
    if (info) drawPickerBadge(ctx, idx, info, cell, cols);
  }

  function pickerIdxAt(clientX, clientY) {
    if (!tilePickerCanvas || !state.sort || !pickerCache.cell) return -1;
    var r = tilePickerCanvas.getBoundingClientRect();
    if (!r.width || !r.height) return -1;
    var cols = pickerCache.cols, rows = pickerCache.rows;
    var px = (clientX - r.left) / r.width * cols;
    var py = (clientY - r.top) / r.height * rows;
    if (px < 0 || py < 0 || px >= cols || py >= rows) return -1;
    return Math.floor(py) * cols + Math.floor(px);
  }

  function pickerTileText(idx) {
    if (!state.sort) return "";
    var cols = state.sort.cols, rows = state.sort.rows;
    if (!isFinite(idx) || idx < 0 || idx >= cols * rows) return "";
    if (state.paintPick) {
      var pdef = activeLayerDef();
      return "Tile " + idx + " (col " + (idx % cols) + ", row " + Math.floor(idx / cols) + "): click to choose it for painting on layer " + (pdef ? pdef.name : "") + ". Right-click sets its label.";
    }
    var info = (pickerCache.labels || {})[String(idx)];
    var cur = state.sort.crossLabels ? state.sort.crossLabels[String(idx)] : undefined;
    var txt = "no label";
    if (cur === "drop") txt = "Ignore (set by hand)";
    else if (cur) txt = cur + " (set by hand)";
    else if (info) txt = info.text + (info.uncertain ? " (check this label by hand)" : " (from sheet)");
    return "Tile " + idx + " (col " + (idx % cols) + ", row " + Math.floor(idx / cols) + "): " + txt + ". Click or right-click to set its label.";
  }

  function updatePickerHover() {
    pickerHoverRaf = 0;
    var ev = pickerHoverEvent;
    pickerHoverEvent = null;
    if (!ev || !tilePickerCanvas) return;
    var idx = pickerIdxAt(ev.clientX, ev.clientY);
    if (idx < 0) return;
    var txt = pickerTileText(idx);
    if (pickerStatusEl) pickerStatusEl.textContent = txt;
    tilePickerCanvas.title = txt;
  }

  if (tilePickerCanvas) {
    tilePickerCanvas.addEventListener("click", function (e) {
      var idx = pickerIdxAt(e.clientX, e.clientY);
      if (idx < 0) return;
      e.preventDefault();
      e.stopPropagation();
      if (state.paintPick) { choosePaintTile(idx); return; }
      openCrossMenu(idx, e.clientX, e.clientY);
    });
    tilePickerCanvas.addEventListener("contextmenu", function (e) {
      var idx = pickerIdxAt(e.clientX, e.clientY);
      if (idx < 0) return;
      e.preventDefault();
      e.stopPropagation();
      openCrossMenu(idx, e.clientX, e.clientY);
    });
    tilePickerCanvas.addEventListener("pointermove", function (e) {
      pickerHoverEvent = { clientX: e.clientX, clientY: e.clientY };
      if (pickerHoverRaf) return;
      pickerHoverRaf = requestAnimationFrame(updatePickerHover);
    });
    tilePickerCanvas.addEventListener("pointerleave", function () {
      pickerHoverEvent = null;
      if (pickerStatusEl) pickerStatusEl.textContent = defaultPickerStatus();
      tilePickerCanvas.removeAttribute("title");
    });
  }

  function applyPickerTileSize(raw) {
    if (!state.image || !state.sheet) return;
    var txt = String(raw == null ? "" : raw).trim();
    var v = Number(txt);
    var maxS = Math.min(state.sheet.width, state.sheet.height);
    var ok = txt !== "" && isFinite(v) && v === Math.floor(v) && v >= 1 && v <= maxS;
    if (pickerTileSizeInput) pickerTileSizeInput.classList.toggle("is-invalid", !ok);
    if (!ok) {
      setMessage(sortNote, "Tile size must be a whole number from 1 to " + maxS + " px.", "error");
      return;
    }
    if (v === state.tileSize && state.sort && state.sort.ts === v) {
      if (pickerTileSizeInput) pickerTileSizeInput.value = String(v);
      return;
    }
    closeCrossMenu();
    state.tileSize = v;
    state.tileProfiles = null;
    renderResult(v);
    renderMaps();
    setMessage(sortNote, "Tile size set to " + v + " px. Grid: " + state.cols + " x " + state.rows + " tiles.", "ok");
  }
  if (pickerTileSizeInput) {
    pickerTileSizeInput.addEventListener("change", function () { applyPickerTileSize(pickerTileSizeInput.value); });
    pickerTileSizeInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); applyPickerTileSize(pickerTileSizeInput.value); }
    });
    pickerTileSizeInput.addEventListener("blur", function () {
      if (pickerTileSizeInput.classList.contains("is-invalid")) {
        pickerTileSizeInput.value = String(state.tileSize || 32);
        pickerTileSizeInput.classList.remove("is-invalid");
      }
    });
  }

  function clearAllHandLabels() {
    if (!state.sort) return;
    closeCrossMenu();
    var n = Object.keys(state.sort.crossLabels || {}).length;
    if (!n) {
      setMessage(sortNote, "No hand labels to clear.", "");
      return;
    }
    state.sort.crossLabels = {};
    if (state.sort.cross) refreshStoredCross();
    saveSort();
    updateCrossUI();
    renderLabelBoxes();
    renderMaps();
    setMessage(sortNote, "Cleared " + n + " hand label" + (n === 1 ? "" : "s") + ".", "ok");
  }
  if (pickerClearLabelsBtn) pickerClearLabelsBtn.addEventListener("click", clearAllHandLabels);

  function cellFromEvent(e) {
    var rect = labelBoxesEl.getBoundingClientRect();
    var cols = state.sort.cols, rows = state.sort.rows;
    var fx = (e.clientX - rect.left) / rect.width;
    var fy = (e.clientY - rect.top) / rect.height;
    return {
      cx: Math.max(0, Math.min(cols - 1, Math.floor(fx * cols))),
      cy: Math.max(0, Math.min(rows - 1, Math.floor(fy * rows)))
    };
  }

  function cellsToBox(a, b) {
    return {
      x: Math.min(a.cx, b.cx),
      y: Math.min(a.cy, b.cy),
      w: Math.abs(a.cx - b.cx) + 1,
      h: Math.abs(a.cy - b.cy) + 1
    };
  }

  labelBoxesEl.addEventListener("pointerdown", function (e) {
    if (!state.sort) return;
    if (e.target && e.target.closest && e.target.closest(".cross-cell")) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    labelDrag = {
      startX: e.clientX,
      startY: e.clientY,
      startCell: cellFromEvent(e),
      box: null,
      moved: false,
      crossMode: !!(state.sort.crossMode)
    };
    try { labelBoxesEl.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    e.preventDefault();
  });

  function removePreviewBox() {
    if (previewRaf) { cancelAnimationFrame(previewRaf); previewRaf = 0; }
    if (previewBoxEl && previewBoxEl.parentNode) previewBoxEl.parentNode.removeChild(previewBoxEl);
    previewBoxEl = null;
  }

  function updatePreviewBox() {
    previewRaf = 0;
    if (!labelDrag || !labelDrag.crossMode || !labelDrag.moved || !labelDrag.box || !state.sort) return;
    if (!previewBoxEl) {
      var cols = state.sort.cols;
      if (!cols) return;
      previewBoxEl = document.createElement("div");
      previewBoxEl.className = "label-box is-preview is-cross";
      labelBoxesEl.appendChild(previewBoxEl);
    }
    boxStyle(previewBoxEl, labelDrag.box);
  }

  /* Step 46: pointer moves only update one box element, once per frame. */
  labelBoxesEl.addEventListener("pointermove", function (e) {
    if (!labelDrag || !state.sort) return;
    var dx = e.clientX - labelDrag.startX;
    var dy = e.clientY - labelDrag.startY;
    if (!labelDrag.moved && dx * dx + dy * dy > 30) labelDrag.moved = true;
    if (labelDrag.moved && labelDrag.crossMode) {
      labelDrag.box = cellsToBox(labelDrag.startCell, cellFromEvent(e));
      if (!previewRaf) previewRaf = requestAnimationFrame(updatePreviewBox);
    }
  });

  function endLabelDrag(e) {
    if (!labelDrag || !state.sort) return;
    var d = labelDrag;
    labelDrag = null;
    removePreviewBox();
    if (d.crossMode) {
      var cbox = d.moved && d.box ? d.box : { x: d.startCell.cx, y: d.startCell.cy, w: 1, h: 1 };
      state.sort.cross = { v: CROSS_VERSION, x: cbox.x, y: cbox.y, w: cbox.w, h: cbox.h, ground: null, patch: null, mid: null, tiles: {}, byLabel: {} };
      state.sort.crossMode = false;
      state.sort.crossNotice = "";
      state.sort.sortNotice = "";
      closeCrossMenu();
      /* Step 45: hand-set labels are sheet-wide and are kept when a box is drawn. */
      refreshStoredCross();
      var csaved = saveSort();
      updateCrossUI();
      renderLabelBoxes();
      renderMaps();
      if (!csaved) setMessage(sortNote, "Edge ring box set. This browser did not let PixelSmith save it.", "error");
      else setMessage(sortNote, "Edge ring box set and saved.", "ok");
      return;
    }
    /* Step 45: a click on any sheet tile opens the hand label menu. Step 46:
     * a drag outside the Edge ring tool does nothing (the tile sorter is gone). */
    if (e && d.startCell && !d.moved) {
      var clickIdx = d.startCell.cy * state.sort.cols + d.startCell.cx;
      openCrossMenu(clickIdx, e.clientX, e.clientY);
    }
  }

  labelBoxesEl.addEventListener("pointerup", function (e) { endLabelDrag(e); });
  labelBoxesEl.addEventListener("pointercancel", function () {
    labelDrag = null;
    removePreviewBox();
  });
  labelBoxesEl.addEventListener("click", function (e) {
    var cellEl = e.target && e.target.closest ? e.target.closest(".cross-cell") : null;
    if (!cellEl || !state.sort || !state.sort.cross) return;
    e.preventDefault();
    e.stopPropagation();
    openCrossMenu(Number(cellEl.getAttribute("data-index")), e.clientX, e.clientY);
  });
  labelBoxesEl.addEventListener("contextmenu", function (e) {
    if (!state.sort || !state.sheet) return;
    var cellEl = e.target && e.target.closest ? e.target.closest(".cross-cell") : null;
    var idx;
    if (cellEl) idx = Number(cellEl.getAttribute("data-index"));
    else {
      var sc = cellFromEvent(e);
      idx = sc.cy * state.sort.cols + sc.cx;
    }
    if (!isFinite(idx) || idx < 0) return;
    e.preventDefault();
    e.stopPropagation();
    openCrossMenu(idx, e.clientX, e.clientY);
  });

  /* ---------- Edge ring box (step 33) ---------- */

  var crossDrawBtn = document.getElementById("cross-draw");
  var crossClearBtn = document.getElementById("cross-clear");
  var crossResultEl = document.getElementById("cross-result");
  var crossTableEl = document.getElementById("cross-table");
  var mapCrossTableEl = document.getElementById("map-cross-table");
  var CROSS_TABLE_ORDER = ["Fill", "Ground", "N", "NE", "E", "SE", "S", "SW", "W", "NW", "IN_NW", "IN_NE", "IN_SE", "IN_SW"];

  /* STEP 41: label -> sheet cell (col,row) table from the Edge ring result. */
  function crossTableText(res) {
    if (!res || !res.ok || !res.byLabel || !res.cols) return "";
    var cols = res.cols, parts = [], seen = {};
    CROSS_TABLE_ORDER.forEach(function (label) {
      if (!Object.prototype.hasOwnProperty.call(res.byLabel, label)) return;
      var idx = res.byLabel[label];
      if (typeof idx !== "number" || !isFinite(idx) || idx < 0) return;
      seen[label] = true;
      parts.push(label + " col " + (idx % cols) + " row " + Math.floor(idx / cols));
    });
    Object.keys(res.byLabel).sort().forEach(function (label) {
      if (seen[label]) return;
      var idx2 = res.byLabel[label];
      if (typeof idx2 !== "number" || !isFinite(idx2) || idx2 < 0) return;
      parts.push(label + " col " + (idx2 % cols) + " row " + Math.floor(idx2 / cols));
    });
    return parts.join(", ");
  }

  function showCrossTable(res) {
    var table = crossTableText(res);
    var hasCross = !!(state.sort && state.sort.cross);
    var text;
    if (table) text = "Tile table: " + table + ".";
    else if (hasCross) text = "Tile table: the Edge ring box could not be read, so no tiles are used.";
    else text = "Tile table: no Edge ring box set.";
    if (crossTableEl) crossTableEl.textContent = text;
    if (mapCrossTableEl) mapCrossTableEl.textContent = table || hasCross ? text : "Tile table: no Edge ring box set.";
  }

  var manualCache = { key: "", data: null, res: null };
  /* Step 45: labels set by hand alone, with no box. */
  function manualLabelsCross() {
    if (!state.sort || !state.sheet || !state.sheet.data || !state.tileSize || !PhotoMap || !PhotoMap.buildManualCross) return null;
    var manual = state.sort.crossLabels || {};
    if (!Object.keys(manual).length) return null;
    var key = state.tileSize + ":" + JSON.stringify(manual);
    if (manualCache.res && manualCache.key === key && manualCache.data === state.sheet.data) return manualCache.res;
    var res = PhotoMap.buildManualCross(state.sheet.data, state.sheet.width, state.sheet.height, state.tileSize, manual);
    manualCache = { key: key, data: state.sheet.data, res: res && res.ok ? res : null };
    return manualCache.res;
  }

  var crossCache = { key: "", data: null, res: null };
  /* Read the box and store its colours plus the label of every tile found. */
  function refreshStoredCross() {
    if (!state.sort || !state.sort.cross) return null;
    var cb = state.sort.cross;
    var res = currentCross();
    if (res) {
      if (res.ground) cb.ground = { r: res.ground.r, g: res.ground.g, b: res.ground.b };
      if (res.patch) cb.patch = { r: res.patch.r, g: res.patch.g, b: res.patch.b };
      cb.mid = res.mid ? { r: res.mid.r, g: res.mid.g, b: res.mid.b } : null;
      var tiles = {}, byLabel = {};
      if (res.cells) {
        for (var k in res.cells) {
          if (!Object.prototype.hasOwnProperty.call(res.cells, k)) continue;
          var c = res.cells[k];
          if (c && c.label) tiles[String(k)] = c.label;
        }
      }
      if (res.byLabel) {
        for (var lb in res.byLabel) {
          if (!Object.prototype.hasOwnProperty.call(res.byLabel, lb)) continue;
          /* Store only box tiles in the saved cross. Hand labels live in
           * crossLabels and are merged again when the box is read. */
          if (tiles[String(res.byLabel[lb])] !== undefined) byLabel[lb] = res.byLabel[lb];
        }
      }
      cb.tiles = tiles;
      cb.byLabel = byLabel;
    }
    cb.v = CROSS_VERSION;
    return res;
  }
  function currentCross() {
    if (!state.sort || !state.sort.cross || !state.sheet || !state.sheet.data || !state.tileSize || !PhotoMap) return null;
    var cb = state.sort.cross, ts = state.tileSize;
    var manual = state.sort.crossLabels || {};
    var key = cb.x + "," + cb.y + "," + cb.w + "," + cb.h + ":" + ts + ":" + JSON.stringify(manual);
    if (crossCache.res && crossCache.key === key && crossCache.data === state.sheet.data) return crossCache.res;
    var res = PhotoMap.readEdgeCross(state.sheet.data, state.sheet.width, state.sheet.height, ts,
      { x: cb.x * ts, y: cb.y * ts, w: cb.w * ts, h: cb.h * ts }, { manual: manual });
    crossCache = { key: key, data: state.sheet.data, res: res };
    return res;
  }
  var crossZoomEl = document.getElementById("cross-zoom");
  var crossZoomCanvas = document.getElementById("cross-zoom-canvas");
  var crossZoomGrid = document.getElementById("cross-zoom-grid");
  function renderCrossZoom() {
    if (!crossZoomEl || !crossZoomCanvas || !crossZoomGrid) return;
    if (!state.sort || !state.sort.cross || !state.sheet || !state.sheet.data) { crossZoomEl.hidden = true; return; }
    var res = currentCross();
    var cb = state.sort.cross, ts = state.tileSize, sCols = state.sort.cols;
    var hostW = crossZoomEl.parentNode ? crossZoomEl.parentNode.clientWidth : 300;
    var maxW = Math.max(180, (hostW || 320) - 26);
    var cell = Math.max(18, Math.min(44, Math.floor(maxW / cb.w)));
    crossZoomCanvas.width = cb.w * cell;
    crossZoomCanvas.height = cb.h * cell;
    crossZoomCanvas.style.width = (cb.w * cell) + "px";
    crossZoomCanvas.style.height = (cb.h * cell) + "px";
    var ctx = crossZoomCanvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, crossZoomCanvas.width, crossZoomCanvas.height);
    var sw = state.sheet.width, sh = state.sheet.height;
    var sx = cb.x * ts, sy = cb.y * ts;
    var bw = Math.min(cb.w * ts, sw - sx), bh = Math.min(cb.h * ts, sh - sy);
    if (bw > 0 && bh > 0) {
      ctx.drawImage(state.image, sx, sy, bw, bh, 0, 0, bw * cell, bh * cell);
    }
    crossZoomGrid.innerHTML = "";
    crossZoomGrid.style.gridTemplateColumns = "repeat(" + cb.w + ", " + cell + "px)";
    crossZoomGrid.style.gridTemplateRows = "repeat(" + cb.h + ", " + cell + "px)";
    for (var ry = 0; ry < cb.h; ry++) {
      for (var rx = 0; rx < cb.w; rx++) {
        var idx = (cb.y + ry) * sCols + (cb.x + rx);
        var info = res && res.cells ? res.cells[idx] : null;
        var zUnc = !!(info && info.uncertain && !info.manual);
        var cellEl = document.createElement("div");
        cellEl.className = "cross-cell";
        cellEl.setAttribute("data-index", String(idx));
        cellEl.title = "Sheet tile " + idx + ": " + (info && info.label ? info.label + (zUnc ? "?" : "") : "no label") +
          (info && info.manual ? " (set by hand)" : "") + (zUnc ? " (check this label by hand)" : "") +
          ". Click or right-click to set the label.";
        if (info && info.label) {
          var chip = document.createElement("span");
          chip.className = "cross-label" + (zUnc ? " is-uncertain" : "");
          chip.textContent = info.label + (zUnc ? "?" : "");
          if (info.manual) cellEl.classList.add("is-manual");
          cellEl.appendChild(chip);
        }
        crossZoomGrid.appendChild(cellEl);
      }
    }
    crossZoomEl.hidden = false;
  }
  if (crossZoomGrid) {
    crossZoomGrid.addEventListener("click", function (e) {
      var cellEl = e.target && e.target.closest ? e.target.closest(".cross-cell") : null;
      if (!cellEl || !state.sort || !state.sort.cross) return;
      e.preventDefault();
      e.stopPropagation();
      openCrossMenu(Number(cellEl.getAttribute("data-index")), e.clientX, e.clientY);
    });
    crossZoomGrid.addEventListener("contextmenu", function (e) {
      var cellEl = e.target && e.target.closest ? e.target.closest(".cross-cell") : null;
      if (!cellEl || !state.sort || !state.sort.cross) return;
      e.preventDefault();
      e.stopPropagation();
      openCrossMenu(Number(cellEl.getAttribute("data-index")), e.clientX, e.clientY);
    });
  }

  function updateCrossUI(deltaIdx) {
    if (!state.sort) return;
    if (crossClearBtn) crossClearBtn.hidden = !state.sort.cross;
    if (crossDrawBtn) crossDrawBtn.setAttribute("aria-pressed", state.sort.crossMode ? "true" : "false");
    labelBoxesEl.classList.toggle("is-cross-tool", !!state.sort.crossMode);
    renderCrossZoom();
    if (!crossResultEl) return;
    var tip = PhotoMap && PhotoMap.CROSS_TIP ? PhotoMap.CROSS_TIP :
      "Labels: Fill = plain ground, no edge. N, NE, E, SE, S, SW, W, NW = ground on that side or corner of the tile. IN_NW, IN_NE, IN_SE, IN_SW = a notch in the patch at that corner.";
    crossResultEl.title = tip;
    if (!state.sheet || !state.sheet.data) {
      crossResultEl.textContent = "Edge ring: no tileset sheet is loaded, so the tiles cannot be read.";
      showCrossTable(null);
      return;
    }
    var res = state.sort.cross ? currentCross() : manualLabelsCross();
    if (!state.sort.cross) {
      if (res && res.ok) crossResultEl.textContent = res.text;
      else crossResultEl.textContent = state.sort.crossNotice || "Edge ring: no box set.";
    } else if (res && res.ok) crossResultEl.textContent = res.text + (/\.$/.test(res.text) ? "" : ".");
    else crossResultEl.textContent = res && res.error ? res.error : "Edge ring: no clean tiles read.";
    showCrossTable(res);
    /* One hand label with no box only changes its own picker cell. */
    var delta = typeof deltaIdx === "number" && deltaIdx >= 0 && !state.sort.cross;
    renderTilePicker(false, delta);
    if (delta) renderPickerCell(deltaIdx);
  }

  if (crossDrawBtn) {
    crossDrawBtn.addEventListener("click", function () {
      if (!state.sort) return;
      state.sort.crossMode = !state.sort.crossMode;
      if (state.sort.crossMode) {
        setMessage(sortNote, "Drag a box over the dirt ring around the grass patch on the sheet.", "ok");
      }
      updateCrossUI();
    });
  }
  if (crossClearBtn) {
    crossClearBtn.addEventListener("click", function () {
      if (!state.sort) return;
      state.sort.cross = null;
      state.sort.crossMode = false;
      /* Step 45: Clear box keeps the hand-set labels. */
      state.sort.crossNotice = "";
      state.sort.sortNotice = "";
      closeCrossMenu();
      saveSort();
      updateCrossUI();
      renderLabelBoxes();
      renderMaps();
      setMessage(sortNote, "Edge ring box cleared. Hand-set labels are kept.", "ok");
    });
  }

  /* ---------- Hand-set cross labels (step 36) ---------- */

  var crossMenuEl = null;
  function closeCrossMenu() {
    if (crossMenuEl && crossMenuEl.parentNode) crossMenuEl.parentNode.removeChild(crossMenuEl);
    crossMenuEl = null;
  }
  function setCrossLabel(idx, label) {
    if (!state.sort || !state.sheet) return;
    if (idx < 0 || idx >= state.sort.cols * state.sort.rows) return;
    if (!state.sort.crossLabels) state.sort.crossLabels = {};
    if (label === null) delete state.sort.crossLabels[String(idx)];
    else state.sort.crossLabels[String(idx)] = label;
    if (state.sort.cross) refreshStoredCross();
    saveSort();
    updateCrossUI(idx);
    renderLabelBoxes();
    renderMaps();
    if (label === null) setMessage(sortNote, "Tile " + idx + ": hand label cleared.", "ok");
    else if (label === "drop") setMessage(sortNote, "Tile " + idx + " is ignored.", "ok");
    else setMessage(sortNote, "Tile " + idx + " is set to " + label + " by hand.", "ok");
  }
  function openCrossMenu(idx, clientX, clientY) {
    closeCrossMenu();
    if (!state.sort || !state.sheet) return;
    if (idx < 0 || idx >= state.sort.cols * state.sort.rows) return;
    var res = state.sort.cross ? currentCross() : manualLabelsCross();
    var info = res && res.cells ? res.cells[idx] : null;
    var cur = state.sort.crossLabels ? state.sort.crossLabels[String(idx)] : undefined;
    var cols = state.sort.cols;
    var menu = document.createElement("div");
    menu.className = "cross-menu";
    menu.setAttribute("role", "menu");
    var head = document.createElement("div");
    head.className = "cross-menu-head";
    var curTxt;
    if (cur === "drop") curTxt = "Ignore (by hand)";
    else if (cur) curTxt = cur + " (by hand)";
    else if (info && info.label) curTxt = info.label + (info.uncertain ? "?" : "") + (info.manual ? " (by hand)" : " (from sheet)");
    else curTxt = "no label";
    head.textContent = "Tile " + idx + " (col " + (idx % cols) + ", row " + Math.floor(idx / cols) + ") - " + curTxt;
    menu.appendChild(head);
    var pdef = activeLayerDef();
    var paintBtn = document.createElement("button");
    paintBtn.type = "button";
    paintBtn.className = "cross-menu-btn cross-menu-paint";
    paintBtn.textContent = "Paint with this tile on " + (pdef ? pdef.name : "the map");
    paintBtn.title = "Choose this tile for the map Tile brush on the active layer";
    paintBtn.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      choosePaintTile(idx);
    });
    menu.appendChild(paintBtn);
    var list = document.createElement("div");
    list.className = "cross-menu-list";
    var opts = [["", "Auto (sheet read)"], ["Fill", "Fill"], ["Ground", "Ground"], ["N", "N"], ["NE", "NE"], ["E", "E"], ["SE", "SE"], ["S", "S"], ["SW", "SW"], ["W", "W"], ["NW", "NW"], ["IN_NW", "IN_NW"], ["IN_NE", "IN_NE"], ["IN_SE", "IN_SE"], ["IN_SW", "IN_SW"], ["drop", "Ignore"]];
    opts.forEach(function (o) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cross-menu-btn";
      btn.textContent = o[1];
      if ((o[0] === "" && !cur) || (o[0] && cur === o[0])) btn.classList.add("is-current");
      btn.addEventListener("click", function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        setCrossLabel(idx, o[0] === "" ? null : o[0]);
        closeCrossMenu();
      });
      list.appendChild(btn);
    });
    menu.appendChild(list);
    document.body.appendChild(menu);
    crossMenuEl = menu;
    menu.addEventListener("pointerdown", function (ev) { ev.stopPropagation(); });
    menu.addEventListener("contextmenu", function (ev) { ev.preventDefault(); });
    var w = menu.offsetWidth, h = menu.offsetHeight;
    var x = Math.max(6, Math.min(window.innerWidth - w - 6, clientX + 6));
    var y = Math.max(6, Math.min(window.innerHeight - h - 6, clientY + 6));
    menu.style.left = x + "px";
    menu.style.top = y + "px";
  }
  document.addEventListener("pointerdown", function (e) {
    if (crossMenuEl && !(e.target && e.target.closest && e.target.closest(".cross-menu"))) closeCrossMenu();
  }, true);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeCrossMenu();
  });

  function renderSortPanel() {
    if (!state.sort) return;
    sortGroupsEl.innerHTML = "";
    state.sort.els = [];

    var roles = state.sort.roles;
    var ts = state.sort.ts;
    var cols = state.cols;

    Sort.GROUPS.forEach(function (group) {
      var indices = [];
      for (var i = 0; i < roles.length; i++) {
        if (roles[i] === group.id) indices.push(i);
      }

      var block = document.createElement("div");
      block.className = "sort-group";

      var head = document.createElement("div");
      head.className = "sort-group-head";
      var name = document.createElement("span");
      name.className = "sort-group-name";
      name.textContent = group.label;
      var countEl = document.createElement("span");
      countEl.className = "sort-count";
      countEl.textContent = String(indices.length);
      head.appendChild(name);
      head.appendChild(countEl);
      block.appendChild(head);

      var tiles = document.createElement("div");
      tiles.className = "sort-tiles";

      if (!indices.length) {
        var empty = document.createElement("span");
        empty.className = "sort-empty";
        empty.textContent = "No tiles";
        tiles.appendChild(empty);
      }

      indices.forEach(function (index) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "sort-tile";
        btn.setAttribute("data-index", String(index));
        btn.setAttribute("aria-label", "Tile " + index + ", " + group.label);
        if (state.sort.selected === index) btn.classList.add("is-selected");

        var c = document.createElement("canvas");
        c.width = ts;
        c.height = ts;
        var ctx = c.getContext("2d");
        ctx.imageSmoothingEnabled = false;
        var sx = (index % cols) * ts;
        var sy = Math.floor(index / cols) * ts;
        ctx.drawImage(state.image, sx, sy, ts, ts, 0, 0, ts, ts);

        var label = document.createElement("span");
        label.className = "sort-tile-label";
        label.textContent = "Tile " + index;

        btn.appendChild(c);
        btn.appendChild(label);
        btn.addEventListener("click", function () { selectSortTile(index); });
        tiles.appendChild(btn);
        state.sort.els[index] = btn;
      });

      block.appendChild(tiles);
      sortGroupsEl.appendChild(block);
    });

    renderMoveBar();
  }

  function selectSortTile(index) {
    if (!state.sort) return;
    state.sort.selected = state.sort.selected === index ? -1 : index;
    state.sort.els.forEach(function (el, i) {
      if (el) el.classList.toggle("is-selected", i === state.sort.selected);
    });
    renderMoveBar();
  }

  function renderMoveBar() {
    moveBar.innerHTML = "";
    if (!state.sort || state.sort.selected < 0) {
      moveBar.hidden = true;
      return;
    }
    var index = state.sort.selected;
    var current = state.sort.roles[index];
    moveBar.hidden = false;

    var label = document.createElement("span");
    label.className = "move-label";
    label.textContent = "Move Tile " + index + " to:";
    moveBar.appendChild(label);

    Sort.GROUPS.forEach(function (group) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "btn-move";
      b.textContent = group.label;
      b.setAttribute("data-group", group.id);
      if (group.id === current) {
        b.disabled = true;
        b.classList.add("is-current");
      }
      b.addEventListener("click", function () { moveSelectedTile(group.id); });
      moveBar.appendChild(b);
    });

    var cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "btn-move btn-cancel";
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", function () { selectSortTile(index); });
    moveBar.appendChild(cancel);
  }

  function moveSelectedTile(groupId) {
    if (!state.sort || state.sort.selected < 0) return;
    var index = state.sort.selected;
    state.sort.roles[index] = groupId;
    var saved = saveSort();
    setMessage(sortNote, "Tile " + index + " is now " + groupLabel(groupId) + "." + (saved ? " Saved." : " This browser did not let PixelSmith save it."), saved ? "ok" : "error");
    renderSortPanel();
    renderMaps();
  }

  /* ---------- Map controls ---------- */

  var seedInput = document.getElementById("seed");
  var widthInput = document.getElementById("map-w");
  var heightInput = document.getElementById("map-h");
  var runsSelect = document.getElementById("runs");
  var groundSelect = document.getElementById("map-ground");
  var pathSelect = document.getElementById("map-path");
  var rerollBtn = document.getElementById("reroll");
  var mapSection = document.getElementById("map-section");
  var runsGrid = document.getElementById("runs-grid");
  var mapMessage = document.getElementById("map-message");
  var mapNote = document.getElementById("map-note");
  var editNote = document.getElementById("edit-note");
  var brushSizeSelect = document.getElementById("brush-size");
  var toolButtons = document.querySelectorAll(".brush-tools .tool-btn[data-tool]");
  var mapToolButtons = document.querySelectorAll("[data-maptool]");
  var boxNote = document.getElementById("box-note");
  var boxRotateCwBtn = document.getElementById("box-rotate-cw");
  var boxRotateCcwBtn = document.getElementById("box-rotate-ccw");
  var boxFlipHBtn = document.getElementById("box-flip-h");
  var boxFlipVBtn = document.getElementById("box-flip-v");
  var MAX_UNDO = 50;

  function setBrushTool(name) {
    state.brush.tool = name;
    toolButtons.forEach(function (b) {
      var on = b.getAttribute("data-tool") === name;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  toolButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      setBrushTool(btn.getAttribute("data-tool"));
      setMapTool("brush");
      var def = activeLayerDef();
      if (state.brush.tool === "tile" && !paintTileIsValid()) {
        setLayerNote("No paint tile chosen. Press Pick tile in Tile picker, or use Paint with this tile in the Tile picker menu.", "error");
      } else if ((state.brush.tool === "dirt" || state.brush.tool === "grass") && def && !isGroundLayer(def)) {
        setLayerNote("Dirt and Grass change the Ground layer. Pick Ground to use them, or use Tile or Eraser on " + def.name + ".", "error");
      }
    });
  });
  mapToolButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      setMapTool(btn.getAttribute("data-maptool"));
    });
  });
  brushSizeSelect.addEventListener("change", function () {
    var n = parseInt(brushSizeSelect.value, 10);
    state.brush.size = n === 2 || n === 4 ? n : 1;
  });

  function setMapTool(name) {
    state.mapTool = name === "box" ? "box" : "brush";
    mapToolButtons.forEach(function (b) {
      var on = b.getAttribute("data-maptool") === state.mapTool;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    state.runs.forEach(function (run) {
      if (run.canvas) run.canvas.classList.toggle("is-box-tool", state.mapTool === "box");
    });
  }

  function randomSeed() {
    var s;
    do {
      s = String(Math.floor(100000 + Math.random() * 900000));
    } while (s === seedInput.value);
    return s;
  }

  function showMapSection() {
    if (!seedInput.value) seedInput.value = randomSeed();
    mapSection.hidden = false;
    renderMaps();
  }

  function readWidth(input) {
    var v = parseInt(input.value, 10);
    if (!isFinite(v) || v < MapGen.MIN_SIDE || v > MapGen.MAX_SIDE) return null;
    return v;
  }

  seedInput.addEventListener("input", renderMaps);
  runsSelect.addEventListener("change", function () {
    state.runs = [];
    state.runCount = 0;
    runsGrid.innerHTML = "";
    renderMaps();
  });
  // The two ground pickers: if they match, swap the other one.
  groundSelect.addEventListener("change", function () {
    if (groundSelect.value === pathSelect.value) {
      pathSelect.value = groundSelect.value === "grass" ? "dirt" : "grass";
    }
    renderMaps();
  });
  pathSelect.addEventListener("change", function () {
    if (groundSelect.value === pathSelect.value) {
      groundSelect.value = pathSelect.value === "grass" ? "dirt" : "grass";
    }
    renderMaps();
  });

  [widthInput, heightInput].forEach(function (input) {
    input.addEventListener("input", function () {
      var ok = readWidth(input) !== null;
      input.classList.toggle("is-invalid", !ok);
      if (ok) renderMaps();
    });
    input.addEventListener("change", function () {
      var v = parseInt(input.value, 10);
      if (!isFinite(v)) v = input === widthInput ? 40 : 30;
      v = Math.max(MapGen.MIN_SIDE, Math.min(MapGen.MAX_SIDE, v));
      input.value = String(v);
      input.classList.remove("is-invalid");
      renderMaps();
    });
  });

  rerollBtn.addEventListener("click", function () {
    seedInput.value = randomSeed();
    renderMaps();
  });

  /* ---------- Photo to map controls ---------- */

  var photoBtn = document.getElementById("photo-toggle");
  var photoPanel = document.getElementById("photo-panel");
  var photoDrop = document.getElementById("photo-drop");
  var photoInput = document.getElementById("photo-input");
  var photoPreview = document.getElementById("photo-preview");
  var photoSide = document.getElementById("photo-side");
  var photoMeta = document.getElementById("photo-meta");
  var photoWInput = document.getElementById("photo-w");
  var photoLayersSelect = document.getElementById("photo-layers");
  var photoBlendSelect = document.getElementById("photo-blend");
  var photoCleanSelect = document.getElementById("photo-cleanup");
  var photoJitterInput = document.getElementById("photo-jitter");
  var photoMessage = document.getElementById("photo-message");
  var photoHint = document.getElementById("photo-size-hint");
  var photoDropTitle = document.getElementById("photo-drop-title");
  var photoDropSub = document.getElementById("photo-drop-sub");
  var photoClear = document.getElementById("photo-clear");

  function photoMinSide() {
    return PhotoMap && PhotoMap.MIN_SIDE ? PhotoMap.MIN_SIDE : 8;
  }

  function photoMaxSide() {
    return PhotoMap && PhotoMap.MAX_SIDE ? PhotoMap.MAX_SIDE : 200;
  }

  function defaultPhotoWidth() {
    return 50;
  }

  function clampPhotoWidth(v) {
    v = Math.round(Number(v));
    if (!isFinite(v)) return defaultPhotoWidth();
    return Math.max(photoMinSide(), Math.min(photoMaxSide(), v));
  }

  function readPhotoWidth() {
    var v = parseInt(photoWInput.value, 10);
    if (!isFinite(v) || v < photoMinSide() || v > photoMaxSide()) return null;
    return v;
  }

  /* Drop box text: the picked photo file name and pixel size, or the drop prompt. */
  function updatePhotoDrop() {
    if (!photoDropTitle) return;
    if (state.photo) {
      photoDropTitle.textContent = state.photo.name;
      if (photoDropSub) photoDropSub.textContent = state.photo.width + " x " + state.photo.height + " px. Click to choose another.";
      if (photoClear) photoClear.hidden = false;
      photoDrop.setAttribute("aria-label", "Loaded photo " + state.photo.name + ", " + state.photo.width + " by " + state.photo.height + " px. Drop another photo or click to choose a file.");
    } else {
      photoDropTitle.textContent = "Drop a photo here";
      if (photoDropSub) photoDropSub.textContent = "or click to choose a file";
      if (photoClear) photoClear.hidden = true;
      photoDrop.setAttribute("aria-label", "Drop a photo or click to choose a file");
    }
  }

  /* Clear the photo and go back to the seed maps. */
  function clearPhoto() {
    if (!state.photo) return;
    state.photo = null;
    state.photoActive = false;
    if (photoSide) photoSide.hidden = true;
    photoWInput.classList.remove("is-invalid");
    widthInput.disabled = false;
    heightInput.disabled = false;
    updatePhotoDrop();
    updatePhotoHint();
    setMessage(photoMessage, "Photo cleared. Seed maps are back.", "ok");
    setMessage(mapMessage, "");
    renderMaps();
  }

  function photoIsActive() {
    return !!(state.photo && state.photoActive && !photoPanel.hidden && PhotoMap);
  }

  function updatePhotoHint() {
    if (!state.photo) {
      photoHint.textContent = "-";
      return;
    }
    var cw = readPhotoWidth();
    if (cw === null) {
      photoHint.textContent = "-";
      return;
    }
    var size = PhotoMap.cellGrid(state.photo.width, state.photo.height, state.tileSize, cw);
    photoHint.textContent = size.cols + " x " + size.rows + " tiles";
  }

  function drawPhotoPreview() {
    var p = state.photo;
    if (!p || !photoPreview) return;
    var maxW = 150, maxH = 150;
    var scale = Math.min(maxW / p.width, maxH / p.height, 1);
    var cw = Math.max(1, Math.round(p.width * scale));
    var ch = Math.max(1, Math.round(p.height * scale));
    photoPreview.width = cw;
    photoPreview.height = ch;
    photoMeta.textContent = p.width + " x " + p.height + " px";
    try {
      var ctx = photoPreview.getContext("2d");
      ctx.imageSmoothingEnabled = scale < 1;
      ctx.clearRect(0, 0, cw, ch);
      ctx.drawImage(p.img, 0, 0, cw, ch);
    } catch (err) { /* preview only */ }
  }

  function loadPhotoFile(file) {
    if (!file || !file.type || file.type.indexOf("image/") !== 0) {
      setMessage(photoMessage, "That file is not an image. Drop a photo or a picture file.", "error");
      return;
    }
    if (!state.image || !state.sort || !state.tileSize) {
      setMessage(photoMessage, "Load a tileset first, then drop a photo.", "error");
      return;
    }
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      if (!img.naturalWidth || !img.naturalHeight) {
        setMessage(photoMessage, "Could not read the photo size.", "error");
        return;
      }
      if (img.naturalWidth > 4096 || img.naturalHeight > 4096) {
        setMessage(photoMessage, "This photo is too big. Use a photo no bigger than 4096 x 4096 pixels.", "error");
        return;
      }
      var imageData;
      try {
        imageData = readPixels(img);
      } catch (err) {
        setMessage(photoMessage, "Could not read the photo pixels. The browser blocked it.", "error");
        return;
      }
      state.photo = {
        img: img,
        data: imageData,
        width: img.naturalWidth,
        height: img.naturalHeight,
        name: file.name || "photo",
        hash: hashPixels(imageData.data)
      };
      state.photoActive = true;
      photoPanel.hidden = false;
      photoBtn.classList.add("is-active");
      photoBtn.setAttribute("aria-expanded", "true");
      photoSide.hidden = false;
      widthInput.disabled = true;
      heightInput.disabled = true;
      if (readPhotoWidth() === null) {
        photoWInput.value = String(clampPhotoWidth(parseInt(photoWInput.value, 10)));
      }
      photoWInput.classList.remove("is-invalid");
      updatePhotoDrop();
      drawPhotoPreview();
      updatePhotoHint();
      setMessage(photoMessage, "Photo loaded: " + state.photo.name + " (" + state.photo.width + " x " + state.photo.height + " px), scaled to " + photoWInput.value + " cells wide. Map: " + photoHint.textContent + ".", "ok");
      setMessage(mapMessage, "");
      renderMaps();
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      setMessage(photoMessage, "Could not open that photo.", "error");
    };
    img.src = url;
  }

  photoBtn.addEventListener("click", function () {
    var opening = photoPanel.hidden;
    var wasActive = state.photoActive;
    photoPanel.hidden = !opening;
    photoBtn.classList.toggle("is-active", opening);
    photoBtn.setAttribute("aria-expanded", opening ? "true" : "false");
    if (opening) {
      state.photoActive = !!state.photo;
      photoSide.hidden = !state.photo;
      widthInput.disabled = state.photoActive;
      heightInput.disabled = state.photoActive;
      if (state.photo) updatePhotoHint();
      if (state.photoActive) renderMaps();
    } else {
      state.photoActive = false;
      photoSide.hidden = true;
      widthInput.disabled = false;
      heightInput.disabled = false;
      if (wasActive) renderMaps();
    }
  });

  photoDrop.addEventListener("click", function (e) {
    if (photoClear && (e.target === photoClear || photoClear.contains(e.target))) return;
    photoInput.click();
  });
  photoDrop.addEventListener("keydown", function (e) {
    if (photoClear && (e.target === photoClear || photoClear.contains(e.target))) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      photoInput.click();
    }
  });
  if (photoClear) {
    photoClear.addEventListener("click", function (e) {
      e.stopPropagation();
      clearPhoto();
    });
  }
  photoInput.addEventListener("change", function () {
    if (photoInput.files && photoInput.files[0]) loadPhotoFile(photoInput.files[0]);
    photoInput.value = "";
  });
  ["dragenter", "dragover"].forEach(function (type) {
    photoDrop.addEventListener(type, function (e) {
      e.preventDefault();
      photoDrop.classList.add("is-drag");
    });
  });
  ["dragleave", "dragend"].forEach(function (type) {
    photoDrop.addEventListener(type, function () {
      photoDrop.classList.remove("is-drag");
    });
  });
  photoDrop.addEventListener("drop", function (e) {
    e.preventDefault();
    e.stopPropagation();
    photoDrop.classList.remove("is-drag");
    var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) loadPhotoFile(file);
  });

  photoWInput.addEventListener("input", function () {
    var ok = readPhotoWidth() !== null;
    photoWInput.classList.toggle("is-invalid", !ok);
    if (ok) {
      updatePhotoHint();
      if (photoMessage.classList.contains("is-error")) setMessage(photoMessage, "");
      if (photoIsActive()) renderMaps();
    } else {
      setMessage(photoMessage, "Cells wide must be a whole number from " + photoMinSide() + " to " + photoMaxSide() + ".", "error");
    }
  });
  photoWInput.addEventListener("change", function () {
    var v = readPhotoWidth();
    if (v === null) v = clampPhotoWidth(parseInt(photoWInput.value, 10));
    photoWInput.value = String(v);
    photoWInput.classList.remove("is-invalid");
    updatePhotoHint();
    if (photoIsActive()) renderMaps();
  });
  photoLayersSelect.addEventListener("change", function () {
    if (photoIsActive()) renderMaps();
  });
  photoBlendSelect.addEventListener("change", function () {
    if (photoIsActive()) renderMaps();
  });
  if (photoCleanSelect) {
    photoCleanSelect.addEventListener("change", function () {
      if (photoIsActive()) renderMaps();
    });
  }
  photoJitterInput.addEventListener("input", function () {
    var v = parseFloat(photoJitterInput.value);
    var ok = isFinite(v) && v >= 0 && v <= 100;
    photoJitterInput.classList.toggle("is-invalid", !ok);
    if (ok && photoIsActive()) renderMaps();
  });
  photoJitterInput.addEventListener("change", function () {
    var v = parseFloat(photoJitterInput.value);
    if (!isFinite(v)) v = 0;
    v = Math.max(0, Math.min(100, v));
    photoJitterInput.value = String(v);
    photoJitterInput.classList.remove("is-invalid");
    if (photoIsActive()) renderMaps();
  });

  /* ---------- Map layers (build 47) ---------- */

  var layersListEl = document.getElementById("layers-list");
  var layerAddBtn = document.getElementById("layer-add");
  var layerPickTileBtn = document.getElementById("layer-pick-tile");
  var paintTileSwatch = document.getElementById("paint-tile-swatch");
  var paintTileLabelEl = document.getElementById("paint-tile-label");
  var layerNoteEl = document.getElementById("layer-note");
  var layersHelpEl = document.getElementById("layers-help");
  var layerFocusInput = document.getElementById("layer-focus");
  var LAYERS_HELP_SEED = "Ground is the base. Edges hold walls, cliff tops and cliff faces. Props and Upper can draw over Ground, but not over an Edges tile. Edges cannot sit under a Props or Upper tile. Eraser clears only the chosen layer (on Ground it resets the cell to grass).";
  var LAYERS_HELP_TMX = "These are the tile layers of your Tiled map, top layer first. Pick a layer and paint or erase cells on it. Untouched layers export back exactly as they were. The Props object layer is kept as it is. Notes live on their own layer above the map.";
  if (layerFocusInput) {
    layerFocusInput.checked = !!state.focusLayer;
    layerFocusInput.addEventListener("change", function () {
      state.focusLayer = !!layerFocusInput.checked;
      if (state.tmx) { if (state.runs[0]) drawTmxRun(state.runs[0]); }
      else redrawAllRuns();
      setLayerNote(state.focusLayer
        ? "Focus layer on. Other visible layers are greyed on screen only. Exports keep full colour."
        : "Focus layer off. All visible layers show in normal colour.", "ok");
    });
  }

  function setLayerNote(text, kind) {
    if (layerNoteEl) setMessage(layerNoteEl, text, kind);
  }

  function resetLayerDefs() {
    state.layerDefs = MapLayers ? MapLayers.createDefaultDefs() : [];
    state.activeLayerId = state.layerDefs.length ? state.layerDefs[0].id : "";
    state.layerSeq = 5;
    state.paintTile = -1;
    state.paintPick = false;
  }

  function getLayerDef(id) {
    if (!state.layerDefs) return null;
    for (var i = 0; i < state.layerDefs.length; i++) {
      if (state.layerDefs[i].id === id) return state.layerDefs[i];
    }
    return null;
  }

  function ensureLayerDefs() {
    if (!state.layerDefs || !state.layerDefs.length) resetLayerDefs();
    if (state.layerDefs.length && !getLayerDef(state.activeLayerId)) state.activeLayerId = state.layerDefs[0].id;
  }

  function layerIndex(id) {
    if (!state.layerDefs) return -1;
    for (var i = 0; i < state.layerDefs.length; i++) {
      if (state.layerDefs[i].id === id) return i;
    }
    return -1;
  }

  function activeLayerDef() {
    ensureLayerDefs();
    return getLayerDef(state.activeLayerId) || (state.layerDefs.length ? state.layerDefs[0] : null);
  }

  function groundLayerDef() {
    ensureLayerDefs();
    if (!state.layerDefs.length) return null;
    return MapLayers ? MapLayers.groundDef(state.layerDefs) : state.layerDefs[0];
  }

  function isGroundLayer(def) {
    var g = groundLayerDef();
    return !!(def && g && def.id === g.id);
  }

  function paintTileIsValid() {
    if (!state.sort || !state.sort.cols || !state.sort.rows) return false;
    var idx = state.paintTile;
    return typeof idx === "number" && isFinite(idx) && idx >= 0 && idx < state.sort.cols * state.sort.rows;
  }

  function renderPaintTileUI() {
    if (!paintTileSwatch) return;
    var ts = state.tileSize || (state.sort && state.sort.ts) || 32;
    paintTileSwatch.width = ts;
    paintTileSwatch.height = ts;
    var ctx = paintTileSwatch.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, ts, ts);
    var ok = false;
    if (state.image && state.sort && paintTileIsValid()) {
      var idx = state.paintTile;
      var sx = (idx % state.sort.cols) * ts;
      var sy = Math.floor(idx / state.sort.cols) * ts;
      try { ctx.drawImage(state.image, sx, sy, ts, ts, 0, 0, ts, ts); ok = true; } catch (err) { /* preview only */ }
    }
    if (state.tmx && state.tmxPaint) {
      var tp = state.tmxPaint;
      var rts = state.tmxRuntime && state.tmxRuntime.tilesets ? state.tmxRuntime.tilesets[tp.ti] : null;
      ok = false;
      if (rts && rts.image && rts.columns && rts.tilewidth) {
        var tcols = Math.floor(rts.image.naturalWidth / rts.tilewidth) || rts.columns;
        var tsx0 = (tp.local % tcols) * rts.tilewidth;
        var tsy0 = Math.floor(tp.local / tcols) * rts.tileheight;
        try { ctx.drawImage(rts.image, tsx0, tsy0, rts.tilewidth, rts.tileheight, 0, 0, ts, ts); ok = true; } catch (err) { /* preview only */ }
      }
      if (paintTileLabelEl) {
        paintTileLabelEl.textContent = "Tileset " + (rts ? rts.name : "?") + ", tile " + tp.local + " (gid " + tp.gid + ")";
      }
      if (layerPickTileBtn) layerPickTileBtn.hidden = true;
      return;
    }
    if (layerPickTileBtn) layerPickTileBtn.hidden = false;
    if (paintTileLabelEl) {
      if (ok && state.sort) {
        paintTileLabelEl.textContent = "Tile " + state.paintTile + " (col " + (state.paintTile % state.sort.cols) + ", row " + Math.floor(state.paintTile / state.sort.cols) + ")";
      } else {
        paintTileLabelEl.textContent = "No tile chosen.";
      }
    }
    if (layerPickTileBtn) {
      layerPickTileBtn.textContent = state.paintPick ? "Cancel tile pick" : "Pick tile in Tile picker";
      layerPickTileBtn.classList.toggle("is-active", !!state.paintPick);
      layerPickTileBtn.setAttribute("aria-pressed", state.paintPick ? "true" : "false");
    }
  }

  function defaultPickerStatus() {
    if (state.paintPick) {
      var d = activeLayerDef();
      return "Click a tile to choose the paint tile for layer " + (d ? d.name : "") + ". Right-click still sets its label.";
    }
    return "Point at a tile to see its column, row, and label.";
  }

  function choosePaintTile(idx) {
    if (!state.sort || !state.sheet) return;
    var cols = state.sort.cols, rows = state.sort.rows;
    if (!isFinite(idx) || idx < 0 || idx >= cols * rows) return;
    state.paintTile = idx;
    state.paintPick = false;
    setBrushTool("tile");
    setMapTool("brush");
    renderPaintTileUI();
    closeCrossMenu();
    var def = activeLayerDef();
    var msg = "Paint tile: tile " + idx + " (col " + (idx % cols) + ", row " + Math.floor(idx / cols) + "). Drag on the map to draw it on layer " + (def ? def.name : "?") + ".";
    if (def && !def.visible) setLayerNote(msg + " Layer " + def.name + " is hidden. Show it first.", "error");
    else setLayerNote(msg, "ok");
    if (pickerStatusEl) pickerStatusEl.textContent = defaultPickerStatus();
  }

  function resetRunLayers(run, w, h, baseTiles, baseFlips) {
    ensureLayerDefs();
    run.layers = MapLayers ? MapLayers.makeRunLayers(state.layerDefs, w, h, baseTiles, baseFlips) : {};
    var gd = run.layers && run.layers[groundLayerDef().id];
    run.tiles = gd ? gd.tiles : new Int32Array(w * h).fill(-1);
    run.flips = gd ? gd.flips : new Uint8Array(w * h);
  }

  function redrawAllRuns() {
    if (!state.image || !state.sheet || !state.tileSize) return;
    state.runs.forEach(function (run) {
      if (!run.map || !run.layers) return;
      drawMapCanvas(run, state.tileSize, state.cols, state.sheet, state.sheetW);
    });
  }

  function setActiveLayer(id) {
    var def = getLayerDef(id);
    if (!def) return;
    state.activeLayerId = id;
    if (layersListEl) {
      var rows = layersListEl.querySelectorAll(".layer-row");
      for (var i = 0; i < rows.length; i++) {
        var on = rows[i].getAttribute("data-layer-id") === id;
        rows[i].classList.toggle("is-active", on);
        var tag = rows[i].querySelector(".layer-active-tag");
        if (tag) tag.hidden = !on;
      }
    }
    renderPaintTileUI();
    if (state.paintPick && pickerStatusEl) pickerStatusEl.textContent = defaultPickerStatus();
    setLayerNote("Drawing on layer " + def.name + (def.visible ? "." : " (hidden). Show it to draw on it."), def.visible ? "" : "error");
    /* Build 48: focus layer greys the other layers on screen, so redraw. */
    if (state.tmx) { if (state.runs[0]) drawTmxRun(state.runs[0]); }
    else redrawAllRuns();
  }

  function renderLayersPanel() {
    if (state.tmx) { renderTmxLayersPanel(); return; }
    ensureLayerDefs();
    if (!layersListEl) return;
    if (layersHelpEl) layersHelpEl.textContent = LAYERS_HELP_SEED;
    layersListEl.innerHTML = "";
    var defs = state.layerDefs;
    for (var i = defs.length - 1; i >= 0; i--) {
      (function (def, index) {
        var row = document.createElement("div");
        row.className = "layer-row" + (def.id === state.activeLayerId ? " is-active" : "") + (!def.visible ? " is-hidden" : "");
        row.setAttribute("data-layer-id", def.id);
        row.setAttribute("role", "listitem");

        var eye = document.createElement("button");
        eye.type = "button";
        eye.className = "layer-eye";
        eye.textContent = def.visible ? "On" : "Off";
        eye.setAttribute("aria-pressed", def.visible ? "true" : "false");
        eye.setAttribute("aria-label", (def.visible ? "Hide" : "Show") + " layer " + def.name);
        eye.title = def.visible ? "Layer is shown. Click to hide." : "Layer is hidden. Click to show.";
        eye.addEventListener("click", function (e) { e.stopPropagation(); toggleLayerVisible(def.id); });
        row.appendChild(eye);

        var name = document.createElement("input");
        name.type = "text";
        name.className = "layer-name";
        name.value = def.name;
        name.maxLength = 24;
        name.setAttribute("aria-label", "Layer name: " + def.name);
        name.addEventListener("click", function (e) { e.stopPropagation(); setActiveLayer(def.id); });
        name.addEventListener("focus", function () { setActiveLayer(def.id); });
        name.addEventListener("keydown", function (e) {
          if (e.key === "Enter") { e.preventDefault(); name.blur(); }
          else if (e.key === "Escape") { name.value = def.name; name.blur(); }
        });
        name.addEventListener("change", function () { commitLayerName(def.id, name.value); });
        row.appendChild(name);

        var tag = document.createElement("span");
        tag.className = "layer-active-tag";
        tag.textContent = "Drawing";
        if (def.id !== state.activeLayerId) tag.hidden = true;
        row.appendChild(tag);

        var up = document.createElement("button");
        up.type = "button";
        up.className = "layer-btn layer-up";
        up.textContent = "Up";
        up.disabled = index === defs.length - 1;
        up.title = "Move layer up (draw later)";
        up.setAttribute("aria-label", "Move layer " + def.name + " up");
        up.addEventListener("click", function (e) { e.stopPropagation(); moveLayer(def.id, 1); });
        row.appendChild(up);

        var down = document.createElement("button");
        down.type = "button";
        down.className = "layer-btn layer-down";
        down.textContent = "Down";
        down.disabled = index === 0;
        down.title = "Move layer down (draw earlier)";
        down.setAttribute("aria-label", "Move layer " + def.name + " down");
        down.addEventListener("click", function (e) { e.stopPropagation(); moveLayer(def.id, -1); });
        row.appendChild(down);

        var del = document.createElement("button");
        del.type = "button";
        del.className = "layer-btn layer-del";
        del.textContent = "Delete";
        del.disabled = defs.length <= 1;
        del.title = "Delete this layer and its tiles";
        del.setAttribute("aria-label", "Delete layer " + def.name);
        del.addEventListener("click", function (e) { e.stopPropagation(); deleteLayer(def.id); });
        row.appendChild(del);

        row.addEventListener("click", function () { setActiveLayer(def.id); });
        layersListEl.appendChild(row);
      })(defs[i], i);
    }
    layersListEl.insertBefore(makeNotesRow(), layersListEl.firstChild);
    renderPaintTileUI();
  }

  function commitLayerName(id, raw) {
    var def = getLayerDef(id);
    if (!def) return;
    var txt = MapLayers ? MapLayers.normalizeName(raw, "") : String(raw || "").trim().slice(0, 24);
    if (!txt) {
      renderLayersPanel();
      setLayerNote("Layer name cannot be empty.", "error");
      return;
    }
    if (txt === def.name) { renderLayersPanel(); return; }
    def.name = txt;
    renderLayersPanel();
    if (state.paintPick && pickerStatusEl) pickerStatusEl.textContent = defaultPickerStatus();
    setLayerNote("Layer renamed to " + txt + ".", "ok");
  }

  function toggleLayerVisible(id) {
    var def = getLayerDef(id);
    if (!def) return;
    def.visible = !def.visible;
    renderLayersPanel();
    if (state.tmx) { if (state.runs[0]) drawTmxRun(state.runs[0]); }
    else redrawAllRuns();
    if (def.id === state.activeLayerId) {
      setLayerNote(def.visible ? "Layer " + def.name + " is shown. Drawing on " + def.name + "." : "Layer " + def.name + " is hidden. Show it to draw on it.", def.visible ? "ok" : "error");
    } else {
      setLayerNote("Layer " + def.name + " is " + (def.visible ? "shown" : "hidden") + ".", "ok");
    }
  }

  function moveLayer(id, delta) {
    if (state.tmx) { setLayerNote("A Tiled map keeps its own layer order.", "error"); return; }
    var def = getLayerDef(id);
    if (!def || !MapLayers) return;
    if (!MapLayers.moveLayer(state.layerDefs, id, delta)) return;
    renderLayersPanel();
    redrawAllRuns();
    setLayerNote("Moved layer " + def.name + (delta > 0 ? " up." : " down."), "ok");
  }

  function addLayer() {
    if (state.tmx) { setLayerNote("A Tiled map keeps its own layers. Add layers in Tiled.", "error"); return; }
    ensureLayerDefs();
    var seq = state.layerSeq || 5;
    var name = "Layer " + seq;
    while (state.layerDefs.some(function (d) { return d.name === name; })) { seq++; name = "Layer " + seq; }
    var idNum = seq;
    var id = "layer-" + idNum;
    while (getLayerDef(id)) { idNum++; id = "layer-" + idNum; }
    state.layerSeq = Math.max(seq, state.layerSeq || 5) + 1;
    var def = { id: id, name: name, role: "", visible: true };
    state.layerDefs.push(def);
    state.runs.forEach(function (run) {
      if (!run.map || !run.layers || !MapLayers) return;
      MapLayers.addLayerData(run.layers, id, run.map.width, run.map.height);
    });
    state.activeLayerId = id;
    renderLayersPanel();
    setLayerNote("Added layer " + name + " on top. Drawing on " + name + ".", "ok");
  }

  function deleteLayer(id) {
    if (state.tmx) { setLayerNote("A Tiled map keeps its own layers. Delete layers in Tiled.", "error"); return; }
    var def = getLayerDef(id);
    if (!def) return;
    if (state.layerDefs.length <= 1) {
      setLayerNote("Keep at least one layer.", "error");
      return;
    }
    var idx = layerIndex(id);
    var wasActive = state.activeLayerId === id;
    var removed = MapLayers ? MapLayers.removeLayer(state.layerDefs, id) : state.layerDefs.splice(idx, 1)[0];
    if (!removed) return;
    state.runs.forEach(function (run) {
      if (run.layers) delete run.layers[id];
      run.stroke = null;
      run.drag = null;
      var keep = function (entry) { return !(entry && entry.layerId === id); };
      if (run.undoStack) run.undoStack = run.undoStack.filter(keep);
      if (run.redoStack) run.redoStack = run.redoStack.filter(keep);
      var gd = run.layers && groundLayerDef() ? run.layers[groundLayerDef().id] : null;
      if (gd) { run.tiles = gd.tiles; run.flips = gd.flips; }
      updateRunHead(run);
    });
    if (wasActive || !getLayerDef(state.activeLayerId)) {
      var next = state.layerDefs[Math.min(idx, state.layerDefs.length - 1)];
      state.activeLayerId = next.id;
    }
    renderLayersPanel();
    redrawAllRuns();
    updateEditNote();
    setLayerNote("Deleted layer " + def.name + ". Drawing on " + activeLayerDef().name + ".", "ok");
  }

  if (layerAddBtn) layerAddBtn.addEventListener("click", addLayer);
  if (layerPickTileBtn) {
    layerPickTileBtn.addEventListener("click", function () {
      if (!state.sort || !state.sheet) {
        setLayerNote("Load a tileset first, then pick a tile.", "error");
        return;
      }
      state.paintPick = !state.paintPick;
      renderPaintTileUI();
      if (pickerStatusEl) pickerStatusEl.textContent = defaultPickerStatus();
      if (state.paintPick) {
        var def = activeLayerDef();
        setMessage(sortNote, "Click a tile in the Tile picker to choose the paint tile for layer " + (def ? def.name : "") + ". Right-click still opens the label menu.", "ok");
        if (labelSection && labelSection.scrollIntoView) {
          try { labelSection.scrollIntoView({ block: "start" }); } catch (err) { labelSection.scrollIntoView(); }
        }
      } else {
        setMessage(sortNote, "Tile pick cancelled.", "");
      }
    });
  }

  /* ---------- Map render ---------- */

  var pendingFrame = 0;

  function renderMaps() {
    if ((!state.image && !state.tmx) || mapSection.hidden) return;
    if (pendingFrame) return;
    pendingFrame = requestAnimationFrame(function () {
      pendingFrame = 0;
      drawMaps();
    });
  }

  function drawMaps() {
    if (state.tmx) { drawTmxMaps(); return; }
    if (!state.image || !state.sort) return;
    if (!state.sheet || !state.sheet.data) {
      setMessage(mapMessage, "No tileset sheet is loaded, so the map cannot draw tile pictures. Drop a tileset image first.", "error");
      return;
    }

    var ts = state.tileSize;
    var cols = state.cols;
    if (!ts || !cols || !state.rows) return;

    var seed = seedInput.value.trim();
    if (!seed) seed = "1";

    var photoMode = photoIsActive();
    var w, h;
    if (photoMode) {
      var cellsW = readPhotoWidth();
      if (cellsW === null) {
        setMessage(mapMessage, "Cells wide must be a whole number from " + photoMinSide() + " to " + photoMaxSide() + ".", "error");
        return;
      }
      var photoSize = PhotoMap.cellGrid(state.photo.width, state.photo.height, ts, cellsW);
      w = photoSize.cols;
      h = photoSize.rows;
      updatePhotoHint();
    } else {
      w = readWidth(widthInput);
      h = readWidth(heightInput);
      if (w === null || h === null) {
        setMessage(mapMessage, "Width and height must be whole numbers from " + MapGen.MIN_SIDE + " to " + MapGen.MAX_SIDE + ".", "error");
        return;
      }
    }

    ensureLayerDefs();
    var runCount = parseInt(runsSelect.value, 10) || 1;
    var roleIndex = MapTiles.buildRoleIndex(state.sort.roles, state.sort.autoDetails);
    var ground = groundSelect.value === "dirt" ? "dirt" : "grass";
    var pathGround = pathSelect.value === "grass" ? "grass" : "dirt";
    /* Step 45: with no box, hand-set labels alone can build the map. */
    var crossRes = state.sort.cross ? currentCross() : manualLabelsCross();
    showCrossTable(crossRes);
    var photoProfiles = null;
    if (photoMode) {
      var pkey = state.sheet.width + "x" + state.sheet.height + ":" + ts + ":" + state.sheetHash;
      if (!state.tileProfiles || state.tileProfilesKey !== pkey) {
        state.tileProfiles = PhotoMap.buildTileProfiles(state.sheet.data, state.sheet.width, state.sheet.height, ts);
        state.tileProfilesKey = pkey;
      }
      photoProfiles = state.tileProfiles;
    }
    var noteSeen = {};
    var noteList = [];
    setMessage(mapMessage, "");

    // Identify this map (controls and sheet data). Marks belong to one map only.
    var sigPhoto = "";
    if (photoMode) {
      var sigJit = parseFloat(photoJitterInput.value);
      if (!isFinite(sigJit)) sigJit = 0;
      sigJit = Math.max(0, Math.min(100, sigJit));
      sigPhoto = [state.photo.name, state.photo.width, state.photo.height, state.photo.hash || 0, photoWInput.value,
        photoLayersSelect.value, photoBlendSelect.value, photoCleanSelect ? photoCleanSelect.value : "", sigJit].join(",");
    }
    var mapSig = [photoMode ? "photo" : "seed", seed, w, h, runCount, ground, pathGround, sigPhoto].join("|");

    // Rebuild the run panels only when the count changes.
    // Build 48: notes stay on their run across a run count change.
    var carriedMarks = state.runs.map(function (r) { return r.marks || []; });
    if (state.runCount !== runCount || state.runs.length !== runCount) {
      runsGrid.innerHTML = "";
      state.runs = [];
      for (var i = 0; i < runCount; i++) {
        var panel = document.createElement("div");
        panel.className = "run";

        var head = document.createElement("div");
        head.className = "run-head";
        var title = document.createElement("span");
        title.className = "run-title";
        title.textContent = "Run " + (i + 1);
        head.appendChild(title);

        var editedTag = document.createElement("span");
        editedTag.className = "run-edited";
        editedTag.textContent = "edited";
        editedTag.hidden = true;
        head.appendChild(editedTag);

        var spacer = document.createElement("span");
        spacer.className = "run-spacer";
        head.appendChild(spacer);

        var undoBtn = document.createElement("button");
        undoBtn.type = "button";
        undoBtn.className = "run-btn";
        undoBtn.setAttribute("data-act", "undo");
        undoBtn.textContent = "Undo";
        undoBtn.disabled = true;
        head.appendChild(undoBtn);

        var redoBtn = document.createElement("button");
        redoBtn.type = "button";
        redoBtn.className = "run-btn";
        redoBtn.setAttribute("data-act", "redo");
        redoBtn.textContent = "Redo";
        redoBtn.disabled = true;
        head.appendChild(redoBtn);

        var exportBtn = document.createElement("button");
        exportBtn.type = "button";
        exportBtn.className = "run-btn";
        exportBtn.setAttribute("data-act", "export");
        exportBtn.textContent = "Export";
        exportBtn.title = "Export this run as a Tiled map (.zip)";
        head.appendChild(exportBtn);

        var seedLabel = document.createElement("span");
        seedLabel.className = "run-seed";
        head.appendChild(seedLabel);

        var wrap = document.createElement("div");
        wrap.className = "run-canvas-wrap";
        var canvasBox = document.createElement("div");
        canvasBox.className = "run-canvas-box";
        var canvas = document.createElement("canvas");
        canvas.setAttribute("aria-label", "Map for run " + (i + 1) + ". Drag to paint with the brush, or drag a box with Box select.");
        canvasBox.appendChild(canvas);
        var selBox = document.createElement("div");
        selBox.className = "map-selection";
        selBox.hidden = true;
        canvasBox.appendChild(selBox);
        var overlay = document.createElement("canvas");
        overlay.className = "markup-canvas";
        overlay.setAttribute("aria-label", "Markup layer for run " + (i + 1));
        canvasBox.appendChild(overlay);
        wrap.appendChild(canvasBox);

        panel.appendChild(head);
        panel.appendChild(wrap);
        runsGrid.appendChild(panel);

        var run = {
          seed: "", map: null, canvas: canvas, panel: panel, seedLabel: seedLabel,
          editedTag: editedTag, undoBtn: undoBtn, redoBtn: redoBtn, exportBtn: exportBtn,
          selBox: selBox, sel: null, drag: null,
          overlay: overlay, canvasBox: canvasBox, marks: [], markupDraft: null, markupStart: null,
          roleIndex: null, opts: null, tiles: null, grid: null, flips: null, layers: null,
          imageData: null, pixels: null, stroke: null, undoStack: [], redoStack: []
        };
        bindRunClick(undoBtn, run, undoRun);
        bindRunClick(redoBtn, run, redoRun);
        bindRunClick(exportBtn, run, exportRun);
        attachRunBrush(run);
        attachRunBox(run);
        attachMarkupEvents(run);
        canvas.classList.toggle("is-box-tool", state.mapTool === "box");
        if (carriedMarks[i] && carriedMarks[i].length) run.marks = carriedMarks[i];
        state.runs.push(run);
      }
      state.runCount = runCount;
    }

    /* Build 48: notes belong to the sheet, not to a seed. A new seed, Reroll or
     * map edit keeps them. Stored notes load once for this sheet. */
    state.markup.sig = mapSig;
    ensureNotesLoaded();

    /*
     * STEP 44: with no Edge ring box set and no hand-set labels, never use old
     * sort picks, label boxes or old photo settings. Show the warning and keep
     * the map empty. The Export button still makes an empty map zip.
     */
    if (!state.sort.cross && !(crossRes && crossRes.ok)) {
      var noBoxWarning = "No Edge ring box set. Draw one on the tileset to build a map.";
      setMessage(mapMessage, noBoxWarning, "error");
      mapNote.textContent = "";
      for (var nc = 0; nc < state.runs.length; nc++) {
        var nrun = state.runs[nc];
        var nSeed = runCount === 1 ? seed : seed + "-" + (nc + 1);
        nrun.seed = nSeed;
        nrun.map = { seed: nSeed, width: w, height: h, grid: new Uint8Array(w * h) };
        nrun.grid = new Uint8Array(w * h);
        resetRunLayers(nrun, w, h, null, null);
        nrun.roleIndex = null;
        nrun.opts = { ground: ground, path: pathGround };
        nrun.cross = null;
        nrun.crossLayersBoth = true;
        nrun.undoStack = [];
        nrun.redoStack = [];
        nrun.stroke = null;
        nrun.sel = null;
        nrun.drag = null;
        if (nrun.selBox) nrun.selBox.hidden = true;
        nrun.seedLabel.textContent = runCount === 1 ? "" : "seed " + nSeed;
        nrun.blankCells = 0;
        nrun.canvas.width = w * ts;
        nrun.canvas.height = h * ts;
        var nctx = nrun.canvas.getContext("2d");
        nctx.clearRect(0, 0, nrun.canvas.width, nrun.canvas.height);
        nrun.imageData = null;
        nrun.pixels = null;
        updateRunHead(nrun);
      }
      updateBoxNote();
      updateEditNote();
      layoutMaps();
      renderAllMarkup();
      renderMarkupList();
      updateMarkupUI();
      renderLayersPanel();
      return;
    }

    for (var r = 0; r < runCount; r++) {
      var run = state.runs[r];
      var runSeed = runCount === 1 ? seed : seed + "-" + (r + 1);
      var map, tiles, isPath, notes;
      var crossLayersBoth = true;
      if (photoMode) {
        var layers = photoLayersSelect.value === "ground" ? "ground" : "both";
        var blend = photoBlendSelect.value === "off" ? "off" : photoBlendSelect.value === "light" ? "light" : "strong";
        var cleanUp = photoCleanSelect ? (photoCleanSelect.value === "off" ? "off" : photoCleanSelect.value === "strong" ? "strong" : "light") : "light";
        var jitterV = parseFloat(photoJitterInput.value);
        if (!isFinite(jitterV)) jitterV = 0;
        jitterV = Math.max(0, Math.min(100, jitterV));
        var pRes = PhotoMap.generatePhotoMap({
          photo: state.photo.data,
          photoWidth: state.photo.width,
          photoHeight: state.photo.height,
          profiles: photoProfiles,
          tileSize: ts,
          roles: state.sort.roles,
          roleIndex: roleIndex,
          cellsW: w,
          seed: runSeed,
          ground: ground,
          path: pathGround,
          layers: layers,
          blend: blend,
          cleanUp: cleanUp,
          jitter: jitterV,
          cross: crossRes
        });
        map = pRes.map;
        tiles = pRes.tiles;
        isPath = pRes.grid;
        notes = pRes.notes;
        if (!state.sort.cross && crossRes && (!crossRes.ground || !crossRes.patch)) {
          notes = notes.concat(["Photo map needs a hand-set Ground and Fill label to split ground and patch."]);
        }
        crossLayersBoth = layers !== "ground";
      } else {
        map = MapGen.generateMap(runSeed, w, h);
        if (crossRes && PhotoMap && PhotoMap.crossTilesFromGrid) {
          /* STEP 41: the Edge ring box supplies all tiles; old sort picks are not used. */
          var crossChoice = PhotoMap.crossTilesFromGrid(map.grid, w, h, crossRes, true, state.cols * state.rows);
          tiles = crossChoice.tiles;
          isPath = map.grid;
          notes = crossChoice.notes;
        } else {
          var choice = MapTiles.chooseCells(map, roleIndex, { ground: ground, path: pathGround });
          tiles = choice.tiles;
          isPath = choice.isPath;
          notes = choice.notes;
        }
      }
      notes.forEach(function (note) {
        if (!noteSeen[note]) {
          noteSeen[note] = true;
          noteList.push(note);
        }
      });
      run.seed = runSeed;
      run.map = map;
      run.grid = isPath;
      resetRunLayers(run, w, h, tiles, new Uint8Array(w * h));
      run.roleIndex = roleIndex;
      run.cross = crossRes;
      run.crossLayersBoth = crossLayersBoth;
      run.opts = { ground: ground, path: pathGround };
      run.undoStack = [];
      run.redoStack = [];
      run.stroke = null;
      run.sel = null;
      run.drag = null;
      if (run.selBox) run.selBox.hidden = true;
      updateBoxNote();
      run.seedLabel.textContent = runCount === 1 ? "" : "seed " + runSeed;
      run.blankCells = 0;
      drawMapCanvas(run, ts, cols, state.sheet, state.sheetW);
      if (run.blankCells > 0) {
        var blankNote = run.blankCells + (run.blankCells === 1 ? " cell had" : " cells had") + " no tile on the loaded sheet, so they are left blank.";
        if (!noteSeen[blankNote]) { noteSeen[blankNote] = true; noteList.push(blankNote); }
      }
      updateRunHead(run);
    }

    var sortNotice = state.sort && state.sort.sortNotice ? state.sort.sortNotice : "";
    mapNote.textContent = (sortNotice ? sortNotice + " " : "") + noteList.join(" ");
    updateEditNote();
    layoutMaps();
    renderAllMarkup();
    renderMarkupList();
    updateMarkupUI();
    renderLayersPanel();
  }

  /* Keep each run button on its own run (a plain closure would share the last run). */
  function bindRunClick(btn, run, fn) {
    btn.addEventListener("click", function () { fn(run); });
  }

  /* ---------- Tiled export ---------- */

  function downloadZip(bytes, name) {
    var blob = new Blob([bytes], { type: "application/zip" });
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

  function exportRun(run) {
    var runNo = state.runs.indexOf(run) + 1;
    if (!runNo || !run.map || !run.tiles || !state.sort || !state.sheet || !state.tileSize) return;
    if (!state.fileBytes || !state.fileBytes.length) {
      setMessage(mapMessage, "Export needs the tileset image data. Load the PNG again, then press Export.", "error");
      return;
    }
    if (!TileExport) {
      setMessage(mapMessage, "Export is not ready. Reload the page.", "error");
      return;
    }
    /* Step 45: cross-table.txt has an Edge ring header; hand labels work alone. */
    var activeExport = state.sort.cross ? currentCross() : manualLabelsCross();
    var tableBody;
    if (state.sort.cross) {
      tableBody = crossTableText(activeExport) || "Edge ring box could not be read.";
    } else if (activeExport && activeExport.ok) {
      tableBody = crossTableText(activeExport) || "Edge ring labels set by hand.";
    } else {
      tableBody = "No Edge ring box set.";
    }
    var crossTable = "Edge ring\n" + tableBody;
    /* Build 47: every layer panel layer goes to the Tiled map as its own
     * layer, bottom to top, with the panel names. Ground holds the map tiles. */
    var exportLayers = [];
    if (MapLayers && run.layers) {
      exportLayers = MapLayers.exportLayers(state.layerDefs, run.layers, run.map.width, run.map.height);
    }
    var res;
    try {
      res = TileExport.buildExport({
        seed: run.seed,
        width: run.map.width,
        height: run.map.height,
        tileSize: state.tileSize,
        tileCount: state.cols * state.rows,
        columns: state.cols,
        imageWidth: state.sheet.width,
        imageHeight: state.sheet.height,
        tiles: run.tiles,
        roles: state.sort.roles,
        flips: run.flips,
        layers: exportLayers,
        ground: run.opts.ground,
        pngBytes: state.fileBytes,
        crossTable: crossTable
      });
    } catch (err) {
      setMessage(mapMessage, "Export failed: " + (err && err.message ? err.message : "unknown error") + ".", "error");
      return;
    }
    var safeSeed = String(run.seed || "map").replace(/[^a-z0-9_-]+/gi, "_").replace(/^_+|_+$/g, "").slice(0, 24) || "map";
    var zipName = "pixelsmith-run" + runNo + "-" + safeSeed + ".zip";
    downloadZip(res.zip, zipName);
    var exportEmpty = !state.sort.cross && !(activeExport && activeExport.ok);
    var layerNames = exportLayers.map(function (l) { return l.name; }).join(", ");
    setMessage(mapMessage, "Exported Run " + runNo + " as " + zipName + ": map.tmx (" + exportLayers.length + " layer" + (exportLayers.length === 1 ? "" : "s") + (layerNames ? ": " + layerNames : "") + "), tileset.tsx, tileset.png, cross-table.txt." +
      (exportEmpty ? " The map is empty: no Edge ring box set." : (!state.sort.cross ? " Map built from hand-set labels." : "")),
      exportEmpty ? "error" : "ok");
  }

  /* ---------- Brush, undo and redo on the map ---------- */

  function updateEditNote() {
    var edited = state.runs.some(function (run) { return run.undoStack && run.undoStack.length > 0; });
    if (state.tmx) {
      editNote.textContent = edited
        ? "Edited. Export writes only your edited cells back. Every other layer, tileset and object layer stays as it was. Notes are not in the map."
        : "Editing a Tiled map. Export writes only the cells you edit. Every other layer stays byte-for-byte the same. Notes are not in the map.";
      editNote.classList.toggle("is-edited", edited);
      return;
    }
    editNote.textContent = edited
      ? "Edited. Brush, layer and box fixes live only on this seed. A new seed or Reroll starts a fresh map, and coming back to this seed gives the plain seed map."
      : "Brush, layer and box fixes live only on this seed. A new seed or Reroll starts a fresh map, and the old seed comes back plain.";
    editNote.classList.toggle("is-edited", edited);
  }

  function updateRunHead(run) {
    var edited = run.undoStack.length > 0;
    run.editedTag.hidden = !edited;
    run.undoBtn.disabled = run.undoStack.length === 0;
    run.redoBtn.disabled = run.redoStack.length === 0;
    run.panel.classList.toggle("is-edited", edited);
  }

  function sheetSrc32() {
    if (!state.sheetSrc) {
      var d = state.sheet.data;
      state.sheetSrc = new Uint32Array(d.buffer, d.byteOffset, d.byteLength / 4);
    }
    return state.sheetSrc;
  }

  function cellFromRunEvent(run, e, clamp) {
    var rect = run.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    var w = run.map.width, h = run.map.height;
    var fx = (e.clientX - rect.left) / rect.width;
    var fy = (e.clientY - rect.top) / rect.height;
    if (!clamp && (fx < 0 || fx >= 1 || fy < 0 || fy >= 1)) return null;
    var cx = Math.floor(fx * w), cy = Math.floor(fy * h);
    cx = Math.max(0, Math.min(w - 1, cx));
    cy = Math.max(0, Math.min(h - 1, cy));
    return { cx: cx, cy: cy };
  }

  function brushCells(cx, cy, w, h) {
    var n = state.brush.size;
    var off = -Math.floor((n - 1) / 2);
    var out = [];
    for (var y = cy + off; y < cy + off + n; y++) {
      if (y < 0 || y >= h) continue;
      for (var x = cx + off; x < cx + off + n; x++) {
        if (x < 0 || x >= w) continue;
        out.push(y * w + x);
      }
    }
    return out;
  }

  /* Add a cell and its 4 neighbours to the set of cells to re-blend. */
  function markAffected(set, k, w, h) {
    set.add(k);
    var x = k % w, y = Math.floor(k / w);
    if (x > 0) set.add(k - 1);
    if (x < w - 1) set.add(k + 1);
    if (y > 0) set.add(k - w);
    if (y < h - 1) set.add(k + w);
  }

  /*
   * Re-blend only the cells in "affected": pick their tile again, copy the
   * changed tile pixels into the run image, then upload only the box that
   * holds those cells. The rest of the map is not touched.
   */
  function reblend(run, affected) {
    if (!affected.size) return;
    var w = run.map.width, h = run.map.height;
    var ts = state.tileSize;
    var cols = state.cols;
    var tileCount = cols * Math.floor(state.sheet.height / ts);
    var gdef = groundLayerDef();
    var gd = (run.layers && gdef) ? run.layers[gdef.id] : null;
    if (!gd || !gd.tiles) return;
    var repaint = [];

    affected.forEach(function (k) {
      var x = k % w, y = Math.floor(k / w);
      var t;
      if (run.cross && PhotoMap && PhotoMap.crossTileAt) {
        t = PhotoMap.crossTileAt(run.grid, w, h, x, y, run.cross, run.crossLayersBoth !== false, tileCount);
      } else if (run.cross) {
        t = -1;
      } else {
        t = MapTiles.chooseCellAt(run.grid, w, h, x, y, run.roleIndex, run.opts);
      }
      var hadFlip = gd.flips && gd.flips[k];
      if (hadFlip) gd.flips[k] = 0; // a re-blended cell is drawn as the sheet tile
      if (t !== gd.tiles[k] || hadFlip) {
        gd.tiles[k] = t;
        repaint.push(k);
      }
    });
    if (!repaint.length) return;
    run.tiles = gd.tiles;
    run.flips = gd.flips;
    redrawRunCells(run, repaint);
  }

  function paintTerrainLine(run, from, to, value) {
    var w = run.map.width, h = run.map.height;
    var stroke = run.stroke;
    var affected = new Set();
    var changed = false;
    var x0 = from.cx, y0 = from.cy, x1 = to.cx, y1 = to.cy;
    var dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    var sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    var err = dx - dy;

    while (true) {
      var cells = brushCells(x0, y0, w, h);
      for (var i = 0; i < cells.length; i++) {
        var k = cells[i];
        if (run.grid[k] === value) continue;
        if (stroke && !(k in stroke.before)) {
          stroke.before[k] = run.grid[k];
          stroke.cells.push(k);
        }
        run.grid[k] = value;
        changed = true;
        markAffected(affected, k, w, h);
      }
      if (x0 === x1 && y0 === y1) break;
      var e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
    }
    if (changed) reblend(run, affected);
  }

  function conflictMessage(run, def, k) {
    if (!MapLayers) return "";
    var c = MapLayers.layerConflict(state.layerDefs, run.layers, def.id, k);
    if (!c) return "";
    var other = getLayerDef(c.otherId);
    var w = run.map.width;
    var pos = "col " + (k % w) + ", row " + Math.floor(k / w);
    if (c.kind === "cover") {
      return "Blocked at " + pos + ": " + (other ? other.name : "Edges") + " has a wall or cliff tile here. " + def.name + " cannot cover it.";
    }
    return "Blocked at " + pos + ": " + (other ? other.name : "a higher layer") + " has a tile here. " + def.name + " cannot sit under it.";
  }

  function paintTileLine(run, from, to, def, tile) {
    var w = run.map.width, h = run.map.height;
    var data = run.layers ? run.layers[def.id] : null;
    if (!data) return;
    var stroke = run.stroke;
    var changed = [];
    var blockedMsg = "";
    var x0 = from.cx, y0 = from.cy, x1 = to.cx, y1 = to.cy;
    var dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    var sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    var err = dx - dy;

    while (true) {
      var cells = brushCells(x0, y0, w, h);
      for (var i = 0; i < cells.length; i++) {
        var k = cells[i];
        if (tile >= 0 && MapLayers) {
          var conf = MapLayers.layerConflict(state.layerDefs, run.layers, def.id, k);
          if (conf) {
            if (!blockedMsg) blockedMsg = conflictMessage(run, def, k);
            continue;
          }
        }
        var oldT = data.tiles[k], oldF = data.flips[k];
        if (oldT === tile && oldF === 0) continue;
        if (stroke && !(k in stroke.before)) {
          stroke.before[k] = { t: oldT, f: oldF };
          stroke.cells.push(k);
        }
        data.tiles[k] = tile;
        data.flips[k] = 0;
        changed.push(k);
      }
      if (x0 === x1 && y0 === y1) break;
      var e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
    }
    if (changed.length) redrawRunCells(run, changed);
    if (blockedMsg) setLayerNote(blockedMsg, "error");
    else if (changed.length) {
      var cnt = new Set(changed).size;
      if (state.brush.tool === "eraser") {
        setLayerNote("Erased " + cnt + " cell" + (cnt === 1 ? "" : "s") + " on layer " + def.name + ".", "ok");
      } else {
        setLayerNote("Painted tile " + tile + " on " + cnt + " cell" + (cnt === 1 ? "" : "s") + " of layer " + def.name + ".", "ok");
      }
    }
  }

  function paintLine(run, from, to) {
    var def = activeLayerDef();
    if (!def) return;
    if (!def.visible) {
      setLayerNote("Layer " + def.name + " is hidden. Show it to draw on it.", "error");
      return;
    }
    var tool = state.brush.tool;
    if (tool === "dirt" || tool === "grass") {
      if (!isGroundLayer(def)) {
        setLayerNote("Dirt and Grass change the Ground layer. Pick Ground to use them, or use Tile or Eraser on " + def.name + ".", "error");
        return;
      }
      paintTerrainLine(run, from, to, tool === "dirt" ? 1 : 0);
      return;
    }
    if (tool === "eraser") {
      if (isGroundLayer(def)) {
        paintTerrainLine(run, from, to, 0);
        return;
      }
      paintTileLine(run, from, to, def, -1);
      return;
    }
    if (tool === "tile") {
      if (!paintTileIsValid()) {
        setLayerNote("No paint tile chosen. Press Pick tile in Tile picker, or use Paint with this tile in the Tile picker menu.", "error");
        return;
      }
      paintTileLine(run, from, to, def, state.paintTile);
      return;
    }
  }

  function attachRunBrush(run) {
    run.canvas.addEventListener("pointerdown", function (e) {
      if (state.mapTool === "box") return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (!run.layers || !run.pixels) return;
      var cell = cellFromRunEvent(run, e, false);
      if (!cell) return;
      e.preventDefault();
      var def = activeLayerDef();
      var isTerrain = state.brush.tool === "dirt" || state.brush.tool === "grass" ||
        (state.brush.tool === "eraser" && def && isGroundLayer(def));
      run.stroke = { type: isTerrain ? "stroke" : "paint", layerId: def ? def.id : "", cells: [], before: {}, after: {}, last: cell };
      try { run.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      paintLine(run, cell, cell);
    });
    run.canvas.addEventListener("pointermove", function (e) {
      if (!run.stroke) return;
      var cell = cellFromRunEvent(run, e, true);
      if (!cell) return;
      paintLine(run, run.stroke.last, cell);
      run.stroke.last = cell;
    });
    function finishStroke() {
      if (!run.stroke) return;
      var stroke = run.stroke;
      run.stroke = null;
      if (!stroke.cells.length) return;
      if (stroke.type === "paint") {
        var data = run.layers ? run.layers[stroke.layerId] : null;
        if (!data) return;
        for (var i = 0; i < stroke.cells.length; i++) {
          var k = stroke.cells[i];
          stroke.after[k] = { t: data.tiles[k], f: data.flips[k] };
        }
      } else {
        for (var j = 0; j < stroke.cells.length; j++) {
          stroke.after[stroke.cells[j]] = run.grid[stroke.cells[j]];
        }
      }
      run.undoStack.push(stroke);
      if (run.undoStack.length > MAX_UNDO) run.undoStack.shift();
      run.redoStack = [];
      updateRunHead(run);
      updateEditNote();
    }
    run.canvas.addEventListener("pointerup", finishStroke);
    run.canvas.addEventListener("pointercancel", finishStroke);
  }

  function applyStroke(run, stroke, values) {
    var w = run.map.width, h = run.map.height;
    var affected = new Set();
    var changed = false;
    for (var i = 0; i < stroke.cells.length; i++) {
      var k = stroke.cells[i];
      var v = values[k];
      if (run.grid[k] === v) continue;
      run.grid[k] = v;
      changed = true;
      markAffected(affected, k, w, h);
    }
    if (changed) reblend(run, affected);
  }

  function applyLayerStroke(run, stroke, values) {
    var data = run.layers ? run.layers[stroke.layerId] : null;
    if (!data) return;
    var cells = [];
    for (var i = 0; i < stroke.cells.length; i++) {
      var k = stroke.cells[i];
      var v = values[k];
      if (!v) continue;
      if (data.tiles[k] === v.t && data.flips[k] === v.f) continue;
      data.tiles[k] = v.t;
      data.flips[k] = v.f;
      cells.push(k);
    }
    if (cells.length) redrawRunCells(run, cells);
  }

  function mapAdapter(run, def) {
    def = def || activeLayerDef();
    var n = run.map.width * run.map.height;
    var data = (def && run.layers) ? run.layers[def.id] : null;
    if (!data) data = { tiles: new Int32Array(n).fill(-1), flips: new Uint8Array(n) };
    var ground = isGroundLayer(def);
    return {
      width: run.map.width,
      height: run.map.height,
      grid: ground ? run.grid : (run._boxGrid || (run._boxGrid = new Uint8Array(n))),
      tiles: data.tiles,
      flips: data.flips
    };
  }

  /* Put back a box edit snapshot ("before" for undo, "after" for redo). */
  function restoreBoxEntry(run, entry, which) {
    var def = getLayerDef(entry.layerId) || activeLayerDef();
    if (!def) return;
    var snap = which === "before" ? entry.before : entry.after;
    MapEdit.restoreRect(mapAdapter(run, def), snap);
    var gd = run.layers && groundLayerDef() ? run.layers[groundLayerDef().id] : null;
    if (gd) { run.tiles = gd.tiles; run.flips = gd.flips; }
    run.sel = which === "before" ? entry.boxBefore : entry.boxAfter;
    drawMapCanvas(run, state.tileSize, state.cols, state.sheet, state.sheetW);
    updateSelectionUI(run);
    updateBoxNote();
  }

  function undoRun(run) {
    if (!run.undoStack.length) return;
    var entry = run.undoStack.pop();
    if (entry.type === "box") restoreBoxEntry(run, entry, "before");
    else if (entry.type === "paint") applyLayerStroke(run, entry, entry.before);
    else applyStroke(run, entry, entry.before);
    run.redoStack.push(entry);
    updateRunHead(run);
    updateEditNote();
  }

  function redoRun(run) {
    if (!run.redoStack.length) return;
    var entry = run.redoStack.pop();
    if (entry.type === "box") restoreBoxEntry(run, entry, "after");
    else if (entry.type === "paint") applyLayerStroke(run, entry, entry.after);
    else applyStroke(run, entry, entry.after);
    run.undoStack.push(entry);
    updateRunHead(run);
    updateEditNote();
  }

  /* ---------- Layer compositor and map redraw (build 47) ---------- */

  function ensureRunImage(run, ts) {
    var outW = run.map.width * ts;
    var outH = run.map.height * ts;
    var canvas = run.canvas;
    if (canvas.width !== outW || canvas.height !== outH) {
      canvas.width = outW;
      canvas.height = outH;
      run.imageData = null;
    }
    var ctx = canvas.getContext("2d");
    if (!run.imageData || run.imageData.width !== outW || run.imageData.height !== outH) {
      run.imageData = ctx.createImageData(outW, outH);
      run.pixels = new Uint32Array(run.imageData.data.buffer);
    }
    return { ctx: ctx, outW: outW, outH: outH, out: run.pixels };
  }

  /* Draw one semi see-through source pixel over a destination pixel. */
  function blendPixel(dst, i, sv) {
    var sa = sv >>> 24;
    if (!sa) return;
    if (sa === 255) { dst[i] = sv; return; }
    var dv = dst[i];
    var da = dv >>> 24;
    if (!da) { dst[i] = sv; return; }
    var sr = sv & 255, sg = (sv >>> 8) & 255, sb = (sv >>> 16) & 255;
    var dr = dv & 255, dg = (dv >>> 8) & 255, db = (dv >>> 16) & 255;
    var outA = sa + da * (255 - sa) / 255;
    var r = Math.round((sr * sa + dr * da * (255 - sa) / 255) / outA);
    var g = Math.round((sg * sa + dg * da * (255 - sa) / 255) / outA);
    var b = Math.round((sb * sa + db * da * (255 - sa) / 255) / outA);
    dst[i] = ((Math.round(outA) & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255);
  }

  /*
   * Make one cell painter for a run. Visible layers draw bottom to top:
   * Ground, Edges, Props, Upper (in panel order). A higher layer only paints
   * its own pixels; clear pixels in a tile show the layers below.
   */
  function makeCellCompositor(run, ts, sheetCols, sheet, sheetW, noFocus) {
    var src = sheetSrc32();
    var tileCount = sheetCols * Math.floor(sheet.height / ts);
    var w = run.map.width;
    var outW = w * ts;
    var dst = run.pixels;
    var orient = {};
    function orientOffsets(code) {
      if (orient[code]) return orient[code];
      var pm = MapEdit.pixelMap(code, ts);
      var srcForDest = new Int32Array(ts * ts);
      for (var p = 0; p < ts * ts; p++) {
        var sy = Math.floor(p / ts), sx = p - sy * ts;
        srcForDest[pm[p]] = sy * sheetW + sx;
      }
      orient[code] = srcForDest;
      return srcForDest;
    }
    var defs = state.layerDefs || [];
    var visible = [];
    for (var i = 0; i < defs.length; i++) {
      if (!defs[i].visible) continue;
      var ld = run.layers ? run.layers[defs[i].id] : null;
      if (ld) visible.push({ data: ld, grey: !!(noFocus !== true && state.focusLayer && state.activeLayerId && defs.length > 1 && defs[i].id !== state.activeLayerId) });
    }
    /* Build 48: focus layer. Other visible layers are 45% desaturated and a
     * touch faded on screen only. Exports use the layer data directly. */
    function focusPixel(v) {
      var a = v >>> 24;
      if (!a) return 0;
      var r = v & 255, g = (v >>> 8) & 255, b = (v >>> 16) & 255;
      var luma = 0.299 * r + 0.587 * g + 0.114 * b;
      r = Math.round(r + (luma - r) * 0.45);
      g = Math.round(g + (luma - g) * 0.45);
      b = Math.round(b + (luma - b) * 0.45);
      var a2 = Math.round(a * 0.82);
      return ((a2 & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255);
    }
    return function composeCell(k, result) {
      var cx = k % w, cy = Math.floor(k / w);
      var dRowBase = cy * ts * outW + cx * ts;
      for (var ty = 0; ty < ts; ty++) {
        var drow = dRowBase + ty * outW;
        for (var tx = 0; tx < ts; tx++) dst[drow + tx] = 0;
      }
      for (var li = 0; li < visible.length; li++) {
        var data = visible[li].data;
        var grey = visible[li].grey;
        var idx = data.tiles[k];
        if (idx === -1 || idx === undefined || idx === null) continue;
        if (typeof idx !== "number" || !isFinite(idx) || idx !== Math.floor(idx) || idx < 0 || idx >= tileCount) {
          if (result && typeof idx === "number" && isFinite(idx) && idx >= tileCount) result.blank = (result.blank || 0) + 1;
          continue;
        }
        var flip = data.flips ? data.flips[k] : 0;
        var sx = (idx % sheetCols) * ts, sy = Math.floor(idx / sheetCols) * ts;
        var sBase = sy * sheetW + sx;
        if (!flip) {
          for (var y2 = 0; y2 < ts; y2++) {
            var drow2 = dRowBase + y2 * outW;
            var srow = sBase + y2 * sheetW;
            for (var x2 = 0; x2 < ts; x2++) {
              var sv = src[srow + x2];
              if (grey) sv = focusPixel(sv);
              var sa = sv >>> 24;
              if (sa === 0) continue;
              if (sa === 255) { dst[drow2 + x2] = sv; continue; }
              blendPixel(dst, drow2 + x2, sv);
            }
          }
        } else {
          var off = orientOffsets(flip);
          for (var y3 = 0; y3 < ts; y3++) {
            var drow3 = dRowBase + y3 * outW;
            var srowIdx = y3 * ts;
            for (var x3 = 0; x3 < ts; x3++) {
              var tv = src[sBase + off[srowIdx + x3]];
              if (grey) tv = focusPixel(tv);
              var ta = tv >>> 24;
              if (ta === 0) continue;
              if (ta === 255) { dst[drow3 + x3] = tv; continue; }
              blendPixel(dst, drow3 + x3, tv);
            }
          }
        }
      }
    };
  }

  /* Redraw a few changed cells only, then upload only their bounding box. */
  function redrawRunCells(run, cells) {
    if (!state.image || !state.sheet || !state.tileSize || !run.map || !run.layers || !run.pixels) return;
    var ts = state.tileSize, w = run.map.width, h = run.map.height;
    var box = ensureRunImage(run, ts);
    var compose = makeCellCompositor(run, ts, state.cols, state.sheet, state.sheetW);
    var seen = new Set();
    var minX = w, minY = h, maxX = -1, maxY = -1;
    for (var i = 0; i < cells.length; i++) {
      var k = cells[i];
      if (k < 0 || k >= w * h || seen.has(k)) continue;
      seen.add(k);
      compose(k);
      var x = k % w, y = Math.floor(k / w);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (maxX < 0) return;
    box.ctx.putImageData(run.imageData, 0, 0, minX * ts, minY * ts, (maxX - minX + 1) * ts, (maxY - minY + 1) * ts);
  }

  /* Redraw the whole map: all visible layers, bottom to top, into one image. */
  function drawMapCanvas(run, ts, sheetCols, sheet, sheetW) {
    var map = run.map;
    if (!sheet || !sheet.data || !state.image) {
      run.blankCells = (run.blankCells || 0) + map.width * map.height;
      return;
    }
    var w = map.width, h = map.height;
    var box = ensureRunImage(run, ts);
    var compose = makeCellCompositor(run, ts, sheetCols, sheet, sheetW);
    var result = { blank: 0 };
    for (var k = 0; k < w * h; k++) compose(k, result);
    run.blankCells = result.blank || 0;
    box.ctx.putImageData(run.imageData, 0, 0);
  }

  /* Fit each map to its panel. Pixel scale is a whole number when it fits. */
  function layoutMaps() {
    if (!state.runs.length) return;
    var cw = runsGrid.clientWidth || 900;
    var count = state.runs.length;
    var cols = count === 1 ? 1 : (cw >= 700 ? 2 : 1);
    runsGrid.style.gridTemplateColumns = "repeat(" + cols + ", minmax(0, 1fr))";

    var gap = 14;
    var colW = (cw - gap * (cols - 1)) / cols;
    var maxH = count === 1 ? 560 : 380;

    state.runs.forEach(function (run) {
      if (!run.map || !state.tileSize) return;
      var naturalW = run.map.width * state.tileSize;
      var naturalH = run.map.height * state.tileSize;
      var zoom = Math.floor(Math.min(colW / naturalW, maxH / naturalH));
      if (zoom < 1) zoom = 1;
      if (zoom > 12) zoom = 12;
      var shownW = naturalW * zoom;
      if (shownW <= colW) {
        run.canvas.style.width = shownW + "px";
      } else {
        run.canvas.style.width = "100%";
      }
    });
  }

  /* ---------- Box select, rotate and flip on the map ---------- */

  function currentBoxRun() {
    for (var i = 0; i < state.runs.length; i++) {
      if (state.runs[i].sel) return state.runs[i];
    }
    return null;
  }

  function clearOtherSelections(keep) {
    state.runs.forEach(function (run) {
      if (run === keep) return;
      run.sel = null;
      run.drag = null;
      updateSelectionUI(run);
    });
  }

  function updateSelectionUI(run) {
    if (!run.selBox) return;
    if (!run.sel || !run.map) {
      run.selBox.hidden = true;
      return;
    }
    var w = run.map.width, h = run.map.height;
    run.selBox.hidden = false;
    run.selBox.style.left = (run.sel.x / w * 100) + "%";
    run.selBox.style.top = (run.sel.y / h * 100) + "%";
    run.selBox.style.width = (run.sel.w / w * 100) + "%";
    run.selBox.style.height = (run.sel.h / h * 100) + "%";
  }

  function updateBoxNote() {
    var run = currentBoxRun();
    if (!run) {
      boxNote.textContent = "";
      boxNote.classList.remove("is-error", "is-ok");
      return;
    }
    setMessage(boxNote, "Selected box: " + run.sel.w + " x " + run.sel.h + " tiles at x " + run.sel.x + ", y " + run.sel.y + ".");
  }

  function setRunSelection(run, sel) {
    run.sel = sel;
    updateSelectionUI(run);
    updateBoxNote();
  }

  function attachRunBox(run) {
    run.canvas.addEventListener("pointerdown", function (e) {
      if (state.mapTool !== "box") return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (!run.grid || !run.tiles || !run.map) return;
      var cell = cellFromRunEvent(run, e, false);
      if (!cell) return;
      e.preventDefault();
      clearOtherSelections(run);
      run.stroke = null;
      run.drag = { anchor: cell };
      setRunSelection(run, { x: cell.cx, y: cell.cy, w: 1, h: 1 });
      try { run.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    run.canvas.addEventListener("pointermove", function (e) {
      if (!run.drag) return;
      var cell = cellFromRunEvent(run, e, true);
      if (!cell) return;
      var ax = run.drag.anchor.cx, ay = run.drag.anchor.cy;
      setRunSelection(run, {
        x: Math.min(ax, cell.cx),
        y: Math.min(ay, cell.cy),
        w: Math.abs(ax - cell.cx) + 1,
        h: Math.abs(ay - cell.cy) + 1
      });
    });
    function endDrag() {
      if (!run.drag) return;
      run.drag = null;
    }
    run.canvas.addEventListener("pointerup", endDrag);
    run.canvas.addEventListener("pointercancel", endDrag);
  }

  function boxLayerConflict(run, def, box) {
    if (!MapLayers || !run.layers || !box) return "";
    var w = run.map.width;
    var data = run.layers[def.id];
    if (!data) return "";
    for (var y = box.y; y < box.y + box.h; y++) {
      for (var x = box.x; x < box.x + box.w; x++) {
        var k = y * w + x;
        if (data.tiles[k] < 0) continue;
        if (MapLayers.layerConflict(state.layerDefs, run.layers, def.id, k)) return conflictMessage(run, def, k);
      }
    }
    return "";
  }

  function runBoxAction(kind, doneText) {
    var run = currentBoxRun();
    if (!run) {
      setMessage(boxNote, "Select a box first: pick Box select, then drag on a map.", "error");
      return;
    }
    if (!MapEdit) {
      setMessage(boxNote, "Box edits are not ready. Reload the page.", "error");
      return;
    }
    var def = activeLayerDef();
    if (!def) return;
    if (!def.visible) {
      setMessage(boxNote, "Layer " + def.name + " is hidden. Show it to edit it.", "error");
      return;
    }
    var adapter = mapAdapter(run, def);
    var res = MapEdit.applyBoxEdit(adapter, kind, run.sel);
    if (!res.ok) {
      setMessage(boxNote, res.error, "error");
      return;
    }
    var blocked = boxLayerConflict(run, def, res.op.boxAfter);
    if (blocked) {
      MapEdit.restoreRect(adapter, res.op.before);
      setMessage(boxNote, blocked, "error");
      return;
    }
    res.op.layerId = def.id;
    var gd = run.layers && groundLayerDef() ? run.layers[groundLayerDef().id] : null;
    if (gd) { run.tiles = gd.tiles; run.flips = gd.flips; }
    run.undoStack.push(res.op);
    if (run.undoStack.length > MAX_UNDO) run.undoStack.shift();
    run.redoStack = [];
    run.sel = res.op.boxAfter;
    drawMapCanvas(run, state.tileSize, state.cols, state.sheet, state.sheetW);
    updateSelectionUI(run);
    updateRunHead(run);
    updateEditNote();
    setMessage(boxNote, doneText + " Selected box: " + run.sel.w + " x " + run.sel.h + " tiles at x " + run.sel.x + ", y " + run.sel.y + " on layer " + def.name + ".", "ok");
  }

  boxRotateCwBtn.addEventListener("click", function () {
    runBoxAction("rotate-cw", "Turned the box 90 degrees clockwise.");
  });
  boxRotateCcwBtn.addEventListener("click", function () {
    runBoxAction("rotate-ccw", "Turned the box 90 degrees anticlockwise.");
  });
  boxFlipHBtn.addEventListener("click", function () {
    runBoxAction("flip-h", "Flipped the box left-right.");
  });
  boxFlipVBtn.addEventListener("click", function () {
    runBoxAction("flip-v", "Flipped the box up-down.");
  });

  /* ---------- Notes layer and markup (build 48) ---------- */

  var MARKUP_COLORS = {
    red: { hex: "#ff3b30", name: "Red", meaning: "REMOVE" },
    yellow: { hex: "#ffd400", name: "Yellow", meaning: "FIX" },
    blue: { hex: "#2f7bff", name: "Blue", meaning: "NEW FEATURE" },
    green: { hex: "#2ecc71", name: "Green", meaning: "KEEP" },
    orange: { hex: "#ff8a00", name: "Orange", meaning: "ADD" }
  };
  var MARKUP_COLOR_IDS = ["red", "yellow", "blue", "green", "orange"];
  var MARKUP_SHAPES = ["circle", "box", "arrow"];
  var MAX_MARKS = 200;
  var MAX_NOTE = 140;
  var NOTES_STORE_VERSION = 2;

  var markupToggleBtn = document.getElementById("markup-toggle");
  var markupUndoBtn = document.getElementById("markup-undo");
  var markupClearBtn = document.getElementById("markup-clear");
  var markupExportBtn = document.getElementById("markup-export");
  var notesPngBtn = document.getElementById("markup-export-notes-png");
  var notesJsonBtn = document.getElementById("markup-export-notes-json");
  var markupListEl = document.getElementById("markup-list");
  var markupMarksTitle = document.getElementById("markup-marks-title");
  var markupMessage = document.getElementById("markup-message");
  var markupShapeBtns = document.querySelectorAll("[data-markup-shape]");
  var markupColorBtns = document.querySelectorAll("[data-markup-color]");

  function clamp01(v) {
    v = Number(v);
    if (!isFinite(v)) return 0;
    return Math.max(0, Math.min(1, v));
  }

  function markupStoreKey() {
    if (state.tmx) return "pixelsmith.notes.v1:tmx:" + String(state.tmx.name || "map").toLowerCase();
    return "pixelsmith.markup.v1:" + (state.sort && state.sort.key ? state.sort.key : "nosheet");
  }

  function sanitizeMark(raw) {
    if (!raw || typeof raw !== "object") return null;
    if (MARKUP_COLOR_IDS.indexOf(raw.color) < 0) return null;
    if (MARKUP_SHAPES.indexOf(raw.shape) < 0) return null;
    return {
      color: raw.color,
      shape: raw.shape,
      x0: clamp01(raw.x0), y0: clamp01(raw.y0),
      x1: clamp01(raw.x1), y1: clamp01(raw.y1),
      note: typeof raw.note === "string" ? raw.note.slice(0, MAX_NOTE) : ""
    };
  }

  function loadStoredMarkup() {
    try {
      var raw = window.localStorage.getItem(markupStoreKey());
      if (!raw) return null;
      var obj = JSON.parse(raw);
      if (!obj || (obj.v !== 1 && obj.v !== 2) || !Array.isArray(obj.runs)) return null;
      var runs = obj.runs.map(function (r) {
        var list = [];
        if (r && Array.isArray(r.marks)) {
          r.marks.forEach(function (m) {
            var sm = sanitizeMark(m);
            if (sm && list.length < MAX_MARKS) list.push(sm);
          });
        }
        return { marks: list };
      });
      return {
        v: obj.v, sig: typeof obj.sig === "string" ? obj.sig : "",
        color: MARKUP_COLOR_IDS.indexOf(obj.color) >= 0 ? obj.color : "red",
        shape: MARKUP_SHAPES.indexOf(obj.shape) >= 0 ? obj.shape : "circle",
        notesVisible: obj.notesVisible !== false,
        runs: runs
      };
    } catch (err) { return null; }
  }

  function saveMarkup() {
    if (!state.markup || (!state.sort && !state.tmx)) return false;
    try {
      var payload = {
        v: NOTES_STORE_VERSION, sig: state.markup.sig,
        color: state.markup.color, shape: state.markup.shape,
        notesVisible: state.notesVisible !== false,
        runs: state.runs.map(function (run) {
          return {
            marks: (run.marks || []).map(function (m) {
              return { color: m.color, shape: m.shape, x0: m.x0, y0: m.y0, x1: m.x1, y1: m.y1, note: m.note || "" };
            })
          };
        })
      };
      window.localStorage.setItem(markupStoreKey(), JSON.stringify(payload));
      return true;
    } catch (err) { return false; }
  }

  function nextMarkId() {
    var max = 0;
    state.runs.forEach(function (run) {
      (run.marks || []).forEach(function (m) { if (m && typeof m.id === "number" && m.id > max) max = m.id; });
    });
    if (state.markup.nextId <= max) state.markup.nextId = max + 1;
    return state.markup.nextId++;
  }

  function applyStoredMarkupRuns(stored) {
    state.runs.forEach(function (run, i) {
      run.marks = [];
      var src = stored.runs[i];
      if (src && src.marks) {
        src.marks.forEach(function (raw) {
          var m = sanitizeMark(raw);
          if (!m) return;
          m.id = state.markup.nextId++;
          run.marks.push(m);
        });
      }
    });
    if (state.markup.activeRun >= state.runs.length) state.markup.activeRun = 0;
  }

  /*
   * Build 48: notes live on their own layer and belong to the sheet (or the
   * opened .tmx), not to a seed. Load the stored notes once when the map opens.
   * A new seed, Reroll or map edit never clears them.
   */
  function ensureNotesLoaded() {
    var key = markupStoreKey();
    if (state.notesKey === key) return;
    state.notesKey = key;
    state.markup.on = false;
    var stored = loadStoredMarkup();
    if (!stored) {
      state.notesVisible = true;
      state.markup.color = "red";
      state.markup.shape = "circle";
      return;
    }
    state.notesVisible = stored.notesVisible !== false;
    state.markup.color = stored.color;
    state.markup.shape = stored.shape;
    applyStoredMarkupRuns(stored);
  }

  function notesTotal() {
    return state.runs.reduce(function (n, r) { return n + ((r.marks && r.marks.length) || 0); }, 0);
  }

  /* The Notes layer row: always first (top) in the Layers panel. */
  function makeNotesRow() {
    var total = notesTotal();
    var visible = state.notesVisible !== false;
    var row = document.createElement("div");
    row.className = "layer-row notes-row is-notes" + (visible ? "" : " is-hidden");
    row.setAttribute("data-layer-role", "notes");
    row.setAttribute("role", "listitem");
    row.title = "Notes and marks live on this layer only. Hide it to see the clean map.";

    var eye = document.createElement("button");
    eye.type = "button";
    eye.className = "layer-eye notes-eye";
    eye.id = "notes-eye";
    eye.textContent = visible ? "On" : "Off";
    eye.setAttribute("aria-pressed", visible ? "true" : "false");
    eye.setAttribute("aria-label", (visible ? "Hide" : "Show") + " Notes layer");
    eye.title = visible ? "Notes layer is shown. Click to hide notes and see the clean map." : "Notes layer is hidden. Click to show notes.";
    eye.addEventListener("click", function (e) { e.stopPropagation(); toggleNotesVisible(); });
    row.appendChild(eye);

    var name = document.createElement("span");
    name.className = "notes-name";
    name.textContent = "Notes";
    row.appendChild(name);

    var tag = document.createElement("span");
    tag.className = "notes-tag";
    tag.textContent = "NOTES";
    row.appendChild(tag);

    var count = document.createElement("span");
    count.className = "notes-count";
    count.id = "notes-count";
    count.textContent = total + (total === 1 ? " mark" : " marks");
    row.appendChild(count);

    var clear = document.createElement("button");
    clear.type = "button";
    clear.className = "layer-btn notes-clear";
    clear.id = "notes-clear";
    clear.textContent = "Clear all";
    clear.title = "Clear all notes and marks. Asks first.";
    clear.disabled = total === 0;
    clear.addEventListener("click", function (e) { e.stopPropagation(); clearAllNotes(); });
    row.appendChild(clear);
    return row;
  }

  function toggleNotesVisible() {
    state.notesVisible = !(state.notesVisible !== false);
    saveMarkup();
    renderAllMarkup();
    renderLayersPanel();
    updateMarkupUI();
    setMessage(markupMessage, state.notesVisible
      ? "Notes layer shown. Marks are back over the map."
      : "Notes layer hidden. The map, seed and map export are clean.", "ok");
  }

  function askClearNotes() {
    var text = "Clear all notes and marks? This cannot be undone.";
    if (typeof window.confirm === "function") return !!window.confirm(text);
    return true;
  }

  function clearAllNotes() {
    var total = notesTotal();
    if (!total) {
      setMessage(markupMessage, "No notes to clear.", "");
      return;
    }
    if (!askClearNotes()) {
      setMessage(markupMessage, "Clear cancelled. Notes are kept.", "");
      return;
    }
    state.runs.forEach(function (run) { run.marks = []; run.markupDraft = null; run.markupStart = null; });
    saveMarkup();
    renderAllMarkup();
    renderMarkupList();
    updateMarkupUI();
    setMessage(markupMessage, "Cleared " + total + " note" + (total === 1 ? "" : "s") + ".", "ok");
  }

  function markupLineWidth(W, H) {
    return Math.max(3, Math.round(Math.min(W, H) / 90));
  }

  function markupShapePath(ctx, W, H, m, lw) {
    var x0 = m.x0 * W, y0 = m.y0 * H, x1 = m.x1 * W, y1 = m.y1 * H;
    if (m.shape === "box") {
      ctx.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    } else if (m.shape === "arrow") {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      var ang = Math.atan2(y1 - y0, x1 - x0);
      var head = Math.max(lw * 3.2, Math.min(W, H) * 0.035);
      var a1 = ang + Math.PI * 0.82, a2 = ang - Math.PI * 0.82;
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 + Math.cos(a1) * head, y1 + Math.sin(a1) * head);
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 + Math.cos(a2) * head, y1 + Math.sin(a2) * head);
    } else {
      var cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      var rx = Math.max(Math.abs(x1 - x0) / 2, lw * 0.7);
      var ry = Math.max(Math.abs(y1 - y0) / 2, lw * 0.7);
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    }
  }

  function drawMarkShape(ctx, W, H, m, lw) {
    var col = MARKUP_COLORS[m.color] ? MARKUP_COLORS[m.color].hex : "#ff3b30";
    var halo = Math.max(2, Math.round(lw * 0.45));
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    markupShapePath(ctx, W, H, m, lw);
    ctx.strokeStyle = "rgba(0,0,0,0.65)";
    ctx.lineWidth = lw + halo * 2;
    ctx.stroke();
    ctx.beginPath();
    markupShapePath(ctx, W, H, m, lw);
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.stroke();
    ctx.restore();
  }

  /* Draw the note in a small dark box with the mark colour, used in PNG exports. */
  function drawMarkNote(ctx, W, H, m, lw) {
    var text = (m.note || "").trim();
    if (!text) return;
    var col = MARKUP_COLORS[m.color] ? MARKUP_COLORS[m.color].hex : "#ff3b30";
    var fs = Math.max(12, Math.round(Math.min(W, H) / 38));
    var pad = Math.max(6, Math.round(fs * 0.5));
    var lineH = Math.round(fs * 1.28);
    var maxTextW = Math.max(W * 0.2, Math.min(W * 0.42, fs * 16));
    ctx.save();
    ctx.font = "700 " + fs + "px system-ui, -apple-system, Segoe UI, Arial, sans-serif";
    ctx.textBaseline = "top";
    var words = text.split(/\s+/), lines = [], cur = "";
    words.forEach(function (w) {
      var test = cur ? cur + " " + w : w;
      if (ctx.measureText(test).width > maxTextW && cur) { lines.push(cur); cur = w; }
      else cur = test;
    });
    if (cur) lines.push(cur);
    if (lines.length > 4) {
      lines = lines.slice(0, 4);
      lines[3] = lines[3].replace(/\s*\S*$/, "") + "...";
    }
    var boxW = 0;
    lines.forEach(function (l) { boxW = Math.max(boxW, ctx.measureText(l).width); });
    boxW += pad * 2;
    var boxH = lines.length * lineH + pad * 2;
    var bx = Math.max(4, Math.min(W - boxW - 4, Math.min(m.x0, m.x1) * W));
    var by = Math.min(m.y0, m.y1) * H - boxH - lw * 1.5;
    if (by < 4) by = Math.min(H - boxH - 4, Math.max(m.y0, m.y1) * H + lw * 1.5);
    by = Math.max(4, Math.min(H - boxH - 4, by));
    ctx.fillStyle = "rgba(12,14,18,0.88)";
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(2, Math.round(lw * 0.35));
    ctx.strokeRect(bx + 1, by + 1, boxW - 2, boxH - 2);
    ctx.fillStyle = "#ffffff";
    lines.forEach(function (l, i) { ctx.fillText(l, bx + pad, by + pad + i * lineH); });
    ctx.restore();
  }

  function drawMarksOn(ctx, W, H, marks, draft, withNotes) {
    var lw = markupLineWidth(W, H);
    var list = marks || [];
    for (var i = 0; i < list.length; i++) drawMarkShape(ctx, W, H, list[i], lw);
    if (draft) drawMarkShape(ctx, W, H, draft, lw);
    if (withNotes) {
      for (var n = 0; n < list.length; n++) drawMarkNote(ctx, W, H, list[n], lw);
    }
  }

  /*
   * Notes are drawn on the overlay canvas above the map. The Notes layer eye
   * controls visibility. The Markup button only turns the drawing tool on or off.
   */
  function renderMarkup(run) {
    if (!run || !run.overlay || !run.map || !state.tileSize) return;
    var W = run.map.width * state.tileSize, H = run.map.height * state.tileSize;
    if (run.tmx) { W = run.canvas.width; H = run.canvas.height; }
    if (!W || !H) return;
    var ov = run.overlay;
    if (ov.width !== W || ov.height !== H) { ov.width = W; ov.height = H; }
    var ctx = ov.getContext("2d");
    ctx.clearRect(0, 0, W, H);
    var showNotes = state.notesVisible !== false;
    if (run.canvasBox) {
      run.canvasBox.classList.toggle("is-markup-on", !!state.markup.on);
      run.canvasBox.classList.toggle("is-notes-visible", showNotes);
      run.canvasBox.classList.toggle("is-notes-hidden", !showNotes);
    }
    if (!showNotes) return;
    if ((run.marks && run.marks.length) || run.markupDraft) {
      drawMarksOn(ctx, W, H, run.marks || [], run.markupDraft, false);
    }
  }

  function renderAllMarkup() {
    if (!state.markup) return;
    state.runs.forEach(function (run) { renderMarkup(run); });
  }

  function activeMarkupRun() {
    var i = state.markup && state.markup.activeRun ? state.markup.activeRun : 0;
    if (i < 0 || i >= state.runs.length) i = 0;
    return state.runs[i] || null;
  }

  function markupShapeLabel(shape) {
    if (shape === "box") return "Rectangle";
    if (shape === "arrow") return "Arrow";
    return "Circle";
  }

  function markupJsonShape(shape) {
    if (shape === "box") return "rectangle";
    if (shape === "arrow") return "arrow";
    return "circle";
  }

  function renderMarkupList() {
    if (!markupListEl || !state.markup) return;
    markupListEl.innerHTML = "";
    var run = activeMarkupRun();
    var marks = run && run.marks ? run.marks : [];
    if (!marks.length) {
      var empty = document.createElement("p");
      empty.className = "markup-empty";
      empty.textContent = "No notes yet. Turn Markup on and drag on the map.";
      markupListEl.appendChild(empty);
      return;
    }
    marks.forEach(function (m, idx) {
      var row = document.createElement("div");
      row.className = "markup-item";
      row.setAttribute("data-mark-id", String(m.id));
      var sw = document.createElement("span");
      sw.className = "markup-swatch " + m.color;
      row.appendChild(sw);
      var lab = document.createElement("span");
      lab.className = "markup-item-label";
      lab.textContent = (idx + 1) + ". " + markupShapeLabel(m.shape) + " " + MARKUP_COLORS[m.color].meaning;
      row.appendChild(lab);
      var inp = document.createElement("input");
      inp.type = "text";
      inp.className = "markup-note-input";
      inp.setAttribute("data-mark-id", String(m.id));
      inp.maxLength = MAX_NOTE;
      inp.placeholder = "Note (optional), e.g. trees block path";
      inp.value = m.note || "";
      inp.setAttribute("aria-label", "Note for mark " + (idx + 1) + " (" + MARKUP_COLORS[m.color].meaning + ")");
      inp.addEventListener("input", function () {
        m.note = inp.value.slice(0, MAX_NOTE);
        saveMarkup();
      });
      row.appendChild(inp);
      markupListEl.appendChild(row);
    });
  }

  function updateMarkupUI() {
    if (!state.markup) return;
    var m = state.markup;
    if (markupToggleBtn) {
      markupToggleBtn.textContent = m.on ? "Markup: on" : "Markup: off";
      markupToggleBtn.setAttribute("aria-pressed", m.on ? "true" : "false");
      markupToggleBtn.classList.toggle("is-active", !!m.on);
    }
    markupShapeBtns.forEach(function (b) {
      var on = b.getAttribute("data-markup-shape") === m.shape;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    markupColorBtns.forEach(function (b) {
      var on = b.getAttribute("data-markup-color") === m.color;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    var run = activeMarkupRun();
    var count = run && run.marks ? run.marks.length : 0;
    var total = notesTotal();
    if (markupUndoBtn) markupUndoBtn.disabled = count === 0;
    if (markupClearBtn) markupClearBtn.disabled = total === 0;
    if (markupExportBtn) markupExportBtn.disabled = !run || !run.map;
    if (notesPngBtn) notesPngBtn.disabled = !run || !run.map;
    if (notesJsonBtn) notesJsonBtn.disabled = !run || !run.map;
    if (markupMarksTitle) {
      markupMarksTitle.textContent = state.tmx
        ? "Notes (" + total + ")"
        : (state.runs.length > 1 ? "Notes (Run " + ((m.activeRun || 0) + 1) + ")" : "Notes");
    }
    var showNotes = state.notesVisible !== false;
    state.runs.forEach(function (r) {
      if (r.canvasBox) {
        r.canvasBox.classList.toggle("is-markup-on", !!m.on);
        r.canvasBox.classList.toggle("is-notes-visible", showNotes);
        r.canvasBox.classList.toggle("is-notes-hidden", !showNotes);
      }
    });
    if (layersListEl) {
      var oldRow = layersListEl.querySelector(".notes-row");
      if (oldRow) layersListEl.replaceChild(makeNotesRow(), oldRow);
    }
  }

  function markupPoint(run, e) {
    var r = run.overlay.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) };
  }

  function focusNoteInput(id) {
    if (!markupListEl) return;
    var inp = markupListEl.querySelector('input[data-mark-id="' + id + '"]');
    if (inp) inp.focus();
  }

  function attachMarkupEvents(run) {
    var ov = run.overlay;
    if (!ov) return;
    ov.addEventListener("pointerdown", function (e) {
      if (!state.markup.on) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (!run.map) return;
      var p = markupPoint(run, e);
      if (!p) return;
      e.preventDefault();
      var idx = state.runs.indexOf(run);
      if (idx >= 0) state.markup.activeRun = idx;
      run.markupDraft = { color: state.markup.color, shape: state.markup.shape, x0: p.x, y0: p.y, x1: p.x, y1: p.y, note: "" };
      run.markupStart = { x: e.clientX, y: e.clientY, moved: false };
      try { ov.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      renderMarkup(run);
    });
    ov.addEventListener("pointermove", function (e) {
      if (!run.markupDraft) return;
      var p = markupPoint(run, e);
      if (!p) return;
      run.markupDraft.x1 = p.x; run.markupDraft.y1 = p.y;
      if (run.markupStart) {
        var dx = e.clientX - run.markupStart.x, dy = e.clientY - run.markupStart.y;
        if (dx * dx + dy * dy > 9) run.markupStart.moved = true;
      }
      renderMarkup(run);
    });
    function finishDraft(e, cancelled) {
      if (!run.markupDraft) return;
      var draft = run.markupDraft, st = run.markupStart;
      run.markupDraft = null; run.markupStart = null;
      if (!cancelled && st && st.moved && run.marks.length < MAX_MARKS) {
        var m = { color: draft.color, shape: draft.shape,
          x0: draft.x0, y0: draft.y0, x1: draft.x1, y1: draft.y1, note: "" };
        m.id = nextMarkId();
        run.marks.push(m);
        var idx = state.runs.indexOf(run);
        if (idx >= 0) state.markup.activeRun = idx;
        saveMarkup();
        renderMarkup(run);
        renderMarkupList();
        updateMarkupUI();
        focusNoteInput(m.id);
        setMessage(markupMessage, MARKUP_COLORS[m.color].name + " mark (" + MARKUP_COLORS[m.color].meaning + ") added on the Notes layer. Type a note if you want one.", "ok");
      } else {
        renderMarkup(run);
      }
    }
    ov.addEventListener("pointerup", function (e) { finishDraft(e, false); });
    ov.addEventListener("pointercancel", function (e) { finishDraft(e, true); });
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

  /* Full-colour map canvas for PNG export: every visible layer normal, no focus greying. */
  function normalMapCanvas(run) {
    if (!run || !run.map) return null;
    if (run.tmx) {
      var model = state.tmx, rt = state.tmxRuntime;
      var out = document.createElement("canvas");
      out.width = run.canvas.width; out.height = run.canvas.height;
      var octx = out.getContext("2d");
      octx.imageSmoothingEnabled = false;
      if (model && rt) {
        for (var di = 0; di < state.layerDefs.length; di++) {
          var def = state.layerDefs[di];
          if (!def.visible) continue;
          var data = run.layers[def.id];
          if (data) drawTmxTiles(octx, model, rt, data.gids, 0, 0, model.width, model.height, 0, 0);
        }
      }
      return out;
    }
    var ts = state.tileSize;
    if (!state.sheet || !state.sheet.data || !ts) {
      var copy = document.createElement("canvas");
      copy.width = run.canvas.width; copy.height = run.canvas.height;
      copy.getContext("2d").drawImage(run.canvas, 0, 0);
      return copy;
    }
    var w = run.map.width, h = run.map.height;
    var out2 = document.createElement("canvas");
    out2.width = w * ts; out2.height = h * ts;
    var ctx2 = out2.getContext("2d");
    var img = ctx2.createImageData(out2.width, out2.height);
    var tempRun = { map: run.map, layers: run.layers, pixels: new Uint32Array(img.data.buffer) };
    var compose = makeCellCompositor(tempRun, ts, state.cols, state.sheet, state.sheetW, true);
    for (var k = 0; k < w * h; k++) compose(k);
    ctx2.putImageData(img, 0, 0);
    return out2;
  }

  function safeFilePart(s) {
    return String(s == null ? "" : s).replace(/[^a-z0-9_-]+/gi, "_").replace(/^_+|_+$/g, "").slice(0, 32) || "map";
  }

  function notesExportBase(run) {
    var runNo = state.runs.indexOf(run) + 1;
    if (state.tmx) return "pixelsmith-" + safeFilePart(String(state.tmx.name || "map").replace(/\.tmx$/i, ""));
    return "pixelsmith-run" + runNo + "-" + safeFilePart(run.seed || "map");
  }

  function buildNotesJson(run) {
    var marks = (run && run.marks) || [];
    var mapInfo;
    if (state.tmx) {
      mapInfo = { name: state.tmx.name, width: run.map.width, height: run.map.height, tileWidth: state.tmx.tilewidth, tileHeight: state.tmx.tileheight };
    } else {
      mapInfo = { seed: run ? run.seed : "", width: run ? run.map.width : 0, height: run ? run.map.height : 0, tileSize: state.tileSize };
    }
    function r4(v) { return Math.round(Number(v) * 10000) / 10000; }
    return {
      version: 1,
      layer: "Notes",
      map: mapInfo,
      colors: { red: "REMOVE", yellow: "FIX", blue: "NEW FEATURE", green: "KEEP", orange: "ADD" },
      marks: marks.map(function (m, i) {
        return {
          index: i + 1,
          color: m.color,
          meaning: MARKUP_COLORS[m.color] ? MARKUP_COLORS[m.color].meaning : "",
          shape: markupJsonShape(m.shape),
          position: { x0: r4(m.x0), y0: r4(m.y0), x1: r4(m.x1), y1: r4(m.y1) },
          text: m.note || ""
        };
      })
    };
  }

  function canvasToPngBlob(canvas, done) {
    if (typeof canvas.toBlob === "function") { canvas.toBlob(done, "image/png"); return; }
    try {
      var bin = atob(canvas.toDataURL("image/png").split(",")[1]);
      var arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      done(new Blob([arr], { type: "image/png" }));
    } catch (err) { done(null); }
  }

  if (markupToggleBtn) {
    markupToggleBtn.addEventListener("click", function () {
      if (!state.markup) return;
      if (!state.runs.length) {
        setMessage(markupMessage, "Load a tileset first, then build a map to mark up.", "error");
        return;
      }
      state.markup.on = !state.markup.on;
      if (state.markup.on) state.notesVisible = true;
      state.runs.forEach(function (run) { run.markupDraft = null; run.markupStart = null; });
      saveMarkup();
      renderAllMarkup();
      renderLayersPanel();
      updateMarkupUI();
      setMessage(markupMessage, state.markup.on
        ? "Markup on. Pick a colour and shape, then drag on the map. Marks land on the Notes layer even while a map layer is selected."
        : "Markup off. Mark drawing is off and the map brush works again. Marks stay on the Notes layer.", "ok");
    });
  }
  markupShapeBtns.forEach(function (b) {
    b.addEventListener("click", function () {
      var shape = b.getAttribute("data-markup-shape");
      if (MARKUP_SHAPES.indexOf(shape) < 0) return;
      state.markup.shape = shape;
      saveMarkup();
      updateMarkupUI();
    });
  });
  markupColorBtns.forEach(function (b) {
    b.addEventListener("click", function () {
      var color = b.getAttribute("data-markup-color");
      if (MARKUP_COLOR_IDS.indexOf(color) < 0) return;
      state.markup.color = color;
      saveMarkup();
      updateMarkupUI();
      var c = MARKUP_COLORS[color];
      setMessage(markupMessage, c.name + " = " + c.meaning + " selected.", "ok");
    });
  });
  if (markupUndoBtn) {
    markupUndoBtn.addEventListener("click", function () {
      var run = activeMarkupRun();
      if (!run || !run.marks.length) return;
      run.marks.pop();
      saveMarkup();
      renderMarkup(run);
      renderMarkupList();
      updateMarkupUI();
      setMessage(markupMessage, "Undid the last note.", "ok");
    });
  }
  if (markupClearBtn) markupClearBtn.addEventListener("click", clearAllNotes);
  if (markupExportBtn) {
    markupExportBtn.addEventListener("click", function () {
      var run = activeMarkupRun();
      if (!run || !run.map || !run.canvas) {
        setMessage(markupMessage, "Build a map first, then export the marked PNG.", "error");
        return;
      }
      var W = run.canvas.width, H = run.canvas.height;
      if (!W || !H) {
        setMessage(markupMessage, "The map is not drawn yet. Try again.", "error");
        return;
      }
      var out = document.createElement("canvas");
      out.width = W; out.height = H;
      var ctx = out.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      /* Exports keep every layer in full colour, even when Focus layer greys the screen. */
      var normal = normalMapCanvas(run);
      if (normal) ctx.drawImage(normal, 0, 0);
      else ctx.drawImage(run.canvas, 0, 0);
      drawMarksOn(ctx, W, H, run.marks || [], null, true);
      var runNo = state.runs.indexOf(run) + 1;
      var name = "pixelsmith-run" + runNo + "-" + safeFilePart(run.seed || "map") + "-marked.png";
      canvasToPngBlob(out, function (blob) {
        if (!blob) {
          setMessage(markupMessage, "The browser could not make the marked PNG.", "error");
          return;
        }
        downloadBlob(blob, name);
        var count = (run.marks || []).length;
        setMessage(markupMessage, "Exported Run " + runNo + " as " + name + " with " + count + (count === 1 ? " mark" : " marks") + " and notes.", "ok");
      });
    });
  }

  /* Build 48: notes-only PNG. Transparent background, no map, shapes and note boxes only. */
  if (notesPngBtn) {
    notesPngBtn.addEventListener("click", function () {
      var run = activeMarkupRun();
      if (!run || !run.map) {
        setMessage(markupMessage, "Build a map first, then export the notes PNG.", "error");
        return;
      }
      var W, H;
      if (run.tmx) { W = run.canvas.width; H = run.canvas.height; }
      else { W = run.map.width * state.tileSize; H = run.map.height * state.tileSize; }
      if (!W || !H) {
        setMessage(markupMessage, "The map is not ready yet. Try again.", "error");
        return;
      }
      var out = document.createElement("canvas");
      out.width = W; out.height = H;
      var ctx = out.getContext("2d");
      ctx.clearRect(0, 0, W, H);
      var list = run.marks || [];
      drawMarksOn(ctx, W, H, list, null, true);
      var name = notesExportBase(run) + "-notes.png";
      canvasToPngBlob(out, function (blob) {
        if (!blob) {
          setMessage(markupMessage, "The browser could not make the notes PNG.", "error");
          return;
        }
        downloadBlob(blob, name);
        setMessage(markupMessage, "Exported " + name + ": Notes layer only, transparent background, " + list.length + (list.length === 1 ? " mark" : " marks") + " and notes. No map tiles.", "ok");
      });
    });
  }

  /* Build 48: notes-only JSON (colour, meaning, shape, position, text). */
  if (notesJsonBtn) {
    notesJsonBtn.addEventListener("click", function () {
      var run = activeMarkupRun();
      if (!run || !run.map) {
        setMessage(markupMessage, "Build a map first, then export the notes JSON.", "error");
        return;
      }
      var obj = buildNotesJson(run);
      var name = notesExportBase(run) + "-notes.json";
      var blob = new Blob([JSON.stringify(obj, null, 2) + "\n"], { type: "application/json" });
      downloadBlob(blob, name);
      setMessage(markupMessage, "Exported " + name + " with " + obj.marks.length + (obj.marks.length === 1 ? " mark" : " marks") + " (colour, meaning, shape, position, text).", "ok");
    });
  }

  /* ---------- Tiled .tmx open, draw, edit and export (build 48) ---------- */

  function tmxBaseName(p) {
    return String(p || "").replace(/\\/g, "/").split("/").pop();
  }

  function readFileText(file, done) {
    try {
      if (file && typeof file.text === "function") {
        file.text().then(function (t) { done(t); }, function () { done(null); });
        return;
      }
      var fr = new FileReader();
      fr.onload = function () { done(String(fr.result)); };
      fr.onerror = function () { done(null); };
      fr.readAsText(file);
    } catch (err) { done(null); }
  }

  function loadImageFromFile(file) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }

  function openTmxFiles(fileList) {
    if (!Tmx) {
      setMessage(messageEl, "Opening a .tmx is not ready. Reload the page.", "error");
      return;
    }
    var files = Array.prototype.slice.call(fileList || []);
    var tmxFile = null;
    for (var i = 0; i < files.length; i++) {
      if (/\.tmx$/i.test(files[i].name || "")) { tmxFile = files[i]; break; }
    }
    if (!tmxFile) {
      setMessage(messageEl, "No .tmx file in that pick. Pick the .tmx together with its .tsx and .png files.", "error");
      return;
    }
    readFileText(tmxFile, function (text) {
      if (text === null) {
        setMessage(messageEl, "Could not read the .tmx file.", "error");
        return;
      }
      var model;
      try { model = Tmx.parseTmx(text, tmxBaseName(tmxFile.name)); }
      catch (err) {
        setMessage(messageEl, "Could not open that .tmx: " + (err && err.message ? err.message : "bad XML") + ".", "error");
        return;
      }
      var aux = {};
      files.forEach(function (f) {
        if (f !== tmxFile) aux[tmxBaseName(f.name).toLowerCase()] = f;
      });
      var missing = [];
      var runtime = { tilesets: [], missing: missing };
      var jobs = [];
      model.tilesets.forEach(function (t) {
        var entry = {
          firstgid: t.firstgid,
          name: t.name || tmxBaseName(t.source || ""),
          source: t.source || "",
          tilewidth: t.tilewidth,
          tileheight: t.tileheight,
          columns: t.columns,
          tilecount: t.tilecount,
          imageSource: t.imageSource,
          imageWidth: t.imageWidth,
          imageHeight: t.imageHeight,
          image: null
        };
        runtime.tilesets.push(entry);
        jobs.push(new Promise(function (resolve) {
          function finish() {
            if (!entry.columns && entry.image && entry.tilewidth) entry.columns = Math.floor(entry.image.naturalWidth / entry.tilewidth);
            if (!entry.tilecount && entry.columns && entry.image && entry.tileheight) entry.tilecount = entry.columns * Math.floor(entry.image.naturalHeight / entry.tileheight);
            if (!entry.columns) entry.columns = 1;
            resolve();
          }
          function withImage() {
            var imgName = tmxBaseName(entry.imageSource || "");
            if (!imgName) { missing.push((entry.name || entry.source || "tileset") + " (no image)"); finish(); return; }
            var imgFile = aux[imgName.toLowerCase()];
            if (!imgFile) { missing.push(imgName); finish(); return; }
            loadImageFromFile(imgFile).then(function (img) {
              if (!img) { missing.push(imgName); finish(); return; }
              entry.image = img;
              finish();
            });
          }
          if (t.external) {
            var tsxName = tmxBaseName(t.source || "");
            var tsxFile = aux[tsxName.toLowerCase()];
            if (!tsxFile) { missing.push(tsxName || "tileset.tsx"); finish(); return; }
            readFileText(tsxFile, function (tsxText) {
              if (tsxText === null) { missing.push(tsxName); finish(); return; }
              try {
                var ts = Tmx.parseTsx(tsxText);
                entry.name = ts.name || entry.name;
                entry.tilewidth = ts.tilewidth || entry.tilewidth;
                entry.tileheight = ts.tileheight || entry.tileheight;
                entry.columns = ts.columns || entry.columns;
                entry.tilecount = ts.tilecount || entry.tilecount;
                entry.imageSource = ts.imageSource || "";
                entry.imageWidth = ts.imageWidth;
                entry.imageHeight = ts.imageHeight;
              } catch (err) { missing.push(tsxName); finish(); return; }
              withImage();
            });
          } else {
            withImage();
          }
        }));
      });
      Promise.all(jobs).then(function () {
        enterTmxMode(model, runtime);
      });
    });
  }

  function exitTmxMode() {
    if (!state.tmx) return;
    state.tmx = null;
    state.tmxRuntime = null;
    state.tmxPaint = null;
    if (mapSection) mapSection.classList.remove("is-tmx");
    var tsEl = document.getElementById("tmx-tilesets");
    if (tsEl) { tsEl.hidden = true; tsEl.innerHTML = ""; }
    var addBtn = document.getElementById("layer-add");
    if (addBtn) addBtn.hidden = false;
    if (notesPngBtn) notesPngBtn.hidden = false;
  }

  function enterTmxMode(model, runtime) {
    state.tmx = model;
    state.tmxRuntime = runtime;
    state.tmxPaint = null;
    state.image = null;
    state.fileBytes = null;
    state.sort = null;
    state.sheet = null;
    state.sheetSrc = null;
    state.tileSize = model.tilewidth || 32;
    state.cols = 0;
    state.rows = 0;
    state.photo = null;
    state.photoActive = false;
    if (photoPanel) photoPanel.hidden = true;
    if (photoSide) photoSide.hidden = true;
    state.markup.on = false;
    state.markup.sig = "tmx:" + model.name;
    state.runs = [];
    state.runCount = 0;
    if (runsGrid) runsGrid.innerHTML = "";
    state.notesKey = "";
    state.notesVisible = true;
    state.layerDefs = [];
    model.layers.forEach(function (L) {
      if (L.kind !== "tile") return;
      state.layerDefs.push({ id: "tmx-" + L.id + "-" + state.layerDefs.length, name: L.name, role: "", visible: L.visible, tmxId: L.id });
    });
    state.activeLayerId = state.layerDefs.length ? state.layerDefs[0].id : "";
    state.layerSeq = 5;
    state.paintTile = -1;
    state.paintPick = false;
    mapSection.hidden = false;
    mapSection.classList.add("is-tmx");
    var addBtn = document.getElementById("layer-add");
    if (addBtn) addBtn.hidden = true;
    drawTmxMaps();
    var msg = "Opened " + model.name + ": " + model.width + " x " + model.height + " tiles, " + model.tilewidth + " px tiles, " +
      state.layerDefs.length + " tile layer" + (state.layerDefs.length === 1 ? "" : "s") + ", " +
      model.tilesets.length + " tileset" + (model.tilesets.length === 1 ? "" : "s") + ".";
    if (runtime.missing.length) {
      msg += " Missing files: " + runtime.missing.join(", ") + ". What loaded is shown; tiles from missing files are blank.";
      setMessage(mapMessage, msg, "error");
    } else {
      setMessage(mapMessage, msg, "ok");
    }
    var objCount = model.layers.filter(function (L) { return L.kind === "object"; }).length;
    mapNote.textContent = objCount
      ? objCount + " object layer" + (objCount === 1 ? "" : "s") + " kept as " + (objCount === 1 ? "it is" : "they are") + ". Notes never go in the map file."
      : "Notes never go in the map file.";
    setMessage(messageEl, "");
  }

  function tmxDefForLayer(tmxId) {
    if (!state.layerDefs) return null;
    for (var i = 0; i < state.layerDefs.length; i++) {
      if (state.layerDefs[i].tmxId === tmxId) return state.layerDefs[i];
    }
    return null;
  }

  function ensureTmxRun() {
    var model = state.tmx;
    if (state.runs.length === 1 && state.runs[0] && state.runs[0].tmx && state.runs[0].tmxModel === model) return state.runs[0];
    runsGrid.innerHTML = "";
    state.runs = [];
    var panel = document.createElement("div");
    panel.className = "run";
    var head = document.createElement("div");
    head.className = "run-head";
    var title = document.createElement("span");
    title.className = "run-title";
    title.textContent = "Map: " + model.name;
    head.appendChild(title);
    var editedTag = document.createElement("span");
    editedTag.className = "run-edited";
    editedTag.textContent = "edited";
    editedTag.hidden = true;
    head.appendChild(editedTag);
    var spacer = document.createElement("span");
    spacer.className = "run-spacer";
    head.appendChild(spacer);
    var undoBtn = document.createElement("button");
    undoBtn.type = "button"; undoBtn.className = "run-btn"; undoBtn.setAttribute("data-act", "undo"); undoBtn.textContent = "Undo"; undoBtn.disabled = true;
    head.appendChild(undoBtn);
    var redoBtn = document.createElement("button");
    redoBtn.type = "button"; redoBtn.className = "run-btn"; redoBtn.setAttribute("data-act", "redo"); redoBtn.textContent = "Redo"; redoBtn.disabled = true;
    head.appendChild(redoBtn);
    var exportBtn = document.createElement("button");
    exportBtn.type = "button"; exportBtn.className = "run-btn"; exportBtn.setAttribute("data-act", "export"); exportBtn.textContent = "Export .tmx";
    exportBtn.title = "Export this Tiled map as one .tmx file";
    head.appendChild(exportBtn);
    var wrap = document.createElement("div");
    wrap.className = "run-canvas-wrap";
    var canvasBox = document.createElement("div");
    canvasBox.className = "run-canvas-box";
    var canvas = document.createElement("canvas");
    canvas.setAttribute("aria-label", "Tiled map " + model.name + ". Pick a layer and paint or erase cells.");
    canvasBox.appendChild(canvas);
    var overlay = document.createElement("canvas");
    overlay.className = "markup-canvas";
    overlay.setAttribute("aria-label", "Notes layer for " + model.name);
    canvasBox.appendChild(overlay);
    wrap.appendChild(canvasBox);
    panel.appendChild(head);
    panel.appendChild(wrap);
    runsGrid.appendChild(panel);
    var run = {
      tmx: true, tmxModel: model, seed: model.name,
      map: { width: model.width, height: model.height, seed: model.name },
      canvas: canvas, panel: panel, seedLabel: null, editedTag: editedTag, undoBtn: undoBtn, redoBtn: redoBtn, exportBtn: exportBtn,
      selBox: null, sel: null, drag: null,
      overlay: overlay, canvasBox: canvasBox, marks: [], markupDraft: null, markupStart: null,
      layers: {}, layerMeta: {}, stroke: null, undoStack: [], redoStack: []
    };
    state.layerDefs.forEach(function (def) {
      var L = null;
      for (var i = 0; i < model.layers.length; i++) {
        if (model.layers[i].kind === "tile" && model.layers[i].id === def.tmxId) { L = model.layers[i]; break; }
      }
      if (!L) return;
      run.layers[def.id] = { gids: new Uint32Array(L.gids) };
      run.layerMeta[def.id] = { layer: L, dirty: false };
    });
    bindRunClick(undoBtn, run, undoRunTmx);
    bindRunClick(redoBtn, run, redoRunTmx);
    bindRunClick(exportBtn, run, exportTmxRun);
    attachTmxBrush(run);
    attachMarkupEvents(run);
    state.runs.push(run);
    state.runCount = 1;
    state.markup.activeRun = 0;
    canvas.width = model.width * (model.tilewidth || 32);
    canvas.height = model.height * (model.tileheight || 32);
    ensureNotesLoaded();
    updateRunHeadTmx(run);
    renderMarkup(run);
    return run;
  }

  function drawTmxMaps() {
    if (!state.tmx || mapSection.hidden) return;
    var run = ensureTmxRun();
    drawTmxRun(run);
    renderTmxLayersPanel();
    renderAllMarkup();
    renderMarkupList();
    updateMarkupUI();
    layoutMaps();
  }

  function drawTmxTiles(ctx, model, rt, gids, x0, y0, x1, y1, offX, offY) {
    var tw = model.tilewidth, th = model.tileheight, W = model.width;
    for (var y = y0; y < y1; y++) {
      for (var x = x0; x < x1; x++) {
        var gid = gids[y * W + x];
        if (!gid) continue;
        var ref = Tmx.tileRef(model, gid);
        if (!ref) continue;
        var rts = rt.tilesets[model.tilesets.indexOf(ref.tileset)];
        if (!rts || !rts.image || !rts.columns) continue;
        var sx = (ref.local % rts.columns) * rts.tilewidth;
        var sy = Math.floor(ref.local / rts.columns) * rts.tileheight;
        if (sx + rts.tilewidth > rts.image.naturalWidth || sy + rts.tileheight > rts.image.naturalHeight) continue;
        ctx.save();
        ctx.translate(offX + x * tw + tw / 2, offY + y * th + th / 2);
        if (ref.flipD) ctx.transform(0, 1, 1, 0, 0, 0);
        if (ref.flipH) ctx.scale(-1, 1);
        if (ref.flipV) ctx.scale(1, -1);
        try { ctx.drawImage(rts.image, sx, sy, rts.tilewidth, rts.tileheight, -tw / 2, -th / 2, tw, th); } catch (err) { /* skip bad tile */ }
        ctx.restore();
      }
    }
  }

  /* Draw the Tiled map: all visible layers bottom to top. Other layers are
   * greyed on screen when Focus layer is on; exports never use this drawing. */
  function drawTmxRun(run, cells) {
    if (!run || !run.tmx || !state.tmx) return;
    var model = state.tmx, rt = state.tmxRuntime;
    if (!rt) return;
    var tw = model.tilewidth, th = model.tileheight;
    var cw = model.width * tw, ch = model.height * th;
    if (run.canvas.width !== cw || run.canvas.height !== ch) {
      run.canvas.width = cw;
      run.canvas.height = ch;
    }
    var ctx = run.canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    var x0 = 0, y0 = 0, x1 = model.width, y1 = model.height;
    if (cells && cells.length) {
      x0 = model.width; y0 = model.height; x1 = -1; y1 = -1;
      for (var c = 0; c < cells.length; c++) {
        var k = cells[c];
        if (k < 0 || k >= model.width * model.height) continue;
        var cx = k % model.width, cy = Math.floor(k / model.width);
        if (cx < x0) x0 = cx;
        if (cx > x1) x1 = cx;
        if (cy < y0) y0 = cy;
        if (cy > y1) y1 = cy;
      }
      if (x1 < 0) return;
      x1 += 1; y1 += 1;
    }
    var rx = x0 * tw, ry = y0 * th, rw = (x1 - x0) * tw, rh = (y1 - y0) * th;
    ctx.clearRect(rx, ry, rw, rh);
    var focusOn = !!(state.focusLayer && state.activeLayerId && state.layerDefs.length > 1);
    var tmp = run._tmxTmp || (run._tmxTmp = document.createElement("canvas"));
    for (var di = 0; di < state.layerDefs.length; di++) {
      var def = state.layerDefs[di];
      if (!def.visible) continue;
      var data = run.layers[def.id];
      if (!data) continue;
      var grey = focusOn && def.id !== state.activeLayerId;
      if (!grey) {
        drawTmxTiles(ctx, model, rt, data.gids, x0, y0, x1, y1, 0, 0);
        continue;
      }
      tmp.width = rw;
      tmp.height = rh;
      var tctx = tmp.getContext("2d");
      tctx.imageSmoothingEnabled = false;
      tctx.clearRect(0, 0, rw, rh);
      drawTmxTiles(tctx, model, rt, data.gids, x0, y0, x1, y1, rx, ry);
      var img = tctx.getImageData(0, 0, rw, rh);
      var d = img.data;
      for (var p = 0; p < d.length; p += 4) {
        var a = d[p + 3];
        if (!a) continue;
        var luma = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
        d[p] = Math.round(d[p] + (luma - d[p]) * 0.45);
        d[p + 1] = Math.round(d[p + 1] + (luma - d[p + 1]) * 0.45);
        d[p + 2] = Math.round(d[p + 2] + (luma - d[p + 2]) * 0.45);
        d[p + 3] = Math.round(a * 0.82);
      }
      tctx.putImageData(img, 0, 0);
      ctx.drawImage(tmp, rx, ry);
    }
    if (run.tmxModel && run.tmxModel.layers) renderMarkup(run);
  }

  function updateRunHeadTmx(run) {
    var edited = run.undoStack.length > 0;
    if (run.editedTag) run.editedTag.hidden = !edited;
    if (run.undoBtn) run.undoBtn.disabled = run.undoStack.length === 0;
    if (run.redoBtn) run.redoBtn.disabled = run.redoStack.length === 0;
    if (run.panel) run.panel.classList.toggle("is-edited", edited);
  }

  function paintTmxLine(run, from, to, def, gid) {
    var w = run.map.width, h = run.map.height;
    var data = run.layers[def.id];
    if (!data) return;
    var stroke = run.stroke;
    var changed = [];
    var x0 = from.cx, y0 = from.cy, x1 = to.cx, y1 = to.cy;
    var dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    var sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    var err = dx - dy;
    var target = gid >>> 0;
    while (true) {
      var cells = brushCells(x0, y0, w, h);
      for (var i = 0; i < cells.length; i++) {
        var k = cells[i];
        if (data.gids[k] === target) continue;
        if (stroke && !(k in stroke.before)) {
          stroke.before[k] = data.gids[k];
          stroke.cells.push(k);
        }
        data.gids[k] = target;
        changed.push(k);
      }
      if (x0 === x1 && y0 === y1) break;
      var e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
    }
    if (changed.length) {
      if (run.layerMeta[def.id]) run.layerMeta[def.id].dirty = true;
      drawTmxRun(run, changed);
      var cnt = new Set(changed).size;
      if (target === 0) setLayerNote("Erased " + cnt + " cell" + (cnt === 1 ? "" : "s") + " on layer " + def.name + ".", "ok");
      else setLayerNote("Painted gid " + target + " on " + cnt + " cell" + (cnt === 1 ? "" : "s") + " of layer " + def.name + ".", "ok");
    }
  }

  function attachTmxBrush(run) {
    run.canvas.addEventListener("pointerdown", function (e) {
      if (state.mapTool === "box") return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (!run.map) return;
      var cell = cellFromRunEvent(run, e, false);
      if (!cell) return;
      e.preventDefault();
      var def = activeLayerDef();
      if (!def) return;
      if (!def.visible) {
        setLayerNote("Layer " + def.name + " is hidden. Show it to draw on it.", "error");
        return;
      }
      var tool = state.brush.tool, gid;
      if (tool === "dirt" || tool === "grass") {
        setLayerNote("Dirt and Grass are for seed maps. Pick Tile or Eraser for a Tiled map.", "error");
        return;
      }
      if (tool === "eraser") gid = 0;
      else if (tool === "tile") {
        if (!state.tmxPaint) {
          setLayerNote("No paint tile chosen. Click a tile in the Tilesets list in the Layers panel.", "error");
          return;
        }
        gid = state.tmxPaint.gid;
      } else return;
      run.stroke = { type: "tmxpaint", layerId: def.id, gid: gid >>> 0, cells: [], before: {}, after: {}, last: cell };
      try { run.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      paintTmxLine(run, cell, cell, def, gid);
    });
    run.canvas.addEventListener("pointermove", function (e) {
      if (!run.stroke) return;
      var cell = cellFromRunEvent(run, e, true);
      if (!cell) return;
      var def = getLayerDef(run.stroke.layerId);
      if (!def) return;
      paintTmxLine(run, run.stroke.last, cell, def, run.stroke.gid);
      run.stroke.last = cell;
    });
    function finishStroke() {
      if (!run.stroke) return;
      var stroke = run.stroke;
      run.stroke = null;
      if (!stroke.cells.length) return;
      var data = run.layers[stroke.layerId];
      if (!data) return;
      for (var i = 0; i < stroke.cells.length; i++) {
        var k = stroke.cells[i];
        stroke.after[k] = data.gids[k];
      }
      run.undoStack.push(stroke);
      if (run.undoStack.length > MAX_UNDO) run.undoStack.shift();
      run.redoStack = [];
      updateRunHeadTmx(run);
      updateEditNote();
    }
    run.canvas.addEventListener("pointerup", finishStroke);
    run.canvas.addEventListener("pointercancel", finishStroke);
  }

  function applyTmxStroke(run, stroke, values) {
    var data = run.layers[stroke.layerId];
    if (!data) return;
    var changed = [];
    for (var i = 0; i < stroke.cells.length; i++) {
      var k = stroke.cells[i];
      var v = values[k];
      if (data.gids[k] === v) continue;
      data.gids[k] = v;
      changed.push(k);
    }
    if (changed.length) {
      if (run.layerMeta[stroke.layerId]) run.layerMeta[stroke.layerId].dirty = true;
      drawTmxRun(run, changed);
    }
  }

  function undoRunTmx(run) {
    if (!run.undoStack.length) return;
    var entry = run.undoStack.pop();
    applyTmxStroke(run, entry, entry.before);
    run.redoStack.push(entry);
    updateRunHeadTmx(run);
    updateEditNote();
  }

  function redoRunTmx(run) {
    if (!run.redoStack.length) return;
    var entry = run.redoStack.pop();
    applyTmxStroke(run, entry, entry.after);
    run.undoStack.push(entry);
    updateRunHeadTmx(run);
    updateEditNote();
  }

  function exportTmxRun(run) {
    if (!state.tmx || !Tmx) return;
    var model = state.tmx;
    var hidden = {}, shown = {};
    state.layerDefs.forEach(function (def) {
      var L = null;
      for (var i = 0; i < model.layers.length; i++) {
        if (model.layers[i].kind === "tile" && model.layers[i].id === def.tmxId) { L = model.layers[i]; break; }
      }
      if (!L) return;
      if (!def.visible) hidden[L.id] = true;
      else shown[L.id] = true;
      var data = run.layers[def.id];
      if (data) {
        L.gids = new Uint32Array(data.gids);
        L.dirty = !!(run.layerMeta[def.id] && run.layerMeta[def.id].dirty);
      }
    });
    var res;
    try {
      res = Tmx.exportTmx(model, { hidden: hidden, shown: shown });
    } catch (err) {
      setMessage(mapMessage, "Export failed: " + (err && err.message ? err.message : "unknown error") + ".", "error");
      return;
    }
    downloadBlob(new Blob([res.text], { type: "application/xml" }), model.name);
    var editedCount = 0;
    state.layerDefs.forEach(function (def) { if (run.layerMeta[def.id] && run.layerMeta[def.id].dirty) editedCount++; });
    setMessage(mapMessage, "Exported " + model.name + " as one .tmx: " + state.layerDefs.length + " tile layers, " + model.tilesets.length + " tilesets, object layers and unknown attributes kept. " +
      (res.encodedLayers ? res.encodedLayers + " edited layer" + (res.encodedLayers === 1 ? "" : "s") + " written back; " : "") +
      "untouched layers kept byte-for-byte. Notes are not in the map.", "ok");
  }

  function renderTmxLayersPanel() {
    if (!layersListEl || !state.tmx) return;
    if (layersHelpEl) layersHelpEl.textContent = LAYERS_HELP_TMX;
    layersListEl.innerHTML = "";
    var model = state.tmx;
    for (var i = model.layers.length - 1; i >= 0; i--) {
      var L = model.layers[i];
      if (L.kind === "tile") {
        var def0 = tmxDefForLayer(L.id);
        if (!def0) continue;
        (function (def, L) {
        var row = document.createElement("div");
        row.className = "layer-row" + (def.id === state.activeLayerId ? " is-active" : "") + (!def.visible ? " is-hidden" : "");
        row.setAttribute("data-layer-id", def.id);
        row.setAttribute("role", "listitem");
        var eye = document.createElement("button");
        eye.type = "button";
        eye.className = "layer-eye";
        eye.textContent = def.visible ? "On" : "Off";
        eye.setAttribute("aria-pressed", def.visible ? "true" : "false");
        eye.setAttribute("aria-label", (def.visible ? "Hide" : "Show") + " layer " + def.name);
        eye.title = def.visible ? "Layer is shown. Click to hide." : "Layer is hidden. Click to show.";
        eye.addEventListener("click", function (e) { e.stopPropagation(); toggleLayerVisible(def.id); });
        row.appendChild(eye);
        var name = document.createElement("span");
        name.className = "layer-name layer-name-static";
        name.textContent = L.name;
        name.title = "Tiled layer id " + L.id + " (click to draw on it)";
        row.appendChild(name);
        var tag = document.createElement("span");
        tag.className = "layer-active-tag";
        tag.textContent = "Drawing";
        if (def.id !== state.activeLayerId) tag.hidden = true;
        row.appendChild(tag);
        var ttag = document.createElement("span");
        ttag.className = "layer-tiled-tag";
        ttag.textContent = "Tiled layer";
        row.appendChild(ttag);
        row.addEventListener("click", function () { setActiveLayer(def.id); });
        layersListEl.appendChild(row);
        })(def0, L);
      } else {
        var orow = document.createElement("div");
        orow.className = "layer-row is-object";
        orow.setAttribute("role", "listitem");
        var oeye = document.createElement("span");
        oeye.className = "layer-eye";
        oeye.textContent = L.visible ? "On" : "Off";
        orow.appendChild(oeye);
        var oname = document.createElement("span");
        oname.className = "layer-name layer-name-static";
        oname.textContent = L.name;
        orow.appendChild(oname);
        var otag = document.createElement("span");
        otag.className = "layer-tiled-tag";
        otag.textContent = (L.kind === "object" ? "Object layer" : L.kind) + " - kept as is";
        orow.appendChild(otag);
        layersListEl.appendChild(orow);
      }
    }
    layersListEl.insertBefore(makeNotesRow(), layersListEl.firstChild);
    renderTmxTilesets();
    renderPaintTileUI();
  }

  function renderTmxTilesets() {
    var el = document.getElementById("tmx-tilesets");
    if (!el) return;
    if (!state.tmx || !state.tmxRuntime) { el.hidden = true; el.innerHTML = ""; return; }
    el.hidden = false;
    el.innerHTML = "";
    var title = document.createElement("div");
    title.className = "tmx-tilesets-title";
    title.textContent = "Tilesets - click a tile to choose the paint tile";
    el.appendChild(title);
    var rt = state.tmxRuntime;
    rt.tilesets.forEach(function (rts, ti) {
      var box = document.createElement("div");
      box.className = "tmx-tileset" + (rts.image ? "" : " is-missing");
      box.setAttribute("data-tileset-index", String(ti));
      var head = document.createElement("div");
      head.className = "tmx-tileset-head";
      var strong = document.createElement("strong");
      strong.textContent = rts.name || ("Tileset " + (ti + 1));
      head.appendChild(strong);
      head.appendChild(document.createTextNode(
        " firstgid " + rts.firstgid + (rts.source ? " - " + rts.source : "") +
        (rts.image ? "" : " - image missing, tiles blank")));
      box.appendChild(head);
      if (rts.image) {
        var strip = document.createElement("div");
        strip.className = "tmx-tile-strip";
        var cols = rts.columns || Math.floor(rts.image.naturalWidth / rts.tilewidth) || 1;
        var maxTiles = Math.min(rts.tilecount || 0, 64);
        for (var local = 0; local < maxTiles; local++) {
          (function (local) {
            var b = document.createElement("button");
            b.type = "button";
            b.className = "tmx-tile-btn" + (state.tmxPaint && state.tmxPaint.ti === ti && state.tmxPaint.local === local ? " is-active" : "");
            b.setAttribute("data-tmx-tile", ti + ":" + local);
            b.title = rts.name + " tile " + local + " (gid " + (rts.firstgid + local) + ")";
            b.setAttribute("aria-label", "Paint with " + rts.name + " tile " + local);
            var c = document.createElement("canvas");
            c.width = 24;
            c.height = 24;
            var cx = c.getContext("2d");
            cx.imageSmoothingEnabled = false;
            try {
              cx.drawImage(rts.image, (local % cols) * rts.tilewidth, Math.floor(local / cols) * rts.tileheight, rts.tilewidth, rts.tileheight, 0, 0, 24, 24);
            } catch (err) { /* skip bad swatch */ }
            b.appendChild(c);
            b.addEventListener("click", function (ev) { ev.stopPropagation(); chooseTmxPaint(ti, local); });
            strip.appendChild(b);
          })(local);
        }
        box.appendChild(strip);
        if ((rts.tilecount || 0) > maxTiles) {
          var more = document.createElement("div");
          more.className = "tmx-tileset-head";
          more.textContent = "+" + ((rts.tilecount || 0) - maxTiles) + " more tiles in this tileset.";
          box.appendChild(more);
        }
      }
      el.appendChild(box);
    });
  }

  function chooseTmxPaint(ti, local) {
    var rt = state.tmxRuntime;
    if (!rt || !rt.tilesets[ti]) return;
    var rts = rt.tilesets[ti];
    state.tmxPaint = { ti: ti, local: local, gid: (rts.firstgid + local) >>> 0 };
    setBrushTool("tile");
    setMapTool("brush");
    renderTmxTilesets();
    renderPaintTileUI();
    var def = activeLayerDef();
    if (def && !def.visible) {
      setLayerNote("Paint tile: " + rts.name + " tile " + local + " (gid " + state.tmxPaint.gid + "). Layer " + def.name + " is hidden. Show it first.", "error");
    } else {
      setLayerNote("Paint tile: " + rts.name + " tile " + local + " (gid " + state.tmxPaint.gid + "). Drag on the map to draw it on layer " + (def ? def.name : "?") + ".", "ok");
    }
  }

  /* ---------- Sprite tab (spriteui.js) ---------- */

  if (window.PixelSmithSpriteUI) {
    window.PixelSmithSpriteUI.init({
      detectTileSize: Sort.detectTileSize,
      fallbackTileSize: Sort.fallbackTileSize
    });
  }

  var resizeTimer = 0;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      layoutMaps();
      renderLabelSheet();
      renderTilePicker();
      renderLabelBoxes();
    }, 100);
  });
})();
