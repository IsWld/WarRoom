# Map generator (`tools/mapgen`)

**Status:** Phase 1, step 1. Produces the files described in [map-format.md](map-format.md)
for the core mod from public-domain Natural Earth data.

## Running it

```sh
git clone --depth 1 https://github.com/martynafford/natural-earth-geojson /tmp/ne
npm run map:generate -- /tmp/ne                     # writes into content/core
node tools/mapgen/main.ts /tmp/ne --out <mod> --preview <dir>
```

The Natural Earth folder must contain `10m/physical` and `10m/cultural`. A run takes about
20 seconds and prints progress. `--preview <dir>` also writes `political.png`,
`terrain.png`, downscaled versions of both and `states.txt` (every state with the admin
units it was built from, for tuning names). The source data is not committed.

Outputs (all overwritten):

| File                             | Content                                         |
| -------------------------------- | ----------------------------------------------- |
| `content/core/map/provinces.png` | 3072×3160 RGB province bitmap, no color chunks  |
| `content/core/map/provinces.csv` | id, color, kind, terrain, state                 |
| `content/core/map/states.yaml`   | states with provinces and victory points        |
| `content/core/common/map.yaml`   | `defines.map` (size and projection)             |
| `content/core/history/1936.yaml` | the `1936` setup: owner and cores of each state |

The generator is deterministic: the same input files give byte-identical output (seeded
`engine/src/rng.ts`, integer-hash noise, stable iteration order). The two generated YAML
files are listed in `.prettierignore` so the compact layout survives formatting.

## Current result

300 states, 1,481 land provinces, 476 sea provinces, 84 lake provinces (2,041 in total), 34
owners. Land terrain: 755 plains, 320 forest, 205 mountains, 122 hills, 54 desert, 17 urban,
8 marsh. `node tools/validate-content.ts content/core` reports no errors and no warnings.

![1936 political preview](../screenshots/map-1936-political.png)

## Pipeline

Everything is done on rasters in the map projection (`engine/src/map/projection.ts`):
polygons are projected and scanline-filled (even-odd, so holes and multipolygons work) into
typed arrays, and all later steps work on pixels.

1. **Land and water** (`generate.ts`). `ne_10m_land` is filled; the Bosporus, closed at this
   resolution, is carved as a 2-pixel channel so the Black Sea connects to the Mediterranean.
   Islands under 40 px become water. `ne_10m_lakes` areas of at least 200 px become lakes,
   smaller ones stay land. Water bodies are then classified: the Caspian (identified by
   position) is a lake; water touching the map edge (≥100 px) or bigger than 20,000 px is sea;
   other enclosed water is a lake if ≥100 px, otherwise land. Islands under 40 px are removed
   again once lakes are cut out (islands in lakes, cut-up spits).
2. **Admin-1 raster.** Every `ne_10m_admin_1_states_provinces` feature is filled with its
   index. Land pixels without a unit take the nearest unit (breadth-first fill).
3. **1936 owners** (`history1936.ts`). Each pixel's owner starts from its modern country
   (`COUNTRY_OWNER`), then `OWNER_OVERRIDES` are applied in order. An override selects admin-1
   units by name, a hand-drawn lon/lat polygon, or both, and only acts inside the listed
   modern countries.
4. **States** (`states-config.ts`). Units are admin-1 features (or groups of them: by
   Natural Earth `region` for France, the UK, Italy, Spain, Hungary and others; one unit per
   country for microstates, Cyprus, Palestine, Transjordan, Moldova), split by 1936 owner and
   into connected pieces, so no unit straddles a 1936 border. Then, smallest first, units below
   `STATE_MIN × STATE_MIN_FACTOR[country]` merge into the same-owner neighbor with the best
   ratio of shared border to size (same modern country preferred). Islands without a neighbor
   stay separate if not tiny, otherwise join the nearest unit of the same owner and country.
   `MERGE_INTO` forces cities into their region first (Moscow, Kiev, Vienna...), `KEEP` keeps
   important small units (Berlin, London, Danzig, Saarland, Memel, Gibraltar, Malta, Istanbul,
   Madrid, Île-de-France...). Units above `STATE_MAX` are split into compact parts named by
   compass direction. Kept units smaller than a province (Gibraltar) grow into their
   neighbors to 40 px. Small detached state fragments that touch another state join it.
   Names come from `NAMES`, keyed by the largest admin unit in the state; states that end up
   with the same name get a compass prefix.
5. **Land provinces.** Each state gets `round(area / target)` provinces (1–16), where the
   target is 3,900 px, larger for desert states and in the far north. Each connected piece of
   the state gets a share. Seeds are placed at random (seeded), then three Lloyd steps; cells
   are geodesic Voronoi cells grown inside the state with a noise-modulated step cost, which
   gives irregular borders that never jump across water or into another state.
6. **Sea provinces.** Seeds come from variable-radius dart throwing: 56 px apart at the
   coast, growing to 175 px 220 px out to sea. Cells are geodesic within the water, with a
   weighted Lloyd relaxation (weight 1/r²) so coastal cells stay small. Lakes are one province
   each; lakes over 30,000 px (the Caspian) are split.
