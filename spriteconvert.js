/*
 * PixelSmith photo / sketch to pixel sprite converter.
 * No DOM and no AI model. It shrinks blocks of pixels, snaps each pixel to a
 * palette colour, and cleans up with contrast, background removal and the
 * 1 pixel outline from spritecore.js.
 */
(function (root) {
  "use strict";

  var Core = root.PixelSmithSpriteCore || null;
  if (!Core && typeof require === "function") Core = require("./spritecore.js");

  /* Built-in 16 colour palette, used when no sheet colours and no recolour palette are loaded. */
  var DEFAULT_PALETTE = [
    { r: 0, g: 0, b: 0 },       { r: 29, g: 43, b: 83 },    { r: 126, g: 37, b: 83 },   { r: 0, g: 135, b: 81 },
    { r: 171, g: 82, b: 54 },   { r: 95, g: 87, b: 79 },    { r: 194, g: 195, b: 199 }, { r: 255, g: 241, b: 232 },
    { r: 255, g: 0, b: 77 },    { r: 255, g: 163, b: 0 },   { r: 255, g: 236, b: 39 },  { r: 0, g: 228, b: 54 },
    { r: 41, g: 173, b: 255 },  { r: 131, g: 118, b: 156 }, { r: 255, g: 119, b: 168 }, { r: 255, g: 204, b: 170 }
  ];

  var MIN_WIDTH = 16;
  var MAX_WIDTH = 128;
  var SKETCH_INK = 0.18;      // average ink weight in a block needed for an ink pixel
  var SKETCH_NEAR_WHITE = 10; // brightness within this of the paper counts as paper

  function clampByte(v) {
    v = Math.round(v);
    if (v < 0) return 0;
    if (v > 255) return 255;
    return v;
  }

  function lum(r, g, b) {
    return 0.299 * r + 0.587 * g + 0.114 * b;
  }

  function normPalette(palette) {
    var out = [], seen = {};
    if (!palette) return out;
    for (var i = 0; i < palette.length; i++) {
      var c = palette[i];
      if (!c) continue;
      var r = clampByte(Number(c.r) || 0), g = clampByte(Number(c.g) || 0), b = clampByte(Number(c.b) || 0);
      var key = (r << 16) | (g << 8) | b;
      if (seen[key]) continue;
      seen[key] = true;
      out.push({ r: r, g: g, b: b });
    }
    return out;
  }

  function nearestColor(r, g, b, pal) {
    var best = pal[0], bestD = Infinity;
    for (var i = 0; i < pal.length; i++) {
      var dr = r - pal[i].r, dg = g - pal[i].g, db = b - pal[i].b;
      var d = dr * dr + dg * dg + db * db;
      if (d < bestD) { bestD = d; best = pal[i]; }
    }
    return best;
  }

  /* Darkest palette colour by brightness. Ties keep the first colour in palette order. */
  function darkestColor(palette) {
    var pal = normPalette(palette);
    if (!pal.length) pal = normPalette(DEFAULT_PALETTE);
    var best = pal[0], bestL = lum(best.r, best.g, best.b);
    for (var i = 1; i < pal.length; i++) {
      var l = lum(pal[i].r, pal[i].g, pal[i].b);
      if (l < bestL) { bestL = l; best = pal[i]; }
    }
    return best;
  }

  /*
   * Contrast about the mean brightness of the opaque pixels, so a dark sketch,
   * a washed out photo and a light pencil sketch all spread out around their
   * own middle. amount is -100..100 (0 = no change, 100 = double the spread,
   * -100 = flat middle grey). Alpha is kept.
   */
  function applyContrast(data, amount) {
    var out = new Uint8ClampedArray(data);
    var a = Number(amount) || 0;
    if (a < -100) a = -100;
    if (a > 100) a = 100;
    if (a === 0) return out;
    var sum = 0, n = 0, i;
    for (i = 0; i + 3 < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      sum += lum(data[i], data[i + 1], data[i + 2]);
      n++;
    }
    var pivot = n ? sum / n : 128;
    var factor = 1 + a / 100;
    for (i = 0; i + 3 < out.length; i += 4) {
      if (out[i + 3] === 0) continue;
      out[i] = clampByte(pivot + (out[i] - pivot) * factor);
      out[i + 1] = clampByte(pivot + (out[i + 1] - pivot) * factor);
      out[i + 2] = clampByte(pivot + (out[i + 2] - pivot) * factor);
    }
    return out;
  }

  /* Clear every pixel whose straight RGB distance from color is tolerance or less. Returns a new array. */
  function removeBackground(data, width, height, color, tolerance) {
    var out = new Uint8ClampedArray(data);
    if (!color) return out;
    var tol = Number(tolerance);
    if (tolerance === undefined || tolerance === null || !isFinite(tol) || tol < 0) tol = 40;
    if (tol > 442) tol = 442;
    var t2 = tol * tol;
    var cr = clampByte(Number(color.r) || 0), cg = clampByte(Number(color.g) || 0), cb = clampByte(Number(color.b) || 0);
    var n = Math.min(out.length, (width | 0) * (height | 0) * 4);
    for (var i = 0; i + 3 < n; i += 4) {
      if (out[i + 3] === 0) continue;
      var dr = out[i] - cr, dg = out[i + 1] - cg, db = out[i + 2] - cb;
      if (dr * dr + dg * dg + db * db <= t2) {
        out[i] = 0; out[i + 1] = 0; out[i + 2] = 0; out[i + 3] = 0;
      }
    }
    return out;
  }

  function sampleColor(data, width, height, x, y) {
    x = Math.floor(x); y = Math.floor(y);
    if (!data || x < 0 || y < 0 || x >= width || y >= height) return null;
    var i = (y * width + x) * 4;
    return { r: data[i], g: data[i + 1], b: data[i + 2], a: data[i + 3] };
  }

  function outHeight(width, height, outWidth) {
    return Math.max(1, Math.round(outWidth * height / width));
  }

  /*
   * Photo shrink: average each block of source pixels. Transparent pixels add
   * no colour. A block that is mostly transparent becomes fully clear; other
   * blocks become opaque with the block average colour.
   */
  function shrinkAverage(data, sw, sh, ow, oh) {
    var out = new Uint8ClampedArray(ow * oh * 4);
    for (var oy = 0; oy < oh; oy++) {
      var y0 = Math.floor(oy * sh / oh);
      var y1 = Math.max(y0 + 1, Math.floor((oy + 1) * sh / oh));
      if (y1 > sh) y1 = sh;
      for (var ox = 0; ox < ow; ox++) {
        var x0 = Math.floor(ox * sw / ow);
        var x1 = Math.max(x0 + 1, Math.floor((ox + 1) * sw / ow));
        if (x1 > sw) x1 = sw;
        var sumR = 0, sumG = 0, sumB = 0, sumA = 0, count = 0;
        for (var sy = y0; sy < y1; sy++) {
          for (var sx = x0; sx < x1; sx++) {
            var i = (sy * sw + sx) * 4;
            var a = data[i + 3] / 255;
            sumA += a;
            if (a > 0) {
              sumR += data[i] * a;
              sumG += data[i + 1] * a;
              sumB += data[i + 2] * a;
            }
            count++;
          }
        }
        var oi = (oy * ow + ox) * 4;
        if (!count) continue;
        if (sumA / count < 0.5) continue; // mostly clear: leave 0, 0, 0, 0
        out[oi] = Math.round(sumR / sumA);
        out[oi + 1] = Math.round(sumG / sumA);
        out[oi + 2] = Math.round(sumB / sumA);
        out[oi + 3] = 255;
      }
    }
    return out;
  }

  /* Photo snap: every opaque pixel goes to the nearest palette colour. Clear pixels stay clear. */
  function snapToPalette(rgba, palette) {
    var pal = normPalette(palette);
    if (!pal.length) pal = normPalette(DEFAULT_PALETTE);
    var out = new Uint8ClampedArray(rgba);
    var cache = {};
    for (var i = 0; i + 3 < out.length; i += 4) {
      if (rgbAlpha(rgba, i) === 0) {
        out[i] = 0; out[i + 1] = 0; out[i + 2] = 0; out[i + 3] = 0;
        continue;
      }
      var r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      var key = (r << 16) | (g << 8) | b;
      var c = cache[key];
      if (!c) { c = nearestColor(r, g, b, pal); cache[key] = c; }
      out[i] = c.r; out[i + 1] = c.g; out[i + 2] = c.b; out[i + 3] = 255;
    }
    return out;
  }

  function rgbAlpha(data, i) { return data[i + 3] | 0; }

  /*
   * Sketch shrink: light, near-white pixels count as paper and add no ink.
   * Darker pixels add ink weight. A block becomes an ink pixel when its average
   * ink weight is at least SKETCH_INK. All other blocks stay clear, so the
   * sprite has a transparent background. paperLum is the paper brightness
   * (default: the brightest opaque pixel).
   */
  function shrinkSketch(data, sw, sh, ow, oh, paperLum) {
    var paper = paperLum;
    var i;
    if (paper === undefined || paper === null || !isFinite(paper)) {
      paper = 0;
      for (i = 0; i + 3 < data.length; i += 4) {
        if (data[i + 3] < 128) continue;
        var l0 = lum(data[i], data[i + 1], data[i + 2]);
        if (l0 > paper) paper = l0;
      }
    }
    var out = new Uint8ClampedArray(ow * oh * 4);
    if (paper <= 0) return out;
    for (var oy = 0; oy < oh; oy++) {
      var y0 = Math.floor(oy * sh / oh);
      var y1 = Math.max(y0 + 1, Math.floor((oy + 1) * sh / oh));
      if (y1 > sh) y1 = sh;
      for (var ox = 0; ox < ow; ox++) {
        var x0 = Math.floor(ox * sw / ow);
        var x1 = Math.max(x0 + 1, Math.floor((ox + 1) * sw / ow));
        if (x1 > sw) x1 = sw;
        var ink = 0, count = 0;
        for (var sy = y0; sy < y1; sy++) {
          for (var sx = x0; sx < x1; sx++) {
            count++;
            var p = (sy * sw + sx) * 4;
            if (data[p + 3] < 128) continue;
            var l = lum(data[p], data[p + 1], data[p + 2]);
            if (l >= paper - SKETCH_NEAR_WHITE) continue; // paper or near-white
            var wgt = (paper - l) / 255;
            if (wgt > 0) ink += wgt;
          }
        }
        if (count && ink / count >= SKETCH_INK) {
          var oi = (oy * ow + ox) * 4;
          out[oi] = 0; out[oi + 1] = 0; out[oi + 2] = 0; out[oi + 3] = 255;
        }
      }
    }
    return out;
  }

  /* Sketch snap: every ink pixel takes the darkest palette colour. Clear pixels stay clear. */
  function snapSketch(rgba, palette) {
    var dark = darkestColor(palette);
    var out = new Uint8ClampedArray(rgba);
    for (var i = 0; i + 3 < out.length; i += 4) {
      if (rgbAlpha(rgba, i) === 0) {
        out[i] = 0; out[i + 1] = 0; out[i + 2] = 0; out[i + 3] = 0;
        continue;
      }
      out[i] = dark.r; out[i + 1] = dark.g; out[i + 2] = dark.b; out[i + 3] = 255;
    }
    return out;
  }

  /*
   * Convert a picture to a pixel sprite.
   * opts: {
   *   data, width, height : source RGBA pixels and size
   *   outWidth            : sprite width in px, 16 to 128 (default 32); height follows the shape
   *   mode                : "photo" (default) or "sketch"
   *   palette             : [{ r, g, b }]; empty uses DEFAULT_PALETTE
   *   contrast            : -100 to 100 (default 0)
   *   removeBg, bgColor, bgTolerance : clear pixels near bgColor before the shrink
   *   outline, outlineColor          : add the 1 pixel outside outline from spritecore.js
   * }
   * Returns { width, height, pixels, mode, paletteSize }.
   */
  function convert(opts) {
    opts = opts || {};
    var sw = opts.width | 0, sh = opts.height | 0;
    if (sw < 1 || sh < 1) throw new Error("The picture has no pixels.");
    var data = opts.data;
    if (!data || data.length < sw * sh * 4) throw new Error("The picture pixel data is too short.");
    var ow = Math.round(Number(opts.outWidth));
    if (!isFinite(ow)) ow = 32;
    if (ow < MIN_WIDTH) ow = MIN_WIDTH;
    if (ow > MAX_WIDTH) ow = MAX_WIDTH;
    var oh = outHeight(sw, sh, ow);
    var pal = normPalette(opts.palette);
    if (!pal.length) pal = normPalette(DEFAULT_PALETTE);
    var mode = opts.mode === "sketch" ? "sketch" : "photo";

    var work = applyContrast(data, opts.contrast === undefined ? 0 : opts.contrast);

    // Paper brightness is read before background removal, so clearing white paper
    // does not make the dark lines look like paper.
    var paper = 0;
    if (mode === "sketch") {
      for (var i = 0; i + 3 < work.length; i += 4) {
        if (work[i + 3] < 128) continue;
        var l = lum(work[i], work[i + 1], work[i + 2]);
        if (l > paper) paper = l;
      }
    }
    if (opts.removeBg && opts.bgColor) {
      work = removeBackground(work, sw, sh, opts.bgColor, opts.bgTolerance);
    }

    var out;
    if (mode === "sketch") {
      out = snapSketch(shrinkSketch(work, sw, sh, ow, oh, paper), pal);
    } else {
      out = snapToPalette(shrinkAverage(work, sw, sh, ow, oh), pal);
    }

    if (opts.outline && Core) {
      var oc = opts.outlineColor || Core.defaultOutlineColor(out);
      Core.outlineFrame(out, ow, oh, { x: 0, y: 0, w: ow, h: oh }, "outside", oc, 255);
    }

    return { width: ow, height: oh, pixels: out, mode: mode, paletteSize: pal.length };
  }

  var api = {
    DEFAULT_PALETTE: DEFAULT_PALETTE,
    MIN_WIDTH: MIN_WIDTH,
    MAX_WIDTH: MAX_WIDTH,
    SKETCH_INK: SKETCH_INK,
    lum: lum,
    normPalette: normPalette,
    nearestColor: nearestColor,
    darkestColor: darkestColor,
    applyContrast: applyContrast,
    removeBackground: removeBackground,
    sampleColor: sampleColor,
    outHeight: outHeight,
    shrinkAverage: shrinkAverage,
    snapToPalette: snapToPalette,
    shrinkSketch: shrinkSketch,
    snapSketch: snapSketch,
    convert: convert
  };

  root.PixelSmithSpriteConvert = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
