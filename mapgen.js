/* PixelSmith map generator. No DOM here, so it can also run in Node for tests. */
(function (root) {
  "use strict";

  var BASE = 0;
  var PATH = 1;
  var MIN_SIDE = 8;
  var MAX_SIDE = 200;
  var PATH_RADIUS = 2.05; // about 4 tiles wide

  function clampInt(value, lo, hi) {
    var n = Math.floor(Number(value));
    if (!isFinite(n)) return lo;
    return Math.max(lo, Math.min(hi, n));
  }

  /* FNV-1a hash of the seed text, so any text or number works as a seed. */
  function hashSeed(text) {
    var s = String(text);
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  /* Small fast random number generator. Same start value gives the same numbers. */
  function mulberry32(a) {
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function generateMap(seedText, width, height) {
    var w = clampInt(width, MIN_SIDE, MAX_SIDE);
    var h = clampInt(height, MIN_SIDE, MAX_SIDE);
    var rng = mulberry32(hashSeed(seedText));
    var grid = new Uint8Array(w * h); // 0 = base, 1 = path

    function randInt(lo, hi) {
      if (hi <= lo) return lo;
      return lo + Math.floor(rng() * (hi - lo + 1));
    }

    function carveDisc(cx, cy, r) {
      var r2 = r * r;
      var x0 = Math.max(0, Math.floor(cx - r));
      var x1 = Math.min(w - 1, Math.ceil(cx + r));
      var y0 = Math.max(0, Math.floor(cy - r));
      var y1 = Math.min(h - 1, Math.ceil(cy + r));
      for (var y = y0; y <= y1; y++) {
        var dy = y - cy;
        for (var x = x0; x <= x1; x++) {
          var dx = x - cx;
          if (dx * dx + dy * dy <= r2) grid[y * w + x] = PATH;
        }
      }
    }

    /* ---- Clearings: 3 to 6 round open areas ---- */
    var clearingCount = 3 + Math.floor(rng() * 4);
    var clearings = [];
    var maxClearing = Math.max(1.2, Math.min(w, h) / 4);
    for (var i = 0; i < clearingCount; i++) {
      var rx = Math.min(maxClearing, 2.6 + rng() * 3.0);
      var ry = rx * (0.85 + rng() * 0.3);
      var mx = Math.ceil(rx) + 1;
      var my = Math.ceil(ry) + 1;
      var cx = (w - 1 - mx < mx) ? Math.floor(w / 2) : randInt(mx, w - 1 - mx);
      var cy = (h - 1 - my < my) ? Math.floor(h / 2) : randInt(my, h - 1 - my);
      carveEllipse(cx, cy, rx, ry);
      clearings.push({ x: cx, y: cy, rx: rx, ry: ry });
    }

    function carveEllipse(cx, cy, rx, ry) {
      var x0 = Math.max(0, Math.floor(cx - rx));
      var x1 = Math.min(w - 1, Math.ceil(cx + rx));
      var y0 = Math.max(0, Math.floor(cy - ry));
      var y1 = Math.min(h - 1, Math.ceil(cy + ry));
      for (var y = y0; y <= y1; y++) {
        var dy = (y - cy) / ry;
        for (var x = x0; x <= x1; x++) {
          var dx = (x - cx) / rx;
          if (dx * dx + dy * dy <= 1) grid[y * w + x] = PATH;
        }
      }
    }

    /* ---- Paths: 2 or 3 wide paths from one edge to another ---- */
    function edgePoint(side) {
      var along = 0.18 + rng() * 0.64;
      if (side === "top") return { x: along * (w - 1), y: 0 };
      if (side === "bottom") return { x: along * (w - 1), y: h - 1 };
      if (side === "left") return { x: 0, y: along * (h - 1) };
      return { x: w - 1, y: along * (h - 1) };
    }

    function carveSegment(ax, ay, bx, by) {
      var dx = bx - ax;
      var dy = by - ay;
      var len = Math.sqrt(dx * dx + dy * dy);
      if (len < 0.001) {
        carveDisc(ax, ay, PATH_RADIUS);
        return;
      }
      var nx = -dy / len; // side step direction
      var ny = dx / len;
      var amp = Math.min(2.2, len / 10);
      var freq = 1 + Math.floor(rng() * 2);
      var phase = rng() * Math.PI * 2;
      var steps = Math.max(2, Math.ceil(len * 2));
      for (var s = 0; s <= steps; s++) {
        var t = s / steps;
        // The wobble starts and ends at zero, so the path meets its points.
        var wobble = Math.sin(t * Math.PI * freq + phase) * amp * Math.sin(t * Math.PI);
        carveDisc(ax + dx * t + nx * wobble, ay + dy * t + ny * wobble, PATH_RADIUS);
      }
    }

    var pathCount = 2 + Math.floor(rng() * 2);
    var pairs = [["top", "bottom"], ["left", "right"]];
    if (pathCount > 2) {
      var extra = [["top", "left"], ["top", "right"], ["bottom", "left"], ["bottom", "right"]];
      pairs.push(extra[Math.floor(rng() * extra.length)]);
    }

    // Shuffle the clearings, then send each path through one of them.
    var order = [];
    for (var c = 0; c < clearings.length; c++) order.push(c);
    for (var k = order.length - 1; k > 0; k--) {
      var j = Math.floor(rng() * (k + 1));
      var tmp = order[k];
      order[k] = order[j];
      order[j] = tmp;
    }

    for (var p = 0; p < pathCount; p++) {
      var a = edgePoint(pairs[p][0]);
      var b = edgePoint(pairs[p][1]);
      var points = [a];
      if (clearings.length) {
        points.push(clearings[order[p % order.length]]);
      }
      points.push(b);
      for (var q = 0; q < points.length - 1; q++) {
        carveSegment(points[q].x, points[q].y, points[q + 1].x, points[q + 1].y);
      }
    }

    return {
      seed: String(seedText),
      width: w,
      height: h,
      grid: grid,
      clearings: clearings,
      pathCount: pathCount
    };
  }

  var api = {
    BASE: BASE,
    PATH: PATH,
    MIN_SIDE: MIN_SIDE,
    MAX_SIDE: MAX_SIDE,
    PATH_RADIUS: PATH_RADIUS,
    hashSeed: hashSeed,
    generateMap: generateMap
  };

  root.PixelSmithMap = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
