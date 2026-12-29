/*
 * PixelSmith Tile Maker core. No DOM here, so Node can test it.
 *
 * Make 3 to 6 variants of one square tile. Every variant keeps the outer
 * 2 pixel ring of the original tile exactly, so the left, right, top and
 * bottom edges never change. Only the inner area changes: small clumps/spots
 * are copied from one inner spot of the tile to another inner spot. Pixels are
 * copied, never blended or recoloured, so the palette stays exactly the same.
 */
(function (root) {
  "use strict";

  var MIN_SIZE = 8;
  var MIN_COUNT = 3;
  var MAX_COUNT = 6;
  var RING = 2;

  function mulberry32(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashPixels(data, size) {
    var h = 2166136261 >>> 0;
    var n = size * size * 4;
    for (var i = 0; i < n; i++) {
      h ^= data[i];
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function copyPixel(dst, di, src, si) {
    dst[di] = src[si];
    dst[di + 1] = src[si + 1];
    dst[di + 2] = src[si + 2];
    dst[di + 3] = src[si + 3];
  }

  function samePixel(a, ai, b, bi) {
    return a[ai] === b[bi] && a[ai + 1] === b[bi + 1] && a[ai + 2] === b[bi + 2] && a[ai + 3] === b[bi + 3];
  }

  /* Count pixels in the inner area (outside the kept ring) that differ. */
  function innerDiff(a, b, size) {
    var count = 0;
    for (var y = RING; y < size - RING; y++) {
      for (var x = RING; x < size - RING; x++) {
        var i = (y * size + x) * 4;
        if (!samePixel(a, i, b, i)) count++;
      }
    }
    return count;
  }

  /*
   * One attempt at a variant. Start from the original tile, then copy
   * clump-shaped patches from inside the tile to other spots inside the tile.
   * Source and destination stay inside the kept ring, so no edge pixel changes.
   */
  function makeCandidate(orig, size, rng, variantIndex) {
    var v = new Uint8ClampedArray(orig);
    var innerW = size - RING * 2;
    var innerH = size - RING * 2;
    var clumpCount = 4 + (variantIndex % 3);
    for (var c = 0; c < clumpCount; c++) {
      var maxW = Math.min(8, innerW);
      var maxH = Math.min(8, innerH);
      var pw = 2 + Math.floor(rng() * Math.max(1, maxW - 1));
      var ph = 2 + Math.floor(rng() * Math.max(1, maxH - 1));
      if (pw > innerW) pw = innerW;
      if (ph > innerH) ph = innerH;
      var spanX = innerW - pw + 1;
      var spanY = innerH - ph + 1;
      var sx = RING + Math.floor(rng() * spanX);
      var sy = RING + Math.floor(rng() * spanY);
      var dx = RING + Math.floor(rng() * spanX);
      var dy = RING + Math.floor(rng() * spanY);
      var tries = 0;
      while (dx === sx && dy === sy && tries < 8) {
        dx = RING + Math.floor(rng() * spanX);
        dy = RING + Math.floor(rng() * spanY);
        tries++;
      }
      if (dx === sx && dy === sy) continue;
      var cx = (pw - 1) / 2, cy = (ph - 1) / 2;
      var rx = Math.max(1, pw / 2), ry = Math.max(1, ph / 2);
      for (var j = 0; j < ph; j++) {
        for (var i = 0; i < pw; i++) {
          var nx = (i - cx) / rx, ny = (j - cy) / ry;
          // Rounded blob mask, so the copied patch looks like a clump or spot.
          if (nx * nx + ny * ny > 1.0) continue;
          var si = ((sy + j) * size + (sx + i)) * 4;
          var di = ((dy + j) * size + (dx + i)) * 4;
          copyPixel(v, di, orig, si);
        }
      }
    }
    return v;
  }

  /*
   * Make count variants of a square tile.
   * data: RGBA pixels of the original tile (size * size * 4 bytes).
   * Returns {
   *   size, count, variants: [Uint8ClampedArray...],
   *   sheet: Uint8ClampedArray (size * count wide, size tall),
   *   json: { tileSize, count, columns, rows, width, height }
   * }
   */
  function makeVariants(data, size, count) {
    if (!data) throw new Error("No tile pixels.");
    size = size | 0;
    count = count | 0;
    if (size < MIN_SIZE) throw new Error("Tile must be square and at least " + MIN_SIZE + " x " + MIN_SIZE + " px.");
    if (!(data.length >= size * size * 4)) throw new Error("Tile pixel data is too short.");
    if (count < MIN_COUNT || count > MAX_COUNT) throw new Error("Variant count must be " + MIN_COUNT + " to " + MAX_COUNT + ".");

    var innerW = size - RING * 2;
    var innerH = size - RING * 2;
    var innerArea = innerW * innerH;
    var minChanged, pairMin;
    if (innerArea >= 64) {
      minChanged = Math.max(8, Math.ceil(innerArea * 0.06));
      pairMin = Math.max(8, Math.ceil(innerArea * 0.04));
    } else {
      minChanged = 3;
      pairMin = 2;
    }

    var baseSeed = hashPixels(data, size);
    var variants = [];
    var attempts = 60;

    for (var vi = 0; vi < count; vi++) {
      var best = null, bestScore = -1;
      for (var attempt = 0; attempt < attempts; attempt++) {
        var seed = (baseSeed + Math.imul(vi + 1, 2654435761) + Math.imul(attempt + 1, 40503)) >>> 0;
        var rng = mulberry32(seed);
        var cand = makeCandidate(data, size, rng, vi);
        var dOrig = innerDiff(cand, data, size);
        var minPair = Infinity;
        for (var p = 0; p < variants.length; p++) {
          var dp = innerDiff(cand, variants[p], size);
          if (dp < minPair) minPair = dp;
        }
        if (variants.length === 0) minPair = pairMin;
        var ok = dOrig >= minChanged && minPair >= pairMin;
        var score = Math.min(dOrig / minChanged, minPair / pairMin);
        if (score > bestScore) {
          bestScore = score;
          best = cand;
        }
        if (ok) { best = cand; bestScore = score; break; }
      }
      variants.push(best);
    }

    var width = size * count;
    var height = size;
    var sheet = new Uint8ClampedArray(width * height * 4);
    for (var k = 0; k < count; k++) {
      var v = variants[k];
      for (var y = 0; y < size; y++) {
        for (var x = 0; x < size; x++) {
          var si = (y * size + x) * 4;
          var di = (y * width + k * size + x) * 4;
          copyPixel(sheet, di, v, si);
        }
      }
    }

    return {
      size: size,
      count: count,
      variants: variants,
      sheet: sheet,
      json: {
        tileSize: size,
        count: count,
        columns: count,
        rows: 1,
        width: width,
        height: height
      }
    };
  }

  var api = {
    MIN_SIZE: MIN_SIZE,
    MIN_COUNT: MIN_COUNT,
    MAX_COUNT: MAX_COUNT,
    RING: RING,
    makeVariants: makeVariants
  };

  root.PixelSmithTileMaker = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
