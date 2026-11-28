/**
 * Test fixture: builds a MapWorld from an ASCII layout. Each character is a province; the legend
 * gives its kind, state and owner.
 */
import type {
  CountryDef,
  ProvinceDef,
  SetupDef,
  StateDef,
  TerrainDef,
} from '../../engine/src/content/schemas.ts';
import { buildMapModel, type MapModel } from '../../engine/src/map/model.ts';
import { buildMapWorld, type MapWorld } from '../src/game/world.ts';

export interface Cell {
  kind: 'land' | 'sea' | 'lake';
  state?: string;
  terrain?: string;
}

export const TERRAIN: TerrainDef[] = [
  {
    id: 'plains',
    name: 'Plains',
    color: [170, 180, 120],
    movement_cost: 1,
    attack_modifier: 0,
    water: false,
  },
  {
    id: 'forest',
    name: 'Forest',
    color: [70, 120, 70],
    movement_cost: 1.5,
    attack_modifier: 0,
    water: false,
  },
  {
    id: 'ocean',
    name: 'Ocean',
    color: [40, 60, 90],
    movement_cost: 1,
    attack_modifier: 0,
    water: true,
  },
  {
    id: 'lake',
    name: 'Lake',
    color: [50, 80, 110],
    movement_cost: 1,
    attack_modifier: 0,
    water: true,
  },
];

export const COUNTRIES: CountryDef[] = [
  { id: 'AAA', name: 'Alpha', color: [200, 0, 0] },
  { id: 'BBB', name: 'Beta', color: [0, 0, 200] },
];

export function makeWorld(
  layout: string[],
  legend: Record<string, Cell>,
  owners: Record<string, string>,
  scale = 1,
): { world: MapWorld; model: MapModel; letters: string[] } {
  const letters = Object.keys(legend).sort();
  const w = layout[0]!.length * scale;
  const h = layout.length * scale;
  const pixels = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ch = layout[Math.floor(y / scale)]![Math.floor(x / scale)]!;
      const i = letters.indexOf(ch);
      pixels.set([10 + i, 20 + i * 3, 30 + i * 7, 255], (y * w + x) * 4);
    }
  }
  const provinces: ProvinceDef[] = letters.map((ch, i) => {
    const cell = legend[ch]!;
    return {
      id: String(i + 1),
      color: [10 + i, 20 + i * 3, 30 + i * 7],
      kind: cell.kind,
      terrain:
        cell.terrain ?? (cell.kind === 'land' ? 'plains' : cell.kind === 'sea' ? 'ocean' : 'lake'),
      state: cell.state,
    };
  });
  const stateIds = [
    ...new Set(letters.map((ch) => legend[ch]!.state).filter((s): s is string => !!s)),
  ].sort();
  const states: StateDef[] = stateIds.map((id) => ({
    id,
    name: id[0]!.toUpperCase() + id.slice(1),
    provinces: letters.flatMap((ch, i) => (legend[ch]!.state === id ? [i + 1] : [])),
    building_slots: 0,
    resources: {},
  }));
  const { model, problems } = buildMapModel({
    width: w,
    height: h,
    pixels,
    provinces,
    states,
    terrain: TERRAIN,
  });
  if (!model) throw new Error(problems.map((p) => p.message).join('; '));
  const setup: SetupDef = {
    id: '1936',
    name: 'Test',
    start_date: '1936-01-01',
    divisions: [],
    countries: {},
    states: Object.fromEntries(
      stateIds.map((id) => [id, { owner: owners[id]!, cores: [owners[id]!], buildings: {} }]),
    ),
  };
  const world = buildMapWorld({ model, countries: COUNTRIES, states, terrain: TERRAIN, setup });
  return { world, model, letters };
}
