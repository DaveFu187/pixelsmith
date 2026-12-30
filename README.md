# PixelSmith

PixelSmith is a small pixel art tool for 2D top-down games.
It runs as a plain web page. No install. No internet needed.

Current state: build 48. The Map tab works (tileset loader, seeded map generator, photo to map, labeling window, blended map drawing, brush fix, a layers panel with Ground, Edges, Props and Upper, layer tile drawing from the Tile picker, box select with rotate and flip, layered Tiled export, opening an existing Tiled .tmx map with all its tilesets and layers, layer focus greying, and a dedicated Notes layer with notes-only PNG and JSON export). The Sprite tab has the manual part swap, the one-press whole-sheet apply, colour matching, a compressed PNG export, the part finder (Find on all frames), a draw mode (pencil, eraser, colour picker, brush 1 or 2 px), frame flip left-right and up-down, onion skin, undo/redo, whole-sheet recolour to a palette (nearest colour or ramp/shade mode), a 1 pixel outline (outside or inside, full or partly see-through), an animation preview (play, pause, scrub, speed, tiled strip, checker or flat background), a soft drop shadow made from the sprite shape, and a Photo to sprite panel that turns a photo or pen sketch into a small pixel sprite in the palette (a pixel converter, no AI model). The Cut & Pack tab cuts loose PNGs into pieces and packs many small PNGs into one sheet with a JSON index. The Tile Maker tab makes 3 to 6 seamless edge variants of one square tile. A small command line tool (`cli.js`) runs the map and sort core without a browser.

## How to open it in a browser

1. Open the `pixelsmith` folder.
2. Double-click `index.html`.
   The page opens in your browser.

That is all. The tool is offline. It only uses the files in this folder.

You can also drag `index.html` into a browser window.

## Build 48: Tiled .tmx open, Focus layer and Notes layer

### Open an existing Tiled .tmx map

- Click **Open .tmx (Tiled map)** under the drop box (or drop the files on the drop box). Pick the `.tmx` together with its `.tsx` files and their `.png` images. In a file picker, select all of them at once. The Map tab reads the map size, tile size, all tile layers (order, names, visible flag, opacity, properties), object layers and all tilesets, including external `.tsx` files and their `.png` images.
- The tile layers show in the Layers panel in Tiled order (top first) with a **Tiled layer** tag. Object layers show as **Object layer - kept as is**.
- Pick a layer, pick a tile in the **Tilesets** list (each tileset has a strip of clickable tiles), then paint or erase cells on the map. Edits go to the chosen layer with that tileset's `firstgid`.
- **Export .tmx** (on the map panel) writes one `.tmx` file. Untouched layers keep their original cells byte-for-byte. Edited layers are written back in the same encoding (CSV or base64, with Tiled flip bits). Object layers, unknown attributes, properties and the tileset lines stay as they were. A hidden layer gets `visible="0"`; a layer Dave shows again gets `visible="1"` only if it was hidden in the file.
- If a tileset `.tsx` or `.png` is missing, PixelSmith loads what is there and shows a note that names the missing files. Tiles from a missing image show blank.
- CSV and uncompressed base64 layer data are read. Compressed base64 data (zlib, gzip) is not supported; the note says so.
- Notes never go into the `.tmx`.

### Focus layer

- The **Focus layer** checkbox in the Layers panel is on by default. The chosen layer draws in full colour; every other visible layer is drawn 45% desaturated and a touch faded (about 18% see-through) on screen. The map stays readable under the chosen layer.
- Untick **Focus layer** to see the map in normal colour again.
- Focus layer changes the screen only. PNG and `.tmx` exports keep every layer normal.

### Notes layer

- **Notes** is always the top row of the Layers panel, with a purple NOTES tag. It is not a map layer and never goes into the `.tmx` or the seed map export.
- Click the Notes **On / Off** eye to hide or show notes. With Notes off, the map shows exactly as if no marks were drawn. Seed, Reroll and map edits leave notes untouched.
- Turn **Markup** on, pick a colour and shape (Circle, Rectangle, Arrow), then drag on the map. Marks always land on Notes, even while another layer is selected. Type text in the note box beside each mark.
- Colours: red = REMOVE, yellow = FIX, blue = NEW FEATURE, green = KEEP, orange = ADD.
- **Clear all notes** (also **Clear all** on the Notes row) asks first.
- **Export notes PNG** writes a transparent PNG with only the marks and note boxes. **Export notes JSON** writes the marks with colour, meaning, shape, position and text. The file names end in `-notes.png` and `-notes.json`. **Export marked PNG** still writes the map plus marks, with every layer in full colour.

## How to use the Map tab

1. Click the **Map** tab.
2. Drop a tileset `.png` on the drop box, or click the box and pick a file.
3. PixelSmith finds the tile size and cuts the grid.
4. The **Tile picker** below shows the whole sheet in its original column and row layout. The line above it gives the file name, image size, tile size and tile count.
   If the tile size is wrong, type 16, 32, 64 or any other pixel size in the **Tile size (px)** box inside the Tile picker. The picker and the map use the new grid at once.
   There is no separate tileset preview at the top of the tab and no tile sorter at the bottom. The picker replaces both.
5. In the **Map** section, the map is at the top and the map controls sit below it:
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

### Layers (build 47)

The **Layers** panel sits under the map. It lists the layers top to bottom: **Upper**, **Props**, **Edges**, **Ground**.

