/**
 * Map modes: each one fills the per-province color table and picks a border style. Pure
 * functions over the MapWorld, no WebGL, so they are unit-tested in Node.
 *
 * To add a map mode: write a `paint` function, add an entry to MAP_MODES (id, name, hotkey,
 * border style, hover scope) and it appears in the top bar automatically.
 */
import { KIND_LAKE, KIND_LAND, KIND_SEA } from '../../../engine/src/map/model.ts';
import { capitalStates, stateProvinces, type MapWorld } from '../game/world.ts';

export type Rgb = readonly [number, number, number];

/** Screen widths (CSS px, half-width of each line) and opacities of the border classes. */
export interface BorderStyle {
  country: number;
  state: number;
  province: number;
  coast: number;
  /** Opacity multipliers; province and state lines also fade with zoom. */
  countryAlpha: number;
  stateAlpha: number;
  provinceAlpha: number;
}

export interface MapMode {
  id: string;
  name: string;
  hotkey: string;
  borders: BorderStyle;
  /** What the hover highlight covers besides the province itself. */
  hoverScope: 'state' | 'province';
  paint(world: MapWorld, out: Uint8Array): void;
}

// UI palette (not balance data): water and neutral colors shared by the modes.
export const SEA_COLOR: Rgb = [34, 58, 82];
export const LAKE_COLOR: Rgb = [46, 80, 104];
export const UNOWNED_COLOR: Rgb = [120, 116, 106];
/** Political colors are pulled slightly toward this paper tone so they read as one map. */
const PAPER: Rgb = [196, 186, 160];
const PAPER_MIX = 0.12;

function put(out: Uint8Array, i: number, c: Rgb): void {
  const o = i * 4;
  out[o] = c[0];
  out[o + 1] = c[1];
  out[o + 2] = c[2];
  out[o + 3] = 255;
}

function water(world: MapWorld, i: number): Rgb | null {
  const k = world.model.kind[i];
  if (k === KIND_SEA) return SEA_COLOR;
  if (k === KIND_LAKE) return LAKE_COLOR;
  return null;
}

export function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/** Display color of a country in political mode. */
export function countryColor(world: MapWorld, country: number): Rgb {
  const def = world.countries[country];
  return def ? mix(def.color, PAPER, PAPER_MIX) : UNOWNED_COLOR;
}

export function paintPolitical(world: MapWorld, out: Uint8Array): void {
  const cache = world.countries.map((_, c) => countryColor(world, c));
  for (let i = 0; i < world.model.provinceCount; i++) {
    const owner = world.provinceOwner[i]!;
    put(out, i, water(world, i) ?? (owner >= 0 ? cache[owner]! : UNOWNED_COLOR));
  }
}

export function paintTerrain(world: MapWorld, out: Uint8Array): void {
  for (let i = 0; i < world.model.provinceCount; i++) {
    const t = world.terrain[world.model.terrain[i]!];
    put(out, i, water(world, i) ?? (t ? t.color : UNOWNED_COLOR));
  }
}

/** Muted, clearly distinct hues for the states mode. */
export const STATE_PALETTE: readonly Rgb[] = [
  [186, 160, 112],
  [126, 154, 120],
  [168, 122, 112],
  [118, 138, 168],
  [196, 178, 128],
  [150, 118, 150],
  [112, 160, 156],
  [176, 140, 92],
  [140, 150, 100],
  [160, 160, 170],
];

/**
 * Greedy graph coloring: each state takes the first palette color none of its already
 * colored neighbors uses, starting from a per-state offset so the pattern does not look
 * banded. Returns a palette index per state.
 */
export function colorStates(
  stateCount: number,
  adjStart: Uint32Array,
  adjList: Uint32Array,
  paletteSize: number,
): Uint8Array {
  const color = new Uint8Array(stateCount).fill(255);
  for (let s = 0; s < stateCount; s++) {
    const used = new Set<number>();
    for (let k = adjStart[s]!; k < adjStart[s + 1]!; k++) used.add(color[adjList[k]!]!);
    const offset = (s * 7) % paletteSize;
    let chosen = offset;
    for (let j = 0; j < paletteSize; j++) {
      const c = (offset + j) % paletteSize;
      if (!used.has(c)) {
        chosen = c;
        break;
      }
    }
    color[s] = chosen;
  }
  return color;
}

