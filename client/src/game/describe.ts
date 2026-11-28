/**
 * Plain data summaries of provinces and states for tooltips and panels. No DOM.
 */
import { KIND_LAKE, KIND_LAND, KIND_SEA } from '../../../engine/src/map/model.ts';
import { stateProvinces, type MapWorld } from './world.ts';

export interface CountryRef {
  tag: string;
  name: string;
  color: readonly [number, number, number];
}

export interface ProvinceInfo {
  index: number;
  id: number;
  kind: 'land' | 'sea' | 'lake';
  terrain: string;
  state: number;
  stateName: string | null;
  owner: CountryRef | null;
  victoryPoints: number;
}

export interface StateInfo {
  index: number;
  id: string;
  name: string;
  owner: CountryRef | null;
  cores: CountryRef[];
  provinceCount: number;
  /** Terrain share by area, largest first. */
  terrainMix: { name: string; color: readonly [number, number, number]; share: number }[];
  victoryPoints: { provinceId: number; points: number }[];
  totalVictoryPoints: number;
  manpower: number | null;
}

function countryRef(world: MapWorld, index: number): CountryRef | null {
  const c = world.countries[index];
  return c ? { tag: c.id, name: c.name, color: c.color } : null;
}

function countryByTag(world: MapWorld, tag: string): CountryRef {
  const index = world.countryIndex.get(tag);
  return (
    (index !== undefined && countryRef(world, index)) || { tag, name: tag, color: [128, 128, 128] }
  );
}

export function describeProvince(world: MapWorld, index: number): ProvinceInfo {
  const { model } = world;
  const k = model.kind[index];
  const state = model.state[index]!;
  return {
    index,
    id: model.provinceIds[index]!,
    kind: k === KIND_LAND ? 'land' : k === KIND_SEA ? 'sea' : k === KIND_LAKE ? 'lake' : 'land',
    terrain: world.terrain[model.terrain[index]!]?.name ?? '?',
    state,
    stateName: state >= 0 ? (world.states[state]?.name ?? null) : null,
    owner: countryRef(world, world.provinceOwner[index]!),
    victoryPoints: world.provinceVp[index]!,
  };
}

export function describeState(world: MapWorld, state: number): StateInfo {
  const { model } = world;
  const def = world.states[state]!;
  const provinces = stateProvinces(model, state);
  const area = new Map<number, number>();
  let total = 0;
  const vps: { provinceId: number; points: number }[] = [];
  for (const p of provinces) {
    const t = model.terrain[p]!;
    area.set(t, (area.get(t) ?? 0) + model.pixelCount[p]!);
    total += model.pixelCount[p]!;
    if (world.provinceVp[p]! > 0)
      vps.push({ provinceId: model.provinceIds[p]!, points: world.provinceVp[p]! });
  }
  vps.sort((a, b) => b.points - a.points || a.provinceId - b.provinceId);
  const terrainMix = [...area]
    .map(([t, a]) => ({
      name: world.terrain[t]?.name ?? '?',
      color: world.terrain[t]?.color ?? ([128, 128, 128] as const),
      share: total > 0 ? a / total : 0,
    }))
    .sort((a, b) => b.share - a.share || (a.name < b.name ? -1 : 1));
  return {
    index: state,
    id: def.id,
    name: def.name,
    owner: countryRef(world, world.stateOwner[state]!),
    cores: world.stateCores[state]!.map((tag) => countryByTag(world, tag)),
    provinceCount: provinces.length,
    terrainMix,
    victoryPoints: vps,
    totalVictoryPoints: vps.reduce((a, v) => a + v.points, 0),
    manpower: def.manpower ?? null,
  };
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "1936-01-01" → "1 January 1936". */
export function formatLongDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? '?'} ${m[1]}`;
}
