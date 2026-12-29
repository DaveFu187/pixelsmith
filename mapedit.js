/*
 * PixelSmith map box edits: rotate or flip a rectangular box of map tiles.
 * No DOM here, so Node can test it alone.
 *
 * A cell has three things:
 *   grid[cell]   - 0 = ground, 1 = path
 *   tiles[cell]  - tile index on the sheet
 *   flips[cell]  - tile orientation, 3 bits (0 = as drawn on the sheet):
 *                  bit 0 = flip left-right  (Tiled 0x80000000)
 *                  bit 1 = flip up-down     (Tiled 0x40000000)
 *                  bit 2 = diagonal flip    (Tiled 0x20000000)
 * The order is the Tiled order: diagonal flip first, then horizontal, then
 * vertical. So diagonal + vertical is a 90 degree clockwise turn, and
 * diagonal + horizontal is a 90 degree anticlockwise turn.
 *
 * A box edit reads the old box, then writes the new box at the same top-left
 * corner. The rest of the map is not touched. A rotated box swaps its width
 * and height; if the rotated box would stick out past the right or bottom
 * edge of the map, the edit is refused.
 */
(function (root) {
  "use strict";

  var H = 1;   // flip left-right
  var V = 2;   // flip up-down
  var D = 4;   // diagonal flip (Tiled anti-diagonal)
  var CW = D | V;   // 6: 90 degrees clockwise
  var CCW = D | H;  // 5: 90 degrees anticlockwise

  /* Map one point (u, v) through an orientation code. */
  function transformPoint(code, u, v) {
    if (code & D) {
      var nu = 1 - v;
      var nv = 1 - u;
      u = nu;
      v = nv;
    }
    if (code & H) u = 1 - u;
    if (code & V) v = 1 - v;
    return [u, v];
  }

  /* compose[a][b] = the code that does b first, then a. */
  var composeTable = (function () {
    var pts = [[0, 0], [1, 0], [0, 1]];
    var table = [];
    for (var a = 0; a < 8; a++) {
      table[a] = [];
      for (var b = 0; b < 8; b++) {
        var found = -1;
        for (var c = 0; c < 8; c++) {
          var ok = true;
          for (var p = 0; p < pts.length; p++) {
            var q = transformPoint(b, pts[p][0], pts[p][1]);
            var r = transformPoint(a, q[0], q[1]);
            var got = transformPoint(c, pts[p][0], pts[p][1]);
            if (got[0] !== r[0] || got[1] !== r[1]) { ok = false; break; }
          }
          if (ok) { found = c; break; }
        }
        table[a][b] = found;
      }
    }
    return table;
  })();

  function compose(a, b) {
    return composeTable[a & 7][b & 7];
  }

  /* Pixel map for one tile: source pixel index sy * size + sx -> dest index. */
  var pixelCache = {};

  function pixelMap(code, size) {
    var key = (code & 7) + ":" + size;
    if (pixelCache[key]) return pixelCache[key];
    var map = new Int32Array(size * size);
    var max = size - 1;
    for (var sy = 0; sy < size; sy++) {
      for (var sx = 0; sx < size; sx++) {
        var x = sx, y = sy;
        if (code & D) {
          var nx = max - y;
          var ny = max - x;
          x = nx;
          y = ny;
        }
        if (code & H) x = max - x;
        if (code & V) y = max - y;
        map[sy * size + sx] = y * size + x;
      }
    }
    pixelCache[key] = map;
    return map;
  }

  /* Tiled gid flip bits for an orientation code. */
  function tiledFlagBits(code) {
    var bits = 0;
    if (code & H) bits |= 0x80000000;
    if (code & V) bits |= 0x40000000;
    if (code & D) bits |= 0x20000000;
    return bits >>> 0;
  }

  function snapshotRect(map, x, y, w, h) {
    var mw = map.width;
    var grid = new Uint8Array(w * h);
    var tiles = new Int32Array(w * h);
    var flips = new Uint8Array(w * h);
    var n = w * h;
    for (var ly = 0; ly < h; ly++) {
      var src = (y + ly) * mw + x;
      var dst = ly * w;
      for (var lx = 0; lx < w; lx++) {
        var k = src + lx;
        var d = dst + lx;
        grid[d] = map.grid[k];
        tiles[d] = map.tiles[k];
        flips[d] = map.flips ? map.flips[k] : 0;
      }
    }
    return { x: x, y: y, w: w, h: h, grid: grid, tiles: tiles, flips: flips };
  }

  function restoreRect(map, snap) {
    var mw = map.width;
    for (var ly = 0; ly < snap.h; ly++) {
      var dst = (snap.y + ly) * mw + snap.x;
      var src = ly * snap.w;
      for (var lx = 0; lx < snap.w; lx++) {
        var k = dst + lx;
        var s = src + lx;
        map.grid[k] = snap.grid[s];
        map.tiles[k] = snap.tiles[s];
        if (map.flips) map.flips[k] = snap.flips[s];
      }
    }
  }

  /*
   * Apply one box edit to map ({ width, height, grid, tiles, flips }).
   * box is { x, y, w, h } in tile cells.
   * kind is "rotate-cw", "rotate-ccw", "flip-h" or "flip-v".
   * Returns { ok: true, op } or { ok: false, error }.
   * op holds boxBefore, boxAfter and the before/after snapshots for undo.
   */
  function applyBoxEdit(map, kind, box) {
    if (!map || !box) return { ok: false, error: "No map or box to edit." };
    var mw = map.width, mh = map.height;
    if (!map.grid || !map.tiles || map.grid.length !== mw * mh || map.tiles.length !== mw * mh) {
      return { ok: false, error: "The map is not ready." };
    }
    if (!map.flips || map.flips.length !== mw * mh) map.flips = new Uint8Array(mw * mh);

    var x = box.x | 0, y = box.y | 0, w = box.w | 0, h = box.h | 0;
    if (w < 1 || h < 1 || x < 0 || y < 0 || x + w > mw || y + h > mh) {
      return { ok: false, error: "Select a box inside the map first." };
    }

    var nw = w, nh = h;
    var opCode = 0;
    if (kind === "rotate-cw") { nw = h; nh = w; opCode = CW; }
    else if (kind === "rotate-ccw") { nw = h; nh = w; opCode = CCW; }
    else if (kind === "flip-h") { opCode = H; }
    else if (kind === "flip-v") { opCode = V; }
    else return { ok: false, error: "Unknown box action." };

    if (x + nw > mw || y + nh > mh) {
      return {
        ok: false,
        error: "The turned box would stick out past the map edge. Select a box that is further from the right or bottom edge."
      };
    }

    // Read the whole old box before anything is written, because old and new overlap.
    var oldGrid = new Uint8Array(w * h);
    var oldTiles = new Int32Array(w * h);
    var oldFlips = new Uint8Array(w * h);
    for (var oy = 0; oy < h; oy++) {
      for (var ox = 0; ox < w; ox++) {
        var ok = (y + oy) * mw + (x + ox);
        var oi = oy * w + ox;
        oldGrid[oi] = map.grid[ok];
        oldTiles[oi] = map.tiles[ok];
        oldFlips[oi] = map.flips[ok];
      }
    }

    var before = snapshotRect(map, x, y, nw, nh);

    for (var ly = 0; ly < nh; ly++) {
      for (var lx = 0; lx < nw; lx++) {
        var sx, sy;
        if (kind === "rotate-cw") {
          // dest (lx, ly) comes from old (ly, h - 1 - lx)
          sx = ly;
          sy = h - 1 - lx;
        } else if (kind === "rotate-ccw") {
          // dest (lx, ly) comes from old (w - 1 - ly, lx)
          sx = w - 1 - ly;
          sy = lx;
        } else if (kind === "flip-h") {
          sx = w - 1 - lx;
          sy = ly;
        } else {
          sx = lx;
          sy = h - 1 - ly;
        }
        var si = sy * w + sx;
        var dk = (y + ly) * mw + (x + lx);
        map.grid[dk] = oldGrid[si];
        map.tiles[dk] = oldTiles[si];
        map.flips[dk] = compose(opCode, oldFlips[si]);
      }
    }

    var after = snapshotRect(map, x, y, nw, nh);
    var op = {
      type: "box",
      kind: kind,
      boxBefore: { x: x, y: y, w: w, h: h },
      boxAfter: { x: x, y: y, w: nw, h: nh },
      before: before,
      after: after
    };
    return { ok: true, op: op };
  }

  var api = {
    H: H,
    V: V,
    D: D,
    CW: CW,
    CCW: CCW,
    transformPoint: transformPoint,
    compose: compose,
    pixelMap: pixelMap,
    tiledFlagBits: tiledFlagBits,
    snapshotRect: snapshotRect,
    restoreRect: restoreRect,
    applyBoxEdit: applyBoxEdit
  };

  root.PixelSmithMapEdit = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
