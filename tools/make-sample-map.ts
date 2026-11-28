/**
 * Generates the synthetic sample map mod used to develop the renderer before (and alongside)
 * the real 1936 Europe map:
 *
 *   node tools/make-sample-map.ts [output-folder]
 *
 * Default output: content/samples/sample-map. The result is deterministic (fixed seed), so
 * rerunning it produces identical files. It writes mod.json, map/provinces.png,
 * map/provinces.csv, map/states.yaml, common/map.yaml (defines.map) and history/1936.yaml.
 *
 * The map is a fictional 768×512 continent with an ocean to the west and north, an island
 * nation, an exclave, a city state and one lake, so every renderer feature has something to
 * show. Terrain types come from the core mod.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildAdjacency } from '../engine/src/map/model.ts';
import { encodePng } from './png.ts';

const W = 768;
const H = 512;
const SEED = 1936;

// --- Deterministic noise -------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Fractal noise in [0, 1). */
function fbm(x: number, y: number, seed: number, octaves = 5): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(x, y, seed + o * 101) * amp;
    norm += amp;
    x *= 2.03;
    y *= 2.03;
    amp *= 0.5;
  }
  return sum / norm;
}

// --- Land mask -----------------------------------------------------------------------------

const WATER = 0;
const LAND = 1;
const LAKE = 2;

function makeMask(): Uint8Array {
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const v = y / H;
      // Continent: land grows toward the east; seas bite in from the north and south-west.
      let bias = (u - 0.3) * 1.3 + 0.08 - Math.max(0, v - 0.78) * 2.2;
      bias -= 0.9 * Math.exp(-(((u - 0.52) / 0.09) ** 2) - ((v - 0.05) / 0.16) ** 2);
      bias -= 1.3 * Math.exp(-(((u - 0.36) / 0.2) ** 2) - ((v - 1.0) / 0.13) ** 2);
      bias -= 1.0 * Math.exp(-(((u - 0.66) / 0.1) ** 2) - ((v - 1.02) / 0.09) ** 2);
      // Island nation in the north-west.
      bias += 1.3 * Math.exp(-(((u - 0.13) / 0.075) ** 2) - ((v - 0.32) / 0.2) ** 2);
      // A peninsula reaching south.
      bias += 1.2 * Math.exp(-(((u - 0.5) / 0.05) ** 2) - ((v - 0.92) / 0.12) ** 2);
      const n = fbm(x / 140, y / 140, SEED) - 0.5;
      mask[y * W + x] = bias + n * 1.1 > 0.12 ? LAND : WATER;
    }
  }
  return mask;
}

/** Labels 4-connected components of pixels where `inSet` is true. Returns labels and sizes. */
function components(inSet: (p: number) => boolean): { label: Int32Array; sizes: number[] } {
  const label = new Int32Array(W * H).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let start = 0; start < W * H; start++) {
    if (label[start] !== -1 || !inSet(start)) continue;
    const id = sizes.length;
    let size = 0;
    label[start] = id;
    stack.push(start);
    while (stack.length > 0) {
      const p = stack.pop()!;
      size++;
      const x = p % W;
      const next = [x > 0 ? p - 1 : -1, x + 1 < W ? p + 1 : -1, p - W, p + W];
      for (const q of next) {
        if (q < 0 || q >= W * H || label[q] !== -1 || !inSet(q)) continue;
        label[q] = id;
        stack.push(q);
      }
    }
    sizes.push(size);
  }
  return { label, sizes };
}

