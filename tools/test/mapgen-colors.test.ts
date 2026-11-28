import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '../../engine/src/rng.ts';
import { colorHex, uniqueColors, valueNoise } from '../mapgen/colors.ts';
import { assignStateIds, direction } from '../mapgen/generate.ts';

test('uniqueColors gives distinct, non-near-black, deterministic colors', () => {
  const a = uniqueColors(createRng(5), 5000);
  assert.equal(new Set(a).size, 5000);
  for (const c of a) assert.ok((c >> 16) + ((c >> 8) & 0xff) + (c & 0xff) >= 30);
  assert.deepEqual(uniqueColors(createRng(5), 5000), a);
  assert.equal(colorHex(0x0a0b0c), '#0a0b0c');
});

test('valueNoise stays in [0, 1) and is reproducible', () => {
  const n = valueNoise(64, 32, 10, 3);
  for (const v of n) assert.ok(v >= 0 && v < 1);
  assert.deepEqual(valueNoise(64, 32, 10, 3), n);
});

test('assignStateIds makes unique lowercase slugs', () => {
  assert.deepEqual(assignStateIds(['Île-de-France', 'Łódź', "Arkhangel'sk", 'Moscow', 'Moscow']), [
    'ile_de_france',
    'lodz',
    'arkhangel_sk',
    'moscow',
    'moscow_2',
  ]);
});

test('direction names compass points with y growing south', () => {
  assert.equal(direction(0, -10, 10), 'North');
  assert.equal(direction(10, 10, 10), 'Southeast');
  assert.equal(direction(0.1, 0, 10), 'Central');
});