- **On / Off** beside a layer shows or hides it. The map redraws at once with only the shown layers. The canvas shows a checker behind empty cells.
- Click a layer row or its name box to pick the layer you draw on. A green **Drawing** tag marks it.
- Type in a layer name box to rename the layer (up to 24 letters). **Add layer** adds a new empty layer on top. **Up** and **Down** move a layer. **Delete** removes the layer and its tiles; the last layer cannot be deleted.
- **Tile brush** shows the sheet tile chosen for drawing. Press **Pick tile in Tile picker**, scroll to the **Tile picker**, then click a tile to choose it. Right-click still opens the label menu. You can also open the Tile picker menu and press **Paint with this tile on <layer>**.
- Pick the **Tile** brush, then drag on the map to draw the chosen tile on the chosen layer only. Brush size 1, 2 or 4 works.
- **Dirt** and **Grass** change the **Ground** layer only (a warning shows if another layer is chosen). **Eraser** clears the chosen layer: on Ground it sets the cell back to grass as before; on Edges, Props and Upper it removes the tile from that layer only.
- Each brush stroke on a layer is one undo step, the same as before. Undo and Redo work per change. **Box select**, rotate and flip act on the chosen layer only. Adding, renaming, reordering, hiding or deleting layers is not part of undo.
- Hiding a layer redraws the map without it. Showing it again brings it back. Layer tiles are kept until a new seed, Reroll or a new tileset rebuilds the map.

Layer rules:

- Ground is the base. It can sit under any layer.
- Edges hold walls, cliff tops and cliff faces. Edges can sit over Ground.
- Props and Upper can draw over Ground, but not over a cell that has an **Edges** tile. A tree or rock on Props or Upper never lands on a wall or cliff.
- Edges cannot be placed on a cell that already has a Props or Upper tile. Nothing on a higher layer covers a wall or cliff.
- These rules also hold after layers are renamed or reordered. The line under the layer buttons says why a blocked cell was refused.

### From photo

In the Map controls, next to **Reroll**, press **From photo**. A photo panel opens with a drop box. Drop a photo or picture there, or click the box and pick a file. The photo shows small beside the map.

The photo is scaled to the **Cells wide** number: the photo is divided into that many cells across, and the height follows the photo shape. For example, an 896 x 608 photo at 50 cells wide makes a 50 x 34 map (50 x 608 / 896 = 33.9, rounded to 34), and a 1600 x 960 photo at 50 cells wide makes a 50 x 30 map. **Cells wide** is 8 to 200 and starts at 50. The **Map size** readout shows the real grid that will be drawn. Map height is at most 200 cells, and photos can be up to 4096 x 4096 px.

After a photo loads, the drop box shows the photo file name and its pixel size instead of the drop prompt. Press the small **Clear photo** button in the drop box to remove the photo and go back to the seed maps.

Settings in the photo panel:

- **Cells wide**: the map width in cells, from 8 to 200. The photo is scaled to this many cells across. The height keeps the photo shape.
- **Layers**: **Ground + Paths** uses tiles from both layers (so paths and ground can both appear), or **Ground only** uses only the Ground layer tiles.
- **Blend**: **Off** keeps the colour-picked tiles, **Light** puts edge tiles on straight joins, and **Strong** also puts corner tiles on joins, the same edge pass seed maps use. In short: edge tiles on joins between ground and path.
- **Clean up**: **Off** keeps the raw photo cells and the raw picked tiles. **Light** (the default) and **Strong** first denoise the cell colours: each cell colour becomes the median of itself and its 8 neighbours. A cell colour more than 60 away from that median keeps its own colour, so a thin path or a sharp edge is not erased. Then Light swaps a lone stray tile to the tile most of its 8 neighbours use, and Strong also swaps a cell when most neighbours use another tile. After that, a light seeded pass gives a few flat ground cells another ground variant. Clean up stays inside the same layer (ground with ground, path with path), or swaps a lone cell with no same-tile neighbour, so a thin path is kept.
- **Jitter (%)**: 0 to 100. Jitter adds a small seeded random offset to each tile score so close tiles can swap and the map does not look too regular. At 0 a tie picks the first tile in the sheet. The default is 20. In short: seeded randomness in the tile score.
- **Seed** and **Reroll** work on the photo map too. A new seed reshuffles the jitter and the ground variants, so the same photo can get a different tile mix (the clean up pass and a fixed seed give the same map).

How the colours are scored, in plain words:

- The photo is scaled to the map grid. For each photo cell, PixelSmith averages the pixels inside that scaled cell (a block of photo pixels) to get one cell colour. It does not pick a single pixel.
- Before scoring, it snaps each cell colour to the nearest plain tile colour in the tileset. Small dark details and JPEG noise then go to the nearest usable ground or path colour instead of becoming their own odd cell.
- For each tile, it finds up to two main colours the same way.
- It measures plain RGB distance: the square root of the red difference squared, plus the green difference squared, plus the blue difference squared. Smaller means the colours are closer.
- The score looks both ways: the cell colour is matched to its nearest tile colour, and each tile colour is matched to the cell colour. The tile side is a weighted average using the share of pixels in each tile colour, then the two sides are averaged. This means a busy tile is judged mostly by its two biggest colours, and a tiny speck does not decide the tile.
- A tile counts as **plain ground** when its average alpha is at least 90% full, its average brightness is at least 60 of 255, and at least 55% of its solid pixels sit within RGB distance 40 of the tile's main colour. Tiles with dark strands, outlines or stray marks are not plain ground. A tile also fails plain ground when more than 2% of its pixels have alpha under 200 (see-through shadow or overlay pixels), or when a pixel under alpha 200 touches a solid pixel in the same tile. Semi see-through shadows and edge overlays are kept for edges only. On a flat cell (no strong edge and not dark), PixelSmith only picks plain ground tiles, and the ground variant pass also uses only plain ground tiles. Edge tiles and other tiles stay available on edges and for the prop rule.
- A tile whose average alpha is below 90% full (a prop, cut-out or hole tile), or whose average brightness is under 60 of 255 (an outline or dark fill tile), is rejected on flat ground. It can only appear on a cell that has an edge to a different colour on the matching tile side, and where at least 3 of its 8 neighbours share its colour. An edge means two neighbouring cell colours more than 60 apart. If a restricted tile is not allowed there, the cell takes the closest plain ground tile. Edge and corner role tiles are also kept off flat ground; they are allowed near a colour edge or on a dark line.
- After that, the blend pass runs on the joins between ground and path cells, like the seed maps. Any restricted tile left after the blend pass goes to the closest plain tile. A path cell keeps a plain path tile, and a plain ground tile is not used where it would break the path. Then the clean up pass swaps stray tiles to the majority of their 8 neighbours and scatters a few ground variants in flat ground, as set by **Clean up**.

