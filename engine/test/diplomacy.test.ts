import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDivision } from '../src/divisions.ts';
import { alliesOf, DIPLOMACY_SYSTEMS, factionOf, overlordOf } from '../src/diplomacy.ts';
import { toFixed } from '../src/fixed.ts';
import { hashState } from '../src/hash.ts';
import { POLITICS_SYSTEMS } from '../src/politics.ts';
import { replay } from '../src/replay.ts';
import { parseSave, serializeSave, createSave } from '../src/save.ts';
import { evaluate, execute } from '../src/script.ts';
import { GameSession } from '../src/session.ts';
import { atWar, createState } from '../src/state.ts';
import { EMPTY_WORLD, type World } from '../src/world.ts';

// Countries: 1 GER, 2 POL, 3 ENG, 4 FRA, 5 ITA, 6 CZE. Each owns 5 provinces.
const TAGS = ['GER', 'POL', 'ENG', 'FRA', 'ITA', 'CZE'];
const world: World = {
  ...EMPTY_WORLD,
  ideologyIds: ['democratic', 'fascism'],
  ideologies: [
    { id: 'democratic', name: 'Democratic', justify_tension: 0.5, modifiers: {} },
    { id: 'fascism', name: 'Fascist', modifiers: {} },
  ],
};
const SYSTEMS = [...POLITICS_SYSTEMS, ...DIPLOMACY_SYSTEMS];

function newSession(humans: string[] = ['GER', 'POL', 'ENG', 'FRA', 'ITA', 'CZE']) {
  const owners = TAGS.flatMap((t) => [t, t, t, t, t]);
  const state = createState({
    seed: 5,
    startDay: -12419,
    countryTags: TAGS,
    provinceCount: owners.length,
    owners,
  });
  const s = new GameSession(state, 5, { world, systems: SYSTEMS });
  for (const tag of humans) s.execute([{ type: 'SetHuman', country: tag, human: true }]);
  // Germany and Italy are fascist; everyone else democratic.
  s.state.politics[1]!.ideology = 1;
  s.state.politics[5]!.ideology = 1;
  for (const p of s.state.politics) p.politicalPower = toFixed(500);
  return s;
}

const prov = (country: number, k: number) => (country - 1) * 5 + k;
const rejected = (s: GameSession, c: Parameters<GameSession['execute']>[0][number]) =>
  s.execute([c]).rejected[0]?.reason ?? null;

test('war needs a justified war goal; justification takes time and political power', () => {
  const s = newSession();
  assert.equal(
    rejected(s, { type: 'DeclareWar', country: 'GER', target: 'POL' }),
    'No war goal against the target',
  );
  assert.equal(
    rejected(s, { type: 'JustifyWarGoal', country: 'GER', target: 'POL', goal: 'conquest' }),
    null,
  );
  assert.equal(s.state.politics[1]!.politicalPower, toFixed(450));
  assert.equal(
    rejected(s, { type: 'JustifyWarGoal', country: 'GER', target: 'CZE', goal: 'puppet' }),
    'Already justifying a war goal',
  );
  s.advance(24 * 29);
  assert.equal(
    rejected(s, { type: 'DeclareWar', country: 'GER', target: 'POL' }),
    'No war goal against the target',
  );
  s.advance(24 * 2);
  assert.equal(rejected(s, { type: 'DeclareWar', country: 'GER', target: 'POL' }), null);
  assert.ok(atWar(s.state, 1, 2));
  assert.ok(s.state.diplomacy.tension > 0, 'tension rose');
});

test('democracies cannot justify until world tension is high enough', () => {
  const s = newSession();
  assert.equal(
    rejected(s, { type: 'JustifyWarGoal', country: 'ENG', target: 'GER', goal: 'conquest' }),
    'World tension is too low',
  );
  s.state.diplomacy.tension = toFixed(0.6);
  assert.equal(
    rejected(s, { type: 'JustifyWarGoal', country: 'ENG', target: 'GER', goal: 'conquest' }),
    null,
  );
});

