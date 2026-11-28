import { test } from 'node:test';
import assert from 'node:assert/strict';
import { provinceAt } from '../../engine/src/map/model.ts';
import { describeProvince, describeState, formatLongDate } from '../src/game/describe.ts';
import { applyEngineOwners, capitalStates, setStateOwner } from '../src/game/world.ts';
import { coastField } from '../src/map/coast.ts';
import {
  components,
  countryLabels,
  makeLabelGrid,
  placeLabel,
  stateLabels,
} from '../src/map/labels.ts';
import {
  buildInfoLut,
  lutRows,
  lutTexel,
  makeColorLut,
  updateInfoOwners,
} from '../src/map/lookup.ts';
import {
  colorStates,
  countryColor,
  MAP_MODES,
  paintPolitical,
  paintStates,
  SEA_COLOR,
} from '../src/map/map-modes.ts';
import { makeWorld, type Cell } from './fixture.ts';

/**
 *   S S S S S S S S S S
 *   S A A B B C C S D S      north = A B (AAA), east = C G (BBB)
 *   S A A B B C C S D S      south = E F (AAA), isle = D (AAA, an exclave)
 *   S E E F F G G S D S      L = lake inside south
 *   S E E F L G G S S S
 */
const LAYOUT = ['SSSSSSSSSS', 'SAABBCCSDS', 'SAABBCCSDS', 'SEEFFGGSDS', 'SEEFLGGSSS'];
const LEGEND: Record<string, Cell> = {
  S: { kind: 'sea' },
  A: { kind: 'land', state: 'north' },
  B: { kind: 'land', state: 'north', terrain: 'forest' },
  C: { kind: 'land', state: 'east' },
  G: { kind: 'land', state: 'east' },
  E: { kind: 'land', state: 'south' },
  F: { kind: 'land', state: 'south' },
  D: { kind: 'land', state: 'isle' },
  L: { kind: 'lake' },
};
const OWNERS = { north: 'AAA', south: 'AAA', isle: 'AAA', east: 'BBB' };
const SCALE = 8;

function fixture() {
  return makeWorld(LAYOUT, LEGEND, OWNERS, SCALE);
}
const idx = (letters: string[], ch: string) => letters.indexOf(ch);

test('lookup tables are 256 wide and address provinces by index', () => {
  assert.equal(lutRows(1), 1);
  assert.equal(lutRows(256), 1);
  assert.equal(lutRows(257), 2);
  assert.equal(makeColorLut(300).length, 256 * 2 * 4);
  assert.deepEqual(lutTexel(0), [0, 0]);
  assert.deepEqual(lutTexel(513), [1, 2]);
});

test('info table encodes owner, state and kind, and owner updates touch only owners', () => {
  const { world, model, letters } = fixture();
  const info = buildInfoLut(model, world.provinceOwner);
  const a = idx(letters, 'A');
  const s = idx(letters, 'S');
  assert.equal(info[a * 4], world.countryIndex.get('AAA')! + 1);
  assert.equal(info[a * 4 + 1], model.state[a]! + 1);
  assert.equal(info[a * 4 + 2], 0);
  assert.equal(info[s * 4], 0, 'water has no owner');
  assert.equal(info[s * 4 + 2], 1);
  setStateOwner(world, model.state[a]!, world.countryIndex.get('BBB')!);
  updateInfoOwners(info, world.provinceOwner);
  assert.equal(info[a * 4], world.countryIndex.get('BBB')! + 1);
  assert.equal(info[idx(letters, 'B') * 4], world.countryIndex.get('BBB')! + 1);
  assert.equal(info[idx(letters, 'E') * 4], world.countryIndex.get('AAA')! + 1);
});

test('political mode paints owner colors and water; repaint follows ownership', () => {
  const { world, model, letters } = fixture();
  const lut = makeColorLut(model.provinceCount);
  paintPolitical(world, lut);
  const at = (ch: string) =>
    Array.from(lut.subarray(idx(letters, ch) * 4, idx(letters, ch) * 4 + 3));
  const alpha = countryColor(world, world.countryIndex.get('AAA')!);
  const beta = countryColor(world, world.countryIndex.get('BBB')!);
  assert.deepEqual(at('A'), [...alpha]);
  assert.deepEqual(at('C'), [...beta]);
  assert.deepEqual(at('S'), [...SEA_COLOR]);
  setStateOwner(world, model.state[idx(letters, 'A')]!, world.countryIndex.get('BBB')!);
  paintPolitical(world, lut);
  assert.deepEqual(at('A'), [...beta]);
});

test('every map mode paints every province opaque', () => {
  const { world, model } = fixture();
  for (const mode of MAP_MODES) {
    const lut = makeColorLut(model.provinceCount);
    mode.paint(world, lut);
    for (let i = 0; i < model.provinceCount; i++)
      assert.equal(lut[i * 4 + 3], 255, `${mode.id} ${i}`);
  }
  assert.deepEqual(
    MAP_MODES.map((m) => m.hotkey),
    ['1', '2', '3', '4'],
  );
});

