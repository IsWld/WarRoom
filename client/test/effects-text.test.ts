import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availableFrom, describeEffects, type Names } from '../src/game/effects-text.ts';

const id = (x: string) => x.replace(/_/g, ' ');
const names: Names = {
  spirit: id,
  tech: id,
  ideology: id,
  equipment: id,
  building: id,
  template: id,
  state: id,
  country: (t) => ({ GER: 'Germany', SPN: 'Nationalist Spain' })[t] ?? t,
  event: id,
  spiritModifiers: () => ({ production_output: 0.1, stability: -0.05 }),
};

test('effects read as plain sentences, flags left out', () => {
  assert.deepEqual(
    describeEffects(
      [
        { add_war_support: 0.05, set_flag: 'x' },
        { add_political_power: 50 },
        { add_spirit: 'four_year_plan' },
        { add_divisions: { template: 'infantry_division', count: 2, state: 'andalusia' } },
        { SPN: { declare_war_on: 'GER' } },
        { if: { limit: {}, then: { add_manpower: 1000 } } },
      ],
      names,
    ),
    [
      '+5% war support',
      '+50 political power',
      'New spirit: four year plan (+10% factory output, −5% stability)',
      '2 × infantry division appear in andalusia',
      'Nationalist Spain: War with Germany',
      'If conditions hold: +1,000 manpower',
    ],
  );
  assert.equal(availableFrom({ date_after: '1938-03-01', has_flag: 'y' }), '1938-03-01');
  assert.equal(availableFrom(undefined), null);
});