test('guarantees and factions bring allies into a war', () => {
  const s = newSession();
  s.execute([
    { type: 'CreateFaction', country: 'ENG', name: 'Allies' },
    { type: 'Guarantee', country: 'ENG', target: 'POL' },
    { type: 'CreateFaction', country: 'GER', name: 'Axis' },
    { type: 'InviteToFaction', country: 'GER', target: 'ITA' },
    { type: 'InviteToFaction', country: 'ENG', target: 'FRA' },
  ]);
  // Humans answer invitations.
  assert.equal(factionOf(s.state, 5), undefined, 'waiting for an answer');
  s.execute([
    { type: 'AnswerInvite', country: 'ITA', leader: 'GER', accept: true },
    { type: 'AnswerInvite', country: 'FRA', leader: 'ENG', accept: true },
  ]);
  assert.deepEqual(factionOf(s.state, 5)?.members, [1, 5]);
  s.execute([{ type: 'AddWarGoal', country: 'GER', target: 'POL', goal: 'conquest' }]);
  s.execute([{ type: 'DeclareWar', country: 'GER', target: 'POL' }]);
  for (const [a, b] of [
    [1, 2],
    [1, 3],
    [1, 4],
    [5, 2],
    [5, 3],
    [5, 4],
  ] as const) {
    assert.ok(atWar(s.state, a, b), `${TAGS[a - 1]} vs ${TAGS[b - 1]}`);
  }
  assert.ok(!atWar(s.state, 1, 6), 'Czechoslovakia stays out');
  assert.ok(!atWar(s.state, 3, 4), 'allies are not at war');
});

test('AI countries accept faction invites only from the same ideology', () => {
  const s = newSession(['GER', 'ENG']);
  s.execute([
    { type: 'CreateFaction', country: 'GER', name: 'Axis' },
    { type: 'InviteToFaction', country: 'GER', target: 'ITA' },
    { type: 'InviteToFaction', country: 'GER', target: 'CZE' },
  ]);
  assert.deepEqual(factionOf(s.state, 1)?.members, [1, 5]);
  assert.equal(factionOf(s.state, 6), undefined);
});

test('a country capitulates when most of it is occupied; conquest goals take the land', () => {
  const s = newSession();
  s.execute([
    { type: 'AddWarGoal', country: 'GER', target: 'POL', goal: 'conquest' },
    { type: 'DeclareWar', country: 'GER', target: 'POL' },
  ]);
  addDivision(s.state.divisions, {
    owner: 2,
    template: 0,
    location: prov(2, 4),
    strength: 1000,
    organization: 1000,
  });
  for (const k of [0, 1, 2, 3]) s.state.provinces.controller[prov(2, k)] = 1;
  s.advance(24); // 4/5 = 0.8: capitulation
  assert.ok(s.state.diplomacy.capitulations.includes(2));
  assert.ok(!atWar(s.state, 1, 2), 'peace');
  for (const k of [0, 1, 2, 3])
    assert.equal(s.state.provinces.owner[prov(2, k)], 1, 'Germany keeps what it holds');
  assert.equal(s.state.provinces.owner[prov(2, 4)], 2, 'Poland keeps the rest');
  assert.equal(s.state.provinces.controller[prov(2, 4)], 2);
});

test('a puppet war goal makes the loser a subject that fights for its overlord', () => {
  const s = newSession();
  s.execute([
    { type: 'AddWarGoal', country: 'GER', target: 'CZE', goal: 'puppet' },
    { type: 'DeclareWar', country: 'GER', target: 'CZE' },
    { type: 'AddWarGoal', country: 'GER', target: 'POL', goal: 'conquest' },
  ]);
  for (const k of [0, 1, 2, 3, 4]) s.state.provinces.controller[prov(6, k)] = 1;
  s.advance(24);
  assert.equal(overlordOf(s.state, 6), 1);
  for (const k of [0, 1, 2, 3, 4])
    assert.equal(s.state.provinces.controller[prov(6, k)], 6, 'land returned');
  assert.ok(alliesOf(s.state, 1).includes(6));
  assert.equal(
    rejected(s, { type: 'DeclareWar', country: 'CZE', target: 'POL' }),
    'Subjects cannot declare war',
  );
  assert.equal(rejected(s, { type: 'DeclareWar', country: 'GER', target: 'POL' }), null);
  assert.ok(atWar(s.state, 6, 2), 'the subject joins its overlord');
});