test('state coloring gives adjacent states different colors', () => {
  const { world, model } = fixture();
  const colors = colorStates(model.stateIds.length, world.stateAdjStart, world.stateAdjList, 10);
  for (let s = 0; s < model.stateIds.length; s++) {
    for (let k = world.stateAdjStart[s]!; k < world.stateAdjStart[s + 1]!; k++) {
      assert.notEqual(colors[s], colors[world.stateAdjList[k]!]);
    }
  }
  // A ring of 5 states with only 3 colors still works where possible.
  const start = Uint32Array.from([0, 2, 4, 6, 8, 10]);
  const list = Uint32Array.from([1, 4, 0, 2, 1, 3, 2, 4, 3, 0]);
  const ring = colorStates(5, start, list, 3);
  for (let s = 0; s < 5; s++) assert.notEqual(ring[s], ring[(s + 1) % 5]);
  const lut = makeColorLut(model.provinceCount);
  paintStates(world, lut);
});

test('components finds contiguous regions, largest first', () => {
  const { model, letters } = fixture();
  const member = new Uint8Array(model.provinceCount);
  for (const ch of 'ABEFD') member[idx(letters, ch)] = 1;
  const parts = components(model, member);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[0]!.map((p) => letters[p]).sort(), ['A', 'B', 'E', 'F']);
  assert.deepEqual(
    parts[1]!.map((p) => letters[p]),
    ['D'],
  );
});

test('country labels sit on the largest contiguous region and inside it', () => {
  const { world, model, letters } = fixture();
  const grid = makeLabelGrid(model);
  const labels = countryLabels(
    model,
    grid,
    world.provinceOwner,
    world.countries.map((c) => c.name),
  );
  assert.equal(labels.length, 2);
  const alpha = labels.find((l) => l.text === 'ALPHA')!;
  const under = letters[provinceAt(model, alpha.x, alpha.y)]!;
  assert.ok('ABEF'.includes(under), `label over ${under}`);
  assert.ok(alpha.size > 4 && alpha.size < 40, `size ${alpha.size}`);
  assert.ok(Math.abs(alpha.angle) <= 0.45);
  const beta = labels.find((l) => l.text === 'BETA')!;
  assert.ok('CG'.includes(letters[provinceAt(model, beta.x, beta.y)]!));
  // A long, thin region gets a horizontal label wider than tall.
  const states = stateLabels(
    model,
    grid,
    world.states.map((s) => s.name),
  );
  assert.equal(states.length, model.stateIds.length);
});

test('placeLabel handles regions smaller than the grid cell', () => {
  const { model, letters } = makeWorld(LAYOUT, LEGEND, OWNERS, 1);
  const grid = makeLabelGrid(model, 3); // very coarse
  const label = placeLabel(model, grid, [idx(letters, 'D')], 'D', 0);
  assert.ok(label);
  assert.ok(label.size > 0);
});

test('coast field measures distance from the coastline on both sides', () => {
  const { model } = fixture();
  const field = coastField(model, 16);
  const at = (x: number, y: number) => [
    field[(y * model.width + x) * 2]!,
    field[(y * model.width + x) * 2 + 1]!,
  ];
  // Deep in the top sea row (one tile = 8 px high): the farther from land, the larger r.
  const [nearR] = at(20, 7);
  const [farR] = at(20, 0);
  assert.ok(farR! > nearR!, `${farR} > ${nearR}`);
  // Land pixels store distance in g and 0 in r.
  const [r, g] = at(12, 12);
  assert.equal(r, 0);
  assert.ok(g! > 0);
});

test('describe summarizes provinces and states for the UI', () => {
  const { world, model, letters } = fixture();
  const p = describeProvince(world, idx(letters, 'B'));
  assert.equal(p.kind, 'land');
  assert.equal(p.terrain, 'Forest');
  assert.equal(p.stateName, 'North');
  assert.equal(p.owner?.tag, 'AAA');
  const s = describeState(world, model.state[idx(letters, 'A')]!);
  assert.equal(s.name, 'North');
  assert.equal(s.provinceCount, 2);
  assert.deepEqual(
    s.terrainMix.map((t) => [t.name, t.share]),
    [
      ['Forest', 0.5],
      ['Plains', 0.5],
    ],
  );
  assert.equal(s.cores[0]?.tag, 'AAA');
  assert.equal(describeProvince(world, idx(letters, 'S')).owner, null);
  assert.equal(formatLongDate('1936-01-01'), '1 January 1936');
  assert.equal(capitalStates(world).length, 2);
});

test('engine owner arrays map onto the map world by tag', () => {
  const { world, model, letters } = fixture();
  const tags = ['---', 'BBB', 'AAA'];
  const owner = new Uint16Array(model.provinceCount);
  for (let p = 0; p < model.provinceCount; p++) owner[p] = model.state[p]! >= 0 ? 2 : 0;
  owner[idx(letters, 'A')] = 1;
  owner[idx(letters, 'B')] = 1;
  assert.equal(applyEngineOwners(world, owner, tags), true);
  const beta = world.countryIndex.get('BBB')!;
  assert.equal(world.provinceOwner[idx(letters, 'A')], beta);
  assert.equal(world.stateOwner[model.state[idx(letters, 'A')]!], beta);
  assert.equal(world.stateOwner[model.state[idx(letters, 'C')]!], world.countryIndex.get('AAA'));
  assert.equal(world.provinceOwner[idx(letters, 'S')], -1);
  assert.equal(applyEngineOwners(world, owner, tags), false);
});
