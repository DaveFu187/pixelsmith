# PixelSmith

PixelSmith is a small pixel art tool for 2D top-down games.
It runs as a plain web page. No install. No internet needed.

Current state: step 13. The Map tab works (tileset loader, seeded map generator, tile sorter, labeling window, blended map drawing, brush fix, Tiled export). The Sprite tab has the manual part swap, the one-press whole-sheet apply, colour matching, a compressed PNG export, the part finder (Find on all frames), a draw mode (pencil, eraser, colour picker, brush 1 or 2 px), frame flip left-right and up-down, onion skin, and undo/redo. A small command line tool (`cli.js`) runs the map and sort core without a browser.

## How to open it in a browser

1. Open the `pixelsmith` folder.
2. Double-click `index.html`.
   The page opens in your browser.

That is all. The tool is offline. It only uses the files in this folder.

You can also drag `index.html` into a browser window.

## How to use the Map tab

1. Click the **Map** tab.
2. Drop a tileset `.png` on the drop box, or click the box and pick a file.
3. PixelSmith finds the tile size and cuts the grid.
4. Look at the tile count and the tiles in the grid.
   If the tile size is wrong, pick another size in the **Tile size** list.
5. In the **Map** section:
   - **Seed**: type any text or number. The same seed makes the same map.
   - **Width** and **Height**: map size in tiles (8 to 200).
   - **Runs**: pick 1 to 5. Each run gets its own panel (Run 1, Run 2, ...).
   - **Grass ground**: which sorted ground is used for the ground (Grass tiles or Dirt tiles).
   - **Dirt path**: which sorted ground is used for paths and clearings.
     If both pickers show the same ground, the other one flips by itself.
     This lets you swap the two grounds, or pick a ground when a tileset has more ground types than grass and dirt.
   - **Reroll**: put in a new seed and draw the maps again.

The map redraws at once when you change a control. Changing the sort or the labels also redraws the map.
With 2 or more runs, run N uses the seed plus `-N` (for example `777-2`), so each run is a different map, and the same seed always gives the same set of maps.

### How the map is drawn

The map now uses the sort: the ground uses grass fill tiles, the paths use dirt fill tiles, then the edges are blended.

- A cell that touches the other ground on one side uses an edge tile facing that side.
- A cell that touches the other ground on two sides that touch uses a corner tile for that corner.
- A cell that touches the other ground on two sides that face each other uses an edge tile for the first side.
- A cell that touches the other ground on three or four sides uses a corner tile for the first touching pair.
- The sorter works out which way each edge and corner tile faces from its pixels, so the right tile is picked for each of the 8 cases (4 edges + 4 corners).
- Single-tile dots are cleaned first: a lone path tile becomes ground, and a ground tile with path on all 4 sides becomes path. This keeps the map free of single-tile holes and stray specks.
- If a shape group is empty (for example no corner tiles found or labeled), those spots use the fill tile and a small note under the map controls says so.

### Brush fix

Under the map controls there is a brush row:

- **Brush**: pick **Dirt**, **Grass** or **Eraser**. The eraser sets the ground back to grass.
- **Brush size**: 1, 2 or 4 tiles.

Drag on any run map to paint. A fast drag paints a straight line between the cells under the mouse, so the stroke has no gaps.

- Painting changes the cell under the brush, then only re-blends the painted cells and their 4 neighbours. The rest of the map is not rebuilt. Only the changed part of the map image is uploaded to the canvas.
- A single painted tile stays. The single-tile cleanup runs only when a seed map is first made, not on brush edits.
- Each brush stroke is one undo step: one press, the drag, and the release. **Undo** and **Redo** sit in each run panel head and keep 50 strokes. Undoing all strokes puts the map back to the plain seed map and clears the "edited" tag.
- An **edited** tag shows in the run head after a fix. The line under the maps says the fixes live only on this seed: a new seed or **Reroll** starts a fresh map without asking, and coming back to the old seed gives the plain seed map.

### Export to Tiled

Each run panel has an **Export** button. It exports that run (painted fixes included) as one `.zip` download. With several runs, press the Export button of the run you want. No server is used.

The zip holds three files:

- `map.tmx` - Tiled map with CSV layer data and two layers: **Ground** (ground tiles, with their edge and corner blends) and **Paths** (path tiles and their blend tiles). Each cell has its tile on one layer; the other layer is empty (0) there.
- `tileset.tsx` - external tileset, `firstgid` 1, pointing at `tileset.png`. It always lists the full tileset image (all tiles, all columns), also when tiles have labels.
- `tileset.png` - a byte copy of the uploaded tileset PNG.

Tile ids: gid = sheet tile index + 1 (the sheet is counted left to right, top to bottom). The layer names, map size, tile size, ground and path choices come from the current map. The map carries a `seed` property. Edits are in the exported file; undo history and sort labels are not.

## Label tiles

Above the Sort tiles panel is the **Label tiles** section. It shows the whole tileset sheet with the tile grid on it.

