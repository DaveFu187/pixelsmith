/*
 * PixelSmith sheet cutter and packer core. No DOM here, so Node can test it.
 *
 * findPieces: split one PNG on a transparent background into separate
 *             pictures by their 8-connected solid pixel groups, then trim each.
 * trimPiece:  take the bounding box of all solid pixels in one PNG.
 * packSheet:  lay pieces out in a grid on one new sheet, with even square
 *             cells, padding around the sheet, a gap between cells, an order
 *             choice, and a skip list for pieces too big for the cell.
 */
(function (root) {
  "use strict";

  function copyPixel(data, di, src, si) {
    data[di] = src[si];
    data[di + 1] = src[si + 1];
    data[di + 2] = src[si + 2];
    data[di + 3] = src[si + 3];
  }

  /*
   * Find separate pictures in one image. A picture is a group of pixels with
   * alpha > 0 that touch by a side or a corner (8-connected). Each piece is
   * trimmed to its own bounding box; pixels of other pieces inside that box
   * stay transparent. Returned in scan order (top to bottom, then left to right).
   * Each piece: { x, y, w, h, pixels } where x/y are the spot on the source image.
   */
  function findPieces(data, width, height) {
    var w = width | 0, h = height | 0;
    var pieces = [];
    if (w < 1 || h < 1 || !data) return pieces;
    var n = w * h;
    var seen = new Uint8Array(n);
    var stack = [];

    for (var start = 0; start < n; start++) {
      if (seen[start]) continue;
      if (data[start * 4 + 3] === 0) { seen[start] = 1; continue; }
      seen[start] = 1;
      stack.length = 0;
      stack.push(start);
      var comp = [];
      var minX = w, minY = h, maxX = -1, maxY = -1;

      while (stack.length) {
        var idx = stack.pop();
        comp.push(idx);
        var x = idx % w, y = (idx - x) / w;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        for (var oy = -1; oy <= 1; oy++) {
          var ny = y + oy;
          if (ny < 0 || ny >= h) continue;
          for (var ox = -1; ox <= 1; ox++) {
            if (ox === 0 && oy === 0) continue;
            var nx = x + ox;
            if (nx < 0 || nx >= w) continue;
            var ni = ny * w + nx;
            if (seen[ni]) continue;
            seen[ni] = 1;
            if (data[ni * 4 + 3] !== 0) stack.push(ni);
          }
        }
      }

      var pw = maxX - minX + 1, ph = maxY - minY + 1;
      var pixels = new Uint8ClampedArray(pw * ph * 4);
      for (var c = 0; c < comp.length; c++) {
        var ci = comp[c];
        var cx = ci % w, cy = (ci - cx) / w;
        var di = ((cy - minY) * pw + (cx - minX)) * 4;
        copyPixel(pixels, di, data, ci * 4);
      }
      pieces.push({ x: minX, y: minY, w: pw, h: ph, pixels: pixels });
    }
    return pieces;
  }

  /*
   * Trim one PNG to the bounding box of all pixels with alpha > 0, keeping
   * all pixels inside that box (including transparent holes). Returns null
   * when the image is fully transparent.
   */
  function trimPiece(data, width, height) {
    var w = width | 0, h = height | 0;
    if (w < 1 || h < 1 || !data) return null;
    var minX = w, minY = h, maxX = -1, maxY = -1;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] === 0) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (maxX < 0) return null;
    var pw = maxX - minX + 1, ph = maxY - minY + 1;
    var pixels = new Uint8ClampedArray(pw * ph * 4);
    for (var py = 0; py < ph; py++) {
      for (var px = 0; px < pw; px++) {
        var si = ((minY + py) * w + (minX + px)) * 4;
        var di = (py * pw + px) * 4;
        copyPixel(pixels, di, data, si);
      }
    }
    return { x: minX, y: minY, w: pw, h: ph, pixels: pixels };
  }

  /*
   * Lay pieces out on one new sheet.
   * pieces: [{ name, w, h, pixels }]
   * opts: { cellSize (0/blank = auto from the biggest piece), padding, gap,
   *         columns (0/blank = roughly square grid), order "row" | "big" }
   *
   * Every cell is a square of cellSize x cellSize pixels. padding is empty
   * space around the sheet; gap is empty space between cells. A piece sits at
   * the top-left of its cell. Pieces bigger than the cell in width or height
   * are skipped (listed in skipped) and never resized.
   *
   * Returns {
   *   width, height, cellSize, autoCell, padding, gap, columns, rows,
   *   placed: [{ name, x, y, width, height }],
   *   skipped: [{ name, width, height }],
   *   pixels: Uint8ClampedArray of the new sheet,
   *   json: { width, height, cellSize, padding, gap, columns, rows, pieces }
   * }
   */
  function packSheet(pieces, opts) {
    opts = opts || {};
    var list = (pieces || []).slice();
    if (opts.order === "big") {
      list = list.map(function (p, i) { return { p: p, i: i }; }).sort(function (a, b) {
        var da = (b.p.w * b.p.h) - (a.p.w * a.p.h);
        if (da !== 0) return da;
        return a.i - b.i;
      }).map(function (x) { return x.p; });
    }

    var maxSide = 0;
    list.forEach(function (p) {
      if (!p || !p.pixels) return;
      var m = Math.max(p.w || 0, p.h || 0);
      if (m > maxSide) maxSide = m;
    });
    var req = (opts.cellSize === undefined || opts.cellSize === null || opts.cellSize === "") ? 0 : Math.floor(Number(opts.cellSize));
    var autoCell = !(req > 0);
    var cell = autoCell ? maxSide : req;
    var padding = Math.max(0, Math.floor(Number(opts.padding) || 0));
    var gap = Math.max(0, Math.floor(Number(opts.gap) || 0));

    var placedPieces = [], skipped = [];
    list.forEach(function (p) {
      if (!p || !p.pixels) return;
      var name = p.name || "";
      if (p.w > cell || p.h > cell) {
        skipped.push({ name: name, width: p.w, height: p.h });
        return;
      }
      placedPieces.push(p);
    });

    var n = placedPieces.length;
    var cols = Math.floor(Number(opts.columns) || 0);
    if (n) {
      if (cols < 1) cols = Math.ceil(Math.sqrt(n));
      if (cols > n) cols = n;
    } else {
      cols = 0;
    }
    var rows = n ? Math.ceil(n / cols) : 0;
    var width = n ? padding * 2 + cols * cell + (cols - 1) * gap : 0;
    var height = n ? padding * 2 + rows * cell + (rows - 1) * gap : 0;
    var pixels = new Uint8ClampedArray(width * height * 4);
    var placed = [];

    placedPieces.forEach(function (p, i) {
      var col = i % cols, row = Math.floor(i / cols);
      var x = padding + col * (cell + gap);
      var y = padding + row * (cell + gap);
      for (var py = 0; py < p.h; py++) {
        for (var px = 0; px < p.w; px++) {
          var si = (py * p.w + px) * 4;
          var di = ((y + py) * width + (x + px)) * 4;
          copyPixel(pixels, di, p.pixels, si);
        }
      }
      placed.push({ name: p.name || "", x: x, y: y, width: p.w, height: p.h });
    });

    var json = {
      width: width,
      height: height,
      cellSize: cell,
      padding: padding,
      gap: gap,
      columns: cols,
      rows: rows,
      pieces: placed
    };

    return {
      width: width,
      height: height,
      cellSize: cell,
      autoCell: autoCell,
      padding: padding,
      gap: gap,
      columns: cols,
      rows: rows,
      placed: placed,
      skipped: skipped,
      pixels: pixels,
      json: json
    };
  }

  var api = {
    findPieces: findPieces,
    trimPiece: trimPiece,
    packSheet: packSheet
  };

  root.PixelSmithSheetCut = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
