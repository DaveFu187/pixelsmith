/*
 * PixelSmith sprite core: PNG writer and patch copy/paste on pixel buffers.
 * No DOM here, so Node can test it alone.
 */
(function (root) {
  "use strict";

  /* ---- CRC32 / Adler32 ---- */

  var CRC_TABLE = (function () {
    var table = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes, start, end) {
    var c = 0xFFFFFFFF;
    var i = start || 0;
    var stop = end === undefined ? bytes.length : end;
    for (; i < stop; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function adler32(bytes) {
    var a = 1, b = 0;
    for (var i = 0; i < bytes.length; i++) {
      a = (a + bytes[i]) % 65521;
      b = (b + a) % 65521;
    }
    return ((b << 16) | a) >>> 0;
  }

  /* ---- zlib stream with stored (uncompressed) deflate blocks ---- */

  function zlibStore(raw) {
    var out = [0x78, 0x01];
    var pos = 0, len = raw.length;
    do {
      var n = Math.min(65535, len - pos);
      var last = (pos + n >= len) ? 1 : 0;
      out.push(last, n & 255, (n >>> 8) & 255, (~n) & 255, ((~n) >>> 8) & 255);
      for (var i = 0; i < n; i++) out.push(raw[pos + i]);
      pos += n;
    } while (pos < len);
    var ad = adler32(raw);
    out.push((ad >>> 24) & 255, (ad >>> 16) & 255, (ad >>> 8) & 255, ad & 255);
    return out;
  }

  function pngChunk(out, type, data) {
    var len = data.length;
    out.push((len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255);
    var start = out.length;
    for (var i = 0; i < 4; i++) out.push(type.charCodeAt(i));
    for (var j = 0; j < len; j++) out.push(data[j]);
    var crc = crc32(out, start, out.length);
    out.push((crc >>> 24) & 255, (crc >>> 16) & 255, (crc >>> 8) & 255, crc & 255);
  }

  /* ---- deflate with fixed Huffman codes (LZ77 + fixed tree) ---- */

  var LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  var LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  var DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  var DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

  var LEN_INDEX = (function () {
    var map = new Int16Array(259);
    for (var i = 0; i < LEN_BASE.length; i++) {
      var end = i === LEN_BASE.length - 1 ? 258 : LEN_BASE[i] + (1 << LEN_EXTRA[i]) - 1;
      for (var l = LEN_BASE[i]; l <= end && l <= 258; l++) map[l] = i;
    }
    return map;
  })();
  var DIST_INDEX = (function () {
    var map = new Int16Array(32769);
    for (var i = 0; i < DIST_BASE.length; i++) {
      var end = i === DIST_BASE.length - 1 ? 32768 : DIST_BASE[i] + (1 << DIST_EXTRA[i]) - 1;
      for (var d = DIST_BASE[i]; d <= end && d <= 32768; d++) map[d] = i;
    }
    return map;
  })();

  function deflateFixed(data) {
    var n = data.length;
    var out = [];
    var bitBuf = 0, bitCnt = 0;
    function bits(v, len) {
      bitBuf |= (v << bitCnt);
      bitCnt += len;
      while (bitCnt >= 8) {
        out.push(bitBuf & 255);
        bitBuf >>>= 8;
        bitCnt -= 8;
      }
    }
    // Huffman codes are sent most-significant bit first; the bit stream is filled low bit first.
    function huff(code, len) {
      var r = 0;
      for (var i = 0; i < len; i++) r = (r << 1) | ((code >>> i) & 1);
      bits(r, len);
    }
    function literal(sym) {
      if (sym <= 143) huff(0x30 + sym, 8);
      else if (sym <= 255) huff(0x190 + (sym - 144), 9);
      else if (sym <= 279) huff(sym - 256, 7);
      else huff(0xC0 + (sym - 280), 8);
    }
    function match(len, dist) {
      var li = LEN_INDEX[len];
      literal(257 + li);
      if (LEN_EXTRA[li]) bits(len - LEN_BASE[li], LEN_EXTRA[li]);
      var di = DIST_INDEX[dist];
      huff(di, 5);
      if (DIST_EXTRA[di]) bits(dist - DIST_BASE[di], DIST_EXTRA[di]);
    }

    bits(1, 1); // final block
    bits(1, 2); // fixed Huffman codes

    var WINDOW = 32768, MAX_CHAIN = 48;
    var head = new Int32Array(65536).fill(-1);
    var prev = new Int32Array(n).fill(-1);
    function hash3(p) { return ((data[p] << 10) ^ (data[p + 1] << 5) ^ data[p + 2]) & 0xFFFF; }
    function insert(p) {
      if (p + 2 < n) {
        var h = hash3(p);
        prev[p] = head[h];
        head[h] = p;
      }
    }

    var i = 0;
    while (i < n) {
      var bestLen = 0, bestDist = 0;
      if (i + 2 < n) {
        var cand = head[hash3(i)], chain = 0;
        while (cand >= 0 && i - cand <= WINDOW && chain < MAX_CHAIN) {
          var maxLen = Math.min(258, n - i);
          var l = 0;
          while (l < maxLen && data[cand + l] === data[i + l]) l++;
          if (l > bestLen) {
            bestLen = l;
            bestDist = i - cand;
            if (l === maxLen) break;
          }
          cand = prev[cand];
          chain++;
        }
      }
      if (bestLen >= 3) {
        match(bestLen, bestDist);
        for (var k = 0; k < bestLen; k++) insert(i + k);
        i += bestLen;
      } else {
        literal(data[i]);
        insert(i);
        i++;
      }
    }
    literal(256); // end of block
    if (bitCnt > 0) out.push(bitBuf & 255);
    return out;
  }

  function zlibCompress(raw) {
    var body = deflateFixed(raw);
    var out = [0x78, 0x01];
    for (var i = 0; i < body.length; i++) out.push(body[i]);
    var ad = adler32(raw);
    out.push((ad >>> 24) & 255, (ad >>> 16) & 255, (ad >>> 8) & 255, ad & 255);
    return out;
  }

  function pngBytes(raw, width, height, idatData) {
    var out = [137, 80, 78, 71, 13, 10, 26, 10];
    var ihdr = [];
    function u32(arr, v) { arr.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); }
    u32(ihdr, width);
    u32(ihdr, height);
    ihdr.push(8, 6, 0, 0, 0); // bit depth 8, RGBA, deflate, filter 0, no interlace
    pngChunk(out, "IHDR", ihdr);
    pngChunk(out, "IDAT", idatData);
    pngChunk(out, "IEND", []);
    return new Uint8Array(out);
  }

  function pngRaw(rgba, width, height) {
    var stride = width * 4 + 1;
    var raw = new Uint8Array(stride * height);
    for (var y = 0; y < height; y++) {
      raw[y * stride] = 0; // filter: none
      var src = y * width * 4;
      for (var x = 0; x < width * 4; x++) raw[y * stride + 1 + x] = rgba[src + x];
    }
    return raw;
  }

  /*
   * RGBA (Uint8ClampedArray or array of w*h*4 bytes) to PNG bytes, 8-bit RGBA, no interlace.
   * The image data is deflate compressed. If compression would make the file bigger
   * (very noisy images), the stored form is used instead, so the file is never larger than plain stored PNG.
   */
  function formatPng(rgba, width, height) {
    var raw = pngRaw(rgba, width, height);
    var compressed = zlibCompress(raw);
    var stored = zlibStore(raw);
    var idat = compressed.length <= stored.length ? compressed : stored;
    return pngBytes(raw, width, height, idat);
  }

  /* Same pixels, but never compressed (kept for tests and comparison). */
  function formatPngStored(rgba, width, height) {
    var raw = pngRaw(rgba, width, height);
    return pngBytes(raw, width, height, zlibStore(raw));
  }

  /* ---- patch copy and paste ---- */

  /* Copy a rectangle (sheet pixels) into a patch. Clips to the sheet. */
  function copyPatch(sheetData, sheetW, sheetH, x, y, w, h) {
    var x0 = Math.max(0, x | 0), y0 = Math.max(0, y | 0);
    var x1 = Math.min(sheetW, (x | 0) + (w | 0)), y1 = Math.min(sheetH, (y | 0) + (h | 0));
    var pw = x1 - x0, ph = y1 - y0;
    if (pw <= 0 || ph <= 0) return null;
    var px = new Uint8ClampedArray(pw * ph * 4);
    for (var row = 0; row < ph; row++) {
      var s = ((y0 + row) * sheetW + x0) * 4;
      var d = row * pw * 4;
      for (var i = 0; i < pw * 4; i++) px[d + i] = sheetData[s + i];
    }
    return { x: x0, y: y0, w: pw, h: ph, pixels: px };
  }

  /*
   * Paint a patch on the sheet with its top-left at (destX, destY).
   * Fully transparent patch pixels are skipped, so the frame shows through.
   * Writes only pixels that are inside the sheet.
   */
  function stampPatch(sheetData, sheetW, sheetH, destX, destY, patch) {
    var wrote = 0;
    for (var py = 0; py < patch.h; py++) {
      var sy = destY + py;
      if (sy < 0 || sy >= sheetH) continue;
      for (var px = 0; px < patch.w; px++) {
        var sx = destX + px;
        if (sx < 0 || sx >= sheetW) continue;
        var si = (py * patch.w + px) * 4;
        if (patch.pixels[si + 3] === 0) continue;
        var di = (sy * sheetW + sx) * 4;
        sheetData[di] = patch.pixels[si];
        sheetData[di + 1] = patch.pixels[si + 1];
        sheetData[di + 2] = patch.pixels[si + 2];
        sheetData[di + 3] = patch.pixels[si + 3];
        wrote++;
      }
    }
    return wrote;
  }

  /* Save a rectangle of the sheet so it can be put back (undo / move). */
  function saveRect(sheetData, sheetW, sheetH, x, y, w, h) {
    var x0 = Math.max(0, x | 0), y0 = Math.max(0, y | 0);
    var x1 = Math.min(sheetW, (x | 0) + (w | 0)), y1 = Math.min(sheetH, (y | 0) + (h | 0));
    var sw = x1 - x0, sh = y1 - y0;
    var saved = new Uint8ClampedArray(sw * sh * 4);
    for (var row = 0; row < sh; row++) {
      var s = ((y0 + row) * sheetW + x0) * 4;
      var d = row * sw * 4;
      for (var i = 0; i < sw * 4; i++) saved[d + i] = sheetData[s + i];
    }
    return { x: x0, y: y0, w: sw, h: sh, pixels: saved };
  }

  function restoreRect(sheetData, sheetW, sheetH, saved) {
    for (var row = 0; row < saved.h; row++) {
      var sy = saved.y + row;
      if (sy < 0 || sy >= sheetH) continue;
      for (var col = 0; col < saved.w; col++) {
        var sx = saved.x + col;
        if (sx < 0 || sx >= sheetW) continue;
        var si = (row * saved.w + col) * 4;
        var di = (sy * sheetW + sx) * 4;
        sheetData[di] = saved.pixels[si];
        sheetData[di + 1] = saved.pixels[si + 1];
        sheetData[di + 2] = saved.pixels[si + 2];
        sheetData[di + 3] = saved.pixels[si + 3];
      }
    }
  }

  function copyPixels(data) {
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
  }

  /* ---- colour match: shift the patch brightness to the covered area's brightness ---- */

  function lum(r, g, b) {
    return 0.299 * r + 0.587 * g + 0.114 * b;
  }

  /* Mean brightness of the patch's non-transparent pixels. */
  function patchBrightness(patch) {
    var sum = 0, count = 0;
    for (var i = 0; i < patch.pixels.length; i += 4) {
      if (patch.pixels[i + 3] === 0) continue;
      sum += lum(patch.pixels[i], patch.pixels[i + 1], patch.pixels[i + 2]);
      count++;
    }
    return count ? sum / count : null;
  }

  /*
   * Mean brightness of the sheet pixels the patch would cover if its top-left
   * is at frame-local (px, py) inside frameRect. Only places where the patch is
   * not transparent and the sheet pixel is not transparent count.
   */
  function coveredBrightness(sheetData, sheetW, sheetH, frameRect, px, py, patch) {
    var sum = 0, count = 0;
    for (var row = 0; row < patch.h; row++) {
      var fy = frameRect.y + py + row;
      if (fy < frameRect.y || fy >= frameRect.y + frameRect.h || fy < 0 || fy >= sheetH) continue;
      for (var col = 0; col < patch.w; col++) {
        var fx = frameRect.x + px + col;
        if (fx < frameRect.x || fx >= frameRect.x + frameRect.w || fx < 0 || fx >= sheetW) continue;
        var si = (row * patch.w + col) * 4;
        if (patch.pixels[si + 3] === 0) continue;
        var di = (fy * sheetW + fx) * 4;
        if (sheetData[di + 3] === 0) continue;
        sum += lum(sheetData[di], sheetData[di + 1], sheetData[di + 2]);
        count++;
      }
    }
    return count ? sum / count : null;
  }

  /*
   * Whole-number brightness shift (same for r, g and b) that moves the patch
   * mean brightness onto the covered area's mean brightness. Returns 0 when
   * there is nothing to compare.
   */
  function colourShift(sheetData, sheetW, sheetH, frameRect, px, py, patch) {
    var pb = patchBrightness(patch);
    var ab = coveredBrightness(sheetData, sheetW, sheetH, frameRect, px, py, patch);
    if (pb === null || ab === null) return 0;
    return Math.round(ab - pb);
  }

  function clampByte(v) {
    v = Math.round(v);
    if (v < 0) return 0;
    if (255 < v) return 255;
    return v;
  }

  /* ---- face finder: plain pixel comparison ---- */

  var FACE_WEAK_SCORE = 0.6; // frames under 60% are "weak" and left for the user
  var FACE_SEARCH_MARGIN = 2; // extra pixels around the patch box that take part in the score

  /*
   * Similarity of the comparison window (patch box plus margin) between the
   * example frame at (exX, exY) and a target frame at (tgX, tgY).
   * Pixels that are fully transparent in either place are skipped.
   * Each pixel scores 1 for an identical RGB colour down to 0 for black vs white.
   */
  function scoreAt(data, width, height, exRect, exX, exY, tgRect, tgX, tgY, pw, ph, margin) {
    if (margin === undefined) margin = FACE_SEARCH_MARGIN;
    var sum = 0, count = 0;
    for (var wy = -margin; wy < ph + margin; wy++) {
      var ey = exRect.y + exY + wy, ty = tgRect.y + tgY + wy;
      if (ey < exRect.y || ey >= exRect.y + exRect.h || ey < 0 || ey >= height) continue;
      if (ty < tgRect.y || ty >= tgRect.y + tgRect.h || ty < 0 || ty >= height) continue;
      for (var wx = -margin; wx < pw + margin; wx++) {
        var ex = exRect.x + exX + wx, tx = tgRect.x + tgX + wx;
        if (ex < exRect.x || ex >= exRect.x + exRect.w || ex < 0 || ex >= width) continue;
        if (tx < tgRect.x || tx >= tgRect.x + tgRect.w || tx < 0 || tx >= width) continue;
        var si = (ey * width + ex) * 4;
        var di = (ty * width + tx) * 4;
        if (data[si + 3] === 0 || data[di + 3] === 0) continue;
        var dr = data[si] - data[di];
        var dg = data[si + 1] - data[di + 1];
        var db = data[si + 2] - data[di + 2];
        var dist = Math.sqrt((dr * dr + dg * dg + db * db) / 3) / 255;
        sum += 1 - dist;
        count++;
      }
    }
    return count ? sum / count : 0;
  }

  /*
   * Search around the example patch position on every other frame and pick
   * the best spot for the patch.
   * opts: { data, width, height, fw, fh, cols, rows, exampleFrame, relX, relY,
   *         patchW, patchH, radius, margin, threshold }
   * Returns one result per frame, in frame order:
   *   { frame, example, x, y, dx, dy, score, placed, weak }
   * x, y are the patch top-left inside the frame. The example frame is not
   * searched: it comes back with example = true and its copied position.
   */
  function findBestSpots(opts) {
    var data = opts.data, width = opts.width, height = opts.height;
    var fw = opts.fw, fh = opts.fh, cols = opts.cols;
    var rows = opts.rows !== undefined ? opts.rows : Math.max(1, Math.floor(height / fh));
    var frames = cols * rows;
    var example = opts.exampleFrame;
    var relX = opts.relX, relY = opts.relY, pw = opts.patchW, ph = opts.patchH;
    var radius = Math.max(0, opts.radius | 0);
    var margin = opts.margin === undefined ? FACE_SEARCH_MARGIN : opts.margin;
    var threshold = opts.threshold === undefined ? FACE_WEAK_SCORE : opts.threshold;

    function rect(f) {
      return { x: (f % cols) * fw, y: Math.floor(f / cols) * fh, w: fw, h: fh };
    }
    var exRect = rect(example);
    var minX = Math.max(0, relX - radius);
    var maxX = Math.min(fw - pw, relX + radius);
    var minY = Math.max(0, relY - radius);
    var maxY = Math.min(fh - ph, relY + radius);

    var out = [];
    for (var f = 0; f < frames; f++) {
      if (f === example) {
        out.push({ frame: f, example: true, x: relX, y: relY, dx: 0, dy: 0, score: 1, placed: false, weak: false });
        continue;
      }
      if (maxX < minX || maxY < minY) {
        out.push({ frame: f, example: false, x: relX, y: relY, dx: 0, dy: 0, score: 0, placed: false, weak: true });
        continue;
      }
      var tgRect = rect(f);
      var best = null;
      for (var py = minY; py <= maxY; py++) {
        for (var px = minX; px <= maxX; px++) {
          var s = scoreAt(data, width, height, exRect, relX, relY, tgRect, px, py, pw, ph, margin);
          var ddx = px - relX, ddy = py - relY;
          var closer = best ? (ddx * ddx + ddy * ddy) < (best.ddx * best.ddx + best.ddy * best.ddy) : true;
          if (!best || s > best.score + 1e-12 || (Math.abs(s - best.score) <= 1e-12 && (closer || (closer === false && ddx * ddx + ddy * ddy === best.ddx * best.ddx + best.ddy * best.ddy && (py < best.y || (py === best.y && px < best.x)))))) {
            best = { x: px, y: py, score: s, ddx: ddx, ddy: ddy };
          }
        }
      }
      out.push({
        frame: f,
        example: false,
        x: best.x,
        y: best.y,
        dx: best.ddx,
        dy: best.ddy,
        score: best.score,
        placed: best.score >= threshold,
        weak: best.score < threshold
      });
    }
    return out;
  }

  var api = {
    crc32: crc32,
    adler32: adler32,
    deflateFixed: deflateFixed,
    formatPng: formatPng,
    formatPngStored: formatPngStored,
    patchBrightness: patchBrightness,
    coveredBrightness: coveredBrightness,
    colourShift: colourShift,
    clampByte: clampByte,
    FACE_WEAK_SCORE: FACE_WEAK_SCORE,
    FACE_SEARCH_MARGIN: FACE_SEARCH_MARGIN,
    scoreAt: scoreAt,
    findBestSpots: findBestSpots,
    copyPatch: copyPatch,
    flipRect: flipRect,
    stampPatch: stampPatch,
    saveRect: saveRect,
    restoreRect: restoreRect,
    copyPixels: copyPixels
  };

  root.PixelSmithSpriteCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