The photo map is a normal run map: brush, box select, rotate/flip, undo/redo and Tiled export all work on it. Press **From photo** again to close the panel and go back to the seed maps.

### Edge ring

In the **Label tiles** section, press **Draw Edge ring box**, then drag one box over the dirt ring around the grass patch at the top left of the tileset. The box is saved with the labels. PixelSmith splits the box into tiles using the tile size and drops tiles that are not clean (empty, mixed, or cut by the box edge). The centre of the box gives the patch colour, and the ring gives the ground colour.

The reader uses the numbered tile guide printed on the sheet. The guide is a 5 x 5 tile block in the middle of the sheet: light patch in the middle, dark blue ground around it, one number per tile. PixelSmith finds that block on the sheet and takes its shapes as the reference for each direction:

- **8 = N**: dark blue ground on the top side.
- **7 = NE**: ground on the top and right sides.
- **4 = E**: ground on the right side.
- **1 = SE**: ground on the right and bottom sides.
- **16 = S**: ground on the bottom side.
- **15 = SW**: ground on the bottom and left sides.
- **12 = W**: ground on the left side.
- **9 = NW**: ground on the top and left sides.
- **10 = IN_NW, 6 = IN_NE, 2 = IN_SE, 14 = IN_SW**: inner corners, a notch in the patch at that corner.
- **11, 5, 13, 3**: extra diagonal pieces. They are kept as reject shapes, so a tile that matches one of them is dropped, not named as a direction.

Every box tile is compared with the guide shapes, using the ring colour as ground and the centre colour as patch. The label names the side where the ground is. Clean tiles only. A plain patch tile gets **Fill**; a plain ground tile gets **Ground** (shown as a second **Fill** in the result line). If a sheet has no guide block, the reader falls back to the colour-side method: side and corner shares of the ring colour, with inner notches by corner.

After the first guess for each label, the reader checks the guesses against each other. If two labels got the same tile, or a corner label got an edge tile, it re-picks another tile when one fits. A label it is not sure about gets a **?** on its chip, so you know which ones to check by hand. The colour-side fallback has no guide block, so its chips get **?** too.

You can set a label by hand on any tile of the sheet at any time, with or without a box. Click or right-click a tile on the sheet or in the **Tile picker** to open a menu with **Auto (sheet read)**, **Fill**, **Ground**, all compass labels, and **Ignore**. Labels show on the sheet: green chips come from the sheet read, yellow chips are set by hand, and orange **?** chips need a check. A hand label beats the sheet read, can sit on several tiles (for example two tiles marked **N**), and always wins. Hand labels are sheet-wide and are saved with the tileset and tile size. A new box and **Clear box** keep every hand label. **Clear hand labels** in the Tile picker clears them all.

A set of hand labels alone, with no box, is enough to build a map. The map uses those labels with the same fallback rule. When no box and no hand label is set, the map area shows: `No Edge ring box set. Draw one on the tileset to build a map.` The map stays empty and does not use old sort picks, label boxes or old photo settings.

A short line shows the result, for example `Edge ring: 14 tiles read (2 Fill, N, NE, E, SE, S, SW, W, NW, IN_NW, IN_NE, IN_SE, IN_SW)`. When a label has no tile, the line names it, for example `Missing: IN_NE`. The same label words are in the tooltip of the result line. The Tiled export file `cross-table.txt` starts with the header `Edge ring` and then the tile table, or `No Edge ring box set.` when no box and no hand label is set.

When a ring box or hand label set is present, the photo map works out each cell's label from its neighbours: ground cells get the plain ground tile, and a patch cell gets the label for the sides (or one corner) that touch the ground. A label with no tile uses the closest label tile, and the note names the missing label, for example `4 cells used a fallback: missing IN_SE (4); used Fill (4).` Every tile index is checked against the loaded sheet before it is drawn, and a cell with no tile on the sheet is left blank with a clear note. If no tileset sheet is loaded, the map shows a clear line instead of tile pictures.

### Brush fix

Under the layers panel and map controls there is a brush row:

- **Brush**: pick **Dirt**, **Grass**, **Tile** or **Eraser**. Dirt and Grass change the Ground layer. Tile draws the tile chosen in the Tile picker on the chosen layer. Eraser clears the chosen layer: on Ground it sets the ground back to grass; on another layer it removes the tile from that layer only.
- **Brush size**: 1, 2 or 4 tiles.

Drag on any run map to paint. A fast drag paints a straight line between the cells under the mouse, so the stroke has no gaps.

- Painting changes the cell under the brush, then only re-blends the painted cells and their 4 neighbours. The rest of the map is not rebuilt. Only the changed part of the map image is uploaded to the canvas.
- A single painted tile stays. The single-tile cleanup runs only when a seed map is first made, not on brush edits.
- Each brush stroke is one undo step: one press, the drag, and the release. **Undo** and **Redo** sit in each run panel head and keep 50 steps (brush strokes and box turns/flips together). Undoing all steps puts the map back to the plain seed map and clears the "edited" tag.
- An **edited** tag shows in the run head after a fix. The line under the maps says the fixes live only on this seed: a new seed or **Reroll** starts a fresh map without asking, and coming back to the old seed gives the plain seed map.

### Box select, rotate and flip

Below the brush row there is a **Map tool** picker with **Brush** and **Box select**. Pick **Box select**, then drag on a run map to mark a box of tiles. A yellow box outline shows the selection, and the line under the controls gives its size and top-left spot.

Four buttons act on the selected box only:

- **Rotate 90 CW** and **Rotate 90 CCW**: turn the tile grid and the tiles together. A 3 wide 2 tall box becomes 2 wide 3 tall at the same top-left corner.
- **Flip left-right** and **Flip up-down**: mirror the tiles and their places inside the box.

How the box works:

