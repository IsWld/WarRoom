import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { SetupDef } from '../../engine/src/content/schemas.ts';
import { industry } from '../../engine/src/economy.ts';
import { hashState } from '../../engine/src/hash.ts';
import { createGameFromContent } from '../../engine/src/scenario.ts';
import { GameSession } from '../../engine/src/session.ts';
import type { GameState } from '../../engine/src/state.ts';
import { buildWorld, type World } from '../../engine/src/world.ts';
import { loadContentFromFolders } from '../load-content.ts';

const coreDir = fileURLToPath(new URL('../../content/core', import.meta.url));
const MAJORS = ['GER', 'FRA', 'ENG', 'SOV'];
const DAYS = 180;

function divisions(state: GameState, c: number): number {
  let n = 0;
  for (let i = 0; i < state.divisions.count; i++) if (state.divisions.owner[i] === c) n++;
  return n;
}

test('the 1936 setup gives every owned state buildings and every country a start', () => {
  const { content, errors } = loadContentFromFolders([coreDir]);
  assert.deepEqual(errors, []);
  const setup = (content.collections.setups as SetupDef[]).find((s) => s.id === '1936')!;
  for (const [id, entry] of Object.entries(setup.states)) {
    assert.ok(entry.owner, `${id} keeps its owner after the merge`);
    assert.ok((entry.buildings.infrastructure ?? 0) > 0, `${id} has infrastructure`);
  }
  assert.equal(Object.keys(setup.countries).length, content.collections.countries!.length);
});

test('the 1936 start runs for 180 days with sane majors and is deterministic', () => {
  const { content, map, errors } = loadContentFromFolders([coreDir]);
  assert.deepEqual(errors, []);
  assert.ok(map);
  const run = () => {
    const world: World = buildWorld(content, map);
    const state = createGameFromContent(content, map, { setupId: '1936', seed: 1936, world });
    const session = new GameSession(state, 1936, { world });
    return { session, world };
  };

  const { session, world } = run();
  const state = session.state;
  const tag = (t: string) => state.countryTags.indexOf(t);

  // Majors start with factories and armies, and outweigh a typical minor.
  const minor = tag('HUN');
  const minorIndustry = industry(state, world, minor);
  for (const t of MAJORS) {
    const c = tag(t);
    const ind = industry(state, world, c);
    assert.ok(ind.civilian > 0 && ind.military > 0, `${t} has factories`);
    assert.ok(divisions(state, c) > 0, `${t} has divisions`);
    assert.ok(
      ind.civilian + ind.military > 2 * (minorIndustry.civilian + minorIndustry.military),
      `${t} out-produces a minor`,
    );
  }

  for (let day = 0; day < DAYS; day++) {
    session.advance(24);
    for (let c = 1; c < state.countryTags.length; c++)
      assert.ok(state.economy[c]!.manpower >= 0, `${state.countryTags[c]} manpower on day ${day}`);
  }
  for (const t of MAJORS) assert.ok(divisions(state, tag(t)) > 0, `${t} still has divisions`);

  const again = run().session;
  again.advance(24 * DAYS);
  assert.equal(hashState(again.state), hashState(state));
});
