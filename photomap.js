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
   * Step 41: edge ring only tiles.
   * grid value 1 is the ring ground (the Ground label) and 0 is the patch
   * (Fill and edge labels). These helpers never read roles, saved labels or
   * old sort picks. The cross box is the only source of tile indices.
   */
  function crossCellWant(grid, w, h, x, y, layersBoth) {
    var isGround = layersBoth && x >= 0 && x < w && y >= 0 && y < h && grid[y * w + x] === 1;
    if (isGround) return { ground: true, label: "Ground" };
    var gMask = 0;
    if (layersBoth) {
      if (x >= 0 && x < w && y - 1 >= 0 && y - 1 < h && grid[(y - 1) * w + x] === 1) gMask |= N;
      if (x + 1 >= 0 && x + 1 < w && y >= 0 && y < h && grid[y * w + x + 1] === 1) gMask |= E;
      if (x >= 0 && x < w && y + 1 >= 0 && y + 1 < h && grid[(y + 1) * w + x] === 1) gMask |= S;
      if (x - 1 >= 0 && x - 1 < w && y >= 0 && y < h && grid[y * w + x - 1] === 1) gMask |= W;
    }
    if (CROSS_GROUND_MASK[gMask]) return { ground: false, label: CROSS_GROUND_MASK[gMask] };
    if (gMask === 0) {
      var diag = [["NW", -1, -1], ["NE", 1, -1], ["SE", 1, 1], ["SW", -1, 1]];
      var hits = [];
      for (var di = 0; di < diag.length; di++) {
        var dx = x + diag[di][1], dy = y + diag[di][2];
        if (layersBoth && dx >= 0 && dx < w && dy >= 0 && dy < h && grid[dy * w + dx] === 1) hits.push(diag[di][0]);
      }
      return { ground: false, label: hits.length === 1 ? "IN_" + hits[0] : "Fill" };
    }
    return { ground: false, label: crossMaskName(gMask) };
  }

  /* Tile index for one cell from the cross labels only. -1 when no label fits. */
  function crossTileAt(grid, w, h, x, y, cross, layersBoth, tileCount) {
    if (!cross || !cross.ok || !cross.byLabel) return -1;
    var cc = cross.cols || 0, cr = cross.rows || 0;
    if (!cc || !cr) return -1;
    if (tileCount && cc * cr !== tileCount) return -1;
    var want = crossCellWant(grid, w, h, x, y, layersBoth !== false);
    var pick = crossFindLabel(cross, want.label, cc * cr);
    if (pick && pick.index >= 0) return pick.index;
    return -1;
  }

  /* Build a whole tile array from a ground/patch grid and the cross labels. */
  function crossTilesFromGrid(grid, w, h, cross, layersBoth, tileCount) {
    var n = w * h;
    var tiles = new Int32Array(n);
    for (var z = 0; z < n; z++) tiles[z] = -1;
    var notes = [];
    if (!cross || !cross.ok || !cross.byLabel) {
      notes.push("The Edge ring box is set but could not be read, so no old sort or label tiles are used. Fix the box or press Clear box.");
      return { ok: false, tiles: tiles, grid: new Uint8Array(n), notes: notes };
    }
    var cc = cross.cols || 0, cr = cross.rows || 0;
    if (!cc || !cr || (tileCount && cc * cr !== tileCount)) {
      notes.push("The Edge ring box does not match the loaded sheet grid, so no tiles are used. Draw the box again.");
      return { ok: false, tiles: tiles, grid: new Uint8Array(n), notes: notes };
    }
    /* Step 44: name every missing label in the map note, not only the ones
     * that map cells happen to need. */
    if (cross.missing && cross.missing.length) {
      notes.push((cross.manualOnly ? "Edge ring is missing: " : "Edge ring box is missing: ") + cross.missing.join(", ") + ".");
    }
    if (cross.manualOnly) {
      notes.push("Map built from " + cross.read + " hand-set Edge ring label" + (cross.read === 1 ? "" : "s") + ".");
    }
    var useBoth = layersBoth !== false;
    var outGrid = new Uint8Array(n);
    if (useBoth) for (var g = 0; g < n; g++) outGrid[g] = grid[g] === 1 ? 1 : 0;
    var fbCount = 0, fbWant = {}, fbWantList = [], fbUse = {}, fbUseList = [];
    function addFallback(want, used) {
      fbCount++;
      if (!fbWant[want]) { fbWant[want] = 0; fbWantList.push(want); }
      fbWant[want]++;
      if (!fbUse[used]) { fbUse[used] = 0; fbUseList.push(used); }
      fbUse[used]++;
    }
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var want = crossCellWant(outGrid, w, h, x, y, useBoth);
        var pick = crossFindLabel(cross, want.label, cc * cr);
        if (pick && pick.index >= 0) {
          tiles[y * w + x] = pick.index;
          if (pick.name !== want.label) addFallback(want.label, pick.name);
        } else {
          addFallback(want.label, "none");
        }
      }
    }
    if (fbCount > 0) {
      notes.push(fbCount + (fbCount === 1 ? " cell used" : " cells used") + " a fallback: missing " +
        fbWantList.map(function (nm) { return nm + (fbWant[nm] > 1 ? " (" + fbWant[nm] + ")" : ""); }).join(", ") +
        "; used " + fbUseList.map(function (nm) { return nm + (fbUse[nm] > 1 ? " (" + fbUse[nm] + ")" : ""); }).join(", ") + ".");
    }
    return { ok: true, tiles: tiles, grid: outGrid, notes: notes };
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

    /*
     * Step 41: when an edge ring box exists, it is the only source of map
     * tiles. The ground/patch grid comes straight from the photo colours
     * against the cross ring and patch colours. Roles, saved sort picks,
     * label boxes and old photo settings are not read here.
     */
    if (opts.cross) {
      var cOnlyGrid = new Uint8Array(n);
      if (opts.cross.ok && opts.cross.ground && opts.cross.patch) {
        for (var ci = 0; ci < n; ci++) {
          var cCol0 = cells[ci].colours[0];
          if (!cCol0) continue;
          if (rgbDist(cCol0, opts.cross.ground) < rgbDist(cCol0, opts.cross.patch)) cOnlyGrid[ci] = 1;
        }
      }
      var crossCt = crossTilesFromGrid(cOnlyGrid, w, h, opts.cross, layersBoth, opts.profiles ? opts.profiles.length : 0);
      crossCt.notes.forEach(addNote);
      var crossMapObj = {
        seed: seedText,
        width: w,
        height: h,
        grid: crossCt.grid,
        photo: true,
        photoWidth: pw,
        photoHeight: ph
      };
      return {
        width: w,
        height: h,
        cols: w,
        rows: h,
        map: crossMapObj,
        grid: crossCt.grid,
        tiles: crossCt.tiles,
        notes: notes,
        crossOnly: true
      };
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
     * 9. Edge ring pass (step 35): when a cross was read from the sheet,
     * each cell gets a compass label from its ground neighbours and draws
     * the tile read for that label. Ground cells use the plain ground tile.
     * A label with no tile falls back to a known label tile, and the missing
     * label is named in the note. Every tile index is checked against the
     * loaded sheet before it is used.
     */
    if (opts.cross && opts.cross.ok && opts.cross.byLabel) {
      var cross = opts.cross;
      var gridCount = opts.profiles ? opts.profiles.length : 0;
      var crossCols = cross.cols || 0, crossRows = cross.rows || 0;
      if (crossCols && crossRows && crossCols * crossRows !== gridCount) {
        addNote("The Edge ring box does not match the loaded sheet grid, so the photo map keeps the plain tiles. Draw the box again.");
      } else {
        /* Find which grid value (0 or 1) is the ground colour of the ring. */
        var cSum = [{ r: 0, g: 0, b: 0, n: 0 }, { r: 0, g: 0, b: 0, n: 0 }];
        for (cell = 0; cell < n; cell++) {
          var cCol = pickColours[cell] && pickColours[cell][0];
          if (!cCol) continue;
          var cgi = grid[cell] === 1 ? 1 : 0;
          cSum[cgi].r += cCol.r; cSum[cgi].g += cCol.g; cSum[cgi].b += cCol.b; cSum[cgi].n++;
        }
        var groundGrid = 1;
        if (cSum[0].n && cSum[1].n) {
          var cM0 = { r: cSum[0].r / cSum[0].n, g: cSum[0].g / cSum[0].n, b: cSum[0].b / cSum[0].n };
          var cM1 = { r: cSum[1].r / cSum[1].n, g: cSum[1].g / cSum[1].n, b: cSum[1].b / cSum[1].n };
          groundGrid = rgbDist(cM1, cross.ground) < rgbDist(cM0, cross.ground) ? 1 : 0;
        } else if (cSum[0].n && !cSum[1].n) {
          /* Only one grid value in the photo: compare its colour with the cross ring and patch. */
          var cOnly0 = { r: cSum[0].r / cSum[0].n, g: cSum[0].g / cSum[0].n, b: cSum[0].b / cSum[0].n };
          if (cross.patch) groundGrid = rgbDist(cOnly0, cross.ground) < rgbDist(cOnly0, cross.patch) ? 0 : 1;
          else groundGrid = ground === "dirt" ? 0 : 1;
        } else if (!cSum[0].n && cSum[1].n) {
          var cOnly1 = { r: cSum[1].r / cSum[1].n, g: cSum[1].g / cSum[1].n, b: cSum[1].b / cSum[1].n };
          if (cross.patch) groundGrid = rgbDist(cOnly1, cross.ground) < rgbDist(cOnly1, cross.patch) ? 1 : 0;
          else groundGrid = ground === "dirt" ? 0 : 1;
        } else if (ground === "dirt") {
          groundGrid = 0;
        }
        function gridIsGround(gx, gy) {
          if (gx < 0 || gx >= w || gy < 0 || gy >= h) return false;
          return (grid[gy * w + gx] === 1) === (groundGrid === 1);
        }
        var fbCount = 0, fbWant = {}, fbWantList = [], fbUse = {}, fbUseList = [];
        function addFallback(want, used) {
          fbCount++;
          if (!fbWant[want]) { fbWant[want] = 0; fbWantList.push(want); }
          fbWant[want]++;
          if (!fbUse[used]) { fbUse[used] = 0; fbUseList.push(used); }
          fbUse[used]++;
        }
        var diagDefs = [["NW", -1, -1], ["NE", 1, -1], ["SE", 1, 1], ["SW", -1, 1]];
        for (y = 0; y < h; y++) {
          for (x = 0; x < w; x++) {
            cell = y * w + x;
            if (gridIsGround(x, y)) {
              var gPick = crossFindLabel(cross, "Ground", gridCount);
              if (gPick) tiles[cell] = gPick.index;
              else addFallback("Ground", "none");
              continue;
            }
            var gMask = 0;
            if (gridIsGround(x, y - 1)) gMask |= N;
            if (gridIsGround(x + 1, y)) gMask |= E;
            if (gridIsGround(x, y + 1)) gMask |= S;
            if (gridIsGround(x - 1, y)) gMask |= W;
            var wantLabel = "";
            if (CROSS_GROUND_MASK[gMask]) {
              wantLabel = CROSS_GROUND_MASK[gMask];
            } else if (gMask === 0) {
              var dHits = [];
              for (var di = 0; di < diagDefs.length; di++) {
                if (gridIsGround(x + diagDefs[di][1], y + diagDefs[di][2])) dHits.push(diagDefs[di][0]);
              }
              wantLabel = dHits.length === 1 ? "IN_" + dHits[0] : "Fill";
            } else {
              wantLabel = crossMaskName(gMask);
            }
            var cPick = crossFindLabel(cross, wantLabel, gridCount);
            if (cPick && cPick.index >= 0) {
              tiles[cell] = cPick.index;
              if (cPick.name !== wantLabel) addFallback(wantLabel, cPick.name);
            } else if (cPick) {
              tiles[cell] = cPick.index;
            } else {
              addFallback(wantLabel, "none");
            }
          }
        }
        if (fbCount > 0) {
          addNote(fbCount + (fbCount === 1 ? " cell used" : " cells used") + " a fallback: missing " +
            fbWantList.map(function (nm) { return nm + (fbWant[nm] > 1 ? " (" + fbWant[nm] + ")" : ""); }).join(", ") +
            "; used " + fbUseList.map(function (nm) { return nm + (fbUse[nm] > 1 ? " (" + fbUse[nm] + ")" : ""); }).join(", ") + ".");
        }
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

  /* ---------- Edge ring (step 35) ---------- */

  /*
   * Compass labels for the cross tiles. A label names the side of the tile
   * that faces the ground (the ring colour):
   *   Fill = plain ground, no edge.
   *   N, NE, E, SE, S, SW, W, NW = ground on that side or corner.
   *   IN_NW, IN_NE, IN_SE, IN_SW = a notch in the patch at that corner.
   * Ground-side mask bits: N=1, E=2, S=4, W=8.
   */
  var SIDE_N = 1, SIDE_E = 2, SIDE_S = 4, SIDE_W = 8;
  var CROSS_TOL = 80;
  var CROSS_GROUND_MASK = { 1: "N", 2: "E", 4: "S", 8: "W", 3: "NE", 6: "SE", 12: "SW", 9: "NW" };
  var CROSS_LABEL_MASK = { Fill: 0, Ground: 15, N: 1, NE: 3, E: 2, SE: 6, S: 4, SW: 12, W: 8, NW: 9, IN_NW: 0, IN_NE: 0, IN_SE: 0, IN_SW: 0 };
  var CROSS_LABEL_ORDER = ["Fill", "N", "NE", "E", "SE", "S", "SW", "W", "NW", "IN_NW", "IN_NE", "IN_SE", "IN_SW"];
  var CROSS_TIP = "Labels: Fill = plain ground, no edge. N, NE, E, SE, S, SW, W, NW = ground on that side or corner of the tile. IN_NW, IN_NE, IN_SE, IN_SW = a notch in the patch at that corner. Click or right-click any tile on the sheet to set its label by hand. A ? chip means check that label by hand.";
  var CROSS_SIDES_AT = { NW: ["N", "W"], NE: ["N", "E"], SE: ["S", "E"], SW: ["S", "W"] };
  var CROSS_SIDE_BIT = { N: 1, E: 2, S: 4, W: 8 };

  /*
   * Guide layout (step 36). Dave's sheet has a numbered 5 x 5 guide in the
   * middle: light patch in the middle, dark blue ground around it. Verified
   * against the 4x guide crop:
   *   9 = NW, 8 = N, 7 = NE, 4 = E, 1 = SE, 16 = S, 15 = SW, 12 = W;
   *   10 = IN_NW, 6 = IN_NE, 2 = IN_SE, 14 = IN_SW;
   *   11, 5, 13, 3 = extra diagonal pieces.
   * Each guide position names the side of the tile where the ground is.
   */
  var CROSS_GUIDE_LAYOUT = [
    ["", "NW", "N", "NE", ""],
    ["extra0", "IN_NW", "Fill", "IN_NE", "extra1"],
    ["W", "Fill", "Fill", "Fill", "E"],
    ["extra2", "IN_SW", "Fill", "IN_SE", "extra3"],
    ["", "SW", "S", "SE", ""]
  ];
  var CROSS_GUIDE_TOL = 100;
  var CROSS_GUIDE_MIN = 0.56;
  var CROSS_WHITE_SHARE = 0.02;
  var CROSS_INK_SHARE = 0.04;
  var CROSS_MIN_COLOUR_SHARE = 0.55;
  var CROSS_FILL_PURE = 0.02;
  var CROSS_GROUND_PURE = 0.92;
  var CROSS_FILL_MATCH = 48;
  var CROSS_FILL_OPAQUE = 0.85;
  var CROSS_STORE_VERSION = 2;
  var CROSS_VALID_MIN_SHARE = 0.6;
  var CROSS_MANUAL_LABELS = ["Fill", "Ground", "N", "NE", "E", "SE", "S", "SW", "W", "NW", "IN_NW", "IN_NE", "IN_SE", "IN_SW"];

  function guidePixelKind(c) {
    var lum = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
    var mx = Math.max(c.r, c.g, c.b), mn = Math.min(c.r, c.g, c.b);
    /* Dark blue ground of the guide. */
    if (lum < 110 && c.b > c.r + 10 && c.b >= c.g + 2) return 1;
    /* Warm light grey/beige patch of the guide (white gaps and black digits are not counted). */
    if (lum >= 140 && (c.r - c.b) >= 5 && (mx - mn) <= 85) return 0;
    return -1;
  }

  /*
   * Find the guide block on the sheet: 5 x 5 tiles with dark blue ground on
   * the outer ring and a light patch in the middle. Returns the guide tiles
   * as binary shapes (1 = ground, 0 = patch, -1 = other).
   */
  function findGuide(data, sheetW, sheetH, ts) {
    var cols = Math.floor(sheetW / ts), rows = Math.floor(sheetH / ts);
    if (cols < 5 || rows < 5) return null;
    var fracs = new Array(cols * rows);
    var cy, cx, y, x;
    for (cy = 0; cy < rows; cy++) {
      for (cx = 0; cx < cols; cx++) {
        var navy = 0, light = 0, opaque = 0;
        for (y = 0; y < ts; y++) {
          for (x = 0; x < ts; x++) {
            var i = ((cy * ts + y) * sheetW + cx * ts + x) * 4;
            if (data[i + 3] < ALPHA_CUT) continue;
            opaque++;
            var k = guidePixelKind({ r: data[i], g: data[i + 1], b: data[i + 2] });
            if (k === 1) navy++;
            else if (k === 0) light++;
          }
        }
        fracs[cy * cols + cx] = opaque ? { navy: navy / opaque, light: light / opaque } : { navy: 0, light: 0 };
      }
    }
    var outerPos = [[0, 1], [0, 2], [0, 3], [1, 0], [2, 0], [3, 0], [1, 4], [2, 4], [3, 4], [4, 1], [4, 2], [4, 3]];
    var centrePos = [[1, 2], [2, 1], [2, 2], [2, 3], [3, 2]];
    var innerPos = [[1, 1], [1, 3], [3, 1], [3, 3]];
    var extraPos = [[1, 0], [1, 4], [3, 0], [3, 4]];
    var cornerPos = [[0, 0], [0, 4], [4, 0], [4, 4]];
    function at(gx, gy, p) { return fracs[(gy + p[0]) * cols + (gx + p[1])]; }
    var best = null;
    for (var gy = 0; gy + 5 <= rows; gy++) {
      for (var gx = 0; gx + 5 <= cols; gx++) {
        var outer = 0, centre = 0, inner = 0, extra = 0, ok = true;
        var oi;
        for (oi = 0; oi < outerPos.length; oi++) {
          var fo = at(gx, gy, outerPos[oi]);
          if (fo.navy >= 0.10 && fo.navy + fo.light >= 0.45) outer++;
        }
        for (oi = 0; oi < centrePos.length; oi++) {
          var fc = at(gx, gy, centrePos[oi]);
          if (fc.light >= 0.45 && fc.navy < 0.15) centre++;
        }
        for (oi = 0; oi < innerPos.length; oi++) {
          var fi = at(gx, gy, innerPos[oi]);
          if (fi.light >= 0.32 && fi.navy >= 0.05) inner++;
        }
        for (oi = 0; oi < extraPos.length; oi++) {
          var fe = at(gx, gy, extraPos[oi]);
          if (fe.light >= 0.12 && fe.navy >= 0.10) extra++;
        }
        for (oi = 0; oi < cornerPos.length; oi++) {
          if (at(gx, gy, cornerPos[oi]).navy >= 0.25) { ok = false; break; }
        }
        if (!ok || outer < 10 || centre < 4 || inner < 3 || extra < 2) continue;
        var score = outer * 2 + centre * 2 + inner + extra;
        if (!best || score > best.score) best = { gx: gx, gy: gy, score: score };
      }
    }
    if (!best) return null;

    /* Build one shape per guide position from the sheet's own guide pixels. */
    var templates = [];
    for (var ly = 0; ly < 5; ly++) {
      for (var lx = 0; lx < 5; lx++) {
        var name = CROSS_GUIDE_LAYOUT[ly][lx];
        if (!name) continue;
        var mask = new Int8Array(ts * ts);
        var tx = best.gx + lx, ty = best.gy + ly;
        for (y = 0; y < ts; y++) {
          for (x = 0; x < ts; x++) {
            var gi = ((ty * ts + y) * sheetW + tx * ts + x) * 4;
            mask[y * ts + x] = data[gi + 3] < ALPHA_CUT ? -1 : guidePixelKind({ r: data[gi], g: data[gi + 1], b: data[gi + 2] });
          }
        }
        templates.push({ name: name, extra: name.indexOf("extra") === 0, mask: mask });
      }
    }
    return { found: true, gx: best.gx, gy: best.gy, cols: 5, rows: 5, templates: templates };
  }

  var crossGuideCache = typeof WeakMap !== "undefined" ? new WeakMap() : null;
  function findGuideCached(data, sheetW, sheetH, ts) {
    if (!crossGuideCache) return findGuide(data, sheetW, sheetH, ts);
    var hit = crossGuideCache.get(data);
    var key = sheetW + "x" + sheetH + ":" + ts;
    if (hit && hit.key === key) return hit.guide;
    var guide = findGuide(data, sheetW, sheetH, ts);
    crossGuideCache.set(data, { key: key, guide: guide });
    return guide;
  }

  /*
   * Count the pixel kinds of one box tile: ring ground colour, patch colour,
   * near-white pixels (text backgrounds and white gaps), dark neutral ink
   * pixels (text), clear pixels and opaque pixels.
   */
  function crossTileStats(data, sheetW, px, py, ts, ground, patch) {
    var g = 0, p = 0, white = 0, ink = 0, clear = 0, opaque = 0, full = 0, total = ts * ts;
    for (var y = 0; y < ts; y++) {
      for (var x = 0; x < ts; x++) {
        var i = ((py + y) * sheetW + px + x) * 4;
        var a = data[i + 3];
        if (a === 255) full++;
        if (a < ALPHA_CUT) { clear++; continue; }
        opaque++;
        var r = data[i], gg = data[i + 1], b = data[i + 2];
        if (r >= 228 && gg >= 228 && b >= 228) { white++; continue; }
        var mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
        var lum = 0.299 * r + 0.587 * gg + 0.114 * b;
        if (lum < 70 && (mx - mn) < 35) { ink++; continue; }
        var c = { r: r, g: gg, b: b };
        var dg = rgbDist(c, ground), dp = rgbDist(c, patch);
        if (dg <= CROSS_TOL && dg < dp) g++;
        else if (dp <= CROSS_TOL && dp < dg) p++;
      }
    }
    return { gCount: g, pCount: p, whiteCount: white, inkCount: ink, clearCount: clear, opaqueCount: opaque, fullCount: full, total: total };
  }

  /* True only when every pixel has full alpha (no clear or half-clear corners). */
  function tileFullyOpaque(data, sheetW, px, py, ts) {
    for (var y = 0; y < ts; y++) {
      for (var x = 0; x < ts; x++) {
        if (data[((py + y) * sheetW + px + x) * 4 + 3] !== 255) return false;
      }
    }
    return true;
  }

  /*
   * A clean box tile has no text or white background, is mostly opaque, and
   * most of its pixels are close to the ring ground colour or the patch colour.
   * Text tiles, label boxes, rock walls and empty gaps fail this test.
   */
  function crossTileClean(st, ts) {
    var area = ts * ts;
    if (st.opaqueCount < area * 0.55) return false;
    if (st.whiteCount > Math.max(6, area * CROSS_WHITE_SHARE)) return false;
    if (st.inkCount > Math.max(8, area * CROSS_INK_SHARE)) return false;
    if (st.gCount + st.pCount < area * CROSS_MIN_COLOUR_SHARE) return false;
    return true;
  }

  /*
   * Compare one box tile with a guide shape. Ground pixels of the box tile
   * are the ring colour, patch pixels are the box centre colour. Only pixels
   * that are clear on both sides are compared.
   */
  function compareWithGuide(data, sheetW, px, py, ts, ground, patch, tpl) {
    var mask = tpl.mask, agree = 0, compared = 0, gCount = 0, pCount = 0, clear = 0, total = ts * ts;
    for (var y = 0; y < ts; y++) {
      for (var x = 0; x < ts; x++) {
        var i = ((py + y) * sheetW + px + x) * 4;
        if (data[i + 3] < ALPHA_CUT) { clear++; continue; }
        var c = { r: data[i], g: data[i + 1], b: data[i + 2] };
        var dg = rgbDist(c, ground), dp = rgbDist(c, patch);
        var tc = -1;
        if (dg <= CROSS_TOL && dg < dp) { tc = 1; gCount++; }
        else if (dp <= CROSS_TOL && dp < dg) { tc = 0; pCount++; }
        var m = mask[y * ts + x];
        if (tc < 0 || m < 0) continue;
        compared++;
        if (tc === m) agree++;
      }
    }
    return {
      score: compared ? agree / compared : 0,
      compared: compared,
      gCount: gCount,
      pCount: pCount,
      clear: clear,
      total: total
    };
  }

  function crossKind(mask) {
    if (mask === 15) return "Ground";
    if (mask === 0) return "Fill";
    return CROSS_GROUND_MASK[mask] || "";
  }
  function crossMaskName(mask) {
    if (mask === 0) return "Fill";
    if (mask === 15) return "Ground";
    if (CROSS_GROUND_MASK[mask]) return CROSS_GROUND_MASK[mask];
    var parts = [];
    if (mask & 1) parts.push("N");
    if (mask & 2) parts.push("E");
    if (mask & 4) parts.push("S");
    if (mask & 8) parts.push("W");
    return parts.join("+");
  }
  function bitCount4(v) {
    return (v & 1 ? 1 : 0) + (v & 2 ? 1 : 0) + (v & 4 ? 1 : 0) + (v & 8 ? 1 : 0);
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
  /*
   * Ground share of a rectangle: 0 (all patch colour) to 1 (all ground).
   * Returns -1 when the rectangle is empty or mixed with other colours.
   */
  function groundShare(data, sw, x0, y0, rw, rh, ground, patch) {
    var g = 0, p = 0, other = 0;
    for (var y = y0; y < y0 + rh; y++) {
      for (var x = x0; x < x0 + rw; x++) {
        var i = (y * sw + x) * 4;
        if (data[i + 3] < ALPHA_CUT) { other++; continue; }
        var c = { r: data[i], g: data[i + 1], b: data[i + 2] };
        var dg = rgbDist(c, ground), dp = rgbDist(c, patch);
        if (dg <= CROSS_TOL && dg < dp) g++;
        else if (dp <= CROSS_TOL && dp < dg) p++;
        else other++;
      }
    }
    var total = g + p + other;
    if (!total || (g + p) < total * 0.5) return -1;
    return g / (g + p);
  }

  /*
   * Label one box tile with the colour-side method (step 35 fallback for
   * sheets that have no guide block). Returns a label or "" for drop.
   */
  function crossColourLabel(px, py, sideShare, cornerShare) {
    var sideState = {};
    var mask = 0, unclearSides = 0;
    var sideBits = [1, 2, 4, 8];
    for (var si = 0; si < sideBits.length; si++) {
      var sk = sideBits[si], sh = sideShare(px, py, sk);
      if (sh < 0 || (sh > 0.4 && sh < 0.6)) { sideState[sk] = "U"; unclearSides++; }
      else if (sh >= 0.6) { sideState[sk] = "G"; mask |= sk; }
      else sideState[sk] = "P";
    }
    var cShare = {};
    ["NW", "NE", "SE", "SW"].forEach(function (nm) { cShare[nm] = cornerShare(px, py, nm); });
    function cornerState(nm) {
      var v = cShare[nm];
      if (v < 0) return "U";
      if (v >= 0.55) return "G";
      if (v <= 0.4) return "P";
      return "U";
    }
    if (mask === 15) return "Ground";
    if (mask !== 0) {
      if (unclearSides) return "";
      var label = CROSS_GROUND_MASK[mask] || "";
      if (!label) return "";
      var cornerOk = true;
      ["NW", "NE", "SE", "SW"].forEach(function (nm) {
        if (!cornerOk) return;
        var adjBits = CROSS_SIDE_BIT[CROSS_SIDES_AT[nm][0]] | CROSS_SIDE_BIT[CROSS_SIDES_AT[nm][1]];
        if ((mask & adjBits) === 0 && cornerState(nm) !== "P") cornerOk = false;
      });
      return cornerOk ? label : "";
    }
    var gCorners = [];
    ["NW", "NE", "SE", "SW"].forEach(function (nm) { if (cornerState(nm) === "G") gCorners.push(nm); });
    if (gCorners.length === 0) {
      if (unclearSides) return "";
      return "Fill";
    }
    if (gCorners.length === 1) {
      var gc = gCorners[0];
      var adj = CROSS_SIDES_AT[gc];
      var adjBits2 = CROSS_SIDE_BIT[adj[0]] | CROSS_SIDE_BIT[adj[1]];
      var oppBits = 15 & ~adjBits2;
      if ((mask & oppBits) !== 0) return "";
      for (var oi = 0; oi < sideBits.length; oi++) {
        if ((sideBits[oi] & oppBits) && sideState[sideBits[oi]] !== "P") return "";
      }
      return "IN_" + gc;
    }
    return "";
  }

  /*
   * Read a cross box on the tile sheet (step 36).
   * The patch colour is the centre of the box; the ground colour is the ring
   * colour (the most common border colour far from the patch colour).
   * Every tile fully inside the box is compared with the sheet's own guide
   * shapes (findGuide): the label names the side where the ground is.
   * Clean tiles only; the best tile per direction is kept. A tile can also
   * be set by hand (opts.manual: {sheet cell index: label}), and the same
   * label can sit on several tiles. Without a guide the colour-side method
   * is used (step 35). Every index is the absolute sheet cell
   * (row * sheet columns + col).
   */
  function readEdgeCross(data, sheetW, sheetH, tileSize, box, opts) {
    var ts = Math.floor(tileSize) || 32;
    var totalCols = Math.floor(sheetW / ts), totalRows = Math.floor(sheetH / ts);
    var res = { ok: false, byLabel: {}, tiles: {}, cells: {}, cols: totalCols, rows: totalRows, sheetW: sheetW, sheetH: sheetH,
      tileSize: ts, patch: null, ground: null, missing: [], read: 0, text: "Edge ring: no box set.", error: "",
      uncertain: {}, manualTiles: {}, guide: { found: false }, box: null };
    if (!data || !box) return res;
    if (!totalCols || !totalRows) { res.error = "The sheet is smaller than one tile."; return res; }
    var manual = (opts && opts.manual && typeof opts.manual === "object") ? opts.manual : {};
    var bx0 = Math.max(0, Math.round(box.x)), by0 = Math.max(0, Math.round(box.y));
    var bx1 = Math.round(box.x + box.w), by1 = Math.round(box.y + box.h);
    if (bx1 <= bx0 || by1 <= by0) { res.error = "The Edge ring box is empty."; return res; }
    var cx0 = Math.max(0, Math.ceil(bx0 / ts)), cy0 = Math.max(0, Math.ceil(by0 / ts));
    var cx1 = Math.min(totalCols, Math.floor(bx1 / ts)), cy1 = Math.min(totalRows, Math.floor(by1 / ts));
    if (cx1 <= cx0 || cy1 <= cy0) { res.error = "The Edge ring box is too small for one tile."; return res; }
    res.box = { x: cx0, y: cy0, w: cx1 - cx0, h: cy1 - cy0 };

    var cut = Math.floor(ts * 0.2), span = ts - 2 * cut, gband = Math.max(1, Math.round(ts / 8));
    var sideDepth = Math.max(1, Math.round(ts * 0.15));
    var sideStart = Math.round(ts * 0.25), sideLen = Math.max(1, Math.round(ts * 0.5));
    var corner = Math.max(2, Math.round(ts * 0.25));
    function avgRect(px, py, k) {
      if (k === 1) return avgPixels(data, sheetW, px + cut, py, span, gband);
      if (k === 4) return avgPixels(data, sheetW, px + cut, py + ts - gband, span, gband);
      if (k === 8) return avgPixels(data, sheetW, px, py + cut, gband, span);
      return avgPixels(data, sheetW, px + ts - gband, py + cut, gband, span);
    }
    function sideShare(px, py, k) {
      if (k === 1) return groundShare(data, sheetW, px + sideStart, py, sideLen, sideDepth, G, P);
      if (k === 4) return groundShare(data, sheetW, px + sideStart, py + ts - sideDepth, sideLen, sideDepth, G, P);
      if (k === 8) return groundShare(data, sheetW, px, py + sideStart, sideDepth, sideLen, G, P);
      return groundShare(data, sheetW, px + ts - sideDepth, py + sideStart, sideDepth, sideLen, G, P);
    }
    function cornerShare(px, py, name) {
      var ccx = name === "NE" || name === "SE" ? px + ts - corner : px;
      var ccy = name === "SE" || name === "SW" ? py + ts - corner : py;
      return groundShare(data, sheetW, ccx, ccy, corner, corner, G, P);
    }
    /* Step 45: measured ground-side and corner mask for a tile. Used to check
     * that a corner label did not get an edge tile and to flag unsure chips. */
    function measuredShape(px, py) {
      var mask = 0, corners = 0;
      if (sideShare(px, py, 1) >= 0.6) mask |= 1;
      if (sideShare(px, py, 2) >= 0.6) mask |= 2;
      if (sideShare(px, py, 4) >= 0.6) mask |= 4;
      if (sideShare(px, py, 8) >= 0.6) mask |= 8;
      if (cornerShare(px, py, "NW") >= 0.55) corners |= 1;
      if (cornerShare(px, py, "NE") >= 0.55) corners |= 2;
      if (cornerShare(px, py, "SE") >= 0.55) corners |= 4;
      if (cornerShare(px, py, "SW") >= 0.55) corners |= 8;
      return { mask: mask, corners: corners };
    }
    var CROSS_INNER = { IN_NW: 1, IN_NE: 2, IN_SE: 4, IN_SW: 8 };
    function shapeFitsLabel(label, shape) {
      if (!shape) return true;
      if (label === "Fill") return shape.mask === 0 && shape.corners === 0;
      if (Object.prototype.hasOwnProperty.call(CROSS_INNER, label)) {
        return shape.mask === 0 && (shape.corners & CROSS_INNER[label]) !== 0;
      }
      return shape.mask === CROSS_LABEL_MASK[label];
    }
    function sampleCentre(tx, ty) {
      var px = tx * ts, py = ty * ts;
      var c0 = Math.floor(ts * 0.3), cw = Math.max(1, ts - 2 * c0);
      return avgPixels(data, sheetW, px + c0, py + c0, cw, cw);
    }
    var cy, cx;
    var tileArea = ts * ts;
    /* Find every fully opaque plain (one-colour) tile inside the box. */
    var plainTiles = [];
    for (cy = cy0; cy < cy1; cy++) for (cx = cx0; cx < cx1; cx++) {
      var qpx = cx * ts, qpy = cy * ts;
      if (!tileFullyOpaque(data, sheetW, qpx, qpy, ts)) continue;
      var qAvg = avgPixels(data, sheetW, qpx, qpy, ts, ts);
      if (!qAvg) continue;
      var qNear = 0;
      for (var qy = 0; qy < ts; qy++) {
        for (var qx = 0; qx < ts; qx++) {
          var qi = ((qpy + qy) * sheetW + qpx + qx) * 4;
          if (rgbDist({ r: data[qi], g: data[qi + 1], b: data[qi + 2] }, qAvg) <= PLAIN_DIFF) qNear++;
        }
      }
      if (qNear < tileArea * 0.82) continue;
      plainTiles.push({ cx: cx, cy: cy, index: cy * totalCols + cx, avg: { r: qAvg.r, g: qAvg.g, b: qAvg.b } });
    }

    /*
     * Step 44: patch reference colour. Small boxes (1 row or 1 column) may not
     * have a plain Fill tile in the middle cell. Pick a manual Fill tile first,
     * then a plain middle tile, then the plain tile nearest the middle sample,
     * then the middle tile centre sample. An empty middle cell no longer
     * rejects the whole box.
     */
    var midX = (cx0 + cx1 - 1) >> 1, midY = (cy0 + cy1 - 1) >> 1;
    var midCentre = sampleCentre(midX, midY);
    var boxCx = (cx0 + cx1 - 1) / 2, boxCy = (cy0 + cy1 - 1) / 2;
    var ref = null, refSource = "";
    for (cy = cy0; cy < cy1 && !ref; cy++) for (cx = cx0; cx < cx1 && !ref; cx++) {
      var mfidx = cy * totalCols + cx;
      if (Object.prototype.hasOwnProperty.call(manual, String(mfidx)) && manual[String(mfidx)] === "Fill" &&
          tileFullyOpaque(data, sheetW, cx * ts, cy * ts, ts)) {
        var mfAvg = avgPixels(data, sheetW, cx * ts, cy * ts, ts, ts);
        if (mfAvg) { ref = { cx: cx, cy: cy, index: mfidx, avg: { r: mfAvg.r, g: mfAvg.g, b: mfAvg.b } }; refSource = "manual"; }
      }
    }
    if (!ref) {
      for (var pt0 = 0; pt0 < plainTiles.length; pt0++) {
        if (plainTiles[pt0].cx === midX && plainTiles[pt0].cy === midY) { ref = plainTiles[pt0]; refSource = "middle"; break; }
      }
    }
    if (!ref && midCentre && plainTiles.length) {
      var nearRef = null, nearRefD = 999;
      for (var pt1 = 0; pt1 < plainTiles.length; pt1++) {
        var rd = rgbDist(plainTiles[pt1].avg, midCentre);
        if (rd < nearRefD) { nearRefD = rd; nearRef = plainTiles[pt1]; }
      }
      if (nearRef && nearRefD <= 45) { ref = nearRef; refSource = "nearest"; }
    }
    if (!ref && midCentre) {
      ref = { cx: midX, cy: midY, index: null, synthetic: true, avg: { r: midCentre.r, g: midCentre.g, b: midCentre.b } };
      refSource = "middle-centre";
    }
    if (!ref && plainTiles.length) {
      var nearBox = null, nearBoxD = 999;
      for (var pt2 = 0; pt2 < plainTiles.length; pt2++) {
        var bd = Math.abs(plainTiles[pt2].cx - boxCx) + Math.abs(plainTiles[pt2].cy - boxCy);
        if (bd < nearBoxD) { nearBoxD = bd; nearBox = plainTiles[pt2]; }
      }
      ref = nearBox; refSource = "plain";
    }
    if (!ref) {
      /* No plain tile and an empty middle: use the most common opaque pixel colour. */
      var dBins = {};
      for (cy = cy0; cy < cy1; cy++) for (cx = cx0; cx < cx1; cx++) {
        for (var dy = 0; dy < ts; dy++) for (var dx = 0; dx < ts; dx++) {
          var di = ((cy * ts + dy) * sheetW + cx * ts + dx) * 4;
          if (data[di + 3] < ALPHA_CUT) continue;
          var dr = data[di], dg2 = data[di + 1], db = data[di + 2];
          var dkey = ((dr >> 4) << 8) | ((dg2 >> 4) << 4) | (db >> 4);
          var dbn = dBins[dkey] || (dBins[dkey] = { n: 0, r: 0, g: 0, b: 0 });
          dbn.n++; dbn.r += dr; dbn.g += dg2; dbn.b += db;
        }
      }
      var bestD = null;
      for (var dbk in dBins) if (Object.prototype.hasOwnProperty.call(dBins, dbk)) {
        if (!bestD || dBins[dbk].n > bestD.n) bestD = dBins[dbk];
      }
      if (!bestD) { res.error = "The Edge ring box has no pixels."; return res; }
      ref = { cx: midX, cy: midY, index: null, synthetic: true, avg: { r: Math.round(bestD.r / bestD.n), g: Math.round(bestD.g / bestD.n), b: Math.round(bestD.b / bestD.n) } };
      refSource = "dominant";
    }
    var P = { r: ref.avg.r, g: ref.avg.g, b: ref.avg.b };
    res.patch = P;
    res.patchSource = refSource;
    /* Every plain Fill tile must match this patch colour. */
    var midAvg = { r: P.r, g: P.g, b: P.b };
    res.mid = midAvg;

    /*
     * Ground colour (step 42): the plain colour outside the patch. First use a
     * tile set by hand as Ground. Then look for a fully opaque, single-colour
     * tile in the box that is not the patch colour. A rock rim only appears in
     * edge tiles, so it is not picked as the ground colour. The old border
     * colour scan is only a last fallback when no plain tile exists. If the box
     * has no second colour at all, the box still reads its Fill label.
     */
    var G = null, groundSource = "";
    for (cy = cy0; cy < cy1 && !G; cy++) for (cx = cx0; cx < cx1 && !G; cx++) {
      var midx = cy * totalCols + cx;
      if (Object.prototype.hasOwnProperty.call(manual, String(midx)) && manual[String(midx)] === "Ground") {
        var mpx = cx * ts, mpy = cy * ts;
        if (tileFullyOpaque(data, sheetW, mpx, mpy, ts)) {
          var mAvg = avgPixels(data, sheetW, mpx, mpy, ts, ts);
          if (mAvg) { G = { r: mAvg.r, g: mAvg.g, b: mAvg.b }; groundSource = "manual"; }
        }
      }
    }
    if (!G) {
      var plainBins = {};
      for (var pt3 = 0; pt3 < plainTiles.length; pt3++) {
        var ptile = plainTiles[pt3];
        if (ref && ref.index !== null && ptile.index === ref.index) continue;
        var pAvg = ptile.avg;
        if (rgbDist(pAvg, P) < 45) continue;
        if (pAvg.r >= 228 && pAvg.g >= 228 && pAvg.b >= 228) continue;
        var pMx = Math.max(pAvg.r, pAvg.g, pAvg.b), pMn = Math.min(pAvg.r, pAvg.g, pAvg.b);
        var pLum = 0.299 * pAvg.r + 0.587 * pAvg.g + 0.114 * pAvg.b;
        if (pLum < 70 && (pMx - pMn) < 35) continue;
        var pkey = ((pAvg.r >> 4) << 8) | ((pAvg.g >> 4) << 4) | (pAvg.b >> 4);
        var pb = plainBins[pkey] || (plainBins[pkey] = { n: 0, r: 0, g: 0, b: 0 });
        pb.n++; pb.r += pAvg.r; pb.g += pAvg.g; pb.b += pAvg.b;
      }
      var bestPlain = null;
      for (var pbk in plainBins) if (Object.prototype.hasOwnProperty.call(plainBins, pbk)) {
        if (!bestPlain || plainBins[pbk].n > bestPlain.n) bestPlain = plainBins[pbk];
      }
      if (bestPlain) {
        G = { r: Math.round(bestPlain.r / bestPlain.n), g: Math.round(bestPlain.g / bestPlain.n), b: Math.round(bestPlain.b / bestPlain.n) };
        groundSource = "plain";
      }
    }
    if (!G) {
      /* Fallback: the most common border colour far from the patch colour. */
      var bins = {};
      for (cy = cy0; cy < cy1; cy++) for (cx = cx0; cx < cx1; cx++) {
        var bpx = cx * ts, bpy = cy * ts;
        [1, 2, 4, 8].forEach(function (k) {
          var c = avgRect(bpx, bpy, k);
          if (!c || rgbDist(c, P) < 45) return;
          var key = ((c.r >> 4) << 8) | ((c.g >> 4) << 4) | (c.b >> 4);
          var b = bins[key] || (bins[key] = { n: 0, r: 0, g: 0, b: 0 });
          b.n++; b.r += c.r; b.g += c.g; b.b += c.b;
        });
      }
      var bestBin = null;
      for (var bk in bins) if (Object.prototype.hasOwnProperty.call(bins, bk)) {
        if (!bestBin || bins[bk].n > bestBin.n) bestBin = bins[bk];
      }
      if (bestBin) {
        G = { r: Math.round(bestBin.r / bestBin.n), g: Math.round(bestBin.g / bestBin.n), b: Math.round(bestBin.b / bestBin.n) };
        groundSource = "border";
      }
    }
    if (!G) {
      /* One-colour box: read Fill only and let the normal fallback handle the rest. */
      G = { r: 255 - P.r, g: 255 - P.g, b: 255 - P.b };
      groundSource = "none";
    }
    res.ground = G;
    res.groundSource = groundSource;

    /* The sheet's own guide gives the shape for each direction. */
    var guide = findGuideCached(data, sheetW, sheetH, ts);
    var fillTpl = null;
    if (guide) {
      res.guide = { found: true, x: guide.gx, y: guide.gy, w: guide.cols, h: guide.rows };
      for (var ti = 0; ti < guide.templates.length; ti++) {
        if (guide.templates[ti].name === "Fill") fillTpl = guide.templates[ti];
      }
    }

    var cells = {};
    var autoCands = {};    /* label -> clean auto tiles, best first */
    var manualList = [];   /* tiles set by hand, in sheet order */
    for (cy = cy0; cy < cy1; cy++) {
      for (cx = cx0; cx < cx1; cx++) {
        var idx = cy * totalCols + cx;
        if (idx < 0 || idx >= totalCols * totalRows) continue;
        var px = cx * ts, py = cy * ts;
        var info = { index: idx, cx: cx, cy: cy, label: "", autoLabel: "", score: 0, manual: false, clean: false, dropped: false };
        var mraw = Object.prototype.hasOwnProperty.call(manual, String(idx)) ? manual[String(idx)] : undefined;
        if (typeof mraw === "string" && mraw) {
          if (mraw === "drop") {
            info.manual = true; info.dropped = true;
            cells[idx] = info;
            continue;
          }
          if (CROSS_MANUAL_LABELS.indexOf(mraw) >= 0) {
            /* Plain Fill and plain Ground must be fully opaque (no clear corners). */
            var plainLabel = mraw === "Fill" || mraw === "Ground";
            if (!plainLabel || tileFullyOpaque(data, sheetW, px, py, ts)) {
              info.manual = true; info.clean = true; info.label = mraw; info.autoLabel = mraw;
              manualList.push(info);
              cells[idx] = info;
              continue;
            }
          }
        }
        var lab = "", sc = 0, secondScore = 0;
        /* Reject text tiles, white tiles, empty gaps and colours far from the ring and patch. */
        var st = crossTileStats(data, sheetW, px, py, ts, G, P);
        if (crossTileClean(st, ts)) {
          if (guide && fillTpl) {
            /* Compare the tile with the guide shapes: ground = ring colour, patch = centre colour. */
            var gShare = st.gCount / (st.gCount + st.pCount);
            /* Plain Fill must be opaque, all patch colour, and match the middle tile of the box. */
            var fillOk = st.fullCount === tileArea && st.clearCount === 0;
            if (fillOk) {
              var tAvg = avgPixels(data, sheetW, px, py, ts, ts);
              if (!tAvg || !midAvg || rgbDist(tAvg, midAvg) > CROSS_FILL_MATCH) fillOk = false;
            }
            info.fillOk = fillOk;
            if (gShare <= CROSS_FILL_PURE) {
              /* Plain patch colour only: Fill when it matches the middle tile, else no label. */
              if (fillOk) { lab = "Fill"; sc = 1 - gShare; }
            } else {
              var bestT = null, second = null;
              for (ti = 0; ti < guide.templates.length; ti++) {
                var tpl = guide.templates[ti];
                if (tpl.name === "Fill") continue;
                var cmp = compareWithGuide(data, sheetW, px, py, ts, G, P, tpl);
                if (cmp.compared < tileArea * 0.25) continue;
                var cand = { name: tpl.name, extra: tpl.extra, score: cmp.score };
                if (!bestT || cand.score > bestT.score) { second = bestT; bestT = cand; }
                else if (!second || cand.score > second.score) second = cand;
              }
              if (bestT && !bestT.extra && bestT.score >= CROSS_GUIDE_MIN) {
                lab = bestT.name;
                sc = bestT.score;
                secondScore = second ? second.score : 0;
              } else if (gShare >= CROSS_GROUND_PURE && st.fullCount === tileArea) {
                /* Plain ground: no guide tile for it, so all-over ground counts. */
                lab = "Ground";
                sc = gShare;
              }
            }
          } else {
            lab = crossColourLabel(px, py, sideShare, cornerShare);
            if ((lab === "Fill" || lab === "Ground") && st.fullCount !== tileArea) lab = "";
            sc = lab ? 1 : 0;
          }
        }
        if (lab) {
          info.label = lab; info.autoLabel = lab; info.score = sc; info.clean = true;
          var shp = measuredShape(px, py);
          var cand = { index: idx, cx: cx, cy: cy, label: lab, auto: true, score: sc, shape: shp, uncertain: false };
          if (guide) {
            if (sc < 0.75) cand.uncertain = true;
            if (secondScore > 0 && secondScore > sc - 0.08) cand.uncertain = true;
          } else {
            /* No sheet guide: the colour-side read is only a guess. Flag it for a check. */
            cand.uncertain = true;
          }
          if (!shapeFitsLabel(lab, shp)) cand.uncertain = true;
          info.uncertain = cand.uncertain;
          (autoCands[lab] || (autoCands[lab] = [])).push(cand);
        }
        cells[idx] = info;
      }
    }
    res.cells = cells;

    /* Step 45: hand labels work on any tile of the sheet, inside or outside a
     * box. The first hand tile in sheet order wins for each label. */
    var manualByLabel = {}, manualTiles = {}, dropped = {};
    var mkeys = Object.keys(manual).map(function (k) { return Number(k); }).filter(function (k) {
      return isFinite(k) && k === Math.floor(k) && k >= 0 && k < totalCols * totalRows;
    }).sort(function (a, b) { return a - b; });
    for (var mi = 0; mi < mkeys.length; mi++) {
      var mk = mkeys[mi], mv = manual[String(mk)];
      if (mv === "drop") { dropped[mk] = true; continue; }
      if (CROSS_MANUAL_LABELS.indexOf(mv) === -1) continue;
      var mtx = mk % totalCols, mty = Math.floor(mk / totalCols);
      /* Plain Fill and Ground must still be fully opaque. */
      if ((mv === "Fill" || mv === "Ground") && !tileFullyOpaque(data, sheetW, mtx * ts, mty * ts, ts)) continue;
      manualTiles[String(mk)] = mv;
      if (!manualByLabel[mv]) manualByLabel[mv] = { index: mk, cx: mtx, cy: mty, label: mv, manual: true, score: 1, uncertain: false };
    }
    res.manualTiles = manualTiles;

    var usedTiles = {}, picksBy = {}, best = {};
    res.uncertain = {};
    function candidateListFor(label) {
      var list = (autoCands[label] || []).filter(function (c) { return !dropped[c.index]; });
      list.sort(function (a, b) {
        if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
        if (label === "Fill") {
          var da = Math.abs(a.cx - midX) + Math.abs(a.cy - midY);
          var db = Math.abs(b.cx - midX) + Math.abs(b.cy - midY);
          if (da !== db) return da - db;
        }
        return a.index - b.index;
      });
      return list;
    }
    /*
     * Pick one tile for a label. Hand labels always win and are never dropped.
     * Auto picks then check the other picks: do not share a tile with another
     * label, and do not give a corner label an edge-shaped tile. Re-pick a
     * better candidate when the first guess fails the check. Mark the pick
     * unsure when a re-pick was needed or the shape does not fit.
     */
    function chooseFor(label) {
      var m = manualByLabel[label];
      if (m) {
        var mp = { index: m.index, cx: m.cx, cy: m.cy, label: label, manual: true, score: 1, uncertain: false };
        picksBy[label] = mp; usedTiles[mp.index] = label; res.uncertain[label] = false;
        return mp;
      }
      var list = candidateListFor(label);
      if (!list.length) { res.uncertain[label] = false; return null; }
      var chosen = null, conflict = false, i;
      for (i = 0; i < list.length; i++) {
        if (!usedTiles[list[i].index] && shapeFitsLabel(label, list[i].shape)) { chosen = list[i]; break; }
      }
      if (!chosen) {
        for (i = 0; i < list.length; i++) {
          if (!usedTiles[list[i].index]) { chosen = list[i]; conflict = true; break; }
        }
      }
      if (!chosen) {
        for (i = 0; i < list.length; i++) {
          if (shapeFitsLabel(label, list[i].shape)) { chosen = list[i]; conflict = true; break; }
        }
      }
      if (!chosen) { chosen = list[0]; conflict = true; }
      var mis = !shapeFitsLabel(label, chosen.shape);
      var unc = !!chosen.uncertain || conflict || mis;
      var pick = { index: chosen.index, cx: chosen.cx, cy: chosen.cy, label: label, auto: true, score: chosen.score, uncertain: unc };
      picksBy[label] = pick; usedTiles[chosen.index] = label; res.uncertain[label] = unc;
      if (cells[chosen.index]) cells[chosen.index].uncertain = unc;
      return pick;
    }

    res.read = 0;
    var fillPick = chooseFor("Fill"), groundPick = chooseFor("Ground");
    if (fillPick) { best.Fill = fillPick; res.tiles.Fill = fillPick; res.byLabel.Fill = fillPick.index; res.read++; }
    if (groundPick) { best.Ground = groundPick; res.tiles.Ground = groundPick; res.byLabel.Ground = groundPick.index; res.read++; }
    if (fillPick && !groundPick) {
      /* No plain Ground tile: use the opaque Fill tile outside too, never an edge tile. */
      best.Ground = fillPick; res.tiles.Ground = fillPick; res.byLabel.Ground = fillPick.index;
      res.byLabel.Fill = fillPick.index; res.uncertain.Ground = res.uncertain.Fill;
    } else if (!fillPick && groundPick) {
      res.byLabel.Fill = groundPick.index;
    }
    if (!fillPick && !groundPick) res.missing.push("Fill");
    for (var li = 1; li < CROSS_LABEL_ORDER.length; li++) {
      var ln = CROSS_LABEL_ORDER[li];
      var pp = chooseFor(ln);
      if (pp) {
        best[ln] = pp; res.tiles[ln] = pp; res.byLabel[ln] = pp.index; res.read++;
      } else {
        res.missing.push(ln);
      }
    }
    /* A cell whose own guess was not used, or whose label is unsure, shows ?. */
    for (var ck in cells) {
      if (!Object.prototype.hasOwnProperty.call(cells, ck)) continue;
      var ci = cells[ck];
      if (!ci || !ci.autoLabel || ci.manual) continue;
      var chosenForCell = picksBy[ci.autoLabel] || null;
      if (!chosenForCell || chosenForCell.index !== ci.index) ci.uncertain = true;
      else ci.uncertain = !!res.uncertain[ci.autoLabel];
    }
    if (!res.read) { res.error = "No clean tiles were found inside the Edge ring box."; return res; }
    res.ok = true;
    var parts = [];
    for (var pi = 0; pi < CROSS_LABEL_ORDER.length; pi++) {
      var pn = CROSS_LABEL_ORDER[pi];
      if (pn === "Fill") {
        var fillN = (best.Fill ? 1 : 0) + (best.Ground ? 1 : 0);
        if (fillN === 1) parts.push("Fill");
        else if (fillN === 2) parts.push("2 Fill");
      } else if (best[pn]) parts.push(pn);
    }
    res.text = "Edge ring: " + res.read + " tiles read (" + parts.join(", ") + ")";
    if (res.missing.length) res.text += ". Missing: " + res.missing.join(", ") + ".";
    return res;
  }

  /*
   * Find a tile for a wanted label. When the label has no tile, falls back
   * to the closest label present in the cross and returns its name too.
   * Every index is checked against the loaded sheet tile count.
   */
  function crossFindLabel(cross, wantLabel, limit) {
    function okIndex(idx) {
      if (typeof idx !== "number" || !isFinite(idx) || idx < 0 || idx !== Math.floor(idx)) return false;
      if (limit && idx >= limit) return false;
      /* When the cross names its box, only tiles inside that box may be used,
       * plus any tile the user labelled by hand (step 45). */
      if (cross.box && cross.cols && !(cross.manualTiles && Object.prototype.hasOwnProperty.call(cross.manualTiles, String(idx)))) {
        var bx = idx % cross.cols, by = Math.floor(idx / cross.cols);
        if (bx < cross.box.x || bx >= cross.box.x + cross.box.w || by < cross.box.y || by >= cross.box.y + cross.box.h) return false;
      }
      return true;
    }
    /* Ground only ever uses the plain Ground tile or the plain Fill tile.
     * Edge and corner labels never fall back to Ground, so Ground never goes inside the patch. */
    var order = wantLabel === "Ground"
      ? ["Ground", "Fill"]
      : ["Fill", "N", "NE", "E", "SE", "S", "SW", "W", "NW", "IN_NW", "IN_NE", "IN_SE", "IN_SW"];
    var hasWant = Object.prototype.hasOwnProperty.call(CROSS_LABEL_MASK, wantLabel);
    var wantMask = hasWant ? CROSS_LABEL_MASK[wantLabel] : 0;
    var best = null, bestScore = 99;
    for (var i = 0; i < order.length; i++) {
      var nm = order[i];
      var idx = cross.byLabel ? cross.byLabel[nm] : undefined;
      if (!okIndex(idx)) continue;
      var sc = bitCount4(CROSS_LABEL_MASK[nm] ^ wantMask);
      if (nm === wantLabel) sc = -1;
      else if (wantLabel === "Ground") {
        if (nm === "Fill") sc = 1;
      }
      if (sc < bestScore) { bestScore = sc; best = { index: idx, name: nm }; }
    }
    return best;
  }

  /*
   * Check a stored Edge ring against the sheet. Every stored tile index must
   * be inside the box, clean (no white or text pixels, not mostly empty) and
   * still use the stored ring ground colour or patch colour. A Fill tile must
   * also stay plain and match the stored middle tile of the box.
   */
  /*
   * Step 45: build a label set from hand labels alone, with no box. The map
   * uses these labels directly. Ground and patch colours come from the hand
   * Ground and Fill tiles so the photo map can still split ground and patch.
   */
  function buildManualCross(data, sheetW, sheetH, tileSize, manual) {
    var ts = Math.floor(tileSize) || 32;
    var totalCols = Math.floor(sheetW / ts), totalRows = Math.floor(sheetH / ts);
    var res = { ok: false, manualOnly: true, byLabel: {}, tiles: {}, cells: {}, cols: totalCols, rows: totalRows,
      sheetW: sheetW, sheetH: sheetH, tileSize: ts, patch: null, ground: null, mid: null, missing: [], read: 0,
      text: "Edge ring: no hand labels set.", error: "", uncertain: {}, manualTiles: {}, box: null, guide: { found: false },
      groundSource: "hand", patchSource: "hand" };
    if (!data || !manual || typeof manual !== "object") return res;
    var keys = Object.keys(manual).map(function (k) { return Number(k); }).filter(function (k) {
      return isFinite(k) && k === Math.floor(k) && k >= 0 && k < totalCols * totalRows;
    }).sort(function (a, b) { return a - b; });
    for (var mi = 0; mi < keys.length; mi++) {
      var mk = keys[mi], mv = manual[String(mk)];
      if (CROSS_MANUAL_LABELS.indexOf(mv) === -1) continue;
      var mx = mk % totalCols, my = Math.floor(mk / totalCols);
      if ((mv === "Fill" || mv === "Ground") && !tileFullyOpaque(data, sheetW, mx * ts, my * ts, ts)) continue;
      res.manualTiles[String(mk)] = mv;
      if (!res.byLabel[mv]) res.byLabel[mv] = mk;
      var info = { index: mk, cx: mx, cy: my, label: mv, autoLabel: mv, manual: true, clean: true, score: 1, uncertain: false };
      res.cells[mk] = info;
    }
    var lblKeys = Object.keys(res.byLabel);
    if (!lblKeys.length) return res;
    for (var li = 0; li < lblKeys.length; li++) {
      var lb = lblKeys[li], lk = res.byLabel[lb];
      res.tiles[String(lk)] = lb;
    }
    function tileAvg(label) {
      var idx = res.byLabel[label];
      if (idx === undefined) return null;
      var avg = avgPixels(data, sheetW, (idx % totalCols) * ts, Math.floor(idx / totalCols) * ts, ts, ts);
      return avg ? { r: avg.r, g: avg.g, b: avg.b } : null;
    }
    res.ground = tileAvg("Ground");
    res.patch = tileAvg("Fill");
    if (!res.patch) {
      for (var pi = 0; pi < lblKeys.length; pi++) {
        if (lblKeys[pi] !== "Ground" && lblKeys[pi] !== "Fill") { res.patch = tileAvg(lblKeys[pi]); if (res.patch) break; }
      }
    }
    res.mid = res.patch;
    var parts = [];
    for (var oi = 0; oi < CROSS_LABEL_ORDER.length; oi++) {
      var nm = CROSS_LABEL_ORDER[oi];
      if (nm === "Fill") {
        var hasFill = res.byLabel.Fill !== undefined;
        var hasGround = res.byLabel.Ground !== undefined;
        if (hasFill && hasGround) parts.push("2 Fill");
        else if (hasFill) parts.push("Fill");
        else if (hasGround) parts.push("Ground");
      } else if (res.byLabel[nm] !== undefined) parts.push(nm);
    }
    for (var mi2 = 0; mi2 < CROSS_LABEL_ORDER.length; mi2++) {
      var mn = CROSS_LABEL_ORDER[mi2];
      if (mn === "Fill") {
        if (res.byLabel.Fill === undefined && res.byLabel.Ground === undefined) res.missing.push("Fill");
      } else if (res.byLabel[mn] === undefined) {
        res.missing.push(mn);
      }
    }
    res.read = lblKeys.length;
    res.ok = true;
    res.text = "Edge ring: " + res.read + " label" + (res.read === 1 ? "" : "s") + " set by hand (" + parts.join(", ") + ")";
    if (res.missing.length) res.text += ". Missing: " + res.missing.join(", ") + ".";
    return res;
  }

  function validateStoredCross(data, sheetW, sheetH, tileSize, stored) {
    if (!stored || typeof stored !== "object") return { ok: false, reason: "no stored box" };
    if (stored.v !== CROSS_STORE_VERSION) return { ok: false, reason: "the stored box has no current version" };
    var ts = Math.floor(tileSize) || 32;
    var totalCols = Math.floor(sheetW / ts), totalRows = Math.floor(sheetH / ts);
    var x = Number(stored.x), y = Number(stored.y), w = Number(stored.w), h = Number(stored.h);
    if (!isFinite(x) || !isFinite(y) || !isFinite(w) || !isFinite(h) ||
      x !== Math.floor(x) || y !== Math.floor(y) || w !== Math.floor(w) || h !== Math.floor(h) ||
      x < 0 || y < 0 || w < 1 || h < 1 || x + w > totalCols || y + h > totalRows) {
      return { ok: false, reason: "the stored box is outside the sheet" };
    }
    function rgbOk(c) {
      return !!c && typeof c === "object" && isFinite(c.r) && isFinite(c.g) && isFinite(c.b) &&
        c.r >= 0 && c.r <= 255 && c.g >= 0 && c.g <= 255 && c.b >= 0 && c.b <= 255;
    }
    if (!rgbOk(stored.ground) || !rgbOk(stored.patch)) return { ok: false, reason: "the stored ground and patch colours are missing" };
    var tiles = stored.tiles;
    if (!tiles || typeof tiles !== "object") return { ok: false, reason: "it has no stored tile labels" };
    var keys = Object.keys(tiles);
    if (!keys.length) return { ok: false, reason: "it has no stored tile labels" };
    var area = ts * ts;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i], idx = Number(k), label = tiles[k];
      if (typeof label !== "string" || CROSS_MANUAL_LABELS.indexOf(label) === -1) return { ok: false, reason: "tile " + k + " has an unknown label" };
      if (!isFinite(idx) || idx !== Math.floor(idx) || idx < 0 || idx >= totalCols * totalRows) return { ok: false, reason: "tile " + k + " is not a sheet cell" };
      var cx = idx % totalCols, cy = Math.floor(idx / totalCols);
      if (cx < x || cx >= x + w || cy < y || cy >= y + h) return { ok: false, reason: "tile " + idx + " is outside the box" };
      var st = crossTileStats(data, sheetW, cx * ts, cy * ts, ts, stored.ground, stored.patch);
      if (st.whiteCount > Math.max(6, area * CROSS_WHITE_SHARE)) return { ok: false, reason: "tile " + idx + " has white pixels" };
      if (st.inkCount > Math.max(8, area * CROSS_INK_SHARE)) return { ok: false, reason: "tile " + idx + " has text pixels" };
      if (st.opaqueCount < area * 0.55) return { ok: false, reason: "tile " + idx + " is mostly empty" };
      if (st.gCount + st.pCount < area * CROSS_VALID_MIN_SHARE) return { ok: false, reason: "tile " + idx + " is no longer the ring ground or patch colour" };
      var gShare = st.gCount / (st.gCount + st.pCount);
      if (label === "Fill") {
        if (st.fullCount !== area || st.clearCount !== 0) return { ok: false, reason: "tile " + idx + " is not fully opaque" };
        if (st.opaqueCount < area * CROSS_FILL_OPAQUE) return { ok: false, reason: "tile " + idx + " is not a plain Fill tile" };
        if (gShare > CROSS_FILL_PURE) return { ok: false, reason: "tile " + idx + " is no longer the patch colour" };
        if (rgbOk(stored.mid)) {
          var avg = avgPixels(data, sheetW, cx * ts, cy * ts, ts, ts);
          if (!avg || rgbDist(avg, stored.mid) > CROSS_FILL_MATCH) return { ok: false, reason: "tile " + idx + " does not match the middle tile of the box" };
        }
      }
      if (label === "Ground" && (st.fullCount !== area || st.clearCount !== 0)) return { ok: false, reason: "tile " + idx + " is not fully opaque" };
      if (label === "Ground" && gShare < CROSS_GROUND_PURE) return { ok: false, reason: "tile " + idx + " is no longer plain ground" };
      if (label !== "Fill" && label !== "Ground" && gShare <= CROSS_FILL_PURE) return { ok: false, reason: "tile " + idx + " is no longer an edge or corner tile" };
    }
    if (stored.byLabel && typeof stored.byLabel === "object") {
      var bkeys = Object.keys(stored.byLabel);
      for (var bi = 0; bi < bkeys.length; bi++) {
        var lb = bkeys[bi], bidx = stored.byLabel[lb];
        if (CROSS_MANUAL_LABELS.indexOf(lb) === -1) return { ok: false, reason: "it stores an unknown label" };
        var storedCellLabel = tiles[String(bidx)];
        /* Step 44: a small box with no plain Ground tile aliases Ground to its
         * opaque Fill tile, and a box with no Fill tile aliases Fill to Ground. */
        var aliasOk = (lb === "Ground" && storedCellLabel === "Fill") || (lb === "Fill" && storedCellLabel === "Ground");
        if (!storedCellLabel || (storedCellLabel !== lb && !aliasOk)) return { ok: false, reason: "the stored label list does not match its tiles" };
      }
    }
    return { ok: true, reason: "" };
  }

  var api = {
    MIN_SIDE: MIN_SIDE,
    MAX_SIDE: MAX_SIDE,
    cellGrid: cellGrid,
    buildTileProfiles: buildTileProfiles,
    generatePhotoMap: generatePhotoMap,
    crossTilesFromGrid: crossTilesFromGrid,
    crossTileAt: crossTileAt,
    buildManualCross: buildManualCross,
    readEdgeCross: readEdgeCross,
    validateStoredCross: validateStoredCross,
    crossTileStats: crossTileStats,
    CROSS_STORE_VERSION: CROSS_STORE_VERSION,
    findGuide: findGuide,
    crossFindLabel: crossFindLabel,
    crossKind: crossKind,
    crossMaskName: crossMaskName,
    CROSS_LABEL_ORDER: CROSS_LABEL_ORDER,
    CROSS_MANUAL_LABELS: CROSS_MANUAL_LABELS,
    CROSS_GUIDE_LAYOUT: CROSS_GUIDE_LAYOUT,
    CROSS_TIP: CROSS_TIP,
    scoreColours: scoreColours,
    rgbDist: rgbDist
  };

  root.PixelSmithPhotoMap = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
