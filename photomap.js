/*
 * PixelSmith photo to map. No DOM here, so Node can test it alone.
 *
 * It turns a photo into a map grid and tile choices:
 *  1. Scale the photo to the chosen cells wide, with the height following
 *     the photo shape (a 1600 x 960 photo at 50 cells wide makes a 50 x 30
 *     map; an 896 x 608 photo at 50 cells wide makes a 50 x 34 map).
 *  2. Average the pixels inside each scaled photo cell to get its colour,
 *     snap it to the nearest tileset colour, and find up to two main
 *     colours in each tile. For Light and Strong clean up only, a denoise
 *     step replaces each cell colour with the median of itself and its 8
 *     neighbours before picking. Off keeps the raw photo grid.
 *  3. Score every tile with plain RGB distance. The score averages two
 *     directions: each photo colour to its nearest tile colour, and each
 *     tile colour to its nearest photo colour. The weights are the share of
 *     pixels in each main colour, so busy cells care most about their two
 *     biggest colours.
 *  4. Reject prop, cut-out, hole and outline tiles: tiles with average alpha
 *     under 90% full or average brightness under 60 of 255. They never show
 *     on flat ground; they are allowed only on a cell with a strong colour
 *     edge (neighbour distance over 60) on the matching tile side, where at
 *     least 3 of its 8 neighbours share its colour. Otherwise the cell picks
 *     the closest plain tile. Edge and corner role tiles also stay off flat
 *     ground (near an edge or dark line only).
 *  5. Use the seed and jitter amount to add a small random offset to the
 *     scores, so close tiles can swap and a new seed can pick a new mix.
 *  6. Run the same blended edge pass as seed maps on the joins (edge tiles
 *     on straight joins; corners too for "strong"), using MapTiles.
 *  7. Clean up pass (Off, Light or Strong): swap a cell whose tile differs
 *     from most of its 8 neighbours to their majority tile. Light swaps lone
 *     strays; Strong also swaps cells where most neighbours use another
 *     tile. Then a light seeded pass gives a few flat ground cells another
 *     ground variant.
 */
