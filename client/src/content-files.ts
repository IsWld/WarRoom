import type { ModSource } from '../../engine/src/content/types.ts';

/**
 * Bundles the built-in mods into the build. Vite replaces `import.meta.glob` at build time
 * with the raw text of every matching file (and, for images, a URL to the emitted asset).
 * Player mods (loaded from a folder, zip or URL) arrive in Phase 10 and will produce the same
 * shapes.
 *
 * - `content/core/` is the core mod.
 * - `content/samples/<mod>/` are sample mods (for example the synthetic `sample-map` used
 *   until the real map exists).
 */
const coreFiles = import.meta.glob('../../content/core/**/*.{json,yaml,yml,csv}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const sampleFiles = import.meta.glob('../../content/samples/**/*.{json,yaml,yml,csv}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const imageUrls = import.meta.glob('../../content/**/*.png', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const ROOT = '../../content/';

/** A bundled mod: its text files plus where its binary assets live. */
export interface BundledMod {
  source: ModSource;
  /** Folder relative to content/, e.g. "core" or "samples/sample-map". */
  dir: string;
}

function toSource(dir: string, files: Record<string, string>): BundledMod {
  const prefix = `${ROOT}${dir}/`;
  return {
    dir,
    source: {
      folder: dir.split('/').pop()!,
      files: Object.entries(files)
        .filter(([path]) => path.startsWith(prefix))
        .map(([path, text]) => ({ path: path.slice(prefix.length), text }))
        .sort((a, b) => (a.path < b.path ? -1 : 1)),
    },
  };
}

export function coreMod(): BundledMod {
  return toSource('core', coreFiles);
}

/** Kept for the Phase 0 API. */
export function coreModSource(): ModSource {
  return coreMod().source;
}

/** Sample mods by folder name, e.g. "sample-map". */
export function sampleMods(): Map<string, BundledMod> {
  const dirs = new Set<string>();
  for (const path of Object.keys(sampleFiles)) {
    const rest = path.slice(`${ROOT}samples/`.length);
    dirs.add(`samples/${rest.split('/')[0]}`);
  }
  const mods = new Map<string, BundledMod>();
  for (const dir of [...dirs].sort()) mods.set(dir.split('/').pop()!, toSource(dir, sampleFiles));
  return mods;
}

/** URL of a bundled image, given its mod folder and path inside the mod. */
export function imageUrl(dir: string, path: string): string | undefined {
  return imageUrls[`${ROOT}${dir}/${path}`];
}