export function paintStates(world: MapWorld, out: Uint8Array): void {
  const { model } = world;
  const colors = colorStates(
    model.stateIds.length,
    world.stateAdjStart,
    world.stateAdjList,
    STATE_PALETTE.length,
  );
  for (let i = 0; i < model.provinceCount; i++) {
    const s = model.state[i]!;
    put(out, i, water(world, i) ?? (s >= 0 ? STATE_PALETTE[colors[s]!]! : UNOWNED_COLOR));
  }
}

/**
 * Placeholder supply mode (real supply arrives in Phase 3): land is shaded by how many
 * provinces it is from its owner's capital through the owner's own territory.
 */
export function paintSupply(world: MapWorld, out: Uint8Array): void {
  const { model } = world;
  const hops = new Int32Array(model.provinceCount).fill(-1);
  const capitals = capitalStates(world);
  const maxHops = new Int32Array(world.countries.length);
  for (let c = 0; c < world.countries.length; c++) {
    const s = capitals[c]!;
    if (s < 0) continue;
    // Start at the capital state's highest-VP province.
    let start = -1;
    for (const p of stateProvinces(model, s)) {
      if (start < 0 || world.provinceVp[p]! > world.provinceVp[start]!) start = p;
    }
    const queue = [start];
    hops[start] = 0;
    for (let q = 0; q < queue.length; q++) {
      const p = queue[q]!;
      maxHops[c] = Math.max(maxHops[c]!, hops[p]!);
      for (let k = model.adjStart[p]!; k < model.adjStart[p + 1]!; k++) {
        const n = model.adjList[k]!;
        if (hops[n] !== -1 || world.provinceOwner[n] !== c || model.kind[n] !== KIND_LAND) continue;
        hops[n] = hops[p]! + 1;
        queue.push(n);
      }
    }
  }
  const good: Rgb = [92, 150, 84];
  const mid: Rgb = [208, 184, 82];
  const bad: Rgb = [178, 72, 58];
  const cut: Rgb = [90, 60, 60];
  for (let i = 0; i < model.provinceCount; i++) {
    const w = water(world, i);
    if (w) {
      put(out, i, w);
      continue;
    }
    const owner = world.provinceOwner[i]!;
    if (owner < 0 || hops[i]! < 0) {
      put(out, i, owner < 0 ? UNOWNED_COLOR : cut);
      continue;
    }
    const t = maxHops[owner]! > 0 ? hops[i]! / maxHops[owner]! : 0;
    put(out, i, t < 0.5 ? mix(good, mid, t * 2) : mix(mid, bad, (t - 0.5) * 2));
  }
}

const POLITICAL_BORDERS: BorderStyle = {
  country: 1.25,
  state: 0.6,
  province: 0.5,
  coast: 0.75,
  countryAlpha: 0.9,
  stateAlpha: 0.7,
  provinceAlpha: 0.32,
};

export const MAP_MODES: readonly MapMode[] = [
  {
    id: 'political',
    name: 'Political',
    hotkey: '1',
    borders: POLITICAL_BORDERS,
    hoverScope: 'state',
    paint: paintPolitical,
  },
  {
    id: 'terrain',
    name: 'Terrain',
    hotkey: '2',
    borders: { ...POLITICAL_BORDERS, country: 1.0, stateAlpha: 0.3, provinceAlpha: 0.4 },
    hoverScope: 'province',
    paint: paintTerrain,
  },
  {
    id: 'states',
    name: 'States',
    hotkey: '3',
    borders: { ...POLITICAL_BORDERS, state: 0.8, stateAlpha: 0.85 },
    hoverScope: 'state',
    paint: paintStates,
  },
  {
    id: 'supply',
    name: 'Supply',
    hotkey: '4',
    borders: { ...POLITICAL_BORDERS, provinceAlpha: 0.45 },
    hoverScope: 'province',
    paint: paintSupply,
  },
];
