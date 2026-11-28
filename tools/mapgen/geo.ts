/**
 * GeoJSON input for the map generator: reads Natural Earth files and turns their polygons
 * into pixel-space rings with the map projection.
 */
import { readFileSync } from 'node:fs';
import type { Projection } from '../../engine/src/map/projection.ts';
import type { Ring } from './raster.ts';

export type LonLat = readonly [number, number];
type Position = number[];

export interface Geometry {
  type: string;
  coordinates: unknown;
}

export interface Feature {
  properties: Record<string, unknown>;
  geometry: Geometry | null;
}

export function readFeatures(path: string): Feature[] {
  const data = JSON.parse(readFileSync(path, 'utf8')) as { features: Feature[] };
  return data.features;
}

/** Polygons of a geometry as lists of lon/lat rings (outer ring first). */
export function geometryPolygons(g: Geometry | null): Position[][][] {
  if (!g) return [];
  if (g.type === 'Polygon') return [g.coordinates as Position[][]];
  if (g.type === 'MultiPolygon') return g.coordinates as Position[][][];
  return [];
}

export interface Bounds {
  lonMin: number;
  lonMax: number;
  latMin: number;
  latMax: number;
}

/**
 * Projects a lon/lat polygon to pixel rings. Returns null when the polygon lies completely
 * outside `bounds` or has an edge that jumps across the antimeridian (not needed for this map).
 */
export function projectPolygon(
  polygon: Position[][],
  proj: Projection,
  bounds: Bounds,
): Ring[] | null {
  const outer = polygon[0];
  if (!outer || outer.length < 3) return null;
  let lo0 = Infinity;
  let lo1 = -Infinity;
  let la0 = Infinity;
  let la1 = -Infinity;
  let prev = outer[0]![0]!;
  for (const [lon, lat] of outer) {
    if (Math.abs(lon! - prev) > 180) return null;
    prev = lon!;
    if (lon! < lo0) lo0 = lon!;
    if (lon! > lo1) lo1 = lon!;
    if (lat! < la0) la0 = lat!;
    if (lat! > la1) la1 = lat!;
  }
  if (lo1 < bounds.lonMin || lo0 > bounds.lonMax || la1 < bounds.latMin || la0 > bounds.latMax)
    return null;
  return polygon.map((ring) => projectRing(ring, proj));
}

export function projectRing(ring: readonly (readonly number[])[], proj: Projection): Float64Array {
  const out = new Float64Array(ring.length * 2);
  ring.forEach(([lon, lat], i) => {
    const [x, y] = proj.toPixel(lon!, lat!);
    out[2 * i] = x;
    out[2 * i + 1] = y;
  });
  return out;
}

/** Even-odd point-in-polygon test for one lon/lat ring. */
export function pointInRing(lon: number, lat: number, ring: readonly LonLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