- The map generator does not run again. Only the cells in the new box are changed; every cell outside it stays the same.
- A turn keeps the box at the same top-left corner. If the turned box would stick out past the right or bottom edge of the map, the turn is refused with a message and nothing changes.
- Each rotate or flip is one undo step. **Undo** also puts the old box size back; **Redo** applies the turn or flip again. A new box action clears the redo list, the same as a brush stroke.
- The tiles are turned with the Tiled flip flags, not redrawn in the sheet. Each turned cell keeps its plain tile id in the box layers and gets the Tiled bits for horizontal (0x80000000), vertical (0x40000000) and diagonal (0x20000000) flips. For example, 90 degrees clockwise is diagonal + vertical, and 90 degrees anticlockwise is diagonal + horizontal. The order is the Tiled order: diagonal flip first, then horizontal, then vertical. This keeps `tileset.png` a byte copy of the uploaded sheet and is the normal Tiled way to store turned tiles. The canvas draws the same turns on screen.

### Export to Tiled

Each run panel has an **Export** button. It exports that run (painted and box fixes included) as one `.zip` download. With several runs, press the Export button of the run you want. No server is used.

The zip holds four files:

- `map.tmx` - Tiled map with CSV layer data. Build 47 writes one Tiled layer for each layer in the Layers panel, bottom to top, with the panel names: **Ground**, **Edges**, **Props**, **Upper**, plus any layers you added. A hidden layer is written with `visible="0"`. An empty cell is 0; a tile is gid = sheet tile index + 1. The generated map tiles (ground, paths and their edge/corner blends) sit on **Ground**. A turned or flipped cell has the Tiled flip flags in the top bits of its gid.
- `tileset.tsx` - external tileset, `firstgid` 1, pointing at `tileset.png`. It always lists the full tileset image (all tiles, all columns), also when tiles have labels.
- `tileset.png` - a byte copy of the uploaded tileset PNG.
- `cross-table.txt` - the Edge ring label table, or `No Edge ring box set.` when no box or hand label is set.

The map carries a `seed` property. Hidden layers are still in the file so the game or Tiled can use them. The **Export marked PNG** button draws the visible map layers plus the marks and notes. Edits are in the exported file; undo history and sheet labels are not.

## Label tiles and the Tile picker

The **Label tiles** section has two parts: the **Edge ring** tools with the **Tile picker**, and below them the sheet view used to draw the Edge ring box.

### Tile picker

The Tile picker shows the whole sheet in its **original layout**: the same column count, the same row count and the same column and row order as the sheet image. Every sheet cell has its own place, including empty or transparent cells. It never repacks or reorders tiles when labels change or when the map is drawn.

- The sheet tiles are drawn once on a cached canvas. Labels, chips and **?** badges are drawn on a second layer on top, so they never move a tile.
- Click or right-click any picker tile to open the label menu: **Paint with this tile on <layer>** (for the map Tile brush), **Auto (sheet read)**, **Fill**, **Ground**, all compass labels, and **Ignore**. Press **Pick tile in Tile picker** in the Layers panel, then click a picker tile to choose it for drawing without opening the label menu; right-click still opens the label menu.
- The line under the picker shows the tile number, column, row and label for the tile under the mouse pointer.
- **Clear hand labels** removes all hand-set labels for this tile size and grid, after the picker fills its window with the sheet grid again. The Edge ring box is kept. Use **Auto (sheet read)** in the menu to clear one tile only.
- **Ignore** in the menu keeps that sheet tile out of the auto read. It shows as a grey chip on the picker and on the sheet.
- Labels are saved in the browser for that tileset and tile size. They come back after a reload.

### Tile size inside the picker

The **Tile size (px)** box is in the Tile picker header. Type 16, 32, 64 or any whole number from 1 to the smaller image side. The value can be picked from the list or typed. The picker redraws its grid, the sheet grid redraws, and the map and label tables use the new tile size. Labels and the Edge ring box are saved separately for each tile size.

### Sheet view and hand labels

The sheet view shows the whole tileset with the tile grid. Click or right-click any tile on the sheet to set its label by hand, with or without a box. Hand labels work alone: a map builds from them even when no Edge ring box is drawn.

- **Draw Edge ring box**: press it, then drag one box on the sheet. **Clear box** removes the box and keeps every hand label.
- A drag on the sheet outside the Edge ring tool does nothing. A plain click opens the label menu for that tile.
- Labels show on the sheet: green chips come from the sheet read, yellow chips are set by hand, and orange **?** chips need a check. The box zoom under the picker shows the same chips for the tiles inside the box.

### Speed

The sheet image is drawn once into a cached bitmap. During a box drag, pointer moves update only one preview box, at most once per frame. A single hand label change with no box redraws only that one picker cell; a full label pass draws all labels in one loop. The Tile picker uses two canvases (cached sheet tiles and labels), not one canvas per tile, so a 55 x 72 sheet with 3960 tiles loads and labels without rebuilding thousands of elements.

### What was removed in build 46

- The tileset preview at the top of the Map tab is gone. The Tile picker replaces it, and its header line shows the file name, image size, tile size and tile count.
- The **Sort tiles** section at the bottom is gone. The old auto sorter no longer runs on load or on every change. Hand labels, **Clear hand labels** and **Ignore** live in the Tile picker.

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

### Recolour the whole sheet (Palette)

In the Sprite tab, the **Palette** row recolours the whole sheet to colours you choose. It works on the Sprite sheet only; the Map tab is not changed.

