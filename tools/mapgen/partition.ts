/**
 * Splitting regions into provinces and repairing the result:
 *
 * - `geodesicVoronoi`: every pixel of a region joins the seed it can reach most cheaply
 *   while staying inside the region (so cells never jump across water or other states).
 * - `lloydSeeds`: moves seeds to the (weighted) centroid of their cells for even shapes.
 * - `fixConnectivity`: guarantees every label is one 4-connected area.
 * - `mergeSmall`: removes labels below a minimum size.
 */
import { nextInt, type RngState } from '../../engine/src/rng.ts';
import { components } from './raster.ts';

/** Scratch buffers shared by repeated partition calls on one image. */
export interface PartitionScratch {
  width: number;
  height: number;
  /** mark[p] === token for pixels of the region being partitioned. */
  mark: Int32Array;
  dist: Int32Array;
  token: number;
}

export function makeScratch(width: number, height: number): PartitionScratch {
  return {
    width,
    height,
    mark: new Int32Array(width * height),
    dist: new Int32Array(width * height),
    token: 0,
  };
}

const BUCKETS = 64;

/**
 * Assigns each pixel in `pixels` to the index of the nearest seed (geodesic distance with
 * 8-neighbor steps inside the region). `cost` (values 4..8) scales the step cost per pixel,
 * which makes borders wiggle; pass null for uniform cost. Writes seed indices into `out`.
 * Pixels a seed cannot reach keep -1.
 */
export function geodesicVoronoi(
  s: PartitionScratch,
  pixels: Int32Array,
  seeds: Int32Array,
  cost: Uint8Array | null,
  out: Int32Array,
): void {
  const { width, height, mark, dist } = s;
  const token = ++s.token;
  for (let i = 0; i < pixels.length; i++) {
    const p = pixels[i]!;
    mark[p] = token;
    dist[p] = 0x7fffffff;
    out[p] = -1;
  }
  const buckets: number[][] = Array.from({ length: BUCKETS }, () => []);
  let pending = 0;
  for (let i = 0; i < seeds.length; i++) {
    const p = seeds[i]!;
    if (mark[p] !== token || dist[p] === 0) continue;
    dist[p] = 0;
    out[p] = i;
    buckets[0]!.push(p);
    pending++;
  }
  let d = 0;
  while (pending > 0) {
    const bucket = buckets[d % BUCKETS]!;
    while (bucket.length > 0) {
      const p = bucket.pop()!;
      pending--;
      if (dist[p] !== d) continue;
      const label = out[p]!;
      const x = p % width;
      const y = (p - x) / width;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const q = ny * width + nx;
          if (mark[q] !== token) continue;
          const c = cost ? cost[q]! : 6;
          const nd = d + (dx !== 0 && dy !== 0 ? 7 * c : 5 * c) / 4;
          const ndi = nd | 0;
          if (ndi < dist[q]!) {
            dist[q] = ndi;
            out[q] = label;
            buckets[ndi % BUCKETS]!.push(q);
            pending++;
          }
        }
      }
    }
    d++;
  }
}

/** Picks `k` distinct random pixels of the region as initial seeds. */
export function randomSeeds(rng: RngState, pixels: Int32Array, k: number): Int32Array {
  const n = Math.min(k, pixels.length);
  const chosen = new Set<number>();
  const out = new Int32Array(n);
  let i = 0;
  while (i < n) {
    const p = pixels[nextInt(rng, pixels.length)]!;
    if (chosen.has(p)) continue;
    chosen.add(p);
    out[i++] = p;
  }
  return out;
}

/**
 * One Lloyd step: each seed moves to the pixel of its cell nearest the cell's centroid
 * (weighted by `weight` when given). Seeds whose cell is empty stay where they are.
 */
export function lloydSeeds(
  width: number,
  pixels: Int32Array,
  labels: Int32Array,
  seeds: Int32Array,
  weight?: Float32Array,
): Int32Array {
  const k = seeds.length;
  const sx = new Float64Array(k);
  const sy = new Float64Array(k);
  const sw = new Float64Array(k);
  for (let i = 0; i < pixels.length; i++) {
    const p = pixels[i]!;
    const l = labels[p]!;
    if (l < 0) continue;
    const w = weight ? weight[p]! : 1;
    sx[l]! += (p % width) * w;
    sy[l]! += Math.floor(p / width) * w;
    sw[l]! += w;
  }
  const best = new Float64Array(k).fill(Infinity);
  const out = Int32Array.from(seeds);
  for (let i = 0; i < pixels.length; i++) {
    const p = pixels[i]!;
    const l = labels[p]!;
    if (l < 0 || sw[l] === 0) continue;
    const dx = (p % width) - sx[l]! / sw[l]!;
    const dy = Math.floor(p / width) - sy[l]! / sw[l]!;
    const dd = dx * dx + dy * dy;
    if (dd < best[l]!) {
      best[l] = dd;
      out[l] = p;
    }
  }
  return out;
}

