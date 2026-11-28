import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createGameFromContent } from '../src/scenario.ts';
import { GameSession } from '../src/session.ts';
import { countryView } from '../src/view.ts';
import { buildWorld } from '../src/world.ts';
import { loadContentFromFolders } from '../../tools/load-content.ts';

const coreDir = fileURLToPath(new URL('../../content/core', import.meta.url));

test('the country view summarises a country and survives JSON', () => {
  const { content, map } = loadContentFromFolders([coreDir]);
  assert.ok(map);
  const world = buildWorld(content, map);
  const state = createGameFromContent(content, map, { setupId: '1936', seed: 1, world });
  const s = new GameSession(state, 1, { world });
  s.execute([{ type: 'SetHuman', country: 'GER', human: true }]);
  s.advance(24 * 3);
  const v = countryView(s.state, world, s.state.countryTags.indexOf('GER'));
  assert.equal(v.tag, 'GER');
  assert.ok(v.tree.length > 0, 'a focus tree');
  assert.ok(v.availableFocuses.length > 0, 'focuses to pick');
  assert.equal(
    v.research.length,
    s.state.politics[1 + s.state.countryTags.slice(1).indexOf('GER')]!.researchSlots,
  );
  assert.ok(v.stability > 0 && v.stability <= 1);
  assert.deepEqual(JSON.parse(JSON.stringify(v)), v, 'plain data only');
});