- **Palette image**: drop a small palette `.png` (a strip of colour squares) on the drop box, or click it to pick a file. PixelSmith reads each opaque colour once, in image order, and replaces the target palette with those colours.
- **Palette colour (hex)**: type a colour as `#rgb` or `#rrggbb`, then press **Add colour** or Enter. The colour is added to the target palette. Duplicate colours are refused.
- **Target palette**: the chosen colours show as swatches.
- **Recolour sheet**: maps every pixel that is not fully transparent to a palette colour. The alpha value of every pixel is kept as it was. Fully transparent pixels stay clear (`0, 0, 0, 0`).
- **Ramp (shade) mode** checkbox:
  - Off: plain nearest colour. Each pixel takes the palette colour with the shortest straight RGB distance. Ties pick the first palette colour.
  - On: ramp (shade) mode. The sheet colours are grouped into colour-family ramps (near-grey colours make one neutral ramp; other colours are grouped by hue within 45 degrees), each ramp sorted dark to light. The palette colours are grouped the same way. Sheet ramps and palette ramps are sorted by hue and paired in that order. Each ramp step maps to the matching step of its palette ramp, so dark stays dark and light stays light. A ramp with one sheet colour takes the palette step nearest in brightness.
- The line under the buttons in the page gives the short version: plain maps each pixel to the nearest palette colour; ramp groups the sheet colours into dark-to-light ramps and maps each shade step to the matching step of the palette ramp.
- **Before / After preview**: the Before thumbnail shows the sheet as it was before the last recolour. The After thumbnail shows what the current sheet would become with the current palette and mode. Both update when you add colours or change the mode.
- **Undo / Redo**: one **Recolour sheet** press is one undo step. Undo puts the whole old sheet back at once.
- **Export PNG** exports the recoloured sheet (the same export button as before).

### 1 pixel outline

In the Sprite tab, the **Outline** row adds a 1 pixel outline around sprite shapes. It works on the selected frame or frames. When no frame is selected, it works on the whole sheet.

- **Outline colour (hex)**: starts on a dark version of the sheet colours (25% of the average opaque colour; pure black if the sheet has no opaque pixel). Type `#rgb` or `#rrggbb` to pick another colour. A bad value shows an error and keeps the last good colour.
- **Strength**: **Full (opaque)** uses alpha 255; **Partly see-through** uses alpha 128.
- **Outline outside**: adds a 1 pixel line in empty pixels next to the shape. The shape pixels do not change.
- **Outline inside**: draws the line on the shape edge and covers the outermost shape pixels with the outline colour. Inner shape pixels stay as they are.
- The line in the page explains both modes in one line.
- A pixel with any alpha above 0 counts as shape. Fully transparent pixels stay clear (`0, 0, 0, 0`) unless an outside outline is placed on them. Empty pixels next to the shape, including holes inside the shape, get the outline; pixels only touching the shape diagonally are not outlined.
- **Frame border rule**: if the shape touches a frame side, that side is cut off. No outline is drawn on that frame border side in outside mode, and shape pixels on that border side are left alone in inside mode. This keeps frames and tiles joining up. Each frame is handled on its own; no outline crosses into the next frame.
- One **Outline outside** or **Outline inside** press is one undo step. Undo puts the old pixels back; Redo applies the outline again.
- **Export PNG** includes the outline.




### Drop shadow

The **Shadow** row is in the Sprite tab, under **Outline**. It builds a soft shadow from each frame's own shape and writes it into the sheet, so later edits and **Export PNG** include it.

- **Shadow colour (hex)**: starts on black `#000000`. Type `#rgb` or `#rrggbb` for another colour. A bad value shows an error and keeps the last good colour.
- **Below shape (px)**: how far the shadow sits below the feet, 0 to 32, default 2.
- **See-through**: 25%, 40% (default) or 60%. The shadow alpha is the rest of 100%: 25% see-through gives alpha 191, 40% gives 153, 60% gives 102.
- **Soft edge (px)**: 1 (default) or 2 pixels of fade on the shadow edge. Solid shadow pixels get the full alpha; outside the shadow the alpha falls off in steps: for blur 1, distance 1 gets half alpha; for blur 2, distance 1 gets two thirds and distance 2 gets one third. Beyond that it is clear.
- **Shape**: every pixel with alpha above 0 in the frame is part of the silhouette. The whole silhouette is squashed vertically to one quarter of its height (rounded, at least 1 px), anchored at the feet (the lowest shape pixel) and moved down by the offset. Horizontal positions stay the same, so a wide arm still casts a wide shadow. The shadow band is only as tall as that squashed shape.
- **Never over the sprite**: shadow pixels are only written where the frame pixel is fully transparent (alpha 0). Solid sprite pixels, and any existing solid pixel, keep their exact colour and alpha.
- **Below the frame**: in the last frame row, if the sheet has extra empty rows below the grid, the shadow may go down into them (up to the bottom of the sheet). In other rows the next frame row starts right below, so there is no room. If a shadow pixel would fall below the allowed bottom it is clipped and the page message says the shadow was clipped at the bottom of the frame or frames because there is no room below the frame.
- **Targets**: selected frames get the shadow when frames are selected; with no frame selected the whole sheet does, the same way the Outline buttons work. Each frame is handled on its own; shadow pixels never go into another frame's row.
- **Undo / Redo**: one **Add shadow** press is one undo step. Undo puts back all changed pixels, including any shadow pixels that went into extra sheet rows below the frame. Redo puts the shadow back.
- The Shadow row hint in the page gives the short version: shadow on empty pixels only, shape squashed flat, offset, soft edge, selected or whole sheet, one undo.

### Animation preview

The **Preview** panel is at the bottom of the Sprite tab, under **Patched frames**. It shows how the frames move without opening another program. It only reads the sheet pixels; it never changes them, and it makes no undo step.

