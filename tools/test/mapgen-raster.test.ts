import { test } from 'node:test';
import assert from 'node:assert/strict';
import { components, distanceTo, fillPolygon, nearestFill } from '../mapgen/raster.ts';

const square = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];

test('fillPolygon covers pixels whose centers are inside', () => {
  const w = 10;
  const h = 10;
  const img = new Uint8Array(w * h);
  const n = fillPolygon(img, w, h, [square(2, 3, 6, 5)], 1);
  assert.equal(n, 8); // 4 columns × 2 rows
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      assert.equal(img[y * w + x], x >= 2 && x < 6 && y >= 3 && y < 5 ? 1 : 0, `${x},${y}`);
});

test('fillPolygon leaves holes empty (even-odd) and clips at the image edge', () => {
  const w = 12;
  const h = 12;
  const img = new Int32Array(w * h);
  fillPolygon(img, w, h, [square(-5, -5, 10, 10), square(3, 3, 6, 6)], 7);
  assert.equal(img[0], 7);
  assert.equal(img[4 * w + 4], 0, 'hole stays empty');
  assert.equal(img[9 * w + 9], 7);
  assert.equal(img[10 * w + 10], 0, 'outside the outer ring');
  let count = 0;
  for (const v of img) if (v === 7) count++;
  assert.equal(count, 100 - 9);
});

test('fillPolygon handles triangles and shared vertices without gaps', () => {
  const w = 20;
  const h = 20;
  const img = new Uint8Array(w * h);
  // Two triangles sharing an edge fill the square exactly once each.
  fillPolygon(img, w, h, [[0, 0, 20, 0, 20, 20]], 1);
  fillPolygon(img, w, h, [[0, 0, 20, 20, 0, 20]], 2);
  for (const v of img) assert.notEqual(v, 0);
});

test('components labels 4-connected regions; diagonal pixels are separate', () => {
  const w = 4;
  const values = Int32Array.from([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 0, 1, 2, 2, 0, 0]);
  const c = components(values, w, 4, 0);
  // 1 at (0,0); 1 at (1,1); vertical 1s at x=3; 2s at the bottom.
  assert.equal(c.count, 4);
  assert.deepEqual([...c.size].sort(), [1, 1, 2, 3]);
  assert.equal(c.comp[1], -1);
});

test('nearestFill gives unlabeled pixels the nearest label', () => {
  const w = 5;
  const labels = Int32Array.from([0, -1, -1, -1, 1]);
  const fillable = new Uint8Array(5).fill(1);
  assert.equal(nearestFill(labels, w, 1, fillable), 0);
  assert.deepEqual([...labels], [0, 0, 0, 1, 1]);
});

test('distanceTo approximates Euclidean distance', () => {
  const w = 21;
  const src = new Uint8Array(w * w);
  src[10 * w + 10] = 1;
  const d = distanceTo(src, w, w);
  assert.equal(d[10 * w + 10], 0);
  assert.equal(d[10 * w + 15], 5);
  assert.ok(Math.abs(d[0]! - Math.hypot(10, 10)) < 1);
});
