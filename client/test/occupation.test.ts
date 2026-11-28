import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildOccupationLut, makeColorLut } from '../src/map/lookup.ts';

test('only provinces held by someone other than the owner are marked', () => {
  const out = makeColorLut(4);
  const colors: Record<number, [number, number, number]> = { 1: [10, 20, 30], 2: [40, 50, 60] };
  const any = buildOccupationLut([1, 1, 2, 0], [1, 2, 2, 0], (c) => colors[c], out);
  assert.equal(any, true);
  assert.deepEqual([...out.subarray(0, 16)], [0, 0, 0, 0, 40, 50, 60, 255, 0, 0, 0, 0, 0, 0, 0, 0]);
});