- **Frame grid**: when a sheet loads, or when **Apply grid** is pressed, the preview reads frame width, frame height, columns and rows from the Sprite tab grid. The four boxes in the Preview panel can be typed by hand for a different look. They change only the preview, not the sheet grid. **Use sheet grid** puts the Preview boxes back to the Sprite grid values.
- **Play range**: **All frames** plays every frame in order, left to right then down (frame 0 to frame count - 1). **Selected frame row** plays the grid row that holds the selected frame, left to right. If several rows are selected, it uses the row of the lowest selected frame. If no frame is selected, it plays all frames in order.
- **Speed (fps)**: 1 to 60 frames per second, default 8. Bad values are clamped to 1 or 60. The loop uses this speed while playing, and a speed change while playing takes effect at once.
- **Play / Pause**: loops the chosen frames. **Pause** stops on the current frame.
- **Scrub bar**: drag or use the arrow keys to step frame by frame. Scrubbing pauses playback. The label shows the loop position and the sheet frame number, for example `Frame 3 of 8 (sheet frame 3)`.
- **Big moving frame**: drawn at the same whole-number pixel scale as the Sprite sheet view (its zoom). Each sheet pixel is copied as an exact zoom x zoom block with no smoothing, so it stays crisp like the sheet view. It uses the current sheet pixels, so edits from the other Sprite tools show up at once.
- **Strip**: a small strip under the big frame shows all sheet frames side by side in grid order, with frame numbers. The current frame has a highlighted border. In selected-row mode, frames outside the played row are dimmed. Clicking a frame in the strip jumps the preview to it if it is in the current loop.
- **Background**: a checkerboard (default) or a flat colour picked in the colour box is drawn behind the frame, so transparent pixels and feet alignment are easy to see. It is drawn behind both the big frame and the strip thumbnails.
- A line of text under the scrub bar says which row or frames are playing, the speed, the background, and the scale used.

### Photo or sketch to pixel sprite

The **Photo to sprite** panel is at the top of the Sprite tab. It makes a small pixel sprite from a photo or a pen sketch, in your palette. It works without a loaded sprite sheet.

PixelSmith has no AI model. This is a pixel converter: it shrinks the picture, snaps colours to your palette and cleans up. It cannot invent detail. Lines and parts that are smaller than one sprite pixel are lost or merged.

- **Drop a picture**: drop a photo or sketch on the box, or click it to pick a file. Pictures up to 8192 x 8192 px are accepted. The picture and the sprite show side by side, at whole-number pixel scales so they stay sharp, and a small copy of the sprite shows on a grass green background.
- **Sprite width (px)**: 16 to 128, default 32. The height follows the picture shape: height = round(width x picture height / picture width), at least 1 px.
- **Read mode: Photo**: each sprite pixel is the average colour of its block of picture pixels (transparent pixels add no colour). Each averaged pixel is then snapped to the nearest palette colour by straight RGB distance.
- **Read mode: Sketch**: for pen on white paper. Light, near-white pixels count as paper and become transparent. The dark lines are shrunk, then every line pixel takes the darkest palette colour. The background stays clear, so the result works as a sprite.
- **Colours**: three choices. **True colours** (default) keeps the shrunk picture's own colours with no palette snap at all: only the crop, blur and shrink change the picture. The PNG export keeps the full colour set. **Photo palette (16)** picks about 16 colours from the picture itself with a simple median cut (frequency box split) and snaps every sprite pixel to the nearest one; the default crop is used, so cropping to the door picks door colours. **Loaded palette** snaps to the recolour palette if one is loaded, else to the loaded sheet's colours. The palette modes show their colours as swatches under the picker. The line under the settings says which colour choice is in use, for example `True colours: no palette snap` or `Photo palette: 16 colours`. A page note says that a small palette makes the sprite look more like pixel art, while True colours keeps the photo's look. A picture with no colours falls back to the built-in 16 colour palette in the palette modes.
- **Crop box**: the picture preview shows a box, full picture by default. Drag inside the box to move it, drag a corner handle to resize it, or drag outside the box at zoom to make a new box and to pan the zoomed picture. **Fit to box** (ticked by default) crops the picture to the box before shrinking. Untick it to use the full picture again. **Reset box** puts the box back to the full picture. **Picture zoom** (1x to 8x) zooms the preview so a small area like just the door can be picked; the preview scrolls and centers on the box.
- **Keep edges**: 0 to 100, default 75 (light blur). Below 100 the photo is blurred before shrinking, by up to one sprite cell radius at 0 (strong blur). This turns fine photo detail into flat colour patches so a small sprite stays readable. 100 keeps all edges with no blur. Sketch mode is not blurred.
- **Contrast**: -100 to 100, default 0. It spreads or pulls colours around the picture's own mean brightness. Positive values help a dark sketch (dim paper, dark lines) and a washed-out photo; -100 makes the picture flat middle grey.
- **Remove background**: tick the box, then pick the colour to clear. Type it in the colour box, or press **Pick from picture** and click the picture to sample that pixel. Every pixel whose straight RGB distance from the colour is **Colour range** (0 to 128, default 40) or less becomes transparent before the shrink. Only the working copy is changed; the source file is not.
- **Outline (1 px)**: adds the same 1 pixel outside outline as the Outline step. The colour is the dark default outline colour for the new sprite (25% of its average opaque colour). The outline obeys the frame border rule: a side where the shape touches the sprite edge gets no outline.
- **Send to Sprite tab**: puts the sprite on the Sprite sheet as a new one-frame sheet (the frame is the sprite size) and switches to the Sprite tab, so the other Sprite tools work on it. It is one undo step on the Sprite tab: Undo puts the old sheet back (or returns to no sheet if none was loaded).
- **Download PNG**: saves `<picture name>-sprite.png` at the sprite pixel size, with a transparent background where pixels were cleared.

It only makes a new sprite. The Map tab, Tile Maker and Cut & Pack are not touched.

## Cut & Pack tab

The **Cut & Pack** tab makes a new clean frame sheet from loose PNGs, or packs many small PNGs into one sheet. It does not change the Map tab or the Sprite tab tools, and it makes a new sheet, so there is no undo.

### Cut sheet

Drop one or more PNGs on **Drop loose PNGs to cut** (or click the box to choose files). Each PNG can hold one picture or many pictures on a transparent background. PixelSmith finds each solid group of pixels (pixels with alpha above 0 that touch by a side or corner), trims it to its own bounding box, and lists how many pieces were found. Pieces from one PNG are named `<file>_1.png`, `<file>_2.png`, and so on, in scan order (top to bottom, then left to right).

### Pack pieces

