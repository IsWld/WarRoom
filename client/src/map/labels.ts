/**
 * Label placement for country and state names. Pure functions (no DOM): given a set of
 * provinces, find a good anchor, angle and font size in map pixels. The canvas drawing lives
 * in label-layer.ts.
 *
 * Method: provinces are rasterized onto a coarse grid (one cell = a few map pixels). For the
 * region to label we compute a chamfer distance transform (distance to the region's edge),
 * principal axes of its cells (for a gentle rotation along elongated shapes), then take the
 * chord through the most "inner" point along that axis. Font size is limited by both the
 * chord length and the local thickness.
 */
import type { MapModel } from '../../../engine/src/map/model.ts';

export interface LabelGrid {
  /** Map pixels per cell side. */
  cell: number;
  cols: number;
  rows: number;
  /** Province index at the center of each cell. */
  province: Uint16Array;
}

export interface PlacedLabel {
  text: string;
  /** Anchor (text center) in map pixels. */
  x: number;
  y: number;
  /** Rotation in radians, clockwise on screen, within ±MAX_ANGLE. */
  angle: number;
  /** Font size in map pixels that fits the region. */
  size: number;
  /** Country or state index the label belongs to. */
  owner: number;
}

export type ModelForLabels = Pick<
  MapModel,
  | 'width'
  | 'height'
  | 'pixelProvince'
  | 'provinceCount'
  | 'adjStart'
  | 'adjList'
  | 'pixelCount'
  | 'centroidX'
  | 'centroidY'
  | 'minX'
  | 'minY'
  | 'maxX'
  | 'maxY'
>;

export const MAX_ANGLE = 0.45;

/** Estimated text width in em for an uppercase, letter-spaced label. */
export function defaultEmWidth(text: string): number {
  return text.length * 0.78 + 0.4;
}

export function makeLabelGrid(model: ModelForLabels, maxCells = 640): LabelGrid {
  const cell = Math.max(1, Math.ceil(Math.max(model.width, model.height) / maxCells));
  const cols = Math.ceil(model.width / cell);
  const rows = Math.ceil(model.height / cell);
  const province = new Uint16Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    const y = Math.min(model.height - 1, Math.floor((r + 0.5) * cell));
    for (let c = 0; c < cols; c++) {
      const x = Math.min(model.width - 1, Math.floor((c + 0.5) * cell));
      province[r * cols + c] = model.pixelProvince[y * model.width + x]!;
    }
  }
  return { cell, cols, rows, province };
}

/**
 * Connected components of a province set over the adjacency graph. `member[p]` marks the set.
 * Components are returned largest first (by pixel count), provinces in ascending order.
 */
export function components(model: ModelForLabels, member: Uint8Array): number[][] {
  const seen = new Uint8Array(model.provinceCount);
  const result: { list: number[]; area: number }[] = [];
  for (let start = 0; start < model.provinceCount; start++) {
    if (!member[start] || seen[start]) continue;
    const list = [start];
    seen[start] = 1;
    let area = 0;
    for (let q = 0; q < list.length; q++) {
      const p = list[q]!;
      area += model.pixelCount[p]!;
      for (let k = model.adjStart[p]!; k < model.adjStart[p + 1]!; k++) {
        const n = model.adjList[k]!;
        if (member[n] && !seen[n]) {
          seen[n] = 1;
          list.push(n);
        }
      }
    }
    list.sort((a, b) => a - b);
    result.push({ list, area });
  }
  result.sort((a, b) => b.area - a.area || a.list[0]! - b.list[0]!);
  return result.map((r) => r.list);
}

