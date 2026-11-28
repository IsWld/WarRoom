import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkScripts } from '../src/content/references.ts';
import type { LoadedContent } from '../src/content/types.ts';
import { toFixed } from '../src/fixed.ts';
import { hashState } from '../src/hash.ts';
import {
  effectiveStability,
  modifier,
  POLITICS_SYSTEMS,
  type EventData,
  type FocusData,
} from '../src/politics.ts';
import { replay } from '../src/replay.ts';
import { applyGameRules, type GameRuleDef } from '../src/scenario.ts';
import { evaluate, execute } from '../src/script.ts';
import { GameSession } from '../src/session.ts';
import { createState } from '../src/state.ts';
import { EMPTY_WORLD, type World } from '../src/world.ts';

const focus = (f: Partial<FocusData> & { id: string }): FocusData => ({
  name: f.id,
  country: 'generic',
  days: 10,
  prerequisites: [],
  mutually_exclusive: [],
  ai_weight: 1,
  x: 0,
  y: 0,
  ...f,
});

function makeWorld(): World {
  const focuses = [
    focus({ id: 'a', ai_weight: 1, effects: [{ set_flag: 'did_a' }] }),
    focus({ id: 'b', ai_weight: 5, effects: [{ add_spirit: 'drive' }] }),
    focus({
      id: 'c',
      prerequisites: [['a', 'b']],
      mutually_exclusive: ['d'],
      effects: [{ add_political_power: 100 }],
    }),
    focus({ id: 'd', prerequisites: [['a']], mutually_exclusive: ['c'] }),
    focus({ id: 'red_only', country: 'RED', ai_weight: 9 }),
  ];
  const events: EventData[] = [
    {
      id: 'crisis',
      title: 'Crisis',
      description: '',
      mean_days: 0,
      fire_once: true,
      trigger: { has_flag: 'did_a' },
      options: [
        { name: 'calm', effects: [{ add_stability: 0.1 }], ai_weight: 0 },
        { name: 'rally', effects: [{ add_war_support: 0.2 }], ai_weight: 1 },
      ],
    },
  ];
  return {
    ...EMPTY_WORLD,
    ideologyIds: ['democratic', 'fascism'],
    ideologies: [
      { id: 'democratic', name: 'Democratic', modifiers: { stability: 0.1 } },
      { id: 'fascism', name: 'Fascist', modifiers: {} },
    ],
    spiritIds: ['drive'],
    spirits: [
      { id: 'drive', name: 'Drive', modifiers: { production_output: 0.1, stability: -0.05 } },
    ],
    techIds: ['t1', 't2'],
    techs: [
      {
        id: 't1',
        name: 'T1',
        category: 'x',
        year: 1936,
        days: 10,
        prerequisites: [],
        modifiers: { research_speed: 1 },
      },
      {
        id: 't2',
        name: 'T2',
        category: 'x',
        year: 1936,
        days: 10,
        prerequisites: ['t1'],
        modifiers: {},
      },
    ],
    focusIds: focuses.map((f) => f.id),
    focuses,
    eventIds: ['crisis'],
    events,
    decisionIds: ['propaganda'],
    decisions: [
      { id: 'propaganda', name: 'P', cost: 50, once: true, effects: [{ add_war_support: 0.1 }] },
    ],
  };
}

// RED (1), BLU (2). Both own land so the daily system runs for them.
function newSession(humans: string[] = []) {
  const state = createState({
    seed: 3,
    startDay: -12419,
    countryTags: ['RED', 'BLU'],
    provinceCount: 2,
    owners: ['RED', 'BLU'],
  });
  const s = new GameSession(state, 3, { world: makeWorld(), systems: POLITICS_SYSTEMS });
  for (const tag of humans) s.execute([{ type: 'SetHuman', country: tag, human: true }]);
  return s;
}

test('triggers evaluate flags, logic and dates', () => {
  const s = newSession();
  const { state, world } = s;
  assert.equal(evaluate(state, world, 1, { tag: 'RED' }), true);
  assert.equal(evaluate(state, world, 1, { tag: 'BLU' }), false);
  assert.equal(
    evaluate(state, world, 1, { date_after: '1935-12-31', date_before: '1936-01-02' }),
    true,
  );
  assert.equal(
    evaluate(state, world, 1, { any: [{ tag: 'BLU' }, { not: { has_flag: 'x' } }] }),
    true,
  );
  assert.equal(evaluate(state, world, 1, { is_at_war: false, country_exists: 'BLU' }), true);
  execute(state, world, 1, [{ set_flag: 'x' }, { declare_war_on: 'BLU' }], () => {});
  assert.equal(
    evaluate(state, world, 1, { has_flag: 'x', has_war_with: 'BLU', is_at_war: true }),
    true,
  );
});

