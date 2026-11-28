/**
 * Coast distance field for water and coastal shading. For every map pixel it stores the
 * distance to the nearest pixel of the other kind (land vs. water), in texels scaled so that
 * `maxDistance` maps to 255. Two channels: r = distance for water pixels (0 on land),
 * g = distance for land pixels (0 on water). Computed once at load: coasts never move.
 */
import { KIND_LAND, type MapModel } from '../../../engine/src/map/model.ts';

/** Chamfer 3-4 distance transform from boundary pixels. Returns RG8 data. */
export function coastField(
  model: Pick<MapModel, 'width' | 'height' | 'pixelProvince' | 'kind'>,
  maxDistance: number,
): Uint8Array {
  const { width: w, height: h, pixelProvince, kind } = model;
  const total = w * h;
  const land = new Uint8Array(total);
  for (let p = 0; p < total; p++) land[p] = kind[pixelProvince[p]!] === KIND_LAND ? 1 : 0;

  // Distances in thirds of a texel; boundary pixels (touching the other kind) start at 1.5.
  const INF = 0xffff;
  const d = new Uint16Array(total).fill(INF);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const l = land[p]!;
      if (
        (x > 0 && land[p - 1] !== l) ||
        (x + 1 < w && land[p + 1] !== l) ||
        (y > 0 && land[p - w] !== l) ||
        (y + 1 < h && land[p + w] !== l)
      ) {
        d[p] = 1; // ~0.5 texel: the coast runs along the pixel edge
      }
    }
  }
  const relax = (p: number, q: number, cost: number) => {
    const v = d[q]! + cost;
    if (v < d[p]!) d[p] = v;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (x > 0) relax(p, p - 1, 3);
      if (y > 0) {
        relax(p, p - w, 3);
        if (x > 0) relax(p, p - w - 1, 4);
        if (x + 1 < w) relax(p, p - w + 1, 4);
      }
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const p = y * w + x;
      if (x + 1 < w) relax(p, p + 1, 3);
      if (y + 1 < h) {
        relax(p, p + w, 3);
        if (x + 1 < w) relax(p, p + w + 1, 4);
        if (x > 0) relax(p, p + w - 1, 4);
      }
    }
  }
  const out = new Uint8Array(total * 2);
  const scale = 255 / (maxDistance * 3);
  for (let p = 0; p < total; p++) {
    const v = d[p]! === INF ? 255 : Math.min(255, Math.round(d[p]! * scale));
    out[p * 2 + (land[p] ? 1 : 0)] = v;
  }
  return out;
}
