/**
 * Raster primitives for the map generator: polygon scanline fill, connected components,
 * nearest-label fill and chamfer distance. Everything works on flat row-major typed arrays
 * of size width × height and is deterministic.
 */

/** A ring as a flat list of pixel coordinates: [x0, y0, x1, y1, ...]. Closing is implicit. */
export type Ring = ArrayLike<number>;

/**
 * Scanline-fills one polygon (outer ring plus holes, even-odd rule) and calls `span` for
 * every run of covered pixels. A pixel is covered when its center (x + 0.5, y + 0.5) is
 * inside. Coordinates are in pixel units; anything outside the image is clipped.
 */
export function rasterizeSpans(
  rings: readonly Ring[],
  width: number,
  height: number,
  span: (y: number, x0: number, x1: number) => void,
): void {
  let ymin = Infinity;
  let ymax = -Infinity;
  for (const r of rings) {
    for (let i = 1; i < r.length; i += 2) {
      const y = r[i]!;
      if (y < ymin) ymin = y;
      if (y > ymax) ymax = y;
    }
  }
  const r0 = Math.max(0, Math.ceil(ymin - 0.5));
  const r1 = Math.min(height - 1, Math.ceil(ymax - 0.5) - 1);
  if (r1 < r0) return;
  const rows = r1 - r0 + 1;
  // Pass 1: count crossings per row; pass 2: store them.
  const counts = new Int32Array(rows + 1);
  forEachCrossing(rings, r0, r1, (row) => {
    counts[row - r0 + 1]!++;
  });
  for (let i = 1; i <= rows; i++) counts[i]! += counts[i - 1]!;
  const xs = new Float64Array(counts[rows]!);
  const fillPos = counts.slice(0, rows);
  forEachCrossing(rings, r0, r1, (row, x) => {
    xs[fillPos[row - r0]!++] = x;
  });
  for (let i = 0; i < rows; i++) {
    const a = counts[i]!;
    const b = counts[i + 1]!;
    if (b - a < 2) continue;
    const list = xs.subarray(a, b).sort();
    for (let k = 0; k + 1 < list.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(list[k]! - 0.5));
      const x1 = Math.min(width - 1, Math.ceil(list[k + 1]! - 0.5) - 1);
      if (x1 >= x0) span(r0 + i, x0, x1);
    }
  }
}

function forEachCrossing(
  rings: readonly Ring[],
  r0: number,
  r1: number,
  visit: (row: number, x: number) => void,
): void {
  for (const r of rings) {
    const n = r.length >> 1;
    if (n < 3) continue;
    for (let i = 0; i < n; i++) {
      const j = i === n - 1 ? 0 : i + 1;
      const x1 = r[2 * i]!;
      const y1 = r[2 * i + 1]!;
      const x2 = r[2 * j]!;
      const y2 = r[2 * j + 1]!;
      if (y1 === y2) continue;
      const lo = Math.min(y1, y2);
      const hi = Math.max(y1, y2);
      // Rows whose center line y + 0.5 lies in [lo, hi): half-open so shared vertices count once.
      const ra = Math.max(r0, Math.ceil(lo - 0.5));
      const rb = Math.min(r1, Math.ceil(hi - 0.5) - 1);
      const slope = (x2 - x1) / (y2 - y1);
      for (let row = ra; row <= rb; row++) visit(row, x1 + (row + 0.5 - y1) * slope);
    }
  }
}

/** Fills a polygon into `target` with `value`. Returns the number of pixels written. */
export function fillPolygon(
  target: Int32Array | Uint8Array | Uint16Array,
  width: number,
  height: number,
  rings: readonly Ring[],
  value: number,
): number {
  let n = 0;
  rasterizeSpans(rings, width, height, (y, x0, x1) => {
    target.fill(value, y * width + x0, y * width + x1 + 1);
    n += x1 - x0 + 1;
  });
  return n;
}

export interface Components {
  /** Component index per pixel, or -1 for ignored pixels. */
  comp: Int32Array;
  /** Value of `values` for each component. */
  value: Int32Array;
  size: Int32Array;
  /** One pixel of each component (the first found in row-major order). */
  first: Int32Array;
  count: number;
}

/**
 * Labels 4-connected regions of equal value. Pixels whose value equals `ignore` get -1.
 * Components are numbered in row-major order of their first pixel, so the result is stable.
 */
