import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { capitulate } from '../../engine/src/diplomacy.ts';
import { createGameFromContent } from '../../engine/src/scenario.ts';
import {
  evaluate,
  execute,
  validateEffects,
  validateTrigger,
  type ScriptContext,
} from '../../engine/src/script.ts';
import { GameSession } from '../../engine/src/session.ts';
import { atWar } from '../../engine/src/state.ts';
import { buildWorld } from '../../engine/src/world.ts';
import { loadContentFromFolders } from '../load-content.ts';

const coreDir = fileURLToPath(new URL('../../content/core', import.meta.url));
const { content, map } = loadContentFromFolders([coreDir]);
const world = buildWorld(content, map!);
const fresh = () => createGameFromContent(content, map!, { setupId: '1936', seed: 3, world });
const noFire = () => {};

function land(state: ReturnType<typeof fresh>, c: number): number {
  let n = 0;
  for (const o of state.provinces.owner) if (o === c) n++;
  return n;
}

test('a country tag as key scopes triggers and effects to that country', () => {
  const state = fresh();
  const ger = state.countryTags.indexOf('GER');
  const ita = state.countryTags.indexOf('ITA');
  assert.equal(evaluate(state, world, ger, { ITA: { tag: 'ITA' } }), true);
  assert.equal(evaluate(state, world, ger, { ITA: { tag: 'GER' } }), false);
  execute(state, world, ger, [{ ITA: { set_flag: 'told_by_germany' } }], noFire);
  assert.ok(state.politics[ita]!.flags.includes('told_by_germany'));
  assert.ok(!state.politics[ger]!.flags.includes('told_by_germany'));
});

test('scopes and civil wars are checked at load time', () => {
  const ids = (n: string) => new Set((content.collections[n] ?? []).map((r) => String(r.id)));
  const ctx: ScriptContext = {
    countries: ids('countries'),
    states: ids('states'),
    focuses: ids('focuses'),
    techs: ids('technologies'),
    spirits: ids('spirits'),
    ideologies: ids('ideologies'),
    events: ids('events'),
    equipment: ids('equipment'),
    buildings: ids('buildings'),
    templates: ids('templates'),
  };
  const errors: string[] = [];
  validateTrigger({ XXX: { tag: 'GER' } }, ctx, errors, 't');
  validateEffects(
    [
      { GER: { no_such_effect: 1 } },
      { start_civil_war: { tag: 'SPN', ideology: 'anarchy', states: ['atlantis'] } },
      { add_divisions: { template: 'tank_army', count: 0, state: 'madrid' } },
    ],
    ctx,
    errors,
    'e',
  );
  assert.deepEqual(errors, [
    't: unknown country "XXX"',
    'e[0].GER: unknown effect "no_such_effect"',
    'e[1].start_civil_war: unknown ideology "anarchy"',
    'e[1].start_civil_war: unknown state "atlantis"',
    'e[2].add_divisions: unknown division template "tank_army"',
    'e[2].add_divisions: count must be a number from 1 to 50',
  ]);
});

test('start_civil_war splits a country and the loser is annexed', () => {
  const state = fresh();
  const spr = state.countryTags.indexOf('SPR');
  const spn = state.countryTags.indexOf('SPN');
  const before = land(state, spr);
  execute(
    state,
    world,
    spr,
    [
      {
        start_civil_war: { tag: 'SPN', ideology: 'fascism', states: ['andalusia', 'old_castile'] },
      },
      { SPN: { add_divisions: { template: 'infantry_division', count: 2, state: 'andalusia' } } },
    ],
    noFire,
  );
  assert.ok(land(state, spn) > 0);
  assert.equal(land(state, spn) + land(state, spr), before);
  assert.equal(world.ideologyIds[state.politics[spn]!.ideology], 'fascism');
  assert.ok(atWar(state, spr, spn));
  assert.deepEqual(state.diplomacy.civilWars, [[spr, spn]]);
  assert.ok(state.economy[spn]!.manpower > 0, 'rebels take a share of manpower');
  let rebels = 0;
  for (let i = 0; i < state.divisions.count; i++) if (state.divisions.owner[i] === spn) rebels++;
  assert.ok(rebels >= 2, 'the Army of Africa and the garrisons of rebel states');

  // A second rising with the same tag does nothing while the first runs.
  execute(state, world, spr, [{ start_civil_war: { tag: 'SPN', states: ['madrid'] } }], noFire);
  assert.equal(state.diplomacy.civilWars.length, 1);

  capitulate(state, world, spn);
  assert.equal(land(state, spn), 0);
  assert.equal(land(state, spr), before, 'the government takes everything back');
  assert.deepEqual(state.diplomacy.civilWars, []);
});

test('the Spanish Civil War is fought on the map and ends with one Spain', () => {
  const s = new GameSession(fresh(), 3, { world });
  const tags = ['SPR', 'SPN', 'SPA'].map((t) => s.state.countryTags.indexOf(t));
  s.advance(24 * 220); // into August 1936
  assert.ok(s.state.globalFlags.includes('spanish_civil_war'));
  assert.equal(tags.filter((c) => land(s.state, c) > 0).length, 2, 'two Spains at war');
  s.advance(24 * 365 * 2);
  assert.ok(s.state.globalFlags.includes('spanish_civil_war_over'));
  assert.equal(tags.filter((c) => land(s.state, c) > 0).length, 1, 'one Spain after the war');
});
