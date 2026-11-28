/**
 * WarRoom map generator: builds the core mod's province map from Natural Earth data.
 *
 *   node tools/mapgen/main.ts <natural-earth-folder> [--out content/core] [--preview dir]
 *
 * <natural-earth-folder> is a checkout of martynafford/natural-earth-geojson (it must
 * contain 10m/physical and 10m/cultural). See docs/design/mapgen.md.
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { generateMap, MAP_DEFINES } from './generate.ts';
import { writeOutputs, writePreviews } from './output.ts';

function main(args: string[]): number {
  const positional: string[] = [];
  let out = 'content/core';
  let preview: string | null = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--out') out = args[++i] ?? out;
    else if (a === '--preview') preview = args[++i] ?? null;
    else positional.push(a);
  }
  if (positional.length !== 1) {
    console.error(
      'Usage: node tools/mapgen/main.ts <natural-earth-folder> [--out content/core] [--preview dir]',
    );
    return 2;
  }
  const started = Date.now();
  const map = generateMap(resolve(positional[0]!), resolve(out), (msg) =>
    console.log(`[${((Date.now() - started) / 1000).toFixed(1).padStart(5)}s] ${msg}`),
  );
  writeOutputs(map, resolve(out));
  if (preview) {
    mkdirSync(preview, { recursive: true });
    writePreviews(map, resolve(preview));
  }
  console.log(
    `Done in ${((Date.now() - started) / 1000).toFixed(1)}s: ${MAP_DEFINES.width}×${MAP_DEFINES.height}`,
  );
  return 0;
}

process.exitCode = main(process.argv.slice(2));