export function components(
  values: Int32Array,
  width: number,
  height: number,
  ignore = -1,
): Components {
  const total = width * height;
  const comp = new Int32Array(total).fill(-1);
  const stack = new Int32Array(total);
  const value: number[] = [];
  const size: number[] = [];
  const first: number[] = [];
  let count = 0;
  for (let start = 0; start < total; start++) {
    const v = values[start]!;
    if (v === ignore || comp[start] !== -1) continue;
    let sp = 0;
    stack[sp++] = start;
    comp[start] = count;
    let n = 0;
    while (sp > 0) {
      const p = stack[--sp]!;
      n++;
      const x = p % width;
      if (x > 0 && comp[p - 1] === -1 && values[p - 1] === v) {
        comp[p - 1] = count;
        stack[sp++] = p - 1;
      }
      if (x < width - 1 && comp[p + 1] === -1 && values[p + 1] === v) {
        comp[p + 1] = count;
        stack[sp++] = p + 1;
      }
      if (p >= width && comp[p - width] === -1 && values[p - width] === v) {
        comp[p - width] = count;
        stack[sp++] = p - width;
      }
      if (p + width < total && comp[p + width] === -1 && values[p + width] === v) {
        comp[p + width] = count;
        stack[sp++] = p + width;
      }
    }
    value.push(v);
    size.push(n);
    first.push(start);
    count++;
  }
  return {
    comp,
    value: Int32Array.from(value),
    size: Int32Array.from(size),
    first: Int32Array.from(first),
    count,
  };
}

/**
 * Gives every pixel with `labels[p] < 0` and `fillable[p] !== 0` the label of the nearest
 * labeled pixel, growing breadth-first (4-neighbors) through pixels where `passable` is
 * non-zero (all pixels when omitted). Ties go to the label that arrives first in scan order.
 * Returns how many fillable pixels stayed unlabeled (unreachable).
 */
export function nearestFill(
  labels: Int32Array,
  width: number,
  height: number,
  fillable: Uint8Array,
  passable?: Uint8Array,
): number {
  const total = width * height;
  const owner = Int32Array.from(labels);
  let queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  for (let p = 0; p < total; p++) if (owner[p]! >= 0) queue[tail++] = p;
  const visit = (q: number, l: number) => {
    if (owner[q]! >= 0) return;
    if (passable && passable[q] === 0 && fillable[q] === 0) return;
    owner[q] = l;
    if (tail >= queue.length) {
      const bigger = new Int32Array(queue.length * 2);
      bigger.set(queue);
      queue = bigger;
    }
    queue[tail++] = q;
  };
  while (head < tail) {
    const p = queue[head++]!;
    const l = owner[p]!;
    const x = p % width;
    if (x > 0) visit(p - 1, l);
    if (x < width - 1) visit(p + 1, l);
    if (p >= width) visit(p - width, l);
    if (p + width < total) visit(p + width, l);
  }
  let missing = 0;
  for (let p = 0; p < total; p++) {
    if (fillable[p] !== 0 && labels[p]! < 0) {
      if (owner[p]! >= 0) labels[p] = owner[p]!;
      else missing++;
    }
  }
  return missing;
}

/**
 * Chamfer (3-4) distance in pixels from every pixel to the nearest pixel where
 * `source[p] !== 0`. Approximates Euclidean distance within a few percent.
 */
export function distanceTo(source: Uint8Array, width: number, height: number): Float32Array {
  const INF = 1e9;
  const d = new Float32Array(width * height);
  for (let p = 0; p < d.length; p++) d[p] = source[p] !== 0 ? 0 : INF;
  const A = 3;
  const B = 4;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      let v = d[p]!;
      if (v === 0) continue;
      if (x > 0) v = Math.min(v, d[p - 1]! + A);
      if (y > 0) {
        v = Math.min(v, d[p - width]! + A);
        if (x > 0) v = Math.min(v, d[p - width - 1]! + B);
        if (x < width - 1) v = Math.min(v, d[p - width + 1]! + B);
      }
      d[p] = v;
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const p = y * width + x;
      let v = d[p]!;
      if (v === 0) continue;
      if (x < width - 1) v = Math.min(v, d[p + 1]! + A);
      if (y < height - 1) {
        v = Math.min(v, d[p + width]! + A);
        if (x < width - 1) v = Math.min(v, d[p + width + 1]! + B);
        if (x > 0) v = Math.min(v, d[p + width - 1]! + B);
      }
      d[p] = v;
    }
  }
  for (let p = 0; p < d.length; p++) d[p] = d[p]! / A;
  return d;
}