7. **Repair.** `fixConnectivity` makes every province one 4-connected area (stray pieces join
   the same-group neighbor with the longest border); `mergeSmall` folds provinces under 40 px
   into a neighbor of the same state (or water body).
8. **Terrain** (`terrain-config.ts`). Per-pixel masks, then a per-province decision by share:
   urban ≥ 30% → urban; mountains ≥ 45% → mountains; desert ≥ 50% → desert; marsh ≥ 40% →
   marsh; mountains + hills ≥ 45% → hills; forest ≥ 50% → forest; else plains. Masks:
   - mountains: Natural Earth `Range/mtn` regions, glaciers, and hand-drawn polygons where
     Natural Earth's are broken or missing (Greater Caucasus, Taurus, Armenian Highlands,
     Rhodopes, Pindus, Scottish Highlands, Corsica, Dinaric Alps, Macedonian highlands,
     Sistema Central and Ibérico);
   - hills: a 10 px ring around mountains, some `Range/mtn` regions reclassified (Harz,
     Erzgebirge, Sudetes, Vosges, Jura, Massif Central...), and polygons (Pennines, Anatolian
     and Iranian plateaus, Bosnian-Serbian uplands);
   - desert: `Desert` regions plus a latitude rule per country (`ARID_COUNTRIES`), except the
     Nile Delta and Mesopotamia;
   - marsh: wetlands and deltas plus Polesia and the Mesopotamian marshes;
   - forest: latitude bands for Finland, Sweden, Norway and Russia (`FOREST_LATITUDES`) plus
     polygons (Ardennes, Black Forest, Bohemian and Thuringian forests, Landes, Masuria,
     Smolensk-Bryansk, Vitebsk-Pskov, Estonia, Carpathian foothills);
   - urban: `ne_10m_urban_areas`.
9. **Ids, colors, victory points.** Land provinces are numbered by state (states ordered by
   owner as in `countries.yaml`, then north to south), then sea, then lakes. Colors are unique
   random RGB from a fixed seed, never near-black. Each 1936 capital (`CAPITALS`) gets 10–50
   victory points; every state's most populous `ne_10m_populated_places` place gets 5 (≥1 M),
   3 (≥300 k) or 1. Cores are the owner plus `CORE_RULES` (Danzig: GER and POL; Wilno: LIT;
   Ruthenia: HUN).

## Tuning

Change the config modules and rerun; nothing is edited by hand in the outputs:

- borders: `OWNER_OVERRIDES`, cores: `CORE_RULES`, capitals: `CAPITALS` (`history1936.ts`);
- state sizes, grouping, kept units, names: `states-config.ts`;
- terrain: `terrain-config.ts`;
- province density and sea spacing: constants at the top of `generate.ts`.

## Known inaccuracies

The map is a playable approximation, not a historical atlas.

- **Borders are modern admin-1 lines plus hand-drawn polygons.** The 1937 German-Polish
  border, East Prussia, Danzig, the Riga-treaty line in Belarus, the Wilno region, Budjak,
  Transnistria, the Julian March, Zara, Tende, the Dodecanese, the Spanish Moroccan zone,
  Karelia, Salla, Petsamo, Petseri, Ivangorod and Abrene are drawn from town positions and are
  good to a few kilometres at best. Other 1936 borders are taken as modern ones (for example
  small Hungarian-Czechoslovak, Yugoslav-Italian island and Baltic details).
- **Tangier** is part of Spanish Morocco (it was an international zone). **Andorra** is
  Spanish, **Monaco** French, **Liechtenstein** Swiss, **San Marino** and the **Vatican**
  Italian, the **Faroes** Danish, **Åland** Finnish. **Yemen, Oman, Qatar, Bahrain and the
  Trucial States** are outside the map (south of 30°N), as are Aden and most of Arabia;
  Saudi Arabia appears only as a northern strip.
- **Iraq and Persia** extend only to the map edge (50°E, 30°N); Kuwait is a sliver.
- **State composition is automatic.** States are merged from modern units by size, so some
  are odd historically (for example Bohemia is split north/south rather than into
  Bohemia/Moravia, Lesser Poland and Polish Upper Silesia form one state named Kraków,
  Yugoslav states follow modern counties). Names are English or common historical names
  chosen per state, not the 1936 administrative names in every case.
- **Terrain is heuristic.** There is no elevation or land-cover data; mountain extents come
  from coarse named regions and polygons, forests from latitude and a few polygons, so many
  forested or hilly areas in central and southern Europe are plains. Marsh is limited to
  Polesia, deltas and southern Iraq.
- **Small islands under ~80 km² are dropped** (they become sea), including Guernsey, many
  Greek islands and Heligoland. Gibraltar is enlarged to 40 px so it can be a province.
- **Straits:** only the Bosporus is carved; the Dardanelles, Øresund, Kerch and Gibraltar are
  open at this resolution. No province has a strait crossing yet.
- **Victory points** use modern populations, not 1936 ones; there is no `manpower` yet.
- **Projection:** a single equirectangular map with a 50° standard parallel, so the far
  north is stretched east–west and North Africa is squeezed.
