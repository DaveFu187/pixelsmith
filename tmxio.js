/*
 * PixelSmith Tiled .tmx loader and writer (build 48). No DOM here, so Node can
 * test it alone.
 *
 * Reading keeps the original text. Every element records where it sits in the
 * text, so writing puts back the source bytes of everything Dave did not
 * touch: tilesets, object layers, unknown attributes, properties, comments and
 * untouched layer data. Only a tile layer whose cells changed gets its <data>
 * body written again, in the same encoding (CSV or base64) and line style.
 * Hidden layers get visible="0" in the layer tag, and only when hidden.
 *
 * Layer cells are 32-bit Tiled gids: bits 0x80000000 (left-right flip),
 * 0x40000000 (up-down flip), 0x20000000 (diagonal flip); the rest plus the
 * tileset firstgid is the tile id. 0 = empty cell.
 */
(function (root) {
  "use strict";

  var FLIP_H = 0x80000000;
  var FLIP_V = 0x40000000;
  var FLIP_D = 0x20000000;
  var GID_MASK = 0x1FFFFFFF;

  function decodeEntities(s) {
    return String(s)
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi, function (m, h) { return String.fromCharCode(parseInt(h, 16)); })
      .replace(/&#([0-9]+);/g, function (m, d) { return String.fromCharCode(parseInt(d, 10)); })
      .replace(/&amp;/g, "&");
  }

  function parseAttrs(rest) {
    var attrs = [];
    var re = /([^\s=\/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, m;
    while ((m = re.exec(rest))) {
      attrs.push({ name: m[1], value: decodeEntities(m[2] !== undefined ? m[2] : m[3]) });
    }
    return attrs;
  }

  function findTagEnd(text, from) {
    var q = 0;
    for (var i = from; i < text.length; i++) {
      var c = text.charAt(i);
      if (q) { if (c === q) q = 0; }
      else if (c === '"' || c === "'") q = c;
      else if (c === ">") return i;
    }
    return text.length;
  }

  /* Small XML reader that keeps source offsets for exact write-back. */
  function parseXml(text) {
    var pos = 0, root = null, stack = [];
    while (pos < text.length) {
      var lt = text.indexOf("<", pos);
      if (lt < 0) break;
      if (text.substr(lt, 4) === "<!--") {
        var ce = text.indexOf("-->", lt + 4);
        pos = ce < 0 ? text.length : ce + 3;
        continue;
      }
      if (text.substr(lt, 9) === "<![CDATA[") {
        var de = text.indexOf("]]>", lt + 9);
        pos = de < 0 ? text.length : de + 3;
        continue;
      }
      var next = text.charAt(lt + 1);
      if (next === "?" || next === "!") {
        var pe = findTagEnd(text, lt + 1);
        pos = pe + 1;
        continue;
      }
      if (next === "/") {
        var e = text.indexOf(">", lt + 2);
        if (e < 0) e = text.length - 1;
        var name = text.slice(lt + 2, e).trim();
        var top = stack.pop();
        if (top && top.name === name) { top.closeStart = lt; top.end = e + 1; }
        pos = e + 1;
        continue;
      }
      var te = findTagEnd(text, lt + 1);
      var raw = text.slice(lt + 1, te);
      var selfClose = /\/\s*$/.test(raw);
      if (selfClose) raw = raw.replace(/\/\s*$/, "");
      var sp = raw.search(/\s/);
      var tagName = sp < 0 ? raw.trim() : raw.slice(0, sp);
      var rest = sp < 0 ? "" : raw.slice(sp + 1);
      var node = {
        type: "elem", name: tagName, attrs: parseAttrs(rest), selfClose: selfClose,
        start: lt, openEnd: te + 1, closeStart: selfClose ? te + 1 : null, end: selfClose ? te + 1 : null,
        children: []
      };
      if (stack.length) stack[stack.length - 1].children.push(node);
      else if (!root) root = node;
      if (!selfClose) stack.push(node);
      pos = te + 1;
    }
    return { root: root, text: text };
  }

  function attr(el, name) {
    if (!el || !el.attrs) return null;
    for (var i = 0; i < el.attrs.length; i++) if (el.attrs[i].name === name) return el.attrs[i].value;
    return null;
  }

  function child(el, name) {
    if (!el || !el.children) return null;
    for (var i = 0; i < el.children.length; i++) if (el.children[i].name === name) return el.children[i];
    return null;
  }

  function childrenNamed(el, name) {
    var out = [];
    if (!el || !el.children) return out;
    for (var i = 0; i < el.children.length; i++) if (el.children[i].name === name) out.push(el.children[i]);
    return out;
  }

  /* ---- base64 (browser and Node) ---- */

  function bytesToBase64(bytes) {
    if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
    var bin = "";
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return root.btoa(bin);
  }

  function base64ToBytes(str) {
    var clean = String(str).replace(/\s+/g, "");
    if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(clean, "base64"));
    var bin = root.atob(clean);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /* ---- tilesets ---- */

  function parseTsx(text) {
    var doc = parseXml(text);
    if (!doc.root || doc.root.name !== "tileset") throw new Error("Not a Tiled tileset: no <tileset> element.");
    var el = doc.root;
    var img = child(el, "image");
    return {
      name: attr(el, "name") || "",
      tilewidth: parseInt(attr(el, "tilewidth"), 10) || 0,
      tileheight: parseInt(attr(el, "tileheight"), 10) || 0,
      tilecount: parseInt(attr(el, "tilecount"), 10) || 0,
      columns: parseInt(attr(el, "columns"), 10) || 0,
      imageSource: img ? (attr(img, "source") || "") : "",
      imageWidth: img ? (parseInt(attr(img, "width"), 10) || 0) : 0,
      imageHeight: img ? (parseInt(attr(img, "height"), 10) || 0) : 0
    };
  }

  function parseTilesetElement(el, firstgid) {
    var img = child(el, "image");
    var ts = {
      firstgid: firstgid,
      external: false,
      source: "",
      name: attr(el, "name") || "",
      tilewidth: parseInt(attr(el, "tilewidth"), 10) || 0,
      tileheight: parseInt(attr(el, "tileheight"), 10) || 0,
      tilecount: parseInt(attr(el, "tilecount"), 10) || 0,
      columns: parseInt(attr(el, "columns"), 10) || 0,
      imageSource: img ? (attr(img, "source") || "") : "",
      imageWidth: img ? (parseInt(attr(img, "width"), 10) || 0) : 0,
      imageHeight: img ? (parseInt(attr(img, "height"), 10) || 0) : 0
    };
    if (attr(el, "source") !== null) {
      ts.external = true;
      ts.source = attr(el, "source") || "";
    }
    return ts;
  }

  /* ---- layer data ---- */

  function decodeCsv(text, count) {
    var parts = String(text).split(/[,\s]+/), out = new Uint32Array(count);
    var n = 0;
    for (var i = 0; i < parts.length && n < count; i++) {
      if (!parts[i]) continue;
      var v = Number(parts[i]);
      if (!isFinite(v) || v < 0) v = 0;
      out[n++] = v >>> 0;
    }
    return out;
  }

  function decodeBase64(text, count, compression) {
    if (compression) return { error: "compressed layer data (" + compression + ") is not supported" };
    var bytes;
    try { bytes = base64ToBytes(text); } catch (err) { return { error: "base64 layer data could not be read" }; }
    var out = new Uint32Array(count);
    for (var i = 0; i < count; i++) {
      var p = i * 4;
      if (p + 3 >= bytes.length) break;
      out[i] = ((bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)) >>> 0);
    }
    return { gids: out };
  }

  function decodeXmlTiles(dataEl, count) {
    var out = new Uint32Array(count), n = 0;
    var tiles = childrenNamed(dataEl, "tile");
    for (var i = 0; i < tiles.length && n < count; i++) {
      var g = attr(tiles[i], "gid");
      out[n++] = g ? (Number(g) >>> 0) : 0;
    }
    return out;
  }

  function parseTmx(text, name) {
    var doc = parseXml(text);
    var mapEl = doc.root;
    if (!mapEl || mapEl.name !== "map") throw new Error("Not a Tiled map: no <map> element.");
    var width = parseInt(attr(mapEl, "width"), 10) || 0;
    var height = parseInt(attr(mapEl, "height"), 10) || 0;
    var tilewidth = parseInt(attr(mapEl, "tilewidth"), 10) || 0;
    var tileheight = parseInt(attr(mapEl, "tileheight"), 10) || 0;
    var model = {
      name: name || "map.tmx",
      text: text,
      width: width,
      height: height,
      tilewidth: tilewidth,
      tileheight: tileheight,
      orientation: attr(mapEl, "orientation") || "orthogonal",
      renderorder: attr(mapEl, "renderorder") || "",
      mapEl: mapEl,
      tilesets: [],
      layers: [],
      order: []
    };
    var i, ch;
    for (i = 0; i < mapEl.children.length; i++) {
      ch = mapEl.children[i];
      if (ch.name === "tileset") {
        var firstgid = parseInt(attr(ch, "firstgid"), 10) || 0;
        model.tilesets.push(parseTilesetElement(ch, firstgid));
      }
    }
    var layerNo = 0;
    for (i = 0; i < mapEl.children.length; i++) {
      ch = mapEl.children[i];
      if (ch.name === "layer") {
        var lw = parseInt(attr(ch, "width"), 10) || width;
        var lh = parseInt(attr(ch, "height"), 10) || height;
        var count = lw * lh;
        var dataEl = child(ch, "data");
        var visAttr = attr(ch, "visible");
        var layer = {
          kind: "tile",
          id: attr(ch, "id") || String(layerNo + 1),
          name: attr(ch, "name") || ("Layer " + (layerNo + 1)),
          width: lw,
          height: lh,
          visible: visAttr === null ? true : (visAttr !== "0" && visAttr !== "false"),
          originalVisible: visAttr === null ? true : (visAttr !== "0" && visAttr !== "false"),
          opacity: parseFloat(attr(ch, "opacity")) || 1,
          encoding: "csv",
          compression: "",
          gids: new Uint32Array(count),
          dirty: false,
          error: "",
          el: ch,
          dataEl: dataEl,
          index: model.layers.length
        };
        if (dataEl) {
          var enc = attr(dataEl, "encoding") || "";
          var comp = attr(dataEl, "compression") || "";
          layer.encoding = enc || "xml";
          layer.compression = comp;
          var inner = text.slice(dataEl.openEnd, dataEl.closeStart === null ? dataEl.end : dataEl.closeStart);
          if (enc === "csv") {
            layer.gids = decodeCsv(inner, count);
          } else if (enc === "base64") {
            var b = decodeBase64(inner, count, comp);
            if (b.error) layer.error = b.error;
            else layer.gids = b.gids;
          } else {
            layer.gids = decodeXmlTiles(dataEl, count);
          }
        } else {
          layer.error = "tile layer has no data";
        }
        model.layers.push(layer);
        model.order.push({ kind: "tile", layer: layer });
        layerNo++;
      } else if (ch.name === "objectgroup" || ch.name === "imagelayer" || ch.name === "group") {
        model.layers.push({
          kind: ch.name === "objectgroup" ? "object" : ch.name,
          id: attr(ch, "id") || "",
          name: attr(ch, "name") || (ch.name === "objectgroup" ? "Objects" : ch.name),
          visible: attr(ch, "visible") !== "0",
          el: ch
        });
        model.order.push({ kind: "other" });
      }
    }
    return model;
  }

  function tileRef(model, gid) {
    var raw = (gid >>> 0) & GID_MASK;
    if (!raw) return null;
    var ts = null;
    for (var i = 0; i < model.tilesets.length; i++) {
      if (model.tilesets[i].firstgid <= raw) ts = model.tilesets[i];
      else break;
    }
    if (!ts) return null;
    var local = raw - ts.firstgid;
    if (ts.tilecount && local >= ts.tilecount) return null;
    return {
      tileset: ts,
      local: local,
      flipH: !!(gid & FLIP_H),
      flipV: !!(gid & FLIP_V),
      flipD: !!(gid & FLIP_D)
    };
  }

  /* ---- writing back ---- */

  function csvBody(layer, inner) {
    var eol = inner.indexOf("\r\n") >= 0 ? "\r\n" : "\n";
    var hasTrail = new RegExp(",[ \\t]*(\\r\\n|\\n)").test(inner);
    var w = layer.width, h = layer.height, rows = [];
    for (var y = 0; y < h; y++) {
      var row = [];
      for (var x = 0; x < w; x++) row.push(String(layer.gids[y * w + x] >>> 0));
      rows.push(row.join(","));
    }
    if (hasTrail) {
      for (var r = 0; r < rows.length - 1; r++) rows[r] += "," + eol;
      return rows.join("");
    }
    return rows.join(eol);
  }

  function base64Body(layer) {
    var n = layer.width * layer.height;
    var bytes = new Uint8Array(n * 4);
    for (var i = 0; i < n; i++) {
      var g = layer.gids[i] >>> 0;
      bytes[i * 4] = g & 255;
      bytes[i * 4 + 1] = (g >>> 8) & 255;
      bytes[i * 4 + 2] = (g >>> 16) & 255;
      bytes[i * 4 + 3] = (g >>> 24) & 255;
    }
    return bytesToBase64(bytes);
  }

  function xmlBody(layer) {
    var out = [], n = layer.width * layer.height;
    for (var i = 0; i < n; i++) {
      var g = layer.gids[i] >>> 0;
      out.push(g ? ' <tile gid="' + g + '"/>' : " <tile/>");
    }
    return "\n" + out.join("\n") + "\n  ";
  }

  /*
   * Write the map back as one TMX text.
   * opts.hidden: map of layer id -> true when the layer is hidden on screen.
   * opts.shown:  map of layer id -> true when the layer is shown on screen.
   * A layer is only marked visible="0" when it is hidden, and an originally
   * hidden layer gets visible="1" only when Dave shows it.
   */
  function exportTmx(model, opts) {
    opts = opts || {};
    var text = model.text;
    var edits = [];
    var changedLayers = 0, encodedLayers = 0;
    var hidden = opts.hidden || {}, shown = opts.shown || {};
    for (var i = 0; i < model.layers.length; i++) {
      var layer = model.layers[i];
      if (layer.kind !== "tile") continue;
      var wantHidden = hidden[layer.id] ? true : (shown[layer.id] ? false : !layer.originalVisible);
      if (wantHidden !== !layer.originalVisible) {
        var open = text.slice(layer.el.start, layer.el.openEnd);
        var visMatch = /\bvisible\s*=\s*("([^"]*)"|'([^']*)')/.exec(open);
        var newOpen;
        if (visMatch) {
          var v = wantHidden ? "0" : "1";
          newOpen = open.slice(0, visMatch.index) + 'visible="' + v + '"' + open.slice(visMatch.index + visMatch[0].length);
        } else {
          newOpen = open.replace(/\s*(\/?)>$/, ' visible="' + (wantHidden ? "0" : "1") + '"$1>');
        }
        edits.push({ start: layer.el.start, end: layer.el.openEnd, text: newOpen });
      }
      if (layer.dirty) {
        if (layer.error) throw new Error("Layer \"" + layer.name + "\": " + layer.error);
        changedLayers++;
        if (layer.dataEl && layer.dataEl.closeStart !== null) {
          var inner = text.slice(layer.dataEl.openEnd, layer.dataEl.closeStart);
          var lead = /^\s*/.exec(inner)[0];
          var trail = /\s*$/.exec(inner)[0];
          var body;
          if (layer.encoding === "csv") body = csvBody(layer, inner);
          else if (layer.encoding === "base64") body = base64Body(layer);
          else body = xmlBody(layer);
          encodedLayers++;
          edits.push({ start: layer.dataEl.openEnd, end: layer.dataEl.closeStart, text: lead + body + trail });
        }
      }
    }
    edits.sort(function (a, b) { return a.start - b.start; });
    var out = "", pos = 0;
    for (var e = 0; e < edits.length; e++) {
      if (edits[e].start < pos) continue;
      out += text.slice(pos, edits[e].start) + edits[e].text;
      pos = edits[e].end;
    }
    out += text.slice(pos);
    return { text: out, changedLayers: changedLayers, encodedLayers: encodedLayers };
  }

  var api = {
    FLIP_H: FLIP_H, FLIP_V: FLIP_V, FLIP_D: FLIP_D, GID_MASK: GID_MASK,
    parseXml: parseXml, attr: attr, child: child,
    parseTsx: parseTsx, parseTmx: parseTmx, tileRef: tileRef,
    exportTmx: exportTmx, bytesToBase64: bytesToBase64, base64ToBytes: base64ToBytes
  };

  root.PixelSmithTmx = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
