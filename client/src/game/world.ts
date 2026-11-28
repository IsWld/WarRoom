/**
 * Read-only world data the map UI needs, derived from the merged content and the map model:
 * ownership per state and province from a scenario setup, names, victory points and state
 * adjacency. Pure TypeScript with no DOM, so it can be tested in Node.
 *
 * Adapter boundary: this is the only place the map UI reads ownership from. Today it comes
 * from the scenario setup; with the simulation worker (client/src/sim) it comes from the
 * worker's `owner: Uint16Array` (engine country index per province, 0 = nobody) via
 * `applyEngineOwners`. The renderer only ever sees per-province arrays.
 */
import type {
  CountryDef,
  SetupDef,
  StateDef,
  TerrainDef,
} from '../../../engine/src/content/schemas.ts';
import { KIND_LAND, type MapModel } from '../../../engine/src/map/model.ts';

export const NO_OWNER = -1;

export interface MapWorld {
  model: MapModel;
  countries: CountryDef[];
  countryIndex: Map<string, number>;
  /** Terrain definitions in the model's terrain index order. */
  terrain: TerrainDef[];
  /** State definitions in the model's state index order. */
  states: StateDef[];
  setup: SetupDef | null;
  /** Country index owning each state, or NO_OWNER. */
  stateOwner: Int32Array;
  /** Core country tags of each state. */
  stateCores: string[][];
  /** Country index owning each province (from its state), or NO_OWNER for water. */
  provinceOwner: Int32Array;
  /** Victory points per province (0 = none). */
  provinceVp: Uint16Array;
  /** States adjacent to each state over land (CSR). */
  stateAdjStart: Uint32Array;
  stateAdjList: Uint32Array;
}

export interface MapWorldInput {
  model: MapModel;
  countries: readonly CountryDef[];
  states: readonly StateDef[];
  terrain: readonly TerrainDef[];
  setup: SetupDef | null;
}

export function buildMapWorld(input: MapWorldInput): MapWorld {
  const { model } = input;
  const countries = [...input.countries];
  const countryIndex = new Map(countries.map((c, i) => [c.id, i]));
  const stateById = new Map(input.states.map((s) => [s.id, s]));
  const states = model.stateIds.map((id) => stateById.get(id)!);
  const terrainById = new Map(input.terrain.map((t) => [t.id, t]));
  const terrain = model.terrainIds.map((id) => terrainById.get(id)!);

  const stateCount = model.stateIds.length;
  const stateOwner = new Int32Array(stateCount).fill(NO_OWNER);
  const stateCores: string[][] = [];
  for (let s = 0; s < stateCount; s++) {
    const entry = input.setup?.states[model.stateIds[s]!];
    stateOwner[s] = entry ? (countryIndex.get(entry.owner) ?? NO_OWNER) : NO_OWNER;
    stateCores.push(entry ? [...entry.cores] : []);
  }

  const provinceOwner = new Int32Array(model.provinceCount).fill(NO_OWNER);
  for (let p = 0; p < model.provinceCount; p++) {
    const s = model.state[p]!;
    if (s >= 0) provinceOwner[p] = stateOwner[s]!;
  }

  const provinceVp = new Uint16Array(model.provinceCount);
  for (const st of states) {
    for (const [id, points] of Object.entries(st.victory_points ?? {})) {
      const index = model.indexById.get(Number(id));
      if (index !== undefined) provinceVp[index] = points;
    }
  }

  const { start: stateAdjStart, list: stateAdjList } = stateAdjacency(model);

  return {
    model,
    countries,
    countryIndex,
    terrain,
    states,
    setup: input.setup,
    stateOwner,
    stateCores,
    provinceOwner,
    provinceVp,
    stateAdjStart,
    stateAdjList,
  };
}

/** Land adjacency between states, derived from province adjacency (CSR, sorted). */
export function stateAdjacency(
  model: Pick<MapModel, 'stateIds' | 'provinceCount' | 'state' | 'kind' | 'adjStart' | 'adjList'>,
): { start: Uint32Array; list: Uint32Array } {
  const n = model.stateIds.length;
  const sets: Set<number>[] = Array.from({ length: n }, () => new Set());
  for (let p = 0; p < model.provinceCount; p++) {
    const s = model.state[p]!;
    if (s < 0 || model.kind[p] !== KIND_LAND) continue;
    for (let k = model.adjStart[p]!; k < model.adjStart[p + 1]!; k++) {
      const t = model.state[model.adjList[k]!]!;
      if (t >= 0 && t !== s) sets[s]!.add(t);
    }
  }
  const start = new Uint32Array(n + 1);
  for (let s = 0; s < n; s++) start[s + 1] = start[s]! + sets[s]!.size;
  const list = new Uint32Array(start[n]!);
  for (let s = 0; s < n; s++)
    list.set(
      [...sets[s]!].sort((a, b) => a - b),
      start[s]!,
    );
  return { start, list };
}

/** Changes a state's owner and updates the per-province owner array. */
export function setStateOwner(world: MapWorld, state: number, country: number): void {
  world.stateOwner[state] = country;
  const { stateProvinceStart, stateProvinceList } = world.model;
  for (let k = stateProvinceStart[state]!; k < stateProvinceStart[state + 1]!; k++) {
    world.provinceOwner[stateProvinceList[k]!] = country;
  }
}

/** Provinces (dense indices) of a state. */
export function stateProvinces(model: MapModel, state: number): Uint16Array {
  return model.stateProvinceList.subarray(
    model.stateProvinceStart[state]!,
    model.stateProvinceStart[state + 1]!,
  );
}

/** Capital state of each country: the owned state with the most victory points. */
export function capitalStates(world: MapWorld): Int32Array {
  const best = new Int32Array(world.countries.length).fill(-1);
  const bestVp = new Float64Array(world.countries.length).fill(-1);
  for (let s = 0; s < world.stateOwner.length; s++) {
    const owner = world.stateOwner[s]!;
    if (owner < 0) continue;
    let vp = 0;
    for (const p of stateProvinces(world.model, s)) vp += world.provinceVp[p]!;
    if (vp > bestVp[owner]!) {
      bestVp[owner] = vp;
      best[owner] = s;
    }
  }
  return best;
}

/**
 * Applies a per-province owner array from the engine (index into `engineTags`, where index 0
 * is "nobody") to the map world: updates province owners and derives each state's owner from
 * the owner of most of its provinces. Returns true if anything changed.
 */
export function applyEngineOwners(
  world: MapWorld,
  owner: Uint16Array,
  engineTags: readonly string[],
): boolean {
  const toLocal = engineTags.map((tag) => world.countryIndex.get(tag) ?? NO_OWNER);
  let changed = false;
  const n = Math.min(owner.length, world.provinceOwner.length);
  for (let p = 0; p < n; p++) {
    const next = world.model.state[p]! >= 0 ? (toLocal[owner[p]!] ?? NO_OWNER) : NO_OWNER;
    if (world.provinceOwner[p] !== next) {
      world.provinceOwner[p] = next;
      changed = true;
    }
  }
  if (!changed) return false;
  const counts = new Map<number, number>();
  for (let s = 0; s < world.stateOwner.length; s++) {
    counts.clear();
    let best = NO_OWNER;
    let bestCount = 0;
    for (const p of stateProvinces(world.model, s)) {
      const o = world.provinceOwner[p]!;
      const c = (counts.get(o) ?? 0) + 1;
      counts.set(o, c);
      if (c > bestCount || (c === bestCount && o < best)) {
        best = o;
        bestCount = c;
      }
    }
    world.stateOwner[s] = best;
  }
  return true;
}