/**
 * Makes every label one 4-connected area. For each label the largest piece stays; every
 * other piece joins the neighboring label (allowed by `sameGroup`) it shares the longest
 * border with. A piece with no allowed neighbor gets a fresh label from `newLabel`.
 * Pixels labeled -1 are ignored. Returns the number of pieces moved.
 */
export function fixConnectivity(
  labels: Int32Array,
  width: number,
  height: number,
  sameGroup: (a: number, b: number) => boolean,
  newLabel: (from: number) => number,
): number {
  let moved = 0;
  for (let iteration = 0; iteration < 20; iteration++) {
    const c = components(labels, width, height, -1);
    // Largest component of each label.
    const main = new Map<number, number>();
    for (let i = 0; i < c.count; i++) {
      const l = c.value[i]!;
      const m = main.get(l);
      if (m === undefined || c.size[i]! > c.size[m]!) main.set(l, i);
    }
    const isMain = new Uint8Array(c.count);
    for (const m of main.values()) isMain[m] = 1;
    let fragments = 0;
    for (let i = 0; i < c.count; i++) if (!isMain[i]) fragments++;
    if (fragments === 0) break;
    // Border lengths from each fragment to neighboring labels.
    const borders = new Map<number, Map<number, number>>();
    const total = width * height;
    const count = (a: number, q: number, la: number) => {
      const lb = labels[q]!;
      if (lb < 0 || lb === la || !sameGroup(la, lb)) return;
      let m = borders.get(a);
      if (!m) borders.set(a, (m = new Map()));
      m.set(lb, (m.get(lb) ?? 0) + (isMain[c.comp[q]!] ? 2 : 1));
    };
    for (let p = 0; p < total; p++) {
      const a = c.comp[p]!;
      if (a < 0 || isMain[a]) continue;
      const la = labels[p]!;
      const x = p % width;
      if (x > 0) count(a, p - 1, la);
      if (x < width - 1) count(a, p + 1, la);
      if (p >= width) count(a, p - width, la);
      if (p + width < total) count(a, p + width, la);
    }
    const target = new Int32Array(c.count).fill(-2);
    for (let i = 0; i < c.count; i++) {
      if (isMain[i]) continue;
      const m = borders.get(i);
      let best = -1;
      let bestLen = -1;
      if (m) {
        for (const [l, len] of [...m.entries()].sort((x, y) => x[0] - y[0])) {
          if (len > bestLen) {
            best = l;
            bestLen = len;
          }
        }
      }
      target[i] = best >= 0 ? best : newLabel(c.value[i]!);
      moved++;
    }
    for (let p = 0; p < total; p++) {
      const a = c.comp[p]!;
      if (a >= 0 && target[a]! !== -2) labels[p] = target[a]!;
    }
  }
  return moved;
}

/**
 * Merges labels with fewer than `minSize` pixels into the allowed neighbor they share the
 * longest border with, smallest first. Labels without an allowed neighbor are kept.
 * Returns the number of labels removed.
 */
export function mergeSmall(
  labels: Int32Array,
  width: number,
  height: number,
  minSize: number,
  sameGroup: (a: number, b: number) => boolean,
): number {
  let removed = 0;
  for (let pass = 0; pass < 50; pass++) {
    const total = width * height;
    const size = new Map<number, number>();
    for (let p = 0; p < total; p++) {
      const l = labels[p]!;
      if (l >= 0) size.set(l, (size.get(l) ?? 0) + 1);
    }
    const small = new Set<number>();
    for (const [l, n] of size) if (n < minSize) small.add(l);
    if (small.size === 0) break;
    const borders = new Map<number, Map<number, number>>();
    const count = (la: number, q: number) => {
      const lb = labels[q]!;
      if (lb < 0 || lb === la || !sameGroup(la, lb)) return;
      let m = borders.get(la);
      if (!m) borders.set(la, (m = new Map()));
      m.set(lb, (m.get(lb) ?? 0) + 1);
    };
    for (let p = 0; p < total; p++) {
      const la = labels[p]!;
      if (!small.has(la)) continue;
      const x = p % width;
      if (x > 0) count(la, p - 1);
      if (x < width - 1) count(la, p + 1);
      if (p >= width) count(la, p - width);
      if (p + width < total) count(la, p + width);
    }
    // Smallest first; a label that receives a merge this pass is not merged away itself.
    const order = [...small].sort((a, b) => size.get(a)! - size.get(b)! || a - b);
    const target = new Map<number, number>();
    const receiving = new Set<number>();
    for (const l of order) {
      if (receiving.has(l)) continue;
      const m = borders.get(l);
      if (!m) continue;
      let best = -1;
      let bestLen = -1;
      for (const [nb, len] of [...m.entries()].sort((x, y) => x[0] - y[0])) {
        if (target.has(nb)) continue;
        if (len > bestLen) {
          best = nb;
          bestLen = len;
        }
      }
      if (best < 0) continue;
      target.set(l, best);
      receiving.add(best);
    }
    if (target.size === 0) break;
    for (let p = 0; p < total; p++) {
      const t = target.get(labels[p]!);
      if (t !== undefined) labels[p] = t;
    }
    removed += target.size;
  }
  return removed;
}
