/**
 * Browser-side loading: picks the bundled mods, loads and validates content, decodes the
 * province bitmap with exact colors and builds the map model and world. Each step is a
 * separate function so the loading screen can report progress between them.
 */
import { loadMods } from '../../../engine/src/content/loader.ts';
import { checkReferences } from '../../../engine/src/content/references.ts';
import {
  CORE_SCHEMAS,
  type CountryDef,
  type Defines,
  type MapDefines,
  type ProvinceDef,
  type SetupDef,
  type StateDef,
  type TerrainDef,
} from '../../../engine/src/content/schemas.ts';
import type { ContentError, LoadedContent } from '../../../engine/src/content/types.ts';
import { parseYaml } from '../../../engine/src/content/yaml.ts';
import { buildMapModel, type MapModel } from '../../../engine/src/map/model.ts';
import { coreMod, imageUrl, sampleMods, type BundledMod } from '../content-files.ts';
import { buildMapWorld, type MapWorld } from '../game/world.ts';

/** The sample mod used when the core mod has no map yet. */
export const FALLBACK_MAP_MOD = 'sample-map';
export const DEFAULT_SETUP = '1936';

export interface ContentStep {
  content: LoadedContent;
  bundles: BundledMod[];
  errors: ContentError[];
  map: MapDefines | null;
  /** True when the synthetic sample map is in use. */
  usingSample: boolean;
}

function modId(bundle: BundledMod): string | undefined {
  const manifest = bundle.source.files.find((f) => f.path === 'mod.json');
  try {
    const id = (JSON.parse(manifest?.text ?? '{}') as { id?: unknown }).id;
    return typeof id === 'string' ? id : undefined;
  } catch {
    return undefined;
  }
}

/** Loads core content; adds the sample map mod if core does not define a map. */
export function loadContent(): ContentStep {
  const core = coreMod();
  let bundles = [core];
  let content = loadMods([core.source], parseYaml, CORE_SCHEMAS);
  let usingSample = false;
  if (content.errors.length === 0 && !(content.defines as Defines).map) {
    const sample = sampleMods().get(FALLBACK_MAP_MOD);
    if (sample) {
      bundles = [core, sample];
      content = loadMods(
        bundles.map((b) => b.source),
        parseYaml,
        CORE_SCHEMAS,
      );
      usingSample = true;
    }
  }
  const errors = [...content.errors];
  if (errors.length === 0) errors.push(...checkReferences(content));
  const map = (content.defines as Defines).map ?? null;
  if (errors.length === 0 && !map) {
    errors.push({ mod: 'map', message: 'No mod defines a map (defines.map is missing).' });
  }
  return { content, bundles, errors, map, usingSample };
}

/** URL of the map image: from the last mod in load order that bundles the file. */
export function findMapImage(step: ContentStep): string | undefined {
  if (!step.map) return undefined;
  const byId = new Map(step.bundles.map((b) => [modId(b), b]));
  for (const mod of [...step.content.mods].reverse()) {
    const bundle = byId.get(mod.id);
    const url = bundle && imageUrl(bundle.dir, step.map.image);
    if (url) return url;
  }
  return undefined;
}

/**
 * Fetches and decodes a PNG into RGBA bytes without color conversion or premultiplication,
 * so province colors come out exactly as stored.
 */
export async function decodeImage(
  url: string,
): Promise<{ width: number; height: number; pixels: Uint8ClampedArray }> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url}: HTTP ${response.status}`);
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  if (!ctx) throw new Error('2D canvas is not available');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  return { width: canvas.width, height: canvas.height, pixels: data };
}

export function buildModel(
  step: ContentStep,
  image: { width: number; height: number; pixels: Uint8ClampedArray },
): { model: MapModel | null; errors: ContentError[] } {
  const map = step.map!;
  const at = { mod: 'map', file: map.image };
  if (image.width !== map.width || image.height !== map.height) {
    return {
      model: null,
      errors: [
        {
          ...at,
          message: `Image is ${image.width}×${image.height}, defines.map says ${map.width}×${map.height}`,
        },
      ],
    };
  }
  const c = step.content.collections;
  const built = buildMapModel({
    width: image.width,
    height: image.height,
    pixels: image.pixels,
    provinces: (c.provinces ?? []) as ProvinceDef[],
    states: (c.states ?? []) as StateDef[],
    terrain: (c.terrain ?? []) as TerrainDef[],
  });
  return {
    model: built.model,
    errors: built.problems.map((p) => ({
      ...at,
      ...(p.province ? { record: `provinces/${p.province}` } : {}),
      message: p.message,
    })),
  };
}

export function makeWorld(step: ContentStep, model: MapModel): MapWorld {
  const c = step.content.collections;
  const setups = (c.setups ?? []) as SetupDef[];
  return buildMapWorld({
    model,
    countries: (c.countries ?? []) as CountryDef[],
    states: (c.states ?? []) as StateDef[],
    terrain: (c.terrain ?? []) as TerrainDef[],
    setup: setups.find((s) => s.id === DEFAULT_SETUP) ?? setups[0] ?? null,
  });
}
