import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createGameFromContent } from '../../engine/src/scenario.ts';
import { GameSession } from '../../engine/src/session.ts';
import { buildWorld } from '../../engine/src/world.ts';
import { loadContentFromFolders } from '../load-content.ts';

const coreDir = fileURLToPath(new URL('../../content/core', import.meta.url));
const { content, map } = loadContentFromFolders([coreDir]);
const world = buildWorld(content, map!);

function firstFocus(rules: Record<string, string>): string {
  const state = createGameFromContent(content, map!, { setupId: '1936', seed: 1, world, rules });
  const s = new GameSession(state, 1, { world });
  s.advance(24);
  const ger = s.state.politics[s.state.countryTags.indexOf('GER')]!;
  return world.focusIds[ger.focus!.focus]!;
}

test('the AI path rule decides which path Germany starts on', () => {
  assert.equal(firstFocus({}), 'ger_rhineland', 'historical by default');
  assert.equal(firstFocus({ ai_path_ger: 'kaiserreich' }), 'ger_hohenzollern');
  assert.equal(firstFocus({ ai_path_ger: 'democratic' }), 'ger_opposition');
});

test('every AI path rule offers historical, at least one alternative and random', () => {
  const rules = (content.collections.game_rules ?? []) as unknown as {
    id: string;
    options: { id: string; random?: boolean }[];
  }[];
  assert.ok(rules.length >= 12);
  for (const r of rules) {
    assert.equal(r.options[0]!.id, 'historical', r.id);
    assert.ok(r.options.length >= 3, r.id);
    assert.ok(
      r.options.some((o) => o.random),
      r.id,
    );
  }
});
