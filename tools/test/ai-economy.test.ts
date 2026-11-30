import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { industry } from '../../engine/src/economy.ts';
import { createGameFromContent } from '../../engine/src/scenario.ts';
import { GameSession } from '../../engine/src/session.ts';
import { buildWorld } from '../../engine/src/world.ts';
import { loadContentFromFolders } from '../load-content.ts';

const coreDir = fileURLToPath(new URL('../../content/core', import.meta.url));

test('AI countries build, keep factories producing and train divisions in peacetime', () => {
  const { content, map, errors } = loadContentFromFolders([coreDir]);
  assert.deepEqual(errors, []);
  assert.ok(map);
  const world = buildWorld(content, map);
  const state = createGameFromContent(content, map, { setupId: '1936', seed: 7, world });
  const s = new GameSession(state, 7, { world });
  const ger = s.state.countryTags.indexOf('GER');
  const count = (c: number) => {
    let n = 0;
    for (let i = 0; i < s.state.divisions.count; i++) if (s.state.divisions.owner[i] === c) n++;
    return n;
  };
  const before = industry(s.state, world, ger);
  const divisionsBefore = count(ger);
  s.advance(24 * 365);
  const after = industry(s.state, world, ger);
  assert.ok(
    after.civilian + after.military > before.civilian + before.military,
    `factories grew: ${before.civilian}/${before.military} → ${after.civilian}/${after.military}`,
  );
  const assigned = s.state.economy[ger]!.lines.reduce((n, l) => n + l.factories, 0);
  assert.ok(assigned >= after.military, 'every military factory is on a line');
  assert.ok(count(ger) > divisionsBefore, `army grew: ${divisionsBefore} → ${count(ger)}`);
});
