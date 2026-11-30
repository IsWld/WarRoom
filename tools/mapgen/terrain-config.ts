/**
 * Terrain heuristics for the generator. Natural Earth has no elevation or land-cover data in
 * vector form, so terrain is approximated from named geography regions, glaciers, urban
 * areas, a few hand-drawn lon/lat polygons and latitude rules. See docs/design/mapgen.md.
 */
import type { LonLat } from './geo.ts';

export type TerrainClass = 'mountains' | 'hills' | 'forest' | 'marsh' | 'desert' | 'plains';

/**
 * Natural Earth geography regions (ne_10m_geography_regions_polys) by `featurecla`, mapped
 * to a terrain class. `REGION_BY_NAME` overrides individual regions.
 */
export const REGION_BY_CLASS: Record<string, TerrainClass> = {
  'Range/mtn': 'mountains',
  Desert: 'desert',
  Wetlands: 'marsh',
  Delta: 'marsh',
  Foothills: 'hills',
};

export const REGION_BY_NAME: Record<string, TerrainClass | 'ignore'> = {
  Ardennes: 'forest',
  Böhmerwald: 'forest',
  Harz: 'hills',
  Erzgebirge: 'hills',
  'Sudetes Mts.': 'hills',
  Vosges: 'hills',
  Jura: 'hills',
  'Cambrian Mts.': 'hills',
  Calabria: 'hills',
  'Al Jabal al Akhdar': 'hills',
  'Massif Central': 'hills',
  ANATOLIA: 'hills',
  'ARABIAN PENINSULA': 'desert',
  'Plat. du Tademaït': 'desert',
  'Nile Delta': 'ignore',
  // Broken geometries in Natural Earth (a few square metres); replaced by POLYGONS below.
  'Taurus Mts.': 'ignore',
  'CAUCASUS MTS.': 'ignore',
};

export interface TerrainPolygon {
  name: string;
  terrain: TerrainClass;
  polygon: readonly LonLat[];
}

