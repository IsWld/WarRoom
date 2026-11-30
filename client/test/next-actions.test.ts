import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CountryView } from '../../engine/src/view.ts';
import { nextActions, tabBadges } from '../src/game/next-actions.ts';

function view(over: Partial<CountryView> = {}): CountryView {
  return {
    tag: 'GER',
    ideology: 'fascism',
    stability: 0.5,
    warSupport: 0.5,
    politicalPower: 100,
    manpower: 1000,
    industry: { civilian: 10, military: 5, consumerGoods: 2, trade: 0, construction: 8 },
    resources: [],
    stockpile: [],
    lines: [{ equipment: 'infantry_equipment', factories: 5, efficiency: 0.5 }],
    construction: [{ state: 'a', building: 'civilian_factory', progress: 0.1 }],
    training: [],
    buildable: [{ state: 'a', building: 'civilian_factory', level: 1 }],
    spirits: [],
    focus: { id: 'f', progress: 1, days: 70 },
    completedFocuses: [],
    availableFocuses: [],
    tree: [],
    research: [{ tech: 't', progress: 0, cost: 100 }],
    techs: [],
    availableTechs: ['t2'],
    decisions: [],
    pendingEvents: [],
    stats: { provinces: 10, controlled: 10, divisions: 5 },
    diplomacy: {
      tension: 0,
      faction: null,
      overlord: null,
      subjects: [],
      wars: [],
      warGoals: [],
      justifying: [],
      guarantees: [],
      invites: [],
      capitulations: [],
    },
    ...over,
  };
}

test('a country with everything assigned has nothing to do', () => {
  assert.deepEqual(nextActions(view()), []);
});

test('open decisions come out in priority order with tab badges', () => {
  const v = view({
    focus: null,
    availableFocuses: ['a', 'b'],
    research: [null, null],
    lines: [],
    construction: [],
    pendingEvents: ['e'],
    decisions: [{ id: 'd', cost: 50, available: true }],
  });
  const actions = nextActions(v);
  assert.deepEqual(
    actions.map((a) => a.text),
    [
      'An event is waiting for your answer',
      'Pick a national focus (2 available)',
      '2 research slots empty',
      '5 military factories idle',
      'Construction queue is empty',
      '1 decision available',
    ],
  );
  const badges = tabBadges(actions);
  assert.equal(badges.get('Overview'), 2);
  assert.equal(badges.get('Focus'), 1);
});