function cleanMask(mask: Uint8Array): void {
  // Remove tiny islands.
  const land = components((p) => mask[p] === LAND);
  for (let p = 0; p < W * H; p++) {
    if (mask[p] === LAND && land.sizes[land.label[p]!]! < 300) mask[p] = WATER;
  }
  // Fill enclosed lagoons: only the largest water body stays sea.
  const water = components((p) => mask[p] === WATER);
  let ocean = 0;
  water.sizes.forEach((s, i) => {
    if (s > water.sizes[ocean]!) ocean = i;
  });
  for (let p = 0; p < W * H; p++) {
    if (mask[p] === WATER && water.label[p] !== ocean) mask[p] = LAND;
  }
  // The lake: a noisy ellipse well inside the continent, with a land margin around it.
  const cx = 0.7 * W;
  const cy = 0.62 * H;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot((x - cx) / 26, (y - cy) / 15);
      const wobble = (fbm(x / 20, y / 20, SEED + 7) - 0.5) * 0.5;
      if (d + wobble < 1) mask[y * W + x] = LAKE;
      else if (d < 2.2 && mask[y * W + x] === WATER) mask[y * W + x] = LAND;
    }
  }
}

// --- Provinces -----------------------------------------------------------------------------

interface Seed {
  x: number;
  y: number;
  kind: number;
}

function makeSeeds(mask: Uint8Array, rand: () => number): Seed[] {
  const seeds: Seed[] = [];
  const grid = (spacing: number, kind: number) => {
    for (let gy = 0; gy * spacing < H; gy++) {
      for (let gx = 0; gx * spacing < W; gx++) {
        const x = Math.floor((gx + 0.15 + rand() * 0.7) * spacing);
        const y = Math.floor((gy + 0.15 + rand() * 0.7) * spacing);
        if (x >= W || y >= H) continue;
        if (mask[y * W + x] === kind) seeds.push({ x, y, kind });
      }
    }
  };
  grid(23, LAND);
  grid(78, WATER);
  // One seed for the lake, at its first pixel.
  const lakePixel = mask.indexOf(LAKE);
  seeds.push({ x: lakePixel % W, y: Math.floor(lakePixel / W), kind: LAKE });
  return seeds;
}

/** Assigns every pixel to the nearest seed of the same kind, with domain warping. */
function assign(mask: Uint8Array, seeds: Seed[]): Int32Array {
  const owner = new Int32Array(W * H).fill(-1);
  const byKind = [LAND, WATER, LAKE].map((k) => seeds.flatMap((s, i) => (s.kind === k ? [i] : [])));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const kind = mask[y * W + x]!;
      const wx = x + (fbm(x / 35, y / 35, SEED + 11, 3) - 0.5) * 22;
      const wy = y + (fbm(x / 35, y / 35, SEED + 23, 3) - 0.5) * 22;
      let best = -1;
      let bestD = Infinity;
      for (const i of byKind[kind === LAND ? 0 : kind === WATER ? 1 : 2]!) {
        const s = seeds[i]!;
        const d = (s.x - wx) ** 2 + (s.y - wy) ** 2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      owner[y * W + x] = best;
    }
  }
  return owner;
}

/**
 * Makes every province a single connected patch: smaller fragments join the neighboring
 * province of the same kind they touch most, or become a new province if they touch none.
 * Then folds provinces below `minSize` pixels into a neighbor.
 */
