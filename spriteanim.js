/*
 * PixelSmith sprite animation preview core. No DOM here, so Node can test it.
 *
 * Frame indices count left to right, then down (row-major).
 * frameRect: geometry of one frame in the preview grid.
 * pickFrame: frame index under a sheet pixel.
 * frameSequence: loop order for "all frames" or "selected frame row".
 */
(function (root) {
  "use strict";

  function validGrid(cols, rows, fw, fh) {
    return cols > 0 && rows > 0 && fw > 0 && fh > 0;
  }

  /*
   * Frame rectangle by index in a cols x rows grid.
   * Returns { index, col, row, x, y, w, h } or null when out of range.
   */
  function frameRect(index, cols, rows, fw, fh) {
    cols = cols | 0; rows = rows | 0; fw = fw | 0; fh = fh | 0;
    index = index | 0;
    if (!validGrid(cols, rows, fw, fh)) return null;
    if (index < 0 || index >= cols * rows) return null;
    var col = index % cols;
    var row = Math.floor(index / cols);
    return { index: index, col: col, row: row, x: col * fw, y: row * fh, w: fw, h: fh };
  }

  /*
   * Frame index at a sheet pixel (x, y), or -1 when outside the grid.
   * Pixels are counted from 0, so (0, 0) is the top-left pixel of frame 0.
   */
  function pickFrame(x, y, cols, rows, fw, fh) {
    cols = cols | 0; rows = rows | 0; fw = fw | 0; fh = fh | 0;
    if (!validGrid(cols, rows, fw, fh)) return -1;
    x = Math.floor(Number(x));
    y = Math.floor(Number(y));
    if (!isFinite(x) || !isFinite(y)) return -1;
    if (x < 0 || y < 0 || x >= cols * fw || y >= rows * fh) return -1;
    var col = Math.floor(x / fw);
    var row = Math.floor(y / fh);
    return row * cols + col;
  }

  /*
   * Loop order of frame indices.
   * mode "all": every frame in order, left to right then down.
   * mode "row": the grid row that holds the selected frame (the lowest
   *             selected frame index when several are selected), left to
   *             right. With no valid selected frame, it falls back to all
   *             frames in order.
   */
  function frameSequence(cols, rows, mode, selected) {
    cols = cols | 0; rows = rows | 0;
    if (cols < 1 || rows < 1) return [];
    var total = cols * rows;
    var all = [];
    for (var i = 0; i < total; i++) all.push(i);
    if (mode !== "row") return all;

    var pick = -1;
    if (selected && selected.length) {
      for (var s = 0; s < selected.length; s++) {
        var f = selected[s] | 0;
        if (f >= 0 && f < total && (pick < 0 || f < pick)) pick = f;
      }
    }
    if (pick < 0) return all;
    var row = Math.floor(pick / cols);
    var rowFrames = [];
    for (var c = 0; c < cols; c++) rowFrames.push(row * cols + c);
    return rowFrames;
  }

  var api = {
    frameRect: frameRect,
    pickFrame: pickFrame,
    frameSequence: frameSequence
  };

  root.PixelSmithSpriteAnim = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