/** Hand-drawn areas. Later entries override earlier ones for the same class. */
export const POLYGONS: readonly TerrainPolygon[] = [
  {
    name: 'Dinaric Alps',
    terrain: 'mountains',
    polygon: [
      [14.8, 45.6],
      [16.2, 45.2],
      [17.8, 44.6],
      [19.6, 43.9],
      [20.6, 43.0],
      [20.3, 42.3],
      [19.2, 42.2],
      [18.0, 42.9],
      [16.4, 43.6],
      [15.2, 44.4],
      [14.6, 45.2],
    ],
  },
  {
    name: 'Macedonian and Albanian highlands',
    terrain: 'mountains',
    polygon: [
      [20.0, 42.6],
      [21.5, 42.4],
      [22.8, 42.0],
      [22.4, 41.0],
      [20.9, 40.5],
      [20.2, 40.4],
      [20.0, 41.5],
    ],
  },
  {
    name: 'Bosnian and Serbian uplands',
    terrain: 'hills',
    polygon: [
      [16.0, 45.0],
      [19.0, 44.9],
      [21.5, 44.4],
      [22.6, 43.5],
      [22.4, 42.3],
      [21.0, 41.9],
      [20.2, 42.3],
      [19.5, 43.4],
    ],
  },
  {
    name: 'Anatolian plateau',
    terrain: 'hills',
    polygon: [
      [28.5, 40.3],
      [33.0, 41.0],
      [37.0, 40.6],
      [40.0, 40.2],
      [40.0, 38.6],
      [36.5, 38.4],
      [33.0, 37.6],
      [30.0, 37.8],
      [28.5, 38.8],
    ],
  },
  {
    name: 'Greater Caucasus',
    terrain: 'mountains',
    polygon: [
      [37.5, 44.8],
      [40.0, 44.0],
      [42.0, 43.6],
      [44.0, 43.3],
      [46.0, 42.6],
      [48.0, 41.8],
      [49.6, 40.6],
      [48.8, 40.4],
      [47.0, 41.3],
      [45.0, 42.0],
      [43.0, 42.4],
      [41.0, 43.0],
      [38.0, 44.3],
    ],
  },
  {
    name: 'Taurus Mountains',
    terrain: 'mountains',
    polygon: [
      [29.5, 37.4],
      [31.5, 37.6],
      [33.5, 37.4],
      [35.0, 37.8],
      [36.5, 38.2],
      [38.5, 38.4],
      [40.5, 38.6],
      [42.5, 38.6],
      [44.0, 38.2],
      [44.2, 37.4],
      [42.0, 37.6],
      [39.5, 37.7],
      [37.0, 37.3],
      [35.5, 37.0],
      [34.0, 36.5],
      [32.5, 36.2],
      [30.5, 36.3],
      [29.3, 36.6],
    ],
  },
  {
    name: 'Armenian Highlands',
    terrain: 'mountains',
    polygon: [
      [38.5, 40.6],
      [43.5, 41.2],
      [44.6, 39.6],
      [43.5, 38.5],
      [40.0, 38.8],
      [38.5, 39.5],
    ],
  },
  {
    name: 'Rhodopes, Rila and Pirin',
    terrain: 'mountains',
    polygon: [
      [23.0, 42.3],
      [23.8, 42.3],
      [24.5, 42.05],
      [25.8, 42.0],
      [25.8, 41.3],
      [23.0, 41.4],
    ],
  },
  {
    name: 'Pindus and the Peloponnese highlands',
    terrain: 'mountains',
    polygon: [
      [20.4, 40.6],
      [21.6, 40.6],
      [22.6, 38.6],
      [22.8, 37.2],
      [21.9, 36.8],
      [21.2, 38.2],
      [20.8, 39.5],
    ],
  },
  {
    name: 'Scottish Highlands',
    terrain: 'mountains',
    polygon: [
      [-5.8, 58.6],
      [-3.4, 58.6],
      [-2.9, 57.2],
      [-3.6, 56.6],
      [-4.6, 56.1],
      [-5.9, 56.3],
      [-6.0, 57.5],
    ],
  },
  {
    name: 'Corsica',
    terrain: 'mountains',
    polygon: [
      [8.7, 42.9],
      [9.35, 42.9],
      [9.3, 41.6],
      [8.8, 41.6],
    ],
  },
  {
    name: 'Sistema Central',
    terrain: 'mountains',
    polygon: [
      [-6.8, 40.5],
      [-3.2, 41.2],
      [-3.0, 40.9],
      [-6.6, 40.1],
    ],
  },
  {
    name: 'Sistema Ibérico',
    terrain: 'mountains',
    polygon: [
      [-3.2, 42.2],
      [-2.2, 42.2],
      [-0.4, 40.6],
      [-1.0, 39.8],
      [-2.0, 40.2],
      [-3.0, 41.5],
    ],
  },
  {
    name: 'Pennines',
    terrain: 'hills',
    polygon: [
      [-2.6, 55.0],
      [-1.7, 55.0],
      [-1.7, 53.0],
      [-2.3, 53.0],
    ],
  },
  {
    name: 'Iranian plateau',
    terrain: 'hills',
    polygon: [
      [45.5, 39.5],
      [50.5, 39.5],
      [50.5, 32.5],
      [47.5, 32.5],
      [45.5, 35.0],
    ],
  },
  {
    name: 'Black Forest',
    terrain: 'forest',
    polygon: [
      [7.8, 48.9],
      [8.6, 48.9],
      [8.5, 47.6],
      [7.7, 47.6],
    ],
  },
  {
    name: 'Thuringian Forest',
    terrain: 'forest',
    polygon: [
      [10.3, 50.8],
      [11.6, 50.8],
      [11.6, 50.35],
      [10.3, 50.4],
    ],
  },
  {
    name: 'Landes',
    terrain: 'forest',
    polygon: [
      [-1.4, 44.7],
      [-0.4, 44.7],
      [-0.4, 43.8],
      [-1.5, 43.8],
    ],
  },
  {
    name: 'Masurian and Białowieża forests',
    terrain: 'forest',
    polygon: [
      [21.0, 54.0],
      [23.6, 54.0],
      [23.9, 52.6],
      [22.3, 52.6],
      [21.0, 53.5],
    ],
  },
  {
    name: 'Smolensk and Bryansk forests',
    terrain: 'forest',
    polygon: [
      [30.5, 56.5],
      [36.0, 56.5],
      [36.0, 53.0],
      [32.0, 52.6],
      [30.5, 54.0],
    ],
  },
  {
    name: 'Vitebsk and Pskov forests',
    terrain: 'forest',
    polygon: [
      [26.5, 58.0],
      [31.0, 58.0],
      [31.0, 54.8],
      [26.5, 55.0],
    ],
  },
  {
    name: 'Estonia and northern Latvia',
    terrain: 'forest',
    polygon: [
      [21.5, 59.8],
      [28.2, 59.8],
      [27.5, 57.0],
      [21.5, 57.2],
    ],
  },
  {
    name: 'Carpathian foothills of Galicia and Bukovina',
    terrain: 'forest',
    polygon: [
      [21.5, 49.6],
      [24.0, 49.3],
      [26.0, 48.3],
      [25.2, 47.6],
      [22.8, 48.5],
      [21.3, 49.2],
    ],
  },
  {
    name: 'Polesia (Pripyat Marshes)',
    terrain: 'marsh',
    polygon: [
      [23.8, 52.5],
      [25.5, 52.7],
      [27.5, 52.6],
      [29.8, 52.3],
      [30.5, 51.7],
      [29.5, 51.3],
      [27.5, 51.3],
      [25.5, 51.4],
      [24.0, 51.6],
    ],
  },
  {
    name: 'Mesopotamian Marshes',
    terrain: 'marsh',
    polygon: [
      [46.3, 31.9],
      [47.6, 31.9],
      [47.8, 30.8],
      [46.5, 30.8],
    ],
  },
];