Drop many small PNGs on **Drop small PNGs to pack**. Each PNG becomes one piece, trimmed to the solid pixels, and keeps its file name in the JSON. The same grid settings apply.

### Grid layout

- **Cell size (px)**: leave it blank to use the biggest piece (the largest width or height of any found piece). Type a number to set a square cell of that size.
- **Padding (px)**: empty space around the whole sheet. Default 0.
- **Gap (px)**: empty space between cells. Default 2.
- **Columns**: leave blank for a roughly square grid (the smallest column count that holds all placed pieces with no more rows than needed); type a number to set the columns. It is capped to the number of placed pieces.
- **Order**: **Left to right then down** keeps the found order (cut: scan order in the source PNGs; pack: file order). **Biggest first** sorts by piece box area (width x height), largest first; ties keep the found order.
- Every cell is a square of cell size x cell size pixels, and each piece sits at the top-left of its cell. The sheet is `padding + columns * cell + (columns - 1) * gap` wide and the same rule tall for the rows, with a transparent background.
- **Too-big pieces**: a piece whose width or height is more than the cell size is skipped and listed in a warning with its name and size. It is never resized. If nothing fits, no sheet is made and the download buttons stay off.
- **Preview** shows the new sheet. **Download sheet PNG** saves `pixelsmith-sheet.png`. **Download JSON** saves `pixelsmith-sheet.json`.

### JSON index

The JSON file describes the new sheet and lists each placed piece with exactly these fields in each piece: `name`, `x`, `y`, `width`, `height`. `x` and `y` are the piece top-left pixel on the new sheet (the top-left of its cell). `width` and `height` are the trimmed piece size, not the cell size. Other sheet fields are `width`, `height`, `cellSize`, `padding`, `gap`, `columns` and `rows`, and `pieces` is the list. Skipped pieces are not in the JSON.

## Tile Maker tab

The **Tile Maker** tab makes 3 to 6 close variants of one good square tile (grass, dirt, rock, sand, and so on) that still stitch edge to edge. Drop one square PNG; the tile size is read from the picture. The tile must be at least 8 x 8 px. Pick the variant count (3 to 6, default 4).

### How variants keep the edges, and why

Every variant keeps the **outer 2 pixel ring** of the original tile exactly: the left column, right column, top row and bottom row (and the next pixel in from them) are copied byte for byte from the original. Only the inner area changes. Small clump or spot shapes (rounded patches 2 to 8 px across) are picked from one inner spot of the tile and copied to another inner spot, staying inside the ring. Each variant gets 4 to 6 clumps, chosen from a fixed seed made from the tile pixels, so the same tile and count always give the same variants. Retries make sure each variant changes a clear part of the inner area and differs from the other variants.

Because every variant has the same left, right, top and bottom edge pixels as the original, the join of any variant's right edge to any other variant's left edge is the same pair of pixel columns as the original tile's own wrap join. The same is true for the top and bottom edges. So any variant stitches to any other variant with no seam, exactly as well as the original tile stitches to itself.

We picked interior clumps instead of shifting the whole inner area. Copying clumps leaves the original pixels next to the edge ring in place, so no new seam appears just inside the border, and the result looks like new blade clumps or spots rather than a moved copy of the same texture. It also works for dirt, rock and sand because it copies the tile's own texture.

Pixels are only copied, never blended or recoloured, so the palette does not change. No blur and no colour shift is used. Transparent pixels in the inner area may move with a copied clump, but the edge ring alpha stays the same as the original.

### Previews and downloads

- **Original** and **Variants**: the dropped tile and each variant at 32 px preview size (the canvas keeps the real tile pixel size).
- **Tiled test preview**: a 6 by 4 grid built from the variants at random. To make repeats less obvious, a cell does not pick the same variant as its left or top neighbour when another choice exists.
- **Download sheet PNG**: saves `pixelsmith-tiles-<size>px-x<count>.png`, for example `pixelsmith-tiles-32px-x4.png`. All variants sit in one row, each `<size> x <size>` px; the sheet is `<size * count> x <size>` px. It has no original tile in the sheet, only the variants. The name gives the tile size and count so it is clear when it is dropped into a tileset.
- **Download JSON**: saves the matching `pixelsmith-tiles-<size>px-x<count>.json` with `tileSize`, `count`, `columns`, `rows`, `width` and `height`. `count` is the number of variants in the sheet.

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

Run the map box edit test:

    node tests/mapedit.test.js

It uses a small hand built 6 x 5 map and checks the rotate and flip moves, the 3 x 2 to 2 x 3 box shape, the edge refusal, undo/redo snapshots, and the Tiled flip flags in the exported zip. It also checks that the Ground and Paths layers stay the same.

Run the photo map test:

    node tests/photomap.test.js

It builds a tiny hand-made photo (flat green left half, blue right half) and a small tileset. It checks the picked tiles match the halves, the cell count from a given width (1600 x 960 at 32 px and 50 cells wide makes 50 x 30), ground-only layers, the blend pass edge tiles, that mostly clear prop tiles stay off flat ground, and that seeds with jitter give different tile choices.

Run the sheet recolour test:

    node tests/recolor.test.js

It uses small hand built pixel sheets and checks the palette image colour reader, the plain nearest colour map (including alpha kept and transparent pixels kept clear), and the ramp map with same-size, different-size and neutral ramps.

Run the outline test:

    node tests/outline.test.js

It uses small hand built sheets and checks the outside and inside outline, the partly see-through strength, holes next to the shape, the frame border rule (shape cut off and shape not cut off), a shape filling the frame, and two frames staying separate.

Run the photo / sketch to sprite test:

    node tests/spriteconvert.test.js

It uses small hand built pictures and the saved `tests/fixtures/brick-doorway.png` photo. It checks the block shrink and palette snap (green left half, blue right half), the height from the picture shape, the width limits, the sketch transparent background and darkest palette line colour, the background remover (exact and near colour, subject kept), the contrast slider, the outline option, the photo palette extraction, and a brick doorway picture (red brick wall with a brown door) that must come out mostly red and brown with no purple, plus crop, the door crop, and the keep edges blur. It also checks the saved 1200 x 1600 brick doorway at 32 wide: True colours keeps 927 colours, its door, wall and step colours match the photo block averages within 10 RGB distance, and the PNG export keeps all 927 colours; the Photo palette option still gives a 16 colour sprite that uses only its palette and has zero purple pixels.