test('a fully occupied country with no remaining land is annexed and removed', () => {
  const s = newSession();
  s.execute([
    { type: 'AddWarGoal', country: 'GER', target: 'POL', goal: 'conquest' },
    { type: 'Guarantee', country: 'ENG', target: 'POL' },
    { type: 'DeclareWar', country: 'GER', target: 'POL' },
  ]);
  addDivision(s.state.divisions, {
    owner: 2,
    template: 0,
    location: prov(2, 0),
    strength: 1000,
    organization: 1000,
  });
  for (const k of [0, 1, 2, 3, 4]) s.state.provinces.controller[prov(2, k)] = 1;
  s.advance(24);
  assert.ok(!s.state.provinces.owner.includes(2), 'Poland is gone');
  assert.equal(s.state.divisions.count, 0, 'its army is gone');
  assert.deepEqual(s.state.diplomacy.guarantees, [], 'the guarantee lapsed');
  assert.ok(atWar(s.state, 1, 3), 'the guarantor fights on');
});

test('AI declares war once its war goal is ready and it is strong enough', () => {
  const s = newSession(['POL']);
  s.execute([{ type: 'AddWarGoal', country: 'GER', target: 'POL', goal: 'conquest' }]);
  s.advance(24);
  assert.ok(!atWar(s.state, 1, 2), 'no army, no war');
  for (let k = 0; k < 3; k++)
    addDivision(s.state.divisions, {
      owner: 1,
      template: 0,
      location: prov(1, k),
      strength: 1000,
      organization: 1000,
    });
  s.advance(24);
  assert.ok(atWar(s.state, 1, 2));
});

test('diplomacy scripts: triggers and effects', () => {
  const s = newSession();
  const noop = () => {};
  execute(
    s.state,
    world,
    1,
    [
      { create_faction: 'Axis' },
      { add_to_faction: 'ITA' },
      { create_war_goal: { target: 'POL', type: 'conquest' } },
      { puppet: 'CZE' },
      { add_tension: 0.3 },
    ],
    noop,
  );
  assert.ok(
    evaluate(s.state, world, 1, {
      is_in_faction: true,
      is_faction_leader: true,
      is_in_faction_with: 'ITA',
      has_war_goal_on: 'POL',
    }),
  );
  assert.ok(evaluate(s.state, world, 6, { is_subject: true, is_subject_of: 'GER' }));
  assert.ok(evaluate(s.state, world, 1, { tension_above: 0.3 }));
  execute(s.state, world, 1, [{ declare_war_on: 'POL' }], noop);
  assert.ok(atWar(s.state, 1, 2) && atWar(s.state, 5, 2) && atWar(s.state, 6, 2));
});

test('diplomacy survives a save round trip and replays exactly', () => {
  const s = newSession(['POL']);
  s.execute([
    { type: 'CreateFaction', country: 'GER', name: 'Axis' },
    { type: 'JustifyWarGoal', country: 'GER', target: 'POL', goal: 'conquest' },
  ]);
  for (let k = 0; k < 3; k++)
    addDivision(s.state.divisions, {
      owner: 1,
      template: 0,
      location: prov(1, k),
      strength: 1000,
      organization: 1000,
    });
  s.advance(24 * 40);
  assert.ok(atWar(s.state, 1, 2));
  const loaded = parseSave(
    serializeSave(
      createSave(s.state, s.log, 5, {
        name: 'test',
        setupId: 'test',
        playerTag: null,
        mods: [],
        contentHash: '',
        savedAt: '',
      }),
    ),
  );
  assert.equal(hashState(loaded.state), hashState(s.state));
});

test('diplomacy commands replay exactly', () => {
  const run = () => {
    const s = newSession(['POL', 'ENG']);
    s.execute([
      { type: 'CreateFaction', country: 'ENG', name: 'Allies' },
      { type: 'Guarantee', country: 'ENG', target: 'POL' },
      { type: 'JustifyWarGoal', country: 'GER', target: 'POL', goal: 'puppet' },
    ]);
    s.advance(24 * 31);
    s.execute([{ type: 'DeclareWar', country: 'GER', target: 'POL' }]);
    s.advance(24 * 5);
    return s;
  };
  const a = run();
  assert.equal(hashState(a.state), hashState(run().state));
  const fresh = newSession(['POL', 'ENG']);
  // newSession's direct state edits (ideology, PP) are mirrored in `fresh`.
  replay(fresh.state, a.log, a.state.tick, SYSTEMS, world);
  assert.equal(hashState(fresh.state), hashState(a.state));
});
