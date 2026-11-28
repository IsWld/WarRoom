import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { hashState } from '../../engine/src/hash.ts';
import { createGameFromContent } from '../../engine/src/scenario.ts';
import { GameSession } from '../../engine/src/session.ts';
import { buildWorld } from '../../engine/src/world.ts';
import { loadMods } from '../../engine/src/content/loader.ts';
import { CORE_SCHEMAS, type Defines } from '../../engine/src/content/schemas.ts';
import { parseYaml } from '../../engine/src/content/yaml.ts';
import { loadContentFromFolders } from '../load-content.ts';
import { readModFolder } from '../mod-folder.ts';

const coreDir = fileURLToPath(new URL('../../content/core', import.meta.url));
const sampleDir = fileURLToPath(new URL('../../content/samples/sample-map', import.meta.url));

// Like the client: core alone when it has a map, otherwise core plus the sample map.
const coreHasMap = !!(
  loadMods([readModFolder(coreDir)], parseYaml, CORE_SCHEMAS).defines as Defines
).map;
const folders = coreHasMap ? [coreDir] : [coreDir, sampleDir];

// The same pipeline the client runs in its worker: content → map → World → game state.
test('a full game runs on the default map and is deterministic', () => {
  const { content, map, errors } = loadContentFromFolders(folders);
  assert.deepEqual(errors, []);
  assert.ok(map);
  const run = () => {
    const world = buildWorld(content, map);
    const state = createGameFromContent(content, map, { setupId: '1936', seed: 1936, world });
    const session = new GameSession(state, 1936, { world });
    session.advance(24 * 60);
    return session;
  };
  const a = run();
  assert.equal(a.state.tick, 24 * 60);
  assert.ok(
    a.state.politics.some((p) => p.completedFocuses.length > 0 || p.focus !== null),
    'AI countries work on focuses',
  );
  assert.equal(hashState(a.state), hashState(run().state));
});
