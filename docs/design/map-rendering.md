# Map rendering

**Status:** implemented for Phase 1 (steps 2–7). Code: `client/src/map/`, `client/src/ui/`,
`client/src/app.ts`. Data contract: [map-format.md](map-format.md).

## Goal

Clean and legible from far away (country colors, thick country borders, big country names),
more detailed up close (state and province borders, state names, victory points), at 60 fps,
with an ownership repaint under 5 ms. Desktop only.

## Structure

| File               | Role                                                                            |
| ------------------ | ------------------------------------------------------------------------------- |
| `boot/load.ts`     | Picks bundled mods, loads and checks content, decodes the PNG, builds the model |
| `game/world.ts`    | `MapWorld`: read-only view of ownership, cores, VPs, state adjacency (adapter)  |
| `game/describe.ts` | Plain-data summaries for the tooltip and state panel                            |
| `map/renderer.ts`  | WebGL2: textures, uniforms, one draw call                                       |
| `map/shaders.ts`   | GLSL fill, water and border logic                                               |
| `map/lookup.ts`    | Per-province lookup tables (colors, info)                                       |
| `map/map-modes.ts` | Map modes: paint functions and border styles                                    |
| `map/coast.ts`     | Coast distance field (static)                                                   |
| `map/camera.ts`    | Pure camera math; `camera-controls.ts` maps input onto it                       |
| `map/labels.ts`    | Pure label placement; `label-layer.ts` draws on a 2D canvas overlay             |
| `ui/*.ts`          | Top bar, tooltip, state panel, status bar, loading and error screens            |
| `app.ts`           | Wires everything together; render loop                                          |

The renderer never sees countries or rules: it gets the province bitmap once and two small
per-province tables whenever they change. Pure modules (camera, labels, lookup, map modes,
world, describe, coast) have node:test tests in `client/test/`.

Which map is used: if the merged core content defines `defines.map`, the core map is used;
otherwise the client loads core + `content/samples/sample-map` (a synthetic 768×512 map made by
`tools/make-sample-map.ts`) and shows a "Sample map" badge.

## Textures

| Unit | Texture   | Format     | Size                | Filter  | Updated                  |
| ---- | --------- | ---------- | ------------------- | ------- | ------------------------ |
| 0    | province  | `R16UI`    | map width × height  | nearest | never (load)             |
| 1    | color LUT | `RGBA8`    | 256 × ceil(n / 256) | nearest | map mode or owner change |
| 2    | info LUT  | `RGBA16UI` | 256 × ceil(n / 256) | nearest | owner change             |
| 3    | coast     | `RG8`      | map width × height  | linear  | never (load)             |

Province index `i` lives at texel `(i % 256, i / 256)` of a lookup table. The info table holds
`owner + 1, state + 1, kind, terrain` per province, which is what the shader needs to classify
borders. An ownership change rewrites both lookup tables with `texSubImage2D` (a few KB); the
bitmap is never re-uploaded. Measured in the sample map: ~0.1–0.5 ms per repaint (country label
re-placement adds ~2 ms and runs after the repaint).

At startup `checkWebGl` verifies WebGL2 and that `MAX_TEXTURE_SIZE` covers the map
(3072×3160 for the real map); otherwise a clear error screen replaces the map.

## Fragment shader

A single full-screen triangle. Each fragment converts its screen position to a map position
`p`, finds its province and colors it.

**Fill.** `colorLUT[province]`. Water (kind ≠ land) gets a depth gradient from the coast field
(lighter shelf near shores, deep blue offshore) and a faint 5° graticule. Hover and selection
tint come from uniforms (`uHoverProvince`, `uHoverState`, `uSelectedState`), so hovering costs
no texture upload.

**Border classes.** For a neighboring province `s` of the fragment's province `c`:

| Case                              | Class        | Look                                     |
| --------------------------------- | ------------ | ---------------------------------------- |
| land vs. water                    | coast        | dark blue-grey line                      |
| water vs. water                   | sea province | faint light line, only when zoomed in    |
| land, different owner             | country      | thick near-black line                    |
| land, same owner, different state | state        | medium darkened line, fades in with zoom |
| land, same state                  | province     | faint line, only when zoomed in          |
| in/out of selected state          | selection    | gold outline                             |

**Finding borders (zoomed out or medium).** The shader computes, per class, the distance in
device pixels from `p` to the nearest texel of a different province: the 3×3 texel
neighborhood (exact distance to each texel box) plus 8 directions × 3 radii of samples out to
the widest line, which catches borders more than a texel away when one screen pixel covers
several texels. A line of half-width `w` is drawn with coverage
`1 - smoothstep(w - 0.5, w + 0.5, d)`: anti-aliased, with a constant screen width at any zoom.

