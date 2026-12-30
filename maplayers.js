/*
 * PixelSmith map layers (build 47). No DOM here, so Node can test it alone.
 *
 * Layer defs are kept bottom to top: index 0 is the base layer, the last
 * index is the top layer. Each run keeps its own tile data by layer id:
 *   run.layers[layerId] = { tiles: Int32Array(n), flips: Uint8Array(n) }
 * tiles[cell] = sheet tile index, or -1 for an empty cell.
 *
 * Rule between Edges and higher layers:
 *   - Ground (the base layer) may sit under anything.
 *   - A layer other than Ground and Edges cannot place a tile on a cell that
 *     has an Edges tile (a wall, cliff top or cliff face).
 *   - Edges cannot place a tile on a cell that has a tile on another layer
 *     that is not Ground.
 * So a tree or rock on Props or Upper never lands on an Edges tile, and an
 * Edges tile never sits under a Props or Upper tile. This holds after the
 * user reorders layers too.
 */
(function (root) {
  "use strict";

  var MAX_NAME = 24;

  function createDefaultDefs() {
    return [
      { id: "layer-ground", name: "Ground", role: "ground", visible: true },
      { id: "layer-edges", name: "Edges", role: "edges", visible: true },
      { id: "layer-props", name: "Props", role: "props", visible: true },
      { id: "layer-upper", name: "Upper", role: "upper", visible: true }
    ];
  }

  function normalizeName(value, fallback) {
    var txt = String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
    if (!txt) return fallback || "";
    return txt;
  }

  function groundDef(defs) {
    if (!defs || !defs.length) return null;
    for (var i = 0; i < defs.length; i++) {
      if (defs[i].role === "ground") return defs[i];
    }
    return defs[0];
  }

  function edgesDef(defs) {
    if (!defs || !defs.length) return null;
    var base = groundDef(defs);
    for (var i = 0; i < defs.length; i++) {
      if (defs[i].role === "edges" && defs[i].id !== (base && base.id)) return defs[i];
    }
    return null;
  }

  function isBase(defs, def) {
    if (!def) return false;
    var base = groundDef(defs);
    return !!base && (base.id === def.id || def.role === "ground");
  }

  /*
   * Make tile data for each layer for a new map.
   * baseTiles/baseFlips go on the ground (base) layer. Other layers start empty.
   */
  function makeRunLayers(defs, width, height, baseTiles, baseFlips) {
    var n = width * height;
    var out = {};
    for (var i = 0; i < defs.length; i++) {
      var tiles = new Int32Array(n);
      tiles.fill(-1);
      out[defs[i].id] = { tiles: tiles, flips: new Uint8Array(n) };
    }
    var base = groundDef(defs);
    if (base && out[base.id]) {
      if (baseTiles && baseTiles.length === n) out[base.id].tiles.set(baseTiles);
      if (baseFlips && baseFlips.length === n) out[base.id].flips.set(baseFlips);
    }
    return out;
  }

  /* Add empty tile data for one new layer to a run's layer map. */
  function addLayerData(runLayers, layerId, width, height) {
    if (!runLayers || !layerId) return null;
    var n = width * height;
    var tiles = new Int32Array(n);
    tiles.fill(-1);
    var data = { tiles: tiles, flips: new Uint8Array(n) };
    runLayers[layerId] = data;
    return data;
  }

  /*
   * Check whether layerId may hold a tile at cell k.
   * Returns null when allowed, or { kind: "cover"|"under", otherId } when blocked.
   *   "cover": active layer is not base/Edges and an Edges tile is already there.
   *   "under": active layer is Edges and another non-base layer already has a tile there.
   */
  function layerConflict(defs, runLayers, layerId, k) {
    if (!defs || !defs.length || !runLayers) return null;
    var me = null;
    for (var i = 0; i < defs.length; i++) {
      if (defs[i].id === layerId) { me = defs[i]; break; }
    }
    if (!me) return null;
    var edge = edgesDef(defs);
    if (!edge) return null;
    if (isBase(defs, me)) return null;
    if (me.id === edge.id) {
      for (var j = 0; j < defs.length; j++) {
        var d = defs[j];
        if (d.id === me.id || isBase(defs, d)) continue;
        var od = runLayers[d.id];
        if (od && od.tiles && od.tiles[k] >= 0) return { kind: "under", otherId: d.id };
      }
      return null;
    }
    var ed = runLayers[edge.id];
    if (ed && ed.tiles && ed.tiles[k] >= 0) return { kind: "cover", otherId: edge.id };
    return null;
  }

  function canPaint(defs, runLayers, layerId, k) {
    return !layerConflict(defs, runLayers, layerId, k);
  }

  function findIndex(defs, layerId) {
    for (var i = 0; i < defs.length; i++) {
      if (defs[i].id === layerId) return i;
    }
    return -1;
  }

  /* Move a layer up (+) or down (-) in the bottom-to-top list. */
  function moveLayer(defs, layerId, delta) {
    var i = findIndex(defs, layerId);
    if (i < 0) return false;
    var j = i + (delta > 0 ? 1 : -1);
    if (j < 0 || j >= defs.length) return false;
    var tmp = defs[i];
    defs[i] = defs[j];
    defs[j] = tmp;
    return true;
  }

  /* Remove one layer def. Keeps at least one layer. Returns removed def or null. */
  function removeLayer(defs, layerId) {
    if (!defs || defs.length <= 1) return null;
    var i = findIndex(defs, layerId);
    if (i < 0) return null;
    return defs.splice(i, 1)[0];
  }

  function layerTileCount(data) {
    if (!data || !data.tiles) return 0;
    var n = 0;
    for (var i = 0; i < data.tiles.length; i++) if (data.tiles[i] >= 0) n++;
    return n;
  }

  /* Layer list for the Tiled export, bottom to top. */
  function exportLayers(defs, runLayers, width, height) {
    var n = width * height;
    var out = [];
    for (var i = 0; i < defs.length; i++) {
      var def = defs[i];
      var data = runLayers ? runLayers[def.id] : null;
      var tiles = new Array(n);
      var flips = new Array(n);
      for (var k = 0; k < n; k++) {
        var t = data && data.tiles ? data.tiles[k] : -1;
        tiles[k] = (typeof t === "number" && t >= 0) ? t : -1;
        flips[k] = data && data.flips ? (data.flips[k] | 0) : 0;
      }
      out.push({
        id: def.id,
        name: def.name,
        role: def.role || "",
        visible: def.visible !== false,
        tiles: tiles,
        flips: flips
      });
    }
    return out;
  }

  var api = {
    MAX_NAME: MAX_NAME,
    createDefaultDefs: createDefaultDefs,
    normalizeName: normalizeName,
    groundDef: groundDef,
    edgesDef: edgesDef,
    isBase: isBase,
    makeRunLayers: makeRunLayers,
    addLayerData: addLayerData,
    layerConflict: layerConflict,
    canPaint: canPaint,
    moveLayer: moveLayer,
    removeLayer: removeLayer,
    layerTileCount: layerTileCount,
    exportLayers: exportLayers
  };

  root.PixelSmithMapLayers = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
