import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '../../engine/src/rng.ts';
import { fixConnectivity, geodesicVoronoi, makeScratch, mergeSmall } from '../mapgen/partition.ts';
import { partitionRegion } from '../mapgen/generate.ts';
import { components } from '../mapgen/raster.ts';

function regionsPerLabel(labels: Int32Array, w: number, h: number): Map<number, number> {
  const c = components(labels, w, h, -1);
  const n = new Map<number, number>();
  for (let k = 0; k < c.count; k++) n.set(c.value[k]!, (n.get(c.value[k]!) ?? 0) + 1);
  return n;
}

test('fixConnectivity moves detached pieces to the neighbor with the longest border', () => {
  const w = 6;
  const h = 3;
  // Label 1 has a stray pixel inside label 2's area.
  const labels = Int32Array.from([1, 1, 2, 2, 1, 2, 1, 1, 2, 2, 2, 2, 1, 1, 2, 2, 2, 2]);
  const moved = fixConnectivity(
    labels,
    w,
    h,
    () => true,
    () => -1,
  );
  assert.equal(moved, 1);
  assert.equal(labels[4], 2);
  for (const n of regionsPerLabel(labels, w, h).values()) assert.equal(n, 1);
});

test('fixConnectivity respects groups and creates new labels for isolated pieces', () => {
  const w = 5;
  const h = 1;
  // Label 0 is split by label 9, which is in another group.
  const labels = Int32Array.from([0, 0, 9, 0, 0]);
  let next = 10;
  const created: number[] = [];
  fixConnectivity(
    labels,
    w,
    h,
    (a, b) => (a === 9) === (b === 9),
    (from) => {
      created.push(from);
      return next++;
    },
  );
  assert.deepEqual(created, [0]);
  assert.equal(new Set([labels[0], labels[1]]).size, 1);
  assert.equal(new Set([labels[3], labels[4]]).size, 1);
  assert.notEqual(labels[0], labels[3]);
});

test('mergeSmall merges labels below the minimum into a neighbor', () => {
  const w = 5;
  const h = 2;
  const labels = Int32Array.from([1, 1, 1, 3, 2, 1, 1, 1, 2, 2]);
  const removed = mergeSmall(labels, w, h, 2, () => true);
  assert.equal(removed, 1);
  assert.ok(!labels.includes(3));
});

test('geodesic cells never cross outside the region and partitions stay connected', () => {
  const w = 40;
  const h = 20;
  // A U-shaped region: two arms joined at the bottom.
  const region: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) if (y >= 15 || x < 10 || x >= 30) region.push(y * w + x);
  const pixels = Int32Array.from(region);
  const labels = new Int32Array(w * h).fill(-1);
  const scratch = makeScratch(w, h);
  geodesicVoronoi(scratch, pixels, Int32Array.from([0, 39]), null, labels);
  // The top of the right arm is far from the left seed through the region.
  assert.equal(labels[5 * w + 30], 1);
  assert.equal(labels[5 * w + 9], 0);
  assert.equal(labels[5 * w + 20], -1, 'outside the region');

  partitionRegion(scratch, createRng(1), pixels, 6, null, labels, 3);
  for (let i = 0; i < w * h; i++) if (!region.includes(i)) labels[i] = -1;
  fixConnectivity(
    labels,
    w,
    h,
    () => true,
    () => -1,
  );
  const counts = regionsPerLabel(labels, w, h);
  for (const n of counts.values()) assert.equal(n, 1);
  assert.ok(counts.size >= 5);
});

test('partitionRegion is deterministic for a seed', () => {
  const w = 30;
  const h = 30;
  const pixels = Int32Array.from({ length: w * h }, (_, i) => i);
  const a = new Int32Array(w * h);
  const b = new Int32Array(w * h);
  partitionRegion(makeScratch(w, h), createRng(7), pixels, 5, null, a, 3);
  partitionRegion(makeScratch(w, h), createRng(7), pixels, 5, null, b, 3);
  assert.deepEqual(a, b);
});
