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
  var PALETTE_COLOURS = 16;
  var DEFAULT_KEEP_EDGES = 100; // no blur when the caller does not ask for blur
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
   * Crop an RGBA picture to a box. The box is clamped to the picture and
   * rounded to whole pixels. Returns { data, width, height }.
   */
  function cropPixels(data, sw, sh, crop) {
    sw = sw | 0; sh = sh | 0;
    if (!data || sw < 1 || sh < 1) throw new Error("The picture has no pixels.");
    var x = crop && isFinite(crop.x) ? Math.floor(Number(crop.x)) : 0;
    var y = crop && isFinite(crop.y) ? Math.floor(Number(crop.y)) : 0;
    var w = crop && isFinite(crop.w) ? Math.round(Number(crop.w)) : sw;
    var h = crop && isFinite(crop.h) ? Math.round(Number(crop.h)) : sh;
    if (x < 0) x = 0;
    if (y < 0) y = 0;
    if (x > sw - 1) x = sw - 1;
    if (y > sh - 1) y = sh - 1;
    if (w < 1) w = 1;
    if (h < 1) h = 1;
    if (x + w > sw) w = sw - x;
    if (y + h > sh) h = sh - y;
    if (x === 0 && y === 0 && w === sw && h === sh) return { data: data, width: sw, height: sh };
    var out = new Uint8ClampedArray(w * h * 4);
    for (var row = 0; row < h; row++) {
      var srcStart = ((y + row) * sw + x) * 4;
      out.set(data.subarray(srcStart, srcStart + w * 4), row * w * 4);
    }
    return { data: out, width: w, height: h };
  }

  /*
   * Pick about maxColors colours from a picture with a simple median cut.
   * Only opaque pixels are sampled. Returns [{ r, g, b }] in box order.
   */
  function extractPalette(data, sw, sh, maxColors) {
    sw = sw | 0; sh = sh | 0;
    maxColors = Math.round(Number(maxColors));
    if (!isFinite(maxColors) || maxColors < 1) maxColors = PALETTE_COLOURS;
    if (maxColors > 256) maxColors = 256;
    if (!data || sw < 1 || sh < 1) return [];
    var total = sw * sh;
    var stride = Math.max(1, Math.floor(Math.sqrt(total / 30000)));
    var samples = [];
    for (var y = 0; y < sh; y += stride) {
      for (var x = 0; x < sw; x += stride) {
        var i = (y * sw + x) * 4;
        if (data[i + 3] < 128) continue;
        samples.push([data[i], data[i + 1], data[i + 2]]);
      }
    }
    if (!samples.length) return [];
    function makeBox(list) {
      var rMin = 255, rMax = 0, gMin = 255, gMax = 0, bMin = 255, bMax = 0;
      for (var k = 0; k < list.length; k++) {
        var p = list[k];
        if (p[0] < rMin) rMin = p[0];
        if (p[0] > rMax) rMax = p[0];
        if (p[1] < gMin) gMin = p[1];
        if (p[1] > gMax) gMax = p[1];
        if (p[2] < bMin) bMin = p[2];
        if (p[2] > bMax) bMax = p[2];
      }
      var rRange = rMax - rMin, gRange = gMax - gMin, bRange = bMax - bMin;
      var channel = 0, range = rRange;
      if (gRange > range) { channel = 1; range = gRange; }
      if (bRange > range) { channel = 2; range = bRange; }
      return { pixels: list, range: range, channel: channel };
    }
    var boxes = [makeBox(samples)];
    while (boxes.length < maxColors) {
      var pick = -1, pickScore = -1;
      for (var bi = 0; bi < boxes.length; bi++) {
        var box = boxes[bi];
        if (box.pixels.length < 2 || box.range < 1) continue;
        var score = box.range * Math.log(box.pixels.length + 1);
        if (score > pickScore) { pickScore = score; pick = bi; }
      }
      if (pick < 0) break;
      var target = boxes[pick];
      var ch = target.channel;
      target.pixels.sort(function (a, b) {
        if (a[ch] !== b[ch]) return a[ch] - b[ch];
        if (a[0] !== b[0]) return a[0] - b[0];
        return a[1] - b[1];
      });
      var half = Math.floor(target.pixels.length / 2);
      var left = target.pixels.slice(0, half);
      var right = target.pixels.slice(half);
      boxes.splice(pick, 1, makeBox(left), makeBox(right));
    }
    var pal = [];
    for (var bj = 0; bj < boxes.length; bj++) {
      var list2 = boxes[bj].pixels;
      var sr = 0, sg = 0, sb = 0;
      for (var pi = 0; pi < list2.length; pi++) {
        sr += list2[pi][0]; sg += list2[pi][1]; sb += list2[pi][2];
      }
      pal.push({ r: clampByte(sr / list2.length), g: clampByte(sg / list2.length), b: clampByte(sb / list2.length) });
    }
    pal = normPalette(pal);
    // If boxes average to the same colour, top up from picture pixels that are
    // farthest from the colours picked so far, so a flat poster still gets a full set.
    while (pal.length < maxColors) {
      var best = null, bestDist = 0;
      for (var si = 0; si < samples.length; si++) {
        var sm = samples[si];
        var near = Infinity;
        for (var pj = 0; pj < pal.length; pj++) {
          var dr2 = sm[0] - pal[pj].r, dg2 = sm[1] - pal[pj].g, db2 = sm[2] - pal[pj].b;
          var d2 = dr2 * dr2 + dg2 * dg2 + db2 * db2;
          if (d2 < near) near = d2;
        }
        if (near > bestDist) { bestDist = near; best = sm; }
      }
      if (!best || bestDist < 1) break;
      pal.push({ r: best[0], g: best[1], b: best[2] });
    }
    return pal;
  }

  /*
   * Box blur an RGBA picture with the given radius in source pixels.
   * Transparent pixels add no colour during the horizontal pass. Returns a new array.
   */
  function blurPhoto(data, sw, sh, radius) {
    radius = Math.round(Number(radius) || 0);
    if (!(radius > 0)) return new Uint8ClampedArray(data);
    var win = radius * 2 + 1;
    var tmp = new Uint8ClampedArray(data.length);
    var x, y, k, idx;
    // Horizontal pass.
    for (y = 0; y < sh; y++) {
      var sumA = 0, sumR = 0, sumG = 0, sumB = 0;
      var rowBase = y * sw * 4;
      for (k = -radius; k <= radius; k++) {
        x = k < 0 ? 0 : (k >= sw ? sw - 1 : k);
        idx = rowBase + x * 4;
        var a0 = data[idx + 3] / 255;
        sumA += a0;
        sumR += data[idx] * a0;
        sumG += data[idx + 1] * a0;
        sumB += data[idx + 2] * a0;
      }
      for (x = 0; x < sw; x++) {
        idx = rowBase + x * 4;
        tmp[idx + 3] = clampByte(sumA / win * 255);
        if (sumA > 0.0001) {
          tmp[idx] = clampByte(sumR / sumA);
          tmp[idx + 1] = clampByte(sumG / sumA);
          tmp[idx + 2] = clampByte(sumB / sumA);
        }
        var outX = x - radius;
        var inX = x + radius + 1;
        if (outX < 0) outX = 0;
        if (outX >= sw) outX = sw - 1;
        if (inX < 0) inX = 0;
        if (inX >= sw) inX = sw - 1;
        var oi = rowBase + outX * 4;
        var ii = rowBase + inX * 4;
        var oa = data[oi + 3] / 255;
        var ia = data[ii + 3] / 255;
        sumA += ia - oa;
        sumR += data[ii] * ia - data[oi] * oa;
        sumG += data[ii + 1] * ia - data[oi + 1] * oa;
        sumB += data[ii + 2] * ia - data[oi + 2] * oa;
      }
    }
    // Vertical pass.
    var out = new Uint8ClampedArray(data.length);
    for (x = 0; x < sw; x++) {
      var sA = 0, sR = 0, sG = 0, sB = 0;
      for (k = -radius; k <= radius; k++) {
        y = k < 0 ? 0 : (k >= sh ? sh - 1 : k);
        idx = (y * sw + x) * 4;
        sA += tmp[idx + 3]; sR += tmp[idx]; sG += tmp[idx + 1]; sB += tmp[idx + 2];
      }
      for (y = 0; y < sh; y++) {
        idx = (y * sw + x) * 4;
        out[idx] = clampByte(sR / win);
        out[idx + 1] = clampByte(sG / win);
        out[idx + 2] = clampByte(sB / win);
        out[idx + 3] = clampByte(sA / win);
        var oy = y - radius;
        var iy = y + radius + 1;
        if (oy < 0) oy = 0;
        if (oy >= sh) oy = sh - 1;
        if (iy < 0) iy = 0;
        if (iy >= sh) iy = sh - 1;
        var oidx = (oy * sw + x) * 4;
        var iidx = (iy * sw + x) * 4;
        sA += tmp[iidx + 3] - tmp[oidx + 3];
        sR += tmp[iidx] - tmp[oidx];
        sG += tmp[iidx + 1] - tmp[oidx + 1];
        sB += tmp[iidx + 2] - tmp[oidx + 2];
      }
    }
    return out;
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
   *   trueColours         : true keeps the shrunk picture colours with no palette snap (default false)
   *   palette             : [{ r, g, b }]; empty picks colours from the picture itself when trueColours is false
   *   crop                : { x, y, w, h } in source pixels; default full picture
   *   keepEdges           : 0 to 100 (default 100 = no blur). Below 100 blurs the photo
   *                         before shrinking by up to one sprite cell of radius
   *   contrast            : -100 to 100 (default 0)
   *   removeBg, bgColor, bgTolerance : clear pixels near bgColor before the shrink
   *   outline, outlineColor          : add the 1 pixel outside outline from spritecore.js
   * }
   * Returns { width, height, pixels, mode, paletteSize, palette }.
   */
  function convert(opts) {
    opts = opts || {};
    var sw = opts.width | 0, sh = opts.height | 0;
    if (sw < 1 || sh < 1) throw new Error("The picture has no pixels.");
    var data = opts.data;
    if (!data || data.length < sw * sh * 4) throw new Error("The picture pixel data is too short.");
    var cropped = cropPixels(data, sw, sh, opts.crop);
    data = cropped.data;
    sw = cropped.width;
    sh = cropped.height;
    var ow = Math.round(Number(opts.outWidth));
    if (!isFinite(ow)) ow = 32;
    if (ow < MIN_WIDTH) ow = MIN_WIDTH;
    if (ow > MAX_WIDTH) ow = MAX_WIDTH;
    var oh = outHeight(sw, sh, ow);
    var mode = opts.mode === "sketch" ? "sketch" : "photo";

    var work = applyContrast(data, opts.contrast === undefined ? 0 : opts.contrast);

    // Keep edges: blur the photo before shrinking. 100 keeps all edges (no blur),
    // 0 blurs by one sprite cell radius so fine texture becomes flat patches.
    var keepEdges = Number(opts.keepEdges);
    if (opts.keepEdges === undefined || opts.keepEdges === null || !isFinite(keepEdges)) keepEdges = DEFAULT_KEEP_EDGES;
    if (keepEdges < 0) keepEdges = 0;
    if (keepEdges > 100) keepEdges = 100;
    if (mode === "photo" && keepEdges < 100) {
      var blockSize = Math.min(sw / ow, sh / oh);
      var radius = Math.round((100 - keepEdges) / 100 * blockSize);
      if (radius < 1 && blockSize >= 2) radius = 1;
      if (radius > 0) work = blurPhoto(work, sw, sh, radius);
    }

    var trueColours = !!opts.trueColours;
    var pal = [];
    if (!trueColours) {
      if (opts.palette && opts.palette.length) {
        pal = normPalette(opts.palette);
      } else {
        pal = extractPalette(data, sw, sh, PALETTE_COLOURS);
      }
      if (!pal.length) pal = normPalette(DEFAULT_PALETTE);
    }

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
      var sketchOut = shrinkSketch(work, sw, sh, ow, oh, paper);
      out = trueColours ? sketchOut : snapSketch(sketchOut, pal);
    } else {
      var shrunk = shrinkAverage(work, sw, sh, ow, oh);
      out = trueColours ? shrunk : snapToPalette(shrunk, pal);
    }

    if (opts.outline && Core) {
      var oc = opts.outlineColor || Core.defaultOutlineColor(out);
      Core.outlineFrame(out, ow, oh, { x: 0, y: 0, w: ow, h: oh }, "outside", oc, 255);
    }

    return { width: ow, height: oh, pixels: out, mode: mode, paletteSize: pal.length, palette: pal };
  }

  var api = {
    DEFAULT_PALETTE: DEFAULT_PALETTE,
    MIN_WIDTH: MIN_WIDTH,
    MAX_WIDTH: MAX_WIDTH,
    PALETTE_COLOURS: PALETTE_COLOURS,
    SKETCH_INK: SKETCH_INK,
    lum: lum,
    normPalette: normPalette,
    nearestColor: nearestColor,
    darkestColor: darkestColor,
    applyContrast: applyContrast,
    removeBackground: removeBackground,
    sampleColor: sampleColor,
    outHeight: outHeight,
    cropPixels: cropPixels,
    extractPalette: extractPalette,
    blurPhoto: blurPhoto,
    shrinkAverage: shrinkAverage,
    snapToPalette: snapToPalette,
    shrinkSketch: shrinkSketch,
    snapSketch: snapSketch,
    convert: convert
  };

  root.PixelSmithSpriteConvert = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