/** Places one label over the provinces in `region` (dense indices). */
export function placeLabel(
  model: ModelForLabels,
  grid: LabelGrid,
  region: readonly number[],
  text: string,
  owner: number,
  emWidth: (text: string) => number = defaultEmWidth,
): PlacedLabel | null {
  if (region.length === 0) return null;
  const member = new Uint8Array(model.provinceCount);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let area = 0;
  let sx = 0;
  let sy = 0;
  for (const p of region) {
    member[p] = 1;
    x0 = Math.min(x0, model.minX[p]!);
    y0 = Math.min(y0, model.minY[p]!);
    x1 = Math.max(x1, model.maxX[p]!);
    y1 = Math.max(y1, model.maxY[p]!);
    area += model.pixelCount[p]!;
    sx += model.centroidX[p]! * model.pixelCount[p]!;
    sy += model.centroidY[p]! * model.pixelCount[p]!;
  }
  const { cell, cols } = grid;
  // Local window over the region's bounding box, with a one-cell empty border.
  const c0 = Math.floor(x0 / cell) - 1;
  const r0 = Math.floor(y0 / cell) - 1;
  const w = Math.floor(x1 / cell) - c0 + 2;
  const h = Math.floor(y1 / cell) - r0 + 2;
  const inside = new Uint8Array(w * h);
  let count = 0;
  let mx = 0;
  let my = 0;
  for (let r = 1; r < h - 1; r++) {
    const gr = r0 + r;
    if (gr < 0 || gr >= grid.rows) continue;
    for (let c = 1; c < w - 1; c++) {
      const gc = c0 + c;
      if (gc < 0 || gc >= cols) continue;
      if (member[grid.province[gr * cols + gc]!]) {
        inside[r * w + c] = 1;
        count++;
        mx += c;
        my += r;
      }
    }
  }
  if (count < 3) {
    // Smaller than the grid can resolve: label at the centroid, sized by area.
    const side = Math.sqrt(area);
    return {
      text,
      x: sx / area,
      y: sy / area,
      angle: 0,
      size: Math.min(side * 0.5, (side * 0.9) / emWidth(text)),
      owner,
    };
  }
  mx /= count;
  my /= count;

  // Chamfer 3-4 distance to the nearest outside cell.
  const dist = new Uint16Array(w * h);
  for (let i = 0; i < w * h; i++) dist[i] = inside[i] ? 0xffff : 0;
  const relax = (i: number, j: number, cost: number) => {
    const v = dist[j]! + cost;
    if (v < dist[i]!) dist[i] = v;
  };
  for (let r = 1; r < h - 1; r++) {
    for (let c = 1; c < w - 1; c++) {
      const i = r * w + c;
      if (!inside[i]) continue;
      relax(i, i - 1, 3);
      relax(i, i - w, 3);
      relax(i, i - w - 1, 4);
      relax(i, i - w + 1, 4);
    }
  }
  for (let r = h - 2; r >= 1; r--) {
    for (let c = w - 2; c >= 1; c--) {
      const i = r * w + c;
      if (!inside[i]) continue;
      relax(i, i + 1, 3);
      relax(i, i + w, 3);
      relax(i, i + w + 1, 4);
      relax(i, i + w - 1, 4);
    }
  }

  // Principal axes of the region's cells.
  let cxx = 0;
  let cyy = 0;
  let cxy = 0;
  for (let r = 1; r < h - 1; r++) {
    for (let c = 1; c < w - 1; c++) {
      if (!inside[r * w + c]) continue;
      const dx = c - mx;
      const dy = r - my;
      cxx += dx * dx;
      cyy += dy * dy;
      cxy += dx * dy;
    }
  }
  const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  const tr = (cxx + cyy) / count;
  const det = (cxx * cyy - cxy * cxy) / (count * count);
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l1 = tr / 2 + disc;
  const l2 = Math.max(1e-6, tr / 2 - disc);
  const elongation = Math.sqrt(l1 / l2);
  let angle = elongation < 1.35 ? 0 : Math.max(-MAX_ANGLE, Math.min(MAX_ANGLE, theta));
  if (Math.abs(angle) < 0.06) angle = 0;

  // Most inner cell, nudged toward the region's center of mass.
  let best = -1;
  let bestScore = -Infinity;
  const spread = Math.sqrt(tr) + 1;
  for (let r = 1; r < h - 1; r++) {
    for (let c = 1; c < w - 1; c++) {
      const i = r * w + c;
      if (!inside[i]) continue;
      const score =
        dist[i]! / 3 - (0.6 * Math.hypot(c - mx, r - my) * Math.sqrt(count)) / (spread * 8);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
  }
  const bc = (best % w) + 0.5;
  const br = Math.floor(best / w) + 0.5;
  const isInside = (c: number, r: number) => {
    const ci = Math.floor(c);
    const ri = Math.floor(r);
    return ci >= 0 && ri >= 0 && ci < w && ri < h && inside[ri * w + ci] === 1;
  };
  // Chord along a direction: walk until two consecutive steps leave the region.
  const reachAlong = (dx: number, dy: number) => {
    let misses = 0;
    let last = 0;
    for (let step = 0.5; step < w + h; step += 0.5) {
      if (isInside(bc + dx * step, br + dy * step)) {
        last = step;
        misses = 0;
      } else if (++misses >= 3) break;
    }
    return last;
  };
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const fwd = reachAlong(ux, uy);
  const back = reachAlong(-ux, -uy);
  const up = reachAlong(-uy, ux);
  const down = reachAlong(uy, -ux);
  const length = fwd + back + 1;
  const thickness = Math.min(up + down + 1, ((dist[best]! / 3) * 2 + 1) * 1.25);
  // Center the text on the chord.
  const shift = (fwd - back) / 2;
  const shiftN = (up - down) / 2;
  const cx = bc + ux * shift - uy * shiftN * 0.5;
  const cy = br + uy * shift + ux * shiftN * 0.5;
  const size = Math.min((length * 0.82) / emWidth(text), thickness * 0.6);
  return {
    text,
    x: (c0 + cx) * cell,
    y: (r0 + cy) * cell,
    angle,
    size: size * cell,
    owner,
  };
}

/** One label per country, on its largest contiguous land region. */
export function countryLabels(
  model: ModelForLabels,
  grid: LabelGrid,
  provinceOwner: Int32Array,
  names: readonly string[],
  emWidth?: (text: string) => number,
): PlacedLabel[] {
  const byCountry: number[][] = names.map(() => []);
  for (let p = 0; p < model.provinceCount; p++) {
    const o = provinceOwner[p]!;
    if (o >= 0 && o < names.length) byCountry[o]!.push(p);
  }
  const labels: PlacedLabel[] = [];
  const member = new Uint8Array(model.provinceCount);
  byCountry.forEach((provinces, country) => {
    if (provinces.length === 0) return;
    for (const p of provinces) member[p] = 1;
    const largest = components(model, member)[0]!;
    for (const p of provinces) member[p] = 0;
    const label = placeLabel(model, grid, largest, names[country]!.toUpperCase(), country, emWidth);
    if (label) labels.push(label);
  });
  return labels;
}

/** One label per state over all of its provinces. */
export function stateLabels(
  model: ModelForLabels & Pick<MapModel, 'stateProvinceStart' | 'stateProvinceList'>,
  grid: LabelGrid,
  names: readonly string[],
  emWidth?: (text: string) => number,
): PlacedLabel[] {
  const labels: PlacedLabel[] = [];
  for (let s = 0; s < names.length; s++) {
    const region = Array.from(
      model.stateProvinceList.subarray(
        model.stateProvinceStart[s]!,
        model.stateProvinceStart[s + 1]!,
      ),
    );
    const label = placeLabel(model, grid, region, names[s]!, s, emWidth);
    if (label) labels.push(label);
  }
  return labels;
}
