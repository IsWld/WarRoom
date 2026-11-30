import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COUNTER_W, groupUnits, hitCounter, placeCounters } from '../src/map/units.ts';
import type { UnitView } from '../src/sim/protocol.ts';

const view: UnitView = {
  id: Int32Array.from([10, 11, 12, 13]),
  owner: Uint16Array.from([1, 1, 2, 1]),
  location: Int32Array.from([5, 5, 5, 7]),
  target: Int32Array.from([-1, -1, -1, 9]),
  strength: Int32Array.from([1000, 500, 1000, 800]),
  organization: Int32Array.from([600, 400, 1000, 0]),
  battles: Int32Array.from([5]),
};

test('divisions group into one stack per province and owner', () => {
  const stacks = groupUnits(view);
  assert.deepEqual(
    stacks.map((s) => [s.province, s.owner, s.ids, s.strength, s.organization, s.moving, s.target]),
    [
      [5, 1, [10, 11], 750, 500, false, -1],
      [5, 2, [12], 1000, 1000, false, -1],
      [7, 1, [13], 800, 0, true, 9],
    ],
  );
});

test('stacks in one province sit side by side and can be clicked', () => {
  const cx = new Float32Array(10);
  const cy = new Float32Array(10);
  cx[5] = 100;
  cy[5] = 100;
  cx[7] = 300;
  cy[7] = 100;
  const cam = { x: 200, y: 100, zoom: 1 };
  const placed = placeCounters(groupUnits(view), cx, cy, cam, { width: 400, height: 200 });
  assert.equal(placed.length, 3);
  const [a, b] = placed;
  assert.ok(a!.x + COUNTER_W <= b!.x, 'no overlap');
  assert.equal(hitCounter(placed, b!.x + 2, b!.y + 2)?.stack.owner, 2);
  assert.equal(hitCounter(placed, 0, 0), null);
});
