/*
 * Build dist/pixelsmith.html: the whole app in one file.
 * HTML, CSS and all scripts are inlined. Nothing is loaded from disk or the network.
 * Run: node build.js
 */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const OUT_DIR = path.join(ROOT, "dist");
const OUT = path.join(OUT_DIR, "pixelsmith.html");

let html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");

// Inline the stylesheet.
let cssCount = 0;
html = html.replace(/<link rel="stylesheet" href="([^"?]+)(?:\?[^"]*)?">/g, function (m, href) {
  cssCount++;
  const css = fs.readFileSync(path.join(ROOT, href), "utf8").trimEnd();
  return "<style>\n" + css + "\n</style>";
});

// Inline every script, in the same order as index.html.
let scriptCount = 0;
html = html.replace(/<script src="([^"?]+)(?:\?[^"]*)?"><\/script>/g, function (m, src) {
  scriptCount++;
  const js = fs.readFileSync(path.join(ROOT, src), "utf8")
    .trimEnd()
    .replace(/<\/script/gi, "<\\/script");
  return "<script>\n" + js + "\n</script>";
});

// Safety check: the single file must not point at any external file.
const external = html.match(/<(?:script|link|img|iframe)\b[^>]*\b(?:src|href)="[^"]*"/g);
if (external) {
  console.error("Build failed: external references left:", external);
  process.exit(1);
}
if (cssCount !== 1 || scriptCount === 0) {
  console.error("Build failed: expected 1 stylesheet and scripts, got " + cssCount + " and " + scriptCount);
  process.exit(1);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT, html);
console.log("Wrote dist/pixelsmith.html (" + Buffer.byteLength(html) + " bytes): 1 inline stylesheet, " + scriptCount + " inline scripts, no external files.");
