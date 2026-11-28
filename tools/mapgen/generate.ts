/**
 * The generator pipeline. Reads Natural Earth GeoJSON, rasterizes it in the map projection
 * and produces provinces, states, terrain and 1936 ownership. Deterministic: the same input
 * files always give the same output (seeded RNG, no Math.random, stable iteration order).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { makeProjection } from '../../engine/src/map/projection.ts';
import { createRng, nextInt, type RngState } from '../../engine/src/rng.ts';
import { uniqueColors, valueNoise } from './colors.ts';
import {
  geometryPolygons,
  projectPolygon,
  projectRing,
  readFeatures,
  type Bounds,
  type Feature,
  type LonLat,
} from './geo.ts';
import { CAPITALS, CORE_RULES, COUNTRY_OWNER, OWNER_OVERRIDES } from './history1936.ts';
import {
  fixConnectivity,
  geodesicVoronoi,
  lloydSeeds,
  makeScratch,
  mergeSmall,
  randomSeeds,
  type PartitionScratch,
} from './partition.ts';
import { components, distanceTo, fillPolygon, nearestFill, rasterizeSpans } from './raster.ts';
import {
  GROUP_ALIAS,
  GROUPING,
  KEEP,
  MERGE_INTO,
  NAMES,
  STATE_MAX,
  STATE_MIN,
  STATE_MIN_FACTOR,
} from './states-config.ts';
import {
  ARID_COUNTRIES,
  FOREST_LATITUDES,
  NOT_DESERT,
  POLYGONS,
  REGION_BY_CLASS,
  REGION_BY_NAME,
  SHARES,
  type TerrainClass,
} from './terrain-config.ts';

export const MAP_DEFINES = {
  image: 'map/provinces.png',
  width: 3072,
  height: 3160,
  projection: 'equirectangular',
  standard_parallel: 50,
  lon_min: -12,
  lon_max: 50,
  lat_max: 71,
} as const;

const SEED = 1936;
/** Land islands smaller than this (pixels) become water. */
const ISLAND_MIN = 40;
/** Natural Earth lakes at least this big become lake provinces; smaller ones are land. */
const LAKE_MIN = 200;
/** Enclosed water not in the lake layer: at least this big → lake, smaller → land. */
const ENCLOSED_WATER_MIN = 100;
/** Water bodies this big are sea even if enclosed (the Black Sea at this resolution). */
const SEA_MIN = 20000;
/** State fragments smaller than this that touch another state join that state. */
const STATE_FRAGMENT_MIN = 150;
/** Target land province size in pixels before terrain and latitude adjustments. */
const PROVINCE_TARGET = 3900;
const PROVINCES_PER_STATE_MAX = 16;
const PROVINCE_MIN = 40;
/** Sea seeds: spacing near the coast and in open water, and the distance over which it grows. */
const SEA_R_NEAR = 56;
const SEA_R_FAR = 175;
const SEA_R_DIST = 220;
/** Lakes larger than this are split into several lake provinces. */
const LAKE_SPLIT = 30000;
/** Narrow straits that are closed at this resolution, carved as 2-pixel water channels. */
const STRAITS: readonly (readonly LonLat[])[] = [
  [
    [28.99, 41.0],
    [29.03, 41.07],
    [29.06, 41.12],
    [29.1, 41.2],
    [29.13, 41.25],
  ],
];

export const KIND_LAND = 0;
export const KIND_SEA = 1;
export const KIND_LAKE = 2;

export interface ProvinceOut {
  id: number;
  color: number;
  kind: 'land' | 'sea' | 'lake';
  terrain: string;
  state: string;
}

export interface StateOut {
  id: string;
  name: string;
  owner: string;
  cores: string[];
  provinces: number[];
  victoryPoints: Map<number, number>;
  /** Name key of the largest admin unit in the state (for tuning NAMES). */
  source: string;
}

export interface GeneratedMap {
  width: number;
  height: number;
  /** Index into `provinces` for every pixel. */
  pixelProvince: Int32Array;
  provinces: ProvinceOut[];
  states: StateOut[];
  countryColors: Map<string, [number, number, number]>;
}

interface AdminUnit {
  adm0: string;
  group: string;
  name: string;
  region: string;
  admin: string;
}

interface Unit {
  key: string;
  group: string;
  owner: string;
  /** Pixel counts per name key (for naming by the largest part). */
  parts: Map<string, number>;
  area: number;
  sx: number;
  sy: number;
}

type Log = (msg: string) => void;

