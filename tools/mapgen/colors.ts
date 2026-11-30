/**
 * Deterministic province colors and a smooth value-noise field.
 */
import { nextU32, type RngState } from '../../engine/src/rng.ts';

/**
 * Returns `count` unique 24-bit colors (0xRRGGBB) from the generator. Near-black colors
 * (r + g + b < 30) are skipped so province colors never look like an "empty" pixel.
 */
export function uniqueColors(rng: RngState, count: number): number[] {
  const used = new Set<number>();
  const out: number[] = [];
  while (out.length < count) {
    const c = nextU32(rng) & 0xffffff;
    if (used.has(c)) continue;
    if ((c >> 16) + ((c >> 8) & 0xff) + (c & 0xff) < 30) continue;
    used.add(c);
    out.push(c);
  }
  return out;
}

export function colorHex(c: number): string {
  return '#' + c.toString(16).padStart(6, '0');
}

function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 0x1_0000_0000;
}

/**
 * Two-octave value noise in [0, 1) for every pixel, with feature size `cell` pixels.
 * Pure integer hashing, so it is identical on every machine.
 */
export function valueNoise(
  width: number,
  height: number,
  cell: number,
  seed: number,
): Float32Array {
  const out = new Float32Array(width * height);
  const octaves: [number, number][] = [
    [cell, 0.65],
    [cell / 3, 0.35],
  ];
  for (const [size, amp] of octaves) {
    for (let y = 0; y < height; y++) {
      const gy = y / size;
      const y0 = Math.floor(gy);
      const ty = gy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < width; x++) {
        const gx = x / size;
        const x0 = Math.floor(gx);
        const tx = gx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const a = hash2(x0, y0, seed);
        const b = hash2(x0 + 1, y0, seed);
        const c = hash2(x0, y0 + 1, seed);
        const d = hash2(x0 + 1, y0 + 1, seed);
        const v = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
        out[y * width + x]! += v * amp;
      }
    }
  }
  return out;
}
