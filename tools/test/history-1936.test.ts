import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { parseDay } from '../../engine/src/calendar.ts';
import { hashState } from '../../engine/src/hash.ts';
import type { FocusData } from '../../engine/src/politics.ts';
import { createGameFromContent } from '../../engine/src/scenario.ts';
import { GameSession } from '../../engine/src/session.ts';
import { atWar } from '../../engine/src/state.ts';
import { buildWorld } from '../../engine/src/world.ts';
import { loadContentFromFolders } from '../load-content.ts';

// The 1936 focus trees and events, played by the AI alone. This test does not depend on the
// starting armies or factories: every beat it checks is driven by focuses and events.
const coreDir = fileURLToPath(new URL('../../content/core', import.meta.url));
const loaded = loadContentFromFolders([coreDir]);
const AUSTRIA = ['lower_austria', 'upper_austria', 'tyrol', 'salzburg'];
const TREES = ['GER', 'SOV', 'ENG', 'FRA', 'ITA', 'POL', 'CZE', 'SPR', 'HUN', 'ROM', 'YUG', 'TUR'];

test('core content with the 1936 trees has no errors', () => {
  assert.deepEqual(loaded.errors, []);
});

test('every 1936 focus tree lays out cleanly and has exclusive, flagged paths', () => {
  const focuses = (loaded.content.collections.focuses ?? []) as unknown as FocusData[];
  const byId = new Map(focuses.map((f) => [f.id, f]));
  for (const tag of TREES) {
    const tree = focuses.filter((f) => f.country === tag);
    assert.ok(tree.length >= 10, `${tag} has a focus tree`);
    const cells = new Set<string>();
    for (const f of tree) {
      const cell = `${f.x},${f.y}`;
      assert.ok(!cells.has(cell), `${tag}: ${f.id} overlaps another focus at ${cell}`);
      cells.add(cell);
      for (const other of f.mutually_exclusive) {
        assert.ok(
          byId.get(other)?.mutually_exclusive.includes(f.id),
          `${f.id} excludes ${other}, but not the other way round`,
        );
      }
    }
    // Path roots: no prerequisites, set a path flag, and the historical one weighs most.
    const roots = tree.filter((f) => {
      const effects = JSON.stringify(f.effects ?? []);
      return f.prerequisites.length === 0 && effects.includes(`"set_flag":"path_${tag}_`);
    });
    assert.ok(roots.length >= 3, `${tag} has a historical path and two alternatives`);
    const historical = roots.find((f) =>
      JSON.stringify(f.effects).includes(`path_${tag}_historical`),
    );
    assert.ok(historical, `${tag} has a historical path`);
    assert.equal(historical.available, undefined, `${tag}: the historical root is open on day one`);
    for (const f of roots) {
      if (f !== historical)
        assert.ok(f.ai_weight < historical.ai_weight, `${f.id} outweighs history`);
    }
  }
});

test('with all-AI play, the road to war follows history and is deterministic', () => {
  const { content, map } = loaded;
  assert.ok(map);
  const run = () => {
    const world = buildWorld(content, map);
    const state = createGameFromContent(content, map, { setupId: '1936', seed: 1936, world });
    const session = new GameSession(state, 1936, { world });
    const ger = state.countryTags.indexOf('GER');
    const pol = state.countryTags.indexOf('POL');
    const end = parseDay('1940-01-01') - state.startDay;
    let polandWarDay = -1;
    for (let day = 0; day < end; day++) {
      session.advance(24);
      if (polandWarDay < 0 && atWar(state, ger, pol)) polandWarDay = day;
    }
    return { session, world, ger, polandWarDay };
  };

  const a = run();
  const { state } = a.session;
  const done = state.politics[a.ger]!.completedFocuses.map((f) => a.world.focusIds[f]);
  for (const id of ['ger_rhineland', 'ger_anschluss', 'ger_sudetenland', 'ger_danzig_or_war']) {
    assert.ok(done.includes(id), `Germany completed ${id}`);
  }
  assert.ok(state.politics[a.ger]!.flags.includes('path_GER_historical'));

  // Anschluss: Germany owns every Austrian state.
  for (const id of AUSTRIA) {
    const s = a.world.stateIds.indexOf(id);
    for (let k = a.world.stateProvinceStart[s]!; k < a.world.stateProvinceStart[s + 1]!; k++) {
      assert.equal(state.provinces.owner[a.world.stateProvinceList[k]!], a.ger, `GER owns ${id}`);
    }
  }
  assert.ok(state.globalFlags.includes('munich_agreement') || done.includes('ger_memel'));

  // Germany is at war with Poland before the end of 1939 (the declaration, not the outcome).
  assert.ok(a.polandWarDay >= 0, 'Germany declared war on Poland by the end of 1939');
  assert.ok(state.globalFlags.includes('invasion_of_poland'));

  assert.equal(hashState(state), hashState(run().session.state));
});