export function generateMap(neDir: string, coreDir: string, log: Log): GeneratedMap {
  const W = MAP_DEFINES.width;
  const H = MAP_DEFINES.height;
  const N = W * H;
  const proj = makeProjection(MAP_DEFINES);
  const bounds: Bounds = {
    lonMin: MAP_DEFINES.lon_min,
    lonMax: MAP_DEFINES.lon_max,
    latMin: proj.latMin,
    latMax: MAP_DEFINES.lat_max,
  };
  const physical = (f: string) => join(neDir, '10m', 'physical', f);
  const cultural = (f: string) => join(neDir, '10m', 'cultural', f);
  const rng = createRng(SEED);
  const lonOf = (p: number) => proj.toLonLat((p % W) + 0.5, Math.floor(p / W) + 0.5)[0];
  const latOf = (p: number) => proj.toLonLat((p % W) + 0.5, Math.floor(p / W) + 0.5)[1];

  const countries = (
    parse(readFileSync(join(coreDir, 'common', 'countries.yaml'), 'utf8')) as {
      countries: { id: string; color: [number, number, number] }[];
    }
  ).countries;
  const tags = countries.map((c) => c.id);
  const tagIndex = new Map(tags.map((t, i) => [t, i]));
  const countryColors = new Map(countries.map((c) => [c.id, c.color]));
  for (const tag of new Set([
    ...Object.values(COUNTRY_OWNER),
    ...OWNER_OVERRIDES.map((o) => o.owner),
  ])) {
    if (!tagIndex.has(tag)) throw new Error(`Owner tag ${tag} is not in countries.yaml`);
  }

  const fillFeatures = (features: Feature[], target: Int32Array | Uint8Array, value = 1) => {
    for (const f of features) {
      for (const poly of geometryPolygons(f.geometry)) {
        const rings = projectPolygon(poly, proj, bounds);
        if (rings) fillPolygon(target, W, H, rings, value);
      }
    }
  };
  const lonLatSpans = (polygon: readonly LonLat[], visit: (p: number) => void) => {
    const ring = projectRing(polygon, proj);
    rasterizeSpans([ring], W, H, (y, x0, x1) => {
      for (let x = x0; x <= x1; x++) visit(y * W + x);
    });
  };

  // ---------------------------------------------------------------- land, lakes and sea
  log('Rasterizing land');
  const land = new Uint8Array(N);
  fillFeatures(readFeatures(physical('ne_10m_land.json')), land);
  for (const line of STRAITS)
    carveLine(
      land,
      W,
      line.map(([lo, la]) => proj.toPixel(lo, la)),
    );

  {
    const c = components(Int32Array.from(land), W, H, -99);
    let removed = 0;
    for (let p = 0; p < N; p++) {
      const k = c.comp[p]!;
      if (c.value[k] === 1 && c.size[k]! < ISLAND_MIN) {
        land[p] = 0;
        removed++;
      }
    }
    log(`  removed ${removed} pixels of islands smaller than ${ISLAND_MIN} px`);
  }

  const kind = new Uint8Array(N); // KIND_LAND = 0
  {
    const lakes = new Int32Array(N);
    fillFeatures(readFeatures(physical('ne_10m_lakes.json')), lakes);
    for (let p = 0; p < N; p++) if (!land[p]) lakes[p] = 0;
    const c = components(lakes, W, H, 0);
    for (let p = 0; p < N; p++) {
      const k = c.comp[p]!;
      if (k >= 0 && c.size[k]! >= LAKE_MIN) kind[p] = KIND_LAKE;
    }
  }
  {
    const water = new Int32Array(N);
    for (let p = 0; p < N; p++) water[p] = !land[p] ? 1 : 0;
    const c = components(water, W, H, 0);
    const edge = new Uint8Array(c.count);
    for (let x = 0; x < W; x++) {
      for (const p of [x, (H - 1) * W + x]) if (c.comp[p]! >= 0) edge[c.comp[p]!] = 1;
    }
    for (let y = 0; y < H; y++) {
      for (const p of [y * W, y * W + W - 1]) if (c.comp[p]! >= 0) edge[c.comp[p]!] = 1;
    }
    const cls = new Uint8Array(c.count);
    let lakeCount = 0;
    for (let k = 0; k < c.count; k++) {
      const p = c.first[k]!;
      const lon = lonOf(p);
      const lat = latOf(p);
      const caspian = lon > 46 && lat > 36 && lat < 47.8 && c.size[k]! > 1000;
      if (caspian) cls[k] = KIND_LAKE;
      else if ((edge[k] && c.size[k]! >= ENCLOSED_WATER_MIN) || c.size[k]! >= SEA_MIN)
        cls[k] = KIND_SEA;
      else if (c.size[k]! >= ENCLOSED_WATER_MIN) cls[k] = KIND_LAKE;
      else cls[k] = KIND_LAND;
      if (cls[k] === KIND_LAKE) lakeCount++;
    }
    for (let p = 0; p < N; p++) {
      const k = c.comp[p]!;
      if (k < 0) continue;
      kind[p] = cls[k]!;
      if (cls[k] === KIND_LAND) land[p] = 1;
    }
    log(`  ${c.count} water bodies, ${lakeCount} of them enclosed lakes`);
  }
  {
    // Islands again, now that lakes are carved out (islands in lakes, cut-up spits).
    const vals = new Int32Array(N);
    for (let p = 0; p < N; p++) vals[p] = kind[p] === KIND_LAND ? 1 : 0;
    const c = components(vals, W, H, 0);
    const nearLake = new Uint8Array(c.count);
    for (let p = 0; p < N; p++) {
      const k = c.comp[p]!;
      if (k < 0 || c.size[k]! >= ISLAND_MIN) continue;
      const x = p % W;
      for (const q of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) {
        if (q >= 0 && q < N && kind[q] === KIND_LAKE) nearLake[k] = 1;
      }
    }
    let removed = 0;
    for (let p = 0; p < N; p++) {
      const k = c.comp[p]!;
      if (k < 0 || c.size[k]! >= ISLAND_MIN) continue;
      kind[p] = nearLake[k] ? KIND_LAKE : KIND_SEA;
      land[p] = 0;
      removed++;
    }
    log(`  removed ${removed} more pixels of small islands in lakes and lagoons`);
  }
  const isLand = (p: number) => kind[p] === KIND_LAND;

  // ---------------------------------------------------------------- admin-1 units
  log('Rasterizing admin-1 units');
  const adminFeatures = readFeatures(cultural('ne_10m_admin_1_states_provinces.json'));
  const admins: AdminUnit[] = [];
  const admin = new Int32Array(N).fill(-1);
  const countryName = new Map<string, string>();
  const unknown = new Set<string>();
  for (const f of adminFeatures) {
    const pr = f.properties;
    const adm0 = String(pr.adm0_a3);
    const polys = geometryPolygons(f.geometry)
      .map((poly) => projectPolygon(poly, proj, bounds))
      .filter((r) => r !== null);
    if (polys.length === 0) continue;
    if (!(adm0 in COUNTRY_OWNER)) {
      unknown.add(adm0);
      continue;
    }
    const idx = admins.length;
    const group = GROUP_ALIAS[adm0] ?? adm0;
    admins.push({
      adm0,
      group,
      name: String(pr.name ?? ''),
      region: String(pr.region ?? ''),
      admin: String(pr.admin ?? adm0),
    });
    if (adm0 === group && !countryName.has(group)) countryName.set(group, String(pr.admin));
    for (const rings of polys) fillPolygon(admin, W, H, rings, idx);
  }
  if (unknown.size > 0) log(`  ignored countries without a 1936 owner: ${[...unknown].join(' ')}`);
  {
    const landMask = new Uint8Array(N);
    for (let p = 0; p < N; p++) {
      if (isLand(p)) landMask[p] = 1;
      else admin[p] = -1;
    }
    const missing = nearestFill(admin, W, H, landMask);
    if (missing > 0) throw new Error(`${missing} land pixels have no admin-1 unit`);
  }

  // ---------------------------------------------------------------- 1936 owners
  log('Applying 1936 ownership');
  const owner = new Uint8Array(N).fill(255);
  for (let p = 0; p < N; p++) {
    const a = admin[p]!;
    if (a >= 0) owner[p] = tagIndex.get(COUNTRY_OWNER[admins[a]!.adm0]!)!;
  }
  const matches = (
    p: number,
    adm0: readonly string[] | undefined,
    names: readonly string[] | undefined,
  ) => {
    const a = admin[p]!;
    if (a < 0) return false;
    const u = admins[a]!;
    if (adm0 && !adm0.includes(u.adm0)) return false;
    if (names && !names.includes(u.name)) return false;
    return true;
  };
  for (const rule of OWNER_OVERRIDES) {
    const t = tagIndex.get(rule.owner)!;
    let n = 0;
    const apply = (p: number) => {
      if (matches(p, rule.adm0, rule.names)) {
        owner[p] = t;
        n++;
      }
    };
    if (rule.polygon) lonLatSpans(rule.polygon, apply);
    else for (let p = 0; p < N; p++) apply(p);
    if (n === 0) throw new Error(`Owner override "${rule.note}" matched no pixels`);
  }

  // ---------------------------------------------------------------- terrain masks
  log('Building terrain masks');
  const terrainMask = buildTerrainMasks();

  // ---------------------------------------------------------------- units → states
  log('Building states');
  const unitOf = new Int32Array(N).fill(-1);
  const units: Unit[] = [];
  {
    const byKey = new Map<string, number>();
    for (let p = 0; p < N; p++) {
      const a = admin[p]!;
      if (a < 0) continue;
      const u = admins[a]!;
      const mode = GROUPING[u.group];
      const part = mode === 'country' ? '*' : mode === 'region' ? u.region || u.name : u.name;
      const tag = tags[owner[p]!]!;
      const key = `${u.group}:${part}@${tag}`;
      let idx = byKey.get(key);
      if (idx === undefined) {
        idx = units.length;
        byKey.set(key, idx);
        units.push({ key, group: u.group, owner: tag, parts: new Map(), area: 0, sx: 0, sy: 0 });
      }
      const unit = units[idx]!;
      unitOf[p] = idx;
      unit.area++;
      unit.sx += p % W;
      unit.sy += Math.floor(p / W);
      const nameKey = `${u.group}:${part}`;
      unit.parts.set(nameKey, (unit.parts.get(nameKey) ?? 0) + 1);
    }
  }
  {
    // One unit per connected piece, so islands and exclaves can find their own place.
    const keyUnits = units.splice(0, units.length);
    const c = components(unitOf, W, H, -1);
    for (let k = 0; k < c.count; k++) {
      const src = keyUnits[c.value[k]!]!;
      units.push({ ...src, parts: new Map(), area: 0, sx: 0, sy: 0 });
    }
    for (let p = 0; p < N; p++) {
      const k = c.comp[p]!;
      if (k < 0) continue;
      const unit = units[k]!;
      unitOf[p] = k;
      unit.area++;
      unit.sx += p % W;
      unit.sy += Math.floor(p / W);
      const top = largestPart(keyUnits[c.value[k]!]!.parts);
      unit.parts.set(top, (unit.parts.get(top) ?? 0) + 1);
    }
  }
  log(`  ${units.length} admin units after splitting by 1936 owner and into connected pieces`);

  const stateOf = mergeUnits();
  const stateInfo = describeStates();
  growTinyStates();
  splitLargeStates();
  fixStateFragments();
  log(`  ${stateInfo.length} states`);

  // ---------------------------------------------------------------- provinces
  const scratch = makeScratch(W, H);
  const noise = valueNoise(W, H, 40, SEED);
  const cost = new Uint8Array(N);
  for (let p = 0; p < N; p++) cost[p] = 4 + Math.min(4, Math.floor(noise[p]! * 5));
  const prov = new Int32Array(N).fill(-1);
  /** Group of each province: state index for land, -1 sea, -2 lake. */
  const provGroup: number[] = [];
  const provKind: number[] = [];

  log('Partitioning land into provinces');
  partitionLand();
  log(`  ${provGroup.length} land provinces`);
  log('Partitioning sea');
  partitionSea();
  log('Partitioning lakes');
  partitionLakes();

  log('Repairing connectivity');
  const sameGroup = (a: number, b: number) => provGroup[a] === provGroup[b];
  const newLabel = (from: number) => {
    provGroup.push(provGroup[from]!);
    provKind.push(provKind[from]!);
    return provGroup.length - 1;
  };
  const moved = fixConnectivity(prov, W, H, sameGroup, newLabel);
  const merged = mergeSmall(prov, W, H, PROVINCE_MIN, sameGroup);
  const moved2 = fixConnectivity(prov, W, H, sameGroup, newLabel);
  log(`  moved ${moved + moved2} fragments, merged ${merged} small provinces`);

  return finish();

  // ================================================================= helpers (hoisted)

  function buildTerrainMasks(): Record<TerrainClass | 'urban', Uint8Array> {
    const m = {
      mountains: new Uint8Array(N),
      hills: new Uint8Array(N),
      forest: new Uint8Array(N),
      marsh: new Uint8Array(N),
      desert: new Uint8Array(N),
      plains: new Uint8Array(N),
      urban: new Uint8Array(N),
    };
    for (const f of readFeatures(physical('ne_10m_geography_regions_polys.json'))) {
      const name = String(f.properties.name ?? '');
      const cls = REGION_BY_NAME[name] ?? REGION_BY_CLASS[String(f.properties.featurecla)];
      if (!cls || cls === 'ignore' || cls === 'plains') continue;
      fillFeatures([f], m[cls]);
    }
    fillFeatures(readFeatures(physical('ne_10m_glaciated_areas.json')), m.mountains);
    for (const tp of POLYGONS) lonLatSpans(tp.polygon, (p) => (m[tp.terrain][p] = 1));
    for (let p = 0; p < N; p++) {
      const a = admin[p]!;
      if (a < 0) continue;
      const adm0 = admins[a]!.adm0;
      const lat = latOf(p);
      const arid = ARID_COUNTRIES[adm0];
      if (arid !== undefined && lat < arid) m.desert[p] = 1;
      const forest = FOREST_LATITUDES[adm0];
      if (forest && lat >= forest.from && lat < forest.to) m.forest[p] = 1;
    }
    for (const tp of NOT_DESERT) lonLatSpans(tp.polygon, (p) => (m.desert[p] = 0));
    const ring = distanceTo(m.mountains, W, H);
    for (let p = 0; p < N; p++) if (ring[p]! > 0 && ring[p]! <= SHARES.hillsRing) m.hills[p] = 1;
    fillFeatures(readFeatures(cultural('ne_10m_urban_areas.json')), m.urban);
    return m;
  }

  /** Merges small units into neighbors of the same owner. Returns unit → state index. */
  function mergeUnits(): Int32Array {
    const n = units.length;
    const parent = new Int32Array(n).map((_, i) => i);
    const area = units.map((u) => u.area);
    const sx = units.map((u) => u.sx);
    const sy = units.map((u) => u.sy);
    const adj: Map<number, number>[] = units.map(() => new Map());
    for (let p = 0; p < N; p++) {
      const a = unitOf[p]!;
      if (a < 0) continue;
      const x = p % W;
      const addEdge = (q: number) => {
        const b = unitOf[q]!;
        if (b < 0 || b === a) return;
        adj[a]!.set(b, (adj[a]!.get(b) ?? 0) + 1);
        adj[b]!.set(a, (adj[b]!.get(a) ?? 0) + 1);
      };
      if (x < W - 1) addEdge(p + 1);
      if (p + W < N) addEdge(p + W);
    }
    const keep = new Set(KEEP);
    const isKept = (i: number) => {
      const u = units[i]!;
      const top = largestPart(u.parts);
      return keep.has(`${top}@${u.owner}`) || keep.has(top);
    };
    // Only the largest piece of a kept unit is kept; its islands merge normally.
    const largestPiece = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      const k = `${largestPart(units[i]!.parts)}@${units[i]!.owner}`;
      const j = largestPiece.get(k);
      if (j === undefined || units[i]!.area > units[j]!.area) largestPiece.set(k, i);
    }
    const kept = new Uint8Array(n);
    for (const i of largestPiece.values()) if (isKept(i)) kept[i] = 1;
    const alive = new Set<number>(Array.from({ length: n }, (_, i) => i));
    const merge = (s: number, best: number) => {
      parent[s] = best;
      area[best]! += area[s]!;
      sx[best]! += sx[s]!;
      sy[best]! += sy[s]!;
      for (const [k, v] of units[s]!.parts)
        units[best]!.parts.set(k, (units[best]!.parts.get(k) ?? 0) + v);
      for (const [b, len] of adj[s]!) {
        adj[b]!.delete(s);
        if (b === best) continue;
        adj[best]!.set(b, (adj[best]!.get(b) ?? 0) + len);
        adj[b]!.set(best, (adj[b]!.get(best) ?? 0) + len);
      }
      alive.delete(s);
    };
    // Forced merges first (a city into its surrounding region).
    for (let i = 0; i < n; i++) {
      const target = MERGE_INTO[largestPart(units[i]!.parts)];
      if (!target || !alive.has(i)) continue;
      let best = -1;
      let bestLen = 0;
      for (const [b, len] of [...adj[i]!.entries()].sort((x, y) => x[0] - y[0])) {
        if (
          units[b]!.owner === units[i]!.owner &&
          largestPart(units[b]!.parts) === target &&
          len > bestLen
        ) {
          best = b;
          bestLen = len;
        }
      }
      if (best >= 0) merge(i, best);
    }
    for (;;) {
      // Smallest unit below the minimum (ties by index for determinism).
      let s = -1;
      const minOf = (i: number) => STATE_MIN * (STATE_MIN_FACTOR[units[i]!.group] ?? 1);
      for (const i of alive) {
        if (kept[i] || area[i]! >= minOf(i)) continue;
        if (s < 0 || area[i]! < area[s]! || (area[i] === area[s] && i < s)) s = i;
      }
      if (s < 0) break;
      const u = units[s]!;
      let best = -1;
      let bestScore = -Infinity;
      const sameOwner = [...adj[s]!.keys()].filter((b) => units[b]!.owner === u.owner);
      // Kept units only absorb enclaves (Moscow city inside Moscow oblast).
      const enclave = sameOwner.length === 1;
      for (const [b, len] of [...adj[s]!.entries()].sort((x, y) => x[0] - y[0])) {
        const v = units[b]!;
        if (v.owner !== u.owner || (kept[b] && !(enclave && area[s]! < area[b]!))) continue;
        // Prefer long shared borders and small partners, within the same modern country.
        const score = (len / area[b]!) * (v.group === u.group ? 4 : 1);
        if (score > bestScore) {
          bestScore = score;
          best = b;
        }
      }
      if (best < 0) {
        // An island or exclave: keep it if it is not tiny, else join the nearest same owner.
        if (area[s]! >= minOf(s) / 3) {
          kept[s] = 1;
          continue;
        }
        const cx = sx[s]! / area[s]!;
        const cy = sy[s]! / area[s]!;
        let bestD = Infinity;
        for (const b of alive) {
          if (b === s || units[b]!.owner !== u.owner || units[b]!.group !== u.group || kept[b])
            continue;
          const d = (sx[b]! / area[b]! - cx) ** 2 + (sy[b]! / area[b]! - cy) ** 2;
          if (d < bestD) {
            bestD = d;
            best = b;
          }
        }
        if (best < 0) {
          kept[s] = 1;
          continue;
        }
      }
      merge(s, best);
    }
    const find = (i: number): number => (parent[i] === i ? i : find(parent[i]!));
    const roots = [...alive].sort((a, b) => a - b);
    const rootIndex = new Map(roots.map((r, i) => [r, i]));
    const result = new Int32Array(n);
    for (let i = 0; i < n; i++) result[i] = rootIndex.get(find(i))!;
    return result;
  }

  function describeStates() {
    const count = Math.max(...stateOf) + 1;
    const info: {
      owner: string;
      group: string;
      parts: Map<string, number>;
      name: string;
      source: string;
    }[] = [];
    for (let i = 0; i < units.length; i++) {
      const s = stateOf[i]!;
      if (!info[s])
        info[s] = {
          owner: units[i]!.owner,
          group: units[i]!.group,
          parts: new Map(),
          name: '',
          source: '',
        };
      for (const [k, v] of units[i]!.parts) info[s]!.parts.set(k, (info[s]!.parts.get(k) ?? 0) + v);
    }
    for (let s = 0; s < count; s++) {
      const st = info[s]!;
      const top = largestPart(st.parts);
      const others = [...st.parts.entries()]
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
        .slice(1, 4)
        .map(([k, v]) => `${k.split(':')[1]} ${v}`);
      st.source = `${top}@${st.owner} (${st.parts.get(top)}) + ${others.join(', ')}`;
      st.name = NAMES[`${top}@${st.owner}`] ?? NAMES[top] ?? defaultName(top);
    }
    // Pixel raster of states.
    for (let p = 0; p < N; p++) {
      const u = unitOf[p]!;
      unitOf[p] = u >= 0 ? stateOf[u]! : -1;
    }
    return info;
  }

  function defaultName(key: string): string {
    const [group, part] = key.split(':') as [string, string];
    if (part === '*') return countryName.get(group) ?? group;
    return part;
  }

  /** Kept states smaller than a province (Gibraltar) grow into their neighbors. */
  function growTinyStates() {
    const st = unitOf;
    const area = new Int32Array(stateInfo.length);
    for (let p = 0; p < N; p++) if (st[p]! >= 0) area[st[p]!]!++;
    for (let s = 0; s < stateInfo.length; s++) {
      if (area[s]! >= PROVINCE_MIN) continue;
      let frontier: number[] = [];
      for (let p = 0; p < N; p++) if (st[p] === s) frontier.push(p);
      let n = area[s]!;
      while (n < PROVINCE_MIN && frontier.length > 0) {
        const next: number[] = [];
        for (const p of frontier) {
          for (const q of [p - 1, p + 1, p - W, p + W]) {
            if (q < 0 || q >= N || st[q]! < 0 || st[q] === s || n >= PROVINCE_MIN) continue;
            st[q] = s;
            n++;
            next.push(q);
          }
        }
        frontier = next;
      }
      log(`  grew tiny state ${stateInfo[s]!.name} from ${area[s]} to ${n} px`);
    }
  }

  /** States above STATE_MAX are split into compact parts named by direction. */
  function splitLargeStates() {
    const st = unitOf;
    const pixelsOf = statePixels(st, stateInfo.length);
    const s0 = makeScratch(W, H);
    const labels = new Int32Array(N);
    const original = stateInfo.length;
    for (let s = 0; s < original; s++) {
      const px = pixelsOf[s]!;
      if (px.length <= STATE_MAX) continue;
      const k = Math.ceil(px.length / STATE_MAX);
      let seeds: Int32Array = randomSeeds(rng, px, k);
      for (let it = 0; it < 6; it++) {
        geodesicVoronoi(s0, px, seeds, null, labels);
        seeds = lloydSeeds(W, px, labels, seeds);
      }
      geodesicVoronoi(s0, px, seeds, null, labels);
      // Unreached pixels (islands) join the part with the nearest seed.
      for (const p of px) {
        if (labels[p]! >= 0) continue;
        let best = 0;
        let bd = Infinity;
        for (let i = 0; i < seeds.length; i++) {
          const d =
            ((seeds[i]! % W) - (p % W)) ** 2 + (Math.floor(seeds[i]! / W) - Math.floor(p / W)) ** 2;
          if (d < bd) {
            bd = d;
            best = i;
          }
        }
        labels[p] = best;
      }
      const base = stateInfo[s]!;
      let cx = 0;
      let cy = 0;
      for (const p of px) {
        cx += p % W;
        cy += Math.floor(p / W);
      }
      cx /= px.length;
      cy /= px.length;
      const partIds = [s];
      for (let i = 1; i < k; i++) {
        partIds.push(stateInfo.length);
        stateInfo.push({ ...base, parts: new Map(base.parts) });
      }
      const pcx = new Float64Array(k);
      const pcy = new Float64Array(k);
      const pn = new Float64Array(k);
      for (const p of px) {
        const l = labels[p]!;
        st[p] = partIds[l]!;
        pcx[l]! += p % W;
        pcy[l]! += Math.floor(p / W);
        pn[l]!++;
      }
      const baseName = base.name;
      for (let i = 0; i < k; i++) {
        const dx = pcx[i]! / pn[i]! - cx;
        const dy = pcy[i]! / pn[i]! - cy;
        stateInfo[partIds[i]!]!.name = `${direction(dx, dy, Math.sqrt(px.length))} ${baseName}`;
      }
      log(`  split ${baseName} (${px.length} px) into ${k}`);
    }
  }

  /** Small detached pieces of a state that touch other land join the neighboring state. */
  function fixStateFragments() {
    const st = unitOf;
    for (let pass = 0; pass < 3; pass++) {
      const c = components(st, W, H, -1);
      const main = new Map<number, number>();
      for (let k = 0; k < c.count; k++) {
        const m = main.get(c.value[k]!);
        if (m === undefined || c.size[k]! > c.size[m]!) main.set(c.value[k]!, k);
      }
      const borders = new Map<number, Map<number, number>>();
      for (let p = 0; p < N; p++) {
        const k = c.comp[p]!;
        if (k < 0 || c.size[k]! >= STATE_FRAGMENT_MIN || main.get(c.value[k]!) === k) continue;
        const x = p % W;
        for (const q of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) {
          if (q < 0 || q >= N || st[q]! < 0 || st[q] === st[p]) continue;
          // Only join pieces that stay put themselves, so fragments never swap back and forth.
          const kq = c.comp[q]!;
          if (c.size[kq]! < STATE_FRAGMENT_MIN && main.get(c.value[kq]!) !== kq) continue;
          let m = borders.get(k);
          if (!m) borders.set(k, (m = new Map()));
          m.set(st[q]!, (m.get(st[q]!) ?? 0) + 1);
        }
      }
      if (borders.size === 0) break;
      const target = new Map<number, number>();
      for (const [k, m] of borders) {
        let best = -1;
        let bl = -1;
        for (const [s, l] of [...m.entries()].sort((a, b) => a[0] - b[0])) {
          if (l > bl) {
            bl = l;
            best = s;
          }
        }
        target.set(k, best);
      }
      for (let p = 0; p < N; p++) {
        const t = target.get(c.comp[p]!);
        if (t !== undefined) st[p] = t;
      }
    }
  }

  function partitionLand() {
    const st = unitOf;
    const S = stateInfo.length;
    const c = components(st, W, H, -1);
    const compPixels = statePixels(c.comp, c.count);
    const area = new Int32Array(S);
    const desert = new Float64Array(S);
    const latSum = new Float64Array(S);
    for (let p = 0; p < N; p++) {
      const s = st[p]!;
      if (s < 0) continue;
      area[s]!++;
      desert[s]! += terrainMask.desert[p]!;
      latSum[s]! += latOf(p);
    }
    const compsOf: number[][] = Array.from({ length: S }, () => []);
    for (let k = 0; k < c.count; k++) compsOf[c.value[k]!]!.push(k);
    const labels = new Int32Array(N);
    for (let s = 0; s < S; s++) {
      const desertShare = desert[s]! / area[s]!;
      const lat = latSum[s]! / area[s]!;
      const target =
        PROVINCE_TARGET * (1 + 1.6 * desertShare) * (lat > 62 ? 1.6 : lat > 58 ? 1.25 : 1);
      const total = Math.min(PROVINCES_PER_STATE_MAX, Math.max(1, Math.round(area[s]! / target)));
      for (const k of compsOf[s]!) {
        const px = compPixels[k]!;
        const want = Math.max(1, Math.round((total * px.length) / area[s]!));
        const kc = Math.min(want, Math.max(1, Math.floor(px.length / (PROVINCE_MIN * 4))));
        partitionRegion(scratch, rng, px, kc, cost, labels, 3);
        const base = provGroup.length;
        for (let i = 0; i < kc; i++) {
          provGroup.push(s);
          provKind.push(KIND_LAND);
        }
        for (const p of px) prov[p] = base + Math.max(0, labels[p]!);
      }
    }
  }

  function partitionSea() {
    const coast = new Uint8Array(N);
    for (let p = 0; p < N; p++) if (kind[p] !== KIND_SEA) coast[p] = 1;
    const dist = distanceTo(coast, W, H);
    const radius = (p: number) =>
      SEA_R_NEAR + (SEA_R_FAR - SEA_R_NEAR) * Math.min(1, dist[p]! / SEA_R_DIST);
    const sea: number[] = [];
    for (let p = 0; p < N; p++) if (kind[p] === KIND_SEA) sea.push(p);
    const px = Int32Array.from(sea);
    // Variable-radius dart throwing on a grid.
    const cell = SEA_R_NEAR;
    const gw = Math.ceil(W / cell);
    const gh = Math.ceil(H / cell);
    const grid: number[][] = Array.from({ length: gw * gh }, () => []);
    const seeds: number[] = [];
    const reach = Math.ceil(SEA_R_FAR / cell);
    for (let attempt = 0; attempt < 60000; attempt++) {
      const p = px[nextInt(rng, px.length)]!;
      const x = p % W;
      const y = Math.floor(p / W);
      const r = radius(p);
      const gx = Math.floor(x / cell);
      const gy = Math.floor(y / cell);
      let ok = true;
      for (let j = Math.max(0, gy - reach); ok && j <= Math.min(gh - 1, gy + reach); j++) {
        for (let i = Math.max(0, gx - reach); ok && i <= Math.min(gw - 1, gx + reach); i++) {
          for (const q of grid[j * gw + i]!) {
            const rr = (r + radius(q)) / 2;
            if (((q % W) - x) ** 2 + (Math.floor(q / W) - y) ** 2 < rr * rr) {
              ok = false;
              break;
            }
          }
        }
      }
      if (!ok) continue;
      seeds.push(p);
      grid[gy * gw + gx]!.push(p);
    }
    // Every sea body gets at least one seed.
    const water = new Int32Array(N);
    for (let p = 0; p < N; p++) water[p] = kind[p] === KIND_SEA ? 1 : 0;
    const c = components(water, W, H, 0);
    const seeded = new Uint8Array(c.count);
    for (const s of seeds) seeded[c.comp[s]!] = 1;
    for (let k = 0; k < c.count; k++) if (!seeded[k]) seeds.push(c.first[k]!);
    const weight = new Float32Array(N);
    for (const p of px) weight[p] = 1 / radius(p) ** 2;
    let sd: Int32Array = Int32Array.from(seeds);
    const labels = new Int32Array(N);
    for (let it = 0; it < 3; it++) {
      geodesicVoronoi(scratch, px, sd, cost, labels);
      sd = lloydSeeds(W, px, labels, sd, weight);
    }
    geodesicVoronoi(scratch, px, sd, cost, labels);
    const base = provGroup.length;
    for (let i = 0; i < sd.length; i++) {
      provGroup.push(-1);
      provKind.push(KIND_SEA);
    }
    for (const p of px) prov[p] = base + Math.max(0, labels[p]!);
    log(`  ${sd.length} sea provinces`);
  }

  function partitionLakes() {
    const water = new Int32Array(N);
    for (let p = 0; p < N; p++) water[p] = kind[p] === KIND_LAKE ? 1 : 0;
    const c = components(water, W, H, 0);
    const pixels = statePixels(c.comp, c.count);
    const labels = new Int32Array(N);
    let n = 0;
    for (let k = 0; k < c.count; k++) {
      const px = pixels[k]!;
      const parts = Math.ceil(px.length / LAKE_SPLIT);
      partitionRegion(scratch, rng, px, parts, cost, labels, 3);
      const base = provGroup.length;
      for (let i = 0; i < parts; i++) {
        provGroup.push(-2);
        provKind.push(KIND_LAKE);
      }
      for (const p of px) prov[p] = base + Math.max(0, labels[p]!);
      n += parts;
    }
    log(`  ${n} lake provinces`);
  }

  function finish(): GeneratedMap {
    // Collect surviving provinces with pixel statistics.
    const P = provGroup.length;
    const size = new Int32Array(P);
    const cx = new Float64Array(P);
    const cy = new Float64Array(P);
    const tCount = {
      mountains: new Int32Array(P),
      hills: new Int32Array(P),
      forest: new Int32Array(P),
      marsh: new Int32Array(P),
      desert: new Int32Array(P),
      urban: new Int32Array(P),
    };
    for (let p = 0; p < N; p++) {
      const l = prov[p]!;
      if (l < 0) throw new Error(`Pixel ${p} has no province`);
      size[l]!++;
      cx[l]! += p % W;
      cy[l]! += Math.floor(p / W);
      if (provKind[l] === KIND_LAND) {
        for (const k of Object.keys(tCount) as (keyof typeof tCount)[]) {
          if (terrainMask[k][p]) tCount[k][l]!++;
        }
      }
    }
    // States in owner order (countries.yaml), then north to south, west to east.
    const S = stateInfo.length;
    const sArea = new Float64Array(S);
    const sx = new Float64Array(S);
    const sy = new Float64Array(S);
    for (let l = 0; l < P; l++) {
      const g = provGroup[l]!;
      if (g < 0 || size[l] === 0) continue;
      sArea[g]! += size[l]!;
      sx[g]! += cx[l]!;
      sy[g]! += cy[l]!;
    }
    const stateOrder = [...Array(S).keys()]
      .filter((s) => sArea[s]! > 0)
      .sort(
        (a, b) =>
          tagIndex.get(stateInfo[a]!.owner)! - tagIndex.get(stateInfo[b]!.owner)! ||
          Math.round(sy[a]! / sArea[a]! / 40) - Math.round(sy[b]! / sArea[b]! / 40) ||
          sx[a]! / sArea[a]! - sx[b]! / sArea[b]! ||
          a - b,
      );
    // States sharing a name (pieces of a split or kept island groups) get a compass prefix.
    const byName = new Map<string, number[]>();
    for (const s of stateOrder) {
      const list = byName.get(stateInfo[s]!.name) ?? [];
      list.push(s);
      byName.set(stateInfo[s]!.name, list);
    }
    for (const [name, list] of byName) {
      if (list.length < 2) continue;
      let mx = 0;
      let my = 0;
      let total = 0;
      for (const s of list) {
        mx += sx[s]!;
        my += sy[s]!;
        total += sArea[s]!;
      }
      const spread = Math.sqrt(total);
      for (const s of list) {
        const dx = sx[s]! / sArea[s]! - mx / total;
        const dy = sy[s]! / sArea[s]! - my / total;
        stateInfo[s]!.name = `${direction(dx, dy, spread)} ${name}`;
      }
    }
    const stateIds = assignStateIds(stateOrder.map((s) => stateInfo[s]!.name));
    const stateIdOf = new Map(stateOrder.map((s, i) => [s, stateIds[i]!]));
    // Province order: land by state (then position), sea, lakes.
    const rank = new Map(stateOrder.map((s, i) => [s, i]));
    const order = [...Array(P).keys()]
      .filter((l) => size[l]! > 0)
      .sort((a, b) => {
        const ka = provKind[a]!;
        const kb = provKind[b]!;
        if (ka !== kb) return ka - kb;
        if (ka === KIND_LAND) {
          const d = rank.get(provGroup[a]!)! - rank.get(provGroup[b]!)!;
          if (d !== 0) return d;
        }
        const ya = Math.round(cy[a]! / size[a]! / 20);
        const yb = Math.round(cy[b]! / size[b]! / 20);
        return ya - yb || cx[a]! / size[a]! - cx[b]! / size[b]! || a - b;
      });
    const colors = uniqueColors(createRng(SEED + 1), order.length);
    const dense = new Int32Array(P).fill(-1);
    const provinces: ProvinceOut[] = order.map((l, i) => {
      dense[l] = i;
      const k = provKind[l]!;
      return {
        id: i + 1,
        color: colors[i]!,
        kind: k === KIND_LAND ? 'land' : k === KIND_SEA ? 'sea' : 'lake',
        terrain: k === KIND_LAND ? landTerrain(l) : k === KIND_SEA ? 'ocean' : 'lake',
        state: k === KIND_LAND ? stateIdOf.get(provGroup[l]!)! : '',
      };
    });
    const pixelProvince = new Int32Array(N);
    for (let p = 0; p < N; p++) pixelProvince[p] = dense[prov[p]!]!;

    const states: StateOut[] = stateOrder.map((s) => ({
      id: stateIdOf.get(s)!,
      name: stateInfo[s]!.name,
      owner: stateInfo[s]!.owner,
      cores: [stateInfo[s]!.owner],
      provinces: [],
      victoryPoints: new Map(),
      source: stateInfo[s]!.source,
    }));
    const stateByIndex = new Map(stateOrder.map((s, i) => [s, states[i]!]));
    for (const pv of provinces)
      if (pv.kind === 'land') stateByIndex.get(groupOfId(pv.id))!.provinces.push(pv.id);
    applyCores(stateByIndex);
    assignVictoryPoints(pixelProvince, provinces, states);
    return { width: W, height: H, pixelProvince, provinces, states, countryColors };

    function groupOfId(id: number) {
      return provGroup[order[id - 1]!]!;
    }

    function landTerrain(l: number): string {
      const n = size[l]!;
      const f = (k: keyof typeof tCount) => tCount[k][l]! / n;
      if (f('urban') >= SHARES.urban) return 'urban';
      if (f('mountains') >= SHARES.mountains) return 'mountains';
      if (f('desert') >= SHARES.desert) return 'desert';
      if (f('marsh') >= SHARES.marsh) return 'marsh';
      if (f('mountains') + f('hills') >= SHARES.hills) return 'hills';
      if (f('forest') >= SHARES.forest) return 'forest';
      return 'plains';
    }
  }

  function applyCores(stateByIndex: Map<number, StateOut>) {
    // Pixel counts per (state, admin unit) to test "most of the state lies in the area".
    for (const rule of CORE_RULES) {
      const inArea = new Map<number, number>();
      const total = new Map<number, number>();
      for (let p = 0; p < N; p++) {
        const l = prov[p]!;
        const s = provGroup[l]!;
        if (s < 0) continue;
        if (stateInfo[s]!.owner !== rule.owner) continue;
        total.set(s, (total.get(s) ?? 0) + 1);
        if (matches(p, rule.adm0, rule.names)) inArea.set(s, (inArea.get(s) ?? 0) + 1);
      }
      let applied = 0;
      for (const [s, n] of total) {
        if ((inArea.get(s) ?? 0) * 2 > n) {
          const st = stateByIndex.get(s);
          if (!st) continue;
          for (const c of rule.cores) if (!st.cores.includes(c)) st.cores.push(c);
          applied++;
        }
      }
      if (applied === 0) log(`  warning: core rule "${rule.note}" matched no state`);
    }
  }

  function assignVictoryPoints(
    pixelProvince: Int32Array,
    provinces: ProvinceOut[],
    states: StateOut[],
  ) {
    const stateById = new Map(states.map((s) => [s.id, s]));
    const places = readFeatures(cultural('ne_10m_populated_places.json'));
    const best = new Map<string, { pop: number; province: number; name: string }>();
    const capitalOf = new Map<string, string>();
    for (const [tag, cap] of Object.entries(CAPITALS)) capitalOf.set(cap.city, tag);
    const capitalFound = new Set<string>();
    for (const f of places) {
      const pr = f.properties;
      const lon = Number(pr.LONGITUDE);
      const lat = Number(pr.LATITUDE);
      if (
        lon < bounds.lonMin ||
        lon >= bounds.lonMax ||
        lat <= bounds.latMin ||
        lat >= bounds.latMax
      )
        continue;
      const [x, y] = proj.toPixel(lon, lat);
      const p = Math.floor(y) * W + Math.floor(x);
      const pv = provinces[pixelProvince[p]!]!;
      if (pv.kind !== 'land') continue;
      const st = stateById.get(pv.state)!;
      const pop = Number(pr.POP_MAX) || 0;
      const names = [pr.NAME, pr.NAMEASCII, pr.NAME_EN].map(String);
      const capTag = names.map((n) => capitalOf.get(n)).find((t) => t !== undefined);
      if (capTag && capTag === st.owner && !capitalFound.has(capTag)) {
        capitalFound.add(capTag);
        st.victoryPoints.set(pv.id, CAPITALS[capTag]!.vp);
      }
      const cur = best.get(st.id);
      if (!cur || pop > cur.pop) best.set(st.id, { pop, province: pv.id, name: String(pr.NAME) });
    }
    for (const tag of Object.keys(CAPITALS)) {
      if (!capitalFound.has(tag)) log(`  warning: capital of ${tag} not found`);
    }
    for (const st of states) {
      const b = best.get(st.id);
      if (!b || st.victoryPoints.has(b.province)) continue;
      st.victoryPoints.set(b.province, b.pop >= 1_000_000 ? 5 : b.pop >= 300_000 ? 3 : 1);
    }
  }
}

