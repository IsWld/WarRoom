/**
 * Per-province lookup tables uploaded to the GPU. Province index i lives at texel
 * (i % 256, floor(i / 256)) of a 256-wide texture. Pure functions, no WebGL here.
 */
import type { MapModel } from '../../../engine/src/map/model.ts';

export const LUT_WIDTH = 256;

export function lutRows(provinceCount: number): number {
  return Math.max(1, Math.ceil(provinceCount / LUT_WIDTH));
}

/** RGBA8 color table: 4 bytes per province, padded to a whole number of rows. */
export function makeColorLut(provinceCount: number): Uint8Array {
  return new Uint8Array(LUT_WIDTH * lutRows(provinceCount) * 4);
}

/** Texel of a province in a lookup texture. */
export function lutTexel(index: number): [number, number] {
  return [index % LUT_WIDTH, Math.floor(index / LUT_WIDTH)];
}

/**
 * RGBA16UI info table the shader uses to classify borders:
 *   r = owner country index + 1 (0 = none), g = state index + 1 (0 = water),
 *   b = kind (0 land, 1 sea, 2 lake), a = terrain index.
 */
export function buildInfoLut(
  model: Pick<MapModel, 'provinceCount' | 'state' | 'kind' | 'terrain'>,
  provinceOwner: Int32Array,
  out: Uint16Array = new Uint16Array(LUT_WIDTH * lutRows(model.provinceCount) * 4),
): Uint16Array {
  for (let i = 0; i < model.provinceCount; i++) {
    const o = i * 4;
    out[o] = provinceOwner[i]! + 1;
    out[o + 1] = model.state[i]! + 1;
    out[o + 2] = model.kind[i]!;
    out[o + 3] = model.terrain[i]!;
  }
  return out;
}

/** Writes owner values only (r channel), for fast ownership repaints. */
export function updateInfoOwners(info: Uint16Array, provinceOwner: Int32Array): void {
  for (let i = 0; i < provinceOwner.length; i++) info[i * 4] = provinceOwner[i]! + 1;
}

/**
 * Occupation table for the renderer: for each province controlled by someone other than its
 * owner, the controller's color with alpha 255; zero elsewhere. Indices are engine country
 * indices (0 = nobody).
 */
export function buildOccupationLut(
  owner: ArrayLike<number>,
  controller: ArrayLike<number>,
  colorOf: (country: number) => readonly [number, number, number] | undefined,
  out: Uint8Array,
): boolean {
  out.fill(0);
  let any = false;
  for (let i = 0; i < owner.length; i++) {
    const c = controller[i]!;
    if (c === 0 || c === owner[i]) continue;
    const color = colorOf(c);
    if (!color) continue;
    out.set([color[0], color[1], color[2], 255], i * 4);
    any = true;
  }
  return any;
}
