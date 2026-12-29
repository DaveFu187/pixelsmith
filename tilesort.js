/*
 * PixelSmith tile sorter. No DOM here, so Node can test it alone.
 *
 * It reads the pixels of every tile and gives each tile a role:
 *   ground: grass or dirt (the tile's main ground colour)
 *   shape:  fill, edge, corner or transparent
 *
 * Rules, in short:
 *  1. A tile that is almost all transparent is "transparent".
 *  2. A tile with a uniform dark frame around it (a 1 to 2 px outline) has
 *     the frame removed first, so the frame is not read as an edge.
 *  3. The main colour of each tile is found. All main colours are split
 *     into two ground colours when they are far apart: the greener one is
 *     grass, the other is dirt. If there is only one family, it is grass.
 *  4. Shape comes from the outer band of the tile (outline removed):
 *     - other ground on no side and no corner block -> fill
 *     - other ground on one side -> edge
 *     - other ground on two sides that touch -> corner
 *     - other ground on two sides that face each other -> edge
 *     - other ground on three or four sides -> corner
 *     - other ground only in a corner block -> corner
 */
(function (root) {
  "use strict";

  var GROUPS = [
    { id: "grass-fill", ground: "grass", shape: "fill", label: "Grass fill" },
    { id: "grass-edge", ground: "grass", shape: "edge", label: "Grass edge" },
    { id: "grass-corner", ground: "grass", shape: "corner", label: "Grass corner" },
    { id: "dirt-fill", ground: "dirt", shape: "fill", label: "Dirt fill" },
    { id: "dirt-edge", ground: "dirt", shape: "edge", label: "Dirt edge" },
    { id: "dirt-corner", ground: "dirt", shape: "corner", label: "Dirt corner" },
    { id: "transparent", ground: "none", shape: "transparent", label: "Transparent" }
  ];

  var GROUP_IDS = GROUPS.map(function (g) { return g.id; });

  var ALPHA_CUT = 128;             // pixels below this alpha count as see-through
  var TRANSPARENT_FRACTION = 0.85; // this share see-through -> transparent tile
  var BIN_TOL = 70;                // colour distance that counts as "same colour"
  var GROUND_SPLIT = 60;           // two grounds must be at least this far apart
  var GROUND_MIN_SHARE = 0.08;     // minor ground must hold this share of tiles
  var FRAME_PURITY = 0.9;          // ring must be this pure to count as an outline
  var FRAME_DIFF = 70;             // outline must differ this much from the inside
  var SIDE_OTHER = 0.45;           // share of "other ground" needed to mark a side
  var MAX_INSET = 2;               // outline thickness we can remove

  function dist(a, b) {
    var dr = a.r - b.r;
    var dg = a.g - b.g;
    var db = a.b - b.b;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }

  function meanColor(colors) {
    var r = 0, g = 0, b = 0;
    for (var i = 0; i < colors.length; i++) {
      r += colors[i].r;
      g += colors[i].g;
      b += colors[i].b;
    }
    var n = colors.length || 1;
    return { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n) };
  }

  /*
   * Colour family around one bin: mean of all pixels within BIN_TOL of the
   * bin centre, and how many pixels that is.
   */
  function familyAround(data, sw, x0, y0, w, h, bin, skip) {
    var br = ((bin >> 8) & 15) * 16 + 8;
    var bg = ((bin >> 4) & 15) * 16 + 8;
    var bb = (bin & 15) * 16 + 8;
    var sr = 0, sg = 0, sb = 0, n = 0;
    var tol2 = BIN_TOL * BIN_TOL;
    for (var y = y0; y < y0 + h; y++) {
      for (var x = x0; x < x0 + w; x++) {
        var i = (y * sw + x) * 4;
        if (data[i + 3] < ALPHA_CUT) continue;
        var r = data[i], g = data[i + 1], b = data[i + 2];
        var dr = r - br, dg = g - bg, db = b - bb;
        if (dr * dr + dg * dg + db * db > tol2) continue;
        if (skip) {
          var er = r - skip.r, eg = g - skip.g, eb = b - skip.b;
          if (er * er + eg * eg + eb * eb <= tol2) continue;
        }
        sr += r; sg += g; sb += b; n++;
      }
    }
    if (!n) return null;
    return { r: Math.round(sr / n), g: Math.round(sg / n), b: Math.round(sb / n), count: n };
  }

  /*
   * Most common colour family in a rectangle of the sheet.
   * One 4-bit bin can split a noisy colour in two, so it checks the two
   * biggest colour families and keeps the larger one.
   */
  function dominantRect(data, sw, x0, y0, w, h) {
    var bins = new Int32Array(4096);
    var x, y, i, key, opaque = 0;
    for (y = y0; y < y0 + h; y++) {
      for (x = x0; x < x0 + w; x++) {
        i = (y * sw + x) * 4;
        if (data[i + 3] < ALPHA_CUT) continue;
        opaque++;
        key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
        bins[key]++;
      }
    }
    if (!opaque) return null;

    function topBin(skip) {
      var best = -1, bestN = 0;
      for (key = 0; key < 4096; key++) {
        if (bins[key] <= bestN) continue;
        if (skip) {
          // skip bins close to the first family
          var br = ((key >> 8) & 15) * 16 + 8;
          var bg = ((key >> 4) & 15) * 16 + 8;
          var bb = (key & 15) * 16 + 8;
          var dr = br - skip.r, dg = bg - skip.g, db = bb - skip.b;
          if (dr * dr + dg * dg + db * db <= BIN_TOL * BIN_TOL) continue;
        }
        bestN = bins[key];
        best = key;
      }
      return best;
    }

    var first = familyAround(data, sw, x0, y0, w, h, topBin(null), null);
    if (!first) return null;
    first.opaque = opaque;
    first.purity = first.count / opaque;
    if (first.count * 2 >= opaque) return first;

    var secondBin = topBin(first);
    if (secondBin >= 0) {
      var second = familyAround(data, sw, x0, y0, w, h, secondBin, first);
      if (second && second.count > first.count) {
        second.opaque = opaque;
        second.purity = second.count / opaque;
        return second;
      }
    }
    return first;
  }

  /* Most common colour on the 1 px ring of a tile, set in by "inset" pixels. */
  function dominantRing(data, sw, ox, oy, ts, inset) {
    var bins = new Int32Array(4096);
    var x0 = ox + inset, y0 = oy + inset;
    var x1 = ox + ts - 1 - inset, y1 = oy + ts - 1 - inset;
    var x, y, i, key, opaque = 0, ringSize = 0;
    for (y = y0; y <= y1; y++) {
      for (x = x0; x <= x1; x++) {
        if (y !== y0 && y !== y1 && x !== x0 && x !== x1) continue;
        ringSize++;
        i = (y * sw + x) * 4;
        if (data[i + 3] < ALPHA_CUT) continue;
        opaque++;
        key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
        bins[key]++;
      }
    }
    if (!opaque) return null;
    var best = 0, bestN = -1;
    for (key = 0; key < 4096; key++) {
      if (bins[key] > bestN) { bestN = bins[key]; best = key; }
    }
    var br = ((best >> 8) & 15) * 16 + 8;
    var bg = ((best >> 4) & 15) * 16 + 8;
    var bb = (best & 15) * 16 + 8;
    var sr = 0, sg = 0, sb = 0, n = 0;
    var tol2 = BIN_TOL * BIN_TOL;
    for (y = y0; y <= y1; y++) {
      for (x = x0; x <= x1; x++) {
        if (y !== y0 && y !== y1 && x !== x0 && x !== x1) continue;
        i = (y * sw + x) * 4;
        if (data[i + 3] < ALPHA_CUT) continue;
        var dr = data[i] - br, dg = data[i + 1] - bg, db = data[i + 2] - bb;
        if (dr * dr + dg * dg + db * db <= tol2) {
          sr += data[i];
          sg += data[i + 1];
          sb += data[i + 2];
          n++;
        }
      }
    }
    return {
      r: Math.round(sr / n),
      g: Math.round(sg / n),
      b: Math.round(sb / n),
      count: n,
      opaque: opaque,
      ringSize: ringSize,
      purity: n / opaque
    };
  }

  /* Pass 1: transparent check, outline removal, main colour. */
  function readTile(data, sw, ts, cx, cy) {
    var ox = cx * ts, oy = cy * ts;
    var x, y, i, opaque = 0;
    for (y = 0; y < ts; y++) {
      for (x = 0; x < ts; x++) {
        i = ((oy + y) * sw + (ox + x)) * 4;
        if (data[i + 3] >= ALPHA_CUT) opaque++;
      }
    }
    var total = ts * ts;
    if (1 - opaque / total >= TRANSPARENT_FRACTION) {
      return { cx: cx, cy: cy, transparent: true, inset: 0, mid: null };
    }

    var inset = 0;
    while (inset < MAX_INSET && ts - 2 * inset >= 6) {
      var ring = dominantRing(data, sw, ox, oy, ts, inset);
      if (!ring || ring.purity < FRAME_PURITY) break;
      if (ring.opaque < ring.ringSize * 0.9) break;
      var iw = ts - 2 * (inset + 1);
      if (iw < 2) break;
      var inner = dominantRect(data, sw, ox + inset + 1, oy + inset + 1, iw, iw);
      if (!inner || inner.opaque < 0.5 * iw * iw) break;
      if (dist(ring, inner) <= FRAME_DIFF) break;
      inset++;
    }

    var mid = dominantRect(data, sw, ox + inset, oy + inset, ts - 2 * inset, ts - 2 * inset);
    return { cx: cx, cy: cy, transparent: false, inset: inset, mid: mid };
  }

  /* Pass 2: split the main colours into two grounds (grass and dirt). */
  function findGrounds(tiles) {
    var pts = [];
    for (var t = 0; t < tiles.length; t++) {
      if (!tiles[t].transparent && tiles[t].mid) pts.push(tiles[t].mid);
    }
    if (!pts.length) return { two: false, centers: [] };

    // Farthest pair of main colours, as the first two ground seeds.
    var ai = 0, bi = 0, maxD = -1;
    for (var i = 0; i < pts.length; i++) {
      for (var j = i + 1; j < pts.length; j++) {
        var d = dist(pts[i], pts[j]);
        if (d > maxD) { maxD = d; ai = i; bi = j; }
      }
    }
    if (maxD < GROUND_SPLIT) {
      return { two: false, centers: [meanColor(pts)] };
    }

    var c0 = { r: pts[ai].r, g: pts[ai].g, b: pts[ai].b };
    var c1 = { r: pts[bi].r, g: pts[bi].g, b: pts[bi].b };
    var n0 = 0, n1 = 0;

    for (var iter = 0; iter < 12; iter++) {
      var s0 = { r: 0, g: 0, b: 0 }, s1 = { r: 0, g: 0, b: 0 };
      n0 = 0;
      n1 = 0;
      for (var k = 0; k < pts.length; k++) {
        if (dist(pts[k], c0) <= dist(pts[k], c1)) {
          s0.r += pts[k].r; s0.g += pts[k].g; s0.b += pts[k].b; n0++;
        } else {
          s1.r += pts[k].r; s1.g += pts[k].g; s1.b += pts[k].b; n1++;
        }
      }
      if (!n0 || !n1) break;
      c0 = { r: Math.round(s0.r / n0), g: Math.round(s0.g / n0), b: Math.round(s0.b / n0) };
      c1 = { r: Math.round(s1.r / n1), g: Math.round(s1.g / n1), b: Math.round(s1.b / n1) };
    }

    if (!n0 || !n1 || dist(c0, c1) < GROUND_SPLIT || Math.min(n0, n1) < GROUND_MIN_SHARE * pts.length) {
      return { two: false, centers: [meanColor(pts)] };
    }

    // The greener ground is grass, the other is dirt.
    var green0 = c0.g - (c0.r + c0.b) / 2;
    var green1 = c1.g - (c1.r + c1.b) / 2;
    if (green1 > green0) {
      var tmp = c0; c0 = c1; c1 = tmp;
    }
    return { two: true, centers: [c0, c1] };
  }

  function otherFraction(data, sw, x0, y0, w, h, ownC, otherC) {
    var opaque = 0, other = 0;
    for (var y = y0; y < y0 + h; y++) {
      for (var x = x0; x < x0 + w; x++) {
        var i = (y * sw + x) * 4;
        if (data[i + 3] < ALPHA_CUT) continue;
        opaque++;
        var r = data[i], g = data[i + 1], b = data[i + 2];
        var d0 = (r - ownC.r) * (r - ownC.r) + (g - ownC.g) * (g - ownC.g) + (b - ownC.b) * (b - ownC.b);
        var d1 = (r - otherC.r) * (r - otherC.r) + (g - otherC.g) * (g - otherC.g) + (b - otherC.b) * (b - otherC.b);
        if (d1 < d0) other++;
      }
    }
    return opaque ? other / opaque : 0;
  }

  function cornerFromSides(a, b) {
    var hasTop = a === "top" || b === "top";
    var hasBottom = a === "bottom" || b === "bottom";
    var hasLeft = a === "left" || b === "left";
    if (hasTop && hasLeft) return "tl";
    if (hasTop) return "tr";
    if (hasBottom && hasLeft) return "bl";
    return "br";
  }

  function classifyShape(data, sw, ts, info, grounds) {
    if (info.transparent) return { ground: "none", shape: "transparent", edgeSide: null, corner: null };
    if (!grounds.two) return { ground: "grass", shape: "fill", edgeSide: null, corner: null };

    var own = dist(info.mid, grounds.centers[0]) <= dist(info.mid, grounds.centers[1]) ? 0 : 1;
    var ownC = grounds.centers[own];
    var otherC = grounds.centers[1 - own];

    var inset = info.inset;
    var eff = ts - 2 * inset;
    var ex = info.cx * ts + inset;
    var ey = info.cy * ts + inset;
    var band = Math.max(1, Math.min(4, Math.round(ts / 8)));
    var cut = Math.floor(eff * 0.2);
    var span = eff - 2 * cut;

    var sideFrac = {
      top: otherFraction(data, sw, ex + cut, ey, span, band, ownC, otherC),
      bottom: otherFraction(data, sw, ex + cut, ey + eff - band, span, band, ownC, otherC),
      left: otherFraction(data, sw, ex, ey + cut, band, span, ownC, otherC),
      right: otherFraction(data, sw, ex + eff - band, ey + cut, band, span, ownC, otherC)
    };
    var cornerFrac = {
      tl: otherFraction(data, sw, ex, ey, band, band, ownC, otherC),
      tr: otherFraction(data, sw, ex + eff - band, ey, band, band, ownC, otherC),
      bl: otherFraction(data, sw, ex, ey + eff - band, band, band, ownC, otherC),
      br: otherFraction(data, sw, ex + eff - band, ey + eff - band, band, band, ownC, otherC)
    };

    var full = [];
    ["top", "bottom", "left", "right"].forEach(function (side) {
      if (sideFrac[side] >= SIDE_OTHER) full.push(side);
    });
    var anyCorner = Object.keys(cornerFrac).some(function (c) {
      return cornerFrac[c] >= SIDE_OTHER;
    });

    // Which way the other ground sits, for map blending.
    var bestSide = "top";
    ["top", "right", "bottom", "left"].forEach(function (side) {
      if (sideFrac[side] > sideFrac[bestSide]) bestSide = side;
    });
    var bestCorner = "tl";
    ["tl", "tr", "bl", "br"].forEach(function (c) {
      if (cornerFrac[c] > cornerFrac[bestCorner]) bestCorner = c;
    });

    var shape;
    if (full.length === 0) {
      shape = anyCorner ? "corner" : "fill";
    } else if (full.length === 1) {
      shape = "edge";
    } else if (full.length === 2) {
      var firstAcross = full[0] === "top" || full[0] === "bottom";
      var secondAcross = full[1] === "top" || full[1] === "bottom";
      shape = firstAcross === secondAcross ? "edge" : "corner";
    } else {
      shape = "corner";
    }

    var edgeSide = bestSide;
    var corner = bestCorner;
    if (shape === "edge") {
      if (full.length === 1) edgeSide = full[0];
      else if (full.length === 2) edgeSide = sideFrac[full[0]] >= sideFrac[full[1]] ? full[0] : full[1];
    } else if (shape === "corner") {
      if (full.length === 2) {
        corner = cornerFromSides(full[0], full[1]);
      }
    }

    return {
      ground: own === 0 ? "grass" : "dirt",
      shape: shape,
      edgeSide: edgeSide,
      corner: corner
    };
  }

  /*
   * Put labeled boxes on top of a role list. A box covers whole tiles.
   * Tiles in a box take the box group; other tiles keep their role.
   * If boxes overlap, the later box wins. The input list is not changed.
   */
  function applyLabels(roles, cols, rows, boxes) {
    var out = roles.slice();
    if (!Array.isArray(boxes)) return out;
    for (var b = 0; b < boxes.length; b++) {
      var box = boxes[b];
      if (!box || GROUP_IDS.indexOf(box.group) === -1) continue;
      var x0 = Math.max(0, Math.min(cols - 1, box.x | 0));
      var y0 = Math.max(0, Math.min(rows - 1, box.y | 0));
      var x1 = Math.max(0, Math.min(cols - 1, (box.x | 0) + (box.w | 0) - 1));
      var y1 = Math.max(0, Math.min(rows - 1, (box.y | 0) + (box.h | 0) - 1));
      for (var y = y0; y <= y1; y++) {
        for (var x = x0; x <= x1; x++) {
          out[y * cols + x] = box.group;
        }
      }
    }
    return out;
  }

  function autoSortTiles(data, width, height, tileSize) {
    var cols = Math.floor(width / tileSize);
    var rows = Math.floor(height / tileSize);
    var tiles = [];
    var cx, cy;
    for (cy = 0; cy < rows; cy++) {
      for (cx = 0; cx < cols; cx++) {
        tiles.push(readTile(data, width, tileSize, cx, cy));
      }
    }

    var grounds = findGrounds(tiles);
    var roles = [];
    var details = [];
    for (var i = 0; i < tiles.length; i++) {
      var res = classifyShape(data, width, tileSize, tiles[i], grounds);
      var group = res.shape === "transparent" ? "transparent" : res.ground + "-" + res.shape;
      roles.push(group);
      details.push({
        index: i,
        group: group,
        ground: res.ground,
        shape: res.shape,
        edgeSide: res.edgeSide,
        corner: res.corner,
        inset: tiles[i].inset
      });
    }

    return {
      roles: roles,
      details: details,
      grounds: grounds
    };
  }

  var api = {
    GROUPS: GROUPS,
    GROUP_IDS: GROUP_IDS,
    autoSortTiles: autoSortTiles,
    applyLabels: applyLabels
  };

  root.PixelSmithSort = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
