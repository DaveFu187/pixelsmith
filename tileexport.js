/*
 * PixelSmith Tiled export. No DOM here, so Node can test it alone.
 *
 * Writes, from one map:
 *   map.tmx      Tiled map (CSV layer data). With opts.layers it writes one
 *                Tiled layer per layer panel layer (bottom to top, names kept;
 *                hidden layers get visible="0"). Without opts.layers it keeps
 *                the older two-layer split for old callers:
 *                "Ground" - tiles whose role ground is the map ground
 *                "Paths"  - path tiles and their blend tiles
 *   tileset.tsx  external tileset, firstgid 1, full tileset image
 *   tileset.png  copy of the user's tileset image bytes
 *   cross-table.txt  edge ring label table (col,row for each label), when given
 * and packs the files into one .zip (stored, no compression).
 */
(function (root) {
  "use strict";

  function xmlEscape(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function utf8(str) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(str);
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
  }

  /*
   * Tiled flip bits for an orientation code (mapedit.js uses the same 3 bits:
   * 1 = left-right, 2 = up-down, 4 = diagonal). Tiled does the diagonal flip
   * first, then horizontal, then vertical, which is also what mapedit.js does.
   */
  function orientationFlags(code) {
    var bits = 0;
    if (code & 1) bits |= 0x80000000;
    if (code & 2) bits |= 0x40000000;
    if (code & 4) bits |= 0x20000000;
    return bits >>> 0;
  }

  /*
   * Put every cell's tile on one of the two layers.
   * gid = tile index + firstgid (firstgid is always 1 here), 0 = empty cell.
   * When flips is given, the cell's Tiled flip bits are ORed into the gid.
   * The layer choice uses the plain tile index, without the flip bits.
   */
  function splitLayers(tiles, roles, width, height, ground, flips) {
    var n = width * height;
    var groundLayer = new Array(n);
    var pathLayer = new Array(n);
    for (var i = 0; i < n; i++) {
      var tileIndex = tiles[i];
      var role = String(roles[tileIndex] || "");
      var gid = tileIndex + 1;
      if (flips && flips[i]) gid = (gid | orientationFlags(flips[i])) >>> 0;
      if (role.indexOf(ground + "-") === 0) {
        groundLayer[i] = gid;
        pathLayer[i] = 0;
      } else {
        groundLayer[i] = 0;
        pathLayer[i] = gid;
      }
    }
    return { ground: groundLayer, paths: pathLayer };
  }

  function csvData(values, width, height) {
    var rows = [];
    for (var y = 0; y < height; y++) {
      var row = [];
      for (var x = 0; x < width; x++) row.push(String(values[y * width + x]));
      rows.push(row.join(","));
    }
    return rows.join(",\n");
  }

  function layerCsvValues(layer, n) {
    var vals = new Array(n);
    var tiles = layer && layer.tiles ? layer.tiles : [];
    var flips = layer && layer.flips ? layer.flips : [];
    for (var i = 0; i < n; i++) {
      var ti = tiles[i];
      if (typeof ti !== "number" || !isFinite(ti) || ti !== Math.floor(ti) || ti < 0) {
        vals[i] = 0;
        continue;
      }
      var gid = ti + 1;
      if (flips[i]) gid = (gid | orientationFlags(flips[i])) >>> 0;
      vals[i] = gid;
    }
    return vals;
  }

  function makeTmx(opts) {
    var w = opts.width, h = opts.height, ts = opts.tileSize;
    var tsxName = opts.tsxName || "tileset.tsx";
    var out = [];
    var useLayers = Array.isArray(opts.layers) && opts.layers.length > 0;
    var layerCount = useLayers ? opts.layers.length : 2;
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push('<map version="1.10" tiledversion="1.10.2" orientation="orthogonal" renderorder="right-down" width="' + w + '" height="' + h + '" tilewidth="' + ts + '" tileheight="' + ts + '" infinite="0" nextlayerid="' + (layerCount + 1) + '" nextobjectid="1">');
    if (opts.seed !== undefined && opts.seed !== null) {
      out.push(" <properties>");
      out.push('  <property name="seed" value="' + xmlEscape(opts.seed) + '"/>');
      out.push(" </properties>");
    }
    out.push(' <tileset firstgid="1" source="' + xmlEscape(tsxName) + '"/>');
    if (useLayers) {
      for (var li = 0; li < opts.layers.length; li++) {
        var layer = opts.layers[li];
        var layerName = layer.name || ("Layer " + (li + 1));
        var vis = layer.visible === false ? ' visible="0"' : "";
        out.push(' <layer id="' + (li + 1) + '" name="' + xmlEscape(layerName) + '" width="' + w + '" height="' + h + '"' + vis + '>');
        out.push('  <data encoding="csv">');
        out.push(csvData(layerCsvValues(layer, w * h), w, h));
        out.push("  </data>");
        out.push(" </layer>");
      }
    } else {
      var split = splitLayers(opts.tiles, opts.roles, w, h, opts.ground === "dirt" ? "dirt" : "grass", opts.flips);
      var groundName = opts.groundLayerName || "Ground";
      var pathName = opts.pathLayerName || "Paths";
      out.push(' <layer id="1" name="' + xmlEscape(groundName) + '" width="' + w + '" height="' + h + '">');
      out.push('  <data encoding="csv">');
      out.push(csvData(split.ground, w, h));
      out.push("  </data>");
      out.push(" </layer>");
      out.push(' <layer id="2" name="' + xmlEscape(pathName) + '" width="' + w + '" height="' + h + '">');
      out.push('  <data encoding="csv">');
      out.push(csvData(split.paths, w, h));
      out.push("  </data>");
      out.push(" </layer>");
    }
    out.push("</map>");
    return out.join("\n") + "\n";
  }

  function makeTsx(opts) {
    var ts = opts.tileSize;
    var imageName = opts.imageName || "tileset.png";
    var out = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push('<tileset version="1.10" tiledversion="1.10.2" name="' + xmlEscape(opts.name || "tileset") + '" tilewidth="' + ts + '" tileheight="' + ts + '" tilecount="' + opts.tileCount + '" columns="' + opts.columns + '">');
    out.push(' <image source="' + xmlEscape(imageName) + '" width="' + opts.imageWidth + '" height="' + opts.imageHeight + '"/>');
    out.push("</tileset>");
    return out.join("\n") + "\n";
  }

  /* ---- ZIP writer (stored files, CRC32, no compression) ---- */

  var CRC_TABLE = (function () {
    var table = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function u16(arr, v) { arr.push(v & 255, (v >>> 8) & 255); }
  function u32(arr, v) { arr.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255); }

  var DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // fixed date, so the zip is always the same bytes

  function makeZip(files) {
    var parts = [];
    var central = [];
    var offset = 0;

    files.forEach(function (file) {
      var nameBytes = utf8(file.name);
      var data = file.data;
      var crc = crc32(data);

      var head = [];
      u32(head, 0x04034B50);
      u16(head, 20);          // version needed
      u16(head, 0);           // flags
      u16(head, 0);           // method: stored
      u16(head, 0);           // time
      u16(head, DOS_DATE);
      u32(head, crc);
      u32(head, data.length); // compressed size
      u32(head, data.length); // uncompressed size
      u16(head, nameBytes.length);
      u16(head, 0);           // extra length
      var headArr = new Uint8Array(head);
      parts.push(headArr, nameBytes, data);

      var cd = [];
      u32(cd, 0x02014B50);
      u16(cd, 20);            // version made by
      u16(cd, 20);            // version needed
      u16(cd, 0);             // flags
      u16(cd, 0);             // method
      u16(cd, 0);             // time
      u16(cd, DOS_DATE);
      u32(cd, crc);
      u32(cd, data.length);
      u32(cd, data.length);
      u16(cd, nameBytes.length);
      u16(cd, 0);             // extra length
      u16(cd, 0);             // comment length
      u16(cd, 0);             // disk number
      u16(cd, 0);             // internal attrs
      u32(cd, 0);             // external attrs
      u32(cd, offset);
      central.push(new Uint8Array(cd), nameBytes);

      offset += headArr.length + nameBytes.length + data.length;
    });

    var centralSize = 0;
    for (var i = 0; i < central.length; i++) centralSize += central[i].length;
    var cdOffset = offset;

    var eocd = [];
    u32(eocd, 0x06054B50);
    u16(eocd, 0);
    u16(eocd, 0);
    u16(eocd, files.length);
    u16(eocd, files.length);
    u32(eocd, centralSize);
    u32(eocd, cdOffset);
    u16(eocd, 0);

    var all = parts.concat(central, [new Uint8Array(eocd)]);
    var total = 0;
    for (var j = 0; j < all.length; j++) total += all[j].length;
    var out = new Uint8Array(total);
    var pos = 0;
    for (var k = 0; k < all.length; k++) {
      out.set(all[k], pos);
      pos += all[k].length;
    }
    return out;
  }

  /*
   * opts: { seed, width, height, tileSize, tileCount, columns, imageWidth,
   *         imageHeight, tiles, roles, flips, ground, pngBytes, crossTable }
   */
  function buildExport(opts) {
    var tmxName = "map.tmx";
    var tsxName = "tileset.tsx";
    var pngName = "tileset.png";
    var tableName = "cross-table.txt";

    var tmx = makeTmx({
      seed: opts.seed,
      width: opts.width,
      height: opts.height,
      tileSize: opts.tileSize,
      tiles: opts.tiles,
      roles: opts.roles,
      flips: opts.flips,
      ground: opts.ground,
      layers: opts.layers,
      tsxName: tsxName
    });
    var tsx = makeTsx({
      tileSize: opts.tileSize,
      tileCount: opts.tileCount,
      columns: opts.columns,
      imageWidth: opts.imageWidth,
      imageHeight: opts.imageHeight,
      imageName: pngName,
      name: opts.tilesetName || "tileset"
    });
    var files = [tmxName, tsxName, pngName];
    var zipFiles = [
      { name: tmxName, data: utf8(tmx) },
      { name: tsxName, data: utf8(tsx) },
      { name: pngName, data: opts.pngBytes }
    ];
    var tableText = "";
    if (opts.crossTable !== undefined && opts.crossTable !== null) {
      tableText = String(opts.crossTable).replace(/\r\n/g, "\n");
      if (tableText && tableText.charAt(tableText.length - 1) !== "\n") tableText += "\n";
      files.push(tableName);
      zipFiles.push({ name: tableName, data: utf8(tableText) });
    }
    var zip = makeZip(zipFiles);
    return {
      zip: zip,
      tmx: tmx,
      tsx: tsx,
      files: files,
      crossTable: tableText
    };
  }

  var api = {
    xmlEscape: xmlEscape,
    orientationFlags: orientationFlags,
    splitLayers: splitLayers,
    makeTmx: makeTmx,
    makeTsx: makeTsx,
    makeZip: makeZip,
    crc32: crc32,
    buildExport: buildExport
  };

  root.PixelSmithTileExport = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
