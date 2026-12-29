/*
 * Node test for the photo / sketch to pixel sprite converter in spriteconvert.js.
 * Run: node tests/spriteconvert.test.js
 */
"use strict";

var path = require("path");
var Conv = require(path.join(__dirname, "..", "spriteconvert.js"));

var pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}

function makeImage(w, h, r, g, b, a) {
  var data = new Uint8ClampedArray(w * h * 4);
  for (var i = 0; i < data.length; i += 4) {
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a === undefined ? 255 : a;
  }
  return data;
}
function setPx(data, w, x, y, r, g, b, a) {
  var i = (y * w + x) * 4;
  data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a === undefined ? 255 : a;
}
function getPx(data, w, x, y) {
  var i = (y * w + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}
function isPx(data, w, x, y, r, g, b, a) {
  var c = getPx(data, w, x, y);
  return c[0] === r && c[1] === g && c[2] === b && c[3] === a;
}
function inPalette(data, pal) {
  for (var i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    var found = false;
    for (var p = 0; p < pal.length; p++) {
      if (data[i] === pal[p].r && data[i + 1] === pal[p].g && data[i + 2] === pal[p].b) { found = true; break; }
    }
    if (!found) return false;
  }
  return true;
}

var GREEN = { r: 0, g: 255, b: 0 };
var BLUE = { r: 0, g: 0, b: 255 };
var WHITE = { r: 255, g: 255, b: 255 };
var RED = { r: 200, g: 20, b: 20 };
var GREY120 = { r: 120, g: 120, b: 120 };
var GREY180 = { r: 180, g: 180, b: 180 };

/* ---- 1. Helpers: height follows the picture shape, darkest palette colour, sample. ---- */
(function () {
  check("height follows the picture shape (200 x 100 at width 32 -> 32 x 16)", Conv.outHeight(200, 100, 32) === 16);
  check("height follows a tall shape (100 x 200 at width 32 -> 32 x 64)", Conv.outHeight(100, 200, 32) === 64);
  var dark = Conv.darkestColor([WHITE, { r: 200, g: 0, b: 0 }, { r: 10, g: 20, b: 30 }]);
  check("darkest palette colour is the lowest brightness one", dark.r === 10 && dark.g === 20 && dark.b === 30);
  check("built-in palette has 16 colours", Conv.DEFAULT_PALETTE.length === 16);
  var img = makeImage(2, 2, 0, 0, 0);
  setPx(img, 2, 1, 1, 12, 34, 56, 200);
  var s = Conv.sampleColor(img, 2, 2, 1, 1);
  check("sampleColor reads the pixel colour and alpha", s && s.r === 12 && s.g === 34 && s.b === 56 && s.a === 200);
  check("sampleColor returns null outside the picture", Conv.sampleColor(img, 2, 2, 2, 0) === null && Conv.sampleColor(img, 2, 2, -1, 0) === null);
})();

/* ---- 2. Shrink by block average and palette snap on a hand built picture. ---- */
(function () {
  // 2 x 2 picture averaging to one pixel.
  var tiny = new Uint8ClampedArray(2 * 2 * 4);
  setPx(tiny, 2, 0, 0, 0, 0, 0);
  setPx(tiny, 2, 1, 0, 100, 100, 100);
  setPx(tiny, 2, 0, 1, 200, 200, 200);
  setPx(tiny, 2, 1, 1, 255, 255, 255);
  var avg = Conv.shrinkAverage(tiny, 2, 2, 1, 1);
  check("shrinkAverage averages a 2 x 2 block to (139, 139, 139)", isPx(avg, 1, 0, 0, 139, 139, 139, 255));

  // 16 x 16 photo: flat green left half, blue right half.
  var W = 16, H = 16, photo = makeImage(W, H, 0, 0, 0);
  for (var y = 0; y < H; y++) {
    for (var x = 0; x < W; x++) {
      if (x < 8) setPx(photo, W, x, y, 10, 220, 10);
      else setPx(photo, W, x, y, 10, 10, 220);
    }
  }
  var res = Conv.convert({ data: photo, width: W, height: H, outWidth: 16, mode: "photo", palette: [GREEN, BLUE, WHITE] });
  check("photo convert makes 16 x 16 from a 16 x 16 square", res.width === 16 && res.height === 16);
  var okLeft = true, okRight = true, allOpaque = true;
  for (var yy = 0; yy < 16; yy++) {
    for (var xx = 0; xx < 16; xx++) {
      if (xx < 8) { if (!isPx(res.pixels, 16, xx, yy, 0, 255, 0, 255)) okLeft = false; }
      else { if (!isPx(res.pixels, 16, xx, yy, 0, 0, 255, 255)) okRight = false; }
      if (getPx(res.pixels, 16, xx, yy)[3] !== 255) allOpaque = false;
    }
  }
  check("photo convert snaps the left half to the green palette colour", okLeft);
  check("photo convert snaps the right half to the blue palette colour", okRight);
  check("photo convert keeps every pixel opaque", allOpaque);

  // Shrink: a 32 x 32 picture at sprite width 16 averages 2 x 2 blocks.
  var big = makeImage(32, 32, 0, 0, 0);
  for (var by = 0; by < 32; by++) {
    for (var bx = 0; bx < 32; bx++) {
      if (bx < 16) setPx(big, 32, bx, by, 10, 220, 10);
      else setPx(big, 32, bx, by, 10, 10, 220);
    }
  }
  var half = Conv.convert({ data: big, width: 32, height: 32, outWidth: 16, mode: "photo", palette: [GREEN, BLUE] });
  check("32 x 32 picture at width 16 makes a 16 x 16 sprite", half.width === 16 && half.height === 16 && isPx(half.pixels, 16, 7, 15, 0, 255, 0, 255) && isPx(half.pixels, 16, 8, 0, 0, 0, 255, 255));

  // Width clamp: 16 to 128, default 32.
  var wide = Conv.convert({ data: photo, width: W, height: H, palette: [GREEN, BLUE] });
  check("default sprite width is 32 and height follows the shape", wide.width === 32 && wide.height === 32);
  var small = Conv.convert({ data: photo, width: W, height: H, outWidth: 4, palette: [GREEN, BLUE] });
  check("outWidth under 16 is raised to 16", small.width === 16);
  var huge = Conv.convert({ data: photo, width: W, height: H, outWidth: 400, palette: [GREEN, BLUE] });
  check("outWidth over 128 is capped at 128", huge.width === 128);

  // Non-square shape.
  var rect = makeImage(16, 8, 10, 10, 220);
  var rr = Conv.convert({ data: rect, width: 16, height: 8, outWidth: 32, palette: [BLUE] });
  check("height follows a wide shape (16 x 8 at width 32 -> 32 x 16)", rr.width === 32 && rr.height === 16);

  // No palette picks colours from the picture itself.
  var def = Conv.convert({ data: photo, width: W, height: H, outWidth: 16, palette: [] });
  check("empty palette picks colours from the picture", def.paletteSize >= 2 && def.paletteSize <= Conv.PALETTE_COLOURS && inPalette(def.pixels, def.palette));
})();

/* ---- 3. Sketch mode: transparent background and darkest palette colour lines. ---- */
(function () {
  // 32 x 32 white paper with a 2 px dark vertical line at columns 15 and 16.
  var W = 32, H = 32, sketch = makeImage(W, H, 255, 255, 255);
  for (var y = 0; y < H; y++) {
    setPx(sketch, W, 15, y, 20, 20, 20);
    setPx(sketch, W, 16, y, 20, 20, 20);
  }
  var pal = [{ r: 255, g: 255, b: 255 }, { r: 200, g: 0, b: 0 }, { r: 20, g: 30, b: 40 }];
  var res = Conv.convert({ data: sketch, width: W, height: H, outWidth: 16, mode: "sketch", palette: pal });
  check("sketch convert makes 16 x 16 from a 32 x 32 square", res.width === 16 && res.height === 16);
  check("sketch paper is transparent (0, 0, 0, 0)", isPx(res.pixels, 16, 0, 0, 0, 0, 0, 0) && isPx(res.pixels, 16, 15, 15, 0, 0, 0, 0));
  check("sketch dark line becomes opaque pixels in columns 7 and 8", isPx(res.pixels, 16, 7, 0, 20, 30, 40, 255) && isPx(res.pixels, 16, 8, 15, 20, 30, 40, 255));
  var opaque = 0;
  for (var i = 0; i + 3 < res.pixels.length; i += 4) if (res.pixels[i + 3] !== 0) opaque++;
  check("sketch has exactly the line pixels opaque (32 of 256)", opaque === 32);

  // Light near-white pixels are treated as paper, not ink.
  var light = makeImage(16, 16, 242, 242, 242);
  var lres = Conv.convert({ data: light, width: 16, height: 16, outWidth: 16, mode: "sketch", palette: [GREEN, BLUE] });
  var anyInk = false;
  for (var j = 0; j + 3 < lres.pixels.length; j += 4) if (lres.pixels[j + 3] !== 0) anyInk = true;
  check("sketch treats a light near-white picture as transparent", !anyInk);
})();

/* ---- 4. Remove background: clears pixels near the chosen colour only. ---- */
(function () {
  var W = 4, H = 2, img = makeImage(W, H, 0, 0, 0);
  for (var y = 0; y < H; y++) {
    setPx(img, W, 0, y, 250, 240, 230);
    setPx(img, W, 1, y, 247, 238, 228); // distance about 4.1 from the background colour
    setPx(img, W, 2, y, 40, 80, 120);
    setPx(img, W, 3, y, 245, 245, 245); // distance about 12 from the background colour
  }
  var out0 = Conv.removeBackground(img, W, H, { r: 250, g: 240, b: 230 }, 0);
  check("removeBackground with range 0 clears only the exact colour", getPx(out0, W, 0, 0)[3] === 0 && getPx(out0, W, 1, 0)[3] === 255);
  var out10 = Conv.removeBackground(img, W, H, { r: 250, g: 240, b: 230 }, 10);
  check("removeBackground with range 10 clears the near colour too", getPx(out10, W, 1, 0)[3] === 0 && getPx(out10, W, 0, 1)[3] === 0);
  check("removeBackground keeps the subject and the far colour", getPx(out10, W, 2, 0)[3] === 255 && getPx(out10, W, 3, 0)[3] === 255);
  check("cleared pixels are (0, 0, 0, 0)", isPx(out10, W, 0, 0, 0, 0, 0, 0));
  check("source pixels are not changed", getPx(img, W, 0, 0)[3] === 255);

  // Whole convert with remove background: white background, red square centre.
  var W2 = 32, H2 = 32, pic = makeImage(W2, H2, 250, 250, 250);
  for (var yy = 8; yy < 24; yy++) for (var xx = 8; xx < 24; xx++) setPx(pic, W2, xx, yy, 210, 20, 20);
  var res = Conv.convert({
    data: pic, width: W2, height: H2, outWidth: 16, mode: "photo", palette: [WHITE, RED],
    removeBg: true, bgColor: { r: 250, g: 250, b: 250 }, bgTolerance: 20
  });
  check("convert with remove background clears the border to transparent", isPx(res.pixels, 16, 0, 0, 0, 0, 0, 0) && isPx(res.pixels, 16, 3, 3, 0, 0, 0, 0));
  check("convert with remove background keeps the red centre", isPx(res.pixels, 16, 4, 4, 200, 20, 20, 255) && isPx(res.pixels, 16, 11, 11, 200, 20, 20, 255));
})();

/* ---- 5. Contrast slider. ---- */
(function () {
  var data = new Uint8ClampedArray(2 * 1 * 4);
  setPx(data, 2, 0, 0, 100, 100, 100);
  setPx(data, 2, 1, 0, 140, 140, 140);
  var none = Conv.applyContrast(data, 0);
  check("contrast 0 leaves pixels alone", isPx(none, 2, 0, 0, 100, 100, 100, 255) && isPx(none, 2, 1, 0, 140, 140, 140, 255));
  var plus = Conv.applyContrast(data, 100); // mean 120, factor 2
  check("contrast +100 spreads 100 and 140 around the mean to 80 and 160", isPx(plus, 2, 0, 0, 80, 80, 80, 255) && isPx(plus, 2, 1, 0, 160, 160, 160, 255));
  var minus = Conv.applyContrast(data, -100); // factor 0 -> mean
  check("contrast -100 flattens to the mean", isPx(minus, 2, 0, 0, 120, 120, 120, 255) && isPx(minus, 2, 1, 0, 120, 120, 120, 255));

  // Photo contrast changes the snapped result on a low-contrast picture.
  var W = 16, H = 16, pic = makeImage(W, H, 100, 100, 100);
  for (var y = 0; y < H; y++) for (var x = 8; x < W; x++) setPx(pic, W, x, y, 150, 150, 150);
  var pal = [GREY120, GREY180];
  var low = Conv.convert({ data: pic, width: W, height: H, outWidth: 16, palette: pal, contrast: 0 });
  var high = Conv.convert({ data: pic, width: W, height: H, outWidth: 16, palette: pal, contrast: 100 });
  check("photo with contrast 0 snaps both halves to the nearer grey (120)", isPx(low.pixels, 16, 0, 0, 120, 120, 120, 255) && isPx(low.pixels, 16, 15, 0, 120, 120, 120, 255));
  check("photo with contrast +100 snaps the light half to 180", isPx(high.pixels, 16, 0, 0, 120, 120, 120, 255) && isPx(high.pixels, 16, 15, 0, 180, 180, 180, 255));
})();

/* ---- 6. Outline option reuses the 1 pixel outside outline. ---- */
(function () {
  var W = 32, H = 32, pic = makeImage(W, H, 250, 250, 250);
  for (var y = 8; y < 24; y++) for (var x = 8; x < 24; x++) setPx(pic, W, x, y, 210, 20, 20);
  var base = { data: pic, width: W, height: H, outWidth: 16, mode: "photo", palette: [WHITE, RED], removeBg: true, bgColor: { r: 250, g: 250, b: 250 }, bgTolerance: 20 };
  var plain = Conv.convert(base);
  var withOutline = Conv.convert(Object.assign({}, base, { outline: true }));
  check("without outline the pixel next to the shape is clear", getPx(plain.pixels, 16, 3, 4)[3] === 0);
  check("with outline the pixel next to the shape is opaque", getPx(withOutline.pixels, 16, 3, 4)[3] === 255);
  var oc = getPx(withOutline.pixels, 16, 3, 4);
  check("outline colour is the dark default outline colour (25% of the red)", oc[0] === 50 && oc[1] === 5 && oc[2] === 5);
  check("outline does not paint far pixels", getPx(withOutline.pixels, 16, 0, 0)[3] === 0);
  check("outline keeps the shape pixels", isPx(withOutline.pixels, 16, 4, 4, 200, 20, 20, 255));
})();

/* ---- 7. Photo palette, crop and keep edges blur on a brick doorway picture. ---- */
(function () {
  var W = 256, H = 256, pic = new Uint8ClampedArray(W * H * 4);
  for (var y = 0; y < H; y++) {
    for (var x = 0; x < W; x++) {
      var r, g, b;
      if (x >= 84 && x < 172 && y >= 48 && y < 224) {
        // Brown door, with a darker inner frame and lighter panels.
        var inner = x >= 96 && x < 160 && y >= 64 && y < 208;
        r = inner ? 118 : 92;
        g = inner ? 72 : 54;
        b = inner ? 40 : 30;
        if (inner && (x % 32 < 2 || y % 48 < 2)) { r -= 18; g -= 12; b -= 8; }
      } else {
        // Red brick wall with mortar lines and slight colour grain.
        var row = Math.floor(y / 16);
        var bx = (x + (row % 2) * 16) % 32;
        if (y % 16 < 2 || bx < 2) { r = 152; g = 138; b = 126; }
        else {
          var grain = ((x * 7 + y * 13) % 17) - 8;
          r = 184 + grain;
          g = 58 + Math.floor(grain / 3);
          b = 46 + Math.floor(grain / 4);
        }
      }
      var i = (y * W + x) * 4;
      pic[i] = r; pic[i + 1] = g; pic[i + 2] = b; pic[i + 3] = 255;
    }
  }
  function isPurple(c) {
    return c.r > c.g + 15 && c.b > c.g + 15;
  }
  var pal = Conv.extractPalette(pic, W, H, 16);
  var hexes = pal.map(function (c) {
    return "#" + [c.r, c.g, c.b].map(function (v) { return (v < 16 ? "0" : "") + v.toString(16); }).join("");
  });
  console.log("brick doorway palette: " + hexes.join(" "));
  check("extractPalette picks 16 colours from the brick doorway picture", pal.length === 16);
  check("extracted palette has no purple or pink colour", pal.every(function (c) { return !isPurple(c); }));
  check("extracted palette has warm red and brown colours", pal.some(function (c) { return c.r > 150 && c.g < 110 && c.b < 100; }) && pal.some(function (c) { return c.r > 80 && c.r < 150 && c.g < 100 && c.b < 80; }));

  var res = Conv.convert({ data: pic, width: W, height: H, outWidth: 32, mode: "photo", palette: pal, keepEdges: 75 });
  check("brick doorway makes a 32 x 32 sprite", res.width === 32 && res.height === 32);
  var purple = 0, red = 0, brown = 0, other = 0, total = 0;
  for (var j = 0; j + 3 < res.pixels.length; j += 4) {
    var c = { r: res.pixels[j], g: res.pixels[j + 1], b: res.pixels[j + 2] };
    total++;
    if (isPurple(c)) purple++;
    else if (c.r > c.g + 40 && c.r > c.b + 40 && c.r > 155) red++;
    else if (c.r > c.g && c.g > c.b && c.r < 165 && c.g > c.r * 0.35) brown++;
    else other++;
  }
  check("brick doorway sprite has no purple pixels", purple === 0);
  check("brick doorway sprite is mostly red and brown (" + Math.round((red + brown) * 100 / total) + "%)", red > total * 0.45 && brown > total * 0.15 && (red + brown) > total * 0.75);
  var centre = getPx(res.pixels, 32, 16, 17);
  check("door middle pixel is brown, not red (" + centre[0] + "," + centre[1] + "," + centre[2] + ")", centre[0] > centre[1] && centre[1] > centre[2] && centre[0] < 165);
  var wall = getPx(res.pixels, 32, 2, 2);
  check("wall corner pixel is red (" + wall[0] + "," + wall[1] + "," + wall[2] + ")", wall[0] > wall[1] + 40 && wall[0] > wall[2] + 40);

  // Crop to the door only: the sprite reads mostly brown.
  var cropped = Conv.cropPixels(pic, W, H, { x: 92, y: 56, w: 72, h: 160 });
  check("cropPixels returns the box size", cropped.width === 72 && cropped.height === 160);
  var doorPal = Conv.extractPalette(cropped.data, cropped.width, cropped.height, 16);
  var door = Conv.convert({ data: pic, width: W, height: H, crop: { x: 92, y: 56, w: 72, h: 160 }, outWidth: 32, palette: doorPal, keepEdges: 75 });
  var doorBrown = 0;
  for (var d = 0; d + 3 < door.pixels.length; d += 4) {
    var dc = { r: door.pixels[d], g: door.pixels[d + 1], b: door.pixels[d + 2] };
    if (dc.r > dc.g && dc.g > dc.b && dc.r < 170) doorBrown++;
  }
  check("door crop sprite is mostly brown", doorBrown > door.pixels.length / 4 * 0.9);
  check("door crop sprite keeps its shape (tall)", door.width === 32 && door.height > 32);

  // Keep edges blur: a strong blur (keepEdges 0) flattens fine checker noise to one colour.
  var checker = new Uint8ClampedArray(8 * 8 * 4);
  for (var cy = 0; cy < 8; cy++) for (var cx = 0; cx < 8; cx++) {
    var v = ((cx + cy) % 2) ? 220 : 60;
    setPx(checker, 8, cx, cy, v, v, v);
  }
  var blurred = Conv.blurPhoto(checker, 8, 8, 2);
  var mid = getPx(blurred, 8, 4, 4);
  check("blurPhoto smooths a black and white checker to near mid grey", mid[0] > 120 && mid[0] < 160 && mid[3] === 255);
  var smooth = Conv.convert({ data: pic, width: W, height: H, outWidth: 32, palette: pal, keepEdges: 0 });
  var sharp = Conv.convert({ data: pic, width: W, height: H, outWidth: 32, palette: pal, keepEdges: 100 });
  var diff = 0;
  for (var q = 0; q + 3 < smooth.pixels.length; q += 4) {
    if (smooth.pixels[q] !== sharp.pixels[q] || smooth.pixels[q + 1] !== sharp.pixels[q + 1] || smooth.pixels[q + 2] !== sharp.pixels[q + 2]) diff++;
  }
  check("keepEdges changes the sprite (strong blur differs from no blur)", diff > 0);
  var smoothPurple = 0;
  for (var sp = 0; sp + 3 < smooth.pixels.length; sp += 4) {
    if (isPurple({ r: smooth.pixels[sp], g: smooth.pixels[sp + 1], b: smooth.pixels[sp + 2] })) smoothPurple++;
  }
  check("strong blur brick doorway still has no purple pixels", smoothPurple === 0);
})();

/* ---- 8. True colours vs Photo palette on the saved brick doorway fixture. ---- */
(function () {
  var fs = require("fs");
  var Cli = require(path.join(__dirname, "..", "cli.js"));
  var png = Cli.decodePng(fs.readFileSync(path.join(__dirname, "fixtures", "brick-doorway.png")));
  check("saved brick doorway fixture is 1200 x 1600", png.width === 1200 && png.height === 1600);
  var TW = 32, TH = 43;
  function uniqueColours(res) {
    var set = {}, n = 0;
    for (var i = 0; i + 3 < res.pixels.length; i += 4) {
      if (res.pixels[i + 3] === 0) continue;
      var k = (res.pixels[i] << 16) | (res.pixels[i + 1] << 8) | res.pixels[i + 2];
      if (!set[k]) { set[k] = true; n++; }
    }
    return n;
  }
  function px(res, x, y) {
    var i = (y * res.width + x) * 4;
    return [res.pixels[i], res.pixels[i + 1], res.pixels[i + 2]];
  }
  function blockAvg(cx, cy) {
    var x0 = Math.floor(cx * png.width / TW), x1 = Math.max(x0 + 1, Math.floor((cx + 1) * png.width / TW));
    var y0 = Math.floor(cy * png.height / TH), y1 = Math.max(y0 + 1, Math.floor((cy + 1) * png.height / TH));
    var r = 0, g = 0, b = 0, n = 0;
    for (var y = y0; y < y1; y++) for (var x = x0; x < x1; x++) {
      var i = (y * png.width + x) * 4;
      r += png.data[i]; g += png.data[i + 1]; b += png.data[i + 2]; n++;
    }
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
  }
  function dist(a, b) {
    return Math.sqrt(Math.pow(a[0] - b[0], 2) + Math.pow(a[1] - b[1], 2) + Math.pow(a[2] - b[2], 2));
  }
  var base = { data: png.data, width: png.width, height: png.height, outWidth: 32, mode: "photo", keepEdges: 75 };

  var tru = Conv.convert(Object.assign({}, base, { trueColours: true }));
  check("True colours gives a 32 x 43 sprite with no palette snap", tru.width === 32 && tru.height === 43 && tru.paletteSize === 0 && tru.palette.length === 0);
  var trueCount = uniqueColours(tru);
  check("True colours keeps many colours in the 32 wide sprite (" + trueCount + " colours)", trueCount > 500);
  var wallTrue = px(tru, 2, 2), doorTrue = px(tru, 16, 22), stepTrue = px(tru, 16, 37);
  check("True colours door matches the photo block average within 10 RGB distance (" + doorTrue.join(",") + " vs " + blockAvg(16, 22).join(",") + ")", dist(doorTrue, blockAvg(16, 22)) <= 10);
  check("True colours wall matches the photo block average within 10 RGB distance (" + wallTrue.join(",") + " vs " + blockAvg(2, 2).join(",") + ")", dist(wallTrue, blockAvg(2, 2)) <= 10);
  check("True colours step matches the photo block average within 10 RGB distance", dist(stepTrue, blockAvg(16, 37)) <= 10);
  var exported = Cli.decodePng(Buffer.from(require(path.join(__dirname, "..", "spritecore.js")).formatPng(tru.pixels, tru.width, tru.height)));
  var exportedSet = {};
  for (var ei = 0; ei + 3 < exported.data.length; ei += 4) {
    if (exported.data[ei + 3] === 0) continue;
    exportedSet[(exported.data[ei] << 16) | (exported.data[ei + 1] << 8) | exported.data[ei + 2]] = true;
  }
  check("True colours PNG export keeps all full colours (" + Object.keys(exportedSet).length + " in PNG)", Object.keys(exportedSet).length === trueCount && trueCount > 500);

  var photoPal = Conv.extractPalette(png.data, png.width, png.height, 16);
  var snap = Conv.convert(Object.assign({}, base, { palette: photoPal }));
  check("Photo palette gives a 32 x 43 sprite with 16 colours", snap.width === 32 && snap.height === 43 && snap.paletteSize === 16);
  var snapCount = uniqueColours(snap), snapInPalette = inPalette(snap.pixels, photoPal);
  check("Photo palette sprite uses only its palette colours (" + snapCount + " used of 16)", snapCount <= 16 && snapInPalette);
  var purple = photoPal.filter(function (c) { return c.r > c.g + 15 && c.b > c.g + 15; }).length;
  var snapPurple = 0;
  for (var si = 0; si + 3 < snap.pixels.length; si += 4) {
    if (snap.pixels[si] > snap.pixels[si + 1] + 15 && snap.pixels[si + 2] > snap.pixels[si + 1] + 15) snapPurple++;
  }
  check("Photo palette has no purple and the palette sprite has zero purple pixels", purple === 0 && snapPurple === 0);
})();

console.log(pass + " passing, " + fail + " failing");
process.exit(fail ? 1 : 0);