(function (root) {
  "use strict";

  var MapTiles = root.PixelSmithMapTiles ||
    (typeof require === "function" ? require("./maptiles.js") : null);

  var ALPHA_CUT = 128;       // pixels below this alpha count as clear
  var ALPHA_MIN_FULL = 0.9;  // tiles under 90% average alpha are prop / cut-out tiles
  var DARK_TILE_LUM = 60;    // tiles under this average brightness are outline / hole tiles
  var PLAIN_DIFF = 40;       // solid pixels within this RGB distance of the tile main colour
  var PLAIN_SHARE = 0.55;    // share of solid pixels needed for a plain ground tile
  var SEMI_ALPHA = 200;      // pixels under this alpha are see-through (shadow / overlay)
  var SEMI_SHARE = 0.02;     // more than this share of under-200 pixels is not plain ground
  var EDGE_DIFF = 60;        // RGB distance over this between neighbours counts as an edge
  var DARK_LUM = 85;         // average cell brightness under this = dark line
  var DARK_FRAC = 0.2;       // or this share of very dark pixels
  var DARK_PIXEL = 60;       // pixel brightness under this counts as very dark
  var SECOND_SHARE = 0.12;   // second main colour must hold this share of pixels
  var CLEAN_LIGHT_MAX_OWN = 1;   // Light swaps a cell when at most 1 neighbour uses its tile
  var CLEAN_STRONG_MAX_OWN = 3;  // Strong swaps when most neighbours use another tile
  var CLEAN_MAJORITY = 5;        // the majority tile holds at least this many of 8 spots
  var VARIANT_LIGHT = 0.12;      // share of flat ground cells that get another variant
  var VARIANT_STRONG = 0.18;
  var TOL = 64;              // RGB distance that counts as the same colour family
  var TOL2 = TOL * TOL;
  var JITTER_SCALE = 150;    // 100% jitter can add up to this much RGB distance
  var SAMPLE_MAX = 64;       // samples per side for very large photo cells
  var MIN_SIDE = 8;          // Cells wide lower limit (same in the page)
  var MAX_SIDE = 200;        // same map side limit as the seed maps

  function clamp(n, lo, hi) {
    if (n < lo) return lo;
    if (n > hi) return hi;
    return n;
  }

  function hashSeed(str) {
    str = String(str);
    var h = 2166136261 >>> 0;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rgbDist(a, b) {
    var dr = a.r - b.r, dg = a.g - b.g, db = a.b - b.b;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }

  /*
   * Cell count for a photo and a chosen cells wide. The photo is scaled to
   * that many cells across, and the height follows the photo shape (rounded
   * to the nearest cell). Cells wide is kept between 8 and 200. A missing or
   * bad cells wide value falls back to one cell per tileset tile across the
   * photo, also kept in that range.
   */
  function cellGrid(photoW, photoH, tileSize, cellsW, minSide) {
    photoW = Math.max(1, Math.floor(photoW) || 1);
    photoH = Math.max(1, Math.floor(photoH) || 1);
    tileSize = tileSize > 0 ? tileSize : 32;
    var lo = minSide > 0 ? minSide : MIN_SIDE;
    var n = Number(cellsW);
    var cols;
    if (!isFinite(n) || n < 1) {
      cols = Math.round(photoW / tileSize);
    } else {
      cols = Math.round(n);
    }
    cols = clamp(cols, lo, MAX_SIDE);
    var rows = Math.round(cols * photoH / photoW);
    rows = clamp(rows, 1, MAX_SIDE);
    return { cols: cols, rows: rows };
  }

  function samplePixels(data, stride, x0, y0, rw, rh, step) {
    var rs = [], gs = [], bs = [];
    var lumSum = 0, dark = 0, alphaSum = 0;
    var y, x, i, r, g, b, lum, a;
    for (y = y0; y < y0 + rh; y += step) {
      for (x = x0; x < x0 + rw; x += step) {
        i = (y * stride + x) * 4;
        a = data[i + 3];
        alphaSum += a;
        if (a < ALPHA_CUT) continue;
        r = data[i];
        g = data[i + 1];
        b = data[i + 2];
        rs.push(r);
        gs.push(g);
        bs.push(b);
        lum = 0.299 * r + 0.587 * g + 0.114 * b;
        lumSum += lum;
        if (lum < DARK_PIXEL) dark++;
      }
    }
    return { rs: rs, gs: gs, bs: bs, lumSum: lumSum, dark: dark, n: rs.length, alphaSum: alphaSum };
  }

  function binCentre(key) {
    return {
      r: ((key >> 8) & 15) * 16 + 8,
      g: ((key >> 4) & 15) * 16 + 8,
      b: (key & 15) * 16 + 8
    };
  }

  /*
   * Up to two main colours from sampled opaque pixels.
   * Weight is the share of pixels in that colour family, normalised over
   * the families that are kept.
   */
  function analyseSamples(s) {
    var n = s.n;
    if (!n) {
      return { colours: [], lum: 0, darkFrac: 0, opaque: 0 };
    }
    var bins = {};
    var i, key, r, g, b, bin, k;
    for (i = 0; i < n; i++) {
      r = s.rs[i]; g = s.gs[i]; b = s.bs[i];
      key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      bin = bins[key];
      if (!bin) {
        bin = { key: key, n: 0 };
        bins[key] = bin;
      }
      bin.n++;
    }

    function gather(key, skip) {
      var c = binCentre(key);
      var cr = c.r, cg = c.g, cb = c.b;
      var sr = 0, sg = 0, sb = 0, count = 0;
      for (var j = 0; j < n; j++) {
        var pr = s.rs[j], pg = s.gs[j], pb = s.bs[j];
        if (skip) {
          var er = pr - skip.r, eg = pg - skip.g, eb = pb - skip.b;
          if (er * er + eg * eg + eb * eb <= TOL2) continue;
        }
        var dr = pr - cr, dg = pg - cg, db = pb - cb;
        if (dr * dr + dg * dg + db * db > TOL2) continue;
        sr += pr; sg += pg; sb += pb; count++;
      }
      if (!count) return null;
      return {
        r: Math.round(sr / count),
        g: Math.round(sg / count),
        b: Math.round(sb / count),
        count: count
      };
    }

    var top = null;
    for (k in bins) {
      if (!Object.prototype.hasOwnProperty.call(bins, k)) continue;
      bin = bins[k];
      if (!top || bin.n > top.n || (bin.n === top.n && bin.key < top.key)) top = bin;
    }
    var first = gather(top.key, null);
    if (!first) {
      // All samples fell outside the top bin's tolerance: use their mean.
      var sr = 0, sg = 0, sb = 0;
      for (i = 0; i < n; i++) { sr += s.rs[i]; sg += s.gs[i]; sb += s.bs[i]; }
      first = { r: Math.round(sr / n), g: Math.round(sg / n), b: Math.round(sb / n), count: n };
    }

    var second = null;
    var remBins = {};
    for (i = 0; i < n; i++) {
      if (rgbDist({ r: s.rs[i], g: s.gs[i], b: s.bs[i] }, first) <= TOL) continue;
      r = s.rs[i]; g = s.gs[i]; b = s.bs[i];
      key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      bin = remBins[key];
      if (!bin) {
        bin = { key: key, n: 0 };
        remBins[key] = bin;
      }
      bin.n++;
    }
    var top2 = null;
    for (k in remBins) {
      if (!Object.prototype.hasOwnProperty.call(remBins, k)) continue;
      bin = remBins[k];
      if (!top2 || bin.n > top2.n || (bin.n === top2.n && bin.key < top2.key)) top2 = bin;
    }
    if (top2) {
      second = gather(top2.key, first);
      if (second && second.count < n * SECOND_SHARE) second = null;
    }

    var colours = [];
    var total = first.count + (second ? second.count : 0);
    if (second && second.count > first.count) {
      var tmp = first;
      first = second;
      second = tmp;
    }
    colours.push({ r: first.r, g: first.g, b: first.b, w: first.count / total });
    if (second) {
      colours.push({ r: second.r, g: second.g, b: second.b, w: second.count / total });
    }

    return {
      colours: colours,
      lum: s.lumSum / n,
      darkFrac: s.dark / n,
      opaque: n
    };
  }

  /*
   * Read every full tile from a sheet. The pixel part does not depend on the
   * sort roles; generatePhotoMap applies the roles separately.
   */
  function buildTileProfiles(data, sheetW, sheetH, tileSize) {
    tileSize = Math.floor(tileSize) || 32;
    var cols = Math.floor(sheetW / tileSize);
    var rows = Math.floor(sheetH / tileSize);
    var profiles = [];
    var cy, cx;
    for (cy = 0; cy < rows; cy++) {
      for (cx = 0; cx < cols; cx++) {
        var s = samplePixels(data, sheetW, cx * tileSize, cy * tileSize, tileSize, tileSize, 1);
        var total = tileSize * tileSize;
        var clearFraction = (total - s.n) / total;
        var alphaFraction = s.alphaSum / (total * 255);
        var info = analyseSamples(s);
        var lowAlpha = alphaFraction < ALPHA_MIN_FULL;
        var veryDark = s.n > 0 && info.lum < DARK_TILE_LUM;
        var mainCol = info.colours.length ? info.colours[0] : null;
        var nearMain = 0;
        if (mainCol) {
          for (var pi3 = 0; pi3 < s.n; pi3++) {
            var mdr = s.rs[pi3] - mainCol.r;
            var mdg = s.gs[pi3] - mainCol.g;
            var mdb = s.bs[pi3] - mainCol.b;
            if (mdr * mdr + mdg * mdg + mdb * mdb <= PLAIN_DIFF * PLAIN_DIFF) nearMain++;
          }
        }
        var plainShare = s.n ? nearMain / s.n : 0;
        // Opacity rule: count every pixel under alpha 200, including clear ones.
        // Also note a see-through pixel touching a solid pixel in the same tile.
        var semiCount = 0, semiNextSolid = false;
        var tileY0 = cy * tileSize, tileX0 = cx * tileSize;
        function tileAlpha(lx, ly) {
          return data[((tileY0 + ly) * sheetW + (tileX0 + lx)) * 4 + 3];
        }
        for (var ty2 = 0; ty2 < tileSize; ty2++) {
          for (var tx2 = 0; tx2 < tileSize; tx2++) {
            if (tileAlpha(tx2, ty2) >= SEMI_ALPHA) continue;
            semiCount++;
            if (!semiNextSolid) {
              if ((tx2 > 0 && tileAlpha(tx2 - 1, ty2) >= SEMI_ALPHA) ||
                  (tx2 < tileSize - 1 && tileAlpha(tx2 + 1, ty2) >= SEMI_ALPHA) ||
                  (ty2 > 0 && tileAlpha(tx2, ty2 - 1) >= SEMI_ALPHA) ||
                  (ty2 < tileSize - 1 && tileAlpha(tx2, ty2 + 1) >= SEMI_ALPHA)) {
                semiNextSolid = true;
              }
            }
          }
        }
        var under200Share = semiCount / total;
        var semiSeeThrough = under200Share > SEMI_SHARE || semiNextSolid;
        var plainGround = s.n > 0 && !lowAlpha && !veryDark && !semiSeeThrough && plainShare >= PLAIN_SHARE;
        profiles.push({
          index: profiles.length,
          cols: cols,
          rows: rows,
          clearFraction: clearFraction,
          alphaFraction: alphaFraction,
          lowAlpha: lowAlpha,
          veryDark: veryDark,
          restricted: !s.n || lowAlpha || veryDark,
          plainShare: plainShare,
          under200Share: under200Share,
          semiNextSolid: semiNextSolid,
          semiSeeThrough: semiSeeThrough,
          plainGround: plainGround,
          hasOpaque: s.n > 0,
          colours: info.colours,
          lum: info.lum,
          darkFrac: info.darkFrac
        });
      }
    }
    return profiles;
  }

  function nearestDist(colour, list) {
    var best = Infinity;
    for (var i = 0; i < list.length; i++) {
      var d = rgbDist(colour, list[i]);
      if (d < best) best = d;
    }
    return best;
  }

  /*
   * Simple RGB colour score: smaller is closer.
   * Weighted average of photo main colours to the tile, and tile main
   * colours back to the photo.
   */
  function scoreColours(photoColours, tileColours) {
    if (!photoColours.length || !tileColours.length) return 1e9;
    var i, sum = 0, wsum = 0;
    for (i = 0; i < photoColours.length; i++) {
      sum += photoColours[i].w * nearestDist(photoColours[i], tileColours);
      wsum += photoColours[i].w;
    }
    var photoSide = wsum ? sum / wsum : 0;
    sum = 0;
    wsum = 0;
    for (i = 0; i < tileColours.length; i++) {
      sum += tileColours[i].w * nearestDist(tileColours[i], photoColours);
      wsum += tileColours[i].w;
    }
    var tileSide = wsum ? sum / wsum : 0;
    return 0.5 * photoSide + 0.5 * tileSide;
  }

  /* Neighbour mask and shape, the same cases MapTiles uses. */
  var N = 1, E = 2, S = 4, W = 8;

  function boundaryMask(grid, w, h, x, y) {
    var cell = y * w + x;
    var isP = grid[cell] === 1;
    var mask = 0;
    if (y > 0 && (grid[cell - w] === 1) !== isP) mask |= N;
    if (x < w - 1 && (grid[cell + 1] === 1) !== isP) mask |= E;
    if (y < h - 1 && (grid[cell + w] === 1) !== isP) mask |= S;
    if (x > 0 && (grid[cell - 1] === 1) !== isP) mask |= W;
    return mask;
  }

  function shapeForMask(mask) {
    if (!mask) return "fill";
    var count = 0;
    if (mask & N) count++;
    if (mask & E) count++;
    if (mask & S) count++;
    if (mask & W) count++;
    if (count === 1) return "edge";
    if (count === 2) {
      if (mask === (N | S) || mask === (E | W)) return "edge";
      return "corner";
    }
    if (count === 3) return "corner";
    if (count === 4) return "corner";
    return "fill";
  }

  /*
   * Build the photo map.
   * opts:
   *   photo: { data, width, height } (ImageData or a plain object like it)
   *   profiles: result of buildTileProfiles
   *   roles: role per tile index (state.sort.roles)
   *   roleIndex: result of MapTiles.buildRoleIndex
   *   tileSize, cellsW, seed
   *   ground ("grass" | "dirt"), path ("grass" | "dirt")
   *   layers ("both" | "ground")
   *   blend ("off" | "light" | "strong")
   *   cleanUp ("off" | "light" | "strong"), default "light"
   *   jitter (0 to 100)
   * Returns { width, height, map, grid, tiles, notes }.
   */
  function generatePhotoMap(opts) {
    opts = opts || {};
    if (!opts.photo || !opts.photo.data) throw new Error("Photo pixels are missing.");
    if (!opts.profiles) throw new Error("Tile profiles are missing.");

    var photo = opts.photo;
    var data = photo.data;
    var pw = opts.photoWidth || photo.width;
    var ph = opts.photoHeight || photo.height;
    var tileSize = opts.tileSize > 0 ? opts.tileSize : 32;
    var size = cellGrid(pw, ph, tileSize, opts.cellsW, opts.minSide);
    var w = size.cols, h = size.rows;
    var n = w * h;
    var x, y, cell;

    var ground = opts.ground === "dirt" ? "dirt" : "grass";
    var pathGround = opts.path === "grass" ? "grass" : "dirt";
    var layersBoth = opts.layers !== "ground";
    var seedText = opts.seed === undefined || opts.seed === null ? "" : String(opts.seed);
    var jitter = Number(opts.jitter);
    if (!isFinite(jitter)) jitter = 0;
    jitter = clamp(jitter, 0, 100);
    var blend = opts.blend === "off" ? "off" : opts.blend === "light" ? "light" : "strong";
    var cleanUp = opts.cleanUp === "off" ? "off" : opts.cleanUp === "strong" ? "strong" : "light";
    var roles = opts.roles || null;
    var hasRoles = !!(roles && roles.length);
    var notes = [];
    var noteSeen = {};

    function addNote(text) {
      if (noteSeen[text]) return;
      noteSeen[text] = true;
      notes.push(text);
    }

    /*
     * 1. Colour, brightness and dark share for every scaled photo cell.
     * Each cell covers a block of photo pixels (the photo is scaled to w x h
     * cells). The cell colour is the average of the opaque pixels inside that
     * block. For very large blocks a regular grid of samples keeps it fast,
     * but every sample still counts in the average, so it is never one pixel.
     */
    var cells = new Array(n);
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        var x0 = Math.floor(x * pw / w);
        var x1 = Math.floor((x + 1) * pw / w);
        var y0 = Math.floor(y * ph / h);
        var y1 = Math.floor((y + 1) * ph / h);
        if (x1 <= x0) x1 = x0 + 1;
        if (y1 <= y0) y1 = y0 + 1;
        x0 = clamp(x0, 0, pw - 1);
        y0 = clamp(y0, 0, ph - 1);
        x1 = clamp(x1, x0 + 1, pw);
        y1 = clamp(y1, y0 + 1, ph);
        var rw = x1 - x0, rh = y1 - y0;
        var step = Math.max(1, Math.floor(Math.min(rw, rh) / SAMPLE_MAX));
        var sumR = 0, sumG = 0, sumB = 0, sumLum = 0, dark = 0, count = 0;
        for (var sy = y0; sy < y1; sy += step) {
          for (var sx = x0; sx < x1; sx += step) {
            var pi = (sy * pw + sx) * 4;
            if (data[pi + 3] < ALPHA_CUT) continue;
            var pr = data[pi], pg = data[pi + 1], pb = data[pi + 2];
            var plum = 0.299 * pr + 0.587 * pg + 0.114 * pb;
            sumR += pr; sumG += pg; sumB += pb;
            sumLum += plum;
            if (plum < DARK_PIXEL) dark++;
            count++;
          }
        }
        var cellColours = [];
        var meanLum = 0, meanDark = 0;
        if (count) {
          cellColours.push({
            r: Math.round(sumR / count),
            g: Math.round(sumG / count),
            b: Math.round(sumB / count),
            w: 1
          });
          meanLum = sumLum / count;
          meanDark = dark / count;
        }
        cells[y * w + x] = {
          colours: cellColours,
          lum: meanLum,
          darkFrac: meanDark,
          nearEdge: false,
          dark: meanLum < DARK_LUM || meanDark >= DARK_FRAC
        };
      }
    }

    /* 3. Tiles that this layer choice may use. */
    var baseAllowed = [];
    var i, p, role, parts, shape, isEdgeRole, isGroundRole, isPathRole;
    for (i = 0; i < opts.profiles.length; i++) {
      p = opts.profiles[i];
      if (!p.hasOpaque) continue;
      role = hasRoles ? String(roles[p.index] || "") : "";
      if (hasRoles) {
        parts = role.split("-");
        shape = parts[1] || "";
        isGroundRole = role.indexOf(ground + "-") === 0;
        isPathRole = role.indexOf(pathGround + "-") === 0;
        if (!isGroundRole && !(layersBoth && isPathRole)) continue;
        isEdgeRole = shape === "edge" || shape === "corner";
      } else {
        isEdgeRole = false;
      }
      baseAllowed.push({
        tileIndex: p.index,
        profile: p,
        role: role,
        edgeRole: isEdgeRole,
        restricted: !!p.restricted,
        plainGround: !!p.plainGround
      });
    }
    if (!baseAllowed.length) {
      // Odd tilesets with no matching roles still get a map, not a crash.
      for (i = 0; i < opts.profiles.length; i++) {
        p = opts.profiles[i];
        if (!p.hasOpaque) continue;
        baseAllowed.push({ tileIndex: p.index, profile: p, role: "", edgeRole: false, restricted: !!p.restricted, plainGround: !!p.plainGround });
      }
      addNote("No " + ground + (layersBoth ? " or " + pathGround : "") + " tiles with pixels were found, so the photo map uses other sheet tiles.");
    }
    if (!baseAllowed.length) {
      addNote("No tiles with pixels were found in the tileset.");
    }

    /*
     * Snap photo cell colours to the tileset's own plain colours before
     * scoring. Small dark details and JPEG noise then map to the nearest
     * usable tile colour instead of scoring as a separate dark or odd cell.
     * Restricted tiles (clear props, holes, dark outlines) are not in this
     * palette, so a stray dark cell snaps to a usable ground or path colour.
     */
    var palette = [];
    function addPalette(list) {
      for (var pi2 = 0; pi2 < list.length; pi2++) {
        var pcols = list[pi2].profile.colours;
        for (var pk = 0; pk < pcols.length; pk++) {
          palette.push({ r: pcols[pk].r, g: pcols[pk].g, b: pcols[pk].b });
        }
      }
    }
    var plainAllowed = [];
    for (i = 0; i < baseAllowed.length; i++) {
      if (!baseAllowed[i].restricted) plainAllowed.push(baseAllowed[i]);
    }
    addPalette(plainAllowed);
    if (!palette.length) addPalette(baseAllowed);
    if (palette.length) {
      for (i = 0; i < n; i++) {
        var snapCell = cells[i];
        if (!snapCell.colours.length) continue;
        var raw = snapCell.colours[0];
        var bestPal = palette[0];
        var bestPalDist = rgbDist(raw, bestPal);
        for (var pj = 1; pj < palette.length; pj++) {
          var pd = rgbDist(raw, palette[pj]);
          if (pd < bestPalDist) {
            bestPalDist = pd;
            bestPal = palette[pj];
          }
        }
        snapCell.colours = [{ r: bestPal.r, g: bestPal.g, b: bestPal.b, w: 1 }];
      }
    }

    function medianOf(arr) {
      arr.sort(function (a, b) { return a - b; });
      var m = arr.length >> 1;
      return arr.length % 2 ? arr[m] : Math.round((arr[m - 1] + arr[m]) / 2);
    }

    /*
     * 2. Denoise for Light and Strong clean up: each cell colour becomes the
     * median of itself and its 8 neighbours, per channel. Clean up Off keeps
     * the raw snapped photo grid. Picking and the edge test use this grid.
     */
    var pickColours = new Array(n);
    if (cleanUp === "off") {
      for (i = 0; i < n; i++) pickColours[i] = cells[i].colours;
    } else {
      for (y = 0; y < h; y++) {
        for (x = 0; x < w; x++) {
          var mrs = [], mgs = [], mbs = [];
          for (var oy = -1; oy <= 1; oy++) {
            for (var ox = -1; ox <= 1; ox++) {
              var mx = x + ox, my = y + oy;
              if (mx < 0 || mx >= w || my < 0 || my >= h) continue;
              var mc = cells[my * w + mx].colours[0];
              if (!mc) continue;
              mrs.push(mc.r); mgs.push(mc.g); mbs.push(mc.b);
            }
          }
          if (!mrs.length) {
            pickColours[y * w + x] = [];
          } else {
            var medCol = { r: medianOf(mrs), g: medianOf(mgs), b: medianOf(mbs) };
            var rawCol = cells[y * w + x].colours[0];
            // Keep a strong real feature (thin path, sharp edge) over the median.
            if (rawCol && rgbDist(rawCol, medCol) > EDGE_DIFF) {
              var keepRaw = { r: rawCol.r, g: rawCol.g, b: rawCol.b, w: 1 };
              pickColours[y * w + x] = [keepRaw];
            } else {
              pickColours[y * w + x] = [{ r: medCol.r, g: medCol.g, b: medCol.b, w: 1 }];
            }
          }
        }
      }
    }

    /*
     * 3. Edge rule: an edge means two neighbouring cell colours more than
     * EDGE_DIFF (60) apart. Store which of the 4 sides have a strong edge
     * and how many of the 8 neighbours share the cell colour. A restricted
     * tile may only be used when the cell has a strong side edge, at least 3
     * of its 8 neighbours share its colour, and, when the tile has a known
     * edge side, the edge is on that exact side.
     */
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        cell = y * w + x;
        var ownCol = pickColours[cell][0];
        var edgeMask = 0, shareCount = 0;
        if (ownCol) {
          for (var ey = -1; ey <= 1; ey++) {
            for (var ex = -1; ex <= 1; ex++) {
              if (!ex && !ey) continue;
              var enx = x + ex, eny = y + ey;
              if (enx < 0 || enx >= w || eny < 0 || eny >= h) continue;
              var otherCol = pickColours[eny * w + enx][0];
              if (!otherCol) continue;
              var ed = rgbDist(ownCol, otherCol);
              if (ed <= EDGE_DIFF) {
                shareCount++;
              } else if (ex === 0 && ey === -1) {
                edgeMask |= N;
              } else if (ex === 1 && ey === 0) {
                edgeMask |= E;
              } else if (ex === 0 && ey === 1) {
                edgeMask |= S;
              } else if (ex === -1 && ey === 0) {
                edgeMask |= W;
              }
            }
          }
        }
        var self = cells[cell];
        self.nearEdge = edgeMask !== 0;
        self.edgeMask = edgeMask;
        self.sameColour = shareCount;
        self.allowRestricted = edgeMask !== 0 && shareCount >= 3;
      }
    }

    var restrictedTiles = {};
    for (i = 0; i < opts.profiles.length; i++) {
      if (opts.profiles[i].restricted) restrictedTiles[i] = true;
    }

    /* Known edge side per tile, from the sort details (top, right, bottom, left). */
    var sideBits = { top: N, right: E, bottom: S, left: W };
    var tileSide = {};
    if (opts.roleIndex) {
      var groundsR = ["grass", "dirt"];
      var shapesR = ["edge", "corner"];
      for (var gr = 0; gr < groundsR.length; gr++) {
        var gi = opts.roleIndex[groundsR[gr]];
        if (!gi) continue;
        for (var sr = 0; sr < shapesR.length; sr++) {
          var arrR = gi[shapesR[sr]] || [];
          for (var ar = 0; ar < arrR.length; ar++) {
            var rEntry = arrR[ar];
            if (rEntry && rEntry.side && sideBits[rEntry.side]) {
              tileSide[rEntry.index] = sideBits[rEntry.side];
            }
          }
        }
      }
    }

    /* 4. Pick the closest tile for every cell, with prop/edge limits and jitter. */
    var tiles = new Int32Array(n);
    var noiseRange = (jitter / 100) * JITTER_SCALE;
    var usedFallback = false;
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        cell = y * w + x;
        var cinfo = cells[cell];
        var cellCols = pickColours[cell];
        var allowSpecial = cinfo.nearEdge || cinfo.dark;
        var allowRestrictedCell = cinfo.allowRestricted;
        var cand = [];
        if (!allowSpecial) {
          // Flat cell: only plain ground tiles (no dark strands, outlines or stray marks).
          for (i = 0; i < baseAllowed.length; i++) {
            var bf = baseAllowed[i];
            if (bf.restricted || bf.edgeRole || !bf.plainGround) continue;
            cand.push(bf);
          }
          if (!cand.length) {
            for (i = 0; i < baseAllowed.length; i++) {
              if (!baseAllowed[i].restricted && !baseAllowed[i].edgeRole) cand.push(baseAllowed[i]);
            }
            if (!cand.length) {
              for (i = 0; i < baseAllowed.length; i++) {
                if (!baseAllowed[i].restricted) cand.push(baseAllowed[i]);
              }
            }
            usedFallback = true;
          }
        } else {
          // Edge or dark cell: edge tiles, plain tiles and the prop rule stay as before.
          for (i = 0; i < baseAllowed.length; i++) {
            var b = baseAllowed[i];
            if (b.restricted) {
              if (!allowRestrictedCell) continue;
              var reqSide = tileSide[b.tileIndex];
              if (reqSide && !(cinfo.edgeMask & reqSide)) continue;
            }
            cand.push(b);
          }
          if (!cand.length) {
            for (i = 0; i < baseAllowed.length; i++) {
              if (!baseAllowed[i].restricted) cand.push(baseAllowed[i]);
            }
            if (!cand.length) cand = baseAllowed;
            usedFallback = true;
          }
        }
        if (!cand.length) {
          tiles[cell] = 0;
          continue;
        }
        if (!cellCols.length) {
          tiles[cell] = cand[0].tileIndex;
          continue;
        }
        var rng = mulberry32(hashSeed(seedText + "|" + cell + "|" + x + "," + y));
        var bestTile = cand[0].tileIndex;
        var bestScore = Infinity;
        for (i = 0; i < cand.length; i++) {
          var sc = scoreColours(cellCols, cand[i].profile.colours);
          if (noiseRange > 0) sc += rng() * noiseRange;
          if (sc < bestScore - 1e-9 ||
              (Math.abs(sc - bestScore) <= 1e-9 && cand[i].tileIndex < bestTile)) {
            bestScore = sc;
            bestTile = cand[i].tileIndex;
          }
        }
        tiles[cell] = bestTile;
      }
    }
    if (usedFallback) {
      addNote("The tileset has no plain ground tiles for some flat cells, so those cells use another sheet tile.");
    }

    /* 5. Grid: 0 = ground layer, 1 = path layer, from the picked tile roles. */
    var grid = new Uint8Array(n);
    for (i = 0; i < n; i++) {
      if (hasRoles && String(roles[tiles[i]] || "").indexOf(pathGround + "-") === 0) {
        grid[i] = 1;
      }
    }

    /* 6. Blended edge pass on joins, using MapTiles like seed maps do. */
    if (blend !== "off" && MapTiles && opts.roleIndex) {
      for (y = 0; y < h; y++) {
        for (x = 0; x < w; x++) {
          cell = y * w + x;
          var mask = boundaryMask(grid, w, h, x, y);
          if (!mask) continue;
          var wantShape = shapeForMask(mask);
          if (blend === "light" && wantShape !== "edge") continue;
          var ownGround = grid[cell] === 1 ? pathGround : ground;
          var rep = MapTiles.chooseCellAt(grid, w, h, x, y, opts.roleIndex, { ground: ground, path: pathGround });
          var repRole = hasRoles ? String(roles[rep] || "") : "";
          var hasShape = !hasRoles || repRole.indexOf(ownGround + "-" + wantShape) === 0;
          if (hasShape) {
            tiles[cell] = rep;
          } else {
            addNote("No " + ownGround + " " + wantShape + " tiles in the sort, so photo tiles stay on the join.");
          }
        }
      }
    }

    function layerOfTile(ti) {
      if (!hasRoles) return 0;
      return String(roles[ti] || "").indexOf(pathGround + "-") === 0 ? 1 : 0;
    }

    /* True when removing this path cell would split its path neighbours. */
    function pathWouldBreak(g, gw, gh, px, py) {
      if (g[py * gw + px] !== 1) return false;
      var pn = [];
      for (var qy = -1; qy <= 1; qy++) {
        for (var qx = -1; qx <= 1; qx++) {
          if (!qx && !qy) continue;
          var ax = px + qx, ay = py + qy;
          if (ax < 0 || ax >= gw || ay < 0 || ay >= gh) continue;
          if (g[ay * gw + ax] === 1) pn.push([ax, ay]);
        }
      }
      if (pn.length < 2) return false;
      var seen = {};
      var stack = [pn[0]];
      seen[pn[0][1] * gw + pn[0][0]] = true;
      while (stack.length) {
        var cur = stack.pop();
        for (var sy2 = -1; sy2 <= 1; sy2++) {
          for (var sx2 = -1; sx2 <= 1; sx2++) {
            if (!sx2 && !sy2) continue;
            var bx = cur[0] + sx2, by3 = cur[1] + sy2;
            if (bx < 0 || bx >= gw || by3 < 0 || by3 >= gh) continue;
            if (bx === px && by3 === py) continue;
            var bi = by3 * gw + bx;
            if (seen[bi] || g[bi] !== 1) continue;
            seen[bi] = true;
            stack.push([bx, by3]);
          }
        }
      }
      for (var ni = 0; ni < pn.length; ni++) {
        if (!seen[pn[ni][1] * gw + pn[ni][0]]) return true;
      }
      return false;
    }

    function closestPlainTile(colour, layer) {
      var best = -1, bestScore = Infinity;
      for (var pass = 0; pass < 2 && best < 0; pass++) {
        for (var cj = 0; cj < plainAllowed.length; cj++) {
          var pa = plainAllowed[cj];
          if (layerOfTile(pa.tileIndex) !== layer) continue;
          if (pass === 0 && !pa.profile.plainGround) continue;
          var prole = String(pa.role || "");
          var isFill = prole === ground + "-fill" || prole === pathGround + "-fill";
          var sc = (isFill ? 0 : 1000) + (colour ? scoreColours([colour], pa.profile.colours) : 0);
          if (sc < bestScore || (sc === bestScore && (best < 0 || pa.tileIndex < best))) {
            bestScore = sc;
            best = pa.tileIndex;
          }
        }
      }
      return best;
    }

    function restrictedAllowedAt(cellIdx) {
      var cc = cells[cellIdx];
      if (!cc.allowRestricted) return false;
      var need = tileSide[tiles[cellIdx]];
      if (need && !(cc.edgeMask & need)) return false;
      return true;
    }

    /*
     * Replace restricted tiles that fail the edge rule, and (when clean up is
     * on) any restricted tile left after blending. A path cell keeps a plain
     * path tile so the path stays thin and unbroken; a plain ground tile is
     * never used where it would break the path.
     */
    for (i = 0; i < n; i++) {
      if (!restrictedTiles[tiles[i]]) continue;
      if (cleanUp === "off" && restrictedAllowedAt(i)) continue;
      var rx = i % w, ry2 = Math.floor(i / w);
      var rLayer = layerOfTile(tiles[i]);
      var rCol = pickColours[i][0];
      var keepPath = rLayer === 1 || grid[i] === 1 || pathWouldBreak(grid, w, h, rx, ry2);
      var plain = closestPlainTile(rCol, keepPath ? 1 : 0);
      if (plain < 0) plain = closestPlainTile(rCol, keepPath ? 0 : 1);
      if (plain >= 0) {
        tiles[i] = plain;
        grid[i] = layerOfTile(plain) === 1 ? 1 : 0;
      }
    }

    /*
     * 7. Clean up pass: any cell whose tile differs from most of its 8
     * neighbours goes to their majority tile. Light swaps lone strays only;
     * Strong also swaps cells where most neighbours use another tile. A cell
     * with a different layer (ground vs path) keeps the path unless it is a
     * lone cell with no same-tile neighbour and the path does not break.
     * Restricted tiles (clear, dark) never become a majority target.
     */
    if (cleanUp !== "off") {
      var cleanPasses = cleanUp === "strong" ? 2 : 1;
      var maxOwn = cleanUp === "strong" ? CLEAN_STRONG_MAX_OWN : CLEAN_LIGHT_MAX_OWN;
      for (var cp = 0; cp < cleanPasses; cp++) {
        var changed = false;
        for (y = 0; y < h; y++) {
          for (x = 0; x < w; x++) {
            cell = y * w + x;
            var ownTile = tiles[cell];
            var counts = {};
            for (var dy = -1; dy <= 1; dy++) {
              for (var dx = -1; dx <= 1; dx++) {
                if (!dx && !dy) continue;
                var nx = x + dx, ny = y + dy;
                if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
                var nt = tiles[ny * w + nx];
                counts[nt] = (counts[nt] || 0) + 1;
              }
            }
            var ownCount = counts[ownTile] || 0;
            if (ownCount > maxOwn) continue;
            var majTile = -1, majCount = 0;
            for (var mk in counts) {
              if (!Object.prototype.hasOwnProperty.call(counts, mk)) continue;
              var mkTile = Number(mk);
              var mkCount = counts[mk];
              if (mkCount > majCount || (mkCount === majCount && mkTile < majTile)) {
                majTile = mkTile;
                majCount = mkCount;
              }
            }
            if (majTile < 0 || majTile === ownTile) continue;
            if (majCount < CLEAN_MAJORITY) continue;
            if (restrictedTiles[majTile]) continue;
            if (layerOfTile(majTile) !== layerOfTile(ownTile)) {
              if (layerOfTile(ownTile) === 1) {
                if (ownCount > 0) continue;
                if (pathWouldBreak(grid, w, h, x, y)) {
                  var pathKeep = closestPlainTile(pickColours[cell][0], 1);
                  if (pathKeep >= 0 && pathKeep !== ownTile) {
                    tiles[cell] = pathKeep;
                    grid[cell] = 1;
                    changed = true;
                  }
                  continue;
                }
              } else if (ownCount > 0) {
                continue;
              }
            }
            tiles[cell] = majTile;
            grid[cell] = layerOfTile(majTile) === 1 ? 1 : 0;
            changed = true;
          }
        }
        if (!changed) break;
      }
    }

    /*
     * 8. Light pass: break up flat ground areas with the other ground
     * variants. Only cells whose existing neighbours all use the same plain
     * ground tile take part, and only a seeded share of them change.
     */
    if (cleanUp !== "off" && hasRoles) {
      var varChance = cleanUp === "strong" ? VARIANT_STRONG : VARIANT_LIGHT;
      var variants = [];
      for (i = 0; i < plainAllowed.length; i++) {
        if (plainAllowed[i].edgeRole) continue;
        if (!plainAllowed[i].profile.plainGround) continue;
        if (String(plainAllowed[i].role || "") === ground + "-fill") variants.push(plainAllowed[i]);
      }
      if (variants.length > 1) {
        for (y = 0; y < h; y++) {
          for (x = 0; x < w; x++) {
            cell = y * w + x;
            var baseTile = tiles[cell];
            var baseRole = String(roles[baseTile] || "");
            if (baseRole !== ground + "-fill") continue;
            var flat = true, nCount = 0;
            for (var vy = -1; vy <= 1; vy++) {
              for (var vx = -1; vx <= 1; vx++) {
                if (!vx && !vy) continue;
                var vnx = x + vx, vny = y + vy;
                if (vnx < 0 || vnx >= w || vny < 0 || vny >= h) continue;
                nCount++;
                if (tiles[vny * w + vnx] !== baseTile) { flat = false; break; }
              }
              if (!flat) break;
            }
            if (!flat || nCount < 3) continue;
            var vRng = mulberry32(hashSeed(seedText + "|variant|" + cell));
            if (vRng() >= varChance) continue;
            var cellCol = pickColours[cell][0];
            var options = [];
            for (i = 0; i < variants.length; i++) {
              if (variants[i].tileIndex === baseTile) continue;
              var vScore = cellCol ? scoreColours([cellCol], variants[i].profile.colours) : 0;
              options.push({ tileIndex: variants[i].tileIndex, score: vScore });
            }
            if (!options.length) continue;
            options.sort(function (a, b) { return a.score - b.score || a.tileIndex - b.tileIndex; });
            var pickFrom = Math.min(options.length, 3);
            var pick = options[Math.floor(vRng() * pickFrom) % pickFrom];
            tiles[cell] = pick.tileIndex;
          }
        }
      }
    }

    /*
     * 9. Edge cross pass: when a cross was read from the sheet, pick the
     * tile for each cell from its grass sides (neighbours that are grass or
     * the outside of the picture). A missing pattern falls back to the
     * closest pattern and is counted.
     */
    if (opts.cross && opts.cross.ok && opts.cross.patterns) {
      var cross = opts.cross;
      var fallbackCount = 0, fallbackNames = {}, fallbackList = [];
      for (y = 0; y < h; y++) {
        for (x = 0; x < w; x++) {
          cell = y * w + x;
          var grassMask = 0;
          if (y === 0 || grid[cell - w] === 0) grassMask |= N;
          if (x === w - 1 || grid[cell + 1] === 0) grassMask |= E;
          if (y === h - 1 || grid[cell + w] === 0) grassMask |= S;
          if (x === 0 || grid[cell - 1] === 0) grassMask |= W;
          var pickMask = grassMask;
          if (cross.patterns[pickMask] === undefined) {
            pickMask = nearestCrossMask(cross, grassMask);
            fallbackCount++;
            var fName = crossKind(pickMask);
            if (!fallbackNames[fName]) { fallbackNames[fName] = 0; fallbackList.push(fName); }
            fallbackNames[fName]++;
          }
          tiles[cell] = cross.patterns[pickMask];
        }
      }
      if (fallbackCount > 0) {
        addNote(fallbackCount + (fallbackCount === 1 ? " cell used" : " cells used") + " a fallback: " +
          fallbackList.map(function (nm) { return nm + (fallbackNames[nm] > 1 ? " (" + fallbackNames[nm] + ")" : ""); }).join(", ") + ".");
      }
    }

    var map = {
      seed: seedText,
      width: w,
      height: h,
      grid: grid,
      photo: true,
      photoWidth: pw,
      photoHeight: ph
    };
    return {
      width: w,
      height: h,
      cols: w,
      rows: h,
      map: map,
      grid: grid,
      tiles: tiles,
      notes: notes
    };
  }

  /* ---------- Edge cross (step 33) ---------- */

  /*
   * Read a dirt ring around a grass patch from a box on the tile sheet.
   * The box is in tile cells. Tiles that are not clean (empty, mixed, or
   * not fitting the tile grid) are dropped. Each clean tile is stored as a
   * 4 side pattern: which sides have a grass border. Returns the best tile
   * per pattern plus a short result line.
   */
  var SIDE_N = 1, SIDE_E = 2, SIDE_S = 4, SIDE_W = 8;
  var CROSS_KINDS = [
    { mask: 15, name: "Fill" },
    { mask: 14, name: "Edge top" },
    { mask: 11, name: "Edge bottom" },
    { mask: 7, name: "Edge left" },
    { mask: 13, name: "Edge right" },
    { mask: 6, name: "Corner top left" },
    { mask: 12, name: "Corner top right" },
    { mask: 9, name: "Corner bottom right" },
    { mask: 3, name: "Corner bottom left" },
    { mask: 4, name: "Inner top left" },
    { mask: 2, name: "Inner top right" },
    { mask: 1, name: "Inner bottom left" },
    { mask: 8, name: "Inner bottom right" },
    { mask: 0, name: "Plain dirt" }
  ];
  function crossKind(mask) {
    for (var i = 0; i < CROSS_KINDS.length; i++) if (CROSS_KINDS[i].mask === mask) return CROSS_KINDS[i].name;
    return "Fill";
  }
  function kindGroup(mask) {
    var bits = (mask & 1 ? 1 : 0) + (mask & 2 ? 1 : 0) + (mask & 4 ? 1 : 0) + (mask & 8 ? 1 : 0);
    if (mask === 0) return "plain";
    if (bits === 4) return "fill";
    if (bits === 3) return "edge";
    if (bits === 2) return (mask === 5 || mask === 10) ? "strip" : "corner";
    if (bits === 1) return "inner";
    return "other";
  }
  function avgPixels(data, sw, x0, y0, rw, rh) {
    var sr = 0, sg = 0, sb = 0, n = 0;
    for (var y = y0; y < y0 + rh; y++) {
      for (var x = x0; x < x0 + rw; x++) {
        var i = (y * sw + x) * 4;
        if (data[i + 3] < ALPHA_CUT) continue;
        sr += data[i]; sg += data[i + 1]; sb += data[i + 2]; n++;
      }
    }
    return n ? { r: Math.round(sr / n), g: Math.round(sg / n), b: Math.round(sb / n), n: n } : null;
  }
  function readEdgeCross(data, sheetW, sheetH, tileSize, box) {
    var ts = Math.floor(tileSize) || 32;
    var res = { ok: false, patterns: {}, tiles: {}, kinds: {}, text: "Edges: no cross box set.", fallbackText: "", grass: null, dirt: null, read: 0, error: "" };
    if (!data || !box) return res;
    var bx0 = Math.max(0, Math.round(box.x)), by0 = Math.max(0, Math.round(box.y));
    var bx1 = Math.round(box.x + box.w), by1 = Math.round(box.y + box.h);
    if (bx1 <= bx0 || by1 <= by0) { res.error = "The Edge cross box is empty."; return res; }
    var totalCols = Math.floor(sheetW / ts), totalRows = Math.floor(sheetH / ts);
    var cx0 = Math.max(0, Math.ceil(bx0 / ts)), cy0 = Math.max(0, Math.ceil(by0 / ts));
    var cx1 = Math.min(totalCols, Math.floor(bx1 / ts)), cy1 = Math.min(totalRows, Math.floor(by1 / ts));
    if (cx1 <= cx0 || cy1 <= cy0) { res.error = "The Edge cross box is too small for one tile."; return res; }
    var band = Math.max(1, Math.round(ts / 8));
    var cut = Math.floor(ts * 0.2);
    var span = ts - 2 * cut;
    var samples = [];
    var cy, cx;
    function tileSample(tx, ty) {
      var px = tx * ts, py = ty * ts;
      var c0 = Math.floor(ts * 0.3), cw = Math.max(1, ts - 2 * c0);
      var centre = avgPixels(data, sheetW, px + c0, py + c0, cw, cw);
      var sides = {
        1: avgPixels(data, sheetW, px + cut, py, span, band),
        4: avgPixels(data, sheetW, px + cut, py + ts - band, span, band),
        8: avgPixels(data, sheetW, px, py + cut, band, span),
        2: avgPixels(data, sheetW, px + ts - band, py + cut, band, span)
      };
      return { cx: tx, cy: ty, index: ty * totalCols + tx, centre: centre, sides: sides };
    }
    /* Grass colour = centre of the cross box (the grass patch). */
    var midX = Math.floor((cx0 + cx1) / 2), midY = Math.floor((cy0 + cy1) / 2);
    var mid = tileSample(Math.min(totalCols - 1, midX), Math.min(totalRows - 1, midY));
    if (!mid.centre) { res.error = "The middle of the Edge cross box is empty."; return res; }
    var grass = { r: mid.centre.r, g: mid.centre.g, b: mid.centre.b };
    res.grass = grass;
    for (cy = cy0; cy < cy1; cy++) for (cx = cx0; cx < cx1; cx++) samples.push(tileSample(cx, cy));
    /* Dirt colour = the most common border colour far from the grass colour. */
    var bins = {};
    samples.forEach(function (s) {
      [1, 2, 4, 8].forEach(function (k) {
        var c = s.sides[k];
        if (!c || rgbDist(c, grass) < 45) return;
        var key = ((c.r >> 4) << 8) | ((c.g >> 4) << 4) | (c.b >> 4);
        var b = bins[key] || (bins[key] = { n: 0, r: 0, g: 0, b: 0 });
        b.n++; b.r += c.r; b.g += c.g; b.b += c.b;
      });
    });
    var bestBin = null;
    for (var bk in bins) if (Object.prototype.hasOwnProperty.call(bins, bk)) {
      if (!bestBin || bins[bk].n > bestBin.n) bestBin = bins[bk];
    }
    var dirt = bestBin ? { r: Math.round(bestBin.r / bestBin.n), g: Math.round(bestBin.g / bestBin.n), b: Math.round(bestBin.b / bestBin.n) } : null;
    if (!dirt) { res.error = "Could not find a second colour in the Edge cross box."; return res; }
    res.dirt = dirt;
    var TOL = 80;
    var pairs = {};
    samples.forEach(function (s) {
      if (!s.centre) return;
      var dC = rgbDist(s.centre, grass), dD = rgbDist(s.centre, dirt);
      if (Math.min(dC, dD) > TOL) return; /* mixed tile: drop */
      var mask = 0, clean = true;
      var keys = [1, 2, 4, 8];
      for (var ki = 0; ki < keys.length; ki++) {
        var k = keys[ki], c = s.sides[k];
        if (!c) { clean = false; break; }
        var cg = rgbDist(c, grass), cd = rgbDist(c, dirt);
        if (cd < cg && cd <= TOL) continue;
        if (cg < cd && cg <= TOL) { mask |= k; continue; }
        clean = false; break;
      }
      if (!clean) return; /* partly cut or unclear tile: drop */
      var centreIsGrass = dC <= dD;
      var wantGrassCentre = (mask === 15 || kindGroup(mask) === "edge" || kindGroup(mask) === "corner");
      var score = (centreIsGrass === wantGrassCentre ? 2 : 0) + (Math.abs(dC - dD) / 255);
      var rec = pairs[mask];
      if (!rec || score > rec.score) pairs[mask] = { index: s.index, score: score, cx: s.cx, cy: s.cy };
    });
    var counts = { fill: 0, edge: 0, corner: 0, inner: 0, plain: 0 };
    for (var mk in pairs) if (Object.prototype.hasOwnProperty.call(pairs, mk)) {
      var m = Number(mk);
      res.patterns[m] = pairs[mk].index;
      res.tiles[m] = pairs[mk];
      var grp = kindGroup(m);
      if (grp === "plain") counts.plain++;
      else if (grp === "fill" || grp === "edge" || grp === "corner" || grp === "inner") counts[grp]++;
      res.kinds[m] = grp;
    }
    res.read = Object.keys(res.patterns).length;
    if (!res.read) { res.error = "No clean tiles were found inside the Edge cross box."; return res; }
    res.ok = true;
    var parts = [];
    if (counts.fill) parts.push(counts.fill + " fill");
    if (counts.edge) parts.push(counts.edge + " edges");
    if (counts.corner) parts.push(counts.corner + " corners");
    if (counts.inner) parts.push(counts.inner + " inner");
    if (counts.plain) parts.push(counts.plain + " plain dirt");
    res.text = "Edge cross: " + res.read + " tiles read (" + parts.join(", ") + ")";
    return res;
  }
  /* Closest pattern present in the cross: fewest side bits that differ. */
  function nearestCrossMask(cross, mask) {
    var best = -1, bestBits = 99, bestExtra = 99;
    for (var k in cross.patterns) if (Object.prototype.hasOwnProperty.call(cross.patterns, k)) {
      var km = Number(k);
      var diff = km ^ mask;
      var bits = (diff & 1 ? 1 : 0) + (diff & 2 ? 1 : 0) + (diff & 4 ? 1 : 0) + (diff & 8 ? 1 : 0);
      var extra = Math.abs((km & 1 ? 1 : 0) + (km & 2 ? 1 : 0) + (km & 4 ? 1 : 0) + (km & 8 ? 1 : 0) - ((mask & 1 ? 1 : 0) + (mask & 2 ? 1 : 0) + (mask & 4 ? 1 : 0) + (mask & 8 ? 1 : 0)));
      if (bits < bestBits || (bits === bestBits && extra < bestExtra)) { best = km; bestBits = bits; bestExtra = extra; }
    }
    return best;
  }

  var api = {
    MIN_SIDE: MIN_SIDE,
    MAX_SIDE: MAX_SIDE,
    cellGrid: cellGrid,
    buildTileProfiles: buildTileProfiles,
    generatePhotoMap: generatePhotoMap,
    readEdgeCross: readEdgeCross,
    nearestCrossMask: nearestCrossMask,
    crossKind: crossKind,
    scoreColours: scoreColours,
    rgbDist: rgbDist
  };

  root.PixelSmithPhotoMap = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