- The **Label tiles: on** button turns the drag tool on and off. It starts on.
- Drag over the sheet to draw a box around a group of tiles.
  A bar then asks **Name this box**. Pick one of the 7 groups.
  The box shows its name as a tag on the sheet.
- Click a box to select it. A bar shows the box name with buttons to rename it or **Delete box**.
- Press **Escape** or **Cancel** to drop a pending or selected box.

Tiles inside a labeled box take that name and are not guessed by the sorter.
Tiles outside the boxes still go through the auto sorter.
If two boxes overlap, tiles in the overlap take the name of the newer box.

Labels are saved in the browser with the sort. They come back after a reload.
**Auto sort again** keeps the labels and guesses again only for the tiles outside boxes.

## Sort tiles

After a PNG loads, the **Sort tiles** section shows every tile in a group.

- Ground types: **grass** and **dirt**.
- Shapes: **fill**, **edge**, **corner** and **transparent**.
- Groups: Grass fill, Grass edge, Grass corner, Dirt fill, Dirt edge, Dirt corner, Transparent.

Each group shows how many tiles it holds. Each tile has its number under it.

- Click a tile to pick it.
- A bar shows **Move Tile N to:** with one button per group. Click a group to move the tile.
- Click the tile again, or click **Cancel**, to drop the pick.
- **Auto sort again** runs the sorter from scratch and replaces your changes.

Your sort is saved in the browser for that tileset (same pixels, same tile size).
After a reload, the saved sort comes back.

How the sorter guesses, in short:

- A tile that is almost all transparent goes to **Transparent**.
- A dark frame around a tile (1 to 2 px) is removed first, so the frame is not read as an edge.
- The main colour of each tile is found. If the mains colours form two far apart families, the greener one is grass and the other is dirt. If there is only one family, it is grass.
- The outer band of the tile is then checked for the other ground:
  - no other ground -> fill
  - one side -> edge
  - two sides that touch -> corner
  - three or four sides -> corner
  - a corner block only -> corner

The Map tab uses the sorted roles to draw the map.

## Sprite tab (manual part swap)

Load a sprite sheet `.png` in the Sprite tab. PixelSmith guesses the frame grid with the same tile size detector as the Map tab. The frame width, frame height and number of columns can be typed by hand; press **Apply grid** to use them. Rows come from the sheet height. Frames are numbered left to right, top to bottom.

- **Select frames**: click a frame, or drag over frames to pick a set.
- **Copy patch**: drag a box on one frame to take that part (the new part, for example a face, an arm or a weapon). The tool switches to Paste and shows the patch size and where it was taken from.
- **Paste patch**: click on a selected frame where the patch top-left should go. The patch is painted at the same place inside every selected frame. Transparent patch pixels are skipped, so the old frame shows through. A paste stays inside its frame.
- **Nudge**: the arrow keys move the last patch by 1 px; the **Patch x** and **Patch y** boxes set the position directly.
- **Apply to whole sheet**: takes the last copied patch and its copied position and paints it at the same spot inside every frame, in one press. It is one undo step: **Undo last patch** takes the whole thing back.
- **Match colours** (checkbox): when ticked, each patch pixel's colour is shifted by one whole-number brightness amount so the patch's mean brightness lands on the mean brightness of the frame area it covers. The shift is measured per frame from the frame pixels under the patch. Red, green and blue get the same shift, values clamp to 0..255, alpha is kept, and transparent patch pixels are skipped. Tick or untick the box to re-paint the last patch off and on and compare. There are no filters or colour tables.
- **Find on all frames**: after copying a patch on the example frame, this searches every other frame for the best spot for the patch. It looks up to **Search radius** pixels (default 6) left, right, up and down from the copied position, keeping the patch inside the frame. For each candidate spot it compares the frame pixels under and around the patch box (patch box plus a 2 px margin) with the example frame's same area. Pixels that are fully transparent in either frame are skipped. Each compared pixel scores 1 for an identical colour down to 0 for black against white; the frame score is the average. Ties go to the spot closest to the copied position. Plain pixel comparison only; no AI.
  - Frames that score 60% or more get the patch at the best spot (with Match colours applied when that box is ticked).
  - Frames that score under 60% are marked **weak** in the preview strip, get no patch, and are left for you to place by hand.
  - The preview strip shows the score per frame (for example `91%`, or `50% - weak` with a red border for weak frames).
  - One undo takes the whole find and paste back.
  - The example frame is not searched; it already has the patch.