test('effects change politics, buildings-free resources and fire events', () => {
  const s = newSession();
  const fired: [number, string][] = [];
  execute(
    s.state,
    s.world,
    1,
    [
      { add_stability: 0.2 },
      { add_political_power: 30 },
      { add_spirit: 'drive' },
      { add_tech: 't1' },
      { set_ideology: 'fascism' },
      { add_manpower: 5000 },
      {
        if: {
          limit: { has_spirit: 'drive' },
          then: [{ country_event: 'crisis' }],
          else: [{ set_flag: 'nope' }],
        },
      },
    ],
    (c, id) => fired.push([c, id]),
  );
  const pol = s.state.politics[1]!;
  assert.equal(pol.stability, toFixed(0.7));
  assert.equal(pol.politicalPower, toFixed(30));
  assert.deepEqual(pol.spirits, [0]);
  assert.deepEqual(pol.techs, [0]);
  assert.equal(pol.ideology, 1);
  assert.equal(s.state.economy[1]!.manpower, 5000);
  assert.deepEqual(fired, [[1, 'crisis']]);
});

test('modifiers sum across ideology, spirits and techs', () => {
  const s = newSession();
  const pol = s.state.politics[1]!;
  assert.equal(effectiveStability(s.state, s.world, 1), toFixed(0.6)); // 0.5 + democratic 0.1
  pol.spirits.push(0);
  assert.equal(modifier(s.state, s.world, 1, 'production_output'), toFixed(0.1));
  assert.equal(effectiveStability(s.state, s.world, 1), toFixed(0.55));
});

test('the AI picks the highest-weight focus it can take, and completes it', () => {
  const s = newSession();
  s.advance(1);
  const red = s.state.politics[1]!;
  const blu = s.state.politics[2]!;
  assert.equal(s.world.focusIds[red.focus!.focus], 'red_only', 'RED uses its own tree');
  assert.equal(s.world.focusIds[blu.focus!.focus], 'b', 'BLU uses the generic tree, weight 5');
  s.advance(24 * 10);
  assert.deepEqual(blu.spirits, [0], 'focus b effects applied');
});

test('humans start focuses by command; prerequisites and exclusions apply', () => {
  const s = newSession(['BLU']);
  assert.equal(
    s.execute([{ type: 'StartFocus', country: 'BLU', focus: 'c' }]).rejected[0]?.reason,
    'Prerequisites not met',
  );
  assert.deepEqual(s.execute([{ type: 'StartFocus', country: 'BLU', focus: 'a' }]).rejected, []);
  s.advance(24 * 11);
  const blu = s.state.politics[2]!;
  assert.deepEqual(blu.flags, ['did_a']);
  // The crisis event fired for the human and waits for an answer.
  assert.deepEqual(blu.pendingEvents, [0]);
  s.execute([{ type: 'ChooseEventOption', country: 'BLU', event: 'crisis', option: 0 }]);
  assert.deepEqual(blu.pendingEvents, []);
  assert.equal(blu.stability, toFixed(0.6));
  s.execute([{ type: 'StartFocus', country: 'BLU', focus: 'd' }]);
  s.advance(24 * 11);
  assert.equal(
    s.execute([{ type: 'StartFocus', country: 'BLU', focus: 'c' }]).rejected[0]?.reason,
    'Excluded by a completed focus',
  );
});

test('research completes, research speed modifiers apply, prerequisites gate techs', () => {
  const s = newSession(['RED']);
  assert.equal(
    s.execute([{ type: 'StartResearch', country: 'RED', slot: 0, tech: 't2' }]).rejected[0]?.reason,
    'Prerequisites not met',
  );
  s.execute([{ type: 'StartResearch', country: 'RED', slot: 0, tech: 't1' }]);
  s.advance(24 * 10);
  assert.deepEqual(s.state.politics[1]!.techs, [0]);
  // t1 doubles research speed: t2 (10 days) now takes 5.
  s.execute([{ type: 'StartResearch', country: 'RED', slot: 0, tech: 't2' }]);
  s.advance(24 * 5);
  assert.deepEqual(s.state.politics[1]!.techs, [0, 1]);
});

test('decisions cost political power and can only be taken once', () => {
  const s = newSession(['RED']);
  assert.equal(
    s.execute([{ type: 'TakeDecision', country: 'RED', decision: 'propaganda' }]).rejected[0]
      ?.reason,
    'Not enough political power',
  );
  s.advance(24 * 25); // 2 PP/day
  assert.deepEqual(
    s.execute([{ type: 'TakeDecision', country: 'RED', decision: 'propaganda' }]).rejected,
    [],
  );
  assert.equal(s.state.politics[1]!.warSupport, toFixed(0.6));
  assert.equal(
    s.execute([{ type: 'TakeDecision', country: 'RED', decision: 'propaganda' }]).rejected[0]
      ?.reason,
    'Already taken',
  );
});

test('AI event choices are deterministic and replay exactly', () => {
  const run = () => {
    const s = newSession();
    s.advance(24 * 60);
    return s;
  };
  const a = run();
  assert.equal(hashState(a.state), hashState(run().state));
  // BLU took focus b then a (crisis fires), and the AI chose "rally" (weight 1 vs 0).
  assert.equal(a.state.politics[2]!.warSupport, toFixed(0.7));
  const fresh = newSession();
  replay(fresh.state, a.log, a.state.tick, POLITICS_SYSTEMS, fresh.world);
  assert.equal(hashState(fresh.state), hashState(a.state));
});