/**
 * Areas where desert never applies (irrigated river valleys), overriding desert regions and
 * the latitude rule.
 */
export const NOT_DESERT: readonly TerrainPolygon[] = [
  {
    name: 'Nile Delta and Cairo',
    terrain: 'plains',
    polygon: [
      [29.8, 31.6],
      [32.4, 31.4],
      [32.3, 30.4],
      [31.4, 29.8],
      [31.0, 29.8],
      [30.0, 30.9],
    ],
  },
  {
    name: 'Mesopotamia',
    terrain: 'plains',
    polygon: [
      [43.2, 34.6],
      [44.8, 34.6],
      [46.5, 33.2],
      [48.2, 31.0],
      [48.6, 29.9],
      [46.8, 29.9],
      [45.0, 31.4],
      [43.6, 32.6],
    ],
  },
];

/** Below this latitude, pixels in these modern countries count as desert. */
export const ARID_COUNTRIES: Record<string, number> = {
  DZA: 33.6,
  TUN: 33.2,
  LBY: 31.6,
  EGY: 30.9,
  MAR: 31.2,
  SAU: 40,
  JOR: 31.6,
  KWT: 40,
  ISR: 31.2,
  SYR: 34.8,
  IRQ: 33.5,
};

/**
 * Forest by latitude: in these modern countries, land between `from` and `to` degrees north
 * counts as forest (mountains still take precedence).
 */
export const FOREST_LATITUDES: Record<string, { from: number; to: number }> = {
  FIN: { from: 0, to: 68.6 },
  ALD: { from: 0, to: 90 },
  SWE: { from: 59.3, to: 67.8 },
  NOR: { from: 59.0, to: 69.5 },
  RUS: { from: 56.4, to: 67.4 },
};

/** Province terrain decision thresholds (share of the province's pixels). */
export const SHARES = {
  urban: 0.3,
  mountains: 0.45,
  desert: 0.5,
  marsh: 0.4,
  hills: 0.45,
  forest: 0.5,
  /** Width of the hills ring around mountain areas, in pixels. */
  hillsRing: 10,
};