- **Draw**: pick the **Draw** tool and click and drag on any frame to paint with the pencil. The pencil colour comes from the **Sheet colours** palette (the most common colours of the loaded sheet) or from the **Colour (hex)** box (`#rgb` or `#rrggbb`). The **Eraser** tool clears pixels to transparent. **Brush (px)** is 1 or 2. A stroke stays inside the frame where it starts, and one drag is one undo step.
- **Flip frame**: select one or more frames, then press **Flip left-right** or **Flip up-down**. Each selected frame is mirrored inside its own frame box only; pixels outside the frames stay the same.
- **Onion skin**: tick the box to draw the previous and next frames faintly behind the selected frame, to line up a part. It changes the view only, not the exported pixels.
- **Undo** and **Redo**: put back or re-apply the last step, for patches, drawing, erasing and flips alike. The tool keeps 100 steps. One stroke is one step.
- **Undo last patch**: puts back the frame pixels saved before the last paste (also undoes a nudge or a colour-match re-paint). Undo works many times, one paste at a time.
- **Patched frames**: a preview strip under the sheet shows every frame that carries a paste, with the colours shown on the sheet. After a find it also lists weak frames that were left alone. The strip updates on paste, nudge, colour-match change and undo.
- **Export PNG**: downloads `<sheet name>-patched.png` at the same pixel size and frame layout as the original sheet. The image data is deflate compressed (a small LZ77 + fixed Huffman writer inside the app), so files stay small. If compression would make a very noisy image bigger, the stored form is used, so the file is never bigger than uncompressed. The writer works offline.




## Use it from the command line (Node)

`cli.js` runs the same core files as the page (`mapgen.js`, `tilesort.js`, `maptiles.js`, `tileexport.js`) with no browser and no internet. It needs Node.js. Run it in the `pixelsmith` folder.

Example 1: sort a tileset and write the role mapping to `sort.json`.

    node cli.js sort --tileset art.png --out sort.json

Example 2: make 3 maps (100 x 60 tiles, seed 777) and write one Tiled zip per run into `out/`. Each zip holds `map.tmx`, `tileset.tsx` and `tileset.png`, the same as the Export button.

    node cli.js map --tileset art.png --seed 777 --cols 100 --rows 60 --runs 3 --out out/

The map command writes `out/pixelsmith-run1-777-1.zip`, `out/pixelsmith-run2-777-2.zip` and `out/pixelsmith-run3-777-3.zip`. With 1 run, the seed has no `-1` suffix: `pixelsmith-run1-777.zip`. The same tileset and options always give the same files.

To use a saved sort instead of a new auto sort, add `--sort sort.json` (from the sort command, or saved from the page). The sort file gives the roles; the auto sort still gives the edge and corner directions.

`node cli.js --help` shows all options:

- `sort`: `--tileset <art.png>` (required), `--out <sort.json>` (required), `--tile-size <px>`.
- `map`: `--tileset <art.png>` (required), `--out <dir>` (required), `--seed <text>` (default 1), `--cols <n>` (default 40, 8 to 200), `--rows <n>` (default 30, 8 to 200), `--runs <n>` (default 1, 1 to 5), `--sort <sort.json>`, `--tile-size <px>`, `--ground grass|dirt` (default grass), `--path grass|dirt` (default dirt).

The tile size is detected the same way as in the page. Pass `--tile-size` to set it by hand. A missing file or a bad option prints `Error: ...` and exits with code 1.

The `sort.json` file holds `tileSize`, `columns`, `rows`, `tileCount`, `roles` (one of `grass-fill`, `grass-edge`, `grass-corner`, `dirt-fill`, `dirt-edge`, `dirt-corner`, `transparent` for each tile) and `labels`.

## Tests

Run the tile sort test:

    node tests/tilesort.test.js

It builds 3 made-up tilesets, runs the sorter, and compares the result with the right answer.
It also tests label boxes and edge/corner directions.

Run the map tile test:

    node tests/maptiles.test.js

It tests the 16 neighbour masks, a dirt block, a stepped path, single-tile cleaning, empty-group fallbacks, a 100x60 generated map, and incremental re-blend after painting.

Run the command line test:

    node tests/cli.test.js

It builds a small tileset, runs `cli.js sort` and `cli.js map`, opens the zips, and checks the `.tmx` layer names and tile counts. It also checks that bad options and missing files fail.

## Files

- `index.html` - the page.
- `styles.css` - the look.
- `tilesort.js` - the tile sorter, label boxes and tile size detection (no page code, so it can be tested alone).
- `mapgen.js` - the seeded map generator (no page code, so it can be tested alone).
- `maptiles.js` - picks the tile for every map cell, with edge and corner blending (no page code, so it can be tested alone).
- `tileexport.js` - Tiled export: `.tmx`, `.tsx` and `.zip` writer. No DOM, runs in Node too.
- `spritecore.js` - sprite pixel tools: copy/stamp/save/restore rectangles, frame flip and the PNG writer. No DOM, runs in Node too.
- `spriteui.js` - Sprite tab: load sheet, frame grid, selection, copy/paste, nudge, undo, preview strip, PNG export.
- `app.js` - tabs, file load, tile grid, map controls and drawing, brush with undo and redo, export button and download, sort panel.
- `cli.js` - command line tool (Node only): `sort` and `map` commands, uses the core files.
- `tests/tilesort.test.js` - Node test for the tile sorter and label boxes.
- `tests/maptiles.test.js` - Node test for the map tile chooser.
- `tests/cli.test.js` - Node test for the command line tool.
- `tests/flip.test.js` - Node test for the frame flip (left-right, up-down, clipping).
- `README.md` - this file.