test('script validation reports unknown names and bad arguments', () => {
  const content = {
    mods: [],
    defines: {},
    errors: [],
    collections: {
      countries: [{ id: 'GER' }],
      focuses: [
        {
          id: 'f',
          country: 'GER',
          prerequisites: [['ghost']],
          mutually_exclusive: [],
          available: { has_war_with: 'XYZ', flying: true },
          effects: [{ add_stability: 'lots' }, { add_spirit: 'unknown_spirit' }, { teleport: 1 }],
        },
      ],
      events: [{ id: 'e', options: [{ name: 'o', effects: { country_event: 'missing' } }] }],
    },
  } as unknown as LoadedContent;
  const messages = checkScripts(content).map((e) => `${e.record}: ${e.message}`);
  for (const expected of [
    'focuses/f: prerequisites: unknown focus "ghost"',
    'focuses/f: available.has_war_with: unknown country "XYZ"',
    'focuses/f: available: unknown trigger "flying"',
    'focuses/f: effects[0].add_stability: must be a number',
    'focuses/f: effects[1].add_spirit: unknown national spirit "unknown_spirit"',
    'focuses/f: effects[2]: unknown effect "teleport"',
    'events/e: options[0].effects.country_event: unknown event "missing"',
  ]) {
    assert.ok(messages.includes(expected), `missing "${expected}" in:\n${messages.join('\n')}`);
  }
});

test('ai_factors steer the AI: a rule flag flips which focus it picks', () => {
  const s = newSession();
  const world = s.world;
  const steered: World = {
    ...world,
    focuses: world.focuses.map((f) =>
      f.id === 'a'
        ? { ...f, ai_factors: [{ if: { has_global_flag: 'rule_path_alt' }, factor: 100 }] }
        : f,
    ),
  };
  const run = (flags: string[]) => {
    const state = createState({
      seed: 3,
      startDay: -12419,
      countryTags: ['RED', 'BLU'],
      provinceCount: 2,
      owners: ['RED', 'BLU'],
    });
    state.globalFlags = flags;
    const g = new GameSession(state, 3, { world: steered, systems: POLITICS_SYSTEMS });
    g.advance(1);
    return steered.focusIds[g.state.politics[2]!.focus!.focus];
  };
  assert.equal(run([]), 'b', 'weight 5 beats weight 1');
  assert.equal(run(['rule_path_alt']), 'a', 'the factor makes a weigh 100');
});

test('the AI takes decisions with an ai_weight when it can afford them', () => {
  const state = createState({
    seed: 3,
    startDay: -12419,
    countryTags: ['RED', 'BLU'],
    provinceCount: 2,
    owners: ['RED', 'BLU'],
  });
  const world: World = {
    ...makeWorld(),
    decisions: [
      {
        id: 'propaganda',
        name: 'P',
        cost: 50,
        once: true,
        ai_weight: 1,
        effects: [{ add_war_support: 0.1 }],
      },
    ],
  };
  const g = new GameSession(state, 3, { world, systems: POLITICS_SYSTEMS });
  g.advance(24 * 24);
  assert.deepEqual(g.state.politics[1]!.decisionsTaken, []);
  g.advance(24 * 2);
  assert.deepEqual(g.state.politics[1]!.decisionsTaken, [0]);
});

test('game rules set flags; random options pick deterministically from the seed', () => {
  const rules: GameRuleDef[] = [
    {
      id: 'ai_path_RED',
      name: 'Red path',
      default: 'historical',
      options: [
        { id: 'historical', name: 'Historical' },
        { id: 'alt', name: 'Alternative', country_flags: { RED: ['red_alt'] } },
        { id: 'random', name: 'Random', random: true },
      ],
    },
  ];
  const make = (seed: number) =>
    createState({ seed, startDay: 0, countryTags: ['RED'], provinceCount: 1, owners: ['RED'] });
  const a = make(1);
  assert.deepEqual(applyGameRules(a, rules), { ai_path_RED: 'historical' });
  assert.deepEqual(a.globalFlags, ['rule_ai_path_RED_historical']);
  const b = make(1);
  applyGameRules(b, rules, { ai_path_RED: 'alt' });
  assert.deepEqual(b.politics[1]!.flags, ['red_alt']);
  const picks = new Set<string>();
  for (let seed = 0; seed < 20; seed++) {
    const one = applyGameRules(make(seed), rules, { ai_path_RED: 'random' }).ai_path_RED!;
    assert.equal(applyGameRules(make(seed), rules, { ai_path_RED: 'random' }).ai_path_RED, one);
    picks.add(one);
  }
  assert.deepEqual([...picks].sort(), ['alt', 'historical'], 'random never picks itself');
});
