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

test('AutoAssign hands a human country to the AI logic once (UI rule R10)', () => {
  const { content, map } = loadContentFromFolders([coreDir]);
  const world = buildWorld(content, map!);
  const state = createGameFromContent(content, map!, { setupId: '1936', seed: 7, world });
  const s = new GameSession(state, 7, { world });
  const ger = s.state.countryTags.indexOf('GER');
  s.execute([{ type: 'SetHuman', country: 'GER', human: true }]);
  const eco = s.state.economy[ger]!;
  const pol = s.state.politics[ger]!;
  eco.lines.length = 0;
  eco.construction.length = 0;
  pol.research = pol.research.map(() => null);
  assert.deepEqual(s.execute([{ type: 'AutoAssign', country: 'GER', part: 'all' }]).rejected, []);
  const ind = industry(s.state, world, ger);
  assert.equal(
    eco.lines.reduce((n, l) => n + l.factories, 0),
    ind.military,
    'no idle military factory',
  );
  assert.ok(eco.construction.length > 0, 'construction queued');
  assert.ok(
    pol.research.every((r) => r !== null),
    'every research slot filled',
  );
  assert.equal(
    s.execute([{ type: 'AutoAssign', country: 'GER', part: 'bogus' as 'all' }]).rejected[0]?.reason,
    'Unknown part "bogus"',
  );
});
