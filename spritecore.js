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

  /* ---- recolour a sheet to a palette ---- */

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

  /* Unique opaque colours of a small palette image, in image order. */
  function colorsFromImage(data, max) {
    var limit = max || 256;
    var out = [], seen = {};
    for (var i = 0; i + 3 < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      var key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      if (seen[key]) continue;
      seen[key] = true;
      out.push({ r: data[i], g: data[i + 1], b: data[i + 2] });
      if (out.length >= limit) break;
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

  /* Plain recolour: every non-transparent pixel goes to the nearest palette colour. */
  function recolorNearest(data, palette) {
    var pal = normPalette(palette);
    var out = new Uint8ClampedArray(data);
    if (!pal.length) return out;
    var cache = {};
    for (var i = 0; i < data.length; i += 4) {
      var a = data[i + 3];
      if (a === 0) {
        out[i] = 0; out[i + 1] = 0; out[i + 2] = 0; out[i + 3] = 0;
        continue;
      }
      var r = data[i], g = data[i + 1], b = data[i + 2];
      var key = (r << 16) | (g << 8) | b;
      var c = cache[key];
      if (!c) { c = nearestColor(r, g, b, pal); cache[key] = c; }
      out[i] = c.r; out[i + 1] = c.g; out[i + 2] = c.b;
      out[i + 3] = a;
    }
    return out;
  }

  /* ---- ramp (shade) recolour ---- */

  var RAMP_HUE_GAP = 45; // colours whose hues differ by more than this start a new ramp

  function colorKey(c) { return (c.r << 16) | (c.g << 8) | c.b; }
  function lumOf(c) { return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b; }

  function rgbToHsl(r, g, b) {
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    var d = max - min;
    var h = 0;
    if (d !== 0) {
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
      else if (max === g) h = ((b - r) / d + 2);
      else h = ((r - g) / d + 4);
      h *= 60;
    }
    var s = max === 0 ? 0 : d / max;
    return { h: h, s: s, l: (max + min) / 510, chroma: d };
  }

  function sortByLum(colors) {
    return colors.slice().sort(function (a, b) {
      var d = lumOf(a) - lumOf(b);
      if (d !== 0) return d;
      return colorKey(a) - colorKey(b);
    });
  }

  function circularMeanHue(hues) {
    var sx = 0, sy = 0;
    for (var i = 0; i < hues.length; i++) {
      var rad = hues[i] * Math.PI / 180;
      sx += Math.cos(rad); sy += Math.sin(rad);
    }
    var deg = Math.atan2(sy, sx) * 180 / Math.PI;
    return deg < 0 ? deg + 360 : deg;
  }

  /*
   * Group colours into colour-family ramps. Near-grey colours make one neutral
   * ramp (hue -1). Other colours are sorted by hue; hues more than 45 degrees
   * apart start a new ramp. Each ramp is sorted dark to light.
   */
  function buildRamps(colors) {
    var neutral = [], chromatic = [];
    for (var i = 0; i < colors.length; i++) {
      var c = colors[i];
      var hsl = rgbToHsl(c.r, c.g, c.b);
      if (hsl.chroma < 24 || hsl.s < 0.15) neutral.push(c);
      else chromatic.push({ c: c, h: hsl.h });
    }
    var ramps = [];
    if (neutral.length) ramps.push({ hue: -1, colors: sortByLum(neutral) });
    if (chromatic.length) {
      chromatic.sort(function (a, b) { return a.h - b.h || colorKey(a.c) - colorKey(b.c); });
      var n = chromatic.length;
      var start = 0;
      if (n > 1) {
        var maxGap = -1;
        for (var k = 0; k < n; k++) {
          var nextH = chromatic[(k + 1) % n].h + (k === n - 1 ? 360 : 0);
          var gap = nextH - chromatic[k].h;
          if (gap > maxGap) { maxGap = gap; start = (k + 1) % n; }
        }
      }
      var items = [];
      for (var m = 0; m < n; m++) {
        var idx = (start + m) % n;
        items.push({ c: chromatic[idx].c, h: chromatic[idx].h + (idx < start ? 360 : 0), rawH: chromatic[idx].h });
      }
      var groups = [], cur = [];
      for (var t = 0; t < items.length; t++) {
        if (t > 0 && items[t].h - items[t - 1].h > RAMP_HUE_GAP) { groups.push(cur); cur = []; }
        cur.push(items[t]);
      }
      if (cur.length) groups.push(cur);
      for (var g = 0; g < groups.length; g++) {
        var grp = groups[g];
        ramps.push({
          hue: circularMeanHue(grp.map(function (x) { return x.rawH; })),
          colors: sortByLum(grp.map(function (x) { return x.c; }))
        });
      }
    }
    ramps.sort(function (a, b) {
      if (a.hue !== b.hue) return a.hue - b.hue;
      return lumOf(a.colors[0] || { r: 0, g: 0, b: 0 }) - lumOf(b.colors[0] || { r: 0, g: 0, b: 0 });
    });
    return ramps;
  }

  /*
   * Ramp recolour: build ramps for the sheet colours and for the palette,
   * pair the ramps in hue order, then map each shade step to the matching
   * step of its palette ramp. Light sheet steps go to light palette steps,
   * dark to dark. A ramp with one sheet colour takes the palette step with the
   * nearest brightness.
   */
  function recolorRamp(data, palette) {
    var pal = normPalette(palette);
    var out = new Uint8ClampedArray(data);
    if (!pal.length) return out;

    var sheetColors = [], seen = {};
    for (var i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      var key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      if (seen[key]) continue;
      seen[key] = true;
      sheetColors.push({ r: data[i], g: data[i + 1], b: data[i + 2] });
    }
    if (!sheetColors.length) return out;

    var sheetRamps = buildRamps(sheetColors);
    var palRamps = buildRamps(pal);
    var map = {};
    for (var s = 0; s < sheetRamps.length; s++) {
      var sc = sheetRamps[s].colors;
      var pi = Math.min(palRamps.length - 1, Math.floor(s * palRamps.length / sheetRamps.length));
      var pc = palRamps[pi].colors;
      for (var j = 0; j < sc.length; j++) {
        var target;
        if (sc.length === 1) {
          var best = pc[0], bestD = Infinity;
          for (var m = 0; m < pc.length; m++) {
            var d = Math.abs(lumOf(pc[m]) - lumOf(sc[j]));
            if (d < bestD) { bestD = d; best = pc[m]; }
          }
          target = best;
        } else {
          var ti = Math.round(j * (pc.length - 1) / (sc.length - 1));
          target = pc[ti];
        }
        map[colorKey(sc[j])] = target;
      }
    }

    for (var p = 0; p < data.length; p += 4) {
      var a = data[p + 3];
      if (a === 0) {
        out[p] = 0; out[p + 1] = 0; out[p + 2] = 0; out[p + 3] = 0;
        continue;
      }
      var pk = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2];
      var tc = map[pk] || nearestColor(data[p], data[p + 1], data[p + 2], pal);
      out[p] = tc.r; out[p + 1] = tc.g; out[p + 2] = tc.b;
      out[p + 3] = a;
    }
    return out;
  }

  /* ---- 1 pixel sprite outline ---- */

  /*
   * Default outline colour: a dark version (25% brightness) of the average
   * opaque colour of the sheet. Pure black when the sheet has no opaque pixel.
   */
  function defaultOutlineColor(data) {
    var r = 0, g = 0, b = 0, n = 0;
    for (var i = 0; i + 3 < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      r += data[i]; g += data[i + 1]; b += data[i + 2];
      n++;
    }
    if (!n) return { r: 0, g: 0, b: 0 };
    return {
      r: clampByte(r / n * 0.25),
      g: clampByte(g / n * 0.25),
      b: clampByte(b / n * 0.25)
    };
  }

  /*
   * Draw a 1 pixel outline inside one frame rectangle.
   * mode: "outside" adds outline pixels in empty space next to the shape
   *       (the shape itself does not change);
   *       "inside" covers the outermost shape pixels that touch empty space.
   * color: { r, g, b }; alpha: 0..255 outline alpha (255 opaque, 128 soft).
   *
   * A shape pixel is any pixel with alpha > 0. Fully transparent pixels stay
   * clear unless an outside outline is placed on them.
   *
   * Frame border rule: if the shape touches a frame side, that side is cut off.
   * No outline pixel is placed on that border side (outside mode), and shape
   * pixels on that border side are left alone (inside mode).
   *
   * Returns the number of pixels written. Works in place on data.
   */
  function outlineFrame(data, sheetW, sheetH, rect, mode, color, alpha) {
    var x0 = Math.max(0, rect.x | 0), y0 = Math.max(0, rect.y | 0);
    var x1 = Math.min(sheetW, (rect.x | 0) + (rect.w | 0));
    var y1 = Math.min(sheetH, (rect.y | 0) + (rect.h | 0));
    var fw = x1 - x0, fh = y1 - y0;
    if (fw <= 0 || fh <= 0) return 0;
    if (mode !== "inside") mode = "outside";
    var cr = clampByte(color && color.r !== undefined ? color.r : 0);
    var cg = clampByte(color && color.g !== undefined ? color.g : 0);
    var cb = clampByte(color && color.b !== undefined ? color.b : 0);
    var ca = clampByte(alpha === undefined ? 255 : alpha);

    // Read the old shape first, so newly added outline pixels are not used as shape.
    var shape = new Uint8Array(fw * fh);
    var lx, ly, i;
    for (ly = 0; ly < fh; ly++) {
      for (lx = 0; lx < fw; lx++) {
        i = ((y0 + ly) * sheetW + (x0 + lx)) * 4;
        shape[ly * fw + lx] = data[i + 3] > 0 ? 1 : 0;
      }
    }

    // Which frame sides does the shape touch? Those sides are cut off.
    var touchTop = false, touchBottom = false, touchLeft = false, touchRight = false;
    for (lx = 0; lx < fw; lx++) {
      if (shape[lx]) touchTop = true;
      if (shape[(fh - 1) * fw + lx]) touchBottom = true;
    }
    for (ly = 0; ly < fh; ly++) {
      if (shape[ly * fw]) touchLeft = true;
      if (shape[ly * fw + fw - 1]) touchRight = true;
    }

    var written = 0;
    for (ly = 0; ly < fh; ly++) {
      for (lx = 0; lx < fw; lx++) {
        var here = shape[ly * fw + lx];
        var edge = false;
        if (mode === "outside") {
          if (here) continue;
          if (lx > 0 && shape[ly * fw + lx - 1]) edge = true;
          if (lx < fw - 1 && shape[ly * fw + lx + 1]) edge = true;
          if (ly > 0 && shape[(ly - 1) * fw + lx]) edge = true;
          if (ly < fh - 1 && shape[(ly + 1) * fw + lx]) edge = true;
          if (!edge) continue;
          // No outline along a frame border where the shape is cut off.
          if (lx === 0 && touchLeft) continue;
          if (lx === fw - 1 && touchRight) continue;
          if (ly === 0 && touchTop) continue;
          if (ly === fh - 1 && touchBottom) continue;
        } else {
          if (!here) continue;
          if (lx > 0 && !shape[ly * fw + lx - 1]) edge = true;
          if (lx < fw - 1 && !shape[ly * fw + lx + 1]) edge = true;
          if (ly > 0 && !shape[(ly - 1) * fw + lx]) edge = true;
          if (ly < fh - 1 && !shape[(ly + 1) * fw + lx]) edge = true;
          if (!edge) continue;
          // Shape pixels on the frame border are cut off; leave them alone.
          if (lx === 0 && touchLeft) continue;
          if (lx === fw - 1 && touchRight) continue;
          if (ly === 0 && touchTop) continue;
          if (ly === fh - 1 && touchBottom) continue;
        }
        var di = ((y0 + ly) * sheetW + (x0 + lx)) * 4;
        data[di] = cr;
        data[di + 1] = cg;
        data[di + 2] = cb;
        data[di + 3] = ca;
        written++;
      }
    }
    return written;
  }

  /*
   * Add a drop shadow inside / below one frame rectangle, built from the
   * frame's own shape.
   *
   * color: { r, g, b }; alpha: 0..255 base shadow alpha.
   * offset: how many pixels the shadow sits below the shape (default 2).
   * blur: 1 or 2 pixels of soft edge on the shadow (default 1).
   * below: extra sheet rows allowed below the frame (0 when the next frame
   *        row starts there). The shadow is clipped to the sheet and to
   *        rect.x .. rect.x + rect.w - 1 horizontally.
   *
   * Shape: every pixel with alpha > 0 in the frame. The silhouette is squashed
   * vertically to one quarter of its height (rounded, at least 1 px), anchored
   * at the feet (the lowest shape pixel) and moved down by offset. Horizontal
   * positions stay the same. Shadow pixels are only written where the frame
   * pixel is fully transparent (alpha 0), so the sprite is never painted over.
   * Soft edge: outside the solid shadow, alpha falls off linearly over blur
   * pixels: factor = (blur + 1 - d) / (blur + 1) for Chebyshev distance d.
   *
   * Returns { written, clipped }. clipped is true when a visible shadow pixel
   * would fall below the allowed bottom (frame bottom + below, clipped to the
   * sheet) and was left out. Works in place on data.
   */
  function shadowFrame(data, sheetW, sheetH, rect, color, alpha, offset, blur, below) {
    var x0 = Math.max(0, rect.x | 0), y0 = Math.max(0, rect.y | 0);
    var x1 = Math.min(sheetW, (rect.x | 0) + (rect.w | 0));
    var y1 = Math.min(sheetH, (rect.y | 0) + (rect.h | 0));
    var fw = x1 - x0, fh = y1 - y0;
    if (fw <= 0 || fh <= 0) return { written: 0, clipped: false };
    offset = Math.max(0, Math.floor(Number(offset) || 0));
    blur = Math.floor(Number(blur) || 0);
    if (blur < 0) blur = 0;
    if (blur > 8) blur = 8;
    below = Math.max(0, Math.floor(Number(below) || 0));
    var cr = clampByte(color && color.r !== undefined ? color.r : 0);
    var cg = clampByte(color && color.g !== undefined ? color.g : 0);
    var cb = clampByte(color && color.b !== undefined ? color.b : 0);
    var ca = clampByte(alpha === undefined ? 153 : alpha);

    // Find the solid shape bounds inside the frame (local coords).
    var minX = fw, maxX = -1, minY = fh, maxY = -1;
    for (var ly = 0; ly < fh; ly++) {
      for (var lx = 0; lx < fw; lx++) {
        var si = ((y0 + ly) * sheetW + x0 + lx) * 4;
        if (data[si + 3] === 0) continue;
        if (lx < minX) minX = lx;
        if (lx > maxX) maxX = lx;
        if (ly < minY) minY = ly;
        if (ly > maxY) maxY = ly;
      }
    }
    if (maxX < 0) return { written: 0, clipped: false };

    // Squash the whole silhouette flat, anchored at the feet, then offset down.
    var shapeH = maxY - minY + 1;
    var bandH = Math.max(1, Math.round(shapeH * 0.25));
    var bandTop = maxY + offset - bandH + 1;
    var bandBottom = maxY + offset;
    var allowedH = Math.min(sheetH - y0, fh + below);
    if (allowedH < 1) allowedH = 1;
    var maskH = Math.max(allowedH, bandBottom + 1);
    var mask = new Uint8Array(fw * maskH);
    for (ly = minY; ly <= maxY; ly++) {
      var rel = ly - minY;
      var sy = bandTop + Math.min(bandH - 1, Math.floor(rel * bandH / shapeH));
      if (sy < 0) sy = 0;
      for (lx = minX; lx <= maxX; lx++) {
        var pix = ((y0 + ly) * sheetW + x0 + lx) * 4;
        if (data[pix + 3] !== 0) mask[sy * fw + lx] = 1;
      }
    }

    var written = 0, clipped = false;
    var yStart = Math.max(0, bandTop - blur);
    var yEnd = bandBottom + blur;
    for (sy = yStart; sy <= yEnd; sy++) {
      for (lx = 0; lx < fw; lx++) {
        var best = blur + 1;
        for (var dy = -blur; dy <= blur; dy++) {
          var my = sy + dy;
          if (my < 0 || my >= maskH) continue;
          var ady = dy < 0 ? -dy : dy;
          if (ady >= best) continue;
          for (var dx = -blur; dx <= blur; dx++) {
            var mx = lx + dx;
            if (mx < 0 || mx >= fw) continue;
            if (!mask[my * fw + mx]) continue;
            var adx = dx < 0 ? -dx : dx;
            var d = adx > ady ? adx : ady;
            if (d < best) best = d;
          }
        }
        if (best > blur) continue;
        var a = best === 0 ? ca : Math.round(ca * (blur + 1 - best) / (blur + 1));
        if (a < 1) continue;
        if (sy >= allowedH) { clipped = true; continue; }
        var sheetY = y0 + sy, sheetX = x0 + lx;
        if (sheetY < 0 || sheetY >= sheetH || sheetX < 0 || sheetX >= sheetW) { clipped = true; continue; }
        var di = (sheetY * sheetW + sheetX) * 4;
        if (data[di + 3] !== 0) continue; // never paint over the sprite or any solid pixel
        data[di] = cr;
        data[di + 1] = cg;
        data[di + 2] = cb;
        data[di + 3] = a;
        written++;
      }
    }
    return { written: written, clipped: clipped };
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
    colorsFromImage: colorsFromImage,
    recolorNearest: recolorNearest,
    recolorRamp: recolorRamp,
    buildRamps: buildRamps,
    defaultOutlineColor: defaultOutlineColor,
    outlineFrame: outlineFrame,
    shadowFrame: shadowFrame,
    stampPatch: stampPatch,
    saveRect: saveRect,
    restoreRect: restoreRect,
    copyPixels: copyPixels
  };

  root.PixelSmithSpriteCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