Run the Cut & Pack test:

    node tests/sheetcut.test.js

It uses small hand built sheets and checks the piece finder (separate blocks, a shape with a missing corner, diagonal pixels joining into one piece, semi-transparent pixels), trimming, the grid layout (auto and set cell size, padding, gap, columns, sheet size), the row and biggest-first orders, skipping pieces that are too big without resizing, and the JSON piece list.

Run the Tile Maker test:

    node tests/tilemaker.test.js

It uses a hand built 32 x 32 grass-like tile and a dirt-like tile. It checks counts 3 to 6, the sheet row layout and JSON, that every variant keeps the edge ring, that every left/right and top/bottom join between any two variants matches the original tile's own wrap join, that no new colour or alpha value appears, that each variant differs clearly from the original and from the other variants, and that bad counts and too-small tiles are refused.

Run the animation preview test:

    node tests/spriteanim.test.js

It checks the frame order for all frames and for a selected frame row (row edges, several selected frames, no selection and bad selection fallback), frame rectangles from a frame grid, and picking the frame under a sheet pixel, including the edges and round-trips for every frame.

Run the drop shadow test:

    node tests/shadow.test.js

It uses a small hand built sprite with a top arm and a bottom foot. It checks the squashed shadow shape (quarter height), the offset below the feet, the colour and transparency, the 1 px and 2 px soft edges, that no sprite pixel is painted over, that only empty pixels change, clipping at the frame bottom, room below the frame, a 2-row sheet where the shadow must not bleed into the next frame row, an empty frame and offset 0.

Run the command line test:

    node tests/cli.test.js

It builds a small tileset, runs `cli.js sort` and `cli.js map`, opens the zips, and checks the `.tmx` layer names and tile counts. It also checks that bad options and missing files fail.

## Files

- `index.html` - the page.
- `styles.css` - the look.
- `tilesort.js` - the tile sorter, label boxes and tile size detection (no page code, so it can be tested alone).
- `mapgen.js` - the seeded map generator (no page code, so it can be tested alone).
- `photomap.js` - photo to map core: cell grid from the photo shape, main colour scoring, prop/edge limits, seeded jitter, the blended edge pass and the Edge ring reader and pattern pass (no page code, so it can be tested alone).
- `tests/photomap.test.js` - Node test for the photo to map core.
- `maptiles.js` - picks the tile for every map cell, with edge and corner blending (no page code, so it can be tested alone).
- `mapedit.js` - box rotate and flip on a map, with tile turn codes and Tiled flip bits (no page code, so it can be tested alone).
- `tileexport.js` - Tiled export: `.tmx`, `.tsx` and `.zip` writer, with Tiled flip flags for turned tiles. No DOM, runs in Node too.
- `spritecore.js` - sprite pixel tools: copy/stamp/save/restore rectangles, frame flip, palette image colour reading, nearest and ramp recolour, 1 pixel outline, soft drop shadow, and the PNG writer. No DOM, runs in Node too.
- `spriteconvert.js` - photo / sketch to pixel sprite core: crop, photo palette extraction (median cut), keep edges blur, block shrink, palette snap, sketch transparent background, contrast, background remover, outline hook and built-in palette (no page code, so it can be tested alone).
- `spriteui.js` - Sprite tab: load sheet, frame grid, selection, copy/paste, nudge, undo, preview strip, PNG export, palette load and sheet recolour, 1 pixel outline, soft drop shadow, animation preview panel, and the Photo to sprite panel.
- `spriteanim.js` - animation preview core: frame rectangles, frame pick from a grid, and frame order for all frames or the selected frame row. No DOM, runs in Node too.
- `sheetcut.js` - Cut & Pack core: piece finder, PNG trimming, grid packer, skip list and JSON index. No DOM, runs in Node too.
- `sheetcutui.js` - Cut & Pack tab: drop zones, file reading, grid settings, piece count and warnings, preview, PNG and JSON downloads.
- `tilemaker.js` - Tile Maker core: keeps the outer 2 px ring, copies inner clumps into variants, builds the row sheet and JSON. No DOM, runs in Node too.
- `tilemakerui.js` - Tile Maker tab: tile drop, count choice, original and variant previews, 6 x 4 random tiled preview, PNG and JSON downloads.
- `app.js` - tabs, file load, tile grid, map controls and drawing, brush and box select with rotate/flip/undo/redo, export button and download, sort panel.
- `cli.js` - command line tool (Node only): `sort` and `map` commands, uses the core files.
- `tests/tilesort.test.js` - Node test for the tile sorter and label boxes.
- `tests/maptiles.test.js` - Node test for the map tile chooser.
- `tests/cli.test.js` - Node test for the command line tool.
- `tests/flip.test.js` - Node test for the frame flip (left-right, up-down, clipping).
- `tests/mapedit.test.js` - Node test for map box rotate and flip and Tiled flip flags.
- `tests/recolor.test.js` - Node test for the sheet nearest-colour and ramp recolour.
- `tests/outline.test.js` - Node test for the 1 pixel outside and inside sprite outline.
- `tests/spriteconvert.test.js` - Node test for the photo / sketch to pixel sprite shrink, palette snap, sketch background, background remover, contrast and outline.
- `tests/sheetcut.test.js` - Node test for the Cut & Pack piece finder and grid layout.
- `tests/tilemaker.test.js` - Node test for the Tile Maker edge rule, count, palette and variant differences.
- `tests/spriteanim.test.js` - Node test for the animation preview frame order and frame pick from a grid.
- `tests/shadow.test.js` - Node test for the sprite drop shadow shape, squash, offset, transparency, no paint over the sprite and frame clip.
- `README.md` - this file.
