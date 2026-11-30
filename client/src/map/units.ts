/**
 * Division counters: groups the worker's unit view into one stack per province and owner,
 * places the counters on screen and hit-tests clicks. Pure logic; drawing is in unit-layer.ts.
 */
import type { UnitView } from '../sim/protocol.ts';
import { mapToScreen, type Camera, type Viewport } from './camera.ts';

export interface UnitStack {
  province: number;
  owner: number;
  /** Division ids in the stack, ascending. */
  ids: number[];
  /** Averages, fixed-point 0–1000. */
  strength: number;
  organization: number;
  /** Final target province when every division in the stack moves to the same place. */
  target: number;
  moving: boolean;
}

export function emptyUnitView(): UnitView {
  return {
    id: new Int32Array(0),
    owner: new Uint16Array(0),
    location: new Int32Array(0),
    target: new Int32Array(0),
    strength: new Int32Array(0),
    organization: new Int32Array(0),
    battles: new Int32Array(0),
  };
}

export function groupUnits(view: UnitView): UnitStack[] {
  const byKey = new Map<number, number[]>();
  for (let i = 0; i < view.id.length; i++) {
    const key = view.location[i]! * 65536 + view.owner[i]!;
    const list = byKey.get(key);
    if (list) list.push(i);
    else byKey.set(key, [i]);
  }
  const stacks: UnitStack[] = [];
  for (const [key, list] of [...byKey].sort((a, b) => a[0] - b[0])) {
    let str = 0;
    let org = 0;
    const targets = new Set<number>();
    for (const i of list) {
      str += view.strength[i]!;
      org += view.organization[i]!;
      targets.add(view.target[i]!);
    }
    const ids = list.map((i) => view.id[i]!).sort((a, b) => a - b);
    const target = targets.size === 1 ? [...targets][0]! : -1;
    stacks.push({
      province: Math.floor(key / 65536),
      owner: key % 65536,
      ids,
      strength: Math.round(str / list.length),
      organization: Math.round(org / list.length),
      target,
      moving: list.some((i) => view.target[i]! >= 0),
    });
  }
  return stacks;
}

export const COUNTER_W = 38;
export const COUNTER_H = 24;

export interface PlacedCounter {
  stack: UnitStack;
  /** Screen rectangle (CSS pixels). */
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Places counters at province centroids. Stacks of different owners in one province (a battle)
 * sit side by side.
 */
export function placeCounters(
  stacks: readonly UnitStack[],
  centroidX: Float32Array,
  centroidY: Float32Array,
  cam: Camera,
  view: Viewport,
): PlacedCounter[] {
  const perProvince = new Map<number, UnitStack[]>();
  for (const s of stacks) {
    const list = perProvince.get(s.province);
    if (list) list.push(s);
    else perProvince.set(s.province, [s]);
  }
  const out: PlacedCounter[] = [];
  for (const [p, list] of perProvince) {
    const [cx, cy] = mapToScreen(cam, view, centroidX[p]!, centroidY[p]!);
    const total = list.length * COUNTER_W + (list.length - 1) * 3;
    list.forEach((stack, k) => {
      const x = cx - total / 2 + k * (COUNTER_W + 3);
      const y = cy - COUNTER_H / 2;
      if (x > view.width || y > view.height || x + COUNTER_W < 0 || y + COUNTER_H < 0) return;
      out.push({ stack, x, y, w: COUNTER_W, h: COUNTER_H });
    });
  }
  return out;
}

export function hitCounter(
  placed: readonly PlacedCounter[],
  sx: number,
  sy: number,
): PlacedCounter | null {
  for (let i = placed.length - 1; i >= 0; i--) {
    const c = placed[i]!;
    if (sx >= c.x && sx <= c.x + c.w && sy >= c.y && sy <= c.y + c.h) return c;
  }
  return null;
}