// ===================================================================== module helpers

/** Splits a region into `k` provinces: random seeds, Lloyd relaxation, geodesic cells. */
export function partitionRegion(
  scratch: PartitionScratch,
  rng: RngState,
  pixels: Int32Array,
  k: number,
  cost: Uint8Array | null,
  labels: Int32Array,
  iterations: number,
): void {
  if (k <= 1) {
    for (const p of pixels) labels[p] = 0;
    return;
  }
  let seeds: Int32Array = randomSeeds(rng, pixels, k);
  for (let it = 0; it < iterations; it++) {
    geodesicVoronoi(scratch, pixels, seeds, cost, labels);
    seeds = lloydSeeds(scratch.width, pixels, labels, seeds);
  }
  geodesicVoronoi(scratch, pixels, seeds, cost, labels);
}

/** Pixel lists per label (labels 0..count-1; negative labels skipped), in scan order. */
export function statePixels(labels: Int32Array, count: number): Int32Array[] {
  const n = new Int32Array(count);
  for (let p = 0; p < labels.length; p++) if (labels[p]! >= 0) n[labels[p]!]!++;
  const out = Array.from(n, (c) => new Int32Array(c));
  const pos = new Int32Array(count);
  for (let p = 0; p < labels.length; p++) {
    const l = labels[p]!;
    if (l >= 0) out[l]![pos[l]!++] = p;
  }
  return out;
}

