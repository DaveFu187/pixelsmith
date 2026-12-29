/*
 * PixelSmith map tile chooser. No DOM here, so Node can test it alone.
 *
 * Turns a map (0 = ground, 1 = path) plus the sorted tile roles into one
 * tile index for every map cell:
 *  - ground cells use the grass fill tile, path cells use the dirt fill tile
 *    (or the other way round when the user swaps the two grounds)
 *  - a cell that touches the other ground on one side uses an edge tile
 *    for that side
 *  - a cell that touches the other ground on two touching sides uses a
 *    corner tile for that corner
 *  - if a shape group is empty, the fill tile is used and a note is made
 *  - single-tile path specks and single-tile ground holes are cleaned
 *    first, so the map has no stray single dots
 */
(function (root) {
  "use strict";

  var N = 1, E = 2, S = 4, W = 8;
  var SIDES = [["top", N], ["right", E], ["bottom", S], ["left", W]];
  var ADJ_PAIRS = [
    [N | E, "tr"],
    [E | S, "br"],
    [S | W, "bl"],
    [W | N, "tl"]
  ];

  /*
   * roles: group id per tile (from the sort panel or label boxes)
   * details: per tile { edgeSide, corner } from the auto sorter
   */
  function buildRoleIndex(roles, details) {
    var idx = {
      grass: { fill: [], edge: [], corner: [] },
      dirt: { fill: [], edge: [], corner: [] }
    };
    for (var i = 0; i < roles.length; i++) {
      var parts = String(roles[i]).split("-");
      var ground = parts[0], shape = parts[1];
      if (!idx[ground] || !idx[ground][shape]) continue;
      if (shape === "fill") {
        idx[ground].fill.push(i);
      } else {
        var d = details && details[i] ? details[i] : null;
        idx[ground][shape].push({
          index: i,
          side: d ? d.edgeSide : null,
          corner: d ? d.corner : null
        });
      }
    }
    return idx;
  }

  function maskToShape(mask) {
    if (mask === 0) return { shape: "fill", dir: null };

    var present = [];
    for (var s = 0; s < SIDES.length; s++) {
      if (mask & SIDES[s][1]) present.push(SIDES[s][0]);
    }
    if (present.length === 1) return { shape: "edge", dir: present[0] };

    var adj = null;
    for (var p = 0; p < ADJ_PAIRS.length; p++) {
      if ((mask & ADJ_PAIRS[p][0]) === ADJ_PAIRS[p][0]) { adj = ADJ_PAIRS[p][1]; break; }
    }
    if (present.length === 2) {
      // Two touching sides: corner. Two facing sides: edge (first side).
      if (adj) return { shape: "corner", dir: adj };
      return { shape: "edge", dir: present[0] };
    }
    // Three or four sides: corner of the first touching pair.
    if (adj) return { shape: "corner", dir: adj };
    return { shape: "fill", dir: null };
  }

  function pickTile(index, own, shape, dir, missing) {
    var g = index[own];
    if (shape === "fill") {
      if (g.fill.length) return g.fill[0];
      missing[own + "-fill"] = true;
      return 0; // first tile on the sheet
    }
    var list = g[shape];
    if (!list.length) {
      missing[own + "-" + shape] = true;
      return pickTile(index, own, "fill", null, missing);
    }
    for (var i = 0; i < list.length; i++) {
      var has = shape === "edge" ? list[i].side : list[i].corner;
      if (has === dir) return list[i].index;
    }
    return list[0].index; // no tile faces this way: use the first one
  }

  /*
   * map: { width, height, grid } from the map generator.
   * opts: { ground: "grass" | "dirt", path: "grass" | "dirt" }
   * Returns { tiles: Int32Array, isPath: Uint8Array, notes: [string] }.
   */
  function chooseCells(map, index, opts) {
    opts = opts || {};
    var groundGround = opts.ground === "dirt" ? "dirt" : "grass";
    var pathGround = opts.path === "grass" ? "grass" : "dirt";

    var w = map.width, h = map.height, grid = map.grid;
    var n = w * h;
    var isPath = new Uint8Array(n);
    var i, x, y;

    for (i = 0; i < n; i++) isPath[i] = grid[i] === 1 ? 1 : 0;

    // Clean single-tile dots: a lone path tile becomes ground, and a ground
    // tile with path on all 4 sides becomes path. Two passes are enough.
    // Brush edits pass clean: false, so a single painted tile stays.
    var passes = opts.clean === false ? 0 : 2;
    for (var pass = 0; pass < passes; pass++) {
      var snap = isPath.slice();
      for (y = 0; y < h; y++) {
        for (x = 0; x < w; x++) {
          var k = y * w + x;
          var pathNeighbours = 0, total = 0;
          if (y > 0) { total++; pathNeighbours += snap[k - w]; }
          if (x < w - 1) { total++; pathNeighbours += snap[k + 1]; }
          if (y < h - 1) { total++; pathNeighbours += snap[k + w]; }
          if (x > 0) { total++; pathNeighbours += snap[k - 1]; }
          if (snap[k] === 1 && pathNeighbours === 0) {
            isPath[k] = 0;
          } else if (snap[k] === 0 && total === 4 && pathNeighbours === 4) {
            isPath[k] = 1;
          }
        }
      }
    }

    var tiles = new Int32Array(n);
    var missing = {};
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        var cell = y * w + x;
        var isP = isPath[cell] === 1;
        var own = isP ? pathGround : groundGround;
        var mask = 0;
        if (y > 0 && (isPath[cell - w] === 1) !== isP) mask |= N;
        if (x < w - 1 && (isPath[cell + 1] === 1) !== isP) mask |= E;
        if (y < h - 1 && (isPath[cell + w] === 1) !== isP) mask |= S;
        if (x > 0 && (isPath[cell - 1] === 1) !== isP) mask |= W;
        var want = maskToShape(mask);
        tiles[cell] = pickTile(index, own, want.shape, want.dir, missing);
      }
    }

    var notes = [];
    var usedGrounds = groundGround === pathGround ? [groundGround] : [groundGround, pathGround];
    for (var u = 0; u < usedGrounds.length; u++) {
      var gName = usedGrounds[u];
      if (missing[gName + "-fill"]) {
        notes.push("No " + gName + " fill tiles in the sort, so those spots use the first tile of the sheet.");
      }
      if (missing[gName + "-edge"]) {
        notes.push("No " + gName + " edge tiles in the sort, so those spots use the " + gName + " fill tile.");
      }
      if (missing[gName + "-corner"]) {
        notes.push("No " + gName + " corner tiles in the sort, so those spots use the " + gName + " fill tile.");
      }
    }

    return { tiles: tiles, isPath: isPath, notes: notes };
  }

  /*
   * Pick the tile for one cell, without cleaning any dots.
   * The brush uses this to re-blend a painted cell and its neighbours
   * instead of the whole map.
   */
  function chooseCellAt(grid, w, h, x, y, index, opts) {
    opts = opts || {};
    var groundGround = opts.ground === "dirt" ? "dirt" : "grass";
    var pathGround = opts.path === "grass" ? "grass" : "dirt";
    var cell = y * w + x;
    var isP = grid[cell] === 1;
    var own = isP ? pathGround : groundGround;
    var mask = 0;
    if (y > 0 && (grid[cell - w] === 1) !== isP) mask |= N;
    if (x < w - 1 && (grid[cell + 1] === 1) !== isP) mask |= E;
    if (y < h - 1 && (grid[cell + w] === 1) !== isP) mask |= S;
    if (x > 0 && (grid[cell - 1] === 1) !== isP) mask |= W;
    var want = maskToShape(mask);
    return pickTile(index, own, want.shape, want.dir, {});
  }

  var api = {
    buildRoleIndex: buildRoleIndex,
    maskToShape: maskToShape,
    chooseCells: chooseCells,
    chooseCellAt: chooseCellAt
  };

  root.PixelSmithMapTiles = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