**Smooth borders (zoomed in).** Once every line fits in half a texel (zoom ≳ 2 × line
width), the shader switches (with a short crossfade) to smooth borders: for each class it
builds a bilinear field over the four nearest texel centers (1 = same as the dominant
province, 0 = different) and draws the line at the 0.5 level set, using distance
`(f − 0.5) / |∇f|`. The fill uses the same dominant province, so fill and lines agree and
pixel staircases become diagonal cuts, like marching squares.

**Line widths and fading** (`map-modes.ts` → `BorderStyle`, CSS px, scaled by
`devicePixelRatio`): country 1.25, state 0.6, province 0.5, coast 0.75. Lines grow up to 1.6×
when zoomed far in. Province lines fade in when a typical province is 16–34 screen px wide;
state lines go from 35% to full opacity as a typical state grows from 24 to 70 px. Thresholds
are relative to the map's own province and state sizes, so they work for the sample and the
real map alike.

## Map modes

| Key | Mode      | Colors                                                               |
| --- | --------- | -------------------------------------------------------------------- |
| 1   | Political | Owner country color (pulled 12% toward a paper tone)                 |
| 2   | Terrain   | Terrain color from `terrain.yaml`                                    |
| 3   | States    | Greedy graph coloring over state adjacency with 10 muted colors      |
| 4   | Supply    | Placeholder: hops from the owner's capital through its own territory |

Water uses the same sea and lake colors in every mode.

**Adding a map mode:** write `paint(world, out)` that fills 4 bytes per province, then add an
entry to `MAP_MODES` in `client/src/map/map-modes.ts` with `id`, `name`, `hotkey`, a
`BorderStyle` and a `hoverScope` (`state` or `province`). The top bar button and hotkey appear
automatically. If the mode reads live game data, call `setMode` again when that data changes
(it repaints only the lookup table).

## Labels

Placement (`labels.ts`) rasterizes provinces onto a coarse grid (≤ 640 cells on the long side).
For a region it computes a chamfer distance transform (distance to the region edge), the
principal axes of its cells (gentle rotation up to ±26° for elongated shapes, none for
compact ones), picks the most "inner" cell nudged toward the center of mass, and measures the
chord along the axis and across it. Font size is the smaller of chord-limited
(`0.82 × chord / text width in em`, measured with the real font) and thickness-limited
(`0.6 × thickness`).

- **Country names:** on each country's largest contiguous region (components over province
  adjacency, so exclaves and islands do not pull the label off), uppercase serif, letter-spaced.
  Hidden below 9 px; faded when state names take over; gone up close when provinces are huge.
  Recomputed after ownership changes (~2 ms on the sample map).
- **State names:** placed once at load; shown when a typical state label would be ≥ 20 px;
  greedy overlap culling against VP markers and prominent country names.
- **Victory points:** dots sized by value, squares for capitals (≥ 20 VP); numbers appear
  further in.

Straight (rotated) labels only; curved labels are a later polish item.

## Camera and input

`camera.ts` is pure: `zoom` is screen px per map px, the center is a map point. Zoom is
limited to [0.9 × fit, 32×]; the map cannot leave the view beyond a 48 px margin and does not
wrap. Input: drag (any button) to pan, wheel zooms smoothly toward the cursor, WASD/arrows pan,
`+`/`-` zoom, edge scrolling toggleable in the top bar (saved in `localStorage`). Left click
selects a state, right click or Esc deselects. Keys 1–4 switch map modes.

## Performance

- Rendering happens only when dirty (input, hover change, animation); idle costs nothing.
- One draw call per frame; the border search is ~25 province fetches per fragment (plus info
  fetches only where provinces differ).
- Repaint = lookup-table rewrite; label placement is the only CPU-heavy part of an
  ownership change and does not block the repaint.
- Load: content (sync), PNG decode via `createImageBitmap` with `colorSpaceConversion: 'none'`
  and `premultiplyAlpha: 'none'` (colors exact), `buildMapModel`, coast field
  (two-pass chamfer), texture upload. The loading screen reports each step.

## Integration with the simulation (Phase 2)

`MapWorld` is the adapter boundary. The worker's `owner: Uint16Array` (engine country index
per province, 0 = nobody, indices into the engine's `countryTags`) is applied with
`applyEngineOwners(world, owner, countryTags)` or, from outside, `AppHandle.applyOwners`,
which repaints only if something changed. Controller (occupation) is not drawn yet.

## Development without Vite

`node tools/dev-harness.ts serve|shots` bundles the client with esbuild (emulating
`import.meta.glob`), serves it and takes Playwright screenshots (`window.__warroom` exposes test
hooks: `setCamera`, `setMode`, `selectState`, `transferState`, `applyOwners`, `stats`).

## Tests

`client/test/camera.test.ts` (round trips, zoom-at-cursor, limits, no wrap, edge scroll),
`client/test/map-logic.test.ts` (lookup tables, map modes, state coloring, components, label
placement on the largest region, coast field, describe, engine owner adapter),
`tools/test/sample-map.test.ts` (sample loads with zero errors; committed files match the
generator).