function fixProvinces(mask: Uint8Array, owner: Int32Array, nextId: number): number {
  for (let pass = 0; pass < 10; pass++) {
    let changed = false;
    const label = new Int32Array(W * H).fill(-1);
    const sizes: number[] = [];
    const compOwner: number[] = [];
    const stack: number[] = [];
    for (let start = 0; start < W * H; start++) {
      if (label[start] !== -1) continue;
      const o = owner[start]!;
      const id = sizes.length;
      let size = 0;
      label[start] = id;
      stack.push(start);
      while (stack.length > 0) {
        const p = stack.pop()!;
        size++;
        const x = p % W;
        for (const q of [x > 0 ? p - 1 : -1, x + 1 < W ? p + 1 : -1, p - W, p + W]) {
          if (q < 0 || q >= W * H || label[q] !== -1 || owner[q] !== o) continue;
          label[q] = id;
          stack.push(q);
        }
      }
      sizes.push(size);
      compOwner.push(o);
    }
    // Largest component per owner.
    const largest = new Map<number, number>();
    sizes.forEach((s, c) => {
      const o = compOwner[c]!;
      const prev = largest.get(o);
      if (prev === undefined || s > sizes[prev]!) largest.set(o, c);
    });
    // Neighbor contact counts for each fragment.
    const contacts = new Map<number, Map<number, number>>();
    for (let p = 0; p < W * H; p++) {
      const c = label[p]!;
      if (largest.get(compOwner[c]!) === c) continue;
      const x = p % W;
      for (const q of [x > 0 ? p - 1 : -1, x + 1 < W ? p + 1 : -1, p - W, p + W]) {
        if (q < 0 || q >= W * H) continue;
        const o = owner[q]!;
        if (o === compOwner[c] || mask[q] !== mask[p]) continue;
        let m = contacts.get(c);
        if (!m) contacts.set(c, (m = new Map()));
        m.set(o, (m.get(o) ?? 0) + 1);
      }
    }
    const target = new Map<number, number>();
    for (let c = 0; c < sizes.length; c++) {
      if (largest.get(compOwner[c]!) === c) continue;
      const m = contacts.get(c);
      let best = -1;
      let bestN = 0;
      for (const [o, n] of [...(m ?? new Map<number, number>())].sort((a, b) => a[0] - b[0])) {
        if (n > bestN) {
          bestN = n;
          best = o;
        }
      }
      target.set(c, best >= 0 ? best : nextId++);
    }
    for (let p = 0; p < W * H; p++) {
      const t = target.get(label[p]!);
      if (t !== undefined) {
        owner[p] = t;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return nextId;
}

function mergeSmall(mask: Uint8Array, owner: Int32Array, minLand: number, minWater: number): void {
  for (let pass = 0; pass < 5; pass++) {
    const size = new Map<number, number>();
    for (let p = 0; p < W * H; p++) size.set(owner[p]!, (size.get(owner[p]!) ?? 0) + 1);
    const contacts = new Map<number, Map<number, number>>();
    for (let p = 0; p < W * H; p++) {
      const o = owner[p]!;
      const min = mask[p] === LAND ? minLand : minWater;
      if (size.get(o)! >= min) continue;
      const x = p % W;
      for (const q of [x > 0 ? p - 1 : -1, x + 1 < W ? p + 1 : -1, p - W, p + W]) {
        if (q < 0 || q >= W * H || owner[q] === o || mask[q] !== mask[p]) continue;
        let m = contacts.get(o);
        if (!m) contacts.set(o, (m = new Map()));
        m.set(owner[q]!, (m.get(owner[q]!) ?? 0) + 1);
      }
    }
    if (contacts.size === 0) return;
    const target = new Map<number, number>();
    for (const [o, m] of [...contacts].sort((a, b) => a[0] - b[0])) {
      let best = -1;
      let bestN = 0;
      for (const [t, n] of [...m].sort((a, b) => a[0] - b[0])) {
        if (n > bestN && !target.has(t)) {
          bestN = n;
          best = t;
        }
      }
      if (best >= 0) target.set(o, best);
    }
    for (let p = 0; p < W * H; p++) {
      const t = target.get(owner[p]!);
      if (t !== undefined) owner[p] = t;
    }
  }
}

// --- Names ---------------------------------------------------------------------------------

const ONSETS = [
  'Br',
  'K',
  'V',
  'Tr',
  'M',
  'L',
  'R',
  'S',
  'D',
  'G',
  'Pr',
  'Z',
  'N',
  'H',
  'Ost',
  'W',
];
const VOWELS = ['a', 'e', 'i', 'o', 'u', 'ei', 'au', 'ia'];
const MIDDLES = ['r', 'n', 'l', 'st', 'v', 'sl', 'nd', 'k', 'rm', 'z', 'b', 'th'];
const ENDINGS = ['ia', 'en', 'au', 'ovo', 'burg', 'land', 'ec', 'ava', 'mark', 'ice', 'ar', 'ia'];

function makeName(rand: () => number, used: Set<string>): string {
  for (;;) {
    const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;
    const name = pick(ONSETS) + pick(VOWELS) + (rand() < 0.6 ? pick(MIDDLES) : '') + pick(ENDINGS);
    if (!used.has(name) && name.length <= 12) {
      used.add(name);
      return name;
    }
  }
}

// --- Main ----------------------------------------------------------------------------------

interface Country {
  tag: string;
  u: number;
  v: number;
  weight: number;
}

// Anchors in normalized map coordinates; weight > 1 grows larger.
const COUNTRIES: Country[] = [
  { tag: 'ENG', u: 0.13, v: 0.3, weight: 1 },
  { tag: 'DEN', u: 0.4, v: 0.25, weight: 0.6 },
  { tag: 'FRA', u: 0.5, v: 0.62, weight: 1.1 },
  { tag: 'GER', u: 0.6, v: 0.33, weight: 1.3 },
  { tag: 'POL', u: 0.8, v: 0.22, weight: 1.1 },
  { tag: 'LIT', u: 0.95, v: 0.05, weight: 0.7 },
  { tag: 'CZE', u: 0.72, v: 0.5, weight: 0.8 },
  { tag: 'AUS', u: 0.64, v: 0.75, weight: 0.8 },
  { tag: 'HUN', u: 0.84, v: 0.72, weight: 0.85 },
  { tag: 'ROM', u: 0.97, v: 0.45, weight: 0.9 },
  { tag: 'ITA', u: 0.48, v: 0.9, weight: 0.9 },
];

export function generate(outDir: string): void {
  const rand = mulberry32(SEED);
  const mask = makeMask();
  cleanMask(mask);
  const seeds = makeSeeds(mask, rand);
  const owner = assign(mask, seeds);
  fixProvinces(mask, owner, seeds.length);
  mergeSmall(mask, owner, 60, 400);
  fixProvinces(mask, owner, seeds.length + 10000);

  // Dense province numbering in reading order of first appearance: sea first, then land.
  const raw = [...new Set(owner)].sort((a, b) => a - b);
  const firstPixel = new Map<number, number>();
  for (let p = W * H - 1; p >= 0; p--) firstPixel.set(owner[p]!, p);
  const kindOf = (o: number) => mask[firstPixel.get(o)!]!;
  const order = raw.sort((a, b) => {
    const ka = kindOf(a) === LAND ? 1 : 0;
    const kb = kindOf(b) === LAND ? 1 : 0;
    return ka - kb || firstPixel.get(a)! - firstPixel.get(b)!;
  });
  const dense = new Map(order.map((o, i) => [o, i]));
  const n = order.length;
  const pixelProvince = new Uint16Array(W * H);
  for (let p = 0; p < W * H; p++) pixelProvince[p] = dense.get(owner[p]!)!;
  const kind = order.map(kindOf);

  // Province statistics.
  const count = new Float64Array(n);
  const sx = new Float64Array(n);
  const sy = new Float64Array(n);
  for (let p = 0; p < W * H; p++) {
    const i = pixelProvince[p]!;
    count[i]! += 1;
    sx[i]! += p % W;
    sy[i]! += Math.floor(p / W);
  }
  const cx = Array.from({ length: n }, (_, i) => sx[i]! / count[i]!);
  const cy = Array.from({ length: n }, (_, i) => sy[i]! / count[i]!);
  const { adjStart, adjList } = buildAdjacency(pixelProvince, W, H, n);
  const nbrs = (i: number) => Array.from(adjList.subarray(adjStart[i]!, adjStart[i + 1]!));
  const land = Array.from({ length: n }, (_, i) => i).filter((i) => kind[i] === LAND);

  // States: farthest-point seeds, then simultaneous growth over land adjacency.
  const stateOf = new Int32Array(n).fill(-1);
  const stateSeeds: number[] = [land[Math.floor(land.length / 2)]!];
  const targetStates = Math.round(land.length / 7);
  const dist2 = (a: number, b: number) => (cx[a]! - cx[b]!) ** 2 + (cy[a]! - cy[b]!) ** 2;
  while (stateSeeds.length < targetStates) {
    let best = -1;
    let bestD = -1;
    for (const i of land) {
      let d = Infinity;
      for (const s of stateSeeds) d = Math.min(d, dist2(i, s));
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    stateSeeds.push(best);
  }
  // Grow states, then give unreached islands their own state.
  {
    let frontier = stateSeeds.map((s, k) => {
      stateOf[s] = k;
      return s;
    });
    for (;;) {
      while (frontier.length > 0) {
        const next: number[] = [];
        for (const i of frontier) {
          for (const j of nbrs(i)) {
            if (kind[j] !== LAND || stateOf[j] !== -1) continue;
            stateOf[j] = stateOf[i]!;
            next.push(j);
          }
        }
        frontier = next;
      }
      const missing = land.find((i) => stateOf[i] === -1);
      if (missing === undefined) break;
      stateSeeds.push(missing);
      stateOf[missing] = stateSeeds.length - 1;
      frontier = [missing];
    }
  }
  const stateCount = stateSeeds.length;
  const stateProvinces: number[][] = Array.from({ length: stateCount }, () => []);
  for (const i of land) stateProvinces[stateOf[i]!]!.push(i);
  const stateCx = stateProvinces.map((ps) => {
    let a = 0;
    let s = 0;
    for (const p of ps) {
      a += count[p]!;
      s += cx[p]! * count[p]!;
    }
    return s / a;
  });
  const stateCy = stateProvinces.map((ps) => {
    let a = 0;
    let s = 0;
    for (const p of ps) {
      a += count[p]!;
      s += cy[p]! * count[p]!;
    }
    return s / a;
  });
  const stateNbrs: Set<number>[] = Array.from({ length: stateCount }, () => new Set());
  for (const i of land) {
    for (const j of nbrs(i)) {
      if (kind[j] === LAND && stateOf[j] !== stateOf[i]) stateNbrs[stateOf[i]!]!.add(stateOf[j]!);
    }
  }
  const coastal = stateProvinces.map((ps) =>
    ps.some((p) => nbrs(p).some((q) => kind[q] === WATER)),
  );

  // Countries: weighted Dijkstra over the state graph from each anchor's nearest state.
  const countryOf = new Int32Array(stateCount).fill(-1);
  const nearestState = (u: number, v: number) => {
    let best = 0;
    let bestD = Infinity;
    for (let s = 0; s < stateCount; s++) {
      const d = (stateCx[s]! - u * W) ** 2 + (stateCy[s]! - v * H) ** 2;
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  };
  const cost = new Float64Array(stateCount).fill(Infinity);
  const queue: [number, number, number][] = [];
  COUNTRIES.forEach((c, k) => {
    const s = nearestState(c.u, c.v);
    cost[s] = 0;
    countryOf[s] = k;
    queue.push([0, s, k]);
  });
  while (queue.length > 0) {
    queue.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const [d, s, k] = queue.shift()!;
    if (d > cost[s]! || countryOf[s] !== k) continue;
    for (const t of [...stateNbrs[s]!].sort((a, b) => a - b)) {
      const step = Math.hypot(stateCx[t]! - stateCx[s]!, stateCy[t]! - stateCy[s]!);
      const nd = d + step / COUNTRIES[k]!.weight;
      if (nd < cost[t]!) {
        cost[t] = nd;
        countryOf[t] = k;
        queue.push([nd, t, k]);
      }
    }
  }
  // States not reached (separate islands) go to the nearest anchor.
  for (let s = 0; s < stateCount; s++) {
    if (countryOf[s] !== -1) continue;
    let best = 0;
    let bestD = Infinity;
    COUNTRIES.forEach((c, k) => {
      const d = (stateCx[s]! - c.u * W) ** 2 + (stateCy[s]! - c.v * H) ** 2;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    });
    countryOf[s] = best;
  }
  const tags = COUNTRIES.map((c) => c.tag);
  const ownerTag = Array.from(countryOf, (k) => tags[k]!);
  const coresOf: string[][] = ownerTag.map((t) => [t]);
  // City state: a coastal POL state bordering GER becomes Danzig.
  const ger = (s: number) => ownerTag[s] === 'GER';
  const pol = (s: number) => ownerTag[s] === 'POL';
  const dnz = [...Array(stateCount).keys()].find(
    (s) => pol(s) && coastal[s] && [...stateNbrs[s]!].some(ger),
  );
  if (dnz !== undefined) {
    ownerTag[dnz] = 'DNZ';
    coresOf[dnz] = ['DNZ'];
  }
  // Exclave: a coastal POL state that does not touch Germany, farthest north, goes to GER.
  const exclave = [...Array(stateCount).keys()]
    .filter((s) => pol(s) && coastal[s] && ![...stateNbrs[s]!].some(ger))
    .sort((a, b) => stateCy[a]! - stateCy[b]!)[0];
  if (exclave !== undefined) {
    ownerTag[exclave] = 'GER';
    coresOf[exclave] = ['GER'];
  }
  // Disputed border states get a second core.
  for (let s = 0; s < stateCount; s++) {
    for (const t of [...stateNbrs[s]!].sort((a, b) => a - b)) {
      if (ownerTag[t] !== ownerTag[s] && rand() < 0.08 && coresOf[s]!.length === 1) {
        coresOf[s]!.push(ownerTag[t]!);
      }
    }
  }

  // Terrain from elevation and moisture noise at each province's centroid.
  const terrainOf = new Array<string>(n);
  for (let i = 0; i < n; i++) {
    if (kind[i] === WATER) {
      terrainOf[i] = 'ocean';
      continue;
    }
    if (kind[i] === LAKE) {
      terrainOf[i] = 'lake';
      continue;
    }
    const e = fbm(cx[i]! / 90, cy[i]! / 90, SEED + 31, 4);
    const m = fbm(cx[i]! / 70, cy[i]! / 70, SEED + 47, 4);
    if (e > 0.66) terrainOf[i] = 'mountains';
    else if (e > 0.58) terrainOf[i] = 'hills';
    else if (m > 0.62) terrainOf[i] = 'forest';
    else if (m < 0.33 && cy[i]! > H * 0.7) terrainOf[i] = 'desert';
    else if (m < 0.36 && e < 0.4) terrainOf[i] = 'marsh';
    else terrainOf[i] = 'plains';
  }

  // Victory points: the largest province of each state; capitals (biggest state) score more.
  const vp = new Map<number, number>();
  const capitalState = new Map<string, number>();
  for (let s = 0; s < stateCount; s++) {
    const t = ownerTag[s]!;
    const prev = capitalState.get(t);
    const area = (x: number) => stateProvinces[x]!.reduce((a, p) => a + count[p]!, 0);
    if (prev === undefined || area(s) > area(prev)) capitalState.set(t, s);
  }
  const capitals = new Set(capitalState.values());
  for (let s = 0; s < stateCount; s++) {
    const ps = [...stateProvinces[s]!].sort((a, b) => count[b]! - count[a]! || a - b);
    const main = ps[0]!;
    if (capitals.has(s)) {
      vp.set(main, 20 + Math.floor(rand() * 4) * 10);
      terrainOf[main] = 'urban';
    } else if (rand() < 0.7) {
      vp.set(main, 1 + Math.floor(rand() * 5));
      if (rand() < 0.25) terrainOf[main] = 'urban';
    }
  }

  // Colors: unique, deterministic.
  const usedColors = new Set<number>();
  const colors = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let c: number;
    do c = Math.floor(rand() * 0xffffff) + 1;
    while (usedColors.has(c));
    usedColors.add(c);
    colors[i] = c;
  }

  // Names and ids.
  const usedNames = new Set<string>();
  const stateName = Array.from({ length: stateCount }, () => makeName(rand, usedNames));
  const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const stateId = stateName.map(slug);
  const provinceId = (i: number) => i + 1;
  const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

  // --- Write files ---
  mkdirSync(join(outDir, 'map'), { recursive: true });
  mkdirSync(join(outDir, 'common'), { recursive: true });
  mkdirSync(join(outDir, 'history'), { recursive: true });

  const rgb = new Uint8Array(W * H * 3);
  for (let p = 0; p < W * H; p++) {
    const c = colors[pixelProvince[p]!]!;
    rgb[p * 3] = c >> 16;
    rgb[p * 3 + 1] = (c >> 8) & 255;
    rgb[p * 3 + 2] = c & 255;
  }
  writeFileSync(join(outDir, 'map/provinces.png'), encodePng(W, H, rgb, 3));

  const kindName = (k: number) => (k === LAND ? 'land' : k === WATER ? 'sea' : 'lake');
  const csv = ['id,color,kind,terrain,state'];
  for (let i = 0; i < n; i++) {
    const st = kind[i] === LAND ? stateId[stateOf[i]!]! : '';
    csv.push(`${provinceId(i)},${hex(colors[i]!)},${kindName(kind[i]!)},${terrainOf[i]},${st}`);
  }
  writeFileSync(join(outDir, 'map/provinces.csv'), csv.join('\n') + '\n');

  const header = '# Generated by tools/make-sample-map.ts. Do not edit by hand; rerun the tool.\n';
  const states = [header + 'states:'];
  for (let s = 0; s < stateCount; s++) {
    const ps = stateProvinces[s]!.map(provinceId).sort((a, b) => a - b);
    const vps = stateProvinces[s]!.filter((p) => vp.has(p)).map(
      (p) => `${provinceId(p)}: ${vp.get(p)}`,
    );
    const manpower = Math.round((ps.length * (150000 + rand() * 250000)) / 1000) * 1000;
    states.push(`  - id: ${stateId[s]}`);
    states.push(`    name: ${stateName[s]}`);
    states.push(`    provinces: [${ps.join(', ')}]`);
    states.push(`    manpower: ${manpower}`);
    if (vps.length > 0) states.push(`    victory_points: { ${vps.join(', ')} }`);
  }
  writeFileSync(join(outDir, 'map/states.yaml'), states.join('\n') + '\n');

  writeFileSync(
    join(outDir, 'common/map.yaml'),
    header +
      [
        'defines:',
        '  map:',
        '    image: map/provinces.png',
        `    width: ${W}`,
        `    height: ${H}`,
        '    projection: equirectangular',
        '    standard_parallel: 50',
        '    lon_min: -5',
        '    lon_max: 30',
        '    lat_max: 62',
      ].join('\n') +
      '\n',
  );

  const setup = [
    header + 'setups:',
    "  - id: '1936'",
    '    name: Sample Scenario',
    "    start_date: '1936-01-01'",
    '    states:',
  ];
  for (let s = 0; s < stateCount; s++) {
    setup.push(
      `      ${stateId[s]}: { owner: ${ownerTag[s]}, cores: [${coresOf[s]!.join(', ')}] }`,
    );
  }
  writeFileSync(join(outDir, 'history/1936.yaml'), setup.join('\n') + '\n');

  writeFileSync(
    join(outDir, 'mod.json'),
    JSON.stringify(
      {
        id: 'sample-map',
        name: 'Sample Map (synthetic)',
        version: '0.0.1',
        dependencies: ['core'],
        loadAfter: [],
      },
      null,
      2,
    ) + '\n',
  );

  console.log(
    `Wrote ${outDir}: ${W}×${H}, ${n} provinces (${land.length} land), ${stateCount} states`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  generate(process.argv[2] ?? 'content/samples/sample-map');
}