function largestPart(parts: Map<string, number>): string {
  let best = '';
  let bn = -1;
  for (const [k, v] of [...parts.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (v > bn) {
      bn = v;
      best = k;
    }
  }
  return best;
}

/** Compass word for an offset from a state's centroid (y grows southward). */
export function direction(dx: number, dy: number, scale: number): string {
  if (Math.hypot(dx, dy) < scale * 0.12) return 'Central';
  const angle = (Math.atan2(-dy, dx) * 180) / Math.PI; // 0 = east, 90 = north
  const names = [
    'East',
    'Northeast',
    'North',
    'Northwest',
    'West',
    'Southwest',
    'South',
    'Southeast',
  ];
  return names[(Math.round(angle / 45) + 8) % 8]!;
}

/** Lowercase slugs from names, unique (a numeric suffix resolves clashes). */
export function assignStateIds(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const base =
      name
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/ß/g, 'ss')
        .replace(/ł/g, 'l')
        .replace(/Ł/g, 'l')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'state';
    let id = base;
    for (let i = 2; used.has(id); i++) id = `${base}_${i}`;
    used.add(id);
    return id;
  });
}

/** Marks a polyline (pixel coordinates) and its right neighbor as water. */
function carveLine(land: Uint8Array, width: number, points: [number, number][]): void {
  for (let i = 0; i + 1 < points.length; i++) {
    const [x0, y0] = points[i]!;
    const [x1, y1] = points[i + 1]!;
    const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2) + 1;
    for (let s = 0; s <= steps; s++) {
      const x = Math.floor(x0 + ((x1 - x0) * s) / steps);
      const y = Math.floor(y0 + ((y1 - y0) * s) / steps);
      land[y * width + x] = 0;
      land[y * width + x + 1] = 0;
    }
  }
}
