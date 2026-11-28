import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMods } from '../../engine/src/content/loader.ts';
import { CORE_SCHEMAS, type Defines } from '../../engine/src/content/schemas.ts';
import { parseYaml } from '../../engine/src/content/yaml.ts';
import { loadContentFromFolders } from '../load-content.ts';
import { generate } from '../make-sample-map.ts';
import { readModFolder } from '../mod-folder.ts';

const coreDir = fileURLToPath(new URL('../../content/core', import.meta.url));
const sampleDir = fileURLToPath(new URL('../../content/samples/sample-map', import.meta.url));
const coreHasMap = !!(
  loadMods([readModFolder(coreDir)], parseYaml, CORE_SCHEMAS).defines as Defines
).map;

// The sample map is only loaded (by the client) when core has no map of its own.
test(
  'core + sample-map loads without errors',
  { skip: coreHasMap && 'core has its own map' },
  () => {
    const { map, errors } = loadContentFromFolders([coreDir, sampleDir]);
    assert.deepEqual(errors, []);
    assert.ok(map);
    assert.ok(map.provinceCount > 300);
  },
);

test('the committed sample map matches its generator', () => {
  const out = mkdtempSync(join(tmpdir(), 'sample-map-'));
  try {
    generate(out);
    const files = (dir: string) =>
      readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .filter((f) => f.includes('.'))
        .sort();
    assert.deepEqual(files(out), files(sampleDir));
    for (const f of files(out)) {
      assert.ok(
        readFileSync(join(out, f)).equals(readFileSync(join(sampleDir, f))),
        `${f} differs`,
      );
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
